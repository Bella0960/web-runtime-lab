import { createHash } from 'node:crypto';
import { get as httpsGet } from 'node:https';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$/;
const sourceWorkflow = 'engineering-ready-batch.yml';
const qaWorkflow = 'reusable-qa-request.yml';
const releaseStep = 'Automatically select scope, validate and publish QA once';
const originDigest = 'dcc4c61e78b34944c72828b1c728587d7c535e587aa1344b980fa01625faf3e0';
const environment = 'qa-release';

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

export function selectSourceRun(runs, owner, candidate, namespace) {
  const handoff = namespace + '-qa-release-request-' + candidate;
  return runs.find(run => run.artifact?.name === handoff && run.artifact.expired === false &&
    run.artifact.workflow_run?.id === run.id && run.head_branch === 'main' &&
    run.path === '.github/workflows/' + sourceWorkflow &&
    ['schedule', 'workflow_dispatch'].includes(run.event) &&
    run.actor?.login === owner && run.triggering_actor?.login === owner &&
    run.status === 'completed' && run.conclusion === 'success');
}

export function checkEnvironment(config, policies, owner) {
  const review = config.protection_rules?.filter(rule => rule.type === 'required_reviewers');
  requireValid(review?.length === 1 && review[0].prevent_self_review === false &&
    review[0].reviewers?.length === 1 && review[0].reviewers[0].type === 'User' &&
    review[0].reviewers[0].reviewer?.login === owner &&
    config.deployment_branch_policy?.custom_branch_policies === true &&
    policies.total_count === 1 && policies.branch_policies?.length === 1 &&
    policies.branch_policies[0].name === 'main' && policies.branch_policies[0].type === 'branch',
  'Required owner-only QA environment protection is missing.');
}

export function priorReleaseState(jobs, candidate) {
  const steps = jobs.filter(job => job.name === 'QA request ' + candidate).flatMap(job => job.steps ?? [])
    .filter(step => step.name === releaseStep);
  if (steps.some(step => step.conclusion === 'success')) return 'published';
  return steps.some(step => step.started_at && step.conclusion !== 'skipped') ? 'uncertain' : 'clear';
}

function client(token, scope) {
  return createApiClient(token, fetch, requestOverHttps, scope);
}

export function createApiClient(token, fetchImpl = fetch, httpsImpl = requestOverHttps, scope) {
  // Only fixed labels may reach the public runner log; never print paths, headers or bodies.
  const label = scope === 'source' ? 'source' : scope === 'controller' ? 'controller' : 'unspecified';
  return async (path, { missing = false } = {}) => {
    const response = await requestWithFallback('https://api.github.com' + path, {
      headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      timeoutMs: 15000,
      maxBytes: 2 * 1024 * 1024,
      fetchOptions: { redirect: 'error' },
      label: 'GitHub API'
    }, fetchImpl, httpsImpl);
    if (missing && response.status === 404) return null;
    requireValid(response.ok, 'Required GitHub evidence unavailable (HTTP ' + response.status + '; ' + label + ').');
    return response.json();
  };
}

async function pages(api, path, key) {
  const result = [];
  for (let page = 1; page <= 10; page++) {
    const data = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
    requireValid(Array.isArray(data[key]) && Number.isSafeInteger(data.total_count), 'GitHub listing is incomplete.');
    result.push(...data[key]);
    if (result.length >= data.total_count) {
      requireValid(result.length === data.total_count, 'GitHub listing changed while scanning.');
      return result;
    }
  }
  throw new Error('GitHub listing exceeds the evidence scan limit.');
}

function safeTransportCodes(error) {
  const pending = [error];
  const seen = new Set();
  const codes = [];
  while (pending.length && seen.size < 12) {
    const item = pending.shift();
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    if (typeof item.code === 'string' && /^[A-Z0-9_]+$/.test(item.code)) codes.push(item.code);
    if (typeof item.syscall === 'string' && /^[a-z][a-z0-9_]*$/i.test(item.syscall)) codes.push(item.syscall);
    if (['AbortError', 'TimeoutError'].includes(item.name)) codes.push(item.name.toUpperCase());
    if (item.cause && typeof item.cause === 'object') pending.push(item.cause);
    if (Array.isArray(item.errors)) pending.push(...item.errors);
  }
  return [...new Set(codes)].join('/') || 'UNKNOWN';
}

