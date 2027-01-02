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
import {runProofShard} from './qa-gate49-product-local.mjs';
import {trackedFiles,actualFiles,regular,assertFinalInventory,normalizedBuild} from './qa-gate49-fs.mjs';
export {assertFinalInventory,normalizedBuild} from './qa-gate49-fs.mjs';
import {assertApprovedQaTarget} from './qa-target-guard.mjs';
import {summarizeSealedFailure,summarizeSealedNodeFailures,summarizeSealedBrowserFailure,createSealedGateProgress,receiptStage} from './sealed-failure-summary.mjs';
import {readReusedExternalProof} from './qa-gate49-artifact.mjs';
import {earlierGateFiles,verifyShadowLedger} from './qa-gate49-dedup.mjs';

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
// These modules execute in both the product and trusted controller. Reject
// version drift before running the candidate, never fall back to older copies.
const sharedProofModules=['scripts/qa-gate49-baseline.json','scripts/qa-gate49-dedup.mjs','scripts/qa-gate49-fs.mjs','scripts/qa-gate49-permit.mjs','scripts/qa-gate49-product-local.mjs','scripts/qa-gate49-proof.mjs'];
export function assertSharedProofParity(cwd,control=root){
 for(const file of sharedProofModules)assert.equal(hash(regular(cwd,file)),hash(regular(control,file)),'shared proof version mismatch: '+file);
}
function stateOf(cwd,pilot){
 assert.equal(git(cwd,'rev-parse','HEAD'),pilot.candidate);
 assert.equal(git(cwd,'status','--porcelain'),'');
 const adapter='scripts/qa-formal-core-adapter.mjs';
 assert.equal(hash(regular(cwd,adapter)),pilot.adapterSha256);
 assertSharedProofParity(cwd);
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
const reuseFiles=["scripts/qa-gate49-proof.mjs","scripts/qa-gate49-product-local.mjs","scripts/qa-gate49-fs.mjs","scripts/qa-gate49-permit.mjs","scripts/qa-gate49-baseline.json","scripts/qa-browser-cache.mjs"];
export function selectExternalReuse(config,pilot,{hashObject=(file)=>git(root,'hash-object',file)}={}){
 if(!pilot||!config||config.enabled!==true||config.candidate!==pilot.candidate)return null;
 assert.equal(config.version,1);assert.equal(config.baseline,pilot.baseline);
 assert.ok(sha(config.priorController)&&hex(config.archiveSha256));
 for(const k of ['priorRunId','priorAttempt','jobId','artifactId'])assert.ok(Number.isSafeInteger(config[k])&&config[k]>0);
 assert.deepEqual(Object.keys(config.contract).sort(),[...reuseFiles].sort());
 for(const f of reuseFiles){assert.ok(sha(config.contract[f]));assert.equal(hashObject(f),config.contract[f],'external validation contract changed');}
 return config;
}
const reusePolicy=()=>readJson(join(root,'.github/qa-formal-core-reuse.json'));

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
// Diagnostics only: never share raw sealed output or trust it as a gate receipt.
// Re-emit the fixed schema and tracked-file hashes only, with bounded counts.
export function summarizeLocalShardDiagnostics(sealed,tracked){
 const ids=new Set(tracked.map(fileId)),results=[];
 const reasons=new Set(['wrapper-failed','test-failed','unsafe-count','historical-floor','missing-wrapper']);
 for(const line of sealed.split(/\r?\n/)){
  if(!line.startsWith('FORMAL_SHARD_DIAGNOSTIC:')||line.length>16384)continue;
  let d;try{d=JSON.parse(line.slice('FORMAL_SHARD_DIAGNOSTIC:'.length));}catch{continue;}
  if(!d||d.part!==0||!['pass','fail','incomplete'].includes(d.exit)||!['present','missing'].includes(d.ledger)||!Number.isSafeInteger(d.selected)||d.selected<1||d.selected>ids.size||!Number.isSafeInteger(d.completed)||d.completed<0||d.completed>d.selected||!Array.isArray(d.issues)||d.issues.length>40)continue;
  if(!d.issues.every(x=>x&&ids.has(x.id)&&reasons.has(x.reason)))continue;
  results.push({part:0,exit:d.exit,ledger:d.ledger,selected:d.selected,completed:d.completed,issues:d.issues.map(x=>({id:x.id,reason:x.reason}))});
  if(results.length===4)break;
 }
 return results;
}
async function callAdapter(cwd,op,input,result,env,signal){
 // Adapter is an exact hashed reviewed module. The trusted controller calls
 // only these fixed functions; no public skip-test CLI flag is introduced.
 const code=`import {readFileSync,writeFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';const [file,op,input,out]=process.argv.slice(1);const m=await import(pathToFileURL(file));if(typeof m[op]!=='function')throw Error('missing adapter method');const result=await m[op](JSON.parse(readFileSync(input,'utf8')));writeFileSync(out,JSON.stringify(result),{flag:'wx',mode:0o600});`;
 const log=join(dirname(result),op+'.log');
 const {openSync,closeSync}=await import('node:fs');const fd=openSync(log,'wx',0o600);
 let child,killTimer,stop;
 const observed=[],parseProgress=createSealedGateProgress();
 const telemetry=op==='validate';
 try{
  child=spawn(process.execPath,['--input-type=module','-e',code,join(cwd,'scripts/qa-formal-core-adapter.mjs'),op,input,result],{cwd,env:telemetry?{...env,SEALED_QA_GATE_FD:'3',QA_LEDGER_DIAGNOSTICS:'1'}:env,detached:true,stdio:telemetry?['ignore',fd,fd,'pipe']:['ignore',fd,fd]});
  if(telemetry)child.stdio[3].on('data',chunk=>{for(const row of parseProgress(chunk)){observed.push(row);console.log('FORMAL_QA_GATE:'+row.number+'/'+row.total+':'+row.status+':'+row.elapsedMs+'ms');}});
  stop=()=>{try{process.kill(-child.pid,'SIGTERM');}catch{};if(!killTimer)killTimer=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},2000);};
  signal?.addEventListener('abort',stop,{once:true});
  if(signal?.aborted)stop();
  const status=await new Promise((res,rej)=>{child.once('error',rej);child.once('close',res);});
  signal?.removeEventListener('abort',stop);clearTimeout(killTimer);
  if(status!==0&&op==='validate'){
   try{
    if(lstatSync(log).size<=64*1024*1024){
     const sealed=readFileSync(log,'utf8'),source=regular(cwd,'scripts/qa-direct-release.mjs').toString('utf8');
     const paths=trackedFiles(cwd).filter(p=>/^tests\/[A-Za-z0-9._-]+\.test\.(mjs|js)$/.test(p));
     const locations=summarizeSealedNodeFailures(sealed,paths.map(p=>p.slice(6))).map(x=>({id:fileId('tests/'+x.file),line:x.line,code:x.code}));
     const internalLine=sealed.match(/qa-gate49-product-local\.mjs:([0-9]{1,5}):[0-9]{1,5}/);
     console.error('FORMAL_LOCAL_DIAGNOSTIC:'+JSON.stringify({stage:receiptStage(observed,summarizeSealedFailure(source,sealed)),locations,localProofLine:internalLine?Number(internalLine[1]):null,localShard:summarizeLocalShardDiagnostics(sealed,trackedFiles(cwd))}));
     const byId=new Map(trackedFiles(cwd).map(f=>[fileId(f),f]));
     const stage=receiptStage(observed,summarizeSealedFailure(source,sealed));
     const lastGate=observed.at(-1);
     annotate('core validation failed stage='+stage+(lastGate?' gate='+lastGate.number+'/'+lastGate.total+':'+lastGate.status:' gate=none-observed')+' locations='+locations.length);
     for(const loc of locations.slice(0,10))annotate('core validation failed file='+(byId.get(loc.id)||loc.id)+':'+loc.line+' code='+loc.code);
     for(const shard of summarizeLocalShardDiagnostics(sealed,trackedFiles(cwd))){
      annotate('core local shard exit='+shard.exit+' selected='+shard.selected+' completed='+shard.completed+' ledger='+shard.ledger+' issues='+shard.issues.length);
      for(const issue of shard.issues.slice(0,10))annotate('core local shard failed file='+(byId.get(issue.id)||issue.id)+' reason='+issue.reason);
     }
     const browser=summarizeSealedBrowserFailure(sealed);
     if(browser)annotate('core browser failure phase='+browser.phase+' code='+browser.code);
    }else{console.error('FORMAL_LOCAL_DIAGNOSTIC:oversize');annotate('core validation failed diagnostic=oversize');}
   }catch{console.error('FORMAL_LOCAL_DIAGNOSTIC:unclassified');annotate('core validation failed diagnostic=unclassified');}
  }
  assert.equal(status,0,'staged adapter failed; private logs withheld');
  assert.ok(!signal?.aborted);
  return readJson(result);
 }finally{
  if(stop)signal?.removeEventListener('abort',stop);clearTimeout(killTimer);
  if(child?.pid){try{process.kill(-child.pid,'SIGKILL');}catch{}}
  closeSync(fd);rmSync(log,{force:true});
 }
}
// Diagnostic annotations only: surface the already-computed sealed shard
// diagnostic (file + reason + phase) as a public annotation so a failure can
// be located without log access. Never changes the verdict: the original
// error is always rethrown, and no raw sealed output is printed.
export function diagnosticIssueFiles(diag,files){
 const byId=new Map(files.map(f=>[fileId(f),f])),out=[];
 for(const issue of Array.isArray(diag?.issues)?diag.issues:[]){
  const file=byId.get(issue?.id);
  if(file&&typeof issue.reason==='string'&&/^[a-z-]+$/.test(issue.reason))out.push({file,reason:issue.reason});
 }
 return out.slice(0,10);
}
function annotate(message){
 console.error('::error title=Gate49 diagnostic::'+String(message).replace(/[\r\n%]/g,' ').slice(0,900));
}
function rerunFailedFile(cwd,file){
 // Single-file diagnostic rerun after the shard already failed. Captures only
 // the failing location line; raw output stays sealed.
 try{
  const ledger=join(process.env.RUNNER_TEMP||cwd,'gate49-diag-ledger.json');
  const r=spawnSync(process.execPath,['--test','--test-concurrency=1','--test-reporter=./scripts/qa-timings.mjs',file],
   {cwd,env:{...safeValidationEnv(process.env),QA_FILE_VERDICTS:ledger},encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});
  const text=(r.stdout||'')+'\n'+(r.stderr||'');
  const escaped=file.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const m=text.match(new RegExp(escaped+':([0-9]{1,6})'));
  return {status:r.error||r.signal?null:r.status,line:m?Number(m[1]):null};
 }catch{return {status:null,line:null};}
}
// Diagnostic watchdog for the external shard. runProofShard blocks the event
// loop in spawnSync for the whole partition, so a SIGTERM to this process
// leaves no annotation and no phase evidence (run 53299808320, exit 143).
// A sidecar process heartbeats elapsed time as a notice annotation and, if
// the parent dies without writing the done marker, annotates how far the
// shard got (ledger/log presence only; sealed names never leave the runner).
// It never grants or blocks a pass.
function startExternalWatchdog(){
 const startedAt=Date.now(),parentPid=process.pid;
 const doneMarker=join(process.env.RUNNER_TEMP,'gate49-external-done-'+parentPid);
 const code=[
  "import {existsSync,readdirSync,statSync} from 'node:fs';",
  "import {join} from 'node:path';",
  "const [parentPid,doneMarker,startedAt,tmp]=[Number(process.argv[1]),process.argv[2],Number(process.argv[3]),process.argv[4]];",
  "let lastBeat=0;",
  "const alive=()=>{try{process.kill(parentPid,0);return true;}catch{return false;}};",
  "const stats=()=>{let dirs=0,ledger=0,logBytes=0;try{for(const d of readdirSync(tmp)){if(!d.startsWith('formal-shard-'))continue;dirs++;for(const f of readdirSync(join(tmp,d))){const s=statSync(join(tmp,d,f));if(f.startsWith('ledger-'))ledger++;if(f.startsWith('private-'))logBytes+=s.size;}}}catch{}return 'shardDirs='+dirs+' ledgerFiles='+ledger+' privateLogBytes='+logBytes;};",
  "const tick=()=>{const elapsedMs=Date.now()-startedAt;",
  " if(existsSync(doneMarker))process.exit(0);",
  " if(!alive()){console.error('::error title=Gate49 diagnostic::external shard parent terminated elapsedMs='+elapsedMs+' '+stats());process.exit(0);}",
  " if(elapsedMs-lastBeat>=120000){lastBeat=elapsedMs;console.error('::notice title=Gate49 external heartbeat::elapsedMs='+elapsedMs+' '+stats());}};",
  "setInterval(tick,5000);tick();"
 ].join('\n');
 const child=spawn(process.execPath,['--input-type=module','-e',code,String(parentPid),doneMarker,String(startedAt),process.env.RUNNER_TEMP],{stdio:'inherit'});
 child.unref();
 return ()=>{try{writeFileSync(doneMarker,'done');}catch{} try{child.kill();}catch{}};
}


