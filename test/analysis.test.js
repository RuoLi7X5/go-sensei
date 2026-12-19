import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phaseOf, phaseStats } from '../src/analysis/phases.js';
import { rankForAvgLoss } from '../src/analysis/rank.js';
import { buildArgs } from '../src/zhizi/config.js';
import { buildReport } from '../src/analysis/report.js';

test('阶段划分（250 手棋谱）', () => {
  assert.equal(phaseOf(1, 250), 'opening');
  assert.equal(phaseOf(40, 250), 'opening');
  assert.equal(phaseOf(41, 250), 'middlegame');
  assert.equal(phaseOf(160, 250), 'middlegame');
  assert.equal(phaseOf(161, 250), 'endgame');
});

test('段位映射单调且合理', () => {
  assert.equal(rankForAvgLoss(0.05).label, '9D');
  assert.equal(rankForAvgLoss(0.2).label, '7D');
  assert.equal(rankForAvgLoss(2.0).label, '1K');
  assert.equal(rankForAvgLoss(30).label, '20K+');
  assert.equal(rankForAvgLoss(null).label, '—');
});

test('引擎参数 allowlist', () => {
  assert.equal(buildArgs(), '--platform all --engine-type go --gpu-type 1x --kata-name katago-TENSORRT --kata-weight 28bnbt');
  assert.throws(() => buildArgs({ gpuType: '999x' }), /GPU/);
});

test('报告构建', () => {
  const moves = [];
  for (let i = 1; i <= 200; i++) {
    moves.push({ no: i, color: i % 2 ? 'B' : 'W', x: 3, y: 3, vertex: 'D16', pointsLost: i % 50 === 0 ? 3 : 0.3, winrateLoss: i % 50 === 0 ? 0.3 : 0.01, winrateBefore: 0.7, winrateAfter: 0.4, bestVertex: 'Q4', pv: '' });
  }
  const rp = buildReport({ id: 1, black: '黑', white: '白', result: 'B+R', komi: 7.5, size: 19 }, moves);
  assert.equal(rp.game.moves, 200);
  assert.ok(rp.overall.rank);
  assert.equal(rp.phases.opening.moves, 32);   // 200 手按比例：布局 1-32
  assert.equal(rp.phases.middlegame.moves, 96); // 中盘 33-128
  assert.equal(rp.phases.endgame.moves, 72);    // 官子 129-200
  assert.ok(rp.mistakes.length >= 1 && rp.mistakes.length <= 10);
  assert.equal(rp.mistakes[0].winrateLoss, 30);
});

test('失误复查分类：确认/修正/误报', () => {
  const mk = (no, loss, verified, wr = 0.3) => ({ no, color: 'B', x: 3, y: 3, vertex: 'D16', pointsLost: loss, winrateLoss: wr, winrateBefore: 0.7, winrateAfter: 0.4, bestVertex: 'Q4', pv: '', verifiedLoss: verified, verifiedBest: 'Q4', verifiedPv: '' });
  const moves = [
    mk(1, 3.0, 2.8),   // 差值 0.2 ≤ max(0.5, 1.8) → 确认
    mk(2, 3.0, 6.5),   // 实测更大 → 修正
    mk(3, 3.0, 0.4),   // 实测 < 阈值(1.8) → 误报
  ];
  for (let i = 4; i <= 200; i++) moves.push(mk(i, 0.2, null, 0));
  const rp = buildReport({ id: 1, black: '黑', white: '白', result: 'B+R', komi: 7.5, size: 19 }, moves);
  assert.equal(rp.mistakes.length, 2);       // 误报被排除
  assert.equal(rp.falsePositives, 1);
  const m1 = rp.mistakes.find((m) => m.no === 1);
  const m2 = rp.mistakes.find((m) => m.no === 2);
  assert.equal(m1.verified.status, 'confirmed');
  assert.equal(m2.verified.status, 'corrected');
});
