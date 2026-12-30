import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// A single immutable failed post-upload job; never a generic failure override.
export const RECOVERY = Object.freeze({
  run:52652608043, job:162941345522,
  controller:'1156a7b1f5f7344fae313fbe66429aa8b388d831',
  candidate:'8ab66638f15cc3f57a1a80f8bc37b0f5b33c8f91',
  sourceBlob:'89b028d255cb4b1333535cdc25e654b201ab9fd0',
  oldVersion:'b19010ce-03d4-40f9-ad8a-20d4f41086b5',
  version:'c532e679-987d-4bd3-9bbd-8663560c724d',
  core:'b8a8ad2f-0d85-483e-8658-a0c788c0b9c8',
  deployed:'2026-12-30T01:39:53.238489Z'
});
const fail=()=>{throw Error('Exact recovery evidence not satisfied');};
export function exactFailedRun(run,jobs){
  const p=RECOVERY;
  if(run.id!==p.run||run.head_sha!==p.controller||run.head_branch!=='main'||run.event!=='push'||run.status!=='completed'||run.conclusion!=='failure'||run.run_attempt!==1||run.path!=='.github/workflows/reusable-qa-request.yml')return false;
  const expected=[[162941275158,'preflight','success'],[162941276977,'request-contract','skipped'],[p.job,'QA request '+p.candidate,'failure'],[162941346594,'Owner approval ${{ needs.preflight.outputs.sha }}','skipped'],[162953823720,'Full QA regression ${{ needs.preflight.outputs.sha }}','skipped']];
  if(jobs.length!==expected.length||!expected.every(([id,name,conclusion])=>jobs.some(j=>j.id===id&&j.name===name&&j.status==='completed'&&j.conclusion===conclusion)))return false;
  const release=jobs.find(j=>j.id===p.job), steps=release.steps;
  const stepNames=['Set up job','Run actions/checkout@v4','Run actions/setup-node@v4','Public content guard','Recheck owner approval and exact candidate under release lock','Fetch public candidate source without cross-repository credentials','Validate candidate and approved branch without exposing private paths','Select the reviewed pinned browser cache','Restore only pinned browser binaries','Prepare trusted pinned binaries before any candidate code','Save only trusted browser binaries before any candidate code','Verify once without deployment credentials','Require full checks if recent regression is unresolved','Automatically select scope, validate and publish QA once','Write public scheduled publication receipt','Archive public scheduled publication receipt','Clear persisted private checkout credentials','Post Run actions/setup-node@v4','Post Run actions/checkout@v4','Complete job'];
  const expectedStates=['success','success','success','success','skipped','success','success','success','success','success','success','skipped','success','failure','skipped','skipped','success','skipped','success','success'];
  return steps?.length===stepNames.length&&steps.every((s,i)=>s.name===stepNames[i]&&s.conclusion===expectedStates[i]&&s.status==='completed');
}
export function failedLogReason(log){
  const p=RECOVERY;
  if(typeof log!=='string'||!log.includes('Complete job name: QA request '+p.candidate)||!log.includes('EXPECTED_SHA: '+p.candidate))return 'log-candidate';
  const records=[...log.matchAll(/^\S+ SEALED_QA_GATE:(\d+)\/(\d+):(start|pass|fail):(\d+)ms\r?$/gm)];
  if(records.length!==102)return 'log-gate-count';
  if(!records.every((r,i)=>Number(r[1])===Math.floor(i/2)+1&&r[2]==='51'&&r[3]===(i%2?'pass':'start')&&(i%2?Number(r[4])>=0:r[4]==='0')))return 'log-gate-sequence';
  const ordered=['SEALED_QA_STAGE:preflight','SEALED_QA_STAGE:regression','SEALED_QA_STAGE:post-test-guard','SEALED_QA_STAGE:upload','Sanitized QA post-test safety category: owner-origin-receipt','Error: Candidate validation stopped at post-test-safety-gate; private logs were withheld'].map(marker=>log.indexOf(marker));
  if(!ordered.every((n,i)=>n>=0&&(!i||n>ordered[i-1]))||ordered[2]<=records.at(-1).index)return 'log-stage-sequence';
  if(log.includes('SEALED_QA_STAGE:origin-check')||log.includes('Isolated QA-only release passed its private safety and origin checks.'))return 'log-conflicting-success';
  return null;
}
export const exactFailedLog=log=>failedLogReason(log)===null;
export function exactReconciliationRun(run,jobs){
  return run.head_branch==='main'&&run.actor?.login===run.repository?.owner?.login&&typeof run.actor?.login==='string'&&run.triggering_actor?.login===run.actor.login&&Date.parse(run.created_at)>Date.parse(RECOVERY.deployed)&&['push','workflow_dispatch'].includes(run.event)&&run.path==='.github/workflows/qa-reconcile-699.yml'&&run.status==='completed'&&run.conclusion==='success'&&run.run_attempt===1&&jobs.length===1&&jobs[0].name==='Exact read-only recovery proof'&&jobs[0].status==='completed'&&jobs[0].conclusion==='success'&&['Verify immutable prior failed release','Pin exact pretested source without deploy credentials','Verify exact live source and all read-only safety guards'].every(name=>jobs[0].steps?.filter(s=>s.name===name&&s.status==='completed'&&s.conclusion==='success').length===1);
}
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:'pipe',timeout:20000}).trim();
const reasons=new Set(['history-input','run-api','run-json','jobs-api','jobs-json','job-shape','log-api','log-redirect','log-download','log-size','log-encoding','log-candidate','log-gate-count','log-gate-sequence','log-stage-sequence','log-conflicting-success']);
class HistoryFailure extends Error{
  constructor(reason){super('Exact immutable history proof rejected');this.reason=reasons.has(reason)?reason:'history-input';}
}
const reject=reason=>{throw new HistoryFailure(reason);};
async function secureFetch(fetcher,url,options,reason){
  try{return await fetcher(url,{...options,signal:AbortSignal.timeout(20000)});}
  catch{reject(reason);}
}
async function boundedText(response){
  if(Number(response.headers.get('content-length'))>16000000||!response.body)reject('log-size');
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let text='',size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>16000000){await reader.cancel();reject('log-size');}
      text+=decoder.decode(value,{stream:true});
    }
    return text+decoder.decode();
  }catch(error){if(error instanceof HistoryFailure)throw error;reject('log-encoding');}
}
export async function readExactHistory({repository,token,fetcher=fetch}){
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository||'')||typeof token!=='string'||!token)reject('history-input');
  const base='https://api.github.com/repos/'+repository+'/actions/';
  const headers={authorization:'Bearer '+token,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','user-agent':'exact-readonly-recovery'};
  const request=(path,reason)=>secureFetch(fetcher,base+path,{method:'GET',headers,redirect:'manual',cache:'no-store'},reason);
  const json=async(path,phase)=>{
    const response=await request(path,phase+'-api');
    if(response.status!==200)reject(phase+'-api');
    try{return JSON.parse(await boundedText(response));}catch{reject(phase+'-json');}
  };
  const run=await json('runs/'+RECOVERY.run,'run');
  const page=await json('runs/'+RECOVERY.run+'/attempts/1/jobs','jobs');
  if(!Array.isArray(page.jobs)||page.total_count!==page.jobs.length||!exactFailedRun(run,page.jobs))reject('job-shape');
  let response=await request('jobs/'+RECOVERY.job+'/logs','log-api');
  if([301,302,303,307,308].includes(response.status)){
    let location;
    try{location=new URL(response.headers.get('location'));}catch{reject('log-redirect');}
    if(location.protocol!=='https:'||location.username||location.password)reject('log-redirect');
    // The authenticated API issues a temporary read-only log URL. Strip
    // authorization on the download, never print the location or its query.
    response=await secureFetch(fetcher,location.href,{method:'GET',redirect:'error',cache:'no-store'},'log-download');
    if(response.status!==200)reject('log-download');
  }else if(response.status!==200)reject('log-api');
  const reason=failedLogReason(await boundedText(response));
  if(reason)reject(reason);
}
async function verifyHistory(){
  await readExactHistory({repository:process.env.GITHUB_REPOSITORY,token:process.env.GH_TOKEN});
  console.log('Immutable source job: all 51 gates passed in order, stopped after upload before origin proof.');
}
// Reuse the exact approved candidate's read-only guards, not a second weaker
// copy. No candidate deployment/main entry point or child process is invoked.
// The content-addressed source is fixed; any altered/missing section fails.
async function verifyLive(){
  const p=RECOVERY;
  process.chdir('candidate');
  assert.equal(git('rev-parse','HEAD'),p.candidate);
  assert.equal(git('hash-object','scripts/qa-direct-release.mjs'),p.sourceBlob);
  const source=readFileSync('scripts/qa-direct-release.mjs','utf8');
  const slice=(start,end)=>{ const l=source.indexOf(start),r=source.indexOf(end,l);if(l<0||r<=l)fail();return source.slice(l,r); };
  const names=['QA','CORE','FOUNDER','QA_DB','CORE_DB','QA_DO','CORE_DO','QA_SETUP_OPEN','QA_SETUP_CLOSED'];
  const constants=names.map(n=>{const v=source.match(new RegExp('^const '+n+" = '[^']+';$",'m'));if(!v)fail();return v[0];}).join('\n');
  const fragments=slice('async function readCurrentQaSource()', 'function preflightCheckout()')+slice('async function readOnlyFetch(', 'async function verifyCoreMaintenanceIsolation()');
  const guards=new Function('assert','readFileSync','fetch','process',constants+'\n'+fragments+'\nreturn {QA,CORE,cloudflare,cloudflarePreflight,liveWorkerVersion,verifyWorkerPublicRoutes,qaHttpSmoke,verifyOwnerQaOrigin,readCurrentQaSource,verifyQaRuntimeVars,secretNames};')(assert,readFileSync,fetch,process);
  const {QA,CORE,cloudflare,liveWorkerVersion,secretNames}=guards;
  const versionPath=(name)=>'/workers/scripts/'+name+'/deployments';
  const current=await cloudflare(versionPath(QA));
  const deployments=current?.deployments??current;
  assert.ok(Array.isArray(deployments)&&deployments.length>=2);
  const checkDeploy=(d,id)=>d.source==='wrangler'&&d.versions?.length===1&&d.versions[0].version_id===id&&Number(d.versions[0].percentage)===100;
  assert.ok(checkDeploy(deployments[0],p.version)&&checkDeploy(deployments[1],p.oldVersion));
  assert.equal(deployments[0].created_on,p.deployed);
  assert.deepEqual(await liveWorkerVersion(CORE),{versionId:p.core,source:'wrangler'});
  assert.equal(await guards.readCurrentQaSource(),p.candidate);
  const proof=await guards.cloudflarePreflight();
  assert.equal(proof.coreInitialized,true);
  await guards.verifyWorkerPublicRoutes();
  const [old,active,settings]=await Promise.all([cloudflare('/workers/scripts/'+QA+'/versions/'+p.oldVersion),cloudflare('/workers/scripts/'+QA+'/versions/'+p.version),cloudflare('/workers/scripts/'+QA+'/settings')]);
  assert.ok(Array.isArray(old.resources?.bindings)&&Array.isArray(active.resources?.bindings));
  assert.deepEqual(secretNames({bindings:old.resources.bindings}),secretNames(settings));
  assert.deepEqual(secretNames({bindings:active.resources.bindings}),secretNames(settings));
  const config=JSON.parse(readFileSync('wrangler.qa.jsonc','utf8'));
  guards.verifyQaRuntimeVars(settings.bindings,config.vars);
  const binding=n=>settings.bindings.find(b=>b.name===n);
  for(const expected of [config.ai,config.assets])assert.ok(expected?.binding);
  assert.equal(binding(config.ai.binding)?.type,'ai');
  assert.equal(binding(config.assets.binding)?.type,'assets');
  assert.equal(binding(config.durable_objects.bindings[0].name)?.type,'durable_object_namespace');
  assert.equal(binding(config.services[0].binding)?.service,CORE);
  for(const [name,value] of Object.entries(config.vars))assert.equal(binding(name)?.text,value);
  await guards.qaHttpSmoke(true);
  await guards.verifyOwnerQaOrigin(p.candidate);
  assert.deepEqual(await liveWorkerVersion(QA),{versionId:p.version,source:'wrangler'});
  assert.deepEqual(await liveWorkerVersion(CORE),{versionId:p.core,source:'wrangler'});
  console.log('Exact read-only recovery proof completed.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv[2]==='history')await verifyHistory();
    else if(process.argv[2]==='live'){
      // The original guards may print private account count summaries. Never
      // allow those outputs or assertion operands into the public build log.
      const output=console.log;console.log=()=>{};
      try{await verifyLive();}finally{console.log=output;}
      console.log('Exact live safety and origin proof passed.');
    } else fail();
  }catch(error){if(error instanceof HistoryFailure)console.error('Immutable history category: '+error.reason);console.error('Exact recovery proof rejected; no deployment attempted.');process.exitCode=1;}
}
