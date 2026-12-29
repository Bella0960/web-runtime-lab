import test from 'node:test';import assert from 'node:assert/strict';
import {timingReader,webkitPhases} from '../scripts/qa-scope.mjs';
test('split WebKit phase observations are complete and carry no raw output',()=>{
 const seen=[],read=webkitPhases(x=>seen.push(x));
 read('Install',1);read('ing dependen',2);read('cies...',3);read('foo Downloa',4);read('ding WebKit 26.1',5);read(' from not-printed\n',6);read('WebKit 26.1 down',7);read('loaded to /never-print/me',8);
 assert.deepEqual(seen,['QA_WEBKIT_PHASE:dependencies:3ms','QA_WEBKIT_PHASE:download:5ms','QA_WEBKIT_PHASE:downloaded:8ms']);
});
test('only known phase, reason, numeric attempt and bounded duration survive',()=>{
 const a=[],read=timingReader(new Set(),x=>a.push(x));
 read('QA_WEBKIT_PROVISION:depend');read('encies:1:success:160000\nQA_WEBKIT_PROVISION:browser:1:timeout:180000\n');
 read('QA_WEBKIT_PROVISION:browser:2:success:180005\nQA_WEBKIT_PROVISION:browser:2:success:999999\n');
 read('QA_WEBKIT_PROVISION:browser:1:bad:1\nQA_WEBKIT_PROVISION:token:1:success:1\nQA_WEBKIT_PROVISION:browser:5:budget:1\nQA_WEBKIT_PROVISION:browser:1:success:1 arbitrary\n');
 assert.deepEqual(a,['QA_WEBKIT_PROVISION:dependencies:1:success:160000','QA_WEBKIT_PROVISION:browser:1:timeout:180000','QA_WEBKIT_PROVISION:browser:2:success:180005']);
});
