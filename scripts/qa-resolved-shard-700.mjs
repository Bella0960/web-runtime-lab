// Exact ordinary candidate and exact failed test-file retry. No generic override.
export const PRIOR={run:52656967527,job:162955707036,controller:'0e7046f28d4c18c35d0ac24b07d625a6d4f0bd17',candidate:'66d3f23d3cda65289645a5422f7b593e503d73a3'};
export const RETEST={run:52659987374,job:162965603482,controller:'79d8241c76343fb49df5f0ef0771c95200bae368'};
const owner=r=>r.actor?.login===r.repository?.owner?.login&&typeof r.actor?.login==='string'&&r.triggering_actor?.login===r.actor.login;
const same=(r,p,branch,path,outcome)=>r.id===p.run&&r.head_sha===p.controller&&r.head_branch===branch&&r.path===path&&r.event==='push'&&r.run_attempt===1&&r.status==='completed'&&r.conclusion===outcome&&owner(r);
const checked=(job,names,states)=>job.status==='completed'&&job.steps?.length===names.length&&job.steps.every((s,i)=>s.status==='completed'&&s.name===names[i]&&s.conclusion===states[i]);
const failureNames=['Set up job','Run actions/checkout@v4','Run actions/setup-node@v4','Public content guard','Recheck owner approval and exact candidate under release lock','Fetch public candidate source without cross-repository credentials','Validate candidate and approved branch without exposing private paths','Select the reviewed pinned browser cache','Restore only pinned browser binaries','Prepare trusted pinned binaries before any candidate code','Save only trusted browser binaries before any candidate code','Verify once without deployment credentials','Require full checks if recent regression is unresolved','Automatically select scope, validate and publish QA once','Write public scheduled publication receipt','Archive public scheduled publication receipt','Clear persisted private checkout credentials','Post Run actions/setup-node@v4','Post Run actions/checkout@v4','Complete job'];
const failureStates=['success','success','success','success','skipped','success','success','success','success','skipped','skipped','skipped','success','failure','skipped','skipped','success','skipped','success','success'];
export function exactFailed700(run,jobs){
 const expected=[[162955652185,'preflight','success'],[162955653989,'request-contract','skipped'],[PRIOR.job,'QA request '+PRIOR.candidate,'failure'],[162955708481,'Owner approval ${{ needs.preflight.outputs.sha }}','skipped'],[162964681862,'Full QA regression ${{ needs.preflight.outputs.sha }}','skipped']];
 return same(run,PRIOR,'main','.github/workflows/reusable-qa-request.yml','failure')&&jobs?.length===expected.length&&expected.every(([id,name,c])=>jobs.some(j=>j.id===id&&j.name===name&&j.status==='completed'&&j.conclusion===c))&&checked(jobs.find(j=>j.id===PRIOR.job),failureNames,failureStates);
}
export function exactFailureLog700(log){
 if(typeof log!=='string'||!log.includes('Complete job name: QA request '+PRIOR.candidate)||!log.includes('EXPECTED_SHA: '+PRIOR.candidate)||!log.includes('QA_REQUIRE_FULL: 1'))return false;
 const records=[...log.matchAll(/^\S+ SEALED_QA_GATE:(\d+)\/(\d+):(start|pass|fail):(\d+)ms\r?$/gm)];
 if(records.length!==98||!records.every((v,i)=>Number(v[1])===Math.floor(i/2)+1&&v[2]==='51'&&v[3]===(i===97?'fail':i%2?'pass':'start')&&Number(v[4])>=0))return false;
 const stages=[...log.matchAll(/^\S+ SEALED_QA_STAGE:([^\r\n]+)\r?$/gm)].map(x=>x[1]);
 if(stages.join(',')!=='preflight,regression')return false;
 const locations=[...log.matchAll(/^\S+ +tests\/([^\r\n]+)\r?$/gm)].map(x=>x[1]);
 return locations.length===1&&locations[0]==='workbench-complete-beauty.browser.test.mjs:8 [ERR_ASSERTION]'&&log.includes('Error: Candidate validation stopped at adaptive-tests; private logs were withheld')&&!log.includes('Isolated QA-only release passed its private safety and origin checks.');
}
export function exactRetest700(run,jobs){
 const j=jobs?.[0],names=['Set up job','Run actions/setup-node@v4','Exact 700, no deploy credentials','Unchanged exact failed test file (six real paths)','Post Run actions/setup-node@v4','Complete job'];
 return same(run,RETEST,'qa/workbench-700-failure-proof','.github/workflows/qa-workbench-700-proof.yml','success')&&jobs.length===1&&j.id===RETEST.job&&j.name==='proof'&&j.conclusion==='success'&&checked(j,names,names.map(()=> 'success'));
}
export function exactRetestLog700(log){
 if(typeof log!=='string'||!log.includes(PRIOR.candidate))return false;
 const expected=['chromium','webkit'].flatMap(engine=>['bubble-layers','chat-interface-surface','theme-package-interface'].map(script=>'workbench integrated '+script+'.browser.mjs '+engine));
 const rows=[...log.matchAll(/^\S+ (ok|not ok) (\d+) - (workbench integrated [^\r\n]+)\r?$/gm)];
 return rows.length===6&&rows.every((r,i)=>r[1]==='ok'&&Number(r[2])===i+1&&r[3]===expected[i])&&['tests 6','pass 6','fail 0','cancelled 0','skipped 0'].every(m=>new RegExp('^\\S+ # '+m+'\\r?$','m').test(log));
}
async function readLog(repository,token,id){
 let r=await fetch('https://api.github.com/repos/'+repository+'/actions/jobs/'+id+'/logs',{headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json'},redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(20000)});
 if([301,302,303,307,308].includes(r.status)){
  const u=new URL(r.headers.get('location'));if(u.protocol!=='https:'||u.username||u.password)throw Error('Unsafe log URL');
  r=await fetch(u.href,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
 }
 if(r.status!==200||!r.body||Number(r.headers.get('content-length'))>16000000)throw Error('Immutable log unavailable');
 const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let result='',size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16000000){await reader.cancel();throw Error('Immutable log too large');}result+=decoder.decode(value,{stream:true});}
 return result+decoder.decode();
}
export async function verifyFailedShard700({repository,token,candidate,loadRun,loadJobs}){
 if(candidate!==PRIOR.candidate||!/^[\w.-]+\/[\w.-]+$/.test(repository||'')||!token)return false;
 try{
  const original=loadRun(PRIOR.run),retest=loadRun(RETEST.run);
  if(!exactFailed700(original,loadJobs(PRIOR.run))||!exactRetest700(retest,loadJobs(RETEST.run))||!(Date.parse(retest.created_at)>Date.parse(original.updated_at)))return false;
  const [failed,passed]=await Promise.all([readLog(repository,token,PRIOR.job),readLog(repository,token,RETEST.job)]);
  return exactFailureLog700(failed)&&exactRetestLog700(passed);
 }catch{return false;}
}
