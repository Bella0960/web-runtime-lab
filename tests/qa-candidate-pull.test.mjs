import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkEnvironment, createApiClient, priorReleaseState, requestLiveReceipt, runCandidatePull, selectSourceRun } from '../scripts/qa-candidate-pull.mjs';

const owner = 'repository-owner';
const namespace = 'source-project';
const candidate = 'a'.repeat(40);

const receiptUrl = 'https://preview.example.test/qa-build-receipt.json';

test('live receipt uses native HTTPS when Node fetch rejects the public endpoint', async () => {
  let fallbackCalls = 0;
  const response = await requestLiveReceipt(receiptUrl, async () => {
    throw Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('private resolver detail'), { code: 'EAI_AGAIN', syscall: 'getaddrinfo' })
    });
  }, async (url, options) => {
    fallbackCalls++;
    assert.equal(url, receiptUrl);
    assert.equal(options.timeoutMs, 15000);
    assert.equal(options.headers['cache-control'], 'no-cache');
    return { ok: true, status: 200, json: async () => ({ sourceCommit: candidate }) };
  });
  assert.equal(fallbackCalls, 1);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).sourceCommit, candidate);
});

test('dual receipt transport failure exposes safe network codes, not raw error details', async () => {
  const fetchError = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('private resolver detail'), { code: 'EAI_AGAIN', syscall: 'getaddrinfo' })
  });
  const httpsError = Object.assign(new Error('private socket detail'), { code: 'ETIMEDOUT', syscall: 'connect' });
  await assert.rejects(
    requestLiveReceipt(receiptUrl, async () => { throw fetchError; }, async () => { throw httpsError; }),
    error => {
      assert.match(error.message, /EAI_AGAIN/);
      assert.match(error.message, /ETIMEDOUT/);
      assert.doesNotMatch(error.message, /private resolver detail|private socket detail/);
      return true;
    }
  );
});

test('an HTTP error response does not trigger a transport fallback', async () => {
  let fallbackCalls = 0;
  const response = await requestLiveReceipt(receiptUrl, async () => ({ ok: false, status: 503 }), async () => {
    fallbackCalls++;
    throw new Error('must not be called');
  });
  assert.equal(response.status, 503);
  assert.equal(fallbackCalls, 0);
});

test('GitHub API uses native HTTPS when Node fetch rejects the request', async () => {
  let fallbackCalls = 0;
  const api = createApiClient('source-token', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/repository-owner/source/actions/runs');
    assert.equal(options.headers.accept, 'application/vnd.github+json');
    assert.equal(options.headers.authorization, 'Bearer source-token');
    assert.equal(options.redirect, 'error');
    throw Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('private resolver detail'), { code: 'EAI_AGAIN', syscall: 'getaddrinfo' })
    });
  }, async (url, options) => {
    fallbackCalls++;
    assert.equal(url, 'https://api.github.com/repos/repository-owner/source/actions/runs');
    assert.equal(options.timeoutMs, 15000);
    assert.equal(options.maxBytes, 2 * 1024 * 1024);
    assert.equal(options.headers.authorization, 'Bearer source-token');
    return { ok: true, status: 200, json: async () => ({ total_count: 0, workflow_runs: [] }) };
  });
  const result = await api('/repos/repository-owner/source/actions/runs');
  assert.equal(fallbackCalls, 1);
  assert.deepEqual(result, { total_count: 0, workflow_runs: [] });
});

test('GitHub API dual transport failure exposes safe network codes', async () => {
  const api = createApiClient('source-token', async () => {
    throw Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('private resolver detail'), { code: 'EAI_AGAIN', syscall: 'getaddrinfo' })
    });
  }, async () => {
    throw Object.assign(new Error('private socket detail'), { code: 'ETIMEDOUT', syscall: 'connect' });
  });
  await assert.rejects(
    api('/repos/repository-owner/source/actions/runs'),
    error => {
      assert.match(error.message, /GitHub API network request failed/);
      assert.match(error.message, /EAI_AGAIN/);
      assert.match(error.message, /ETIMEDOUT/);
      assert.doesNotMatch(error.message, /private resolver detail|private socket detail/);
      return true;
    }
  );
});

test('GitHub API 404 remains a normal missing result without transport fallback', async () => {
  let fallbackCalls = 0;
  const api = createApiClient('source-token', async () => ({ ok: false, status: 404 }), async () => {
    fallbackCalls++;
    throw new Error('must not be called');
  });
  assert.equal(await api('/repos/repository-owner/source/git/ref/heads/missing', { missing: true }), null);
  assert.equal(fallbackCalls, 0);
});

test('exact successful owner handoff is required', () => {
  const run = { id: 101, artifact: { name: namespace + '-qa-release-request-' + candidate,
    expired: false, workflow_run: { id: 101 } }, path: '.github/workflows/engineering-ready-batch.yml',
    head_branch: 'main', event: 'schedule', status: 'completed', conclusion: 'success',
    actor: { login: owner }, triggering_actor: { login: owner } };
  assert.equal(selectSourceRun([run], owner, candidate, namespace), run);
  for (const change of [
    { triggering_actor: { login: 'other' } },
    { actor: { login: 'other' } },
    { event: 'pull_request' },
    { path: '.github/workflows/other.yml' },
    { head_branch: 'feature' },
    { conclusion: 'failure' },
    { artifact: { ...run.artifact, expired: true } },
    { artifact: { ...run.artifact, workflow_run: { id: 102 } } }
  ]) assert.equal(selectSourceRun([{ ...run, ...change }], owner, candidate, namespace), undefined);
  assert.equal(selectSourceRun([run], owner, 'b'.repeat(40), namespace), undefined);
});

