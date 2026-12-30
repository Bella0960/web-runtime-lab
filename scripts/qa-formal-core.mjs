// Trusted controller-side staged core release. Disabled unless an exact,
// separately reviewed product adapter and candidate are pinned in pilot policy.
// The normal release runner is not replaced. This is a cooperative trust
// boundary for an owner-approved exact source, not hostile-code isolation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync,readdirSync,lstatSync,realpathSync,existsSync,rmSync,mkdtempSync,openSync,closeSync} from 'node:fs';
import {join,resolve,relative,dirname} from 'node:path';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {makePlan,checkPlan,checkedInventory,validateReceipt,fileId,workflowPath,trustedHistory} from './qa-gate49-proof.mjs';
import {createGate49Bridge} from './qa-gate49-bridge.mjs';
import {assertApprovedQaTarget} from './qa-target-guard.mjs';

const root=dirname(dirname(new URL(import.meta.url).pathname));
const sha=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000}).trim();
const canonical=x=>JSON.stringify(x);
export function selectPilot(policy,{operation,candidate,baseline,event}){
 assert.equal(policy.version,1);
 assert.equal(typeof policy.enabled,'boolean');
 if(!policy.enabled)return null;
 assert.ok(sha(policy.candidate)&&sha(policy.baseline)&&hex(policy.adapterSha256));
 if(operation!=='release'||candidate!==policy.candidate)return null;
 // A selected candidate must never silently fall back to the legacy lane
 // when its baseline conflicts. Scheduled discovery must supply its own
 // verified baseline; an explicit request may adopt the pinned one.
 assert.ok(['push','workflow_dispatch','schedule'].includes(event),'unknown pilot request event');
 if(event==='schedule')assert.ok(sha(baseline),'scheduled pilot baseline missing');
 if(baseline!==undefined&&baseline!=='')assert.equal(baseline,policy.baseline,'pilot baseline mismatch');
 return {candidate:policy.candidate,baseline:policy.baseline,adapterSha256:policy.adapterSha256};
}
export function safeValidationEnv(env){
 // Deliberate allowlist. No deployment/Actions credentials, private output
 // paths, or ability to write workflow environment/output files.
 const out={};
 for(const k of ['PATH','HOME','USER','LOGNAME','LANG','LC_ALL','TZ','CI','GITHUB_ACTIONS','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT','GITHUB_SHA','RUNNER_TEMP','TMPDIR','PLAYWRIGHT_BROWSERS_PATH','PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD','NODE_EXTRA_CA_CERTS'])if(typeof env[k]==='string')out[k]=env[k];
 out.QA_ADAPTIVE_RELEASE='1';out.QA_REQUIRE_FULL='1';out.QA_TRUSTED_SCOPE='0';
 return out;
}
export function credentialedAdapterEnv(env,approvedTarget){
 // The caller has already verified this Worker against the immutable target
 // digest in stateOf. Reproduce the existing runner's explicit QA-only
 // confirmation, never accept a target supplied by an input or environment.
 assert.equal(env.CANDIDATE_RELEASE_ACK,'qa-only');
 assert.ok(env.CLOUDFLARE_API_TOKEN&&env.CLOUDFLARE_ACCOUNT_ID);
 const {worker,confirmationKey}=approvedTarget;
 assert.ok(typeof worker==='string'&&worker.length>0);
 assert.match(confirmationKey,/^[A-Z][A-Z0-9_]*_QA_DEPLOY_CONFIRM$/);
 return {...safeValidationEnv(env),CANDIDATE_RELEASE_ACK:'qa-only',
  [confirmationKey]:worker,
  CLOUDFLARE_API_TOKEN:env.CLOUDFLARE_API_TOKEN,
  CLOUDFLARE_ACCOUNT_ID:env.CLOUDFLARE_ACCOUNT_ID,
  ...(typeof env.QA_RECEIPT_URL==='string'?{QA_RECEIPT_URL:env.QA_RECEIPT_URL}:{})};
}
function trackedFiles(cwd){return git(cwd,'ls-files','-z').split('\0').filter(Boolean);}
function actualFiles(cwd,{all=false}={}){
 const files=[];
 function walk(d){for(const e of readdirSync(d,{withFileTypes:true})){
  if(!all&&(e.name==='.git'||e.name==='node_modules'))continue;
  const p=join(d,e.name),f=relative(cwd,p);
  if(e.isDirectory())walk(p);else if(e.isFile()||e.isSymbolicLink())files.push(f);else throw Error('unsupported filesystem entry');
 }}
 walk(cwd);return files;
}
export function assertFinalInventory(cwd,plan){
 // Check generated/ignored files as well as the tracked test list after all
 // gates, before issuing the one-time publish record.
 const actual=checkedInventory(trackedFiles(cwd),actualFiles(cwd),plan.inventory);
 assert.deepEqual(actual,plan.inventory,'final inventory differs from approved plan');
}
export function validationGuard({maxMs,now=()=>performance.now(),signals=process}){
 assert.ok(Number.isFinite(maxMs)&&maxMs>0);
 const controller=new AbortController(),deadline=now()+maxMs;
 const stop=()=>controller.abort();
 const timer=setTimeout(stop,maxMs);
 for(const name of ['SIGINT','SIGTERM'])signals.on(name,stop);
 return {controller,check(){
  if(now()>=deadline)stop();
  assert.ok(!controller.signal.aborted,'formal validation cancelled or expired');
 },close(){
  clearTimeout(timer);
  for(const name of ['SIGINT','SIGTERM'])signals.removeListener(name,stop);
  stop();
 }};
}
function regular(cwd,f){
 assert.ok(!f.startsWith('/')&&!f.split('/').some(x=>!x||x==='.'||x==='..'));
 const p=join(cwd,f);assert.ok(lstatSync(p).isFile()&&!lstatSync(p).isSymbolicLink());
 assert.equal(realpathSync(p),p,'symlink or escape');
 return readFileSync(p);
}
function stateOf(cwd,pilot){
 assert.equal(git(cwd,'rev-parse','HEAD'),pilot.candidate);
 assert.equal(git(cwd,'status','--porcelain'),'');
 const adapter='scripts/qa-formal-core-adapter.mjs';
 assert.equal(hash(regular(cwd,adapter)),pilot.adapterSha256);
 const script=regular(cwd,'scripts/qa-direct-release.mjs').toString('utf8');
 const target=assertApprovedQaTarget(script,regular(cwd,'wrangler.qa.jsonc').toString('utf8'));
 const confirmation=script.match(/assert\.equal\(process\.env\.([A-Z_][A-Z0-9_]*),\s*QA,/);
 assert.ok(confirmation&&/^[A-Z][A-Z0-9_]*_QA_DEPLOY_CONFIRM$/.test(confirmation[1]),'existing exact QA confirmation must be preserved');
 return {worker:target,confirmationKey:confirmation[1]};
}
export function deploymentFingerprint(cwd){
 cwd=realpathSync(cwd);
 const tracked=trackedFiles(cwd).sort().map(f=>[f,hash(regular(cwd,f))]);
 const dist=join(cwd,'dist');assert.ok(lstatSync(dist).isDirectory()&&!lstatSync(dist).isSymbolicLink());
 const built=actualFiles(dist,{all:true}).sort().map(f=>[f,hash(regular(dist,f))]);
 assert.ok(built.length>0&&tracked.length>0);
 return {tracked:hash(canonical(tracked)),dist:hash(canonical(built)),files:built.length};
}
export function completeGates(gates){
 assert.ok(Array.isArray(gates)&&gates.length===51);
 for(let i=0;i<51;i++){const g=gates[i];assert.equal(g.number,i+1);assert.equal(g.total,51);assert.equal(g.status,'pass');}
}
export function makeValidationRecord({plan,snapshot,gates,joined,fingerprint}){
 checkPlan(plan);completeGates(gates);
 assert.equal(joined.protocol,'formal-core-joined-v1');assert.equal(joined.planDigest,plan.digest);
 assert.equal(joined.files,plan.inventory.length);
 assert.ok(hex(fingerprint.tracked)&&hex(fingerprint.dist)&&fingerprint.files>0);
 assert.equal(snapshot.source,plan.bindings.baseline);
 return {version:1,binding:plan.bindings,planDigest:plan.digest,snapshotDigest:hash(canonical(snapshot)),joinedDigest:hash(canonical(joined)),gates:51,fingerprint};
}
export function requireValidationRecord({record,plan,snapshot,fingerprint}){
 checkPlan(plan);
 assert.equal(record.version,1);assert.deepEqual(record.binding,plan.bindings);
 assert.equal(record.planDigest,plan.digest);assert.equal(record.snapshotDigest,hash(canonical(snapshot)));
 assert.ok(hex(record.joinedDigest));assert.equal(record.gates,51);
 assert.deepEqual(record.fingerprint,fingerprint);
 return record;
}
function readJson(path){assert.ok(lstatSync(path).isFile()&&!lstatSync(path).isSymbolicLink());return JSON.parse(readFileSync(path,'utf8'));}
function save(path,data,check=()=>{}){
 const temp=path+'.tmp';check();
 writeFileSync(temp,canonical(data),{flag:'wx',mode:0o600});
 try{check();renameSync(temp,path);}catch(e){rmSync(temp,{force:true});throw e;}
}
function takeRecord(path){const used=path+'.consumed';assert.ok(!existsSync(used));renameSync(path,used);return readJson(used);}
const history=trustedHistory;
const policy=()=>readJson(join(root,'.github/qa-formal-core-pilot.json'));
function planFor(cwd,pilot){
 return makePlan({bindings:{candidate:pilot.candidate,baseline:pilot.baseline,controller:process.env.GITHUB_SHA,lock:hash(regular(cwd,'package-lock.json')),runId:Number(process.env.GITHUB_RUN_ID),attempt:Number(process.env.GITHUB_RUN_ATTEMPT),workflowId:428897690,workflow:workflowPath,repository:process.env.GITHUB_REPOSITORY,node:process.version,platform:process.platform,arch:process.arch},tracked:trackedFiles(cwd),discovered:actualFiles(cwd),history});
}
function strictCI(){assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.GITHUB_REF,'refs/heads/main');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);assert.equal(process.env.GITHUB_TRIGGERING_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);}
function pilotOf(){const p=selectPilot(policy(),{operation:'release',candidate:process.env.EXPECTED_CANDIDATE,baseline:process.env.EXPECTED_BASELINE,event:process.env.GITHUB_EVENT_NAME});assert.ok(p,'formal core pilot is not enabled for this exact candidate');return p;}
function checkSnapshot(snapshot,pilot){
 assert.equal(snapshot.source,pilot.baseline);
 assert.ok(typeof snapshot.qaVersionId==='string'&&snapshot.qaVersionId.length>0&&typeof snapshot.coreVersionId==='string'&&snapshot.coreVersionId.length>0);
 assert.equal(snapshot.lane,'core');
 assert.ok(Object.keys(snapshot).every(k=>['source','qaVersionId','coreVersionId','lane'].includes(k)));
}
async function callAdapter(cwd,op,input,result,env,signal){
 // Adapter is an exact hashed reviewed module. The trusted controller calls
 // only these fixed functions; no public skip-test CLI flag is introduced.
 const code=`import {readFileSync,writeFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';const [file,op,input,out]=process.argv.slice(1);const m=await import(pathToFileURL(file));if(typeof m[op]!=='function')throw Error('missing adapter method');const result=await m[op](JSON.parse(readFileSync(input,'utf8')));writeFileSync(out,JSON.stringify(result),{flag:'wx',mode:0o600});`;
 const log=join(dirname(result),op+'.log');
 const {openSync,closeSync}=await import('node:fs');const fd=openSync(log,'wx',0o600);
 let child,killTimer,stop;
 try{
  child=spawn(process.execPath,['--input-type=module','-e',code,join(cwd,'scripts/qa-formal-core-adapter.mjs'),op,input,result],{cwd,env,detached:true,stdio:['ignore',fd,fd]});
  stop=()=>{try{process.kill(-child.pid,'SIGTERM');}catch{};if(!killTimer)killTimer=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},2000);};
  signal?.addEventListener('abort',stop,{once:true});
  if(signal?.aborted)stop();
  const status=await new Promise((res,rej)=>{child.once('error',rej);child.once('close',res);});
  signal?.removeEventListener('abort',stop);clearTimeout(killTimer);
  assert.equal(status,0,'staged adapter failed; private logs withheld');
  assert.ok(!signal?.aborted);
  return readJson(result);
 }finally{
  if(stop)signal?.removeEventListener('abort',stop);clearTimeout(killTimer);
  if(child?.pid){try{process.kill(-child.pid,'SIGKILL');}catch{}}
  closeSync(fd);rmSync(log,{force:true});
 }
}
export function normalizedBuild(cwd,candidate,{afterStamp=false}={}){
 const localDist=join(cwd,'dist');assert.ok(lstatSync(localDist).isDirectory()&&!lstatSync(localDist).isSymbolicLink());
 const dist=realpathSync(localDist),meta=JSON.parse(regular(dist,'build-receipt.json').toString('utf8'));
 assert.equal(meta.git,candidate);assert.match(meta.release,/^[0-9a-f]{24}$/);assert.ok(Number.isFinite(Date.parse(meta.built)));
 const all=[];
 for(const f of actualFiles(dist,{all:true})){
  // This receipt is stamped only after the main gate loop. It must be
  // included in the final raw deploymentFingerprint, not cross-shard digest.
  if(f==='qa-build-receipt.json'){
   assert.ok(afterStamp,'unexpected pre-validation QA stamp');
   assert.deepEqual(JSON.parse(regular(dist,f).toString('utf8')),{sourceCommit:candidate});
   continue;
  }
  let b=regular(dist,f);
  if(f==='build-receipt.json'){const j=JSON.parse(b);assert.equal(j.built,meta.built);j.built='TIMESTAMP';b=Buffer.from(JSON.stringify(j));}
  else if(f==='encounter-build-receipt.json'){const j=JSON.parse(b);assert.equal(j.gitHead,candidate);assert.ok(Number.isSafeInteger(j.createdAt));j.createdAt=0;b=Buffer.from(JSON.stringify(j));}
  else if(f.endsWith('.html')){const exact='built:"'+meta.built+'"',v=b.toString('utf8');if(v.includes(exact))b=Buffer.from(v.replace(exact,'built:"TIMESTAMP"'));}
  all.push([f,hash(b)]);
 }
 return {release:meta.release,normalized:hash(canonical(all.sort((a,b)=>a[0].localeCompare(b[0])))),files:all.length};
}
async function externalShard(cwd,pilot,out){
 assert.ok(!process.env.CLOUDFLARE_API_TOKEN&&!process.env.GH_TOKEN&&!process.env.GITHUB_TOKEN);
 const plan=planFor(cwd,pilot),build=normalizedBuild(cwd,pilot.candidate);
 const validator=await import(pathToFileURL(join(cwd,'scripts/qa-full-regression.mjs')).href);
 const work=mkdtempSync(join(process.env.RUNNER_TEMP,'formal-external-'));let n=0;const started=performance.now();
 try{
  const invoke=files=>{
   const ledgerPath=join(work,'ledger-'+(++n)+'.json'),log=join(work,'private-'+n+'.log'),fd=openSync(log,'wx',0o600);
   let result;try{result=spawnSync(process.execPath,['--test','--test-concurrency='+(files.length===1?1:3),'--test-reporter=./scripts/qa-timings.mjs',...files],{cwd,env:{...Object.fromEntries(Object.entries(safeValidationEnv(process.env)).filter(([k])=>!k.startsWith('QA_'))),QA_FILE_VERDICTS:ledgerPath},stdio:['ignore',fd,fd],shell:false,timeout:30*60_000});}finally{closeSync(fd);}
   const status=result.error||result.signal?null:result.status;
   const ledger=validator.validateLedger(readJson(ledgerPath),status,files.length===1?files[0]:undefined);
   assert.ok(ledger);assert.deepEqual([...ledger.all.keys()].sort(),[...files].sort());return {status,ledger};
  };
  const first=invoke(plan.parts[1].files),retry=validator.permittedRetries(first.ledger);
  assert.ok(retry&&retry.length===first.ledger.failed.length);
  const rows=[];
  for(const [file,row] of first.ledger.all){
   let final=row;
   if(retry.includes(file)){const again=invoke([file]);assert.equal(again.status,0);final=again.ledger.all.get(file);assert.equal(final.counts.tests,row.counts.tests);}
   rows.push({id:fileId(file),first:row.counts,final:final.counts,retry:retry.includes(file)});
  }
  stateOf(cwd,pilot);assert.deepEqual(plan,planFor(cwd,pilot));assert.deepEqual(build,normalizedBuild(cwd,pilot.candidate));
  const receipt={protocol:'formal-core-shard-v1',bindings:plan.bindings,planDigest:plan.digest,part:1,build,elapsedMs:Math.max(1,Math.round(performance.now()-started)),rows:rows.sort((a,b)=>a.id.localeCompare(b.id))};
  validateReceipt(plan,receipt,1);writeFileSync(out,canonical(receipt),{flag:'wx',mode:0o600});
  console.log('Formal external shard passed; sanitized proof only.');
 }finally{rmSync(work,{recursive:true,force:true});}
}
async function main(){
 strictCI();
 const op=process.argv[2];
 if(op==='select'){
  const selected=selectPilot(policy(),{operation:process.env.OPERATION,candidate:process.env.EXPECTED_CANDIDATE,baseline:process.env.EXPECTED_BASELINE,event:process.env.GITHUB_EVENT_NAME});
  const {appendFileSync}=await import('node:fs');
  appendFileSync(process.env.GITHUB_OUTPUT,'enabled='+Boolean(selected)+'\n');return;
 }
 const pilot=pilotOf(),cwd=realpathSync(resolve('candidate'));
 assert.ok(cwd.startsWith(realpathSync(process.cwd())+'/'));
 const dir=join(process.env.RUNNER_TEMP,'formal-core-'+process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT);
 const snapshotPath=join(dir,'snapshot.json'),planPath=join(dir,'plan.json'),recordPath=join(dir,'validated.json');
 const approvedTarget=stateOf(cwd,pilot);
 if(op==='external-check'){planFor(cwd,pilot);console.log('Exact external inventory and adapter verified.');return;}
 if(op==='external'){await externalShard(cwd,pilot,join(process.env.RUNNER_TEMP,'proof.json'));return;}
 if(op==='preflight'){
  assert.equal(process.env.CANDIDATE_RELEASE_ACK,'qa-only');assert.ok(process.env.CLOUDFLARE_API_TOKEN&&process.env.CLOUDFLARE_ACCOUNT_ID);
  mkdirSync(dir,{mode:0o700});const plan=planFor(cwd,pilot);save(planPath,plan);
  const input=join(dir,'preflight-input.json');save(input,{candidate:pilot.candidate,baseline:pilot.baseline});
  const snapshot=await callAdapter(cwd,'preflight',input,snapshotPath,credentialedAdapterEnv(process.env,approvedTarget),AbortSignal.timeout(120000));
  checkSnapshot(snapshot,pilot);return;
 }
 assert.ok(existsSync(dir));
 const plan=readJson(planPath),snapshot=readJson(snapshotPath);checkSnapshot(snapshot,pilot);assert.deepEqual(plan,planFor(cwd,pilot));
 if(op==='validate'){
  assert.ok(!process.env.CLOUDFLARE_API_TOKEN&&!process.env.CLOUDFLARE_ACCOUNT_ID);
  assert.ok(process.env.GH_TOKEN);
  const bridge=createGate49Bridge(plan,{root:dir}),maxMs=60*60_000;
  const guard=validationGuard({maxMs}),controller=guard.controller;
  try {
   const input=join(dir,'validation-input.json');save(input,{snapshot,plan});
   const wait=bridge.run({token:process.env.GH_TOKEN,signal:controller.signal,maxMs,localGraceMs:240000}).then(permit=>{if(permit.body.outcome!=='success'){controller.abort();throw Error('formal gate49 proof rejected');}return permit.body.joined;});
   const child=callAdapter(cwd,'validate',input,join(dir,'product-verdict.json'),{...safeValidationEnv(process.env),...bridge.childEnv},controller.signal);
   let verdict,joined;
   try{[verdict,joined]=await Promise.all([child,wait]);}catch(e){controller.abort();await Promise.allSettled([child,wait]);throw e;}
   guard.check();stateOf(cwd,pilot);
   assert.equal(verdict.candidate,pilot.candidate);assert.equal(verdict.planDigest,plan.digest);
   // Candidate writes exact QA build receipt before reporting validation complete.
   const receipt=JSON.parse(regular(cwd,'dist/qa-build-receipt.json').toString('utf8'));
   assert.deepEqual(receipt,{sourceCommit:pilot.candidate});
   assert.deepEqual(normalizedBuild(cwd,pilot.candidate,{afterStamp:true}),joined.build);
   assertFinalInventory(cwd,plan);
   const record=makeValidationRecord({plan,snapshot,gates:verdict.gates,joined,fingerprint:deploymentFingerprint(cwd)});
   // Synchronous filesystem hashing can run past the timer's deadline.
   // Yield for pending process signals and check monotonic time again.
   await new Promise(resolve=>setImmediate(resolve));guard.check();
   save(recordPath,record,()=>guard.check());console.log('Formal core 51 gates validated; no deployment attempted.');
  }finally{guard.close();bridge.close();}
  return;
 }
 if(op==='publish'){
  assert.equal(process.env.CANDIDATE_RELEASE_ACK,'qa-only');assert.ok(process.env.CLOUDFLARE_API_TOKEN&&process.env.CLOUDFLARE_ACCOUNT_ID);
  const record=takeRecord(recordPath);requireValidationRecord({record,plan,snapshot,fingerprint:deploymentFingerprint(cwd)});
  const input=join(dir,'publish-input.json');save(input,{plan,snapshot,record});
  const result=await callAdapter(cwd,'publish',input,join(dir,'publication.json'),credentialedAdapterEnv(process.env,approvedTarget),AbortSignal.timeout(5*60_000));
  assert.deepEqual(result,{candidate:pilot.candidate,qaOnly:true,originVerified:true});
  console.log('Isolated QA-only release passed its private safety and origin checks.');return;
 }
 throw Error('unknown formal core operation');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Formal core stage failed; no fallback release authorized.');process.exitCode=1;});
