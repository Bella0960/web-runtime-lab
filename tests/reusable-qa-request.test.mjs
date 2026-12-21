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
  assert.doesNotMatch(yaml,/actions\/cache|working-directory: candidate/);
  const artifact = yaml.split('uses: actions/upload-artifact@v4')[1].split('      - name:')[0];
  assert.match(artifact,/path: \$\{\{ runner.temp \}\}\/qa-publication.json/);
  assert.equal(yaml.match(/uses: actions\/upload-artifact@v4/g).length, 1);
  assert.match(runner,/stdio:\s*\['ignore', descriptor, descriptor\]/);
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
  // The existing public-source handoff replaced the historical authenticated
  // checkout. Assert the same ancestry and SHA proof for both paths.
  const publicCheckout = yaml.split('      - name: Fetch public candidate source without cross-repository credentials')[1];
  if (publicCheckout) {
    const [checkoutStep, validationTail] = publicCheckout.split('      - name: Validate candidate and approved branch');
    assert.match(checkoutStep, /CANDIDATE_SHA: \$\{\{ needs\.preflight\.outputs\.sha \}\}/);
    assert.match(checkoutStep, /git clone --no-checkout "https:\/\/github\.com\/\$SOURCE_REPOSITORY\.git" candidate/);
    assert.match(checkoutStep, /git -C candidate fetch --no-tags origin "\$CANDIDATE_SHA"/);
    assert.match(checkoutStep, /git -C candidate checkout --detach FETCH_HEAD/);
    assert.doesNotMatch(checkoutStep, /--depth\b|--shallow\b|--filter\b|persist-credentials|AUTHORIZATION|TOKEN/);
    assert.match(validationTail, /git\(\['rev-parse','HEAD'\]\) !== process\.env\.EXPECTED_SHA/);
    assert.match(validationTail, /if \(!branch \|\| !refs\.includes\(branch\)\) fail\(\)/);
    return;
  }
  const checkout = yaml.split('      - name: Restricted private source checkout')[1]
    .split('      - name: Validate candidate and approved branch')[0];
  assert.match(checkout, /ref: \$\{\{ needs\.preflight\.outputs\.sha \}\}/);
  assert.match(checkout, /fetch-depth: 0(?:\r?\n)/);
  assert.equal((checkout.match(/fetch-depth:/g) || []).length, 1);
  assert.match(checkout, /persist-credentials: true/);
});