async function externalShard(cwd,pilot,out){
 assert.ok(!process.env.CLOUDFLARE_API_TOKEN&&!process.env.GH_TOKEN&&!process.env.GITHUB_TOKEN);
 const plan=planFor(cwd,pilot);
 const captured=[],originalError=console.error;
 console.error=(...args)=>{const line=args.map(String).join(' ');
  if(line.startsWith('FORMAL_SHARD_'))captured.push(line);originalError(...args);};
 let receipt;
 const stopWatchdog=startExternalWatchdog();
 try{receipt=await runProofShard(cwd,plan,1,process.env);}
 catch(e){
  console.error=originalError;
  try{
   const phase=(captured.find(l=>l.startsWith('FORMAL_SHARD_FAILED_PHASE:'))||'').split(':').pop()||'unknown';
   let named=0;
   for(const line of captured.filter(l=>l.startsWith('FORMAL_SHARD_DIAGNOSTIC:'))){
    let diag;try{diag=JSON.parse(line.slice('FORMAL_SHARD_DIAGNOSTIC:'.length));}catch{continue;}
    for(const {file,reason} of diagnosticIssueFiles(diag,plan.parts[1].files)){
     const rerun=named<3?rerunFailedFile(cwd,file):{status:null,line:null};
     annotate('external shard failed file='+file+(rerun.line?':'+rerun.line:'')+' reason='+reason+' phase='+phase+
      ' selected='+diag.selected+' completed='+diag.completed+' ledger='+diag.ledger+
      ' diagnostic-rerun='+(rerun.status===0?'passed':rerun.status===null?'incomplete':'failed'));
     named++;
    }
    if(!named)annotate('external shard failed phase='+phase+' exit='+diag.exit+' selected='+diag.selected+
     ' completed='+diag.completed+' ledger='+diag.ledger+' issues=none-named');
   }
   if(!captured.some(l=>l.startsWith('FORMAL_SHARD_DIAGNOSTIC:')))
    annotate('external shard failed phase='+phase+' diagnostic=missing');
  }catch{annotate('external shard failed diagnostic=unclassified');}
  throw e;
 }finally{console.error=originalError;stopWatchdog();}
 stateOf(cwd,pilot);assert.deepEqual(plan,planFor(cwd,pilot));
 writeFileSync(out,canonical(receipt),{flag:'wx',mode:0o600});
 console.log('Formal external shard passed; sanitized proof only.');
}
async function main(){
 strictCI();
 const op=process.argv[2];
 if(op==='select'){
  const selected=selectPilot(policy(),{operation:process.env.OPERATION,candidate:process.env.EXPECTED_CANDIDATE,baseline:process.env.EXPECTED_BASELINE,event:process.env.GITHUB_EVENT_NAME});
  const {appendFileSync}=await import('node:fs');
  appendFileSync(process.env.GITHUB_OUTPUT,'enabled='+Boolean(selected)+'\nreuse_external='+Boolean(selectExternalReuse(reusePolicy(),selected))+'\n');return;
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
   const reuse=selectExternalReuse(reusePolicy(),pilot);
   if(reuse)console.log('FORMAL_REUSE_EXTERNAL:'+reuse.priorRunId+':'+reuse.artifactId);
   const reader=reuse?args=>readReusedExternalProof({...args,pin:reuse}):undefined;
   const wait=bridge.run({token:process.env.GH_TOKEN,signal:controller.signal,maxMs,localGraceMs:240000,...(reader?{reader}:{})}).then(permit=>{if(permit.body.outcome!=='success'){const reason=permit.body.reason;console.error('FORMAL_JOIN_FAILURE:'+(['external-failed','local-failed','join-failed','deadline','aborted'].includes(reason)?reason:'unknown'));controller.abort();throw Error('formal gate49 proof rejected');}return permit.body.joined;});
   const child=callAdapter(cwd,'validate',input,join(dir,'product-verdict.json'),{...safeValidationEnv(process.env),...bridge.childEnv},controller.signal);
   let verdict,joined;
   try{[verdict,joined]=await Promise.all([child,wait]);}catch(e){controller.abort();await Promise.allSettled([child,wait]);throw e;}
   guard.check();stateOf(cwd,pilot);
   assert.equal(verdict.candidate,pilot.candidate);assert.equal(verdict.planDigest,plan.digest);
   // Dedup941 shadow step: gate 49 ran the full inventory; reconcile the
   // earlier-gate ledger captured during gates 1-48 against both shard
   // receipts. Inconsistency stops the release before publish; a match
   // enables nothing by itself (step 2 is a separate pin).
   const pkgScripts=JSON.parse(regular(cwd,'package.json').toString('utf8')).scripts;
   const runner=regular(cwd,'scripts/qa-direct-release.mjs').toString('utf8');
   const list=runner.slice(runner.indexOf('const TESTS = ['),runner.indexOf('// Child processes'));
   const entries=[...list.matchAll(/\[('npm'|'node'), \[([^\]]*)\]\]/g)].map(m=>[m[1].slice(1,-1),[...m[2].matchAll(/'([^']*)'/g)].map(x=>x[1])]);
   const byId=new Map(plan.inventory.map(f=>[fileId(f),f]));
   const gate49Rows=bridge.joinedRows().map(r=>({file:byId.get(r.id),tests:r.tests}));
   const shadow=verifyShadowLedger({inventory:plan.inventory,minimumCounts:plan.minimumCounts,
    ledger:verdict.shadowLedger,gate49Rows,candidate:pilot.candidate,
    runId:plan.bindings.runId,attempt:plan.bindings.attempt,
    earlierFiles:earlierGateFiles(pkgScripts,entries)});
   console.error('::notice title=Gate49 dedup shadow::earlierFiles='+shadow.earlierFiles+
    ' earlierTests='+shadow.earlierTests+' mergedTotal='+shadow.totalTests+' fullTotal='+shadow.fullTotal);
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
