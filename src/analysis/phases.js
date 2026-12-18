// 阶段划分：按比例缩放（19x19 棋谱 250 手参考：布局 1-40，中盘 41-160，官子 161+）
export function phaseOf(moveNo, totalMoves) {
  const t = Math.max(totalMoves, 30);
  const openEnd = Math.min(t - 10, Math.max(10, Math.round((40 / 250) * t)));
  const midEnd = Math.min(t - 4, Math.max(openEnd + 6, Math.round((160 / 250) * t)));
  if (moveNo <= openEnd) return 'opening';
  if (moveNo <= midEnd) return 'middlegame';
  return 'endgame';
}

export const PHASE_NAMES = { opening: '布局', middlegame: '中盘', endgame: '官子' };

export function phaseStats(moves) {
  const stats = { opening: { n: 0, sum: 0 }, middlegame: { n: 0, sum: 0 }, endgame: { n: 0, sum: 0 } };
  for (const m of moves) {
    if (m.pointsLost == null || !Number.isFinite(m.pointsLost)) continue;
    const p = phaseOf(m.no, moves.length);
    m.phase = p;
    stats[p].n += 1;
    stats[p].sum += m.pointsLost;
  }
  return stats;
}
