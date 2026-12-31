// Trusted controller-side read-only artifact transport. Not called by the
// existing release workflow. Never expose the API token to candidate code.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {checkPlan,validateExternalOrigin,validateReceipt} from './qa-gate49-proof.mjs';

const maxZip=2_000_000,maxJson=4_000_000;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
function allowedRedirect(url){
  const u=new URL(url);
  assert.equal(u.protocol,'https:');
  assert.ok(!u.username&&!u.password&&!u.port);
  assert.ok(['.blob.core.windows.net','.githubusercontent.com','.github.com'].some(s=>u.hostname.endsWith(s)));
  return u.href;
}
async function readBounded(res,max){
  const n=res.headers.get('content-length');
  if(n!==null)assert.ok(/^\d+$/.test(n)&&Number(n)<=max);
  assert.ok(res.body);
  const rd=res.body.getReader(),parts=[];let len=0;
  try{
    for(;;){const {done,value}=await rd.read();if(done)break;len+=value.byteLength;if(len>max)throw Error('response exceeds bound');parts.push(Buffer.from(value));}
  }finally{try{await rd.cancel();}catch{}}
  return Buffer.concat(parts,len);
}
export function decodeProofArchive(bytes) {
  assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=maxZip);
  const dir=mkdtempSync(join(tmpdir(),'formal-gate49-proof-')),path=join(dir,'proof.zip');
  try {
    writeFileSync(path,bytes,{mode:0o600,flag:'wx'});
    const list=spawnSync('unzip',['-Z1',path],{encoding:'utf8',maxBuffer:16_384,timeout:5000});
    assert.ok(list.status===0&&!list.error);
    assert.equal(list.stdout.trim(),'proof.json'); // one file only; never extract paths
    const data=spawnSync('unzip',['-p',path,'proof.json'],{encoding:'utf8',maxBuffer:maxJson,timeout:5000});
    assert.ok(data.status===0&&!data.error);
    assert.ok(Buffer.byteLength(data.stdout)<=maxJson);
    return JSON.parse(data.stdout);
  }finally{rmSync(dir,{recursive:true,force:true});}
}
export async function readExternalProof({plan,token,fetchImpl=fetch,signal,requireCompleted=false}){
  checkPlan(plan);assert.ok(typeof token==='string'&&token.length>0);
  const b=plan.bindings;
  const base='https://api.github.com/repos/'+b.repository;
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
  const get=async (url,opts) => {
    try{return await fetchImpl(url,{...opts,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});}
    catch {throw Error('trusted GitHub read failed');}
  };
  const json=async path=>{
    const res=await get(base+path,{headers,redirect:'error'});
    assert.equal(res.status,200,'GitHub metadata unavailable');
    return JSON.parse((await readBounded(res,maxJson)).toString('utf8'));
  };
  const run=await json('/actions/runs/'+b.runId);
  if(requireCompleted)assert.equal(run.status,'completed','prior proof run still active');
  // Reject old/foreign/stale workflow metadata before polling jobs.
  assert.equal(run.id,b.runId);assert.equal(run.run_attempt,b.attempt);
  assert.equal(run.workflow_id,b.workflowId);assert.equal(run.head_sha,b.controller);
  assert.equal(run.path,b.workflow);assert.equal(run.repository?.full_name,b.repository);
  assert.equal(run.head_branch,'main');assert.equal(run.repository.owner.login,b.repository.split('/')[0]);
  assert.equal(run.actor?.login,run.repository.owner.login);assert.equal(run.triggering_actor?.login,run.repository.owner.login);
  assert.ok(['push','workflow_dispatch','schedule'].includes(run.event));
  const jobs=await json('/actions/runs/'+b.runId+'/attempts/'+b.attempt+'/jobs?per_page=100');
  assert.equal(jobs.total_count,jobs.jobs.length,'job listing incomplete');
  const matching=jobs.jobs.filter(j=>j.name==='Gate 49 external '+b.candidate);
  assert.ok(matching.length<=1);
  if(!matching.length){assert.notEqual(run.status,'completed');return {status:'pending'};}
  const job=matching[0];
  if(job.status!=='completed')return {status:'pending'};
  assert.equal(job.conclusion,'success','external gate49 failed');
  const list=await json('/actions/runs/'+b.runId+'/artifacts?per_page=100');
  assert.equal(list.total_count,list.artifacts.length,'artifact listing incomplete');
  const wanted='gate49-formal-'+b.runId+'-'+b.attempt+'-'+b.candidate;
  const matches=list.artifacts.filter(a=>a.name===wanted);assert.ok(matches.length<=1);
  if(!matches.length){assert.notEqual(run.status,'completed');return {status:'pending'};}
  const artifact=matches[0],declared=String(artifact.digest||'').replace(/^sha256:/,'');
  // Preflight metadata before download, then re-check with actual bytes.
  validateExternalOrigin({plan,run,job,artifact,archiveSha256:declared});
  let res=await get(base+'/actions/artifacts/'+artifact.id+'/zip',{headers,redirect:'manual'});
  if([301,302,303,307,308].includes(res.status)){
    // GitHub's signed download URL is secret. Do not log it, do not forward
    // Authorization or any GitHub headers, and do not follow another redirect.
    const location=res.headers.get('location');assert.ok(location);
    const url=allowedRedirect(location);
    try{await res.body?.cancel();}catch{}
    res=await get(url,{redirect:'error'});
  }
  assert.equal(res.status,200,'artifact download unavailable');
  const bytes=await readBounded(res,maxZip);
  assert.equal(bytes.length,artifact.size_in_bytes);
  const origin=validateExternalOrigin({plan,run,job,artifact,archiveSha256:sha256(bytes)});
  const receipt=decodeProofArchive(bytes);
  validateReceipt(plan,receipt,1);
  return {status:'verified',origin,receipt};
}

// Reuse only a fully verified earlier *external* partition of the identical
// candidate, baseline, inventory, runtime and lock. Original origin is verified
// against its own run binding before rebinding to the new one-use permit.
export function priorExternalPlan(plan,pin){
  checkPlan(plan);
  assert.equal(pin.candidate,plan.bindings.candidate);assert.equal(pin.baseline,plan.bindings.baseline);
  assert.match(pin.priorController,/^[0-9a-f]{40}$/);
  for(const key of ['priorRunId','priorAttempt','artifactId','jobId']) assert.ok(Number.isSafeInteger(pin[key])&&pin[key]>0);
  assert.match(pin.archiveSha256,/^[0-9a-f]{64}$/);
  assert.notEqual(pin.priorRunId,plan.bindings.runId);
  const {digest:ignored,...body}=plan;
  const old={...body,bindings:{...body.bindings,controller:pin.priorController,runId:pin.priorRunId,attempt:pin.priorAttempt}};
  const prior={...old,digest:sha256(JSON.stringify(old))};checkPlan(prior);return prior;
}
export async function readReusedExternalProof({plan,pin,token,fetchImpl=fetch,signal}){
  const prior=priorExternalPlan(plan,pin);
  const old=await readExternalProof({plan:prior,token,fetchImpl,signal,requireCompleted:true});
  assert.equal(old.status,'verified','pinned external proof must already be complete');
  assert.deepEqual(old.origin,{jobId:pin.jobId,artifactId:pin.artifactId,archiveSha256:pin.archiveSha256});
  // No test result fields, counts, normalized build or elapsed time are altered.
  const receipt={...old.receipt,bindings:plan.bindings,planDigest:plan.digest};
  validateReceipt(plan,receipt,1);
  return {status:'verified',origin:old.origin,receipt};
}