test('preflight rejects missing owner review and branch protection', () => {
  const review = { type: 'required_reviewers', prevent_self_review: false,
    reviewers: [{ type: 'User', reviewer: { login: owner } }] };
  const config = { protection_rules: [review], deployment_branch_policy: { custom_branch_policies: true } };
  const policies = { total_count: 1, branch_policies: [{ type: 'branch', name: 'main' }] };
  assert.doesNotThrow(() => checkEnvironment(config, policies, owner));
  assert.throws(() => checkEnvironment(config, policies, 'other'), /owner-only/);
  assert.throws(() => checkEnvironment({ ...config, protection_rules: [] }, policies, owner), /owner-only/);
  assert.throws(() => checkEnvironment({ ...config, protection_rules: [{ ...review, prevent_self_review: true }] }, policies, owner), /owner-only/);
  assert.throws(() => checkEnvironment(config, { ...policies, branch_policies: [{ type: 'branch', name: '*' }] }, owner), /owner-only/);
});

test('skipped and queued jobs do not erase attempted or successful releases', () => {
  const name = 'Automatically select scope, validate and publish QA once';
  const job = step => ({ name: 'QA request ' + candidate, steps: [{ name, ...step }] });
  const skipped = job({ conclusion: 'skipped', started_at: 'now' });
  const pending = job({ status: 'queued', started_at: null });
  assert.equal(priorReleaseState([skipped, pending], candidate), 'clear');
  assert.equal(priorReleaseState([skipped, job({ conclusion: 'failure', started_at: 'now' })], candidate), 'uncertain');
  assert.equal(priorReleaseState([pending, job({ conclusion: 'success', started_at: 'now' })], candidate), 'published');
  assert.equal(priorReleaseState([job({ conclusion: 'success', started_at: 'now' })], 'b'.repeat(40)), 'clear');
});


test('pull resolves the candidate, requires owner approval, and skips an already published SHA', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'qa-pull-contract-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const baseline = 'b'.repeat(40);
  const env = {
    GITHUB_REPOSITORY: owner + '/web-runtime-lab', SOURCE_REPOSITORY: owner + '/source',
    GITHUB_RUN_ID: '201', GITHUB_RUN_ATTEMPT: '1',
    QA_HANDOFF_NAMESPACE: namespace,
    GITHUB_OUTPUT: join(temp, 'output'), GITHUB_STEP_SUMMARY: join(temp, 'summary'),
    RECEIPT_PATH: join(temp, 'receipt'), BASELINE: baseline, CANDIDATE: candidate, SOURCE_RUN: '101'
  };
  const handoff = namespace + '-qa-release-request-' + candidate;
  let live = baseline;
  let reviewer = 'other';
  let invalidated = false;
  const review = { type: 'required_reviewers', prevent_self_review: false,
    reviewers: [{ type: 'User', reviewer: { login: owner } }] };
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    const path = url.pathname;
    const json = data => Response.json(data);
    if (path.includes('/git/ref/heads/')) return json({ object: { sha: candidate } });
    if (path.includes('/git/ref/tags/')) return invalidated ? json({ object: { sha: candidate } }) : new Response(null, { status: 404 });
    if (path.includes('/compare/')) return json({ status: 'ahead', merge_base_commit: { sha: baseline } });
    if (path.endsWith('/actions/artifacts')) return json({ total_count: 1, artifacts: [{ name: handoff, expired: false, workflow_run: { id: 101 } }] });
    if (path.endsWith('/actions/runs/101')) return json({ id: 101, path: '.github/workflows/engineering-ready-batch.yml',
      head_branch: 'main', actor: { login: owner }, triggering_actor: { login: owner }, event: 'schedule',
      created_at: '2026-11-29T01:00:00Z', status: 'completed', conclusion: 'success' });
    if (path.endsWith('/runs')) return json({ total_count: 0, workflow_runs: [] });
    if (path.endsWith('/deployment-branch-policies')) return json({ total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] });
    if (path.endsWith('/environments/qa-release')) return json({ protection_rules: [review], deployment_branch_policy: { custom_branch_policies: true } });
    if (path.endsWith('/approvals')) return json([{ state: 'approved', user: { login: reviewer }, environments: [{ name: 'qa-release' }] }]);
    throw new Error('Unexpected fixture request: ' + path);
  });
  await runCandidatePull(env, 'discover', async () => live);
  assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), new RegExp('sha=' + candidate));
  await assert.rejects(runCandidatePull(env, 'recheck', async () => live), /Owner approval receipt/);
  reviewer = owner;
  invalidated = true;
  await assert.rejects(runCandidatePull(env, 'recheck', async () => live), /invalidated/);
  invalidated = false;
  await runCandidatePull(env, 'recheck', async () => live);
  const ready = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  assert.match(ready, /publish=true/);
  live = candidate;
  await runCandidatePull(env, 'recheck', async () => live);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), ready);
  await runCandidatePull(env, 'receipt', async () => live);
  assert.deepEqual(JSON.parse(readFileSync(env.RECEIPT_PATH)), { version: 1, candidate, baseline, sourceRun: 101, qaRun: 201, attempt: 1 });
});

test('401 identifies only the fixed credential role and never behaves like a missing ref', async () => {
  for (const [scope, expected] of [['source', 'source'], ['controller','controller'], ['sensitive scope','unspecified']]) {
    let calls = 0;
    const api = createApiClient('sensitive token', async () => {
      calls++; return {ok:false, status:401, json:async()=>{ throw new Error('must not read private body'); }};
    }, async () => { throw new Error('must not retry failed authentication'); }, scope);
    await assert.rejects(api('/secret-path', {missing:true}), {
      message:'Required GitHub evidence unavailable (HTTP 401; ' + expected + ').'
    });
    assert.equal(calls,1);
  }
});
