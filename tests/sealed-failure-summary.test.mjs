import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSealedFailure, summarizeSealedNodeFailures, summarizeSealedBrowserFailure, createSealedGateProgress, formatSealedFailureAnnotation } from '../scripts/sealed-failure-summary.mjs';
import { spawn } from 'node:child_process';

const source = `const TESTS = [
  ['npm', ['ci', '--no-audit']],
  ['npm', ['run', 'test:unit']],
  ['npm', ['run', 'build']],
  ['node', ['--test']],
  ['npx', ['playwright', 'install', 'chromium']]
];`;

test('only a generic numeric gate and category are returned', () => {
  assert.equal(summarizeSealedFailure(source,
    'private content 123\nQA release stopped: npm run test:unit failed (exit 1): hidden'),
    'gate-2-of-5-tests');
  assert.equal(summarizeSealedFailure(source,
    'QA release stopped: npm ci --no-audit failed (exit 1): hidden'),
    'gate-1-of-5-dependencies');
  assert.equal(summarizeSealedFailure(source,
    'QA release stopped: npm run build failed (exit 1): hidden'),
    'gate-3-of-5-build');
  assert.equal(summarizeSealedFailure(source,
    'QA release stopped: npx playwright install chromium failed (exit 1): hidden'),
    'gate-5-of-5-browser');
});

test('preflight failures are distinguished without exposing private error details', () => {
  const privateMessage = 'private-stuff::path::credential';
  const result = summarizeSealedFailure(source, 'QA release stopped: ' + privateMessage);
  assert.equal(result, 'initial-safety-gate');
  assert.doesNotMatch(result, /private-stuff|credential/);
  assert.equal(summarizeSealedFailure(source,
    'Node, Vite and Chromium tests passed.\nQA release stopped: unexpected'),
    'post-test-safety-gate');
});

test('timeouts and unknown errors never reveal log lines', () => {
  assert.equal(summarizeSealedFailure(source, 'secret', { timedOut: true }), 'process-timeout');
  assert.equal(summarizeSealedFailure(source, 'hidden sensitive data'), 'unclassified-private-failure');
});


test('sanitized failing test locations omit test names, data and absolute paths', () => {
  const secret = 'PRIVATE-VALUE-DO-NOT-PRINT';
  const log = [
    'TAP version 13',
    '# Subtest: ' + secret,
    'not ok 12 - ' + secret,
    '  ---',
    "  location: '/home/runner/work/project/tests/chat-error.test.mjs:42:1'",
    "  code: 'ERR_ASSERTION'",
    '  error: ' + secret,
    '  stack: |-',
    '    TestContext.<anonymous> (file:///home/runner/work/project/tests/chat-error.test.mjs:49:12)',
    '  ...',
    'not ok 13 - second failure',
    '  ---',
    "  location: '/home/runner/work/project/tests/forum-data.test.mjs:10:1'",
    "  code: 'ERR_TEST_FAILURE'",
    '  ...'
  ].join('\n');
  const found = summarizeSealedNodeFailures(log, ['chat-error.test.mjs', 'forum-data.test.mjs']);
  assert.deepEqual(found, [
    { file: 'chat-error.test.mjs', line: 49, code: 'ERR_ASSERTION' },
    { file: 'forum-data.test.mjs', line: 10, code: 'ERR_TEST_FAILURE' }
  ]);
  assert.doesNotMatch(JSON.stringify(found), /PRIVATE-VALUE|home\/runner|Subtest/);
});

test('untrusted test output cannot inject paths, credentials or error details', () => {
  const log = [
    'TAP version 13',
    'not ok 1 - fabricated title',
    '  ---',
    "  location: '/tmp/tests/unapproved.test.mjs:2:1'",
    "  code: 'ERR_ASSERTION'",
    '  ...',
    'not ok 2 - allowed title',
    '  ---',
    "  location: '/tmp/tests/allowed.test.mjs:12:1'",
    "  code: 'ERR_NOT_A_SAFE_VALUE'",
    '  ...'
  ].join('\n');
  assert.deepEqual(summarizeSealedNodeFailures(log, ['allowed.test.mjs']), [
    { file: 'allowed.test.mjs', line: 12, code: 'TEST_FAILURE' }
  ]);
  assert.deepEqual(summarizeSealedNodeFailures(log, []), []);
});


