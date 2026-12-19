// 逐手分析流水线：重放棋谱，每手 kata-analyze，计算目差损失与胜率损失
import { ZhiziEngine } from '../zhizi/engine.js';
import { fetchSocketToken } from '../zhizi/rest.js';
import { buildArgs } from '../zhizi/config.js';
import { gtpVertex } from '../board.js';
import { phaseOf } from './phases.js';

export class BudgetExceeded extends Error {}

export async function analyzeGame({
  game,                  // extractGame() 结果
  userToken,
  maxVisits = 15,           // 默认极速档（连续搜索 + 树复用）
  maxMoves = null,        // 只分析前 N 手（试跑/预算控制）
  timeoutMsPerMove = 15000,
  maxBudgetYuan = null,  // 超预算即中止（粗略按 gpu 单价与耗时估算）
  gpuType = '1x',
  onProgress = () => {},
  signal = null,
  collector = null,        // 逐手结果收集器（中断时仍可保存已完成部分）
}) {
  const { token: socketToken, socketIOURL } = await fetchSocketToken(userToken, buildArgs({ gpuType }));
  const engine = await new ZhiziEngine({ token: socketToken, socketIOURL }).connect();
  const deadline = maxBudgetYuan ? Date.now() + (maxBudgetYuan / 0.3) * 3600 * 1000 : null; // 粗略：0.3 元/小时
  try {
    // 只同步初始局面（摆子/让子），实战着法由下方循环逐手重放
    await engine.syncPosition({ size: game.size, komi: normalizeKomi(game.komi), moves: [], setupB: game.setupB || [], setupW: game.setupW || [] });
    const results = [];
    const total = game.moves.length;

    // 第 0 手：初始局面（贴目后）分析（B 视角）
    // 连续搜索模式：首次发送 kata-analyze，之后逐手 play 复用搜索树
    let prevInfo = await analyzeLiveOne(engine, 'B', { maxVisits, timeoutMs: timeoutMsPerMove });
    let prevFromBlack = winrateFromBlack(prevInfo, 'B');
    let prevScoreBlack = scoreBlack(prevInfo, 'B');
    let prevMeanBlack = meanBlack(prevInfo, 'B');

    // 逐手重放+分析
    const limit = maxMoves ? Math.min(total, maxMoves) : total;
    for (let i = 0; i < limit; i++) {
      if (signal?.aborted) throw new Error('任务已取消');
      if (deadline && Date.now() > deadline) throw new BudgetExceeded(`超过预算上限 ${maxBudgetYuan} 元，分析中止`);
      const m = game.moves[i];
      const mover = m.color;
      const nextMover = mover === 'B' ? 'W' : 'B';
      await engine.playLive(`play ${mover} ${m.pass ? 'pass' : gtpVertex(m.x, m.y, game.size)}`, nextMover);
      const info = await analyzeLiveOne(engine, nextMover, { maxVisits, timeoutMs: timeoutMsPerMove });
      const fromBlack = winrateFromBlack(info, nextMover);
      const sBlack = scoreBlack(info, nextMover);
      const mBlack = meanBlack(info, nextMover);
      const winrateLoss = mover === 'B' ? prevFromBlack - fromBlack : (1 - prevFromBlack) - (1 - fromBlack);
      const pointsLost = mover === 'B' ? prevScoreBlack - sBlack : sBlack - prevScoreBlack;
      // 用 scoreMean 口径更稳（scoreLead 噪声大）
      const pointsLostMean = mover === 'B' ? prevMeanBlack - mBlack : mBlack - prevMeanBlack;
      // 前 10 候选（当前盘面=该手之后，轮到 nextMover 下）
      const afterCands = info.candidates || [];
      const topMoves = afterCands.slice(0, 10).map((c) => ({
        move: c.move, winrate: c.winrate, scoreLead: c.scoreLead, order: c.order,
        pv: (c.pv || []).slice(0, 6).join(' '), prior: c.prior ?? null, visits: c.visits ?? 0,
      }));
      // 实际落子在「走之前」盘面候选中的排名与复杂度
      const beforeCands = (prevInfo && prevInfo.candidates) || [];
      const playedIdx = beforeCands.findIndex((c) => c.move === m.vertex);
      const playedRank = playedIdx >= 0 ? playedIdx : null;
      const bestScore = numOf(beforeCands[0]?.scoreMean ?? beforeCands[0]?.scoreLead);
      const candCount = bestScore == null ? null
        : Math.max(0, beforeCands.filter((c) => Math.abs(numOf(c.scoreMean ?? c.scoreLead) - bestScore) <= 1).length - 1);
      results.push({
        no: i + 1,
        color: mover,
        x: m.x ?? null,
        y: m.y ?? null,
        pass: !!m.pass,
        vertex: m.pass ? 'pass' : gtpVertex(m.x, m.y, game.size),
        visits: info.visits || 0,
        winrateLoss: round4(winrateLoss),
        pointsLost: round4(pointsLostMean ?? pointsLost),
        pointsLostLead: round4(pointsLost),
        winrateBefore: round4(prevFromBlack),
        winrateAfter: round4(fromBlack),
        scoreLead: info.scoreLead ?? null,
        scoreMean: info.scoreMean ?? null,
        // 失误建议 = 该方走之前局面的最优手（不是对手的应对）
        bestVertex: prevInfo.move || '',
        bestPv: (prevInfo.pv || []).slice(0, 8).join(' '),
        pv: (info.pv || []).slice(0, 10).join(' '),
        phase: phaseOf(i + 1, total),
        topMoves: JSON.stringify(topMoves),
        playedRank,
        candCount,
        scoreStdev: info.scoreStdev ?? null,
      });
      if (collector) collector.push(results[results.length - 1]);
      prevFromBlack = fromBlack;
      prevScoreBlack = sBlack;
      prevMeanBlack = mBlack;
      prevInfo = info;
      onProgress({ done: i + 1, total: limit });
    }
    return results;
  } finally {
    await engine.stopLive().catch(() => {});
    await engine.close();
  }
}

async function analyzeLiveOne(engine, mover, { maxVisits, timeoutMs }) {
  const r = await engine.analyzeLive(mover, { maxVisits, timeoutMs, intervalCs: 2 });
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

// KataGo 要求贴目为整数或半整数：3.75→4.0、7.5 保持不变
function normalizeKomi(k) {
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
  const { token: socketToken, socketIOURL } = await fetchSocketToken(userToken, buildArgs({ gpuType }));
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