function requestOverHttps(url, { headers, timeoutMs, maxBytes = 16 * 1024 }) {
  return new Promise((resolve, reject) => {
    const request = httpsGet(url, {
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    }, response => {
      const status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        response.resume();
        resolve({ ok: false, status, json: async () => null });
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          request.destroy(Object.assign(new Error('HTTPS response exceeded its size limit.'), { code: 'RESPONSE_TOO_LARGE' }));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (size <= maxBytes) {
          resolve({
            ok: true,
            status,
            json: async () => JSON.parse(Buffer.concat(chunks).toString('utf8'))
          });
        }
      });
      response.on('aborted', () => reject(Object.assign(new Error('HTTPS response was aborted.'), { code: 'ECONNRESET' })));
      response.on('error', reject);
    });
    request.setTimeout(timeoutMs, () => {
      request.destroy(Object.assign(new Error('HTTPS request timed out.'), { code: 'ETIMEDOUT' }));
    });
    request.on('error', reject);
  });
}

async function requestWithFallback(url, { headers, timeoutMs, maxBytes, fetchOptions, label }, fetchImpl, httpsImpl) {
  try {
    return await fetchImpl(url, {
      ...fetchOptions,
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (fetchError) {
    try {
      return await httpsImpl(url, { headers, timeoutMs, maxBytes });
    } catch (httpsError) {
      throw new Error(label + ' network request failed (fetch=' +
        safeTransportCodes(fetchError) + '; HTTPS fallback=' + safeTransportCodes(httpsError) + ').');
    }
  }
}

export async function requestLiveReceipt(url, fetchImpl = fetch, httpsImpl = requestOverHttps) {
  return requestWithFallback(url, {
    headers: { 'cache-control': 'no-cache' },
    timeoutMs: 15000,
    maxBytes: 16 * 1024,
    fetchOptions: { cache: 'no-store', redirect: 'error' },
    label: 'Live QA receipt'
  }, fetchImpl, httpsImpl);
}

export async function liveSha(url) {
  requireValid(createHash('sha256').update(url ?? '').digest('hex') === originDigest, 'Fixed QA receipt URL is missing or invalid.');
  const response = await requestLiveReceipt(url);
  requireValid(response.ok, 'Live QA receipt is unavailable (HTTP ' + response.status + ').');
  const receipt = await response.json();
  requireValid(SHA.test(receipt.sourceCommit ?? ''), 'Invalid live QA source receipt.');
  return receipt.sourceCommit;
}

async function checkHandoff(source, owner, namespace, baseline, candidate, expectedRun) {
  const branch = 'integration/qa-batch-' + baseline.slice(0, 12);
  const ref = await source('/git/ref/heads/' + branch, { missing: true });
  if (!ref && !candidate) return null;
  const head = ref?.object?.sha;
  requireValid(SHA.test(head ?? '') && (!candidate || head === candidate), 'Candidate branch moved or disappeared.');
  const marker = await source('/git/ref/tags/' + namespace + '-qa-invalidated/' + baseline + '/' + head, { missing: true });
  requireValid(!marker, 'Candidate has been invalidated.');
  const comparison = await source('/compare/' + baseline + '...' + head + '?per_page=1');
  requireValid(comparison.status === 'ahead' && comparison.merge_base_commit?.sha === baseline, 'Candidate does not contain the exact QA baseline.');
  const name = namespace + '-qa-release-request-' + head;
  const artifacts = await pages(source, '/actions/artifacts?name=' + name, 'artifacts');
  const runs = [];
  for (const artifact of artifacts) {
    const id = artifact.workflow_run?.id;
    if (!Number.isSafeInteger(id) || id < 1 || (expectedRun && id !== expectedRun)) continue;
    runs.push({ ...await source('/actions/runs/' + id), artifact });
  }
  const run = selectSourceRun(runs, owner, head, namespace);
  if (!run && !candidate) return null;
  requireValid(run, 'Exact candidate lacks a successful owner handoff.');
  return { baseline, candidate: head, sourceRun: run.id, created: run.created_at };
}

export async function runCandidatePull(env, mode, readLive = liveSha) {
  const [owner, qaSlug] = (env.GITHUB_REPOSITORY ?? '').split('/');
  const sourceRepo = env.SOURCE_REPOSITORY;
  requireValid(owner && qaSlug === 'web-runtime-lab' && /^[\w.-]+\/[\w.-]+$/.test(sourceRepo ?? '') &&
    sourceRepo.split('/')[0].toLowerCase() === owner.toLowerCase() && sourceRepo !== env.GITHUB_REPOSITORY,
  'Invalid configured source repository.');
  const qaApi = client(env.GH_TOKEN, 'controller');
  const sourceApi = client(env.SOURCE_READ_TOKEN, 'source');
  const qa = (path, options) => qaApi('/repos/' + env.GITHUB_REPOSITORY + path, options);
  const source = (path, options) => sourceApi('/repos/' + sourceRepo + path, options);
  const current = await readLive(env.QA_RECEIPT_URL);
  const runId = Number(env.GITHUB_RUN_ID);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  requireValid(Number.isSafeInteger(runId) && runId > 0, 'Invalid QA run ID.');
  if (mode === 'receipt') {
    requireValid(current === env.CANDIDATE, 'Published QA receipt disagrees with approved candidate.');
    requireValid(SHA.test(env.BASELINE ?? '') && /^[1-9]\d*$/.test(env.SOURCE_RUN ?? '') && attempt === 1,
    'Invalid publication receipt metadata.');
    writeFileSync(env.RECEIPT_PATH, JSON.stringify({ version: 1, candidate: current, baseline: env.BASELINE,
      sourceRun: Number(env.SOURCE_RUN), qaRun: runId, attempt }) + '\n', { flag: 'wx' });
    return;
  }

  requireValid(attempt === 1, 'A scheduled request needs a fresh run and owner approval.');
  if (mode === 'recheck') {
    requireValid(SHA.test(env.CANDIDATE ?? '') && SHA.test(env.BASELINE ?? '') && /^[1-9]\d*$/.test(env.SOURCE_RUN ?? ''),
      'Invalid approved candidate parameters.');
    const approvals = await qa('/actions/runs/' + runId + '/approvals');
    requireValid(Array.isArray(approvals) && approvals.some(item => item.state === 'approved' && item.user?.login === owner &&
      item.environments?.some(target => target.name === environment)), 'Owner approval receipt is missing.');
    if (current === env.CANDIDATE) return;
    requireValid(current === env.BASELINE, 'Live QA baseline changed during approval.');
  }
  const namespace = env.QA_HANDOFF_NAMESPACE;
  requireValid(/^[a-z][a-z0-9-]{0,31}$/.test(namespace ?? ''), 'Invalid source handoff namespace.');
  const handoff = await checkHandoff(source, owner, namespace, current,
    mode === 'recheck' ? env.CANDIDATE : undefined, mode === 'recheck' ? Number(env.SOURCE_RUN) : undefined);
  if (!handoff) return;
  requireValid(Number.isFinite(Date.parse(handoff.created)), 'Source run creation evidence is missing.');
  const created = encodeURIComponent('>=' + handoff.created);
  const runs = await pages(qa, '/actions/workflows/' + qaWorkflow + '/runs?branch=main&event=schedule&created=' + created, 'workflow_runs');
  for (const run of runs) {
    if (run.id === runId) continue;
    const jobs = await pages(qa, '/actions/runs/' + run.id + '/jobs?filter=all', 'jobs');
    const state = priorReleaseState(jobs, handoff.candidate);
    requireValid(state === 'clear', 'A prior attempt may have published this candidate. Reconcile the Worker and live receipt before retrying.');
    if (mode === 'discover' && run.status !== 'completed' &&
        jobs.some(job => job.name === 'Owner approval ' + handoff.candidate)) return;
  }
  if (mode === 'discover') {
    const path = '/environments/' + environment;
    checkEnvironment(await qa(path), await qa(path + '/deployment-branch-policies'), owner);
    appendFileSync(env.GITHUB_OUTPUT, 'operation=release\nsha=' + handoff.candidate + '\nbaseline=' + current +
      '\nsource_run=' + handoff.sourceRun + '\n');
    appendFileSync(env.GITHUB_STEP_SUMMARY, 'Candidate: `' + handoff.candidate + '`\n\nBaseline: `' + current +
      '`\n\nSource batch run: `' + handoff.sourceRun + '`\n');
  } else {
    appendFileSync(env.GITHUB_OUTPUT, 'publish=true\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  requireValid(['discover', 'recheck', 'receipt'].includes(mode), 'Invalid candidate pull operation.');
  runCandidatePull(process.env, mode).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
