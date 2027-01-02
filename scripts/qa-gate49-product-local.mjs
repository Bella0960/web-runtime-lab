// Copied unchanged into the product release tools, invoked ONLY inside the
// original gate loop at gate 49. No standalone CLI, deployment or token.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,openSync,fstatSync,closeSync,mkdtempSync,rmSync,constants,realpathSync,existsSync} from 'node:fs';
import {spawnSync,execFileSync} from 'node:child_process';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {checkPlan,validateReceipt,fileId} from './qa-gate49-proof.mjs';
import {assertFinalInventory,normalizedBuild,regular} from './qa-gate49-fs.mjs';
import {createPermitConsumer} from './qa-gate49-permit.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000}).trim();
function readJson(path){
 let fd;try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);}catch(e){if(e.code==='ENOENT')return null;throw e;}
 try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.size>0&&stat.size<=2_000_000);const b=readFileSync(fd);assert.equal(b.length,stat.size);return JSON.parse(b);}finally{closeSync(fd);}
}
function safeTestEnv(env){
 const out={};for(const k of ['PATH','HOME','USER','LOGNAME','LANG','LC_ALL','TZ','CI','GITHUB_ACTIONS','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT','GITHUB_SHA','RUNNER_TEMP','TMPDIR','PLAYWRIGHT_BROWSERS_PATH','PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD','NODE_EXTRA_CA_CERTS'])if(typeof env[k]==='string')out[k]=env[k];return out;
}
export function verifyLocalInputs(cwd,plan,env){
 checkPlan(plan);
 assert.equal(env.QA_GATE49_PROTOCOL,'formal-core-v1');
 assert.equal(env.GITHUB_ACTIONS,'true');
 assert.equal(Number(env.GITHUB_RUN_ID),plan.bindings.runId);
 assert.equal(Number(env.GITHUB_RUN_ATTEMPT),plan.bindings.attempt);
 assert.equal(env.GITHUB_SHA,plan.bindings.controller);
 assert.equal(process.version,plan.bindings.node);
 assert.equal(process.platform,plan.bindings.platform);assert.equal(process.arch,plan.bindings.arch);
 assert.ok(!env.CLOUDFLARE_API_TOKEN&&!env.CLOUDFLARE_ACCOUNT_ID&&!env.GH_TOKEN&&!env.GITHUB_TOKEN);
 assert.equal(git(cwd,'rev-parse','HEAD'),plan.bindings.candidate);
 assert.equal(git(cwd,'status','--porcelain'),'');
 assert.equal(digest(regular(cwd,'package-lock.json')),plan.bindings.lock);
 assertFinalInventory(cwd,plan);
 const root=realpathSync(env.RUNNER_TEMP),paths=['QA_GATE49_PLAN_PATH','QA_GATE49_LOCAL_PATH','QA_GATE49_PERMIT_PATH'].map(k=>env[k]);
 assert.ok(paths.every(x=>typeof x==='string'&&dirname(x).startsWith(root+'/')&&realpathSync(dirname(x))===dirname(x)));
 assert.equal(new Set(paths.map(dirname)).size,1);assert.equal(new Set(paths).size,3);
 assert.deepEqual(readJson(paths[0]),plan);
 assert.ok(typeof env.QA_GATE49_PUBLIC_KEY==='string'&&env.QA_GATE49_PUBLIC_KEY.includes('BEGIN PUBLIC KEY'));
 return {localPath:paths[1],permitPath:paths[2]};
}
export function rowsFromLedger(plan,part,first,retryFiles,again){
 const expected=plan.parts[part].files;
 assert.deepEqual([...first.all.keys()].sort(),[...expected].sort());
 assert.ok(Array.isArray(retryFiles)&&retryFiles.length===first.failed.length&&retryFiles.every(f=>first.failed.some(r=>r.file===f)));
 const rows=[];
 for(const [file,row] of first.all){
  let final=row;
  if(retryFiles.includes(file)){const ret=again(file);assert.equal(ret.status,0);assert.deepEqual([...ret.ledger.all.keys()],[file]);final=ret.ledger.all.get(file);assert.equal(final.counts.tests,row.counts.tests);}
  rows.push({id:fileId(file),first:row.counts,final:final.counts,retry:retryFiles.includes(file)});
 }
 return rows.sort((a,b)=>a.id.localeCompare(b.id));
}
// Only fixed categories and inventory-derived hashes are allowed out of the
// sealed controller runner. Never print ledger names, messages or raw TAP.
export function shardDiagnostics(plan,part,files,raw,status){
 const expected=new Set(plan.parts[part].files),selected=new Set(files.filter(f=>expected.has(f)));
 const issues=new Map();
 const add=(file,reason)=>{if(selected.has(file)){const id=fileId(file);issues.set(id+':'+reason,{id,reason});}};
 const wrappers=new Set();
 for(const row of Array.isArray(raw?.completedFiles)?raw.completedFiles:[]){
  if(!selected.has(row?.file))continue;
  wrappers.add(row.file);if(row.passed!==true)add(row.file,'wrapper-failed');
 }
 for(const row of Array.isArray(raw?.summaries)?raw.summaries:[]){
  if(!selected.has(row?.file))continue;
  const n=row.counts;
  if(row.success!==true||n?.failed>0)add(row.file,'test-failed');
  if(n?.cancelled>0||n?.skipped>0||n?.todo>0)add(row.file,'unsafe-count');
  if(Number.isSafeInteger(n?.tests)&&n.tests<plan.minimumCounts[fileId(row.file)])add(row.file,'historical-floor');
 }
 if(raw)for(const file of selected)if(!wrappers.has(file))add(file,'missing-wrapper');
 return {part,exit:status===0?'pass':status===1?'fail':'incomplete',ledger:raw?'present':'missing',selected:selected.size,completed:wrappers.size,issues:[...issues.values()].slice(0,40)};
}

