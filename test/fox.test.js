import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeFoxUrl, parseFoxUrl } from '../src/fox.js';

test('识别野狐链接', () => {
  assert.equal(looksLikeFoxUrl('https://h5.foxwq.com/yehunewshare/?chessid=1234567890123456789'), true);
  assert.equal(looksLikeFoxUrl('(;GM[1];B[aa])'), false);
});

test('提取 chessid', () => {
  assert.deepEqual(parseFoxUrl('https://h5.foxwq.com/yehunewshare/?chessid=1234567890123456789'), { chessid: '1234567890123456789' });
  assert.deepEqual(parseFoxUrl('https://www.foxwq.com/gibo.html?chessid=999888777'), { chessid: '999888777' });
  assert.equal(parseFoxUrl('https://example.com/no-id'), null);
});
