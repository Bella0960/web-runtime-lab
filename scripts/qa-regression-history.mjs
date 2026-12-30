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
  if(run.event!=='schedule'||run.status!=='completed'||run.conclusion!=='failure'||![5,6].includes(jobs.length))return false;
  const pre=jobs.filter(j=>j.name==='preflight');
  if(pre.length!==1||pre[0].status!=='completed'||pre[0].conclusion!=='failure')return false;
  const steps=pre[0].steps;
  const expected=[["Set up job","success"],["Run actions/checkout@v4","success"],["Run actions/setup-node@v4","success"],["Validate immutable request","skipped"],["Pull exact candidate from successful source handoff","failure"],["Post Run actions/setup-node@v4","skipped"],["Post Run actions/checkout@v4","success"],["Complete job","success"]];
  if(jobs.length===6)expected.splice(5,0,['Select exact reviewed formal core pilot','skipped']);
  if(!Array.isArray(steps)||steps.length!==expected.length||!expected.every(([name,conclusion],i)=>
    steps[i]?.status==='completed'&&steps[i]?.name===name&&steps[i]?.conclusion===conclusion))return false;
  const suffix=' ${{ needs.preflight.outputs.sha }}';
  const names=['request-contract','Owner approval'+suffix,'QA request'+suffix,'Full QA regression'+suffix];
  if(jobs.length===6)names.push('Gate 49 external'+suffix);
  return names.every(name=>{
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
export function clearHistory(daily,requests,current,loadJobs,recovered=()=>false,resolvedAttempt=()=>false){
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
  for(const run of requests.workflow_runs){
    if(run.id===current || run.event==='pull_request')continue;
    if(!['push','schedule','workflow_dispatch'].includes(run.event))return false;
    if(run.status!=='completed')return false;
    const jobs=jobsOf(run);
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
    const formal=release.steps?.some(s=>s.name==='Formal core validate once without deployment credentials'&&s.conclusion==='success');
    const external=jobs.filter(j=>j.name.startsWith('Gate 49 external '));
    if(formal){
      if(external.length!==1||external[0].conclusion!=='success'||external[0].name!=='Gate 49 external '+release.name.slice('QA request '.length))return false;
    }else if(external.length>1||external.some(j=>j.conclusion!=='skipped'))return false;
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
    if(!clearHistory(daily,requests,Number(process.env.GITHUB_RUN_ID),id=>read('runs/'+id+'/jobs'),recovered,()=>resolved))process.exitCode=1;
    else if(resolved)console.log('Exact candidate failed-file recheck verified; full background regression remains required.');
  }catch{process.exitCode=1;}
}