export async function runProofShard(cwd,plan,part,env){
 checkPlan(plan);assert.ok([0,1].includes(part));
 assertFinalInventory(cwd,plan);
 const build=normalizedBuild(cwd,plan.bindings.candidate);
 const validator=await import(pathToFileURL(join(cwd,'scripts/qa-full-regression.mjs')).href);
 const work=mkdtempSync(join(env.RUNNER_TEMP,'formal-shard-'));let n=0,phase='initial';const started=performance.now();
 try{
  const invoke=files=>{
   const invokeStarted=performance.now();
   const ledgerPath=join(work,'ledger-'+(++n)+'.json'),log=join(work,'private-'+n+'.log'),fd=openSync(log,'wx',0o600);
   let result;try{result=spawnSync(process.execPath,['--test','--test-concurrency='+(files.length===1?1:3),'--test-reporter=./scripts/qa-timings.mjs',...files],{cwd,env:{...safeTestEnv(env),QA_FILE_VERDICTS:ledgerPath},stdio:['ignore',fd,fd],shell:false,timeout:30*60_000});}finally{closeSync(fd);}
   const status=result.error||result.signal?null:result.status;
   phase='ledger';
   const raw=readJson(ledgerPath);
   const previous=process.env.QA_LEDGER_DIAGNOSTICS;let ledger;
   try{process.env.QA_LEDGER_DIAGNOSTICS='1';ledger=validator.validateLedger(raw,status,files.length===1?files[0]:undefined);}
   finally{if(previous===undefined)delete process.env.QA_LEDGER_DIAGNOSTICS;else process.env.QA_LEDGER_DIAGNOSTICS=previous;}
   const diag=shardDiagnostics(plan,part,files,raw,status);
   console.error('FORMAL_SHARD_INVOKE:'+JSON.stringify({part,files:files.length,retry:files.length===1,exit:diag.exit,elapsedMs:Math.round(performance.now()-invokeStarted)}));
   if(!ledger||status!==0||diag.issues.length)console.error('FORMAL_SHARD_DIAGNOSTIC:'+JSON.stringify(diag));
   assert.ok(ledger,'missing or invalid complete-file ledger');assert.deepEqual([...ledger.all.keys()].sort(),[...files].sort());return {status,ledger};
  };
  const first=invoke(plan.parts[part].files);
  phase='file-verdicts';
  const rows=rowsFromLedger(plan,part,first.ledger,validator.permittedRetries(first.ledger),f=>invoke([f]));
  phase='post-test-inventory-build';
  assertFinalInventory(cwd,plan);assert.deepEqual(build,normalizedBuild(cwd,plan.bindings.candidate));
  const receipt={protocol:'formal-core-shard-v1',bindings:plan.bindings,planDigest:plan.digest,part,build,elapsedMs:Math.max(1,Math.round(performance.now()-started)),rows};
  phase='receipt-contract';
  return validateReceipt(plan,receipt,part);
 }catch(e){console.error('FORMAL_SHARD_FAILED_PHASE:'+part+':'+phase);throw e;}
 finally{rmSync(work,{recursive:true,force:true});}
}
export async function runLocalGate49({cwd=process.cwd(),plan,env=process.env}){
 cwd=realpathSync(cwd);const {localPath,permitPath}=verifyLocalInputs(cwd,plan,env);
 assert.ok(!existsSync(localPath)&&!existsSync(permitPath),'gate49 already started');
 const local=await runProofShard(cwd,plan,0,env);
 verifyLocalInputs(cwd,plan,env);
 const tmp=localPath+'.new';writeFileSync(tmp,JSON.stringify(local),{flag:'wx',mode:0o600});renameSync(tmp,localPath);
 const consume=createPermitConsumer(),waitStarted=performance.now(),deadline=waitStarted+4*60_000;
 let lastBeat=0;
 for(;;){
  const waitedMs=Math.round(performance.now()-waitStarted);
  if(performance.now()>=deadline){
   // Name the segment: local shard already passed; the external shard or
   // its preparation did not deliver a signed permit in time. This is a
   // located failure, not a product-test failure, and never a pass.
   console.error('FORMAL_GATE49_PERMIT_TIMEOUT:'+JSON.stringify({segment:'external-shard-permit',waitedMs,budgetMs:240_000,localElapsedMs:local.elapsedMs}));
   throw new Error('external gate49 shard permit did not arrive within 240s after local shard passed (waited '+waitedMs+'ms); check external preparation segment timings');
  }
  if(waitedMs-lastBeat>=30_000){lastBeat=waitedMs;console.error('FORMAL_GATE49_PERMIT_WAIT:'+JSON.stringify({segment:'external-shard-permit',waitedMs,budgetMs:240_000}));}
  let permit=null;
  try{permit=readJson(permitPath);}catch(e){
   // A permit being written concurrently can be momentarily unparsable;
   // that is "not arrived yet", distinct from an invalid signed permit.
   if(!(e instanceof SyntaxError))throw e;
  }
  if(permit){
   const joined=consume({plan,local,permit,publicKey:env.QA_GATE49_PUBLIC_KEY});
   assertFinalInventory(cwd,plan);assert.deepEqual(normalizedBuild(cwd,plan.bindings.candidate),local.build);
   return joined;
  }
  await sleep(Math.min(250,Math.max(1,deadline-performance.now())));
 }
}
