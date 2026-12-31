// Shared signed permit verification; no API credentials or deployment.
import assert from 'node:assert/strict';
import {createHash,verify} from 'node:crypto';
import {checkPlan,validateReceipt,minimumTests} from './qa-gate49-proof.mjs';
const bytes=obj=>Buffer.from(JSON.stringify(obj));
const hash=obj=>createHash('sha256').update(bytes(obj)).digest('hex');
export function validOrigin(origin){
  assert.ok(origin&&Number.isSafeInteger(origin.jobId)&&origin.jobId>0&&Number.isSafeInteger(origin.artifactId)&&origin.artifactId>0);
  assert.match(origin.archiveSha256,/^[a-f0-9]{64}$/);
}
export function verifyJoinedPermit({plan,local,permit,publicKey,wallNow=Date.now}){
  checkPlan(plan);validateReceipt(plan,local,0);
  assert.ok(permit&&permit.body&&typeof permit.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(permit.signature));
  assert.ok(verify(null,bytes(permit.body),publicKey,Buffer.from(permit.signature,'base64')),'invalid controller signature');
  const b=permit.body;
  assert.equal(b.protocol,'formal-core-permit-v1');assert.equal(b.planDigest,plan.digest);assert.deepEqual(b.bindings,plan.bindings);
  assert.equal(b.outcome,'success','trusted parent did not authorize gate49');
  const time=wallNow();
  assert.ok(Number.isSafeInteger(b.issuedAt)&&Number.isSafeInteger(b.expiresAt)&&b.expiresAt>b.issuedAt&&b.expiresAt-b.issuedAt<=30000);
  assert.ok(time>=b.issuedAt&&time<b.expiresAt,'permit expired or not yet valid');
  assert.equal(b.localDigest,hash(local));
  assert.match(b.externalDigest,/^[a-f0-9]{64}$/);validOrigin(b.origin);
  assert.equal(b.joined.protocol,'formal-core-joined-v1');assert.equal(b.joined.planDigest,plan.digest);
  assert.equal(b.joined.files,plan.inventory.length);assert.deepEqual(b.joined.build,local.build);
  assert.ok(Number.isSafeInteger(b.joined.retries)&&b.joined.retries>=0&&b.joined.retries<=2);
  for(const key of ['failed','cancelled','skipped','todo'])assert.equal(b.joined.aggregate[key],0);
  assert.equal(b.joined.aggregate.tests,b.joined.aggregate.passed);
  assert.ok(b.joined.aggregate.tests>=local.rows.reduce((n,r)=>n+r.final.tests,0)&&b.joined.aggregate.tests>=plan.inventory.reduce((n,f)=>n+minimumTests(plan,f),0));
  return b.joined;
}
// The product adapter must instantiate this once at gate49 and consume the
// signed decision only once; the parent is also single-use.
export function createPermitConsumer(){
  let consumed=false;
  return args=>{assert.ok(!consumed,'permit already consumed');const joined=verifyJoinedPermit(args);consumed=true;return joined;};
}
