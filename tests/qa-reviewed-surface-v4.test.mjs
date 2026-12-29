import test from 'node:test';
import assert from 'node:assert/strict';
import {trustedScope} from '../scripts/qa-scope.mjs';
import {reviewedSurfacePlan,reviewedSurfaceBase} from '../scripts/qa-reviewed-surface-v4.mjs';
const runner='scripts/qa-direct-release.mjs',plan='scripts/qa-release-plan.mjs',tutorial='tutorial/tutorial.js';
const page='chat/chat/group-play.html',base='b'.repeat(40),head='c'.repeat(40);
const old="var GUIDES = [\n    {id: 'chat-settings'},\n  ];\nvar GUIDE_UPDATES = [\n    {pr: 10},\n  ];";
const marker='var GUIDE_UPDATES = [\n';
const entry="    {\n      date: '2026-12-30', pr: 11, taskId: 'GROUP-GUIDE-11',\n      guideIds: ['chat-settings'], title: '群聊设置', status: 'qa-pending',\n      highlights: ['显示开关状态。']\n    },\n";
function fixture({diff=[page,tutorial],src=old.replace(marker,marker+entry),bad,blockAnchor=false,unsafeEntry=false}={}){
  const seen=[];
  const git=(cmd,...args)=>{
    if(cmd==='merge-base'){if(blockAnchor&&args[1]===reviewedSurfaceBase)throw Error('unknown basis');return '';}
    if(cmd==='diff')return diff.map(p=>'M\0'+p+'\0').join('');
    if(cmd==='show')return args[0].startsWith(base+':')?old:src;
    if(cmd==='ls-tree'){
      const [rev,,...paths]=args;
      if(paths.length>1)seen.push(...paths);
      return paths.map(p=>{
        let hash=p===runner?'32324f697bd70af7d9b6e5e251df975cd4303fcb':p===plan?reviewedSurfacePlan:'a'.repeat(40);
        if(bad&&bad[0]===rev&&bad[1]===p)hash='f'.repeat(40);
        const kind=p==='tests/helpers'?'040000 tree':unsafeEntry&&p===page?'120000 blob':'100644 blob';
        return kind+' '+hash+'\t'+p+'\n';
      }).join('');
    }
    throw Error('Unexpected Git query');
  };
  return {ok:trustedScope(base,head,git),seen};
}
test('reviewed paired group guide keeps the current business tests and protects their dependencies',()=>{
  const f=fixture();assert.equal(f.ok,true);
  for(const s of ['package-lock.json','scripts/qa-release-plan.mjs','tests/group-settings-home.browser.test.mjs',
    'tests/group-file-archive.browser.mjs','tests/qa-chat-switch-copy.browser.test.mjs',
    'tests/tutorial-page-contract.test.mjs','tests/helpers','.github/workflows/tutorial-regression.yml']){
    assert.ok(f.seen.includes(s),s);
    for(const rev of [base,head])assert.equal(fixture({bad:[rev,s]}).ok,false,s+' '+rev);
  }
  assert.equal(f.seen.includes('tests/diary-storage.browser.mjs'),false);
});
test('a guide is neither a release by itself nor a way to pass unreviewed changes',()=>{
  for(const diff of [[tutorial],[page],[page,tutorial,tutorial],[page,tutorial,'shared/js/runtime.js'],
    [page,tutorial,'chat/chat/unknown.html'],[page,page,tutorial],
    [page,'desktop/widgets.html','settings/settings.html','chat/v21/home.html',tutorial]]){
    assert.equal(fixture({diff}).ok,false);
  }
  for(const x of [{blockAnchor:true},{unsafeEntry:true},{src:old.replace(marker,marker+entry)+' '},
    {src:old.replace(marker,marker+entry.replace('chat-settings','other-guide'))}]){
    assert.equal(fixture(x).ok,false);
  }
});

test('old Moments aliases never qualify; the common document needs its own screen-specific proof',async()=>{
  const {redirectAlias,exactComposerGap}=await import('../scripts/qa-r21-surface-proof.mjs');
  for(const alias of ['chat/moments/moments.html','chat/moments/my-moments.html']){
    assert.equal(redirectAlias(alias),true);
    assert.equal(fixture({diff:[alias,tutorial]}).ok,false);
  }
  const file='chat/v21/r21.html',before="<script>demo()</script><style>\n/* Consolidation: approved composer controls, neutral focus and bounded dialogs. */\n#p-chat .composer-row{gap:12px}\n#p-chat #messageInput{min-width:0;width:0;flex:1 1 0}\n#p-moments .post{gap:12px}\n</style>";
  const check=(old,next,canonical=before)=>exactComposerGap(base,head,(cmd,...args)=>cmd==='cat-file'?canonical:args[0]===base+':'+file?old:next);
  const gap=before.replace('row{gap:12px','row{gap:14px');
  assert.equal(check(before,gap),true);assert.equal(check(gap,before),true);
  for(const edited of [before,before.replace('post{gap:12','post{gap:14'),gap+' ',gap.replace('demo()','different()'),gap.replace('14px','50px')])
    assert.equal(check(before,edited),false);
  assert.equal(check(before+' ',gap+' '),false);
});
