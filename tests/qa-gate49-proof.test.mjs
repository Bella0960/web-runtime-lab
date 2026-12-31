import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makePlan,minimumTests,checkedInventory,fileId,validateReceipt,validateExternalOrigin,reconcile,workflowPath,possibleNodeTest,trustedHistory} from '../scripts/qa-gate49-proof.mjs';
import {history,files} from './qa-gate49-fixture.mjs';
const bindings={candidate:'a'.repeat(40),baseline:'b'.repeat(40),controller:'c'.repeat(40),lock:'d'.repeat(64),runId:11,attempt:1,workflowId:22,workflow:workflowPath,repository:'owner/repo',node:'v22.22.0',platform:'linux',arch:'x64'};
function plan(){return makePlan({bindings,tracked:files,discovered:files,history});}
const counts=(p,f)=>({tests:minimumTests(p,f),passed:minimumTests(p,f),failed:0,cancelled:0,skipped:0,todo:0,topLevel:minimumTests(p,f),suites:0});
function receipt(p,i){return {protocol:'formal-core-shard-v1',bindings:p.bindings,planDigest:p.digest,part:i,build:{normalized:'e'.repeat(64),files:100,release:'f'.repeat(24)},elapsedMs:10,rows:p.parts[i].files.map(f=>({id:fileId(f),first:counts(p,f),final:counts(p,f),retry:false}))};}
function meta(){return {run:{id:11,run_attempt:1,workflow_id:22,head_sha:bindings.controller,path:workflowPath,repository:{full_name:'owner/repo',owner:{login:'owner'}},head_branch:'main',event:'push',actor:{login:'owner'},triggering_actor:{login:'owner'}},job:{id:12,run_id:11,run_attempt:1,head_sha:bindings.controller,name:'Gate 49 external '+bindings.candidate,status:'completed',conclusion:'success',steps:[{name:'Gate 49 proof uploaded 13 '+'1'.repeat(64),status:'completed',conclusion:'success'}]},artifact:{id:13,expired:false,size_in_bytes:4096,name:'gate49-formal-11-1-'+bindings.candidate,workflow_run:{id:11,head_sha:bindings.controller},digest:'sha256:'+'1'.repeat(64)},archiveSha256:'1'.repeat(64)};}
test('observed inventory joins exactly once',()=>{const p=plan();assert.equal(reconcile(p,receipt(p,0),receipt(p,1)).aggregate.tests,3952);});
test('additive normal test is included without omitting baseline',()=>{const more=[...files,'tests/new-known.test.mjs'];const p=makePlan({bindings,tracked:more,discovered:more,history});assert.equal(reconcile(p,receipt(p,0),receipt(p,1)).files,553);});
test('generated, renamed or unknown default test forces legacy path',()=>{assert.throws(()=>checkedInventory(files,[...files,'test/generated.js'],files));assert.throws(()=>checkedInventory(files.slice(1),files.slice(1),files));const x=[...files,'test/new.ts'];assert.throws(()=>checkedInventory(x,x,files));assert.ok(possibleNodeTest('lib/test-sample.mjs'));assert.ok(possibleNodeTest('lib/a_test.js'));});
for(const [label,mutate] of [
  ['stale candidate',r=>r.bindings={...r.bindings,candidate:'9'.repeat(40)}],
  ['stale attempt',r=>r.bindings={...r.bindings,attempt:2}],
  ['experimental receipt',r=>r.protocol='experiment-only'],
  ['missing file',r=>r.rows.pop()],
  ['duplicate file',r=>r.rows[0]=r.rows[1]],
  ['skipped case',r=>{r.rows[0].final.passed=0;r.rows[0].final.skipped=1}],
  ['failed unapproved retry',r=>{r.rows[0].retry=true;r.rows[0].first.failed=1;r.rows[0].first.passed=0}],
  ['same file wrong test count',r=>{r.rows[0].final.tests=r.rows[0].first.tests+1;r.rows[0].final.passed=r.rows[0].final.tests}]
])test('reject '+label,()=>{const p=plan(),r=receipt(p,0);mutate(r);assert.throws(()=>validateReceipt(p,r,0));});
test('reject different build; accept preflight metadata only when exact',()=>{const p=plan(),r=receipt(p,1);r.build.normalized='0'.repeat(64);assert.throws(()=>reconcile(p,receipt(p,0),r));assert.equal(validateExternalOrigin({plan:p,...meta()}).jobId,12);});
for(const [label,mutate] of [
  ['wrong run',m=>m.run.id=10],['wrong workflow',m=>m.run.path='experiment.yml'],['nonowner',m=>m.run.actor.login='other'],['wrong job attempt',m=>m.job.run_attempt=2],['failed job',m=>m.job.conclusion='failure'],['expired artifact',m=>m.artifact.expired=true],['wrong artifact digest',m=>m.archiveSha256='2'.repeat(64)],['wrong artifact run',m=>m.artifact.workflow_run.id=10]
])test('reject '+label,()=>{const m=meta();mutate(m);assert.throws(()=>validateExternalOrigin({plan:plan(),...m}));});

