import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {makePlan,minimumTests,fileId,workflowPath} from '../scripts/qa-gate49-proof.mjs';
import {readExternalProof,decodeProofArchive,readReusedExternalProof,priorExternalPlan} from '../scripts/qa-gate49-artifact.mjs';
import {history,files} from './qa-gate49-fixture.mjs';
const p=makePlan({bindings:{candidate:'a'.repeat(40),baseline:'b'.repeat(40),controller:'c'.repeat(40),lock:'d'.repeat(64),runId:11,attempt:1,workflowId:22,workflow:workflowPath,repository:'owner/repo',node:'v22.22.0',platform:'linux',arch:'x64'},tracked:files,discovered:files,history});
const b=p.bindings;const counts=f=>({tests:minimumTests(p,f),failed:0,passed:minimumTests(p,f),cancelled:0,skipped:0,todo:0,topLevel:minimumTests(p,f),suites:0});
const receipt={protocol:'formal-core-shard-v1',bindings:b,planDigest:p.digest,part:1,build:{normalized:'e'.repeat(64),files:100,release:'f'.repeat(24)},elapsedMs:10,rows:p.parts[1].files.map(f=>({id:fileId(f),first:counts(f),final:counts(f),retry:false}))};
function zip(extra=false){
 const dir=mkdtempSync(join(tmpdir(),'gate49-unit-'));try{writeFileSync(join(dir,'proof.json'),JSON.stringify(receipt));if(extra)writeFileSync(join(dir,'extra.txt'),'private');const r=spawnSync('zip',['-q','archive.zip','proof.json',...(extra?['extra.txt']:[])],{cwd:dir});assert.equal(r.status,0);return readFileSync(join(dir,'archive.zip'));}finally{rmSync(dir,{recursive:true,force:true});}
}
function fixture(){
 const bytes=zip(),run={id:11,run_attempt:1,workflow_id:22,head_sha:b.controller,path:workflowPath,repository:{full_name:'owner/repo',owner:{login:'owner'}},head_branch:'main',event:'push',actor:{login:'owner'},triggering_actor:{login:'owner'},status:'in_progress'},job={id:12,run_id:11,run_attempt:1,head_sha:b.controller,name:'Gate 49 external '+b.candidate,status:'completed',conclusion:'success'},artifact={id:13,expired:false,size_in_bytes:bytes.length,name:'gate49-formal-11-1-'+b.candidate,workflow_run:{id:11,head_sha:b.controller},digest:'sha256:'+createHash('sha256').update(bytes).digest('hex')};
 job.steps=[{name:'Gate 49 proof uploaded '+artifact.id+' '+artifact.digest.slice(7),status:'completed',conclusion:'success'}];
 const data={bytes,run,job,artifact,location:'https://test.blob.core.windows.net/signed',requests:[]};
 data.fetch=async(url,opts)=>{data.requests.push({url,auth:opts.headers?.Authorization});
  if(url.includes('attempts/1/jobs?'))return Response.json({total_count:1,jobs:[job]});
  if(url.endsWith('/runs/11'))return Response.json(run);
  if(url.includes('/runs/11/artifacts?'))return Response.json({total_count:1,artifacts:[artifact]});
  if(url.endsWith('/artifacts/13/zip'))return new Response(null,{status:302,headers:{location:data.location}});
  if(url===data.location)return new Response(data.bytes,{status:200});
  throw Error('unexpected URL');};
 return data;
}
const read=d=>readExternalProof({plan:p,token:'test-token-not-a-real-credential',fetchImpl:d.fetch});
test('auth metadata, exact zip digest and receipt succeed; no forwarded auth',async()=>{const d=fixture(),r=await read(d);assert.equal(r.status,'verified');assert.equal(r.origin.jobId,12);assert.equal(d.requests.at(-1).auth,undefined);assert.equal(r.receipt.rows.length,276);});
test('pending job returns pending without downloading',async()=>{const d=fixture();d.job.status='in_progress';assert.deepEqual(await read(d),{status:'pending'});assert.equal(d.requests.length,2);});
test('failed job aborts',async()=>{const d=fixture();d.job.conclusion='failure';await assert.rejects(read(d));});
test('stale run aborts before reading jobs',async()=>{const d=fixture();d.run.run_attempt=2;await assert.rejects(read(d));assert.equal(d.requests.length,1);});
test('corrupted zip digest rejected',async()=>{const d=fixture();d.bytes=Buffer.from(d.bytes);d.bytes[0]^=1;await assert.rejects(read(d));});
test('non-GitHub storage redirect blocked without forwarding token',async()=>{const d=fixture();d.location='https://example.invalid/secret';await assert.rejects(read(d));assert.ok(d.requests.every(x=>x.url!==d.location));});
test('multiple archive entries rejected without extraction',()=>{assert.throws(()=>decodeProofArchive(zip(true)));});
test('wrong artifact binding rejected before download',async()=>{const d=fixture();d.artifact.workflow_run.id=99;await assert.rejects(read(d));assert.equal(d.requests.length,3);});

test('completed external job with delayed artifact listing remains pending',async()=>{const d=fixture(),old=d.fetch;d.fetch=async(url,opts)=>url.includes('/artifacts?')?Response.json({total_count:0,artifacts:[]}):old(url,opts);assert.deepEqual(await read(d),{status:'pending'});});
test('failed job-bound artifact marker rejects before download',async()=>{const d=fixture();d.job.steps[0].conclusion='failure';await assert.rejects(read(d));assert.equal(d.requests.length,3);});

test('reuse validates the original completed external job and rebinds only identical plan metadata',async()=>{
 const d=fixture();d.run.status='completed';
 const current=makePlan({bindings:{...b,runId:99,controller:'f'.repeat(40)},tracked:files,discovered:files,history});
 const pin={candidate:b.candidate,baseline:b.baseline,priorController:b.controller,priorRunId:11,priorAttempt:1,jobId:12,artifactId:13,archiveSha256:d.artifact.digest.slice(7)};
 assert.deepEqual(priorExternalPlan(current,pin),p);
 const r=await readReusedExternalProof({plan:current,pin,token:'fixture',fetchImpl:d.fetch});
 assert.deepEqual(r.receipt.rows,receipt.rows);assert.deepEqual(r.receipt.build,receipt.build);assert.deepEqual(r.receipt.bindings,current.bindings);
 assert.equal(r.origin.artifactId,13);
 await assert.rejects(readReusedExternalProof({plan:current,pin:{...pin,archiveSha256:'f'.repeat(64)},token:'fixture',fetchImpl:d.fetch}));
 assert.throws(()=>priorExternalPlan(current,{...pin,candidate:'f'.repeat(40)}));
 d.run.status='in_progress';await assert.rejects(readReusedExternalProof({plan:current,pin,token:'fixture',fetchImpl:d.fetch}));
});
