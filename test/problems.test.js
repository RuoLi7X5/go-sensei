import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MiniBoard } from '../src/problems/boardlogic.js';
import { TEMPLATES } from '../src/problems/templates.js';
import { generateProblems, transform } from '../src/problems/generator.js';
import { verifyTemplate, connected } from '../src/problems/verify.js';

test('MiniBoard 气与提子', () => {
  const b = new MiniBoard(9, [{ x: 4, y: 4, c: 'W' }]);
  assert.equal(b.liberties(4, 4).length, 4);
  const r = b.play('B', 4, 3);
  assert.ok(r.ok);
  assert.equal(r.board.liberties(4, 4).length, 3);
});

test('双打吃模板：首手后两块白棋都被打吃', () => {
  const tpl = TEMPLATES.find((t) => t.id === 'double-atari');
  const b = new MiniBoard(9, tpl.stones);
  const first = tpl.solution[0];
  const r = b.play(tpl.mover, first.x, first.y);
  assert.ok(r.ok);
  for (const w of [[4, 3], [5, 4]]) {
    assert.equal(r.board.liberties(w[0], w[1]).length, 1, `白棋 ${w} 应被打吃`);
  }
});

test('倒扑模板：解法三手后白 7 子被提', () => {
  const tpl = TEMPLATES.find((t) => t.id === 'snapback');
  let b = new MiniBoard(9, tpl.stones);
  for (const s of tpl.solution) {
    const r = b.play(s.c, s.x, s.y);
    assert.ok(r.ok, `第 ${tpl.solution.indexOf(s) + 1} 手应合法`);
    b = r.board;
  }
  for (const w of [[4, 3], [5, 3], [5, 4], [5, 5], [4, 5], [3, 5], [3, 4]]) {
    assert.equal(b.get(w[0], w[1]), null, `白棋 ${w} 应被提掉`);
  }
  assert.equal(b.get(4, 4), 'B');
});

test('直三模板：要点落子合法', () => {
  const tpl = TEMPLATES.find((t) => t.id === 'straight-three');
  const b = new MiniBoard(9, tpl.stones);
  const first = tpl.solution[0];
  const r = b.play(tpl.mover, first.x, first.y);
  assert.ok(r.ok);
});

test('变换与生成器', () => {
  assert.deepEqual(transform(3, 3, 0, 9), [3, 3]);
  assert.deepEqual(transform(3, 3, 1, 9), [5, 3]); // 顺时针 90°
  assert.deepEqual(transform(3, 3, 4, 9), [5, 3]); // 垂直镜像
  const items = generateProblems({ count: 4, seed: 7 });
  assert.equal(items.length, 4);
  for (const it of items) {
    assert.ok(it.selfcheck.ok, `模板 ${it.name} 自检应通过`);
    for (const s of it.stones) {
      assert.ok(s.x >= 0 && s.y >= 0 && s.x < it.size && s.y < it.size);
    }
    assert.ok(it.problemSvg.startsWith('data:image/svg+xml'));
  }
});

test('连接手筋模板：白无法切断', () => {
  const tpl = TEMPLATES.find((t) => t.id === 'indirect-connect');
  assert.ok(verifyTemplate(tpl).ok, verifyTemplate(tpl).why);
  // 首手前存在切断威胁：白下 (2,3) 后黑一手内连不回
  const b0 = new MiniBoard(9, tpl.stones);
  const rw = b0.play('W', 2, 3);
  assert.ok(rw.ok);
  assert.equal(connected(rw.board, [2, 2], [3, 4]), false);
  // 首手后直接联络失败（非平凡），但白无法阻止
  const r1 = b0.play('B', tpl.solution[0].x, tpl.solution[0].y);
  assert.ok(r1.ok);
  assert.equal(connected(r1.board, [2, 2], [3, 4]), false);
});
