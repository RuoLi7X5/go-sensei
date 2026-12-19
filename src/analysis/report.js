import { phaseStats, PHASE_NAMES, phaseOf } from './phases.js';
import { rankForAvgLoss } from './rank.js';
import { DIFFICULTY_LABELS } from '../problems/kata-validate.js';

const PHASE_WEIGHTS = { opening: 0.35, middlegame: 0.45, endgame: 0.2 };

export function buildReport(game, analyzedMoves) {
  annotateGoodMoves(analyzedMoves);
  const stats = phaseStats(analyzedMoves);
  const phases = {};
  let weighted = 0;
  let wSum = 0;
  for (const [p, s] of Object.entries(stats)) {
    const avg = s.n > 0 ? s.sum / s.n : null;
    const rank = rankForAvgLoss(avg);
    phases[p] = {
      name: PHASE_NAMES[p],
      moves: s.n,
      avgPointsLost: avg === null ? null : round2(avg),
      rank: rank.label,
    };
    if (avg !== null) {
      weighted += avg * PHASE_WEIGHTS[p];
      wSum += PHASE_WEIGHTS[p] * (s.n > 0 ? 1 : 0);
    }
  }
  const overallAvg = wSum > 0 ? weighted / wSum : null;
  const overallRank = rankForAvgLoss(overallAvg);

  // 失误阈值：随棋力自适应（≥0.5 目且 ≥ 平均损失的 1.2 倍才算明显失误），抑制低精度噪声
  const threshold = overallAvg != null ? Math.max(0.5, round2(overallAvg * 1.2)) : 0.5;
  // 明显失误：以胜率损失为主口径（≥3 个百分点），按胜率损失降序
  const mistakes = analyzedMoves
    .filter((m) => m.winrateLoss != null && Number.isFinite(m.winrateLoss) && m.winrateLoss >= 0.03)
    .sort((a, b) => b.winrateLoss - a.winrateLoss)
    .slice(0, 10)
    .map((m) => ({
      no: m.no,
      color: m.color,
      vertex: m.vertex,
      winrateLoss: Math.round(m.winrateLoss * 1000) / 10,   // 百分点
      winrateBefore: m.winrateBefore != null ? Math.round(m.winrateBefore * 100) : null,
      winrateAfter: m.winrateAfter != null ? Math.round(m.winrateAfter * 100) : null,
      pointsLost: m.pointsLost != null ? round2(m.pointsLost) : null,
      phase: PHASE_NAMES[m.phase] || '',
      best: m.bestVertex || '',
      bestPv: m.bestPv || '',
      verified: m.verifiedLoss != null ? {
        loss: round2(m.verifiedLoss),
        best: m.verifiedBest || '',
        pv: m.verifiedPv || '',
      status: m.verifiedLoss < threshold ? 'false'
          : (Math.abs(m.verifiedLoss - (m.pointsLost ?? 0)) <= Math.max(0.5, threshold * 0.5) ? 'confirmed' : 'corrected'),
      } : null,
    }));
  const realMistakes = mistakes.filter((m) => !m.verified || m.verified.status !== 'false');
  const falsePositives = mistakes.length - realMistakes.length;

  const style = styleMetrics(game, analyzedMoves, stats);
  const suggestions = trainingSuggestions(phases, overallAvg, style, stats);
  const players = {
    black: playerSide(analyzedMoves, 'B'),
    white: playerSide(analyzedMoves, 'W'),
  };

  return {
    game: {
      id: game.id,
      black: game.black,
      white: game.white,
      result: game.result,
      komi: game.komi,
      size: game.size,
      moves: analyzedMoves.length,
      analyzed: analyzedMoves.filter((m) => m.pointsLost != null).length,
    },
    overall: {
      avgPointsLost: overallAvg === null ? null : round2(overallAvg),
      rank: overallRank.label,
      desc: overallRank.desc || '',
    },
    phases,
    mistakes: realMistakes,
    falsePositives,
    style,
    suggestions,
    threshold,
    players,
  };
}

// 好手标注（社区「吻合度」口径）：前三选命中，或与一选胜率差 ≤5 个百分点的着法
// （利用上一手的候选列表：第 N 手走之前局面 = 第 N-1 手分析后的候选）
export function annotateGoodMoves(moves) {
  for (let i = 1; i < moves.length; i++) {
    const prev = moves[i - 1];
    const m = moves[i];
    if (!prev || !m) continue;
    let cands = prev.topMoves;
    if (typeof cands === 'string') {
      try { cands = JSON.parse(cands); } catch { cands = null; }
    }
    const inTop3 = m.playedRank != null && m.playedRank <= 2;
    let close = false;
    if (Array.isArray(cands) && cands.length && m.vertex && m.vertex !== 'pass') {
      const topWr = cands[0].winrate;
      const hit = cands.find((c) => c.move === m.vertex);
      close = hit != null && topWr != null && hit.winrate != null && (topWr - hit.winrate) <= 0.05;
    }
    m.goodMove = inTop3 || close;
  }
}

