// 逐手分析流水线：多遍推进（预览 → 800 → 4500 → 8000 → 持续加深）
// 每遍从初始局面逐手分析，每遍结束回退重走；KataGo 搜索树复用使每手等效精度远高于标称 visits
import { ZhiziEngine } from '../zhizi/engine.js';
import { fetchSocketToken } from '../zhizi/rest.js';
import { buildArgs } from '../zhizi/config.js';
import { gtpVertex } from '../board.js';
import { phaseOf } from './phases.js';

export class BudgetExceeded extends Error {}

// 获取会话令牌（带重试与友好错误提示：平台/网络故障时不再暴露底层 fetch failed）
export async function fetchTokenRetry(userToken, gpuType, attempts = 6) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetchSocketToken(userToken, buildArgs({ gpuType }));
    } catch (e) {
      lastErr = e;
      if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 2500));
    }
  }
  throw new Error('智子平台连接拥塞（新连接被频繁重置，App 长连接不受影响），请稍后重试');
}

export async function analyzeGame({
  game,                  // extractGame() 结果
  userToken,
  tiers = [20, 800, 4500],   // 多遍推进：每遍的每手目标 visits（先快速预览，再逐步加深）
  continuous = false,        // 档位跑完后是否持续加深（+4000/遍，直到手动停止）
  maxMoves = null,
  timeoutMsPerMove = 8000,
  maxBudgetYuan = null,
  gpuType = '1x',
  onProgress = () => {},     // {done, total, pass, tier}
  onPass = () => {},         // 每遍完成（用于实时持久化）
  onZero = null,             // 首遍初始局面（空盘第 0 手）分析完成回调
  signal = null,
  collector = null,          // 结果数组引用（外部持久化用）
} = {}) {
  const { token: socketToken, socketIOURL } = await fetchTokenRetry(userToken, gpuType);
  const engine = await new ZhiziEngine({ token: socketToken, socketIOURL }).connect();
  const deadline = maxBudgetYuan ? Date.now() + (maxBudgetYuan / 1.2) * 3600 * 1000 : null; // ¥1.2/小时
  const total = maxMoves ? Math.min(game.moves.length, maxMoves) : game.moves.length;
  const results = new Array(total);
  let pass = 0;
  try {
    await engine.syncPosition({ size: game.size, komi: normalizeKomi(game.komi), moves: [], setupB: game.setupB || [], setupW: game.setupW || [] });

    // 一遍：从初始局面逐手分析；结束回退到起点供下一遍加深
    const doPass = async (maxVisits) => {
      let prevInfo = await analyzeLiveOne(engine, 'B', { maxVisits, timeoutMs: timeoutMsPerMove });
      if (pass === 1 && onZero) {
        try { onZero(prevInfo); } catch {}
      }
      for (let i = 0; i < total; i++) {
        if (signal?.aborted) throw new Error('任务已取消');
        if (deadline && Date.now() > deadline) throw new BudgetExceeded(`超过预算上限 ${maxBudgetYuan} 元，分析中止`);
        const m = game.moves[i];
        const mover = m.color;
        const nextMover = mover === 'B' ? 'W' : 'B';
        await engine.playLive(`play ${mover} ${m.pass ? 'pass' : gtpVertex(m.x, m.y, game.size)}`, nextMover);
        // 已深析（如焦点加深）的手数：只做极速刷新供前后手衔接，不覆盖深数据
        const keepDeep = collector && collector[i] && (collector[i].visits || 0) >= maxVisits * 2;
        const info = await analyzeLiveOne(engine, nextMover, { maxVisits: keepDeep ? 1 : maxVisits, timeoutMs: timeoutMsPerMove, abortCheck: () => !!signal?.aborted });
        if (!keepDeep) results[i] = {
          ...buildMoveRecord({ i, m, mover, nextMover, prevInfo, info, total, size: game.size }),
        };
        if (collector) collector[i] = results[i];
        prevInfo = info;
        onProgress({ done: i + 1, total, pass, tier: maxVisits });
      }
      await engine.flushAcks();     // 遍末校验落子全部成功（有失败则整遍作废重试）
      await engine.undoNTimes(total);
      onPass();
    };

    for (let t = 0; t < tiers.length; t++) {
      if (signal?.aborted) break;
      pass = t + 1;
      await doPass(tiers[t]);
    }
    if (continuous) {
      let extra = (tiers[tiers.length - 1] || 8000) + 4000;
      while (!signal?.aborted) {
        if (deadline && Date.now() > deadline) throw new BudgetExceeded(`超过预算上限 ${maxBudgetYuan} 元，分析中止`);
        pass++;
        await doPass(extra);
        extra += 4000;
      }
    }
    return results.filter(Boolean);
  } finally {
    await engine.stopLive().catch(() => {});
    await engine.close();
  }
}

