// 用智子 KataGo 校验题目唯一解并自动估难
// 纯函数部分（difficultyFromMargin）可离线测试；引擎部分需智子账号
import { gtpVertex } from '../board.js';

// 基础难度（模板人工估级）+ 引擎修正（目差大 → 降一档；搜索量大 → 升一档）
export function adjustedDifficulty(base, marginPts, visits) {
  let d = base;
  if (marginPts >= 4) d -= 1;   // 明显唯一解 → 更简单
  if (visits > 1500) d += 1;    // 搜索量大才找到 → 更困难
  return Math.max(1, Math.min(5, d));
}

export const DIFFICULTY_LABELS = { 1: '入门', 2: '简单', 3: '中等', 4: '困难', 5: '极难' };

// 引擎校验：返回 { ok, difficulty, marginPct, reason, candidates }
// 要求：最优候选 == 期望首手，且与次优的目差 ≥ 0.5 目或胜率差 ≥ 3 个百分点（否则双解/多解，判不合格）
// 说明：小局部题目 KataGo 胜率易饱和，目差是主口径
export async function validateProblemWithEngine(engine, { size, komi = 6.5, stones, mover, solution }, { maxVisits = 300 } = {}) {
  await engine.syncPosition({ size, komi, moves: [], setupB: stones.filter((s) => s.c === 'B'), setupW: stones.filter((s) => s.c === 'W') });
  const expected = gtpVertex(solution[0].x, solution[0].y, size);

  const candidates = new Map(); // move -> {info, order}
  const collect = (info) => {
    if (info.move && info.order != null) {
      const prev = candidates.get(info.move);
      if (!prev || info.visits >= (prev.info.visits || 0)) candidates.set(info.move, { info, order: info.order });
    }
  };
  const remove = engine.addInfoListener(collect);
  let best = null;
  try {
    best = await engine.analyze(mover, { maxVisits, timeoutMs: 20000 });
  } finally {
    remove();
  }
  const sorted = [...candidates.values()].sort((a, b) => a.order - b.order);
  if (sorted.length === 0) return { ok: false, reason: '未收到候选着法' };
  const top = sorted[0];
  const second = sorted[1] || null;
  if (top.info.move !== expected) {
    return { ok: false, reason: `首手不符：KataGo 首选 ${top.info.move}，模板期望 ${expected}` };
  }
  const w0 = top.info.winrate ?? 0.5;
  const w1 = second ? (second.info.winrate ?? 0.5) : 1;
  const s0 = num(top.info.scoreLead);
  const s1 = second ? num(second.info.scoreLead) : null;
  const marginPts = s1 == null ? Infinity : Math.round((s0 - s1) * 10) / 10;
  const marginPct = Math.round((w0 - w1) * 1000) / 10;
  if (!(marginPts >= 0.5 || marginPct >= 3)) {
    return { ok: false, reason: `解不唯一或过于接近：目差 ${marginPts} 目 / 胜率差 ${marginPct}%` };
  }
  return {
    ok: true,
    marginPct,
    marginPts: marginPts === Infinity ? null : marginPts,
    visits: top.info.visits,
    bestMove: top.info.move,
    pv: (top.info.pv || []).slice(0, 8).join(' '),
  };
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
