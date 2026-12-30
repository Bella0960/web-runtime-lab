// Draft formal release bridge: trusted parent joins local and externally
// verified ledgers before issuing a one-use signed gate49 decision. No live
// workflow wiring, deployment action, or authorization bypass in this module.
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign,verify} from 'node:crypto';
import {mkdtempSync,writeFileSync,renameSync,openSync,fstatSync,readFileSync,closeSync,rmSync,constants} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {checkPlan,validateReceipt,reconcile,minimumTests} from './qa-gate49-proof.mjs';
import {readExternalProof} from './qa-gate49-artifact.mjs';

const max=2_000_000;
const bytes = obj => Buffer.from(JSON.stringify(obj));
const hash = obj => createHash('sha256').update(bytes(obj)).digest('hex');
function readLocal(path) {
  let fd;
  try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
  try{
    const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.size>0&&stat.size<=max);
    const data=readFileSync(fd);assert.equal(data.length,stat.size);
    assert.ok(data.length<=max);
    return JSON.parse(data.toString('utf8'));
  }finally{closeSync(fd);}
}
function writeAtomic(path,value){
  const data=bytes(value);assert.ok(data.length<=max);
  const tmp=path+'.new';
  writeFileSync(tmp,data,{flag:'wx',mode:0o600});
  renameSync(tmp,path);
}
function validOrigin(origin){
  assert.ok(origin&&Number.isSafeInteger(origin.jobId)&&origin.jobId>0&&Number.isSafeInteger(origin.artifactId)&&origin.artifactId>0);
  assert.match(origin.archiveSha256,/^[a-f0-9]{64}$/);
}
export function verifyJoinedPermit({plan,local,permit,publicKey,wallNow=Date.now}){
  checkPlan(plan);validateReceipt(plan,local,0);
  assert.ok(permit&&permit.body&&typeof permit.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(permit.signature));
  assert.ok(verify(null,bytes(permit.body),publicKey,Buffer.from(permit.signature,'base64')),'invalid controller signature');
  const b=permit.body;
  assert.equal(b.protocol,'formal-core-permit-v1');assert.equal(b.planDigest,plan.digest);assert.deepEqual(b.bindings,plan.bindings);
  assert.equal(b.outcome,'success','trusted parent did not authorize gate49');
  const time=wallNow();
  assert.ok(Number.isSafeInteger(b.issuedAt)&&Number.isSafeInteger(b.expiresAt)&&b.expiresAt>b.issuedAt&&b.expiresAt-b.issuedAt<=30000);
  assert.ok(time>=b.issuedAt&&time<b.expiresAt,'permit expired or not yet valid');
  assert.equal(b.localDigest,hash(local));
  assert.match(b.externalDigest,/^[a-f0-9]{64}$/);validOrigin(b.origin);
  assert.equal(b.joined.protocol,'formal-core-joined-v1');assert.equal(b.joined.planDigest,plan.digest);
  assert.equal(b.joined.files,plan.inventory.length);assert.deepEqual(b.joined.build,local.build);
  assert.ok(Number.isSafeInteger(b.joined.retries)&&b.joined.retries>=0&&b.joined.retries<=2);
  for(const key of ['failed','cancelled','skipped','todo'])assert.equal(b.joined.aggregate[key],0);
  assert.equal(b.joined.aggregate.tests,b.joined.aggregate.passed);
  assert.ok(b.joined.aggregate.tests>=local.rows.reduce((n,r)=>n+r.final.tests,0)&&b.joined.aggregate.tests>=plan.inventory.reduce((n,f)=>n+minimumTests(plan,f),0));
  return b.joined;
}
// The product adapter must instantiate this once at gate49 and consume the
// signed decision only once; the parent is also single-use.
export function createPermitConsumer(){
  let consumed=false;
  return args=>{assert.ok(!consumed,'permit already consumed');const joined=verifyJoinedPermit(args);consumed=true;return joined;};
}
async function bounded(fn,ms,signal){
  assert.ok(ms>0);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort('deadline'),ms);
  const abort=()=>controller.abort('aborted');
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  let rejectAbort;
  const stop=new Promise((_,reject)=>{rejectAbort=()=>reject(Error(String(controller.signal.reason||'aborted')));if(controller.signal.aborted)rejectAbort();else controller.signal.addEventListener('abort',rejectAbort,{once:true});});
  try{return await Promise.race([Promise.resolve().then(()=>{controller.signal.throwIfAborted();return fn(controller.signal);}),stop]);}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);controller.signal.removeEventListener('abort',rejectAbort);}
}
export function createGate49Bridge(plan,{root=tmpdir()}={}){
  checkPlan(plan);
  const dir=mkdtempSync(join(root,'formal-gate49-bridge-'));
  const planPath=join(dir,'plan.json'),localPath=join(dir,'local.json'),permitPath=join(dir,'permit.json');
  writeAtomic(planPath,plan);
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const publicPem=publicKey.export({type:'spki',format:'pem'}).toString();
  // Only the trusted parent holds privateKey. Candidate receives file paths
  // and the ephemeral public key; no Actions token or signed download URL.
  const childEnv=Object.freeze({QA_GATE49_PROTOCOL:'formal-core-v1',QA_GATE49_PLAN_PATH:planPath,QA_GATE49_LOCAL_PATH:localPath,QA_GATE49_PERMIT_PATH:permitPath,QA_GATE49_PUBLIC_KEY:publicPem});
  let settled=false,closed=false;
  function emit(body){
    assert.ok(!settled&&!closed,'gate49 decision already finalized');
    const full={protocol:'formal-core-permit-v1',planDigest:plan.digest,bindings:plan.bindings,...body};
    const envelope={body:full,signature:sign(null,bytes(full),privateKey).toString('base64')};
    writeAtomic(permitPath,envelope);settled=true;return envelope;
  }
  function fail(reason){
    assert.ok(['external-failed','local-failed','join-failed','deadline','aborted'].includes(reason));
    return emit({outcome:'failure',reason});
  }
  function finish(local,external,origin,{wallNow=Date.now,leaseMs=()=>30000,signal}={}){
    validOrigin(origin);
    const joined=reconcile(plan,local,external);
    if(signal?.aborted)return fail('aborted');
    const remainingLease=typeof leaseMs==='function'?leaseMs():leaseMs;
    if(remainingLease<1)return fail('deadline');
    const issuedAt=wallNow();const expiresAt=issuedAt+Math.floor(Math.min(remainingLease,30000));
    assert.ok(Number.isSafeInteger(issuedAt)&&expiresAt>issuedAt);
    return emit({outcome:'success',issuedAt,expiresAt,localDigest:hash(local),externalDigest:hash(external),origin:{jobId:origin.jobId,artifactId:origin.artifactId,archiveSha256:origin.archiveSha256},joined});
  }
  async function run({token,reader=readExternalProof,pause=sleep,now=()=>performance.now(),wallNow=Date.now,signal,maxMs=70*60_000,localGraceMs=4*60_000,pollMs=5000}={}){
    assert.ok(!settled&&!closed&&maxMs>0&&maxMs<=70*60_000&&localGraceMs>0&&pollMs>0);
    const start=now();let local=null,external=null,readyAt=0,nextRemote=0;
    const remaining=()=>Math.min(start+maxMs,local?readyAt+localGraceMs:Infinity)-now();
    for(;;){
      if(signal?.aborted)return fail('aborted');
      if(remaining()<=0)return fail('deadline');
      if(!local){
        try{local=readLocal(localPath);if(local){validateReceipt(plan,local,0);readyAt=now();}}
        catch{return fail('local-failed');}
      }
      if(!external&&now()>=nextRemote){
        try{
          const r=await bounded(s=>reader({plan,token,signal:s}),Math.ceil(remaining()),signal);
          if(signal?.aborted)return fail('aborted');
          if(remaining()<=0)return fail('deadline');
          if(r.status==='verified'){validateReceipt(plan,r.receipt,1);validOrigin(r.origin);external=r;}
          else assert.equal(r.status,'pending');
          nextRemote=now()+pollMs;
        }catch(e){return fail(signal?.aborted?'aborted':remaining()<=0||e?.message==='deadline'?'deadline':'external-failed');}
      }
      if(signal?.aborted)return fail('aborted');
      if(remaining()<1)return fail('deadline');
      if(local&&external){try{return finish(local,external.receipt,external.origin,{wallNow,leaseMs:remaining,signal});}catch{return fail('join-failed');}}
      try{const nap=Math.max(1,Math.min(pollMs,Math.ceil(remaining())));await bounded(s=>pause(nap,undefined,{signal:s}),Math.ceil(remaining()),signal);}
      catch(e){return fail(signal?.aborted?'aborted':'deadline');}
    }
  }
  function close(){if(closed)return;closed=true;rmSync(dir,{recursive:true,force:true});}
  return {childEnv,finish,fail,run,close};
}