test('verify-only diagnostic reports multiple required gate failures without exposing raw logs', () => {
  const log = [
    'TAP version 13',
    'not ok 1 - private test title',
    '  ---',
    "  location: '/private/tests/first-failure.test.mjs:12:1'",
    "  code: 'ERR_ASSERTION'",
    '  ...',
    'QA release stopped at intermediate test gate (private)',
    'TAP version 13',
    'not ok 2 - second private name',
    '  ---',
    "  location: '/private/tests/second-failure.test.mjs:34:1'",
    "  code: 'ERR_TEST_FAILURE'",
    '  ...',
    'QA_DIAGNOSTIC_FAILED_GATES:6,8,18'
  ].join('\n');
  assert.equal(summarizeSealedFailure(source, log), 'multiple-required-test-gates');
  const found = summarizeSealedNodeFailures(log, ['first-failure.test.mjs','second-failure.test.mjs']);
  assert.deepEqual(found, [
    { file: 'first-failure.test.mjs', line: 12, code: 'ERR_ASSERTION' },
    { file: 'second-failure.test.mjs', line: 34, code: 'ERR_TEST_FAILURE' }
  ]);
  assert.doesNotMatch(JSON.stringify(found), /private test title|second private name|private\//);
});


test('adaptive gates are classified without printing commands or paths', () => {
  const prefix = 'QA_TEST_PLAN:presentation\n';
  const cases = [
    ['node tests/new-layout.browser.mjs','adaptive-browser-test'],
    ['node tests/new-layout-browser.mjs','adaptive-browser-test'],
    ['node tests/new-policy.test.mjs','adaptive-tests'],
    ['node --test tests/new-policy.test.mjs','adaptive-tests'],
    ['npm run test:new-module','adaptive-tests'],
    ['npx playwright install --with-deps chromium','adaptive-browser-install'],
    ['npm run build -- --mode qa','adaptive-build'],
    ['npm ci --no-audit --no-fund','adaptive-dependencies']
  ];
  for (const [cmd, expected] of cases) {
    const actual = summarizeSealedFailure(source, prefix + 'QA release stopped: ' + cmd + ' failed (exit 1): private-content');
    assert.equal(actual, expected);
    assert.doesNotMatch(actual,/new-layout|new-policy|private-content|chromium/);
  }
});
test('unknown regression failure stays distinct from initial safety failure', () => {
  assert.equal(summarizeSealedFailure(source, 'QA_TEST_PLAN:standard\nQA release stopped: private failure'), 'regression-unclassified');
  assert.equal(summarizeSealedFailure(source, 'QA release stopped: private failure'), 'initial-safety-gate');
  assert.equal(summarizeSealedFailure(source, 'QA_TEST_PLAN:standard\nNode, Vite and Chromium tests passed.\nQA release stopped: private failure'), 'post-test-safety-gate');
  assert.equal(summarizeSealedFailure(source, 'QA_TEST_PLAN:standard\nQA release stopped: npm run test:unit failed (exit 1)'), 'gate-2-of-5-tests');
});


test('browser diagnostic emits only fixed categories and approved numeric phases', () => {
  assert.deepEqual(summarizeSealedBrowserFailure('hidden value\nSEALED_BROWSER_FAILURE:378:timeout\nsecret path'), {phase:378,code:'timeout'});
  assert.deepEqual(summarizeSealedBrowserFailure('SEALED_BROWSER_FAILURE:1:browser-environment'), {phase:1,code:'browser-environment'});
  assert.equal(summarizeSealedBrowserFailure('SEALED_BROWSER_FAILURE:999:assertion'), null);
  assert.equal(summarizeSealedBrowserFailure('SEALED_BROWSER_FAILURE:375:private-value'), null);
  assert.equal(summarizeSealedBrowserFailure('SEALED_BROWSER_FAILURE:375:timeout extra-private-data'), null);
});


test('verify-only diagnostics recognize every one of the 51 required gate numbers', () => {
  const all = Array.from({length:51}, (_, i) => i + 1).join(',');
  assert.equal(all.length, 143);
  assert.equal(summarizeSealedFailure(source, 'QA_DIAGNOSTIC_FAILED_GATES:' + all), 'multiple-required-test-gates');
  assert.equal(summarizeSealedFailure(source, 'QA_DIAGNOSTIC_FAILED_GATES:' + all + ' private value'), 'unclassified-private-failure');
});


test('numeric progress is split-safe, rejects malformed or injected lines and stops after a failing release gate',()=>{
 const parse=createSealedGateProgress();
 assert.deepEqual(parse('QA_GATE_PROG'),[]);
 assert.deepEqual(parse('RESS:1:51:start:0\n'),[{number:1,total:51,status:'start',elapsedMs:0}]);
 assert.deepEqual(parse('QA_GATE_PROGRESS:2:51:start:0\nQA_GATE_PROGRESS:1:50:pass:2\nQA_GATE_PROGRESS:1:51:pass:5500000\nhttps://private.invalid/QA_GATE_PROGRESS:1:51:pass:2\n'),[]);
 assert.deepEqual(parse('X'.repeat(98)),[]);assert.deepEqual(parse('QA_GATE_PROGRESS:1:51:pass:1\n'),[]);
 assert.deepEqual(parse('QA_GATE_PROGRESS:1:51:pa'),[]);
 assert.deepEqual(parse('ss:123\r\nQA_GATE_PROGRESS:2:51:start:0\nQA_GATE_PROGRESS:2:51:fail:31\nQA_GATE_PROGRESS:3:51:start:0\n'),[{number:1,total:51,status:'pass',elapsedMs:123},{number:2,total:51,status:'start',elapsedMs:0},{number:2,total:51,status:'fail',elapsedMs:31}]);
 assert.deepEqual(parse('QA_GATE_PROGRESS:3:51:start:0\n'),[]);
});
test('all 51 gates yield 102 fixed-field events; old candidate and verify mode are compatible',()=>{
 const parse=createSealedGateProgress(), lines=Array.from({length:51},(_,i)=>`QA_GATE_PROGRESS:${i+1}:51:start:0\nQA_GATE_PROGRESS:${i+1}:51:pass:${i+4}\n`).join('');
 const got=parse(lines);assert.equal(got.length,102);assert.deepEqual(got.at(-1),{number:51,total:51,status:'pass',elapsedMs:54});
 assert.deepEqual(createSealedGateProgress()('legacy candidate has no telemetry\n'),[]);
 const verify=createSealedGateProgress({stopOnFail:false});assert.equal(verify('QA_GATE_PROGRESS:1:2:start:0\nQA_GATE_PROGRESS:1:2:fail:1\nQA_GATE_PROGRESS:2:2:start:0\nQA_GATE_PROGRESS:2:2:pass:2\n').length,4);
});
test('dedicated progress pipe ignores actual stdout/stderr forgeries, child subprocess gets neither FD nor flag',async()=>{
 const childCode=`const {writeSync}=require('node:fs');const {spawnSync}=require('node:child_process');
 writeSync(3,'QA_GATE_PROGRESS:1:2:start:0\\n');
 const env={...process.env};delete env.SEALED_QA_GATE_FD;
 const code="console.log('QA_GATE_PROGRESS:1:2:fail:5');console.error('QA_GATE_PROGRESS:1:2:fail:9');if(process.env.SEALED_QA_GATE_FD)process.exit(4);try{require('node:fs').writeSync(3,'QA_GATE_PROGRESS:1:2:fail:7\\\\n');process.exit(5)}catch{}";
 const r=spawnSync(process.execPath,['-e',code],{env,stdio:['ignore','inherit','inherit','ignore']});if(r.status!==0)process.exit(r.status||6);
 writeSync(3,'QA_GATE_PROGRESS:1:2:pass:10\\nQA_GATE_PROGRESS:2:2:start:0\\nQA_GATE_PROGRESS:2:2:pass:11\\n');`;
 const child=spawn(process.execPath,['-e',childCode],{env:{...process.env,SEALED_QA_GATE_FD:'3'},stdio:['ignore','pipe','pipe','pipe']});
 const chunks=[], stdout=[];child.stdio[3].on('data',c=>chunks.push(c));child.stdout.on('data',c=>stdout.push(c));child.stderr.on('data',c=>stdout.push(c));
 const status=await new Promise((resolve,reject)=>{child.once('close',resolve);child.once('error',reject)});assert.equal(status,0);assert.match(Buffer.concat(stdout).toString(),/fail:5/);
 const records=createSealedGateProgress()(Buffer.concat(chunks).toString());assert.deepEqual(records.map(x=>x.status),['start','pass','start','pass']);
});

test('isolated verify runner relays only dedicated numeric progress, honors result and removes private log',async()=>{
 const {mkdtempSync,writeFileSync,mkdirSync,readdirSync,rmSync}=await import('node:fs');
 const {join}=await import('node:path'); const {tmpdir}=await import('node:os');
 const root=mkdtempSync(join(tmpdir(),'sealed-progress-verify-'));
 try{
  mkdirSync(join(root,'candidate','scripts'),{recursive:true});
  const candidate=join(root,'candidate','scripts','qa-direct-release.mjs');
  writeFileSync(candidate,`// preflightCheckout(); await cloudflarePreflight(); assertReadyForUpload({ allowPinned: qaOnly })\n// SEALED_QA_GATE_FD\nimport {writeSync} from 'node:fs';\nconsole.log('SECRET_SYNTHETIC_STDOUT QA_GATE_PROGRESS:1:1:fail:1');\nconsole.error('SECRET_SYNTHETIC_STDERR');\nwriteSync(3,'QA_GATE_PROGRESS:1:1:start:0\\nQA_GATE_PROGRESS:1:1:pass:4\\n');\n`);
  const path=new URL('../scripts/run-candidate.mjs',import.meta.url);
  const child=spawn(process.execPath,[path.pathname,'verify'],{env:{...process.env,GITHUB_ACTIONS:'true',GITHUB_WORKSPACE:root,RUNNER_TEMP:root,CLOUDFLARE_API_TOKEN:'',CLOUDFLARE_ACCOUNT_ID:''},stdio:['ignore','pipe','pipe']});
  const out=[];child.stdout.on('data',c=>out.push(c));child.stderr.on('data',c=>out.push(c));
  const status=await new Promise((resolve,reject)=>{child.once('close',resolve);child.once('error',reject)});
  const rendered=Buffer.concat(out).toString();assert.equal(status,0,rendered);assert.match(rendered,/SEALED_QA_GATE:1\/1:start:0ms/);assert.match(rendered,/SEALED_QA_GATE:1\/1:pass:4ms/);assert.doesNotMatch(rendered,/SECRET_SYNTHETIC|fail:1/);assert.equal(readdirSync(root).filter(n=>n.startsWith('sealed-')).length,0);
 }finally{rmSync(root,{recursive:true,force:true});}
});



test('gate 49 wrapper command maps to gate-49 instead of unclassified', () => {
  const gates = Array.from({ length: 51 }, (_, i) =>
    i === 48 ? "  ['node', ['--test', '--test-concurrency=3']],"
             : "  ['node', ['tests/gate-" + i + ".test.mjs']],").join('\n');
  const release = 'const TESTS = [\n' + gates + '\n];';
  const log = 'QA_TEST_PLAN:standard\n' +
    'QA release stopped: node scripts/qa-full-regression.mjs failed (exit 1): private detail';
  assert.equal(summarizeSealedFailure(release, log), 'gate-49-of-51-tests');
});

test('sealed failure annotation carries only stage and allowlisted locations', () => {
  const line = formatSealedFailureAnnotation('gate-49-of-51-tests', [
    { file: 'footprint-persona-mobile.browser.test.mjs', line: 91, code: 'ERR_ASSERTION' },
    { file: 'evil.test.mjs\n::error::injected', line: 1, code: 'ERR_ASSERTION' },
    { file: 'ok.test.mjs', line: 2, code: 'SECRET_CODE' },
    { file: '../secret.test.mjs', line: 3, code: 'TEST_FAILURE' }
  ]);
  assert.equal(line, '::error title=QA sealed failure::stage=gate-49-of-51-tests; ' +
    'locations=tests/footprint-persona-mobile.browser.test.mjs:91[ERR_ASSERTION]');
  assert.doesNotMatch(line, /injected|SECRET/);
  assert.equal(formatSealedFailureAnnotation('bad stage::x', []),
    '::error title=QA sealed failure::stage=unclassified-private-failure; locations=none-extractable');
});

import { receiptStage, createSealedGateProgress as progressParser } from '../scripts/sealed-failure-summary.mjs';
test('all 51 positions survive rewritten commands and private output truncation', () => {
  const parse = progressParser({stopOnFail:false});
  for(let i=1;i<=51;i++){
    const rows=parse('QA_GATE_PROGRESS:'+i+':51:start:0\nQA_GATE_PROGRESS:'+i+':51:fail:1234\n');
    assert.equal(rows[1].elapsedMs,1234);
    assert.equal(receiptStage(rows,'regression-unclassified'),'gate-'+i+'-of-51-tests');
  }
});
