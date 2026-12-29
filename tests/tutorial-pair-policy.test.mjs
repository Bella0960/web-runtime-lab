import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedGuideDelta} from '../scripts/qa-guide-pair-review.mjs';
const base="var GUIDES = [\n  {id: 'chat-settings'},\n  ];\nvar GUIDE_UPDATES = [\n    { pr: 10 },\n  ];";
const marker='var GUIDE_UPDATES = [\n';
const entry="    {\n      date: '2026-12-30', pr: 11, taskId: 'CHAT-SETTINGS-01',\n      guideIds: ['chat-settings'], title: '对话设置', status: 'qa-pending',\n      highlights: ['用中文显示开关。']\n    },\n";
const add=(e=entry)=>base.replace(marker,marker+e);
test('paired guide is one valid new catalogue record at the known insertion point',()=>{
  assert.equal(pairedGuideDelta(base,add()),true);
  assert.equal(pairedGuideDelta(base,base),false);
  for(const e of [entry+entry,entry.replace('2026-12-30','2026-02-30'),
    entry.replace('pr: 11','pr: 10'),entry.replace('chat-settings','missing-guide'),
    entry.replace('qa-pending','published'),entry.replace("'chat-settings'","'chat-settings','chat-settings'"),
    entry.replace("'对话设置'","labels.title"),entry.replace('用中文显示开关。','<i>内容</i>'),
    entry.replace('用中文显示开关。','x\\nY'),entry.replace("'对话设置'","'标题'+'标题'"),
    entry.replace('用中文显示开关。','x'.repeat(200)),entry.replace("'qa-pending'","true")])
      assert.equal(pairedGuideDelta(base,add(e)),false);
  for(const after of [add()+' ',add().replace('id:','key:'),base+entry])assert.equal(pairedGuideDelta(base,after),false);
});
