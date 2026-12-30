// A successful verify or a scheduled no-op must not hide a failed background
// regression. This read-only guard can only require additional validation.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {RECOVERY,exactFailedRun,exactReconciliationRun} from './qa-reconcile-696.mjs';
import {PRIOR,exactFailed700,verifyFailedShard700} from './qa-resolved-shard-700.mjs';
import {RECOVERY as RECOVERY699,exactFailedRun as exactFailedRun699,exactReconciliationRun as exactReconciliationRun699} from './qa-reconcile-699.mjs';

// A discovery-only failed poll cannot have deployed or launched regression.
// Match the complete known controller job graph; a renamed, new, missing or
// partly executed job cannot qualify. Never ignore failure of an actual QA job.
function failedBeforeHandoff(run,jobs){
  if(run.event!=='schedule'||run.status!=='completed'||run.conclusion!=='failure'||jobs.length!==5)return false;
  const pre=jobs.filter(j=>j.name==='preflight');
  if(pre.length!==1||pre[0].status!=='completed'||pre[0].conclusion!=='failure')return false;
  const steps=pre[0].steps;
  const expected=[["Set up job","success"],["Run actions/checkout@v4","success"],["Run actions/setup-node@v4","success"],["Validate immutable request","skipped"],["Pull exact candidate from successful source handoff","failure"],["Post Run actions/setup-node@v4","skipped"],["Post Run actions/checkout@v4","success"],["Complete job","success"]];
  if(!Array.isArray(steps)||steps.length!==expected.length||!expected.every(([name,conclusion],i)=>
    steps[i]?.status==='completed'&&steps[i]?.name===name&&steps[i]?.conclusion===conclusion))return false;
  const suffix=' ${{ needs.preflight.outputs.sha }}';
  return ['request-contract','Owner approval'+suffix,'QA request'+suffix,'Full QA regression'+suffix].every(name=>{
    const m=jobs.filter(j=>j.name===name);
    return m.length===1&&m[0].status==='completed'&&m[0].conclusion==='skipped'&&
      (m[0].steps===null||Array.isArray(m[0].steps)&&m[0].steps.length===0);
  });
}
// Daily deferral is not a passed regression. A complete, successful baseline
// job with the regression job never started is neutral, not positive evidence.
// Incomplete graphs and actual failed/pending daily runs still fail closed.
function exactDailyDeferral(run,jobs){
  if(run.event!=='schedule'||run.status!=='completed'||run.conclusion!=='success'||run.path!=='.github/workflows/qa-live-regression.yml'||jobs.length!==2)return false;
  const baseline=jobs.find(j=>j.name==='baseline'), regression=jobs.find(j=>j.name==='Full QA regression ${{ needs.baseline.outputs.sha }}');
  const expected=['Set up job','Run actions/checkout@v4','Run actions/setup-node@v4','Read canonical live source and avoid overlapping a release','Post Run actions/setup-node@v4','Post Run actions/checkout@v4','Complete job'];
  return baseline?.status==='completed'&&baseline.conclusion==='success'&&baseline.steps?.length===expected.length&&baseline.steps.every((x,i)=>x.status==='completed'&&x.conclusion==='success'&&x.name===expected[i])&&regression?.status==='completed'&&regression.conclusion==='skipped'&&(regression.steps===null||Array.isArray(regression.steps)&&regression.steps.length===0);
}
// One pending background regression may be transparent to this guard, never
// positive evidence: the foreground publish already succeeded, only the
// regression job is unfinished, its candidate is a verified proper ancestor
// of the candidate now being released, and it is at most 45 minutes old.
// Every other run is judged exactly as before, so a failure anywhere in the
// window (including that regression finishing red) still forces full checks
// on the next release. A regression job replaced while pending by the
// single-slot concurrency group is likewise transparent only when it never
// started a step and a newer qualifying pending regression of a verified
// descendant covers it; any other cancelled run fails closed. At most one
// such superseded run may be transparent, it must be strictly older than
// the pending run covering it and inside the same 45-minute window, and a
// pending regression whose steps already concluded failure, cancelled or
// timed_out is a known red regression, never transparent.
export const MAX_PENDING_REGRESSION_AGE_MS=45*60*1000;
const SHA40=/^[0-9a-f]{40}$/;
const PUBLISH_STEP='Automatically select scope, validate and publish QA once';
const INCOMPLETE=new Set(['queued','in_progress','waiting','pending','requested']);
function exactPublishedCandidate(jobs){
  if(!Array.isArray(jobs)||jobs.length!==5)return null;
  const one=name=>{const m=jobs.filter(j=>j?.name===name);return m.length===1?m[0]:null;};
  const regression=jobs.filter(j=>typeof j?.name==='string'&&/^Full QA regression [0-9a-f]{40}$/.test(j.name));
  if(regression.length!==1)return null;
  const sha=regression[0].name.slice('Full QA regression '.length);
  const preflight=one('preflight'),contract=one('request-contract'),request=one('QA request '+sha);
  const approval=jobs.filter(j=>j?.name==='Owner approval '+sha||
    j?.name==='Owner approval ${{ needs.preflight.outputs.sha }}');
  if(!preflight||!contract||!request||approval.length!==1)return null;
  if(preflight.status!=='completed'||preflight.conclusion!=='success')return null;
  if(contract.status!=='completed'||contract.conclusion!=='skipped')return null;
  if(approval[0].status!=='completed'||!['success','skipped'].includes(approval[0].conclusion))return null;
  if(request.status!=='completed'||request.conclusion!=='success'||!Array.isArray(request.steps))return null;
  const publish=request.steps.filter(step=>step?.name===PUBLISH_STEP);
  if(publish.length!==1||publish[0].status!=='completed'||publish[0].conclusion!=='success')return null;
  if(request.steps.some(step=>!['success','skipped'].includes(step?.conclusion)))return null;
  return {sha,regression:regression[0]};
}
function ancestorOf(options,ancestor,descendant){
  if(!SHA40.test(ancestor)||!SHA40.test(descendant)||ancestor===descendant||
     typeof options?.isAncestor!=='function')return false;
  try{return options.isAncestor(ancestor,descendant)===true;}catch{return false;}
}
function pendingRegression(run,jobs,options){
  if(!INCOMPLETE.has(run.status)||run.conclusion!==null||run.run_attempt!==1||
     run.path!=='.github/workflows/reusable-qa-request.yml')return null;
  if(!SHA40.test(options?.candidateSha??'')||!Number.isFinite(options?.nowMs))return null;
  const created=Date.parse(run.created_at);
  if(!Number.isFinite(created)||created>options.nowMs||
     options.nowMs-created>MAX_PENDING_REGRESSION_AGE_MS)return null;
  const exact=exactPublishedCandidate(jobs);
  if(!exact||!INCOMPLETE.has(exact.regression.status)||exact.regression.conclusion!==null||
     !Array.isArray(exact.regression.steps))return null;
  // A step that already failed, was cancelled or timed out is a known red
  // regression, not a pending one, even while the job itself is still
  // finishing. Only completed success/skipped steps and genuinely
  // unfinished steps (no conclusion yet) may be transparent.
  if(exact.regression.steps.some(step=>
    !(step?.status==='completed'&&['success','skipped'].includes(step.conclusion))&&
    !(INCOMPLETE.has(step?.status)&&step.conclusion===null)))return null;
  return ancestorOf(options,exact.sha,options.candidateSha)?{sha:exact.sha,createdMs:created}:null;
}
function supersededRegressionSha(run,jobs,options,pending){
  if(!pending||run.status!=='completed'||run.conclusion!=='cancelled'||run.run_attempt!==1||
     run.path!=='.github/workflows/reusable-qa-request.yml')return null;
  if(!Number.isFinite(options?.nowMs))return null;
  const created=Date.parse(run.created_at);
  // Replaced means strictly older than the pending run that covers it and
  // inside the same freshness window; an ancient, future or out-of-order
  // cancelled run is not evidence of single-slot replacement.
  if(!Number.isFinite(created)||created>=pending.createdMs||
     options.nowMs-created>MAX_PENDING_REGRESSION_AGE_MS)return null;
  const exact=exactPublishedCandidate(jobs);
  if(!exact||exact.regression.status!=='completed'||exact.regression.conclusion!=='cancelled'||
     !(exact.regression.steps===null||
       (Array.isArray(exact.regression.steps)&&exact.regression.steps.length===0)))return null;
  return ancestorOf(options,exact.sha,pending.sha)&&
    ancestorOf(options,exact.sha,options.candidateSha)?exact.sha:null;
}
export function clearHistory(daily,requests,current,loadJobs,recovered=()=>false,resolvedAttempt=()=>false,pendingOptions=null){
  const valid = data=>Number.isInteger(data?.total_count) && data.total_count>=0 &&
    Array.isArray(data.workflow_runs) && data.workflow_runs.length===Math.min(data.total_count,10);
  if(!valid(daily)||!valid(requests)||!Number.isSafeInteger(current))return false;
  function jobsOf(run){
    if(!Number.isSafeInteger(run.id)||run.head_branch!=='main')throw Error('Unverified run');
    const page=loadJobs(run.id);
    if(!page.jobs?.length||page.total_count!==page.jobs.length)throw Error('Incomplete job history');
    return page.jobs;
  }
  if(daily.total_count){
    for(const run of daily.workflow_runs){
      if(run.status!=='completed'||run.conclusion!=='success')return false;
      const jobs=jobsOf(run);
      const results=jobs.filter(job=>job.name.startsWith('Full QA regression '));
      if(results.length!==1)return false;
      if(results[0].conclusion==='skipped'){if(!exactDailyDeferral(run,jobs))return false;continue;}
      if(results[0].conclusion!=='success')return false;
      break;
    }
  }
  let pending=null,superseded=false;
  for(const run of requests.workflow_runs){
    if(run.id===current || run.event==='pull_request')continue;
    if(!['push','schedule','workflow_dispatch'].includes(run.event))return false;
    if(run.status!=='completed'){
      if(pending)return false;
      pending=pendingRegression(run,jobsOf(run),pendingOptions);
      if(!pending)return false;
      continue;
    }
    const jobs=jobsOf(run);
    // At most one superseded cancelled regression may be transparent; a
    // second one means regressions piled up and must force full checks.
    if(!superseded&&supersededRegressionSha(run,jobs,pendingOptions,pending)){superseded=true;continue;}
    if(run.conclusion!=='success'){
      if(failedBeforeHandoff(run,jobs))continue;
      if(run.id===PRIOR.run&&exactFailed700(run,jobs)&&resolvedAttempt()===true)continue;
      // Only this immutable recovery may substitute the completed safety proof.
      if(run.id===RECOVERY.run&&exactFailedRun(run,jobs)&&recovered(RECOVERY.run)===true)return true;
      if(run.id===RECOVERY699.run&&exactFailedRun699(run,jobs)&&recovered(RECOVERY699.run)===true)return true;
      return false;
    }
    const release=jobs.find(job=>job.steps?.some(step=>
      step.name==='Automatically select scope, validate and publish QA once' && step.conclusion==='success'));
    if(!release)continue;
    return release.conclusion==='success' && jobs.every(job=>!job.name.startsWith('Full QA regression ')||
      ['success','skipped'].includes(job.conclusion));
  }
  return false;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const api=path=>JSON.parse(execFileSync('gh',['api','repos/'+process.env.GITHUB_REPOSITORY+'/'+path],
    {encoding:'utf8',stdio:'pipe',timeout:10000,maxBuffer:4000000}));
  const read=path=>api('actions/'+path);
  const jobsFor=id=>{const p=read('runs/'+id+'/jobs');if(p.total_count!==p.jobs?.length)throw Error('Incomplete recovery job history');return p.jobs;};
  try {
    const daily=JSON.parse(readFileSync(process.argv[2],'utf8'));
    const requests=read('workflows/reusable-qa-request.yml/runs?branch=main&per_page=10');
    const recovered=id=>{
      const suffix=id===RECOVERY.run?'696':id===RECOVERY699.run?'699':null;
      if(!suffix)return false;
      const verify=suffix==='696'?exactReconciliationRun:exactReconciliationRun699;
      const page=read('workflows/qa-reconcile-'+suffix+'.yml/runs?branch=main&per_page=1');
      const run=page.workflow_runs?.[0];
      if(!run||!Number.isSafeInteger(run.id)||!verify(run,jobsFor(run.id)))return false;
      const current=process.env.GITHUB_SHA;
      if(!/^[0-9a-f]{40}$/.test(current)||!/^[0-9a-f]{40}$/.test(run.head_sha))return false;
      const comparison=api('compare/'+run.head_sha+'...'+current);
      if(comparison.merge_base_commit?.sha!==run.head_sha)return false;
      for(const path of ['.github/workflows/qa-reconcile-'+suffix+'.yml','scripts/qa-reconcile-'+suffix+'.mjs']){
        const prev=api('contents/'+path+'?ref='+run.head_sha),now=api('contents/'+path+'?ref='+current);
        if(prev.type!=='file'||now.type!=='file'||prev.sha!==now.sha)return false;
      }
      return true;
    };
    const resolved=await verifyFailedShard700({repository:process.env.GITHUB_REPOSITORY,token:process.env.GH_TOKEN,candidate:process.env.EXPECTED_CANDIDATE,loadRun:id=>read('runs/'+id),loadJobs:jobsFor});
    // Ancestry is proven locally in the validated candidate checkout (full
    // clone, HEAD already pinned to EXPECTED_CANDIDATE). No candidate code
    // runs and no API token is passed to git; any doubt fails closed.
    // The existing workflow clones the candidate at ./candidate and runs
    // this guard from the controller root, so default to that checkout;
    // QA_CANDIDATE_DIR may override it when a workflow sets it explicitly.
    const candidateDir=process.env.QA_CANDIDATE_DIR||'candidate';
    const gitEnv={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'};
    delete gitEnv.GH_TOKEN;delete gitEnv.GITHUB_TOKEN;
    const git=(...args)=>execFileSync('git',['-C',candidateDir,
      '-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',...args],
      {encoding:'utf8',stdio:'pipe',timeout:10000,env:gitEnv});
    let checkoutPinned=false;
    try{checkoutPinned=SHA40.test(process.env.EXPECTED_CANDIDATE??'')&&
      git('rev-parse','HEAD').trim()===process.env.EXPECTED_CANDIDATE;}catch{checkoutPinned=false;}
    const isAncestor=(ancestor,descendant)=>{
      if(!checkoutPinned||!SHA40.test(ancestor)||!SHA40.test(descendant)||ancestor===descendant)return false;
      try{git('merge-base','--is-ancestor',ancestor,descendant);return true;}catch{return false;}
    };
    const pendingOptions={candidateSha:process.env.EXPECTED_CANDIDATE,isAncestor,nowMs:Date.now()};
    if(!clearHistory(daily,requests,Number(process.env.GITHUB_RUN_ID),id=>read('runs/'+id+'/jobs'),recovered,()=>resolved,pendingOptions))process.exitCode=1;
    else if(resolved)console.log('Exact candidate failed-file recheck verified; full background regression remains required.');
  }catch{process.exitCode=1;}
}
