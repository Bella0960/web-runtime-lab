// A successful verify or a scheduled no-op must not hide a failed background
// regression. This read-only guard can only require additional validation.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';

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
export function clearHistory(daily,requests,current,loadJobs){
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
    let observed=false;
    for(const run of daily.workflow_runs){
      if(run.status!=='completed'||run.conclusion!=='success')return false;
      const results=jobsOf(run).filter(job=>job.name.startsWith('Full QA regression '));
      if(results.length!==1)return false;
      if(results[0].conclusion==='skipped')continue;
      if(results[0].conclusion!=='success')return false;
      observed=true;
      break;
    }
    if(!observed)return false;
  }
  for(const run of requests.workflow_runs){
    if(run.id===current || run.event==='pull_request')continue;
    if(!['push','schedule','workflow_dispatch'].includes(run.event))return false;
    if(run.status!=='completed')return false;
    const jobs=jobsOf(run);
    if(run.conclusion!=='success'){
      if(failedBeforeHandoff(run,jobs))continue;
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
  const read=path=>JSON.parse(execFileSync('gh',['api','repos/'+process.env.GITHUB_REPOSITORY+'/actions/'+path],
    {encoding:'utf8',stdio:'pipe',timeout:10000,maxBuffer:4000000}));
  try {
    const daily=JSON.parse(readFileSync(process.argv[2],'utf8'));
    const requests=read('workflows/reusable-qa-request.yml/runs?branch=main&per_page=10');
    if(!clearHistory(daily,requests,Number(process.env.GITHUB_RUN_ID),id=>read('runs/'+id+'/jobs')))process.exitCode=1;
  }catch{process.exitCode=1;}
}
