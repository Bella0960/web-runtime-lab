import test from 'node:test';
import assert from 'node:assert/strict';
import {makePlan,minimumTests,fileId,workflowPath,validateReceipt} from '../scripts/qa-gate49-proof.mjs';
import {rowsFromLedger,runLocalGate49} from '../scripts/qa-gate49-product-local.mjs';
import {history,files} from './qa-gate49-fixture.mjs';
const plan=makePlan({bindings:{candidate:'a'.repeat(40),baseline:'b'.repeat(40),controller:'c'.repeat(40),lock:'d'.repeat(64),runId:11,attempt:1,workflowId:22,workflow:workflowPath,repository:'owner/repo',node:'v22.23.5',platform:'linux',arch:'x64'},tracked:files,discovered:files,history});
const counts=f=>({tests:minimumTests(plan,f),failed:0,passed:minimumTests(plan,f),cancelled:0,skipped:0,todo:0,topLevel:1,suites:0});
const first=part=>({all:new Map(plan.parts[part].files.map(f=>[f,{file:f,counts:counts(f),success:true}])),failed:[]});
const mkReceipt=(part,rows)=>({protocol:'formal-core-shard-v1',bindings:plan.bindings,planDigest:plan.digest,part,build:{normalized:'e'.repeat(64),files:20,release:'f'.repeat(24)},elapsedMs:1,rows});
test('both partitions use the same complete ledger-to-proof path, with no omitted files',()=>{
 for(const part of [0,1]){
  const ledger=first(part),rows=rowsFromLedger(plan,part,ledger,[],()=>assert.fail('no retry expected'));
  assert.equal(validateReceipt(plan,mkReceipt(part,rows),part).rows.length,plan.parts[part].files.length);
  ledger.all.delete(plan.parts[part].files[0]);assert.throws(()=>rowsFromLedger(plan,part,ledger,[],()=>{}));
 }
});
test('retry must match an initially failed file and preserve actual counts',()=>{
 const file='tests/animated-beauty.browser.test.mjs';
 const part=plan.parts.find(p=>p.files.includes(file)).id;
 const original=first(part),row=original.all.get(file);
 row.counts.failed=1;row.counts.passed--;row.success=false;original.failed=[row];
 const retry=()=>({status:0,ledger:{all:new Map([[file,{file,counts:counts(file),success:true}]])}});
 const rows=rowsFromLedger(plan,part,original,[file],retry);
 assert.equal(rows.find(r=>r.id===fileId(file)).retry,true);validateReceipt(plan,mkReceipt(part,rows),part);
 assert.throws(()=>rowsFromLedger(plan,part,original,[],retry));
 assert.throws(()=>rowsFromLedger(plan,part,original,[file],()=>({status:1,ledger:retry().ledger})));
 assert.throws(()=>rowsFromLedger(plan,part,original,[file],()=>({status:0,ledger:{all:new Map([['different',{counts:counts(file)}]])}})));
});
test('local gate is not an alternate release CLI and refuses absent formal context',async()=>{
 await assert.rejects(runLocalGate49({plan,env:{}}));
});