// 单手分析结果构造（遍循环与焦点加深共用）
export function buildMoveRecord({ i, m, mover, nextMover, prevInfo, info, total, size = 19 }) {
  const prevFromBlack = winrateFromBlack(prevInfo, mover);
  const fromBlack = winrateFromBlack(info, nextMover);
  const prevScoreBlack = scoreBlack(prevInfo, mover);
  const sBlack = scoreBlack(info, nextMover);
  const prevMeanBlack = meanBlack(prevInfo, mover);
  const mBlack = meanBlack(info, nextMover);
  const winrateLoss = mover === 'B' ? prevFromBlack - fromBlack : (1 - prevFromBlack) - (1 - fromBlack);
  const pointsLost = mover === 'B' ? prevScoreBlack - sBlack : sBlack - prevScoreBlack;
  const pointsLostMean = mover === 'B' ? prevMeanBlack - mBlack : mBlack - prevMeanBlack;
  const afterCands = info.candidates || [];
  const topMoves = afterCands.slice(0, 10).map((c) => ({
    move: c.move, winrate: c.winrate, scoreLead: c.scoreLead, order: c.order,
    pv: (c.pv || []).slice(0, 6).join(' '), prior: c.prior ?? null, visits: c.visits ?? 0,
  }));
  const beforeCands = (prevInfo && prevInfo.candidates) || [];
  const playedIdx = beforeCands.findIndex((c) => c.move === m.vertex);
  const playedRank = playedIdx >= 0 ? playedIdx : null;
  const bestScore = numOf(beforeCands[0]?.scoreMean ?? beforeCands[0]?.scoreLead);
  const candCount = bestScore == null ? null
    : Math.max(0, beforeCands.filter((c) => Math.abs(numOf(c.scoreMean ?? c.scoreLead) - bestScore) <= 1).length - 1);
  return {
    no: i + 1,
    color: mover,
    x: m.x ?? null,
    y: m.y ?? null,
    pass: !!m.pass,
    vertex: m.pass ? 'pass' : gtpVertex(m.x, m.y, size),
    visits: info.visits || 0,
    winrateLoss: round4(winrateLoss),
    pointsLost: round4(pointsLostMean ?? pointsLost),
    pointsLostLead: round4(pointsLost),
    winrateBefore: round4(prevFromBlack),
    winrateAfter: round4(fromBlack),
    scoreLead: info.scoreLead ?? null,
    scoreMean: info.scoreMean ?? null,
    bestVertex: prevInfo.move || '',
    bestPv: (prevInfo.pv || []).slice(0, 8).join(' '),
    pv: (info.pv || []).slice(0, 10).join(' '),
    phase: phaseOf(i + 1, total),
    topMoves: JSON.stringify(topMoves),
    playedRank,
    candCount,
    scoreStdev: info.scoreStdev ?? null,
  };
}

async function analyzeLiveOne(engine, mover, { maxVisits, timeoutMs, abortCheck = null }) {
  const r = await engine.analyzeLive(mover, { maxVisits, timeoutMs, intervalCs: 2, abortCheck });
  return { ...r.best, candidates: r.candidates };
}

function winrateFromBlack(info, toMove) {
  if (info.winrate == null) return null;
  return toMove === 'B' ? info.winrate : 1 - info.winrate;
}
function scoreBlack(info, toMove) {
  if (info.scoreLead == null) return null;
  return toMove === 'B' ? info.scoreLead : -info.scoreLead;
}
function meanBlack(info, toMove) {
  if (info.scoreMean == null) return null;
  return toMove === 'B' ? info.scoreMean : -info.scoreMean;
}
function round4(v) {
  if (v == null || !Number.isFinite(v)) return null;
  return Math.round(v * 10000) / 10000;
}
function numOf(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// KataGo 要求贴目为整数或半整数：3.75子=7.5目 等
export function normalizeKomi(k) {
  return Math.max(0.5, Math.round((k ?? 7.5) * 2) / 2);
}

// 失误手高精度复查：重放到失误手前一局面，用高 visits 重算该手损失与最佳手
export async function recheckMoves({
  game,
  userToken,
  targetMoves,          // [{no, color, x, y, pass}]
  gpuType = '1x',
  maxVisits = 200,
  timeoutMsPerMove = 30000,
  signal = null,
  onProgress = null,
} = {}) {
  const { token: socketToken, socketIOURL } = await fetchTokenRetry(userToken, gpuType);
  const engine = await new ZhiziEngine({ token: socketToken, socketIOURL }).connect();
  const out = [];
  try {
    await engine.syncPosition({ size: game.size, komi: normalizeKomi(game.komi), moves: [], setupB: game.setupB || [], setupW: game.setupW || [] });
    let idx = 0;
    const sorted = [...targetMoves].sort((a, b) => a.no - b.no); // 必须按手数升序重放
    for (const m of sorted) {
      if (signal?.aborted) throw new Error('任务已取消');
      while (idx < m.no - 1) {
        const mv = game.moves[idx];
        await engine.cmd(`play ${mv.color} ${mv.pass ? 'pass' : gtpVertex(mv.x, mv.y, game.size)}`);
        idx++;
      }
      const mover = m.color;
      const before = (await engine.analyze(mover, { maxVisits, timeoutMs: timeoutMsPerMove, intervalCs: 10 })).best;
      await engine.cmd(`play ${mover} ${m.pass ? 'pass' : gtpVertex(m.x, m.y, game.size)}`);
      idx++;
      const nextMover = mover === 'B' ? 'W' : 'B';
      const after = (await engine.analyze(nextMover, { maxVisits, timeoutMs: timeoutMsPerMove, intervalCs: 10 })).best;
      const sbB = meanBlack(before, mover) ?? scoreBlack(before, mover);
      const sbA = meanBlack(after, nextMover) ?? scoreBlack(after, nextMover);
      const verifiedLoss = mover === 'B' ? round4(sbB - sbA) : round4(sbA - sbB);
      out.push({
        no: m.no,
        verifiedLoss,
        verifiedVisits: before.visits || 0,
        bestVertex: before.move || '',
        bestPv: (before.pv || []).slice(0, 8).join(' '),
      });
      if (onProgress) onProgress({ done: out.length, total: sorted.length });
    }
    return out;
  } finally {
    await engine.close();
  }
}