// 单方指标（全局 + 三阶段）
export function playerMetrics(list) {
  const n = list.length;
  if (n === 0) return { moves: 0, avgPointsLost: null, rank: '—', top1Rate: null, top3Rate: null, agreement: null, difficulty: null };
  const withLoss = list.filter((m) => m.pointsLost != null && Number.isFinite(m.pointsLost));
  const avgLoss = withLoss.length ? withLoss.reduce((a, m) => a + m.pointsLost, 0) / withLoss.length : null;
  const top1 = list.filter((m) => (m.playedRank != null ? m.playedRank === 0 : (m.bestVertex && m.vertex === m.bestVertex))).length;
  // 好手率：落子在前三选内（无排名数据=未命中，按 0 计，不再显示「无数据」）
  const top3 = list.filter((m) => m.playedRank != null && m.playedRank <= 2).length;
  const cands = list.filter((m) => m.candCount != null).map((m) => m.candCount);
  const candAvg = cands.length ? cands.reduce((a, b) => a + b, 0) / cands.length : null;
  // 吻合度（社区口径）= AI 推荐着法占比：前三选命中，或与一选胜率差 ≤5 个百分点
  // 职业棋手 60%+（发挥好 70-80%），5d≈55%、3d≈33%（一选口径），本口径比一选率略高
  const top1Rate = round2(top1 / n);
  const good = list.filter((m) => m.goodMove).length;
  const agreement = Math.round((good / n) * 100);
  // 复杂度（社区口径）：KataGo scoreStdev（得分不确定性）均值——日本 2024 学会论文与
  // KataGo 官方分析引擎采用的复杂度指标；局面越复杂越未定型，stdev 越大。
  // 旧分析无 stdev 数据时退化为 1 目内候选数。
  const stdevs = list.filter((m) => m.scoreStdev != null).map((m) => m.scoreStdev);
  const stdevAvg = stdevs.length ? stdevs.reduce((a, b) => a + b, 0) / stdevs.length : null;
  // 归一化 0-10：原始 scoreStdev 单位是分（开局通常 50-90 分，收官降至个位数）
  const difficulty = stdevAvg != null ? Math.round(Math.min(10, stdevAvg / 10) * 10) / 10
    : (candAvg != null ? Math.round(candAvg * 10) / 10 : null);
  return {
    moves: n,
    avgPointsLost: avgLoss != null ? round2(avgLoss) : null,
    rank: rankForAvgLoss(avgLoss).label,
    top1Rate,
    top3Rate: round2(top3 / n),
    agreement,
    difficulty,
  };
}

function playerSide(moves, color) {
  const mine = moves.filter((m) => m.color === color);
  const byPhase = (p) => mine.filter((m) => m.phase === p);
  return {
    global: playerMetrics(mine),
    opening: playerMetrics(byPhase('opening')),
    middlegame: playerMetrics(byPhase('middlegame')),
    endgame: playerMetrics(byPhase('endgame')),
  };
}

function round2(v) { return Math.round(v * 100) / 100; }

// 风格指标（M4 会继续扩展：实地/外势取向等）
function styleMetrics(game, moves, stats) {
  const corner = { '3-3': 0, '4-4': 0, other: 0 };
  let fightSum = 0, fightN = 0;
  let tenuki = 0, response = 0;
  const cornerOf = (x, y) => `${x <= game.size / 2 ? 'L' : 'R'}${y <= game.size / 2 ? 'T' : 'B'}`;
  let lastCorner = null;
  for (const m of moves.slice(0, 40)) {
    if (m.pass || m.x == null) continue;
    const c = cornerOf(m.x, m.y);
    if (lastCorner && lastCorner !== c) tenuki++;
    lastCorner = c;
    response++;
    const near = (v) => v <= 2 || v >= game.size - 3;
    if (near(m.x) && near(m.y)) {
      const ex = Math.min(m.x, game.size - 1 - m.x);
      const ey = Math.min(m.y, game.size - 1 - m.y);
      if (ex === 2 && ey === 2) corner['3-3']++;
      else if (ex === 3 && ey === 3) corner['4-4']++;
      else corner.other++;
    }
  }
  for (const m of moves) {
    if (m.pointsLost != null && Number.isFinite(m.pointsLost)) {
      fightSum += Math.abs(m.pointsLost);
      fightN++;
    }
  }
  const phaseMax = ['opening', 'middlegame', 'endgame'].sort((a, b) => {
    const avgA = phaseAvg(stats, a);
    const avgB = phaseAvg(stats, b);
    return avgB - avgA;
  })[0];
  return {
    开局占角偏好: corner,
    平均波动: fightN > 0 ? round2(fightSum / fightN) : null,
    脱先率: response > 0 ? round2(tenuki / response) : null,
    失误集中阶段: phaseAvg(stats, phaseMax) != null ? PHASE_NAMES[phaseMax] : '—',
    备注: '实地/外势取向等更细指标在后续版本加入',
  };
}

function phaseAvg(stats, p) {
  const s = stats[p];
  return s && s.n > 0 ? s.sum / s.n : null;
}

// 规则式训练建议：依据分阶段损失、脱先率
function trainingSuggestions(phases, overallAvg, style, stats) {
  const out = [];
  const rel = (p) => {
    const a = phaseAvg(stats, p);
    if (a == null || overallAvg == null || overallAvg === 0) return 0;
    return a / overallAvg;
  };
  if (rel('opening') > 1.25) {
    out.push({ title: '布局与定式训练', reason: '布局阶段平均损失明显高于整体，建议多做布局/定式题，稳定开局。', technique: 'connection' });
  }
  if (rel('middlegame') > 1.25) {
    out.push({ title: '中盘战斗与死活训练', reason: '中盘战斗损失偏大，建议加强吃子手筋与死活眼型训练。', technique: 'capture' });
  }
  if (rel('endgame') > 1.25) {
    out.push({ title: '官子训练', reason: '官子阶段损失偏高，建议练习官子大小与收束（题库后续补充官子模板）。', technique: null });
  }
  if (style.脱先率 != null && style.脱先率 > 0.6) {
    out.push({ title: '局部应对训练', reason: '脱先率较高，容易被对手连续便宜，建议加强局部应对与连接手筋。', technique: 'connection' });
  }
  if (out.length === 0) {
    out.push({ title: '保持均衡训练', reason: '各阶段表现均衡，继续保持并挑战更高难度题目。', technique: null });
  }
  return out;
}
