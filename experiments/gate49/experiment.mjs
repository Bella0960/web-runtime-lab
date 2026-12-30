import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync, openSync, closeSync, statSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const manifestBytes = readFileSync(join(root,'manifest.json'));
const manifest = JSON.parse(manifestBytes);
const digest = x => createHash('sha256').update(x).digest('hex');
const fileId = x => digest(x).slice(0,16);
const ids = files => files.map(fileId).sort();
const sorted = xs => [...xs].sort();
const fields = ['tests','failed','passed','cancelled','skipped','todo','topLevel','suites'];
const zero = () => Object.fromEntries(fields.map(k=>[k,0]));
const good = c => fields.every(k=>Number.isSafeInteger(c?.[k])&&c[k]>=0)&&c.tests===c.failed+c.passed+c.cancelled+c.skipped+c.todo;
function validateManifest() {
  assert.equal(manifest.version,1);
  assert.match(manifest.sourceCommit,/^[a-f0-9]{40}$/);
  assert.equal(manifest.inventory.length,552);
  const files = manifest.inventory.map(x=>x.file);
  assert.equal(new Set(files).size,files.length);
  assert.ok(files.every(f=>/^tests\/[A-Za-z0-9._/-]+\.test\.[cm]?js$/.test(f)&&!f.split('/').includes('..')));
  assert.equal(manifest.shards.length,2);
  for (const [i,s] of manifest.shards.entries()) {
    assert.equal(s.id,i); assert.equal(s.files.length,276);
    assert.equal(s.ms,s.files.reduce((n,f)=>n+manifest.inventory.find(x=>x.file===f).ms,0));
  }
  assert.deepEqual(sorted(manifest.shards.flatMap(x=>x.files)),sorted(files));
  assert.equal(new Set(ids(files)).size,files.length);
}
validateManifest();

