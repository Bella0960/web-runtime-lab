import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {selectPilot,selectExternalReuse,assertFinalInventory,validationGuard,safeValidationEnv,credentialedAdapterEnv,deploymentFingerprint,normalizedBuild,completeGates,makeValidationRecord,requireValidationRecord,summarizeLocalShardDiagnostics,assertSharedProofParity} from '../scripts/qa-formal-core.mjs';
import {makePlan,workflowPath,fileId} from '../scripts/qa-gate49-proof.mjs';
const candidate='a'.repeat(40),baseline='b'.repeat(40),policy={version:1,enabled:true,candidate,baseline,adapterSha256:'c'.repeat(64)};
import {history,files} from './qa-gate49-fixture.mjs';
const plan=makePlan({bindings:{candidate,baseline,controller:'c'.repeat(40),lock:'d'.repeat(64),runId:11,attempt:1,workflowId:22,workflow:workflowPath,repository:'owner/repo',node:'v22.23.5',platform:'linux',arch:'x64'},tracked:files,discovered:files,history});
const gates=Array.from({length:51},(_,i)=>({number:i+1,total:51,status:'pass'}));
const snapshot={source:baseline,qaVersionId:'qa',coreVersionId:'core',lane:'core'},joined={protocol:'formal-core-joined-v1',planDigest:plan.digest,files:552};
const fingerprint={tracked:'c'.repeat(64),dist:'d'.repeat(64),files:10};
test('formal pilot stays off by default; enables only exact reviewed core release',()=>{
 assert.equal(selectPilot({version:1,enabled:false},{operation:'release',candidate}),null);
 assert.equal(selectPilot(policy,{operation:'verify',candidate}),null);
 assert.equal(selectPilot(policy,{operation:'release',candidate:'e'.repeat(40)}),null);
 assert.throws(()=>selectPilot(policy,{operation:'release',candidate,baseline:'e'.repeat(40),event:'push'}),/baseline mismatch/);
 assert.equal(selectPilot(policy,{operation:'release',candidate,baseline,event:'schedule'}).candidate,candidate);
 assert.throws(()=>selectPilot(policy,{operation:'release',candidate,baseline:'',event:'schedule'}),/baseline missing/);
 assert.throws(()=>selectPilot(policy,{operation:'release',candidate,event:'schedule'}),/baseline missing/);
 assert.equal(selectPilot(policy,{operation:'release',candidate,baseline:'',event:'push'}).baseline,baseline);
 assert.equal(selectPilot(policy,{operation:'release',candidate,event:'workflow_dispatch'}).baseline,baseline);
 assert.throws(()=>selectPilot(policy,{operation:'release',candidate,event:'pull_request'}),/unknown pilot request event/);
 assert.throws(()=>selectPilot({...policy,adapterSha256:'invalid'},{operation:'release',candidate}));
});
test('final filesystem inventory refuses an ignored test added after validation began',t=>{
 const d=mkdtempSync(join(tmpdir(),'formal-core-inventory-'));t.after(()=>rmSync(d,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:d,stdio:'ignore'});
 git('init');mkdirSync(join(d,'tests'));
 const f='tests/approved.test.mjs';
 writeFileSync(join(d,f),'// approved');
 writeFileSync(join(d,'.gitignore'),'tests/generated.test.mjs\n');
 git('add',f,'.gitignore');
 assertFinalInventory(d,{inventory:[f]});
 writeFileSync(join(d,'tests/generated.test.mjs'),'// generated');
 assert.throws(()=>assertFinalInventory(d,{inventory:[f]}));
 rmSync(join(d,'tests/generated.test.mjs'));
 assert.throws(()=>assertFinalInventory(d,{inventory:[f,'tests/missing.test.mjs']}));
});
test('formal validation checks monotonic deadline even before timer fires',()=>{
 let now=0;const signals=new EventEmitter(),guard=validationGuard({maxMs:60000,now:()=>now,signals});
 try{guard.check();now=60000;assert.throws(()=>guard.check(),/expired/);assert.equal(guard.controller.signal.aborted,true);}
 finally{guard.close();}
 assert.equal(signals.listenerCount('SIGINT'),0);assert.equal(signals.listenerCount('SIGTERM'),0);
});
test('both termination signals cancel validation and listeners are removed',()=>{
 for(const name of ['SIGINT','SIGTERM']){
  const signals=new EventEmitter(),guard=validationGuard({maxMs:60000,signals});
  try{signals.emit(name);assert.equal(guard.controller.signal.aborted,true);assert.throws(()=>guard.check(),/cancelled/);}
  finally{guard.close();}
  assert.equal(signals.listenerCount(name),0);
 }
});
test('candidate test environment never receives credentials or workflow write channels',()=>{
 const env=safeValidationEnv({PATH:'/bin',CLOUDFLARE_API_TOKEN:'x',GH_TOKEN:'y',GITHUB_TOKEN:'z',SOURCE_READ_TOKEN:'x',GITHUB_OUTPUT:'/tmp/file',GITHUB_ENV:'/tmp/env',NODE_OPTIONS:'unsafe',QA_TRUSTED_SCOPE:'1',QA_REQUIRE_FULL:'0',QA_RECEIPT_URL:'hidden'});
 assert.deepEqual(env,{PATH:'/bin',QA_ADAPTIVE_RELEASE:'1',QA_REQUIRE_FULL:'1',QA_TRUSTED_SCOPE:'0'});
});
test('credentialed stages preserve only explicit QA acknowledgement and verified target',()=>{
 const env={PATH:'/bin',CANDIDATE_RELEASE_ACK:'qa-only',CLOUDFLARE_API_TOKEN:'fixture-token',CLOUDFLARE_ACCOUNT_ID:'fixture-account',FIXTURE_QA_DEPLOY_CONFIRM:'untrusted-target',GH_TOKEN:'hidden',GITHUB_TOKEN:'hidden',SOURCE_READ_TOKEN:'hidden',GITHUB_OUTPUT:'/tmp/out',QA_RECEIPT_URL:'https://example.invalid'};
 const target={worker:'verified-preview-fixture',confirmationKey:'FIXTURE_QA_DEPLOY_CONFIRM'};
 const out=credentialedAdapterEnv(env,target);
 assert.equal(out.FIXTURE_QA_DEPLOY_CONFIRM,'verified-preview-fixture');
 assert.equal(out.CANDIDATE_RELEASE_ACK,'qa-only');assert.equal(out.CLOUDFLARE_API_TOKEN,'fixture-token');
 assert.equal(out.CLOUDFLARE_ACCOUNT_ID,'fixture-account');
 for(const key of ['GH_TOKEN','GITHUB_TOKEN','SOURCE_READ_TOKEN','GITHUB_OUTPUT'])assert.equal(out[key],undefined);
 assert.throws(()=>credentialedAdapterEnv({...env,CANDIDATE_RELEASE_ACK:'production'},target));
 assert.throws(()=>credentialedAdapterEnv({...env,CLOUDFLARE_API_TOKEN:''},target));
 assert.throws(()=>credentialedAdapterEnv(env,{...target,confirmationKey:'GH_TOKEN'}));
 assert.equal(safeValidationEnv(out).FIXTURE_QA_DEPLOY_CONFIRM,undefined);
 assert.equal(safeValidationEnv(out).CLOUDFLARE_API_TOKEN,undefined);
});
test('all 51 gates must finish in order',()=>{completeGates(gates);assert.throws(()=>completeGates(gates.slice(0,49)));const bad=structuredClone(gates);bad[48].status='skip';assert.throws(()=>completeGates(bad));const out=structuredClone(gates);out[49].number=49;assert.throws(()=>completeGates(out));});
test('final release record binds exact plan, snapshot, all gates, raw dist & tracked source',()=>{
 const record=makeValidationRecord({plan,snapshot,gates,joined,fingerprint});
 assert.deepEqual(requireValidationRecord({record,plan,snapshot,fingerprint}),record);
 assert.throws(()=>requireValidationRecord({record,plan,snapshot:{...snapshot,qaVersionId:'changed'},fingerprint}));
 assert.throws(()=>requireValidationRecord({record,plan,snapshot,fingerprint:{...fingerprint,dist:'e'.repeat(64)}}));
 assert.throws(()=>makeValidationRecord({plan,snapshot,gates:gates.slice(0,50),joined,fingerprint}));
 assert.throws(()=>makeValidationRecord({plan,snapshot,gates,joined:{...joined,files:551},fingerprint}));
});
test('normalized cross-shard receipt differs from exact raw handoff and rejects unexpected stamp and symlink',t=>{
 const d=mkdtempSync(join(tmpdir(),'formal-core-fixture-'));t.after(()=>rmSync(d,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:d,stdio:'ignore'});
 git('init');writeFileSync(join(d,'worker.js'),'one');git('add','worker.js');mkdirSync(join(d,'dist'));
 const stamp='2026-12-30T12:00:00.000Z',release='f'.repeat(24);
 writeFileSync(join(d,'dist','build-receipt.json'),JSON.stringify({git:candidate,release,built:stamp}));
 writeFileSync(join(d,'dist','app.html'),'built:"'+stamp+'"');
 const normalized=normalizedBuild(d,candidate),raw=deploymentFingerprint(d);
 writeFileSync(join(d,'dist','qa-build-receipt.json'),JSON.stringify({sourceCommit:candidate}));
 assert.throws(()=>normalizedBuild(d,candidate));
 assert.deepEqual(normalizedBuild(d,candidate,{afterStamp:true}),normalized);
 assert.notDeepEqual(deploymentFingerprint(d),raw);
 writeFileSync(join(d,'worker.js'),'two');assert.notEqual(deploymentFingerprint(d).tracked,raw.tracked);
 symlinkSync(join(d,'worker.js'),join(d,'dist','escape'));assert.throws(()=>deploymentFingerprint(d));
});
test('workflow formal split only on selected release; original final step and credentials remain separate',()=>{
 const yaml=readFileSync(new URL('../.github/workflows/reusable-qa-request.yml',import.meta.url),'utf8');
 const external=yaml.split('  gate49-external:')[1].split('\n  request:')[0];
 assert.match(external,/needs\.preflight\.outputs\.formal_core == 'true'/);
 assert.match(external,/needs\.preflight\.outputs\.operation == 'release'/);
 assert.doesNotMatch(external,/CANDIDATE_DEPLOY_TOKEN|CLOUDFLARE_API_TOKEN|CANDIDATE_READ_TOKEN|concurrency:/);
 assert.match(external,/Gate 49 proof uploaded \$\{\{ steps.external-proof.outputs.artifact-id \}\}/);
 const validation=yaml.split('      - name: Formal core validate once without deployment credentials')[1].split('      - name: Automatically select scope, validate and publish QA once')[0];
 assert.doesNotMatch(validation,/CLOUDFLARE|DEPLOY_TOKEN/);
 const final=yaml.split('      - name: Automatically select scope, validate and publish QA once')[1].split('      - name: Write public scheduled publication receipt')[0];
 assert.match(final,/id: publish/);assert.match(final,/node scripts\/qa-formal-core.mjs publish/);assert.match(final,/node scripts\/run-candidate.mjs release/);
 const actual=JSON.parse(readFileSync(new URL('../.github/qa-formal-core-pilot.json',import.meta.url),'utf8'));
 assert.deepEqual(Object.keys(actual).sort(),['adapterSha256','baseline','candidate','enabled','version']);
 assert.equal(actual.version,1);
 assert.equal(typeof actual.enabled,'boolean');
 if (!actual.enabled) {
  assert.deepEqual(actual,{version:1,enabled:false,candidate:null,baseline:null,adapterSha256:null});
 } else {
  const request=JSON.parse(readFileSync(new URL('../.github/qa-release-request.json',import.meta.url),'utf8'));
  assert.deepEqual(request,{operation:'release',candidate:actual.candidate,confirmation:'qa-only'});
  assert.match(actual.candidate,/^[a-f0-9]{40}$/);
  assert.match(actual.baseline,/^[a-f0-9]{40}$/);
  assert.notEqual(actual.candidate,actual.baseline);
  assert.match(actual.adapterSha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(selectPilot(actual,{operation:'release',candidate:request.candidate,baseline:actual.baseline,event:'push'}),{candidate:actual.candidate,baseline:actual.baseline,adapterSha256:actual.adapterSha256});
  assert.equal(selectPilot(actual,{operation:'verify',candidate:request.candidate}),null);
  assert.equal(selectPilot(actual,{operation:'release',candidate:actual.baseline}),null);
 }
});

test('external reuse is explicitly restricted to exact candidate baseline and unchanged proof code',()=>{
 const cfg=JSON.parse(readFileSync(new URL('../.github/qa-formal-core-reuse.json',import.meta.url),'utf8'));
 const matching={candidate:cfg.candidate,baseline:cfg.baseline};
 assert.deepEqual(selectExternalReuse(cfg,matching,{hashObject:f=>cfg.contract[f]}),cfg);
 assert.equal(selectExternalReuse(cfg,{...matching,candidate:'f'.repeat(40)}),null);
 assert.throws(()=>selectExternalReuse(cfg,{...matching,baseline:'f'.repeat(40)},{hashObject:f=>cfg.contract[f]}));
 assert.throws(()=>selectExternalReuse(cfg,matching,{hashObject:()=> 'f'.repeat(40)}));
 const bad={...cfg,contract:{...cfg.contract,'unexpected.js':'a'.repeat(40)}};
 assert.throws(()=>selectExternalReuse(bad,matching,{hashObject:f=>bad.contract[f]}));
});

test('local sealed shard diagnostic forwards only bounded known hashes and fixed reasons',()=>{
 const tracked=['tests/a.test.mjs','tests/b.test.mjs'],id=fileId(tracked[0]),valid={part:0,exit:'fail',ledger:'present',selected:2,completed:2,issues:[{id,reason:'test-failed',extra:'private-text'}],extra:'private-text'};
 const mark=x=>'FORMAL_SHARD_DIAGNOSTIC:'+JSON.stringify(x);
 assert.deepEqual(summarizeLocalShardDiagnostics('private-text\n'+mark(valid),tracked),[{part:0,exit:'fail',ledger:'present',selected:2,completed:2,issues:[{id,reason:'test-failed'}]}]);
 for(const bad of [{...valid,part:1},{...valid,exit:'private-text'},{...valid,completed:3},{...valid,selected:99},{...valid,issues:[{id:'a'.repeat(16),reason:'test-failed'}]},{...valid,issues:[{id,reason:'private-text'}]}])assert.deepEqual(summarizeLocalShardDiagnostics(mark(bad),tracked),[]);
 assert.deepEqual(summarizeLocalShardDiagnostics('FORMAL_SHARD_DIAGNOSTIC:{broken',tracked),[]);
 assert.equal(summarizeLocalShardDiagnostics(Array(6).fill(mark(valid)).join('\n'),tracked).length,4);
});

test('shared proof implementation must match on both sides before validation',t=>{
 const d=mkdtempSync(join(tmpdir(),'shared-proof-parity-'));t.after(()=>rmSync(d,{recursive:true,force:true}));
 const a=join(d,'candidate'),b=join(d,'control');for(const r of [a,b])mkdirSync(join(r,'scripts'),{recursive:true});
 const names=['qa-gate49-baseline.json','qa-gate49-fs.mjs','qa-gate49-permit.mjs','qa-gate49-product-local.mjs','qa-gate49-proof.mjs'];
 for(const name of names)for(const r of [a,b])writeFileSync(join(r,'scripts',name),name);
 assert.doesNotThrow(()=>assertSharedProofParity(a,b));
 for(const name of ['qa-gate49-product-local.mjs','qa-gate49-proof.mjs']){
  const p=join(a,'scripts',name);writeFileSync(p,'old version');assert.throws(()=>assertSharedProofParity(a,b),/shared proof version mismatch/);writeFileSync(p,name);
 }
 rmSync(join(a,'scripts',names[0]));assert.throws(()=>assertSharedProofParity(a,b));
});
