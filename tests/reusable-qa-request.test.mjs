import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const yaml=readFileSync(new URL('../.github/workflows/reusable-qa-request.yml',import.meta.url),'utf8');
const script=yaml.match(/node --input-type=module <<'JS'\n([\s\S]*?)\n\s*JS\n/)[1].split('\n').map(line=>line.replace(/^ {10}/,'')).join('\n');
const sha='a'.repeat(40);
function invoke(request, event='push'){
  const root=mkdtempSync(join(tmpdir(),'qa-contract-'));
  try{
    mkdirSync(join(root,'.github'));
    writeFileSync(join(root,'.github/qa-release-request.json'),JSON.stringify(request));
    const out=join(root,'output');
    const result=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:root,encoding:'utf8',timeout:5000,env:{EVENT:event,OPERATION:request.operation||'',CANDIDATE:request.candidate||'',CONFIRMATION:request.confirmation||'',GITHUB_OUTPUT:out}});
    return {status:result.status,output:existsSync(out)?readFileSync(out,'utf8'):''};
  }finally{rmSync(root,{recursive:true,force:true});}
}
test('valid verify and QA release request produce only expected outputs',()=>{
  for(const event of ['push','workflow_dispatch']){
    for(const operation of ['verify','release']){
      const r=invoke({operation,candidate:sha,confirmation:operation==='release'?'qa-only':''},event);
      assert.equal(r.status,0);
      assert.equal(r.output,'operation='+operation+'\nsha='+sha+'\n');
    }
  }
});
test('invalid input cannot produce a release output',()=>{
  for(const request of [
    {operation:'release',candidate:sha},
    {operation:'release',candidate:sha,confirmation:'wrong'},
    {operation:'verify',candidate:'main'},
    {operation:'verify',candidate:sha+'\nextra=value'},
    {operation:'verify',candidate:[sha]},
    {operation:'verify',candidate:sha,extra:true},
    {operation:'other',candidate:sha},
  ]){
    const r=invoke(request);
    assert.notEqual(r.status,0);
    assert.equal(r.output,'');
  }
});
test('PR validation cannot reach the existing release job',()=>{
  assert.match(yaml,/request-contract:\n\s+if: github.event_name == 'pull_request'/);
  assert.match(yaml,/needs: \[preflight, approve\]/);
  assert.match(yaml,/github.event_name == 'schedule' && needs.approve.result == 'success'/);
  assert.match(yaml,/github.triggering_actor == github.repository_owner/);
  const safeJob=yaml.split('  request-contract:')[1].split('\n  preflight:')[0];
  assert.doesNotMatch(safeJob,/secrets\.|run-candidate|path: candidate/);
});

test('both operations require the adaptive gate and verification has no deploy credentials',()=>{
  const verify=yaml.split('      - name: Verify once without deployment credentials')[1].split('      - name: Automatically select scope')[0];
  assert.match(verify,/QA_ADAPTIVE_RELEASE: '1'/);
  assert.doesNotMatch(verify,/CLOUDFLARE_|CANDIDATE_RELEASE_ACK|secrets\./);
  assert.match(yaml,/if \(!source\.includes\("process\.env\.QA_ADAPTIVE_RELEASE === '1'"\)\) fail\(\);/);
  assert.doesNotMatch(yaml,/adaptive \? refs\[0\] : legacy/);
});