function git(cwd,...args){return execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}
function checkSource(cwd) {
  assert.equal(git(cwd,'rev-parse','HEAD'),manifest.sourceCommit);
  assert.equal(git(cwd,'status','--porcelain'),'');
  const tracked=git(cwd,'ls-files','-z').split('\0').filter(f=>/(?:\.test\.[cm]?js$|\.spec\.[cm]?js$|(?:^|\/)test[-_.][^/]*\.[cm]?js$)/.test(f));
  assert.deepEqual(sorted(tracked),sorted(manifest.inventory.map(x=>x.file)));
}
function buildHash(cwd) {
  const dist=join(cwd,'dist'), meta=JSON.parse(readFileSync(join(dist,'build-receipt.json'),'utf8'));
  assert.equal(meta.git,manifest.sourceCommit);assert.match(meta.release,/^[a-f0-9]{24}$/);
  assert.ok(Number.isFinite(Date.parse(meta.built)));
  const chunks=[];
  function walk(dir){for(const ent of readdirSync(dir,{withFileTypes:true})){
    const p=join(dir,ent.name),f=relative(dist,p);
    if(ent.isDirectory())walk(p);
    else{
      assert.ok(ent.isFile());
      let b=readFileSync(p);
      // A separately built, identical source carries a different timestamp.
      // No test artifact is modified; only three known receipt fields are
      // normalized for comparison. Unexpected differences fail the join.
      if(f==='build-receipt.json'){
        const j=JSON.parse(b); assert.equal(j.built,meta.built);j.built='TIMESTAMP';b=Buffer.from(JSON.stringify(j));
      } else if(f==='encounter-build-receipt.json'){
        const j=JSON.parse(b);assert.equal(j.gitHead,manifest.sourceCommit);assert.ok(Number.isSafeInteger(j.createdAt));j.createdAt=0;b=Buffer.from(JSON.stringify(j));
      } else if(f.endsWith('.html')){
        const exact='built:"'+meta.built+'"';
        const s=b.toString('utf8');
        if(s.includes(exact))b=Buffer.from(s.replace(exact,'built:"TIMESTAMP"'));
      }
      chunks.push([f,digest(b)]);
    }
  }}
  walk(dist);
  assert.ok(chunks.length>0);
  return {release:meta.release,normalized:digest(JSON.stringify(chunks.sort((a,b)=>a[0].localeCompare(b[0])))),files:chunks.length};
}
async function shard(i,cwd,out){
  const s=manifest.shards[i];assert.ok(s);checkSource(cwd);
  const build=buildHash(cwd);
  const lock=digest(readFileSync(join(cwd,'package-lock.json')));
  const validator=await import(pathToFileURL(join(cwd,'scripts/qa-full-regression.mjs')).href);
  const work=mkdtempSync(join(tmpdir(),'mao-shard-proof-'));
  const start=Date.now();let n=0;
  const invoke=files=>{
    const receipt=join(work,'ledger-'+(++n)+'.json'),log=join(work,'private-'+n+'.log'),fd=openSync(log,'wx',0o600);
    const env={...process.env,QA_FILE_VERDICTS:receipt};
    for(const k of Object.keys(env))if(/^(?:CLOUDFLARE_|CANDIDATE_|ACTIONS_RUNTIME_|ACTIONS_ID_TOKEN_|GITHUB_TOKEN$|GH_TOKEN$|SEALED_|QA_TRUSTED_SCOPE$|QA_REQUIRE_FULL$)/.test(k))delete env[k];
    let run;
    try{run=spawnSync(process.execPath,['--test','--test-concurrency='+ (files.length===1?1:3),'--test-reporter=./scripts/qa-timings.mjs',...files],{cwd,env,stdio:['ignore',fd,fd],shell:false});}
    finally{closeSync(fd);}
    let ledger=null;try{ledger=JSON.parse(readFileSync(receipt,'utf8'));}catch{}
    const status=run.error||run.signal?null:run.status;
    const checked=validator.validateLedger(ledger,status,files.length===1?files[0]:undefined);
    assert.ok(checked,'invalid ledger or unsafe results');
    assert.deepEqual(sorted([...checked.all.keys()]),sorted(files),'shard inventory mismatch');
    return {status,checked};
  };
  try{
    const first=invoke(s.files),failed=first.checked.failed.map(x=>x.file);
    const allowed=validator.permittedRetries(first.checked);
    if(failed.length)assert.ok(allowed?.length===failed.length,'failure not eligible for retry');
    const rows=[];
    for(const [file,row] of first.checked.all){
      let final=row, retried=false;
      if(failed.includes(file)){
        const second=invoke([file]);assert.equal(second.status,0);
        final=second.checked.all.get(file);assert.equal(final.counts.tests,row.counts.tests);
        retried=true;
      }
      assert.ok(final.success&&good(final.counts)&&!final.counts.failed&&!final.counts.cancelled&&!final.counts.skipped&&!final.counts.todo);
      rows.push({id:fileId(file),counts:final.counts,retried});
    }
    assert.equal(git(cwd,'status','--porcelain'),'');
    const receipt={schema:1,kind:'experiment-only',run:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,controller:process.env.GITHUB_SHA,candidate:manifest.sourceCommit,manifest:digest(manifestBytes),id:i,node:process.version,platform:process.platform,arch:process.arch,lock,build,elapsedMs:Date.now()-start,rows:rows.sort((a,b)=>a.id.localeCompare(b.id))};
    writeFileSync(out,JSON.stringify(receipt),{flag:'wx',mode:0o600});
    console.log('SHARD_OK '+i+' files='+rows.length+' tests='+rows.reduce((n,r)=>n+r.counts.tests,0)+' retries='+failed.length+' elapsedMs='+receipt.elapsedMs);
  }finally{rmSync(work,{recursive:true,force:true});}
}
function joinProof(a,b){
  const rs=[a,b];
  for(const [i,r] of rs.entries()){
    assert.equal(r.schema,1);assert.equal(r.kind,'experiment-only');assert.equal(r.id,i);
    assert.equal(r.candidate,manifest.sourceCommit);assert.equal(r.manifest,digest(manifestBytes));
    assert.equal(r.run,process.env.GITHUB_RUN_ID);assert.equal(r.attempt,process.env.GITHUB_RUN_ATTEMPT);assert.equal(r.controller,process.env.GITHUB_SHA);
    assert.ok(Number.isSafeInteger(r.elapsedMs)&&r.elapsedMs>0);
    assert.deepEqual(sorted(r.rows.map(x=>x.id)),ids(manifest.shards[i].files));
    assert.ok(r.rows.every(x=>good(x.counts)&&x.counts.tests>0&&!x.counts.failed&&!x.counts.cancelled&&!x.counts.skipped&&!x.counts.todo&&typeof x.retried==='boolean'));
  }
  for(const k of ['node','platform','arch','lock'])assert.equal(a[k],b[k]);
  assert.deepEqual(a.build,b.build,'normalized build bytes differ');
  const all=rs.flatMap(r=>r.rows);
  assert.deepEqual(sorted(all.map(x=>x.id)),ids(manifest.inventory.map(x=>x.file)));
  assert.ok(all.filter(x=>x.retried).length<=2,'global retry limit exceeded');
  const counts=zero();for(const r of all)for(const k of fields)counts[k]+=r.counts[k];
  return {files:all.length,counts,retries:all.filter(x=>x.retried).length,shardMs:rs.map(r=>r.elapsedMs),parallelGateMs:Math.max(...rs.map(r=>r.elapsedMs)),totalShardMs:rs.reduce((n,r)=>n+r.elapsedMs,0),baselineGateMs:manifest.baselineGateMs,buildFingerprint:a.build.normalized};
}
try{
  const [mode,...args]=process.argv.slice(2);
  if(mode==='manifest'){console.log('MANIFEST_OK 552/552 276+276');}
  else if(mode==='source'){checkSource(resolve(args[0]));console.log('SOURCE_INVENTORY_OK 552/552');}
  else if(mode==='shard')await shard(Number(args[0]),resolve(args[1]),resolve(args[2]));
  else if(mode==='join')console.log('GATE49_EXPERIMENT_ONLY '+JSON.stringify(joinProof(...args.map(x=>JSON.parse(readFileSync(x,'utf8'))))));
  else throw Error('unknown experiment mode');
}catch(e){console.error('GATE49_EXPERIMENT_FAILED '+(e.code==='ERR_ASSERTION'?'assertion':'execution'));process.exitCode=1;}
