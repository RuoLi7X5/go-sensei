import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractGame } from '../src/sgf.js';

const SAMPLE = '(;GM[1]FF[4]SZ[9]KM[6.5]PB[黑方]PW[白方]RE[B+2.5]DT[2026-12-19]AB[dd]AW[fg];B[ee];W[eg];B[];W[aa])';

test('SGF 基本解析', () => {
  const g = extractGame(SAMPLE);
  assert.equal(g.size, 9);
  assert.equal(g.komi, 6.5);
  assert.equal(g.black, '黑方');
  assert.equal(g.result, 'B+2.5');
  assert.deepEqual(g.setupB, [{ x: 3, y: 5 }]); // dd：列 d(3)、行 d(3) → y = 8-3 = 5
  assert.deepEqual(g.setupW, [{ x: 5, y: 2 }]); // fg：列 f(5)、行 g(6) → y = 8-6 = 2
});

test('SGF 手数与坐标', () => {
  const g = extractGame(SAMPLE);
  assert.equal(g.moves.length, 4);
  assert.deepEqual(g.moves[0], { color: 'B', x: 4, y: 4 });
  assert.equal(g.moves[2].pass, true);
  assert.deepEqual(g.moves[3], { color: 'W', x: 0, y: 8 }); // aa = 左下角
});

test('贴目解析：中文平台省略小数点写法', () => {
  assert.equal(extractGame('(;SZ[19]KM[375];B[aa])').komi, 7.5); // 3.75 子 = 7.5 目
  assert.equal(extractGame('(;SZ[19]KM[75];B[aa])').komi, 7.5);
  assert.equal(extractGame('(;SZ[19]KM[7.5];B[aa])').komi, 7.5);
  assert.equal(extractGame('(;SZ[19]KM[6.5];B[aa])').komi, 6.5);
});
