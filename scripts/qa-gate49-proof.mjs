// Formal-core shard receipt contract. This module has no deploy entry point.
// The existing release gate remains the authority. Never enable the pilot
// until the product adapter and trusted-controller integration are reviewed.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const sha = x => typeof x==='string' && /^[0-9a-f]{40}$/.test(x);
const hash = x => typeof x==='string' && /^[0-9a-f]{64}$/.test(x);
const num = x => Number.isSafeInteger(x)&&x>0;
const eq = (a,b) => assert.deepEqual(a,b);
const sorted = xs => [...xs].sort();
const unique = xs => new Set(xs).size===xs.length;
const digest = x => createHash('sha256').update(x).digest('hex');
export const fileId = x => digest(x).slice(0,16);
export const trustedHistory=Object.freeze(JSON.parse(readFileSync(new URL('./qa-gate49-baseline.json',import.meta.url))));
export const minimumTests=(plan,file)=>plan.minimumCounts[fileId(file)]??1;
export const workflowPath = '.github/workflows/reusable-qa-request.yml';
const countFields = ['tests','failed','passed','cancelled','skipped','todo','topLevel','suites'];
const retryable = new Set(['tests/animated-beauty.browser.test.mjs','tests/desktop-dock-global-style.browser.test.mjs','tests/workbench-complete-beauty.browser.test.mjs','tests/r21-provider-image-generation.browser.test.mjs','tests/chat-file-writer.browser.test.mjs','tests/chat-global-font-library.browser.test.mjs']);
const pathOk = x => typeof x==='string' && /^tests\/[A-Za-z0-9._/-]+\.test\.[cm]?js$/.test(x)&&!x.split('/').some(y=>y==='.'||y==='..'||!y);
const sameFiles = (a,b) => eq(sorted(a),sorted(b));

