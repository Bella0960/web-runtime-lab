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

test('exact ordinary file ticket policy binds changed Git objects and all real review dependencies',async()=>{
 const {fileTicketCore,fileTicketHead,exactFileTicketScope}=await import('../scripts/qa-file-ticket-review.mjs');
 const rows={base:{"scripts/qa-direct-release.mjs":"100644 blob 89b028d255cb4b1333535cdc25e654b201ab9fd0\tscripts/qa-direct-release.mjs\n","scripts/qa-release-plan.mjs":"100644 blob bf47777996d07c9e89d84571447f7ce2d04f45d1\tscripts/qa-release-plan.mjs\n","scripts/qa-install-webkit.mjs":"100644 blob 37d431af02da84f86310074462c9db6a8fa05f56\tscripts/qa-install-webkit.mjs\n","scripts/qa-timings.mjs":"100644 blob 4ffd439d0466dba43fd361e342167a7ad54d8c03\tscripts/qa-timings.mjs\n","shared/js/chat-v21-p0.js":"100644 blob 68fb3efade975caa82b3dea4904fea0f2d5f8beb\tshared/js/chat-v21-p0.js\n","chat/v21/r21.html":"100644 blob 51d3e31292416e25d313af09c971eb77006f9cfd\tchat/v21/r21.html\n","tutorial/tutorial.js":"100644 blob cd47bb7a0a0575a95e770fd76fd9d822574e3d36\ttutorial/tutorial.js\n","tests/chat-file-legacy-label.browser.test.mjs":"","tests/chat-file-legacy-label.browser.mjs":"100644 blob b09cadab5e0986df05874f1d67d4eaf6f1978c93\ttests/chat-file-legacy-label.browser.mjs\n","tests/chat-file-writer.browser.test.mjs":"100644 blob 2105681516825ca761e4d94d438eda277b019718\ttests/chat-file-writer.browser.test.mjs\n","tests/chat-file-writer.browser.mjs":"100644 blob cf7752a9fd67c7d3f79101c9878ef5afc77fb2de\ttests/chat-file-writer.browser.mjs\n","tests/chat-image-reload.browser.test.mjs":"100644 blob 48bf9c14a3e79f4736554266200e7afeabf7c144\ttests/chat-image-reload.browser.test.mjs\n","tests/group-file-archive.browser.mjs":"100644 blob 7773a8a7bdcc387c9942ec5a32601b848c174411\ttests/group-file-archive.browser.mjs\n","tests/chat-composer-button-boundary.browser.mjs":"100644 blob c2f8424286b93ee5d986a8c7ec305d0f1d2556ba\ttests/chat-composer-button-boundary.browser.mjs\n","tests/chat-r21-settings.browser.mjs":"100644 blob a1c2cadf8eca3120b7d6f2fabeb68236d70649e2\ttests/chat-r21-settings.browser.mjs\n","tests/group-image-archive.browser.mjs":"100644 blob e93a6372574957c8cab7ff752701d5f34d48bd47\ttests/group-image-archive.browser.mjs\n","tests/r6-contacts-pinyin.browser.test.mjs":"100644 blob e7d0a7a1298d47a545e6d098e7ea11dacbdc27ab\ttests/r6-contacts-pinyin.browser.test.mjs\n","tests/qa-local-search.browser.mjs":"100644 blob feeb8ae327320961514e45edf9537aa40e16febc\ttests/qa-local-search.browser.mjs\n","tests/tutorial-page-contract.test.mjs":"100644 blob 588bdf786efcea9a39c16fbb4b48288b69f03874\ttests/tutorial-page-contract.test.mjs\n","tests/helpers":"040000 tree 54faa284fc7c26ccebddf49ccf349e5670f8530d\ttests/helpers\n","package.json":"100644 blob c37f61f186b3be01878fd5fe02d98a15916863e4\tpackage.json\n","package-lock.json":"100644 blob 92a936cc47742775e6f39c54946878fdb8def6eb\tpackage-lock.json\n","scripts/postbuild.mjs":"100644 blob b68cec5f50b7d1d6afd120ec244be6c9b0fcfe84\tscripts/postbuild.mjs\n","vite.config.js":"100644 blob 8f6284795a978218f8a25c4335653a8ab10843c8\tvite.config.js\n","tests/qa-release-plan.test.mjs":"100644 blob 171b75b70e550aa2e0c69cfa187e17c1e86703fd\ttests/qa-release-plan.test.mjs\n","tests/account-cutover-guard.test.mjs":"100644 blob e74a1f7f5eb43d36cf5a6b847a6c6f4479a276e9\ttests/account-cutover-guard.test.mjs\n","tests/storage-quota-reliability.test.mjs":"100644 blob 473fe3f186af2c527aab275e311ea4912cf3815b\ttests/storage-quota-reliability.test.mjs\n","tests/qa-surface-policy.test.mjs":"100644 blob 31b061f5637e94b4ec4d516013f8d2955917a097\ttests/qa-surface-policy.test.mjs\n","tests/pwa-navigation-cache.test.mjs":"100644 blob 07f01a14a921548a87c4feec4073f9215cd901ee\ttests/pwa-navigation-cache.test.mjs\n","tests/desktop-app-navigation.browser.mjs":"100644 blob fb7339f1b0c53e82e372d6f354639fd939e24c4e\ttests/desktop-app-navigation.browser.mjs\n","tests/desktop-icon-geometry.browser.mjs":"100644 blob 1967466fc537dcbfc43ddd14e2fd3e79954c8259\ttests/desktop-icon-geometry.browser.mjs\n","scripts/qa-postupload-readiness.mjs":"100644 blob 8299caf99946a849df702fb7b033cc0c1ef0e784\tscripts/qa-postupload-readiness.mjs\n","scripts/qa-snapshot-policy.mjs":"100644 blob 4c2a680061bcf735f923f146e9bb4aa7600f58aa\tscripts/qa-snapshot-policy.mjs\n",".github/workflows/tutorial-regression.yml":"100644 blob 7e6a209d1b8099252e6f54ce5cb2ab262a31bc64\t.github/workflows/tutorial-regression.yml\n","tests/group-social-settings-contract.test.mjs":"100644 blob 821cad387683ecd7b685b58a12bbc8adf7a361e0\ttests/group-social-settings-contract.test.mjs\n","tests/chat-light-surfaces.test.mjs":"100644 blob 4efa18db7de7b0e36b8dcfff0c301a9f10d6f807\ttests/chat-light-surfaces.test.mjs\n","tests/chat-search-index-parity.test.mjs":"100644 blob cd914365c64af8fb6aa513879a52962f999124c5\ttests/chat-search-index-parity.test.mjs\n"},head:{"scripts/qa-direct-release.mjs":"100644 blob 89b028d255cb4b1333535cdc25e654b201ab9fd0\tscripts/qa-direct-release.mjs\n","scripts/qa-release-plan.mjs":"100644 blob bf47777996d07c9e89d84571447f7ce2d04f45d1\tscripts/qa-release-plan.mjs\n","scripts/qa-install-webkit.mjs":"100644 blob 37d431af02da84f86310074462c9db6a8fa05f56\tscripts/qa-install-webkit.mjs\n","scripts/qa-timings.mjs":"100644 blob 4ffd439d0466dba43fd361e342167a7ad54d8c03\tscripts/qa-timings.mjs\n","shared/js/chat-v21-p0.js":"100644 blob 68fb3efade975caa82b3dea4904fea0f2d5f8beb\tshared/js/chat-v21-p0.js\n","chat/v21/r21.html":"100644 blob 899873bb68f962095118c136093528ba6697a88a\tchat/v21/r21.html\n","tutorial/tutorial.js":"100644 blob 744e7713874f2c4129ec69f2418c3d9d0d6a4b9b\ttutorial/tutorial.js\n","tests/chat-file-legacy-label.browser.test.mjs":"100644 blob e89b11c764ad807c9a4d1f3d17d6fc6daffaa4d9\ttests/chat-file-legacy-label.browser.test.mjs\n","tests/chat-file-legacy-label.browser.mjs":"100644 blob b09cadab5e0986df05874f1d67d4eaf6f1978c93\ttests/chat-file-legacy-label.browser.mjs\n","tests/chat-file-writer.browser.test.mjs":"100644 blob 2105681516825ca761e4d94d438eda277b019718\ttests/chat-file-writer.browser.test.mjs\n","tests/chat-file-writer.browser.mjs":"100644 blob cf7752a9fd67c7d3f79101c9878ef5afc77fb2de\ttests/chat-file-writer.browser.mjs\n","tests/chat-image-reload.browser.test.mjs":"100644 blob 48bf9c14a3e79f4736554266200e7afeabf7c144\ttests/chat-image-reload.browser.test.mjs\n","tests/group-file-archive.browser.mjs":"100644 blob 7773a8a7bdcc387c9942ec5a32601b848c174411\ttests/group-file-archive.browser.mjs\n","tests/chat-composer-button-boundary.browser.mjs":"100644 blob c2f8424286b93ee5d986a8c7ec305d0f1d2556ba\ttests/chat-composer-button-boundary.browser.mjs\n","tests/chat-r21-settings.browser.mjs":"100644 blob a1c2cadf8eca3120b7d6f2fabeb68236d70649e2\ttests/chat-r21-settings.browser.mjs\n","tests/group-image-archive.browser.mjs":"100644 blob e93a6372574957c8cab7ff752701d5f34d48bd47\ttests/group-image-archive.browser.mjs\n","tests/r6-contacts-pinyin.browser.test.mjs":"100644 blob e7d0a7a1298d47a545e6d098e7ea11dacbdc27ab\ttests/r6-contacts-pinyin.browser.test.mjs\n","tests/qa-local-search.browser.mjs":"100644 blob feeb8ae327320961514e45edf9537aa40e16febc\ttests/qa-local-search.browser.mjs\n","tests/tutorial-page-contract.test.mjs":"100644 blob 588bdf786efcea9a39c16fbb4b48288b69f03874\ttests/tutorial-page-contract.test.mjs\n","tests/helpers":"040000 tree 54faa284fc7c26ccebddf49ccf349e5670f8530d\ttests/helpers\n","package.json":"100644 blob c37f61f186b3be01878fd5fe02d98a15916863e4\tpackage.json\n","package-lock.json":"100644 blob 92a936cc47742775e6f39c54946878fdb8def6eb\tpackage-lock.json\n","scripts/postbuild.mjs":"100644 blob b68cec5f50b7d1d6afd120ec244be6c9b0fcfe84\tscripts/postbuild.mjs\n","vite.config.js":"100644 blob 8f6284795a978218f8a25c4335653a8ab10843c8\tvite.config.js\n","tests/qa-release-plan.test.mjs":"100644 blob 171b75b70e550aa2e0c69cfa187e17c1e86703fd\ttests/qa-release-plan.test.mjs\n","tests/account-cutover-guard.test.mjs":"100644 blob e74a1f7f5eb43d36cf5a6b847a6c6f4479a276e9\ttests/account-cutover-guard.test.mjs\n","tests/storage-quota-reliability.test.mjs":"100644 blob 473fe3f186af2c527aab275e311ea4912cf3815b\ttests/storage-quota-reliability.test.mjs\n","tests/qa-surface-policy.test.mjs":"100644 blob 31b061f5637e94b4ec4d516013f8d2955917a097\ttests/qa-surface-policy.test.mjs\n","tests/pwa-navigation-cache.test.mjs":"100644 blob 07f01a14a921548a87c4feec4073f9215cd901ee\ttests/pwa-navigation-cache.test.mjs\n","tests/desktop-app-navigation.browser.mjs":"100644 blob fb7339f1b0c53e82e372d6f354639fd939e24c4e\ttests/desktop-app-navigation.browser.mjs\n","tests/desktop-icon-geometry.browser.mjs":"100644 blob 1967466fc537dcbfc43ddd14e2fd3e79954c8259\ttests/desktop-icon-geometry.browser.mjs\n","scripts/qa-postupload-readiness.mjs":"100644 blob 8299caf99946a849df702fb7b033cc0c1ef0e784\tscripts/qa-postupload-readiness.mjs\n","scripts/qa-snapshot-policy.mjs":"100644 blob 4c2a680061bcf735f923f146e9bb4aa7600f58aa\tscripts/qa-snapshot-policy.mjs\n",".github/workflows/tutorial-regression.yml":"100644 blob 7e6a209d1b8099252e6f54ce5cb2ab262a31bc64\t.github/workflows/tutorial-regression.yml\n","tests/group-social-settings-contract.test.mjs":"100644 blob 821cad387683ecd7b685b58a12bbc8adf7a361e0\ttests/group-social-settings-contract.test.mjs\n","tests/chat-light-surfaces.test.mjs":"100644 blob 4efa18db7de7b0e36b8dcfff0c301a9f10d6f807\ttests/chat-light-surfaces.test.mjs\n","tests/chat-search-index-parity.test.mjs":"100644 blob cd914365c64af8fb6aa513879a52962f999124c5\ttests/chat-search-index-parity.test.mjs\n"}};
 const exact='M\0chat/v21/r21.html\0A\0tests/chat-file-legacy-label.browser.test.mjs\0M\0tutorial/tutorial.js\0';
 const prior="var GUIDES = [\n    {id: 'group-album-1229'},\n  ];\nvar GUIDE_UPDATES = [\n    {pr: 699},\n  ];";
 const next=prior.replace('var GUIDE_UPDATES = [\n',"var GUIDE_UPDATES = [\n    {date: '2026-12-30', pr: 700, taskId: 'CHAT-FILE-LEGACY-UTF8-1230', guideIds: ['group-album-1229'], title: 'File label', status: 'qa-pending', highlights: ['Preserve source bytes.']},\n");
 const make=({wrong,changed=exact,reverseGuide=false,denyAncestor=false}={})=>(cmd,...args)=>{
  if(cmd==='merge-base'){if(denyAncestor)throw Error('nonancestor');return '';}
  if(cmd==='diff')return changed;
  if(cmd==='show')return args[0].startsWith(fileTicketCore+':')?prior:reverseGuide?prior:next;
  if(cmd==='ls-tree'){
   const [rev,,path]=args,k=rev===fileTicketCore?'base':'head';
   return wrong?.[0]===k&&wrong?.[1]===path?'100644 blob '+'f'.repeat(40)+'\t'+path+'\n':rows[k][path]??'';
  }
  throw Error('unreviewed call');
 };
 assert.ok(trustedScope(fileTicketCore,fileTicketHead,make()));
 for(const p of Object.keys(rows.base))for(const k of ['base','head'])
    assert.equal(trustedScope(fileTicketCore,fileTicketHead,make({wrong:[k,p]})),false,p+':'+k);
 for(const changed of [exact+'M\0shared/js/runtime.js\0',exact.replace('A\0tests','M\0tests'),exact.replace('M\0tutorial','D\0tutorial'),exact.replace('chat/v21/r21.html','chat/v21/home.html')])
    assert.equal(trustedScope(fileTicketCore,fileTicketHead,make({changed})),false);
 assert.equal(trustedScope(fileTicketCore,fileTicketHead,make({reverseGuide:true})),false);
 assert.equal(trustedScope(fileTicketCore,fileTicketHead,make({denyAncestor:true})),false);
 assert.equal(exactFileTicketScope(fileTicketHead,fileTicketCore,make()),false);
 assert.equal(exactFileTicketScope(fileTicketCore,'a'.repeat(40),make()),false);
 assert.equal(trustedScope(fileTicketCore,fileTicketCore,make()),false);
});
