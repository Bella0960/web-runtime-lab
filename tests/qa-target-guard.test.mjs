import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertApprovedQaTarget } from '../scripts/qa-target-guard.mjs';

const releaseScript = "const QA = 'neutral-preview';\nconst qaOnly = process.argv.includes('--qa-only');\n" +
  "run('npx', ['--yes', 'wrangler@4', 'deploy', '--config', 'wrangler.qa.jsonc'], false, { keepDeployCredentials: true });";

test('unknown QA worker identity must fail closed', () => {
  const config = { name: 'neutral-preview', workers_dev: true, preview_urls: false };
  assert.throws(() => assertApprovedQaTarget(releaseScript, JSON.stringify(config)),
    /not the approved existing Worker/);
});

test('candidate source and config must agree', () => {
  const config = { name: 'different-preview', workers_dev: true, preview_urls: false };
  assert.throws(() => assertApprovedQaTarget(releaseScript, JSON.stringify(config)),
    /do not match/);
});

test('malformed target config or absent QA identity is refused', () => {
  assert.throws(() => assertApprovedQaTarget(releaseScript, '{not-json'));
  assert.throws(() => assertApprovedQaTarget('const TARGET = "neutral-preview";', '{}'),
    /target not found/);
});

test('workflow does not provide deployment secrets for source checks', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/reusable-qa-request.yml', import.meta.url), 'utf8');
  const release = '      - name: Automatically select scope, validate and publish QA once';
  const start = workflow.indexOf('  preflight:');
  const end = workflow.indexOf(release);
  assert.ok(start >= 0 && end > start);
  const preflight=workflow.indexOf('      - name: Formal core lock-held preflight');
  const validate=workflow.indexOf('      - name: Formal core validate once without deployment credentials');
  assert.ok(start<preflight&&preflight<validate&&validate<end);
  const sensitive=/CANDIDATE_DEPLOY_TOKEN|CANDIDATE_ACCOUNT_ID|CLOUDFLARE_API_TOKEN/;
  assert.doesNotMatch(workflow.slice(start,preflight),sensitive);
  assert.match(workflow.slice(preflight,validate),/formal_core == 'true'.*operation == 'release'/);
  assert.match(workflow.slice(preflight,validate),/CLOUDFLARE_API_TOKEN:.*secrets.CANDIDATE_DEPLOY_TOKEN/);
  assert.doesNotMatch(workflow.slice(validate,end),sensitive);
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /request\.confirmation !== 'qa-only'/);
  assert.match(workflow.slice(end), /if: needs\.preflight\.outputs\.operation == 'release'/);
  assert.match(workflow.slice(end), /CLOUDFLARE_API_TOKEN: \$\{\{ secrets.CANDIDATE_DEPLOY_TOKEN \}\}/);
});

test('public deployment code is pinned to a hashed target without literal identity', () => {
  const src = readFileSync(new URL('../scripts/qa-target-guard.mjs', import.meta.url), 'utf8');
  assert.match(src, /PINNED_QA_TARGET_DIGEST = '[a-f0-9]{64}'/);
  assert.match(src, /createHash\('sha256'\)/);
  assert.match(src, /Unexpected production routing configuration/);
  assert.match(src, /QA-only release contract changed/);
});

test('guard requires the current upload call form with deploy credentials kept', () => {
  const src = readFileSync(new URL('../scripts/qa-target-guard.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("run('npx', ['--yes', 'wrangler@4', 'deploy', '--config', 'wrangler.qa.jsonc'], false, { keepDeployCredentials: true })"));
  assert.ok(!src.includes("run('npx', ['--yes', 'wrangler@4', 'deploy', '--config', 'wrangler.qa.jsonc'])"));
  assert.ok(releaseScript.includes('keepDeployCredentials: true'));
});
