// Synthetic contract only; real-object cross-policy proof is performed in
// an isolated checkout of the exact reviewed product and never published.
import test from 'node:test';import assert from 'node:assert/strict';
import {trustedScope,allowScope} from '../scripts/qa-scope.mjs';
import {reviewedPilotBase} from '../scripts/qa-takeout-review.mjs';
const base=reviewedPilotBase,head='b'.repeat(40),page='wallet/takeout.html';
const pins={
  "scripts/qa-direct-release.mjs": "100644 blob 32324f697bd70af7d9b6e5e251df975cd4303fcb",
  "scripts/qa-release-plan.mjs": "100644 blob 14faf233c141133a9c4cdf88f8b39a2bebe691db",
  "scripts/qa-timings.mjs": "100644 blob 4ffd439d0466dba43fd361e342167a7ad54d8c03",
  "scripts/qa-install-webkit.mjs": "100644 blob 37d431af02da84f86310074462c9db6a8fa05f56",
  "tests": "040000 tree bd4cea33bfd1e02c14f635b6dcc00b37cfefcff9",
  "package.json": "100644 blob c37f61f186b3be01878fd5fe02d98a15916863e4",
  "package-lock.json": "100644 blob 92a936cc47742775e6f39c54946878fdb8def6eb",
  "tests/takeout-add-button.browser.mjs": "100644 blob de9b4a430d7e2f2c7070bc1819edc6aa7efa3946",
  "tests/wallet-transaction.browser.mjs": "100644 blob ac743e6a517e566aacff13ebc41e6d5ef022947a",
  "tests/chat-reply-bubbles-browser.mjs": "100644 blob bbdff46856b83fbf9aea426044c7cd6608167661",
  "tests/helpers/pwa-built-server.mjs": "100644 blob b1e2cf9e21ccdc584c7ecb69cbb85802e20c5181"
};
const source=['<style>','  .shop-list { padding: 0 20px; display: flex; flex-direction: column; gap: 12px; }','  .dish-list { padding: 0 20px; display: flex; flex-direction: column; gap: 12px; }','</style>','<div class="brand-title">外卖<small>TAKEOUT</small></div>','<div>确认订单</div>','<script>const title = "example";</script>'].join('\n');
const modified=source.replace('<small>TAKEOUT','<small>点餐');
function fixture({old=source,next=modified,files=['M',page],rawDiff,miss,mode,missingAnchor=false,noCanonical=false}={}){
 const git=(cmd,...args)=>{
   if(cmd==='merge-base'){if(missingAnchor)throw Error('indeterminate ancestry');return '';}
   if(cmd==='ls-tree'){
     const [rev,,p]=args;if(miss?.[0]===rev&&miss?.[1]===p)return '';
     const row=pins[p]||'100644 blob '+'c'.repeat(40);
     return (mode&&mode[0]===rev&&mode[1]===p?'120000 blob '+'d'.repeat(40):row)+'\t'+p+'\n';
   }
   if(cmd==='diff')return rawDiff??(files.join('\0')+'\0');
   if(cmd==='cat-file'){if(noCanonical)throw Error('missing reviewed blob');return source;}
   if(cmd==='show')return args[0]===base+':'+page?old:next;
   throw Error('unexpected query');
 };
 return trustedScope(base,head,git);
}
test('single takeout static header or bounded list spacing only against reviewed source',()=>{
 for(const next of [modified,source.replace('gap: 12px','gap: 10px'),source.replaceAll('gap: 12px','gap: 16px')])assert.equal(fixture({next}),true);
 for(const next of [source,source.replace('确认订单','提交订单'),source.replace('example','different'),source.replace('gap: 12px','gap: 24px'),modified+'\n',modified.replace('<style>','<style media="print">'),modified+'\ufffd']) assert.equal(fixture({next}),false);
 assert.equal(fixture({old:modified,next:source}),true);
 assert.equal(fixture({old:source+' ',next:modified+' '}),false,'unreviewed live page layout cannot qualify');
});
test('exact regular pins and tested fixtures on both revisions, no unknown base',()=>{
 for(const p of Object.keys(pins))for(const rev of [base,head])assert.equal(fixture({miss:[rev,p]}),false,p+' '+rev);
 for(const rev of [base,head])assert.equal(fixture({mode:[rev,page]}),false);
 assert.equal(fixture({missingAnchor:true}),false);assert.equal(fixture({noCanonical:true}),false);
});
test('changes to other files, balances, tests, controls or four excluded routes stay unqualified',()=>{
 for(const p of ['wallet/js/wallet-ledger.js','shared/js/runtime.js','tests/qa-surface-policy.test.mjs','scripts/qa-release-plan.mjs','chat/date/date.html','chat/call/voice-call.html','chat/call/video-call.html','theme-studio/workbench.html']){
   assert.equal(fixture({files:['M',p]}),false,p);
   assert.equal(fixture({files:['M',page,'M',p]}),false);
 }
 assert.equal(fixture({files:['A',page]}),false);assert.equal(fixture({files:['M',page,'M','diary/diary.html']}),false);
 assert.equal(fixture({rawDiff:'M\0'+page}),false);
});
test('forced full or missing canonical origin never authorizes a scoped release',async()=>{
 assert.equal(await allowScope('.',null,false),false);assert.equal(await allowScope('.','ignored',true),false);
});
