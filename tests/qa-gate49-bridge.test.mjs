import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,symlinkSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {makePlan,fileId,workflowPath} from '../scripts/qa-gate49-proof.mjs';
import {createGate49Bridge,verifyJoinedPermit} from '../scripts/qa-gate49-bridge.mjs';
const history=JSON.parse(readFileSync(new URL('../experiments/gate49/manifest.json',import.meta.url)));
const files=history.inventory.map(x=>x.file);
const p=makePlan({bindings:{candidate:'a'.repeat(40),baseline:'b'.repeat(40),controller:'c'.repeat(40),lock:'d'.repeat(64),runId:11,attempt:1,workflowId:22,workflow:workflowPath,repository:'owner/repo',node:'v22.22.0',platform:'linux',arch:'x64'},tracked:files,discovered:files,history});
const counts={tests:1,failed:0,passed:1,cancelled:0,skipped:0,todo:0,topLevel:1,suites:0};
function receipt(id){return {protocol:'formal-core-shard-v1',bindings:p.bindings,planDigest:p.digest,part:id,build:{normalized:'e'.repeat(64),files:100,release:'f'.repeat(24)},elapsedMs:10,rows:p.parts[id].files.map(f=>({id:fileId(f),first:{...counts},final:{...counts},retry:false}))};}
const origin={jobId:100,artifactId:200,archiveSha256:'5'.repeat(64)};
const verify=(bridge,local,permit)=>verifyJoinedPermit({plan:p,local,permit,publicKey:bridge.childEnv.QA_GATE49_PUBLIC_KEY});
function bridge(t){const x=createGate49Bridge(p);t.after(()=>x.close());return x;}
test('signed decision is issued once after exact full union',t=>{const b=bridge(t),l=receipt(0),r=receipt(1);const permit=b.finish(l,r,origin);assert.equal(verify(b,l,permit).files,552);assert.throws(()=>b.finish(l,r,origin));assert.equal(Object.keys(b.childEnv).some(k=>/TOKEN|PRIVATE/.test(k)),false);});
test('tampered decision and wrong public key are rejected',t=>{const b=bridge(t),l=receipt(0),r=receipt(1),permit=b.finish(l,r,origin);const altered=structuredClone(permit);altered.body.joined.files=1;assert.throws(()=>verify(b,l,altered));const {publicKey}=generateKeyPairSync('ed25519');assert.throws(()=>verifyJoinedPermit({plan:p,local:l,permit,publicKey}));});
test('local receipt changed after join is rejected',t=>{const b=bridge(t),l=receipt(0),r=receipt(1),permit=b.finish(l,r,origin);l.elapsedMs++;assert.throws(()=>verify(b,l,permit));});
test('different build cannot issue success',t=>{const b=bridge(t),l=receipt(0),r=receipt(1);r.build.normalized='9'.repeat(64);assert.throws(()=>b.finish(l,r,origin));const result=b.fail('join-failed');assert.throws(()=>verify(b,l,result));});
test('external pending then verified, local already complete',async t=>{const b=bridge(t),l=receipt(0);writeFileSync(b.childEnv.QA_GATE49_LOCAL_PATH,JSON.stringify(l));let clock=1,reads=0;const permit=await b.run({reader:async()=>++reads===1?{status:'pending'}:{status:'verified',receipt:receipt(1),origin},now:()=>clock,pause:async ms=>{clock+=ms;},pollMs:2,maxMs:100,localGraceMs:20});assert.equal(verify(b,l,permit).files,552);assert.equal(reads,2);});
test('external failure is signed failure and not accepted',async t=>{const b=bridge(t),l=receipt(0);const permit=await b.run({reader:async()=>{throw Error('external failed');}});assert.equal(permit.body.reason,'external-failed');assert.throws(()=>verify(b,l,permit));});
test('missing external after bounded wait fails closed',async t=>{const b=bridge(t),l=receipt(0);writeFileSync(b.childEnv.QA_GATE49_LOCAL_PATH,JSON.stringify(l));let clock=1;const permit=await b.run({reader:async()=>({status:'pending'}),now:()=>clock,pause:async ms=>clock+=ms,pollMs:2,maxMs:100,localGraceMs:6});assert.equal(permit.body.reason,'deadline');assert.throws(()=>verify(b,l,permit));});
test('local symlink rejected before network',async t=>{const b=bridge(t);symlinkSync(b.childEnv.QA_GATE49_PLAN_PATH,b.childEnv.QA_GATE49_LOCAL_PATH);let n=0;const permit=await b.run({reader:async()=>{n++;return {status:'pending'};}});assert.equal(permit.body.reason,'local-failed');assert.equal(n,0);});
test('abort cannot become success',async t=>{const b=bridge(t),controller=new AbortController();controller.abort();const permit=await b.run({signal:controller.signal});assert.equal(permit.body.reason,'aborted');assert.throws(()=>verify(b,receipt(0),permit));});
