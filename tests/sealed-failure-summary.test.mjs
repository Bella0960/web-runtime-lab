import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSealedFailure, summarizeSealedNodeFailures, summarizeSealedBrowserFailure } from '../scripts/sealed-failure-summary.mjs';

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

test('sealed numeric timing survives chunk boundaries and never returns arbitrary text', async () => {
  const { createSealedQaTiming } = await import('../scripts/sealed-qa-timing.mjs');
  const metrics = createSealedQaTiming();
  metrics.stage('preflight', 120);
  metrics.stage('regression', 620);
  metrics.push('QA_GATE_TIM');
  metrics.push('ING:17:1500\nQA_GATE_TIMING:17:8\n');
  metrics.push('irrelevant confidential line '.repeat(8));
  metrics.push('QA_GATE_TIMING:42:555\nQA_GATE_TIMING:129:8\n');
  metrics.push('QA_GATE_TIMING:3:9\nQA_GATE_TIMING:5:900');
  metrics.stage('untrusted stage text', 930);
  metrics.stage('readback', 1820);
  assert.deepEqual(metrics.finish(2120), [
    'SEALED_QA_PHASE_MS:preflight:500', 'SEALED_QA_PHASE_MS:regression:1200',
    'SEALED_QA_PHASE_MS:readback:300',
    'SEALED_QA_SLOW_GATE_MS:17:1500', 'SEALED_QA_SLOW_GATE_MS:5:900',
    'SEALED_QA_SLOW_GATE_MS:3:9'
  ]);
});

test('adding timing does not alter the sealed CI boundary or change release exit handling', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../scripts/run-candidate.mjs', import.meta.url), 'utf8');
  assert.match(source, /const timing = createSealedQaTiming\(\)/);
  assert.match(source, /timing\.push\(data\.subarray\(0, count\)\.toString\('utf8'\)\)/);
  assert.match(source, /if \(result\.error \|\| result\.status !== 0\)/);
  assert.doesNotMatch(source, /console\.log\((?:input|sealedLog|bytes)\)/);
});

test('sealed delivery reporting distinguishes upload from verified release', async () => {
  const { createSealedQaTiming } = await import('../scripts/sealed-qa-timing.mjs');
  const partial = createSealedQaTiming();
  partial.push('QA_POSTUPLOAD_STATE:verified\n');
  partial.push('QA_POSTUPLOAD_STATE:upload-started\nQA_POSTUPLOAD_STATE:upload-command-returned\n');
  partial.push('QA_POSTUPLOAD_READBACK:bad private URL here\nQA_POSTUPLOAD_READBACK:stale-prior-source\n');
  assert.deepEqual(partial.finish(500), [
    'SEALED_QA_DELIVERY_STATE:upload-command-returned',
    'SEALED_QA_READBACK_REASON:stale-prior-source'
  ]);
  const ready = createSealedQaTiming();
  ready.push('QA_POSTUPLOAD_STATE:upload-started\nQA_POSTUPLOAD_STATE:upload-command-returned\n');
  ready.push('QA_POSTUPLOAD_STATE:readback-started\nQA_POSTUPLOAD_READBACK:temporarily-unavailable\n');
  ready.push('QA_POSTUPLOAD_STATE:verified\nQA_POSTUPLOAD_STATE:readback-started\n');
  assert.deepEqual(ready.finish(500), ['SEALED_QA_DELIVERY_STATE:verified']);
});
