// Shared product/controller filesystem proof, no deployment or credentials.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,lstatSync,realpathSync} from 'node:fs';
import {join,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import {checkedInventory} from './qa-gate49-proof.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>JSON.stringify(x);
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000}).trim();
export function trackedFiles(cwd){return git(cwd,'ls-files','-z').split('\0').filter(Boolean);}
export function actualFiles(cwd,{all=false}={}){
 const files=[];
 function walk(d){for(const e of readdirSync(d,{withFileTypes:true})){
  if(!all&&(e.name==='.git'||e.name==='node_modules'))continue;
  const p=join(d,e.name),f=relative(cwd,p);
  if(e.isDirectory())walk(p);else if(e.isFile()||e.isSymbolicLink())files.push(f);else throw Error('unsupported filesystem entry');
 }}
 walk(cwd);return files;
}
export function assertFinalInventory(cwd,plan){
 // Check generated/ignored files as well as the tracked test list after all
 // gates, before issuing the one-time publish record.
 const actual=checkedInventory(trackedFiles(cwd),actualFiles(cwd),plan.inventory);
 assert.deepEqual(actual,plan.inventory,'final inventory differs from approved plan');
}
export function regular(cwd,f){
 assert.ok(!f.startsWith('/')&&!f.split('/').some(x=>!x||x==='.'||x==='..'));
 const p=join(cwd,f);assert.ok(lstatSync(p).isFile()&&!lstatSync(p).isSymbolicLink());
 assert.equal(realpathSync(p),p,'symlink or escape');
 return readFileSync(p);
}
export function normalizedBuild(cwd,candidate,{afterStamp=false}={}){
 const localDist=join(cwd,'dist');assert.ok(lstatSync(localDist).isDirectory()&&!lstatSync(localDist).isSymbolicLink());
 const dist=realpathSync(localDist),meta=JSON.parse(regular(dist,'build-receipt.json').toString('utf8'));
 assert.equal(meta.git,candidate);assert.match(meta.release,/^[0-9a-f]{24}$/);assert.ok(Number.isFinite(Date.parse(meta.built)));
 const all=[];
 for(const f of actualFiles(dist,{all:true})){
  // This receipt is stamped only after the main gate loop. It must be
  // included in the final raw deploymentFingerprint, not cross-shard digest.
  if(f==='qa-build-receipt.json'){
   assert.ok(afterStamp,'unexpected pre-validation QA stamp');
   assert.deepEqual(JSON.parse(regular(dist,f).toString('utf8')),{sourceCommit:candidate});
   continue;
  }
  let b=regular(dist,f);
  if(f==='build-receipt.json'){const j=JSON.parse(b);assert.equal(j.built,meta.built);j.built='TIMESTAMP';b=Buffer.from(JSON.stringify(j));}
  else if(f==='encounter-build-receipt.json'){const j=JSON.parse(b);assert.equal(j.gitHead,candidate);assert.ok(Number.isSafeInteger(j.createdAt));j.createdAt=0;b=Buffer.from(JSON.stringify(j));}
  else if(f.endsWith('.html')){const exact='built:"'+meta.built+'"',v=b.toString('utf8');if(v.includes(exact))b=Buffer.from(v.replace(exact,'built:"TIMESTAMP"'));}
  all.push([f,hash(b)]);
 }
 return {release:meta.release,normalized:hash(canonical(all.sort((a,b)=>a[0].localeCompare(b[0])))),files:all.length};
}