// Preserve the retired workflow's safety assertions at the current entry.
const runner = readFileSync(new URL('../scripts/run-candidate.mjs', import.meta.url), 'utf8');
test('current request preserves restricted checkout and QA-only runner boundaries',()=>{
  assert.match(yaml,/permissions:\s*\n  contents: read/);
  assert.match(yaml,/cancel-in-progress: false/);
  assert.match(yaml,/secrets\.CANDIDATE_REPOSITORY/);
  assert.match(yaml,/secrets\.CANDIDATE_READ_TOKEN/);
  assert.match(runner,/args\.push\('--qa-only'\)/);
  assert.doesNotMatch(runner,/args\.push\('--deploy'\)/);
  assert.doesNotMatch(yaml,/working-directory: candidate/);
  const cache = yaml.split('      - name: Select the reviewed pinned browser cache')[1].split('      - name: Verify once without deployment credentials')[0];
  assert.equal((yaml.match(/uses: actions\/cache\//g)||[]).length,2);
  assert.equal((cache.match(/path: ~\/\.cache\/ms-playwright/g)||[]).length,2);
  assert.equal((cache.match(/key: qa-browser-bin-v1-ubuntu24-x64-playwright-1\.64\.1/g)||[]).length,2);
  assert.doesNotMatch(cache,/restore-keys|secrets\.|CLOUDFLARE|run-candidate|working-directory: candidate/);
  assert.match(cache,/node scripts\/qa-browser-cache\.mjs install[\s\S]*actions\/cache\/save@v4/);
  const artifact = yaml.split('uses: actions/upload-artifact@v4')[1].split('      - name:')[0];
  assert.match(artifact,/path: \$\{\{ runner.temp \}\}\/qa-publication.json/);
  assert.equal(yaml.match(/uses: actions\/upload-artifact@v4/g).length, 1);
  assert.match(runner,/stdio:\s*\['ignore', descriptor, descriptor, 'pipe'\]/);
  assert.match(runner,/unlinkSync\(outputPath\)/);
  assert.match(runner,/Expected candidate validation and safety gates are missing/);
  assert.doesNotMatch(runner,/console\.(log|error)\(.*(releaseSource|result\.stderr|readFileSync\(outputPath)/);
  for(const content of [yaml,runner]) assert.equal(content.toLowerCase().includes(String.fromCharCode(109,97,111)),false);
});

test('request-file verify is candidate-scoped and does not share the release concurrency lock', () => {
  assert.doesNotMatch(yaml, /^concurrency:/m);
  const preflight = yaml.split('  preflight:')[1].split('\\n  request:')[0];
  const request = yaml.split('  request:')[1];
  assert.ok(preflight.includes('operation: ${{ steps.request.outputs.operation || steps.pull.outputs.operation }}'));
  assert.ok(preflight.includes('sha: ${{ steps.request.outputs.sha || steps.pull.outputs.sha }}'));
  assert.ok(request.includes('needs: [preflight, approve]'));
  assert.ok(request.includes("group: ${{ needs.preflight.outputs.operation == 'release' && 'sealed-candidate' || format('reusable-verify-{0}', needs.preflight.outputs.sha) }}"));
  assert.ok(request.includes("if: needs.preflight.outputs.operation == 'verify'"));
  assert.ok(request.includes("if: needs.preflight.outputs.operation == 'release'"));
  assert.ok(request.includes('cancel-in-progress: false'));
});

test('scheduled publication needs owner environment approval and a fresh release-lock recheck', () => {
  assert.match(yaml, /name: qa-release/);
  assert.match(yaml, /vars.QA_AUTO_PULL == 'true'/);
  assert.match(yaml, /queue: max/);
  assert.match(yaml, /SOURCE_READ_TOKEN: \$\{\{ secrets.CANDIDATE_READ_TOKEN \}\}/);
  const approval = yaml.split('  approve:')[1].split('\n  request:')[0];
  assert.doesNotMatch(approval, /secrets\.|run-candidate/);
  assert.match(yaml, /run: node scripts\/qa-candidate-pull.mjs recheck/);
  assert.match(yaml, /operation == 'release' && \(github.event_name != 'schedule' \|\| steps.recheck.outputs.publish == 'true'\)/);
});


test('candidate checkout preserves complete ancestry for the deployed baseline gate', () => {
  // The current owner-approved public source path uses a full clone rather
  // than the retired checkout action. Keep the immutable SHA/ancestry guard.
  const checkout = yaml.split('      - name: Fetch public candidate source without cross-repository credentials')[1]
    .split('      - name: Validate candidate and approved branch')[0];
  assert.match(checkout, /CANDIDATE_SHA: \$\{\{ needs\.preflight\.outputs\.sha \}\}/);
  assert.match(checkout, /git clone --no-checkout "https:\/\/github\.com\/\$SOURCE_REPOSITORY\.git" candidate/);
  assert.match(checkout, /git -C candidate fetch --no-tags origin "\$CANDIDATE_SHA"/);
  assert.match(checkout, /git -C candidate checkout --detach FETCH_HEAD/);
  assert.doesNotMatch(checkout, /--depth|--shallow|--single-branch|SOURCE_READ_TOKEN|CANDIDATE_READ_TOKEN|persist-credentials: true/);
  assert.match(yaml,/git\(\['rev-parse','HEAD'\]\) !== process\.env\.EXPECTED_SHA/);
});


// The expanded performance receipt is pinned to the exact candidate and all
// eight measured viewports, including the original three phone sizes.
import { validateEcoPerformanceReceipt } from '../scripts/eco-performance-receipt.mjs';
function performanceFixture() {
  const viewports = [320,360,375,390,430,480,768,1024];
  const receipt = {
    gitHead: sha, schemaVersion: 1, browser: 'Chromium',
    scope: 'synthetic-browser-account-metadata (not real Worker login)',
    viewports, timings: {}, checked: {}, errors: []
  };
  for (const width of viewports) {
    for (const key of ['singleChatMemoryQueryMs','syntheticAccountSwitchMs','syntheticAccountIsolationQueryMs']) {
      receipt.timings[key + width] = width / 100;
    }
    for (const key of ['lifeDetailAndMenu','firstMeetAndRoute','reunionAndReturn','chatMemoryScoped','accountIsolationSynthetic']) {
      receipt.checked[key + width] = true;
    }
  }
  return receipt;
}
test('ECO receipt validates and emits measured metrics at all eight sizes', () => {
  const lines = validateEcoPerformanceReceipt(performanceFixture(), sha);
  assert.equal(lines.length, 8);
  assert.equal(lines[0], 'ECO_CHROMIUM_METRIC:320:memory_query_ms=3.200:synthetic_account_switch_ms=3.200:synthetic_account_query_ms=3.200');
  assert.match(lines[7], /^ECO_CHROMIUM_METRIC:1024:/);
  assert.ok(lines.some(line => line.startsWith('ECO_CHROMIUM_METRIC:375:')));
  assert.ok(lines.some(line => line.startsWith('ECO_CHROMIUM_METRIC:390:')));
  assert.ok(lines.some(line => line.startsWith('ECO_CHROMIUM_METRIC:430:')));
  assert.match(runner, /validateEcoPerformanceReceipt\(receipt, actual\.stdout\.trim\(\)\)/);
});
test('ECO receipt rejects wrong candidate, old or unordered sizes, fake data and missing checks', () => {
  for (const change of [
    r => r.gitHead = 'b'.repeat(40),
    r => r.scope = 'production',
    r => r.browser = 'WebKit',
    r => r.schemaVersion = 2,
    r => r.viewports = [375,390,430],
    r => r.viewports.reverse(),
    r => r.viewports[0] = '320',
    r => r.errors.push('synthetic failure'),
    r => r.timings.singleChatMemoryQueryMs375 = -1,
    r => r.timings.syntheticAccountSwitchMs1024 = 120001,
    r => r.timings.singleChatMemoryQueryMs320 = NaN,
    r => delete r.timings.syntheticAccountIsolationQueryMs768,
    r => delete r.checked.accountIsolationSynthetic430,
    r => r.checked.lifeDetailAndMenu320 = false
  ]) {
    const receipt = performanceFixture();
    change(receipt);
    assert.throws(() => validateEcoPerformanceReceipt(receipt, sha), /ECO browser/);
  }
});

test('scoped release requires controller-approved policy and complete single-entry diff',async()=>{
  const {trustedScope,allowScope}=await import('../scripts/qa-scope.mjs');
  const head='b'.repeat(40);
  const git=(cmd,...args)=>{
    if(cmd==='ls-tree'){
      const path=args.at(-1);
      const id=path.endsWith('plan.mjs')?'d07d31196f99533ca9fa525140efe3a8a945dea8':'4c431fd0b50085d867534f99755132914b5ca792';
      return '100644 blob '+id+'\t'+path+'\n';
    }
    if(cmd==='diff') return 'M\0games/css/cooking.css\0';
  };
  assert.equal(trustedScope(sha,head,git),true);
  for(const base of [undefined,'',head]) assert.equal(trustedScope(base,head,git),false);
  for(const diff of ['M\0shared/a.css\0','M\0music/music.html\0M\0sw.js\0','D\0library/library.html\0','M\0account/login.html\0','M\0tests/test.mjs\0']){
    assert.equal(trustedScope(sha,head,(cmd,...args)=>cmd==='diff'?diff:git(cmd,...args)),false);
  }
  for(const blocked of ['ls-tree','merge-base','diff']){
    assert.equal(trustedScope(sha,head,(cmd,...args)=>{if(cmd===blocked)throw Error();return git(cmd,...args)}),false);
  }
  assert.equal(await allowScope('.',undefined,false),false);
  assert.equal(await allowScope('.','https://invalid.invalid',true),false);
});

test('scope reader refuses a noncanonical origin before sending a request',async()=>{
  const {allowScope}=await import('../scripts/qa-scope.mjs');
  const original=globalThis.fetch;
  let called=false;
  try {
    globalThis.fetch=()=>{called=true;throw Error('unexpected network call')};
    assert.equal(await allowScope('.','https://other.invalid/receipt',false),false);
    assert.equal(called,false);
  } finally {globalThis.fetch=original}
});

test('scheduled and manual live regression are read-only and pinned to the canonical receipt',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/qa-live-regression.yml',import.meta.url),'utf8');
  assert.match(workflow,/schedule:[\s\S]*workflow_dispatch:/);
  assert.match(workflow,/await liveSha\(process.env.QA_RECEIPT_URL\)/);
  assert.match(workflow,/github.triggering_actor == github.repository_owner/);
  assert.match(workflow,/CANDIDATE_SHA: \$\{\{ needs.baseline.outputs.sha \}\}/);
  assert.match(workflow,/QA_REQUIRE_FULL: '1'/);
  assert.match(workflow,/run: node scripts\/run-candidate.mjs verify/);
  assert.doesNotMatch(workflow,/CLOUDFLARE|DEPLOY_TOKEN|release --|run-candidate.mjs release|: write/);
  const common='      - name: Pin published candidate for credential-free regression';
  assert.equal(workflow.split(common)[1],yaml.split(common)[1].replaceAll('needs.preflight','needs.baseline'));
});

test('regression history can only raise release risk and never grants deployment',()=>{
  const guard=yaml.split('      - name: Require full checks if recent regression is unresolved')[1].split('      - name: Automatically select scope')[0];
  assert.match(guard,/qa-live-regression\.yml\/runs/);
  assert.match(guard,/if ! gh api/);
  assert.match(guard,/QA_REQUIRE_FULL=1/);
  assert.doesNotMatch(guard,/QA_REQUIRE_FULL=0|DEPLOY_TOKEN|run-candidate/);
});

test('second policy permits reviewed adjacent pages only with identical pinned policy and regular files',async()=>{
  const {trustedScope}=await import('../scripts/qa-scope.mjs');
  const head='b'.repeat(40);
  let diff='M\0chat/chat/chat-search.html\0M\0chat/v21/home.html\0';
  const ids={'scripts/qa-direct-release.mjs':'cd7abe00ed7c1a03f58eff75e40d177721194c69',
    'scripts/qa-release-plan.mjs':'14faf233c141133a9c4cdf88f8b39a2bebe691db',
    'scripts/qa-timings.mjs':'4ffd439d0466dba43fd361e342167a7ad54d8c03'};
  let mode='100644';
  const git=(cmd,...args)=>{
    const path=args.at(-1);
    if(cmd==='diff')return diff;
    if(cmd==='ls-tree')return (ids[path]?'100644':mode)+' blob '+(ids[path]||sha)+'\t'+path+'\n';
  };
  assert.equal(trustedScope(sha,head,git),true);
  const adjacent=diff;
  diff='M\0chat/v21/r21.html\0M\0chat/v21/home.html\0';assert.equal(trustedScope(sha,head,git),false);
  diff=adjacent;
  mode='120000';assert.equal(trustedScope(sha,head,git),false);
  mode='100644';diff+='M\0shared/js/runtime.js\0';assert.equal(trustedScope(sha,head,git),false);
  for(const path of ['wallet/takeout.html','chat/date/date.html','chat/call/voice-call.html','chat/call/video-call.html','theme-studio/workbench.html']){
    diff='M\0'+path+'\0';
    assert.equal(trustedScope(sha,head,git),false,path);
  }
  diff='M\0chat/v21/home.html\0';
  ids['scripts/qa-release-plan.mjs']=head;
  assert.equal(trustedScope(sha,head,git),false);
});

test('profile stream accepts only known numeric timing and fixed install outcomes',async()=>{
  const {timingReader}=await import('../scripts/qa-scope.mjs');
  const output=[],read=timingReader(new Set(['a'.repeat(16)]),x=>output.push(x));
  read('private\n# QA_TIME:FILE:aaaaaaaa');
  read('aaaaaaaa:1:200\n# QA_TIME:CASE:bbbbbbbbbbbbbbbb:1:4\nQA_WEBKIT_INSTALL_ATTEMPT:2:success\nQA_WEBKIT_INSTALL_ATTEMPT:1:other\n');
  assert.deepEqual(output,['QA_TIME:FILE:aaaaaaaaaaaaaaaa:1:200','QA_WEBKIT_INSTALL_ATTEMPT:2:success']);
});

test('a no-op, verify, partial history or unresolved background regression never clears risk',async()=>{
  const {clearHistory}=await import('../scripts/qa-regression-history.mjs');
  const page=(...ids)=>({total_count:ids.length,workflow_runs:ids.map(id=>({id,event:'push',head_branch:'main',status:'completed',conclusion:'success'}))});
  const job=(...jobs)=>({total_count:jobs.length,jobs});
  const bg=conclusion=>({name:'Full QA regression '+sha,conclusion});
  const release={name:'QA request '+sha,conclusion:'success',steps:[{name:'Automatically select scope, validate and publish QA once',conclusion:'success'}]};
  const data={1:job(release,bg('success')),2:job({name:'Verify',conclusion:'success'}),3:job(bg('skipped')),4:job(bg('failure'))};
  const check=daily=>clearHistory(daily,page(9,2,1),9,id=>data[id]);
  assert.equal(check(page()),true);
  assert.equal(check(page(3,4)),false);
  assert.equal(check(page(3)),false);
  for(const outcome of ['failure','cancelled',null]){
    data[1]=job(release,bg(outcome));
    assert.equal(check(page()),false);
  }
  data[1]={total_count:2,jobs:[release]};
  assert.throws(()=>check(page()),/Incomplete/);
  assert.equal(check({total_count:2,workflow_runs:[]}),false);
});

test('WebKit progress is numeric, monotonic and never invents a cache result',async()=>{
  const {webkitPhases}=await import('../scripts/qa-scope.mjs');
  const out=[],observe=webkitPhases(value=>out.push(value));
  observe('Installing dependencies...',1200);
  observe('Installing dependencies...',1400);
  observe('Downloading WebKit from private',20000);
  observe('WebKit v1 downloaded to private',24000);
  assert.deepEqual(out,['QA_WEBKIT_PHASE:dependencies:1200ms','QA_WEBKIT_PHASE:download:20000ms','QA_WEBKIT_PHASE:downloaded:24000ms']);
  const empty=[];
  webkitPhases(v=>empty.push(v))('other',4000);
  assert.deepEqual(empty,[]);
});

test('a discovery-only red schedule does not replace actual regression evidence',async()=>{
  const {clearHistory}=await import('../scripts/qa-regression-history.mjs');
  const success={id:1,head_branch:'main',status:'completed',conclusion:'success',event:'push'};
  const poll={id:2,head_branch:'main',status:'completed',conclusion:'failure',event:'schedule'};
  const page=(...workflow_runs)=>({total_count:workflow_runs.length,workflow_runs});
  const release={name:'QA request known',conclusion:'success',steps:[{name:'Automatically select scope, validate and publish QA once',conclusion:'success'}]};
  const regression={name:'Full QA regression known',conclusion:'success'};
  const suffix=' ${{ needs.preflight.outputs.sha }}';
  const jobs=[{name:'preflight',status:'completed',conclusion:'failure',steps:[["Set up job","success"],["Run actions/checkout@v4","success"],["Run actions/setup-node@v4","success"],["Validate immutable request","skipped"],["Pull exact candidate from successful source handoff","failure"],["Post Run actions/setup-node@v4","skipped"],["Post Run actions/checkout@v4","success"],["Complete job","success"]].map(([name,conclusion])=>({name,conclusion,status:'completed'}))},
    ...['request-contract','Owner approval'+suffix,'QA request'+suffix,'Full QA regression'+suffix].map(name=>({name,status:'completed',conclusion:'skipped',steps:null}))];
  const check=(pollRun=poll,discovery=jobs,previous=[release,regression],older=true)=>
    clearHistory(page(),older?page(pollRun,success):page(pollRun),3,id=>{
      const j=id===2?discovery:previous;return {total_count:j.length,jobs:j}
    });
  assert.equal(check(),true);
  assert.equal(check(poll,jobs,[release,{...regression,conclusion:'failure'}]),false);
  assert.equal(check(poll,jobs,[],false),false);
  for(const prop of [{event:'push'},{status:'in_progress'},{conclusion:'cancelled'}])assert.equal(check({...poll,...prop}),false);
  for(const index of [1,2,3,4]){
    for(const change of [{name:'unknown'},{steps:[{conclusion:'skipped'}]},{conclusion:'failure'},{conclusion:'success'},{status:'queued'}]){
      assert.equal(check(poll,jobs.map((j,i)=>i===index?{...j,...change}:j)),false);
    }
  }
  assert.equal(check(poll,jobs.slice(0,-1)),false);
  assert.equal(check(poll,[...jobs,{name:'another job'}]),false);
  assert.equal(check(poll,[{...jobs[0],steps:[]},...jobs.slice(1)]),false);
  assert.equal(check(poll,[{...jobs[0],steps:[...jobs[0].steps,{name:'unrecognized step',status:'completed',conclusion:'success'}]},...jobs.slice(1)]),false);
});

test('only exact post-upload failure with all 51 ordered sealed passes is recoverable',async()=>{
 const {RECOVERY,exactFailedRun,exactFailedLog,exactReconciliationRun,readExactHistory}=await import('../scripts/qa-reconcile-696.mjs');
 const {clearHistory}=await import('../scripts/qa-regression-history.mjs');
 const run={id:RECOVERY.run,head_sha:RECOVERY.controller,head_branch:'main',event:'push',status:'completed',conclusion:'failure',run_attempt:1,path:'.github/workflows/reusable-qa-request.yml'};
 const jobs=[{"id":162847868842,"name":"preflight","status":"completed","conclusion":"success","steps":[{"name":"Set up job","status":"completed","conclusion":"success"},{"name":"Run actions/checkout@v4","status":"completed","conclusion":"success"},{"name":"Run actions/setup-node@v4","status":"completed","conclusion":"success"},{"name":"Validate immutable request","status":"completed","conclusion":"success"},{"name":"Pull exact candidate from successful source handoff","status":"completed","conclusion":"skipped"},{"name":"Post Run actions/setup-node@v4","status":"completed","conclusion":"success"},{"name":"Post Run actions/checkout@v4","status":"completed","conclusion":"success"},{"name":"Complete job","status":"completed","conclusion":"success"}]},{"id":162847870733,"name":"request-contract","status":"completed","conclusion":"skipped","steps":[]},{"id":162847931160,"name":"QA request c0d70d8d291872aa3fdd75bb1a9406da5fb0e9dd","status":"completed","conclusion":"failure","steps":[{"name":"Set up job","status":"completed","conclusion":"success"},{"name":"Run actions/checkout@v4","status":"completed","conclusion":"success"},{"name":"Run actions/setup-node@v4","status":"completed","conclusion":"success"},{"name":"Public content guard","status":"completed","conclusion":"success"},{"name":"Recheck owner approval and exact candidate under release lock","status":"completed","conclusion":"skipped"},{"name":"Fetch public candidate source without cross-repository credentials","status":"completed","conclusion":"success"},{"name":"Validate candidate and approved branch without exposing private paths","status":"completed","conclusion":"success"},{"name":"Verify once without deployment credentials","status":"completed","conclusion":"skipped"},{"name":"Require full checks if recent regression is unresolved","status":"completed","conclusion":"success"},{"name":"Automatically select scope, validate and publish QA once","status":"completed","conclusion":"failure"},{"name":"Write public scheduled publication receipt","status":"completed","conclusion":"skipped"},{"name":"Archive public scheduled publication receipt","status":"completed","conclusion":"skipped"},{"name":"Clear persisted private checkout credentials","status":"completed","conclusion":"success"},{"name":"Post Run actions/setup-node@v4","status":"completed","conclusion":"skipped"},{"name":"Post Run actions/checkout@v4","status":"completed","conclusion":"success"},{"name":"Complete job","status":"completed","conclusion":"success"}]},{"id":162847933079,"name":"Owner approval ${{ needs.preflight.outputs.sha }}","status":"completed","conclusion":"skipped","steps":[]},{"id":162862686460,"name":"Full QA regression ${{ needs.preflight.outputs.sha }}","status":"completed","conclusion":"skipped","steps":[]}];
 const p=x=>({total_count:x.length,workflow_runs:x});
 const check=(r=run,j=jobs,proof=()=>true)=>clearHistory(p([]),p([r]),999,id=>({total_count:j.length,jobs:j}),proof);
 assert.equal(exactFailedRun(run,jobs),true);
 assert.equal(check(),true);
 assert.equal(check(run,jobs,()=>false),false);
 for(const patch of [{id:123},{run_attempt:2},{head_sha:'a'.repeat(40)},{status:'in_progress'},{event:'schedule'}])assert.equal(check({...run,...patch}),false);
 assert.equal(check(run,jobs.slice(1)),false);
 const withNewFailure={...run,id:123};
 assert.equal(clearHistory(p([]),p([withNewFailure,run]),999,()=>({total_count:jobs.length,jobs}),()=>true),false);
 const lines=['t Complete job name: QA request '+RECOVERY.candidate,'t EXPECTED_SHA: '+RECOVERY.candidate,'t SEALED_QA_STAGE:preflight','t SEALED_QA_STAGE:regression'];
 for(let i=1;i<=51;i++)lines.push('t SEALED_QA_GATE:'+i+'/51:start:0ms','t SEALED_QA_GATE:'+i+'/51:pass:100ms');
 lines.push('t SEALED_QA_STAGE:post-test-guard','t SEALED_QA_STAGE:upload','t Sanitized QA post-test safety category: other-guard','t Error: Candidate validation stopped at post-test-safety-gate; private logs were withheld');
 const log=lines.join('\n');assert.equal(exactFailedLog(log),true);
 for(const broken of [log.replace('25/51:pass','25/51:fail'),log.replace('51/51:start:0ms','50/51:start:0ms'),log.replace('other-guard','unknown'),log+'\nt SEALED_QA_STAGE:origin-check',log.replace('EXPECTED_SHA: '+RECOVERY.candidate,'EXPECTED_SHA: '+sha),log.replace('t SEALED_QA_GATE:51/51:pass:100ms\n','')])assert.equal(exactFailedLog(broken),false);
 // Exercise real redirect response handling without private access or live network.
 const fixture=async({status=302,location='https://logs.example.invalid/read',downloadStatus=200,content=log}={})=>{
   const called=[];
   const fetcher=async(url,opts)=>{
     called.push([url,opts]);
     if(called.length===1)return Response.json(run);
     if(called.length===2)return Response.json({total_count:jobs.length,jobs});
     if(called.length===3)return status===200?new Response(content):new Response(null,{status,headers:{location}});
     return new Response(content,{status:downloadStatus});
   };
   const promise=readExactHistory({repository:'owner/repository',token:'private-fixture',fetcher});
   return {called,promise};
 };
 const f=await fixture();await f.promise;
 assert.equal(f.called.length,4);
 assert.equal(f.called[2][1].headers.authorization,'Bearer private-fixture');
 assert.equal(f.called[2][1].redirect,'manual');
 assert.equal(f.called[3][1].headers,undefined);
 assert.equal(f.called[3][1].redirect,'error');
 const direct=await fixture({status:200});await direct.promise;assert.equal(direct.called.length,3);
 for(const [options,reason] of [[{status:403},'log-api'],[{location:'http://logs.example.invalid/read'},'log-redirect'],[{location:'https://user:password@logs.example.invalid/read'},'log-redirect'],[{downloadStatus:403},'log-download'],[{content:log.replace('25/51:pass','25/51:fail')},'log-gate-sequence'],[{content:'not an exact proof'},'log-candidate']]){
   const x=await fixture(options);await assert.rejects(x.promise,e=>e.reason===reason);
 }
 const proofRun={head_branch:'main',event:'push',path:'.github/workflows/qa-reconcile-696.yml',status:'completed',conclusion:'success',run_attempt:1,actor:{login:'owner'},triggering_actor:{login:'owner'},repository:{owner:{login:'owner'}},created_at:'2026-12-29T22:45:00Z'};
 const proofJobs=[{name:'Exact read-only recovery proof',status:'completed',conclusion:'success',steps:['Verify immutable prior failed release','Pin exact pretested source without deploy credentials','Verify exact live source and all read-only safety guards'].map(name=>({name,status:'completed',conclusion:'success'}))}];
 assert.equal(exactReconciliationRun(proofRun,proofJobs),true);
 for(const patch of [{head_branch:'feature'},{status:'in_progress'},{conclusion:'failure'},{run_attempt:2},{path:'other'},{event:'pull_request'}])assert.equal(exactReconciliationRun({...proofRun,...patch},proofJobs),false);
 assert.equal(exactReconciliationRun(proofRun,[{...proofJobs[0],steps:proofJobs[0].steps.slice(0,-1)}]),false);
 const workflow=readFileSync(new URL('../.github/workflows/qa-reconcile-696.yml',import.meta.url),'utf8');
 assert.ok(workflow.includes("github.ref == 'refs/heads/main'"));
 assert.match(workflow,/group: sealed-candidate/);
 assert.doesNotMatch(workflow,/run-candidate|wrangler|npm ci|npm run build|: write/);
});

 test('browser cache accepts only exact official package pins, never unknown version or registry',async()=>{
 const {approvedLock}=await import('../scripts/qa-browser-cache.mjs');
 const lock={packages:{'node_modules/playwright':{version:'1.64.1',integrity:'sha512-HCrVhHr5QQuwYoswEUGTb7gGp522yflbv/ST8nF4sFWGuLjQCt17Q/EubpGGSNKYn1tsTCPZxqHhHCfVURu7UA==',resolved:'https://registry.npmjs.org/playwright/-/playwright-1.64.1.tgz'},'node_modules/playwright-core':{version:'1.64.1',integrity:'sha512-BC4s8y6SEVA6Q1rSxZTto8hI1KUI3xXlHGZgvGqP4IqPdI/a6FX9H29IDNz7vKo9l21b6LfYosScPL6M3xxyDQ==',resolved:'https://registry.npmjs.org/playwright-core/-/playwright-core-1.64.1.tgz'}}};
 assert.ok(approvedLock(lock));for(const field of ['version','integrity','resolved']){const changed=structuredClone(lock);changed.packages['node_modules/playwright-core'][field]='unknown';assert.equal(approvedLock(changed),false);}assert.equal(approvedLock({}),false);
 });

 test('699 exact post-upload proof accepts all ordered gates only and rejects wrong failure category',async()=>{const {exactFailedLog}=await import('../scripts/qa-reconcile-699.mjs');const log="Complete job name: QA request 8ab66638f15cc3f57a1a80f8bc37b0f5b33c8f91\nEXPECTED_SHA: 8ab66638f15cc3f57a1a80f8bc37b0f5b33c8f91\n2026-12-30T01:14:00.8925784Z SEALED_QA_STAGE:preflight\n2026-12-30T01:14:04.9538664Z SEALED_QA_GATE:1/51:start:0ms\n2026-12-30T01:14:05.8984096Z SEALED_QA_STAGE:regression\n2026-12-30T01:14:07.6051801Z SEALED_QA_GATE:1/51:pass:2652ms\n2026-12-30T01:14:07.6052692Z SEALED_QA_GATE:2/51:start:0ms\n2026-12-30T01:14:07.9263354Z SEALED_QA_GATE:2/51:pass:321ms\n2026-12-30T01:14:07.9264778Z SEALED_QA_GATE:3/51:start:0ms\n2026-12-30T01:14:10.8804367Z SEALED_QA_GATE:3/51:pass:2954ms\n2026-12-30T01:14:10.8808114Z SEALED_QA_GATE:4/51:start:0ms\n2026-12-30T01:14:11.5951359Z SEALED_QA_GATE:4/51:pass:715ms\n2026-12-30T01:14:11.5951977Z SEALED_QA_GATE:5/51:start:0ms\n2026-12-30T01:14:12.9559105Z SEALED_QA_GATE:5/51:pass:1361ms\n2026-12-30T01:14:12.9559909Z SEALED_QA_GATE:6/51:start:0ms\n2026-12-30T01:14:13.2122837Z SEALED_QA_GATE:6/51:pass:256ms\n2026-12-30T01:14:13.2123254Z SEALED_QA_GATE:7/51:start:0ms\n2026-12-30T01:14:13.8877334Z SEALED_QA_GATE:7/51:pass:675ms\n2026-12-30T01:14:13.8877738Z SEALED_QA_GATE:8/51:start:0ms\n2026-12-30T01:14:14.0024013Z SEALED_QA_GATE:8/51:pass:115ms\n2026-12-30T01:14:14.0024622Z SEALED_QA_GATE:9/51:start:0ms\n2026-12-30T01:14:14.1042746Z SEALED_QA_GATE:9/51:pass:102ms\n2026-12-30T01:14:14.1043452Z SEALED_QA_GATE:10/51:start:0ms\n2026-12-30T01:14:14.2633837Z SEALED_QA_GATE:10/51:pass:159ms\n2026-12-30T01:14:14.2634566Z SEALED_QA_GATE:11/51:start:0ms\n2026-12-30T01:14:14.8078476Z SEALED_QA_GATE:11/51:pass:544ms\n2026-12-30T01:14:14.8079198Z SEALED_QA_GATE:12/51:start:0ms\n2026-12-30T01:14:14.9222542Z SEALED_QA_GATE:12/51:pass:114ms\n2026-12-30T01:14:14.9223064Z SEALED_QA_GATE:13/51:start:0ms\n2026-12-30T01:14:58.4903135Z SEALED_QA_GATE:13/51:pass:43568ms\n2026-12-30T01:14:58.4903711Z SEALED_QA_GATE:14/51:start:0ms\n2026-12-30T01:14:58.5925162Z SEALED_QA_GATE:14/51:pass:102ms\n2026-12-30T01:14:58.5925950Z SEALED_QA_GATE:15/51:start:0ms\n2026-12-30T01:14:58.6934537Z SEALED_QA_GATE:15/51:pass:101ms\n2026-12-30T01:14:58.6935218Z SEALED_QA_GATE:16/51:start:0ms\n2026-12-30T01:15:20.2097548Z SEALED_QA_GATE:16/51:pass:21516ms\n2026-12-30T01:15:20.2098684Z SEALED_QA_GATE:17/51:start:0ms\n2026-12-30T01:15:20.6535508Z SEALED_QA_GATE:17/51:pass:444ms\n2026-12-30T01:15:20.6536499Z SEALED_QA_GATE:18/51:start:0ms\n2026-12-30T01:15:21.0343521Z SEALED_QA_GATE:18/51:pass:381ms\n2026-12-30T01:15:21.0344176Z SEALED_QA_GATE:19/51:start:0ms\n2026-12-30T01:15:21.6016138Z SEALED_QA_GATE:19/51:pass:567ms\n2026-12-30T01:15:21.6017434Z SEALED_QA_GATE:20/51:start:0ms\n2026-12-30T01:16:00.0253883Z SEALED_QA_GATE:20/51:pass:38424ms\n2026-12-30T01:16:00.0254456Z SEALED_QA_GATE:21/51:start:0ms\n2026-12-30T01:16:03.7201645Z SEALED_QA_GATE:21/51:pass:3695ms\n2026-12-30T01:16:03.7202154Z SEALED_QA_GATE:22/51:start:0ms\n2026-12-30T01:16:07.1268760Z SEALED_QA_GATE:22/51:pass:3407ms\n2026-12-30T01:16:07.1269195Z SEALED_QA_GATE:23/51:start:0ms\n2026-12-30T01:16:09.5548753Z SEALED_QA_GATE:23/51:pass:2428ms\n2026-12-30T01:16:09.5549290Z SEALED_QA_GATE:24/51:start:0ms\n2026-12-30T01:16:09.6738463Z SEALED_QA_GATE:24/51:pass:119ms\n2026-12-30T01:16:09.6738998Z SEALED_QA_GATE:25/51:start:0ms\n2026-12-30T01:16:12.2974781Z SEALED_QA_GATE:25/51:pass:2624ms\n2026-12-30T01:16:12.2975917Z SEALED_QA_GATE:26/51:start:0ms\n2026-12-30T01:16:12.4397648Z SEALED_QA_GATE:26/51:pass:142ms\n2026-12-30T01:16:12.4398657Z SEALED_QA_GATE:27/51:start:0ms\n2026-12-30T01:16:14.7726198Z SEALED_QA_GATE:27/51:pass:2333ms\n2026-12-30T01:16:14.7727454Z SEALED_QA_GATE:28/51:start:0ms\n2026-12-30T01:16:14.9012317Z SEALED_QA_GATE:28/51:pass:129ms\n2026-12-30T01:16:14.9012787Z SEALED_QA_GATE:29/51:start:0ms\n2026-12-30T01:16:26.3680646Z SEALED_QA_GATE:29/51:pass:11467ms\n2026-12-30T01:16:26.3681194Z SEALED_QA_GATE:30/51:start:0ms\n2026-12-30T01:16:30.1301071Z SEALED_QA_GATE:30/51:pass:3762ms\n2026-12-30T01:16:30.1301639Z SEALED_QA_GATE:31/51:start:0ms\n2026-12-30T01:16:37.7280783Z SEALED_QA_GATE:31/51:pass:7598ms\n2026-12-30T01:16:37.7281337Z SEALED_QA_GATE:32/51:start:0ms\n2026-12-30T01:16:39.9618860Z SEALED_QA_GATE:32/51:pass:2232ms\n2026-12-30T01:16:39.9619827Z SEALED_QA_GATE:33/51:start:0ms\n2026-12-30T01:16:47.4598754Z SEALED_QA_GATE:33/51:pass:7499ms\n2026-12-30T01:16:47.4599755Z SEALED_QA_GATE:34/51:start:0ms\n2026-12-30T01:16:49.5168676Z SEALED_QA_GATE:34/51:pass:2057ms\n2026-12-30T01:16:49.5169103Z SEALED_QA_GATE:35/51:start:0ms\n2026-12-30T01:16:55.5571755Z SEALED_QA_GATE:35/51:pass:6040ms\n2026-12-30T01:16:55.5572461Z SEALED_QA_GATE:36/51:start:0ms\n2026-12-30T01:16:57.7644416Z SEALED_QA_GATE:36/51:pass:2207ms\n2026-12-30T01:16:57.7645082Z SEALED_QA_GATE:37/51:start:0ms\n2026-12-30T01:17:05.7002845Z SEALED_QA_GATE:37/51:pass:7936ms\n2026-12-30T01:17:05.7003273Z SEALED_QA_GATE:38/51:start:0ms\n2026-12-30T01:17:28.2711330Z SEALED_QA_GATE:38/51:pass:22571ms\n2026-12-30T01:17:28.2711956Z SEALED_QA_GATE:39/51:start:0ms\n2026-12-30T01:17:37.2314238Z SEALED_QA_GATE:39/51:pass:8960ms\n2026-12-30T01:17:37.2314994Z SEALED_QA_GATE:40/51:start:0ms\n2026-12-30T01:17:47.3977322Z SEALED_QA_GATE:40/51:pass:10166ms\n2026-12-30T01:17:47.3978309Z SEALED_QA_GATE:41/51:start:0ms\n2026-12-30T01:17:50.1263121Z SEALED_QA_GATE:41/51:pass:2729ms\n2026-12-30T01:17:50.1263829Z SEALED_QA_GATE:42/51:start:0ms\n2026-12-30T01:17:58.2583504Z SEALED_QA_GATE:42/51:pass:8132ms\n2026-12-30T01:17:58.2584074Z SEALED_QA_GATE:43/51:start:0ms\n2026-12-30T01:18:09.0293275Z SEALED_QA_GATE:43/51:pass:10771ms\n2026-12-30T01:18:09.0293764Z SEALED_QA_GATE:44/51:start:0ms\n2026-12-30T01:18:25.7509915Z SEALED_QA_GATE:44/51:pass:16722ms\n2026-12-30T01:18:25.7510389Z SEALED_QA_GATE:45/51:start:0ms\n2026-12-30T01:18:30.6223768Z SEALED_QA_GATE:45/51:pass:4871ms\n2026-12-30T01:18:30.6224597Z SEALED_QA_GATE:46/51:start:0ms\n2026-12-30T01:18:35.9264543Z SEALED_QA_GATE:46/51:pass:5304ms\n2026-12-30T01:18:35.9265050Z SEALED_QA_GATE:47/51:start:0ms\n2026-12-30T01:18:51.2910344Z SEALED_QA_GATE:47/51:pass:15365ms\n2026-12-30T01:18:51.2911024Z SEALED_QA_GATE:48/51:start:0ms\n2026-12-30T01:20:11.7760959Z SEALED_QA_GATE:48/51:pass:80485ms\n2026-12-30T01:20:11.7761643Z SEALED_QA_GATE:49/51:start:0ms\n2026-12-30T01:39:28.5801726Z SEALED_QA_GATE:49/51:pass:1156804ms\n2026-12-30T01:39:28.5802161Z SEALED_QA_GATE:50/51:start:0ms\n2026-12-30T01:39:28.7421972Z SEALED_QA_GATE:50/51:pass:162ms\n2026-12-30T01:39:28.7422701Z SEALED_QA_GATE:51/51:start:0ms\n2026-12-30T01:39:35.2888348Z SEALED_QA_GATE:51/51:pass:6547ms\n2026-12-30T01:39:35.8757655Z SEALED_QA_STAGE:post-test-guard\n2026-12-30T01:39:38.8794369Z SEALED_QA_STAGE:upload\n2026-12-30T01:40:05.8750521Z Sanitized QA post-test safety category: owner-origin-receipt\n2026-12-30T01:40:05.8765533Z Error: Candidate validation stopped at post-test-safety-gate; private logs were withheld";assert.ok(exactFailedLog(log));assert.equal(exactFailedLog(log.replace('owner-origin-receipt','other-guard')),false);assert.equal(exactFailedLog(log.replace('51/51:pass','51/51:fail')),false);assert.equal(exactFailedLog(log+'\nSEALED_QA_STAGE:origin-check'),false);});

 test('an exact daily deferral is neutral and still requires independent successful release history',async()=>{const {clearHistory}=await import('../scripts/qa-regression-history.mjs');const p=(...v)=>({total_count:v.length,workflow_runs:v});const daily={id:52650160043,head_branch:'main',event:'schedule',path:'.github/workflows/qa-live-regression.yml',status:'completed',conclusion:'success'};const release={id:1,head_branch:'main',event:'push',status:'completed',conclusion:'success'};const names=['Set up job','Run actions/checkout@v4','Run actions/setup-node@v4','Read canonical live source and avoid overlapping a release','Post Run actions/setup-node@v4','Post Run actions/checkout@v4','Complete job'];const j=[{name:'baseline',status:'completed',conclusion:'success',steps:names.map(name=>({name,status:'completed',conclusion:'success'}))},{name:'Full QA regression ${{ needs.baseline.outputs.sha }}',status:'completed',conclusion:'skipped',steps:[]}];const r=[{name:'QA request known',conclusion:'success',steps:[{name:'Automatically select scope, validate and publish QA once',conclusion:'success'}]},{name:'Full QA regression known',conclusion:'success'}];const check=(d=daily,jobs=j,requests=p(release),rel=r)=>clearHistory(p(d),requests,7,id=>{const x=id===daily.id?jobs:rel;return {total_count:x.length,jobs:x}});assert.equal(check(),true);assert.equal(check(daily,j,p()),false);assert.equal(check({...daily,conclusion:'failure'}),false);assert.equal(check(daily,j.slice(1)),false);assert.equal(check(daily,[{...j[0],steps:j[0].steps.slice(1)},j[1]]),false);assert.equal(check(daily,j,p(release),[r[0],{...r[1],conclusion:'failure'}]),false);});

 test('exact 700 failed-file resolution cannot accept later upload, missing failure, mixed candidate or failed retest',async()=>{
const {exactFailureLog700,exactRetestLog700}=await import('../scripts/qa-resolved-shard-700.mjs');const failed="Complete job name: QA request 66d3f23d3cda65289645a5422f7b593e503d73a3\nEXPECTED_SHA: 66d3f23d3cda65289645a5422f7b593e503d73a3\nQA_REQUIRE_FULL: 1\n2026-12-30T01:44:34.8522081Z SEALED_QA_STAGE:preflight\n2026-12-30T01:44:35.9015005Z SEALED_QA_GATE:1/51:start:0ms\n2026-12-30T01:44:36.8550263Z SEALED_QA_STAGE:regression\n2026-12-30T01:44:38.9667965Z SEALED_QA_GATE:1/51:pass:3066ms\n2026-12-30T01:44:38.9668512Z SEALED_QA_GATE:2/51:start:0ms\n2026-12-30T01:44:39.1803991Z SEALED_QA_GATE:2/51:pass:214ms\n2026-12-30T01:44:39.1804967Z SEALED_QA_GATE:3/51:start:0ms\n2026-12-30T01:44:41.2742765Z SEALED_QA_GATE:3/51:pass:2094ms\n2026-12-30T01:44:41.2743962Z SEALED_QA_GATE:4/51:start:0ms\n2026-12-30T01:44:41.7569221Z SEALED_QA_GATE:4/51:pass:482ms\n2026-12-30T01:44:41.7569809Z SEALED_QA_GATE:5/51:start:0ms\n2026-12-30T01:44:42.9203521Z SEALED_QA_GATE:5/51:pass:1164ms\n2026-12-30T01:44:42.9204032Z SEALED_QA_GATE:6/51:start:0ms\n2026-12-30T01:44:43.1034072Z SEALED_QA_GATE:6/51:pass:183ms\n2026-12-30T01:44:43.1034717Z SEALED_QA_GATE:7/51:start:0ms\n2026-12-30T01:44:43.5443356Z SEALED_QA_GATE:7/51:pass:441ms\n2026-12-30T01:44:43.5443917Z SEALED_QA_GATE:8/51:start:0ms\n2026-12-30T01:44:43.6232318Z SEALED_QA_GATE:8/51:pass:79ms\n2026-12-30T01:44:43.6232957Z SEALED_QA_GATE:9/51:start:0ms\n2026-12-30T01:44:43.6921994Z SEALED_QA_GATE:9/51:pass:69ms\n2026-12-30T01:44:43.6922731Z SEALED_QA_GATE:10/51:start:0ms\n2026-12-30T01:44:43.7967787Z SEALED_QA_GATE:10/51:pass:105ms\n2026-12-30T01:44:43.7968477Z SEALED_QA_GATE:11/51:start:0ms\n2026-12-30T01:44:44.1513008Z SEALED_QA_GATE:11/51:pass:355ms\n2026-12-30T01:44:44.1513499Z SEALED_QA_GATE:12/51:start:0ms\n2026-12-30T01:44:44.2283131Z SEALED_QA_GATE:12/51:pass:77ms\n2026-12-30T01:44:44.2283580Z SEALED_QA_GATE:13/51:start:0ms\n2026-12-30T01:45:20.9548213Z SEALED_QA_GATE:13/51:pass:36726ms\n2026-12-30T01:45:20.9548868Z SEALED_QA_GATE:14/51:start:0ms\n2026-12-30T01:45:21.0260384Z SEALED_QA_GATE:14/51:pass:71ms\n2026-12-30T01:45:21.0261007Z SEALED_QA_GATE:15/51:start:0ms\n2026-12-30T01:45:21.0929160Z SEALED_QA_GATE:15/51:pass:67ms\n2026-12-30T01:45:21.0929705Z SEALED_QA_GATE:16/51:start:0ms\n2026-12-30T01:45:35.1125307Z SEALED_QA_GATE:16/51:pass:14019ms\n2026-12-30T01:45:35.1126368Z SEALED_QA_GATE:17/51:start:0ms\n2026-12-30T01:45:35.3957753Z SEALED_QA_GATE:17/51:pass:283ms\n2026-12-30T01:45:35.3958163Z SEALED_QA_GATE:18/51:start:0ms\n2026-12-30T01:45:35.6454345Z SEALED_QA_GATE:18/51:pass:250ms\n2026-12-30T01:45:35.6455373Z SEALED_QA_GATE:19/51:start:0ms\n2026-12-30T01:45:36.1306398Z SEALED_QA_GATE:19/51:pass:485ms\n2026-12-30T01:45:36.1307089Z SEALED_QA_GATE:20/51:start:0ms\n2026-12-30T01:46:26.0565590Z SEALED_QA_GATE:20/51:pass:49926ms\n2026-12-30T01:46:26.0565995Z SEALED_QA_GATE:21/51:start:0ms\n2026-12-30T01:46:29.6954318Z SEALED_QA_GATE:21/51:pass:3639ms\n2026-12-30T01:46:29.6956149Z SEALED_QA_GATE:22/51:start:0ms\n2026-12-30T01:46:32.5053068Z SEALED_QA_GATE:22/51:pass:2810ms\n2026-12-30T01:46:32.5053642Z SEALED_QA_GATE:23/51:start:0ms\n2026-12-30T01:46:34.4719735Z SEALED_QA_GATE:23/51:pass:1967ms\n2026-12-30T01:46:34.4720125Z SEALED_QA_GATE:24/51:start:0ms\n2026-12-30T01:46:34.5500898Z SEALED_QA_GATE:24/51:pass:78ms\n2026-12-30T01:46:34.5501367Z SEALED_QA_GATE:25/51:start:0ms\n2026-12-30T01:46:36.5420521Z SEALED_QA_GATE:25/51:pass:1992ms\n2026-12-30T01:46:36.5420938Z SEALED_QA_GATE:26/51:start:0ms\n2026-12-30T01:46:36.6344021Z SEALED_QA_GATE:26/51:pass:92ms\n2026-12-30T01:46:36.6344508Z SEALED_QA_GATE:27/51:start:0ms\n2026-12-30T01:46:38.4833443Z SEALED_QA_GATE:27/51:pass:1849ms\n2026-12-30T01:46:38.4834224Z SEALED_QA_GATE:28/51:start:0ms\n2026-12-30T01:46:38.5789136Z SEALED_QA_GATE:28/51:pass:95ms\n2026-12-30T01:46:38.5789876Z SEALED_QA_GATE:29/51:start:0ms\n2026-12-30T01:46:49.1970324Z SEALED_QA_GATE:29/51:pass:10618ms\n2026-12-30T01:46:49.1970998Z SEALED_QA_GATE:30/51:start:0ms\n2026-12-30T01:46:52.0954505Z SEALED_QA_GATE:30/51:pass:2898ms\n2026-12-30T01:46:52.0955108Z SEALED_QA_GATE:31/51:start:0ms\n2026-12-30T01:46:59.4430042Z SEALED_QA_GATE:31/51:pass:7348ms\n2026-12-30T01:46:59.4430561Z SEALED_QA_GATE:32/51:start:0ms\n2026-12-30T01:47:00.9515362Z SEALED_QA_GATE:32/51:pass:1508ms\n2026-12-30T01:47:00.9515806Z SEALED_QA_GATE:33/51:start:0ms\n2026-12-30T01:47:05.7268994Z SEALED_QA_GATE:33/51:pass:4775ms\n2026-12-30T01:47:05.7269644Z SEALED_QA_GATE:34/51:start:0ms\n2026-12-30T01:47:07.1651635Z SEALED_QA_GATE:34/51:pass:1438ms\n2026-12-30T01:47:07.1652291Z SEALED_QA_GATE:35/51:start:0ms\n2026-12-30T01:47:11.8480975Z SEALED_QA_GATE:35/51:pass:4683ms\n2026-12-30T01:47:11.8481848Z SEALED_QA_GATE:36/51:start:0ms\n2026-12-30T01:47:13.7761990Z SEALED_QA_GATE:36/51:pass:1928ms\n2026-12-30T01:47:13.7762725Z SEALED_QA_GATE:37/51:start:0ms\n2026-12-30T01:47:18.8172308Z SEALED_QA_GATE:37/51:pass:5041ms\n2026-12-30T01:47:18.8172724Z SEALED_QA_GATE:38/51:start:0ms\n2026-12-30T01:47:33.6253322Z SEALED_QA_GATE:38/51:pass:14806ms\n2026-12-30T01:47:33.6254249Z SEALED_QA_GATE:39/51:start:0ms\n2026-12-30T01:47:43.9127082Z SEALED_QA_GATE:39/51:pass:10289ms\n2026-12-30T01:47:43.9128133Z SEALED_QA_GATE:40/51:start:0ms\n2026-12-30T01:47:51.4069453Z SEALED_QA_GATE:40/51:pass:7494ms\n2026-12-30T01:47:51.4070044Z SEALED_QA_GATE:41/51:start:0ms\n2026-12-30T01:47:53.5041973Z SEALED_QA_GATE:41/51:pass:2097ms\n2026-12-30T01:47:53.5042456Z SEALED_QA_GATE:42/51:start:0ms\n2026-12-30T01:48:01.0769169Z SEALED_QA_GATE:42/51:pass:7573ms\n2026-12-30T01:48:01.0769764Z SEALED_QA_GATE:43/51:start:0ms\n2026-12-30T01:48:10.8551075Z SEALED_QA_GATE:43/51:pass:9778ms\n2026-12-30T01:48:10.8551876Z SEALED_QA_GATE:44/51:start:0ms\n2026-12-30T01:48:24.7844391Z SEALED_QA_GATE:44/51:pass:13929ms\n2026-12-30T01:48:24.7845011Z SEALED_QA_GATE:45/51:start:0ms\n2026-12-30T01:48:28.9649182Z SEALED_QA_GATE:45/51:pass:4180ms\n2026-12-30T01:48:28.9649600Z SEALED_QA_GATE:46/51:start:0ms\n2026-12-30T01:48:33.5225787Z SEALED_QA_GATE:46/51:pass:4558ms\n2026-12-30T01:48:33.5226144Z SEALED_QA_GATE:47/51:start:0ms\n2026-12-30T01:48:48.1454732Z SEALED_QA_GATE:47/51:pass:14623ms\n2026-12-30T01:48:48.1455409Z SEALED_QA_GATE:48/51:start:0ms\n2026-12-30T01:49:57.0102630Z SEALED_QA_GATE:48/51:pass:68865ms\n2026-12-30T01:49:57.0103785Z SEALED_QA_GATE:49/51:start:0ms\n2026-12-30T02:04:13.2218532Z SEALED_QA_GATE:49/51:fail:856212ms\n2026-12-30T02:04:13.2683285Z   tests/workbench-complete-beauty.browser.test.mjs:8 [ERR_ASSERTION]\n2026-12-30T02:04:13.2684749Z Error: Candidate validation stopped at adaptive-tests; private logs were withheld",passed="66d3f23d3cda65289645a5422f7b593e503d73a3\n2026-12-30T02:08:35.7177994Z ok 1 - workbench integrated bubble-layers.browser.mjs chromium\n2026-12-30T02:08:35.7178669Z ok 2 - workbench integrated chat-interface-surface.browser.mjs chromium\n2026-12-30T02:08:35.7179206Z ok 3 - workbench integrated theme-package-interface.browser.mjs chromium\n2026-12-30T02:08:35.7179753Z ok 4 - workbench integrated bubble-layers.browser.mjs webkit\n2026-12-30T02:08:35.7180218Z ok 5 - workbench integrated chat-interface-surface.browser.mjs webkit\n2026-12-30T02:08:35.7180659Z ok 6 - workbench integrated theme-package-interface.browser.mjs webkit\n2026-12-30T02:08:35.7180981Z # tests 6\n2026-12-30T02:08:35.7181194Z # pass 6\n2026-12-30T02:08:35.7181371Z # fail 0\n2026-12-30T02:08:35.7181551Z # cancelled 0\n2026-12-30T02:08:35.7181732Z # skipped 0";assert.ok(exactFailureLog700(failed));assert.ok(exactRetestLog700(passed));assert.equal(exactFailureLog700(failed+'\nt SEALED_QA_STAGE:upload'),false);assert.equal(exactFailureLog700(failed.replace('workbench-complete-beauty','another-file')),false);assert.equal(exactFailureLog700(failed.replace('49/51:fail','49/51:pass')),false);assert.equal(exactRetestLog700(passed.replace('# fail 0','# fail 1')),false);assert.equal(exactRetestLog700(passed.replace('ok 6','not ok 6')),false);assert.equal(exactRetestLog700(passed.replace('66d3f23d3cda65289645a5422f7b593e503d73a3','wrong')),false);});
test('history guard defaults to the candidate checkout the existing workflow already provides',()=>{
  // The workflow clones the full candidate at ./candidate and validates its
  // HEAD before this guard runs from the controller root, so the script can
  // prove ancestry without any workflow change. Background single-slot
  // concurrency and regression browser-cache steps remain workflow-only and
  // are deliberately not asserted here until that change can land.
  const clone=yaml.indexOf('git clone --no-checkout');
  const guard=yaml.indexOf('node scripts/qa-regression-history.mjs');
  assert.ok(clone>=0&&guard>clone,clone+','+guard);
  const history=readFileSync(new URL('../scripts/qa-regression-history.mjs',import.meta.url),'utf8');
  assert.match(history,/process\.env\.QA_CANDIDATE_DIR\|\|'candidate'/);
  assert.match(history,/'merge-base','--is-ancestor'/);
  assert.match(history,/delete gitEnv\.GH_TOKEN/);
  assert.doesNotMatch(history,/QA_REQUIRE_FULL=0/);
});

test('one pending ancestor regression is transparent, never positive evidence',async()=>{
  const {clearHistory,MAX_PENDING_REGRESSION_AGE_MS}=await import('../scripts/qa-regression-history.mjs');
  assert.equal(MAX_PENDING_REGRESSION_AGE_MS,45*60*1000);
  const CAND='c'.repeat(40),PEND='b'.repeat(40),OLD='d'.repeat(40),GONE='e'.repeat(40);
  const NOW=Date.parse('2026-12-30T05:00:00Z');
  const page=(...workflow_runs)=>({total_count:workflow_runs.length,workflow_runs});
  const graph=(candidate,regression,over={})=>[
    {name:'preflight',status:'completed',conclusion:'success',steps:[]},
    {name:'request-contract',status:'completed',conclusion:'skipped',steps:[]},
    {name:'Owner approval ${{ needs.preflight.outputs.sha }}',status:'completed',conclusion:'skipped',steps:[]},
    {name:'QA request '+candidate,status:'completed',conclusion:'success',steps:[
      {name:'Automatically select scope, validate and publish QA once',status:'completed',conclusion:'success'}]},
    {name:'Full QA regression '+candidate,...regression}].map(j=>({...j,...(over[j.name]||{})}));
  const run=(id,over={})=>({id,head_branch:'main',event:'push',run_attempt:1,
    path:'.github/workflows/reusable-qa-request.yml',status:'completed',conclusion:'success',
    created_at:new Date(NOW-10*60*1000).toISOString(),...over});
  const pending=run(2,{status:'in_progress',conclusion:null});
  const success=run(1,{created_at:new Date(NOW-60*60*1000).toISOString()});
  const jobs={
    2:graph(PEND,{status:'in_progress',conclusion:null,steps:[{name:'Run full regression outside deployment lock',status:'in_progress',conclusion:null}]}),
    1:graph(OLD,{status:'completed',conclusion:'success',steps:[]}),
  };
  const pairs=new Set([PEND+'>'+CAND,GONE+'>'+PEND,GONE+'>'+CAND]);
  const options={candidateSha:CAND,nowMs:NOW,isAncestor:(a,d)=>pairs.has(a+'>'+d)};
  const check=(runs,map=jobs,opts=options,daily=page())=>clearHistory(daily,page(...runs),99,
    id=>({total_count:map[id].length,jobs:map[id]}),()=>false,()=>false,opts);
  assert.equal(check([pending,success]),true);
  assert.equal(check([pending]),false); // pending alone proves nothing
  assert.equal(check([pending,run(1,{conclusion:'failure'})]),false);
  assert.equal(check([pending,run(3,{status:'queued',conclusion:null}),success],
    {...jobs,3:jobs[2]}),false); // two pending regressions pile up
  assert.equal(check([pending,success],jobs,{...options,isAncestor:()=>false}),false);
  assert.equal(check([pending,success],jobs,{...options,isAncestor:()=>{throw Error('git')}}),false);
  assert.equal(check([{...pending,created_at:new Date(NOW-MAX_PENDING_REGRESSION_AGE_MS-1).toISOString()},success]),false);
  assert.equal(check([{...pending,created_at:new Date(NOW+1).toISOString()},success]),false);
  assert.equal(check([pending,success],jobs,null),false); // no ancestor proof configured
  assert.equal(check([pending,success],jobs,{...options,candidateSha:PEND}),false); // proper ancestor only
  for(const over of [{run_attempt:2},{path:'other.yml'}])
    assert.equal(check([{...pending,...over},success]),false,JSON.stringify(over));
  const broken=[
    graph(PEND,{status:'in_progress',conclusion:null,steps:[]},
      {['QA request '+PEND]:{steps:[{name:'Automatically select scope, validate and publish QA once',status:'completed',conclusion:'failure'}]}}),
    graph(PEND,{status:'completed',conclusion:'success',steps:[]}),
    [...jobs[2],{name:'extra',status:'completed',conclusion:'success',steps:[]}],
    graph(PEND,{status:'in_progress',conclusion:null,steps:[]},{preflight:{conclusion:'failure'}}),
  ];
  for(const map of broken)assert.equal(check([pending,success],{...jobs,2:map}),false);
  // A pending regression step that already concluded red is a known
  // failure, never transparent, even while the job is still in progress.
  for(const conclusion of ['failure','cancelled','timed_out','neutral','action_required'])
    assert.equal(check([pending,success],{...jobs,2:graph(PEND,{status:'in_progress',conclusion:null,
      steps:[{name:'x',status:'completed',conclusion}]})}),false,conclusion);
  for(const step of [{name:'x',status:'completed',conclusion:null},
      {name:'x',status:'in_progress',conclusion:'failure'},null])
    assert.equal(check([pending,success],{...jobs,2:graph(PEND,{status:'in_progress',conclusion:null,
      steps:[step]})}),false,JSON.stringify(step));
  // Completed green steps plus one genuinely running step stay transparent.
  assert.equal(check([pending,success],{...jobs,2:graph(PEND,{status:'in_progress',conclusion:null,
    steps:[{name:'a',status:'completed',conclusion:'success'},
      {name:'b',status:'completed',conclusion:'skipped'},
      {name:'c',status:'queued',conclusion:null}]})}),true);
  const dailyFailed=page(run(8,{event:'schedule',conclusion:'failure',
    path:'.github/workflows/qa-live-regression.yml'}));
  assert.equal(check([pending,success],jobs,options,dailyFailed),false);
  // A pending regression replaced by the single slot: transparent only when
  // it never started and the newer pending descendant covers it.
  const cancelled=run(4,{conclusion:'cancelled',
    created_at:new Date(NOW-20*60*1000).toISOString()});
  const goneJobs=graph(GONE,{status:'completed',conclusion:'cancelled',steps:[]});
  assert.equal(check([pending,cancelled,success],{...jobs,4:goneJobs}),true);
  assert.equal(check([cancelled,success],{...jobs,4:goneJobs}),false);
  assert.equal(check([pending,cancelled,success],{...jobs,4:graph(GONE,
    {status:'completed',conclusion:'cancelled',steps:[{name:'x',status:'completed',conclusion:'cancelled'}]})}),false);
  assert.equal(check([pending,cancelled,success],{...jobs,4:goneJobs},
    {...options,isAncestor:(a,d)=>a===PEND&&d===CAND}),false);
  assert.equal(check([pending,run(4,{conclusion:'failure'}),success],{...jobs,4:goneJobs}),false);
  // At most one superseded cancelled regression is transparent; a second
  // qualifying one still forces full checks.
  const GONE2='f'.repeat(40);
  const gone2Jobs=graph(GONE2,{status:'completed',conclusion:'cancelled',steps:[]});
  const cancelled2=run(5,{conclusion:'cancelled',
    created_at:new Date(NOW-30*60*1000).toISOString()});
  assert.equal(check([pending,cancelled,cancelled2,success],
    {...jobs,4:goneJobs,5:gone2Jobs},
    {...options,isAncestor:(a,d)=>pairs.has(a+'>'+d)||
      (a===GONE2&&(d===PEND||d===CAND))}),false);
  // Age and order: the superseded run must be strictly older than the
  // pending run covering it and inside the same 45-minute window.
  for(const created of [NOW-10*60*1000,NOW-5*60*1000,NOW+1,
      NOW-MAX_PENDING_REGRESSION_AGE_MS-1])
    assert.equal(check([pending,
      {...cancelled,created_at:new Date(created).toISOString()},success],
      {...jobs,4:goneJobs}),false,new Date(created).toISOString());
  assert.equal(check([pending,{...cancelled,
    created_at:new Date(NOW-MAX_PENDING_REGRESSION_AGE_MS).toISOString()},success],
    {...jobs,4:goneJobs}),true); // exactly at the freshness bound
  assert.equal(check([cancelled,pending,success],{...jobs,4:goneJobs}),false);
});