export function possibleNodeTest(path) {
  // Conservatively include JS and TS default patterns. Unknown types/locations
  // force full legacy discovery, not an explicit-list release.
  const parts=path.split('/');
  if(parts.some(p=>p==='node_modules'||p==='.git'))return false;
  const base=parts.at(-1);
  return /\.(?:[cm]?js|[cm]?ts)$/.test(base)&&
    (parts.slice(0,-1).includes('test')||/^(?:test(?:-.*)?|.*[._-]test)\.(?:[cm]?js|[cm]?ts)$/.test(base)||/\.spec\.(?:[cm]?js|[cm]?ts)$/.test(base));
}
export function checkedInventory(tracked,discovered,baseline) {
  // Caller must scan actual disk immediately before the gate in both jobs.
  // A generated/unknown test file blocks split mode. Do not accept an inventory
  // supplied by a receipt or build it only from filenames in an untrusted PR.
  const inventory=tracked.filter(possibleNodeTest), actual=discovered.filter(possibleNodeTest);
  assert.ok(unique(inventory)&&unique(actual)&&inventory.length>0);
  sameFiles(inventory,actual);
  assert.ok(inventory.every(pathOk));
  assert.ok(baseline.every(f=>inventory.includes(f)),'baseline file removed/renamed; legacy full path required');
  assert.ok(unique(inventory.map(fileId)));
  return sorted(inventory);
}
function binding(x) {
  assert.ok(sha(x.candidate)&&sha(x.baseline)&&sha(x.controller)&&hash(x.lock));
  assert.ok(num(x.runId)&&num(x.attempt)&&num(x.workflowId));
  assert.equal(x.workflow,workflowPath);
  assert.match(x.repository,/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  assert.match(x.node,/^v22\.\d+\.\d+$/);
  eq(x.platform,'linux');eq(x.arch,'x64');
  return {candidate:x.candidate,baseline:x.baseline,controller:x.controller,lock:x.lock,runId:x.runId,attempt:x.attempt,workflowId:x.workflowId,workflow:x.workflow,repository:x.repository,node:x.node,platform:x.platform,arch:x.arch};
}
export function makePlan({bindings,tracked,discovered,history=trustedHistory}){
  const b=binding(bindings);
  assert.equal(history.version,1);
  eq(history.sourceCommit,'8bc49f9789e254b56a0441c9a688459e47d20501');
  eq(history.baselineRun,52744166754);eq(history.experimentRun,52755699381);
  eq(history.parts.map(s=>s.id),[0,1]);
  const rows=history.parts.flatMap(s=>s.files);
  assert.ok(rows.length===552&&unique(rows.map(r=>r.id))&&rows.every(r=>/^[0-9a-f]{16}$/.test(r.id)&&num(r.tests)));
  eq(rows.reduce((n,r)=>n+r.tests,0),3952);
  // Public control tree stores only hashed test IDs and counts. Recover
  // real paths exclusively from the exact candidate's tracked inventory.
  const idPaths=new Map(tracked.filter(possibleNodeTest).map(f=>[fileId(f),f]));
  const baseline=rows.map(r=>idPaths.get(r.id));assert.ok(baseline.every(Boolean));
  const inv=checkedInventory(tracked,discovered,baseline);
  const parts=history.parts.map((s,i)=>({id:i,files:s.files.map(r=>idPaths.get(r.id)),estimatedMs:i===0?467828:612903}));
  const minimumCounts=Object.fromEntries(rows.map(r=>[r.id,r.tests]));
  for(const path of inv.filter(p=>!baseline.includes(p))){
    const p=parts[0].estimatedMs<=parts[1].estimatedMs?parts[0]:parts[1];
    p.files.push(path);p.estimatedMs+=30000;minimumCounts[fileId(path)]=1;
  }
  for(const p of parts)p.files.sort();
  sameFiles(parts.flatMap(p=>p.files),inv);
  const plan={protocol:'formal-core-plan-v1',bindings:b,inventory:inv,minimumCounts,parts:parts.map(p=>({id:p.id,files:p.files})),local:0,external:1};
  return {...plan,digest:digest(JSON.stringify(plan))};
}
export function checkPlan(plan) {
  const {digest:claimed,...p}=plan;
  assert.equal(p.protocol,'formal-core-plan-v1');eq(p.bindings,binding(p.bindings));
  eq(p.local,0);eq(p.external,1);
  assert.ok(p.inventory.length>=552&&unique(p.inventory)&&p.inventory.every(pathOk));
  sameFiles(Object.keys(p.minimumCounts),p.inventory.map(fileId));
  assert.ok(Object.values(p.minimumCounts).every(num));
 // Per-file historical floors, not only the aggregate: a forged or stale
 // plan must not lower one baseline file's floor and pad another.
 for(const part of trustedHistory.parts)for(const row of part.files)
  assert.ok(p.minimumCounts[row.id]>=row.tests,'historical floor lowered for '+row.id);
  assert.ok(Object.values(p.minimumCounts).reduce((a,b)=>a+b,0)>=3952);
  eq(p.parts.length,2);eq(p.parts.map(x=>x.id),[0,1]);
  sameFiles(p.parts.flatMap(x=>x.files),p.inventory);
  assert.ok(p.parts.every(s=>s.files.length>0));
  assert.ok(unique(p.inventory.map(fileId)));
  eq(claimed,digest(JSON.stringify(p)));
  return p;
}
const countsOk=c=>c&&countFields.every(k=>Number.isSafeInteger(c[k])&&c[k]>=0)&&c.tests>0&&c.tests===c.passed+c.failed+c.cancelled+c.skipped+c.todo;
function clean(c){assert.ok(countsOk(c));eq(c.failed,0);eq(c.cancelled,0);eq(c.skipped,0);eq(c.todo,0);}
function buildOk(b){assert.ok(b&&hash(b.normalized)&&num(b.files));assert.match(b.release,/^[0-9a-f]{24}$/);}
export function validateReceipt(plan,receipt,partId) {
  checkPlan(plan);eq(receipt.protocol,'formal-core-shard-v1');
  eq(receipt.bindings,plan.bindings);eq(receipt.planDigest,plan.digest);eq(receipt.part,partId);
  buildOk(receipt.build);assert.ok(num(receipt.elapsedMs));
  const expected = new Map(plan.parts[partId].files.map(p=>[fileId(p),p]));
  assert.ok(Array.isArray(receipt.rows)&&receipt.rows.length===expected.size&&unique(receipt.rows.map(r=>r.id)));
  for(const r of receipt.rows){
    const file=expected.get(r.id);assert.ok(file);
    assert.ok(countsOk(r.first));clean(r.final);
    assert.ok(r.first.tests>=minimumTests(plan,file)&&r.final.tests>=minimumTests(plan,file),'historical test floor not met');
    // The first run cannot contain skips/cancellations/todos even when retryable.
    eq(r.first.cancelled,0);eq(r.first.skipped,0);eq(r.first.todo,0);
    if(r.retry===true){
      assert.ok(retryable.has(file)&&r.first.failed>0);
      eq(r.first.tests,r.final.tests);
    }else{
      eq(r.retry,false);clean(r.first);eq(r.first,r.final);
    }
  }
  return receipt;
}
export function validateExternalOrigin({plan,run,job,artifact,archiveSha256}) {
  // Run/job/artifact metadata must come from authenticated GitHub REST, not
  // from the artifact. Archive digest must be computed from downloaded bytes.
  checkPlan(plan);const b=plan.bindings;
  eq(run.id,b.runId);eq(run.run_attempt,b.attempt);eq(run.workflow_id,b.workflowId);
  eq(run.head_sha,b.controller);eq(run.path,workflowPath);
  eq(run.repository?.full_name,b.repository);eq(run.head_branch,'main');
  assert.ok(['push','workflow_dispatch','schedule'].includes(run.event));
  eq(run.repository?.owner?.login,b.repository.split('/')[0]);
  eq(run.actor?.login,run.repository.owner.login);eq(run.triggering_actor?.login,run.repository.owner.login);
  eq(job.run_id,b.runId);eq(job.run_attempt,b.attempt);eq(job.head_sha,b.controller);
  eq(job.name,'Gate 49 external '+b.candidate);eq(job.status,'completed');eq(job.conclusion,'success');
  assert.ok(num(job.id)&&num(artifact.id)&&artifact.expired===false);
  assert.ok(num(artifact.size_in_bytes)&&artifact.size_in_bytes<=2_000_000);
  eq(artifact.name,'gate49-formal-'+b.runId+'-'+b.attempt+'-'+b.candidate);
  eq(artifact.workflow_run?.id,b.runId);eq(artifact.workflow_run?.head_sha,b.controller);
  assert.ok(hash(archiveSha256));eq(artifact.digest,'sha256:'+archiveSha256);
  // This exact completion marker must be emitted by the trusted workflow step
  // using the upload-artifact outputs, not by the candidate or its logs.
  const steps=job.steps?.filter(s=>s.name==='Gate 49 proof uploaded '+artifact.id+' '+archiveSha256);
  assert.ok(steps?.length===1&&steps[0].status==='completed'&&steps[0].conclusion==='success','missing job-bound artifact upload proof');
  return {jobId:job.id,artifactId:artifact.id,archiveSha256};
}
export function reconcile(plan,local,external){
  validateReceipt(plan,local,0);validateReceipt(plan,external,1);
  eq(local.build,external.build);
  const all=[...local.rows,...external.rows];
  sameFiles(all.map(r=>r.id),plan.inventory.map(fileId));
  const retries=all.filter(r=>r.retry).length;assert.ok(retries<=2);
  const aggregate=Object.fromEntries(countFields.map(k=>[k,0]));
  for(const r of all)for(const k of countFields)aggregate[k]+=r.final[k];
  clean(aggregate);
  return {protocol:'formal-core-joined-v1',planDigest:plan.digest,files:all.length,aggregate,retries,build:local.build,gate49ShardMs:[local.elapsedMs,external.elapsedMs]};
}