test('global allowed retry cap and first-run skips remain fail closed',()=>{const p=plan(),rs=[receipt(p,0),receipt(p,1)];for(const f of ['tests/animated-beauty.browser.test.mjs','tests/desktop-dock-global-style.browser.test.mjs','tests/workbench-complete-beauty.browser.test.mjs']){const row=rs.flatMap(r=>r.rows).find(r=>r.id===fileId(f));row.retry=true;row.first.passed=row.first.tests-1;row.first.failed=1;}assert.throws(()=>reconcile(p,...rs));const r=receipt(p,0);r.rows[0].first.passed=0;r.rows[0].first.skipped=1;assert.throws(()=>validateReceipt(p,r,0));});
test('missing owner metadata and excessive artifact size are rejected',()=>{const p=plan(),m=meta();delete m.run.repository.owner;delete m.run.actor;delete m.run.triggering_actor;assert.throws(()=>validateExternalOrigin({plan:p,...m}));const n=meta();n.artifact.size_in_bytes=2_000_001;assert.throws(()=>validateExternalOrigin({plan:p,...n}));});

test('reject self-consistent lowered counts even with all file IDs',()=>{const p=plan(),r=receipt(p,0),i=p.parts[0].files.findIndex(f=>minimumTests(p,f)>1);r.rows[i].first={...r.rows[i].first,tests:1,passed:1};r.rows[i].final={...r.rows[i].first};assert.throws(()=>validateReceipt(p,r,0));});
test('reject missing or wrong job artifact completion marker',()=>{const p=plan(),m=meta();delete m.job.steps;assert.throws(()=>validateExternalOrigin({plan:p,...m}));const n=meta();n.job.steps[0].name='Gate 49 proof uploaded 999 '+'1'.repeat(64);assert.throws(()=>validateExternalOrigin({plan:p,...n}));});

// A previously failed image fixture is eligible for one complete retry only.
test('exact image-provider fixture retry accepts matching original counts and rejects unsafe results',()=>{
 const base=plan(),more=[...files,'tests/r21-provider-image-generation.browser.test.mjs'];const p=makePlan({bindings,tracked:more,discovered:more,history});
 const part=p.parts.find(s=>s.files.includes('tests/r21-provider-image-generation.browser.test.mjs')).id,r=receipt(p,part),i=r.rows.findIndex(x=>x.id===fileId('tests/r21-provider-image-generation.browser.test.mjs'));
 const row=r.rows[i];row.retry=true;row.first.passed=row.first.tests-1;row.first.failed=1;
 assert.doesNotThrow(()=>validateReceipt(p,r,part));
 const bad=structuredClone(r);bad.rows[i].final.failed=1;bad.rows[i].final.passed=bad.rows[i].final.tests-1;assert.throws(()=>validateReceipt(p,bad,part));
 const count=structuredClone(r);count.rows[i].final.tests++;count.rows[i].final.passed++;assert.throws(()=>validateReceipt(p,count,part));
 const skip=structuredClone(r);skip.rows[i].first.skipped=1;assert.throws(()=>validateReceipt(p,skip,part));
});

test('writer retry must contain both original browser cases',()=>{
 const more=[...files,'tests/chat-file-writer.browser.test.mjs'],p=makePlan({bindings,tracked:more,discovered:more,history});const part=p.parts.find(s=>s.files.includes('tests/chat-file-writer.browser.test.mjs')).id,r=receipt(p,part),i=r.rows.findIndex(x=>x.id===fileId('tests/chat-file-writer.browser.test.mjs'));
 const row=r.rows[i];row.retry=true;row.first={...row.first,tests:2,passed:1,failed:1,topLevel:2};row.final={...row.final,tests:2,passed:2,failed:0,topLevel:2};assert.doesNotThrow(()=>validateReceipt(p,r,part));
 const bad=structuredClone(r);bad.rows[i].final={...bad.rows[i].final,tests:1,passed:1,topLevel:1};assert.throws(()=>validateReceipt(p,bad,part));
});

test('font library must reexecute both historical browser cases; persistent failure and skips reject',()=>{
 const target='tests/chat-global-font-library.browser.test.mjs',original=trustedHistory.parts.flatMap(s=>s.files),slot=original.findIndex(row=>row.id===fileId(target));
 assert.ok(slot>=0);assert.equal(original[slot].tests,2);
 const more=[...files],fontHistory=structuredClone(history);more[slot]=target;
 fontHistory.parts.flatMap(s=>s.files)[slot].id=fileId(target);
 const p=makePlan({bindings,tracked:more,discovered:more,history:fontHistory}),part=p.parts.find(s=>s.files.includes(target)).id,r=receipt(p,part),i=r.rows.findIndex(x=>x.id===fileId(target));
 assert.equal(minimumTests(p,target),2);
 const row=r.rows[i];row.retry=true;row.first={...row.first,tests:2,passed:1,failed:1,topLevel:2};row.final={...row.final,tests:2,passed:2,failed:0,topLevel:2};assert.doesNotThrow(()=>validateReceipt(p,r,part));
 const partial=structuredClone(r);partial.rows[i].final={...partial.rows[i].final,tests:1,passed:1,topLevel:1};assert.throws(()=>validateReceipt(p,partial,part));
 const lowered=structuredClone(partial);lowered.rows[i].first={...lowered.rows[i].first,tests:1,passed:0,failed:1,topLevel:1};assert.throws(()=>validateReceipt(p,lowered,part));
 const failed=structuredClone(r);failed.rows[i].final.passed=1;failed.rows[i].final.failed=1;assert.throws(()=>validateReceipt(p,failed,part));
 const skipped=structuredClone(r);skipped.rows[i].first.passed=0;skipped.rows[i].first.skipped=1;assert.throws(()=>validateReceipt(p,skipped,part));
 const cancelled=structuredClone(r);cancelled.rows[i].final.passed=1;cancelled.rows[i].final.cancelled=1;assert.throws(()=>validateReceipt(p,cancelled,part));
});
