import test from 'node:test';
import assert from 'node:assert/strict';
import {trustedScope} from '../scripts/qa-scope.mjs';
import {fileTicketPlan,reviewedSurfacePlan} from '../scripts/qa-reviewed-surface-v4.mjs';

const base='a'.repeat(40), head='b'.repeat(40);
const page='chat/v21/r21.html', guide='tutorial/tutorial.js';
const plan='scripts/qa-release-plan.mjs', testPath='tests/chat-file-label.browser.mjs';
const old="var GUIDES = [\n  {id: 'group-album-1229'},\n  ];\nvar GUIDE_UPDATES = [\n    {pr: 9},\n  ];";
const entry="    {\n      date: '2026-12-30', pr: 230001, taskId: 'CHAT-FILE-BYTES-1230',\n      guideIds: ['group-album-1229'], title: '聊天文件大小', status: 'qa-pending',\n      highlights: ['新建文本文件后，聊天气泡和详情按实际字节显示文件大小。']\n    },\n";
function assess({files=[page,guide],bad,policy=fileTicketPlan,copy=entry}={}){
  const seen=new Set();
  const git=(cmd,...args)=>{
    if(cmd==='merge-base')return '';
    if(cmd==='diff')return files.map(p=>'M\0'+p+'\0').join('');
    if(cmd==='show'&&args[0].endsWith(':'+guide)){
      return args[0].startsWith(base+':')?old:old.replace('GUIDE_UPDATES = [\n','GUIDE_UPDATES = [\n'+copy);
    }
    if(cmd!=='ls-tree')throw Error('No composer proof in this fixture');
    const [rev,,...paths]=args;
    return paths.map(p=>{
      seen.add(p);
      let id='e'.repeat(40);
      if(p==='scripts/qa-direct-release.mjs')id='32324f697bd70af7d9b6e5e251df975cd4303fcb';
      if(p===plan)id=policy;
      if(p===testPath)id='bec0748fd9300cdcf2fe12d42291c05f81810896';
      if(p===page)id=rev===base?'51d3e31292416e25d313af09c971eb77006f9cfd':'899873bb68f962095118c136093528ba6697a88a';
      if(bad?.[0]===rev&&bad[1]===p)id='f'.repeat(40);
      return (p==='tests/helpers'?'040000 tree ':'100644 blob ')+id+'\t'+p+'\n';
    }).join('');
  };
  return {ok:trustedScope(base,head,git),seen};
}
test('exact file ticket pins both policies, both page bytes and all affected tests and producers',()=>{
  const {ok,seen}=assess();
  assert.equal(ok,true);
  for(const p of [page,plan,testPath,'scripts/qa-direct-release.mjs','tests/helpers',
    'tests/chat-image-reload.browser.test.mjs','tests/group-file-archive.browser.mjs',
    'tests/chat-r21-settings.browser.mjs','tests/qa-local-search.browser.mjs',
    'tests/chat-composer-button-boundary.browser.mjs','tests/r6-contacts-pinyin.browser.test.mjs',
    'tests/group-image-archive.browser.mjs','tests/tutorial-page-contract.test.mjs',
    'shared/js/chat-v21-bridge.js','shared/js/chat-v21-chat-runtime.js',
    'shared/js/chat-v21-p0.js','scripts/transpile-chrome61.mjs']){
    assert.ok(seen.has(p),p);
    for(const rev of [base,head])assert.equal(assess({bad:[rev,p]}).ok,false,p);
  }
});
test('partial rollout, mixed changes, missing guide or executable content require full verification',()=>{
  for(const files of [[page],[guide],[guide,page,'settings/settings.html'],[page,guide,plan],
    [page,guide,testPath],[page,guide,'shared/js/chat-v21-p0.js'],[page,guide,'sw.js']]){
    assert.equal(assess({files}).ok,false);
  }
  assert.equal(assess({policy:reviewedSurfacePlan}).ok,false);
  for(const copy of [entry+entry,entry+'alert(1)',entry.replace('qa-pending','released')]){
    assert.equal(assess({copy}).ok,false);
  }
});
