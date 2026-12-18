import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSvg } from '../src/board.js';
import { winrateSvg } from '../src/analysis/winrate.js';
import { radarSvg } from '../src/analysis/radar.js';
import { generateProblems } from '../src/problems/generator.js';
import { CATEGORIES, RANKS, rankForDifficulty, rankIndexOf } from '../src/problems/templates.js';
import { parseInfo } from '../src/zhizi/engine.js';
import { needsValidation } from '../src/problems/generator.js';
import { gtpToXY } from '../src/problems/kata-validate.js';

test('棋盘裁剪：只渲染棋子包围盒局部', () => {
  const full = renderSvg({ size: 19, stones: [{ x: 4, y: 4, c: 'B' }] });
  const cropped = renderSvg({ size: 19, stones: [{ x: 4, y: 4, c: 'B' }], crop: true });
  const lines = (svg) => (svg.match(/<line/g) || []).length;
  assert.equal(lines(full), 38);        // 19 路全盘
  assert.ok(lines(cropped) < 20);       // 局部（外扩 1 格 → 3x3=6 条线）
  assert.ok(!cropped.includes('NaN'));
});

test('棋盘主题与棋子样式', () => {
  const bamboo = renderSvg({ size: 9, stones: [{ x: 4, y: 4, c: 'B' }], theme: 'bamboo' });
  assert.ok(bamboo.includes('#e8d9a0'));
  const convex = renderSvg({ size: 9, stones: [{ x: 4, y: 4, c: 'B' }], stoneStyle: 'convex' });
  assert.ok((convex.match(/<circle/g) || []).length >= 2);
});

test('领先曲线：黑方目差累计 + 失误红点', () => {
  const moves = [
    { no: 1, color: 'B', scoreLead: 0.5, pointsLost: 0.1 },
    { no: 2, color: 'W', scoreLead: -0.2, pointsLost: 0.2 },
    { no: 3, color: 'B', scoreLead: 0.3, pointsLost: 3.0 },   // 明显失误
  ];
  const svg = winrateSvg(moves);
  assert.ok(svg.includes('<path'));
  assert.ok(svg.includes('#b43a2a')); // 失误红点
});

test('雷达图：六维多边形', () => {
  const svg = radarSvg([
    { name: '布局', score: 8 }, { name: '战斗', score: 6 },
    { name: '对杀', score: null, note: '做题解锁' }, { name: '死活', score: 5 },
    { name: '计算', score: null, note: '待积累' }, { name: '官子', score: 4 },
  ]);
  assert.ok(svg.includes('<polygon'));
  assert.ok(svg.includes('待积累'));
  assert.ok(svg.includes('做题解锁'));
});

test('档位体系：15k–6d 共 21 档，基础难度映射', () => {
  assert.equal(RANKS.length, 21);
  assert.equal(RANKS[0], '15k');
  assert.equal(RANKS[20], '6d');
  assert.equal(rankForDifficulty(1), '15k');
  assert.equal(rankForDifficulty(5), '5d');
  assert.equal(rankIndexOf('6k'), 9);
});

test('大类-子类结构完整', () => {
  assert.equal(CATEGORIES.length, 4);
  const capture = CATEGORIES.find((c) => c.id === 'capture');
  assert.deepEqual(capture.children.map((c) => c.id),
    ['ladder', 'geta', 'double-atari', 'embrace', 'cut-capture', 'connect-and-die', 'snapback']);
});

test('生成器：子类多选过滤与 19 路左下角', () => {
  const r = generateProblems({ category: 'capture', subs: ['snapback'], count: 3, seed: 3 });
  assert.equal(r.length, 3);
  for (const it of r) {
    assert.equal(it.name, '倒扑');
    assert.equal(it.size, 19);
    for (const s of it.stones) {
      assert.ok(s.x >= 0 && s.y >= 10 && s.x < 19 && s.y < 19, '应在 19 路左下区域');
    }
  }
  // 双打吃 rank 11k
  const d = generateProblems({ category: 'capture', subs: ['double-atari'], count: 1, seed: 1 })[0];
  assert.equal(d.rank, '11k');
});

test('全部模板规则级校验通过', async () => {
  const { TEMPLATES } = await import('../src/problems/templates.js');
  const { verifyTemplate } = await import('../src/problems/verify.js');
  assert.ok(TEMPLATES.length >= 15, `模板数 ${TEMPLATES.length}`);
  for (const t of TEMPLATES) {
    const v = verifyTemplate(t);
    assert.ok(v.ok, `${t.id} 应通过: ${v.why}`);
  }
});

test('parseInfo 处理负数与数组字段', () => {
  const info = parseInfo('info move Q16 visits 100 winrate 0.52 scoreLead -0.85 scoreMean -1.2 order 0 ownership [0.1 0.2] pv Q16 D4');
  assert.equal(info.move, 'Q16');
  assert.equal(info.scoreLead, -0.85);
  assert.equal(info.scoreMean, -1.2);
  assert.deepEqual(info.ownership, [0.1, 0.2]);
  assert.deepEqual(info.pv, ['Q16', 'D4']);
});

test('校验策略：低级题无需 KataGo，10k 及以上建议', () => {
  assert.equal(needsValidation('15k'), false);
  assert.equal(needsValidation('11k'), false);
  assert.equal(needsValidation('10k'), true);
  assert.equal(needsValidation('1d'), true);
});

test('GTP 坐标反向解析', () => {
  assert.deepEqual(gtpToXY('C3', 19), [2, 16]);
  assert.deepEqual(gtpToXY('A19', 19), [0, 0]);
  assert.deepEqual(gtpToXY('bad', 19), [null, null]);
});
