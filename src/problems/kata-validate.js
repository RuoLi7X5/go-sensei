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
  // 收缩到包围盒（外扩 1 格，最小 9 路）：让局部手筋成为小棋盘上的全局最优，
  // 避免空盘 19 路上 KataGo 只搜占角、局部着法零展开的问题
  const shrunk = shrinkPosition(stones, solution);
  const S = shrunk.size;
  await engine.syncPosition({ size: S, komi, moves: [], setupB: shrunk.stones.filter((s) => s.c === 'B'), setupW: shrunk.stones.filter((s) => s.c === 'W') });
  const expected = gtpVertex(shrunk.solution[0].x, shrunk.solution[0].y, S);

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
  // 死活/手筋题的校验口径：只在「局部候选」（与已有棋子距离 ≤2）内比较，
  // 否则空盘 19 路上 KataGo 的全局最优会选占角等大局着法
  const stoneSet = new Set(stones.map((s) => `${s.x},${s.y}`));
  const local = [...candidates.values()].filter((c) => {
  const [x, y] = gtpToXY(c.info.move, S);
    if (x == null) return false;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        if (stoneSet.has(`${x + dx},${y + dy}`)) return true;
      }
    }
    return false;
  });
  const sorted = local.sort((a, b) => a.order - b.order);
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

function shrinkPosition(stones, solution) {
  const xs = stones.map((s) => s.x);
  const ys = stones.map((s) => s.y);
  const minX = Math.min(...xs) - 1;
  const minY = Math.min(...ys) - 1;
  const w = Math.max(...xs) - minX + 2;
  const h = Math.max(...ys) - minY + 2;
  const n = Math.max(9, w, h);
  const map = (s) => ({ ...s, x: s.x - minX, y: s.y - minY });
  return {
    size: n,
    stones: stones.map(map),
    solution: solution.map(map),
  };
}

const GTP_LETTERS = 'ABCDEFGHJKLMNOPQRST';
export function gtpToXY(move, size) {
  const m = /^([A-HJ-T])(\d+)$/.exec(String(move || ''));
  if (!m) return [null, null];
  return [GTP_LETTERS.indexOf(m[1]), size - Number(m[2])];
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
