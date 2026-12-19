// go-sensei 服务端：Fastify + SQLite + 智子接入 + 分析任务队列
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initDb, getDb, createUser, getUser, verifyPassword, createSession, sessionUser,
  setZhiziToken, getZhiziState, addGame, getGame, listGames, saveMoves, saveReport, getReport,
  setGameStatus, addProblem, rateProblem, listProblems, updateProblemMeta, deleteProblem, saveRechecks,
  updateUserSettings, changePassword, userStats, createSet, listSets, updateMoveDeep, updateMoveView, clearAnalysis, upsertMoveZero,
  createGameSet, listGameSets, updateGameSet, deleteGame } from './db.js';
import { extractGame } from './sgf.js';
import { sendCode, fastLogin, balance as zhiziBalance } from './zhizi/rest.js';
import { analyzeGame, recheckMoves, BudgetExceeded, buildMoveRecord, normalizeKomi, fetchTokenRetry } from './analysis/engine-runner.js';
import { buildReport, playerMetrics, annotateGoodMoves } from './analysis/report.js';
import { generateProblems, needsValidation } from './problems/generator.js';
import { renderSvg, gtpVertex } from './board.js';
import { CATEGORIES, RANKS, TEMPLATES } from './problems/templates.js';
import { checkStones } from './problems/verify.js';
import { MiniBoard } from './problems/boardlogic.js';
import { looksLikeFoxUrl, foxUrlToSgf, fetchFoxGameList, fetchFoxSgf, parseFoxUrl } from './fox.js';
import { growthSvg } from './analysis/growth.js';
import { winrateSvg } from './analysis/winrate.js';
import { radarSvg } from './analysis/radar.js';
import { problemToSgf } from './problems/sgf-export.js';
import { ZhiziEngine } from './zhizi/engine.js';
import { fetchSocketToken } from './zhizi/rest.js';
import { buildArgs } from './zhizi/config.js';
import { validateProblemWithEngine, adjustedDifficulty, DIFFICULTY_LABELS, gtpToXY } from './problems/kata-validate.js';
import sharp from 'sharp';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8921);

initDb(process.env.DB_PATH || join(__dirname, '..', 'data', 'go-sensei.db'));

const app = Fastify({ logger: false });
await app.register(fastifyStatic, { root: join(__dirname, '..', 'web'), prefix: '/' });

const jobs = new Map();
let running = false;
const queue = [];

async function drainQueue() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  job.status = 'running';
  job.progress = { done: 0, total: 0, phase: 'connect' };
  const latest = [];
  const persist = (status = 'partial') => {
    const done = latest.filter((r) => r && r.no != null);
    if (!done.length) return null;
    const u = sessionUser(job.token);
    const game = u ? getGame(job.gameId, u.id) : null;
    if (!game) return null;
    const g = extractGame(game.sgf);
    const report = buildReport({ ...g, id: game.id, black: g.black, white: g.white, result: g.result, size: g.size, komi: g.komi }, done);
    report.savedAt = Date.now();
    job.report = report;
    job.latestMoves = done;
    // 仅「已保存到棋谱库」的棋谱落库；未保存的只存会话内存（刷新即消失）
    if (game.set_id != null) {
      saveMoves(game.id, done);
      saveReport(game.id, report);
      setGameStatus(game.id, status);
    }
    return { game, g, moves: done, report };
  };
  try {
    const user = sessionUser(job.token);
    const zz = getZhiziState(user.id);
    if (!zz || !zz.user_token) throw new Error('未登录智子：请先在「我的 / 智子」页用手机验证码登录');
    const game = getGame(job.gameId, user.id);
    const g = extractGame(game.sgf);
    const analysisP = analyzeGame({
      game: g,
      userToken: zz.user_token,
      tiers: job.tiers,
      continuous: job.continuous,
      maxMoves: job.maxMoves,
      timeoutMsPerMove: job.timeoutMs,
      maxBudgetYuan: job.maxBudgetYuan,
      gpuType: job.gpuType,
      onProgress: (p) => {
        job.progress = { ...p, phase: 'analyze' };
        // 首遍每 50 手生成一次初步报告（不等全盘跑完，数据随深入实时调整）
        if (p.pass === 1 && p.done % 50 === 0 && p.done < p.total) persist('partial');
      },
      onPass: () => persist('partial'),
      onZero: (info) => {
        const rec = {
          no: 0,
          visits: info.visits || 0,
          scoreLead: info.scoreLead ?? null,
          scoreMean: info.scoreMean ?? null,
          scoreStdev: info.scoreStdev ?? null,
          pv: (info.pv || []).slice(0, 10).join(' '),
          topMoves: JSON.stringify((info.candidates || []).slice(0, 10).map((c) => ({
            move: c.move, winrate: c.winrate, scoreLead: c.scoreLead, order: c.order,
            pv: (c.pv || []).slice(0, 6).join(' '), prior: c.prior ?? null, visits: c.visits ?? 0,
          }))),
        };
        job.moveZero = rec;
        if (game.set_id != null) upsertMoveZero(game.id, rec);
      },
      collector: latest,
      signal: job.signal.signal,
    });
    const focusP = livePositionLoop(job, g, latest);
    const moves = await analysisP;
    job.stopFocus = true;
    await focusP;
    const saved = persist('analyzed');
    let report = saved ? saved.report : null;
    // 失误手高精度复查（默认开启；每盘最多 5 手 × 200 visits）
    if (report && job.recheck !== false && report.mistakes.length > 0) {
      const targets = report.mistakes.slice(0, 5).map((mk) => {
        const m = moves.find((x) => x.no === mk.no);
        return m ? { no: m.no, color: m.color, x: m.x, y: m.y, pass: m.pass } : null;
      }).filter(Boolean);
      if (targets.length > 0) {
        job.progress = { done: 0, total: targets.length, phase: 'recheck' };
        const rechecks = await recheckMoves({
          game: g, userToken: zz.user_token, targetMoves: targets,
          gpuType: job.gpuType, maxVisits: 200, signal: job.signal.signal,
          onProgress: (p) => { job.progress = { ...p, phase: 'recheck' }; },
        });
        if (game.set_id != null) saveRechecks(game.id, rechecks);
        const vm = new Map(rechecks.map((r) => [r.no, r]));
        for (const m of moves) {
          const v = vm.get(m.no);
          if (v) {
            m.verifiedLoss = v.verifiedLoss;
            m.verifiedBest = v.bestVertex;
            m.verifiedPv = v.bestPv;
          }
        }
        report = buildReport({ ...g, id: game.id, black: g.black, white: g.white, result: g.result, size: g.size, komi: g.komi }, moves);
        report.savedAt = Date.now();
        job.progress = { done: targets.length, total: targets.length, phase: 'recheck' };
      }
    }
    if (game.set_id != null) {
      saveReport(game.id, report);
      setGameStatus(game.id, 'analyzed');
    }
    job.status = 'done';
    job.report = report;
  } catch (e) {
    // 停止/预算/错误：保留已完成各遍的数据
    const saved = job.replaced ? null : persist('partial');
    if (job.signal.signal.aborted) {
      job.status = 'stopped';
      job.error = '已手动停止（保留当前深度数据）';
      if (saved) setGameStatus(job.gameId, 'analyzed');
    } else {
      job.status = 'error';
      job.error = e.message || String(e);
    }
    // 停止时也对最新失误做复查
    // 手动停止时不做复查（立即结束）；预算/错误时才补做
    if (!job.signal.signal.aborted && saved && job.recheck !== false && saved.report && saved.report.mistakes.length > 0) {
      try {
        const u2 = sessionUser(job.token);
        const zz2 = getZhiziState(u2.id);
        const targets = saved.report.mistakes.slice(0, 5).map((mk) => {
          const m = saved.moves.find((x) => x.no === mk.no);
          return m ? { no: m.no, color: m.color, x: m.x, y: m.y, pass: m.pass } : null;
        }).filter(Boolean);
        if (targets.length && zz2 && zz2.user_token) {
          job.progress = { done: 0, total: targets.length, phase: 'recheck' };
          const rechecks = await recheckMoves({
            game: saved.g, userToken: zz2.user_token, targetMoves: targets,
            gpuType: job.gpuType, maxVisits: 200,
          });
          if (saved.game.set_id != null) saveRechecks(job.gameId, rechecks);
          const vm = new Map(rechecks.map((r) => [r.no, r]));
          for (const m of saved.moves) {
            const v = vm.get(m.no);
            if (v) { m.verifiedLoss = v.verifiedLoss; m.verifiedBest = v.bestVertex; m.verifiedPv = v.bestPv; }
          }
          const rep2 = buildReport({ ...saved.g, id: job.gameId, black: saved.g.black, white: saved.g.white, result: saved.g.result, size: saved.g.size, komi: saved.g.komi }, saved.moves);
          rep2.savedAt = Date.now();
          if (saved.game.set_id != null) saveReport(job.gameId, rep2);
          job.report = rep2;
        }
      } catch {}
    }
  } finally {
    running = false;
    drainQueue();
  }
}

function startJob({ token, gameId, tiers, continuous, maxMoves, timeoutMs, maxBudgetYuan, gpuType, recheck }) {
  const id = `${gameId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    id, token, gameId, tiers, continuous, maxMoves, timeoutMs, maxBudgetYuan, gpuType, recheck,
    status: 'queued', progress: { done: 0, total: 0 }, report: null, error: null,
    signal: new AbortController(),
  };
  jobs.set(id, job);
  queue.push(job);
  drainQueue();
  return job;
}

// 实时盘面会话：分析期间常驻一路引擎，永续分析当前视角，位置变化只用增量命令。
// 关键实测：桥接器在「分析进行中收到 play」时会自动停旧分析，play+kata-analyze
// 流水化（playLive 模式）后 29ms 内出新 info；因此绝不要显式 stop。
async function livePositionLoop(job, game, latest) {
  let engine = null;
  let boardIdx = 0;
  let mode = 'board';
  let trySnap = null;
  let lastViewSeq = 0;
  let curView = null;
  let curSeq = 0;
  let firstView = true;
  let analysisOn = false;   // 引擎是否正在分析（空命令视角时需手动启动）
  const connect = async () => {
    const user = sessionUser(job.token);
    const zz = getZhiziState(user.id);
    const { token, socketIOURL } = await fetchTokenRetry(zz.user_token, job.gpuType);
    engine = await new ZhiziEngine({ token, socketIOURL }).connect();
    await engine.syncPosition({ size: game.size, komi: normalizeKomi(game.komi), moves: [], setupB: game.setupB || [], setupW: game.setupW || [] });
    boardIdx = 0;
    mode = 'board';
    trySnap = null;
  };
  const boardStonesAt = (n) => {
    let mb = new MiniBoard(game.size, [...(game.setupB || []).map((s) => ({ ...s, c: 'B' })), ...(game.setupW || []).map((s) => ({ ...s, c: 'W' }))]);
    for (let i = 0; i < n && i < game.moves.length; i++) {
      const m = game.moves[i];
      if (!m.pass) {
        const r = mb.play(m.color, m.x, m.y);
        if (r.ok) mb = r.board;
      }
    }
    return mb.stones();
  };
  const sameStones = (a, b) => a.length === b.length && a.every((s) => b.some((p) => p.x === s.x && p.y === s.y && p.c === s.c));
  try {
    // 连接带重试（平台拥塞期间反复尝试，直到成功或任务结束）
    console.log('[live] 开始连接引擎…');
    while (!engine && !job.signal.signal.aborted && !job.stopFocus) {
      await connect().catch((e) => console.log('[live] 连接失败（8 秒后重试）:', e.message || e));
      if (!engine) await new Promise((r) => setTimeout(r, 8000));
    }
    if (!engine) return;
    console.log('[live] 引擎已连接，开始监听');
    let lastPush = 0;
    let candMap = new Map();
    engine.addInfoListener((info) => {
      if (info.move) {
        // 始终用最新一条 info 覆盖：order（当前排名）随持续计算不断变化，
        // 旧排名若按 visits 保留会导致选点排序滞后、看起来「固定不变」
        candMap.set(info.move, info);
      }
      if (info.order !== 0) return;
      const now = Date.now();
      if (now - lastPush < 300) return;
      lastPush = now;
      const cands = [...candMap.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      job.liveCandidates = { list: formatCands(cands, game.size), ts: now, latency: 0, seq: curSeq };
      const v = curView;
      if (v && v.kind === 'board' && boardIdx >= 1 && latest[boardIdx - 1]) {
        const no = boardIdx;
        const rec = { ...latest[no - 1] };
        rec.visits = info.visits;
        rec.scoreLead = info.scoreLead ?? null;
        rec.scoreMean = info.scoreMean ?? null;
        rec.scoreStdev = info.scoreStdev ?? null;
        rec.pv = (info.pv || []).slice(0, 10).join(' ');
        latest[no - 1] = rec;
        updateMoveView(job.gameId, no, rec);
      }
    });
    while (!job.signal.signal.aborted && !job.stopFocus) {
      await new Promise((r) => setTimeout(r, 100));
      const vs = job.liveViewSeq || 0;
      if (!vs || vs === lastViewSeq || !job.liveView) continue;
      lastViewSeq = vs;
      const view = job.liveView;
      console.log('[live] 视角 seq=' + vs, view.kind === 'board' ? 'move=' + view.move : 'try');
      const t0 = Date.now();
      try {
        let next = 'B';
        const cmds = [];
        const abs = [];   // 绝对重放（从空盘），回退时使用
        if (view.kind === 'board') {
          const N = Math.max(0, Math.min(Number(view.move || 0), game.moves.length));
          if (mode === 'try' && trySnap) {
            if (boardIdx != null) {
              const extra = trySnap.length - boardStonesAt(boardIdx).length;
              for (let i = 0; i < Math.max(0, extra); i++) cmds.push('undo');
            }
            trySnap = null;
            mode = 'board';
          }
          if (boardIdx == null) {
            cmds.push('clear_board');
            for (let i = 0; i < N; i++) {
              const mv = game.moves[i];
              cmds.push(`play ${mv.color} ${mv.pass ? 'pass' : gtpVertex(mv.x, mv.y, game.size)}`);
            }
            boardIdx = N;
          } else {
            while (boardIdx > N) { cmds.push('undo'); boardIdx--; }
            while (boardIdx < N) {
              const mv = game.moves[boardIdx];
              cmds.push(`play ${mv.color} ${mv.pass ? 'pass' : gtpVertex(mv.x, mv.y, game.size)}`);
              boardIdx++;
            }
          }
          for (let i = 0; i < N; i++) {
            const mv = game.moves[i];
            abs.push(`play ${mv.color} ${mv.pass ? 'pass' : gtpVertex(mv.x, mv.y, game.size)}`);
          }
          const nm = N < game.moves.length ? game.moves[N].color : null;
          next = nm ? nm : (N % 2 === 0 ? 'B' : 'W');
        } else {
          const stones = Array.isArray(view.stones) ? view.stones : [];
          next = view.next === 'W' ? 'W' : 'B';
          for (const s of stones) abs.push(`play ${s.c} ${gtpVertex(s.x, s.y, game.size)}`);
          if (mode === 'board') {
            if (!sameStones(stones, boardStonesAt(boardIdx))) {
              cmds.push('clear_board');
              for (const s of stones) cmds.push(`play ${s.c} ${gtpVertex(s.x, s.y, game.size)}`);
              boardIdx = null;
            }
            trySnap = stones.map((s) => ({ ...s }));
            mode = 'try';
          } else if (trySnap && stones.length === trySnap.length + 1) {
            const diff = stones.filter((s) => !trySnap.some((p) => p.x === s.x && p.y === s.y && p.c === s.c));
            if (diff.length === 1) {
              cmds.push(`play ${diff[0].c} ${gtpVertex(diff[0].x, diff[0].y, game.size)}`);
              trySnap = stones.map((s) => ({ ...s }));
            } else {
              cmds.push('clear_board');
              for (const s of stones) cmds.push(`play ${s.c} ${gtpVertex(s.x, s.y, game.size)}`);
              trySnap = stones.map((s) => ({ ...s }));
            }
          } else {
            cmds.push('clear_board');
            for (const s of stones) cmds.push(`play ${s.c} ${gtpVertex(s.x, s.y, game.size)}`);
            trySnap = stones.map((s) => ({ ...s }));
          }
        }
        // ---- 执行：快路径（流水 + 末条确认），失败则全量重同步（等待式，最可靠） ----
        const emitPipelined = () => {
          for (let i = 0; i + 1 < cmds.length; i++) engine.cmdNoWait(cmds[i]);
        };
        const lastCmd = cmds.length ? cmds[cmds.length - 1] : null;
        let confirmed = true;
        if (cmds.length === 0) {
          // 局面未变（就地试下/空盘/重复视角）：若分析未启动则启动
          if (!analysisOn) {
            console.log('[live] 空命令视角，启动分析 next=' + next);
            await engine.cmd(`kata-analyze ${next} 2`);
            analysisOn = true;
          }
        } else if (lastCmd === 'undo') {
          emitPipelined();
          await engine.undoLive(next).catch(() => { confirmed = false; });
          if (confirmed) analysisOn = true;
        } else if (lastCmd === 'clear_board') {
          emitPipelined();
          await engine.clearLive(next).catch(() => { confirmed = false; });
          if (confirmed) analysisOn = true;
        } else {
          emitPipelined();
          await engine.playLive(lastCmd, next).catch(() => { confirmed = false; });
          if (confirmed) analysisOn = true;
        }
        if (!confirmed) {
          // 回退：绝对重放（等待式命令，从空盘开始，不受相对增量影响）
          console.log('[live] 快路径失败，全量重同步');
          await engine.syncPosition({ size: game.size, komi: normalizeKomi(game.komi), moves: [], setupB: [], setupW: [] });
          for (const c of abs) await engine.cmd(c);
          await engine.cmd(`kata-analyze ${next} 2`);
          analysisOn = true;
          boardIdx = view.kind === 'board' ? Math.max(0, Math.min(Number(view.move || 0), game.moves.length)) : null;
        }
        // 位置确认后才打上新视角标记（避免旧位置候选混入新序号）
        curView = view;
        curSeq = vs;
        candMap.clear();
        job.liveViewLatency = Date.now() - t0;
      } catch (e) {
        console.log('[live] 失败:', e.message || e);
      }
    }
  } finally {
    if (engine) await engine.close().catch(() => {});
  }
}

function fail(status, msg) {
  const e = new Error(msg);
  e.statusCode = status;
  throw e;
}

// 候选列表转棋盘坐标（试下/焦点推荐共用）
function formatCands(cands, size) {
  if (!Array.isArray(cands)) return [];
  const tops = cands.slice(0, 10);
  const onlyMove = tops[0] && tops[1] && ((tops[0].winrate ?? 0) - (tops[1].winrate ?? 0)) * 100 >= 80;
  if (onlyMove) return [];
  return tops.map((c) => {
    const [x, y] = gtpToXY(c.move, size);
    return { x, y, winrate: c.winrate, order: c.order ?? 0 };
  }).filter((c) => c.x != null);
}
function requireUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const user = sessionUser(token);
  if (!user) return fail(401, '请先登录');
  return user;
}
function userFromReq(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : (req.query.auth || null);
  return sessionUser(token);
}

// ---------- 应用账号 ----------
app.post('/api/auth/register', async (req) => {
  const { username, password } = req.body || {};
  if (!username || !password || String(password).length < 6) return fail(400, '用户名与至少 6 位密码必填');
  const u = createUser(String(username), String(password));
  return { token: createSession(u.id), username: u.username };
});

app.post('/api/auth/login', async (req) => {
  const { username, password } = req.body || {};
  const u = getUser(String(username || ''));
  if (!u || !verifyPassword(String(password || ''), u.pass_salt, u.pass_hash)) return fail(401, '用户名或密码错误');
  return { token: createSession(u.id), username: u.username };
});

app.post('/api/auth/password', async (req) => {
  const user = requireUser(req);
  const { oldPassword, newPassword } = req.body || {};
  if (!oldPassword || !newPassword || String(newPassword).length < 6) return fail(400, '新密码至少 6 位');
  changePassword(user.id, String(oldPassword), String(newPassword));
  return { ok: true };
});

app.get('/api/me', async (req) => {
  const user = requireUser(req);
  return {
    username: user.username,
    theme: user.theme || 'light',
    boardStyle: user.board_style || 'classic',
    stats: userStats(user.id),
  };
});

app.put('/api/me/settings', async (req) => {
  const user = requireUser(req);
  const { theme, boardStyle } = req.body || {};
  if (theme != null && !['light', 'dark'].includes(theme)) return fail(400, '主题仅支持 light/dark');
  if (boardStyle != null && !['classic', 'bamboo', 'slate'].includes(boardStyle)) return fail(400, '棋盘样式无效');
  updateUserSettings(user.id, { theme, boardStyle });
  return { ok: true };
});

// ---------- 智子账号 ----------
app.post('/api/zhizi/send-code', async (req) => {
  const { phone } = req.body || {};
  if (!phone) return fail(400, '需要手机号');
  await sendCode({ phone: String(phone) });
  return { ok: true, msg: '验证码已发送（短信可能稍慢，注意查收）' };
});

app.post('/api/zhizi/confirm', async (req) => {
  const user = requireUser(req);
  const { phone, code } = req.body || {};
  if (!phone || !code) return fail(400, '需要手机号与验证码');
  const acct = await fastLogin({ phone: String(phone), verificationCode: String(code) });
  if (!acct || !acct.token) throw new Error('登录返回缺少 token');
  setZhiziToken(user.id, String(phone), acct.token);
  return { ok: true, account: { id: acct.id, phone: acct.phone, isMembership: acct.isMembership } };
});

app.get('/api/zhizi/status', async (req) => {
  const user = requireUser(req);
  const zz = getZhiziState(user.id);
  if (!zz || !zz.user_token) return { connected: false };
  try {
    const b = await zhiziBalance(zz.user_token);
    return {
      connected: true,
      phone: zz.phone,
      balance: {
        remainingBalance: b.remainingBalance ?? null,
        totalAmount: b.totalAmount ?? null,
        yesterdayConsumption: b.yesterdayConsumption ?? null,
      },
    };
  } catch (e) {
    return { connected: true, phone: zz.phone, balanceError: e.message };
  }
});

// ---------- 棋谱 ----------
app.post('/api/games/import', async (req) => {
  const user = requireUser(req);
  const { sgf, name } = req.body || {};
  if (!sgf || !String(sgf).trim()) return fail(400, '缺少 SGF 内容');
  let sgfText = String(sgf);
  let source = 'sgf';
  let chessid = null;
  if (looksLikeFoxUrl(sgfText)) {
    try {
      chessid = parseFoxUrl(sgfText)?.chessid || null;
      if (chessid) {
        const dup = getDb().prepare('SELECT id FROM games WHERE user_id = ? AND meta LIKE ?').get(user.id, `%${chessid}%`);
        if (dup) return { id: dup.id, duplicated: true, msg: '该棋谱已在你库中，跳过重复导入' };
      }
      sgfText = await foxUrlToSgf(sgfText);
      source = 'fox';
    } catch (e) {
      e.statusCode = 400;
      throw e;
    }
  }
  const g = extractGame(sgfText);
  const id = addGame(user.id, {
    name: name || `${g.black} vs ${g.white}`,
    sgf: sgfText,
    meta: { size: g.size, komi: g.komi, result: g.result, moves: g.moves.length, black: g.black, white: g.white, date: g.date, source, chessid },
  });
  const meta = JSON.parse(getDb().prepare('SELECT meta FROM games WHERE id = ?').get(id).meta);
  return { id, ...meta };
});

app.post('/api/games/import-fox', async (req) => {
  const user = requireUser(req);
  const { uid, limit = 5 } = req.body || {};
  if (!uid) return fail(400, '需要野狐 UID');
  const list = await fetchFoxGameList(String(uid), { limit: Math.max(1, Math.min(20, Number(limit))) });
  const existing = new Set();
  for (const g of listGames(user.id)) {
    const m = JSON.parse(g.meta || '{}');
    if (m.chessid) existing.add(String(m.chessid));
  }
  let imported = 0;
  const skipped = [];
  const failed = [];
  for (const item of list) {
    if (existing.has(item.chessid)) { skipped.push(item.chessid); continue; }
    try {
      const sgf = await fetchFoxSgf(item.chessid);
      const g = extractGame(sgf);
      addGame(user.id, {
        name: `${item.black} vs ${item.white}`,
        sgf,
        meta: { size: g.size, komi: g.komi, result: g.result, moves: g.moves.length, black: g.black, white: g.white, date: item.starttime, source: 'fox', chessid: item.chessid },
      });
      imported++;
    } catch (e) {
      failed.push(`${item.chessid}:${e.message}`);
    }
  }
  return { imported, skipped: skipped.length, failed };
});

app.get('/api/games', async (req) => {
  const user = requireUser(req);
  return listGames(user.id).map((g) => ({ ...g, meta: JSON.parse(g.meta || '{}') }));
});

// 棋谱库（与题目库同结构）
app.get('/api/game-sets', async (req) => {
  const user = requireUser(req);
  return { sets: listGameSets(user.id), defaultCount: getDb().prepare('SELECT COUNT(*) n FROM games WHERE user_id = ? AND set_id IS NULL').get(user.id).n };
});

app.post('/api/game-sets', async (req) => {
  const user = requireUser(req);
  const { name } = req.body || {};
  if (!name || !String(name).trim()) return fail(400, '棋谱库名称必填');
  const id = createGameSet(user.id, String(name).trim().slice(0, 30));
  return { id, name: String(name).trim() };
});

app.put('/api/games/:id', async (req) => {
  const user = requireUser(req);
  const { setId } = req.body || {};
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  updateGameSet(game.id, user.id, setId ?? null);
  return { ok: true };
});

app.delete('/api/games/:id', async (req) => {
  const user = requireUser(req);
  const n = deleteGame(Number(req.params.id), user.id);
  if (n === 0) return fail(404, '棋谱不存在或不属于你');
  // 中止该棋谱正在排队/运行的分析任务，立即释放队列
  for (const [jid, j] of jobs) {
    if (j.gameId === Number(req.params.id) && (j.status === 'queued' || j.status === 'running')) {
      j.signal.abort();
      const qi = queue.indexOf(j);
      if (qi >= 0) queue.splice(qi, 1);
      j.status = 'stopped';
      j.error = '棋谱已删除，任务自动中止';
    }
  }
  return { ok: true };
});

app.post('/api/games/:id/analyze', async (req) => {
  const user = requireUser(req);
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  // 同棋谱已有进行中任务：替换为新任务（清空旧数据重新计算）
  for (const j of jobs.values()) {
    if (j.gameId === game.id && (j.status === 'queued' || j.status === 'running')) {
      j.replaced = true;
      j.signal.abort();
      const qi = queue.indexOf(j);
      if (qi >= 0) queue.splice(qi, 1);
    }
  }
  clearAnalysis(game.id);
  const { mode = 'std', maxVisits = null, maxMoves = null, timeoutMs = 8000, maxBudgetYuan = null, gpuType = '1x', recheck = true } = req.body || {};
  // 多遍推进档位：快速=预览20+800；标准=+4500；深度=+8000 后持续加深（不设上限）
  const MODES = {
    fast: { tiers: [20, 800], continuous: false },
    std: { tiers: [20, 800, 4500], continuous: false },
    deep: { tiers: [20, 800, 4500, 8000], continuous: true },
  };
  const m = MODES[mode] || MODES.std;
  const tiers = maxVisits ? [20, Math.max(50, Number(maxVisits))] : m.tiers;
  const auth = req.headers.authorization || '';
  const job = startJob({
    token: auth.startsWith('Bearer ') ? auth.slice(7) : null,
    gameId: game.id,
    tiers,
    continuous: maxVisits ? false : m.continuous,
    maxMoves: maxMoves ? Math.max(1, Number(maxMoves)) : null,
    timeoutMs: Math.max(1000, Math.min(60000, Number(timeoutMs))),
    maxBudgetYuan: maxBudgetYuan ? Number(maxBudgetYuan) : null,
    gpuType,
    recheck: recheck !== false,
  });
  return { jobId: job.id };
});

app.get('/api/jobs/:id', async (req) => {
  const job = jobs.get(req.params.id);
  if (!job) return fail(404, '任务不存在');
  return { status: job.status, progress: job.progress, error: job.error, report: job.report, partial: !!job.partial, queuePos: queue.indexOf(job) };
});

// 焦点算力：告知服务端用户当前正在查看第几手（该手获得优先深析）
app.put('/api/jobs/:id/focus', async (req) => {
  const job = jobs.get(String(req.params.id));
  if (!job) return fail(404, '任务不存在');
  const { move } = req.body || {};
  const m = Math.max(0, Number(move) || 0);
  if (job.liveView && job.liveView.kind === 'board' && job.liveView.move === m) return { ok: true, unchanged: true };
  job.liveView = { kind: 'board', move: m };
  job.liveViewSeq = (job.liveViewSeq || 0) + 1;
  return { ok: true, move: m, seq: job.liveViewSeq };
});

// 试下盘面焦点：告知服务端试下局面（stones + 下一手方），实时返回推荐选点
app.put('/api/jobs/:id/try', async (req) => {
  const job = jobs.get(String(req.params.id));
  if (!job) return fail(404, '任务不存在');
  const { stones, next } = req.body || {};
  job.liveView = { kind: 'try', stones: Array.isArray(stones) ? stones : [], next: next === 'W' ? 'W' : 'B' };
  job.liveViewSeq = (job.liveViewSeq || 0) + 1;
  return { ok: true, seq: job.liveViewSeq };
});

app.get('/api/jobs/:id/try-candidates', async (req) => {
  const job = jobs.get(String(req.params.id));
  if (!job) return fail(404, '任务不存在');
  return {
    list: (job.liveCandidates && job.liveCandidates.list) || [],
    ts: (job.liveCandidates && job.liveCandidates.ts) || 0,
    latency: (job.liveCandidates && job.liveCandidates.latency) || 0,
    seq: (job.liveCandidates && job.liveCandidates.seq) || 0,
  };
});

app.post('/api/jobs/:id/stop', async (req) => {
  const job = jobs.get(req.params.id);
  if (!job) return fail(404, '任务不存在');
  if (job.status === 'queued' || job.status === 'running') {
    job.signal.abort();
    job.status = 'stopped';          // 立即标记：UI 下个轮询即显示已停止
    job.error = '已手动停止（保留当前深度数据）';
    return { ok: true };
  }
  return { ok: false, msg: '任务已结束' };
});

app.get('/api/games/:id/report', async (req) => {
  const user = requireUser(req);
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  // 未保存到棋谱库的棋谱：分析数据只存会话内存（刷新后消失，重新分析）
  for (const j of jobs.values()) {
    if (j.gameId === game.id && j.report) {
      return { status: j.status === 'done' ? 'analyzed' : 'partial', report: j.report, live: true };
    }
  }
  return { status: game.status, report: getReport(game.id) };
});

app.get('/api/games/:id/board.svg', async (req, reply) => {
  const user = userFromReq(req);
  if (!user) return fail(401, '请先登录');
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  const g = extractGame(game.sgf);
  const n = Math.max(0, Math.min(g.moves.length, Number(req.query.move ?? g.moves.length)));
  // 按围棋规则重放（含提子），保证盘面与真实对局一致
  let mb = new MiniBoard(g.size, [...g.setupB.map((s) => ({ ...s, c: 'B' })), ...g.setupW.map((s) => ({ ...s, c: 'W' }))]);
  for (let i = 0; i < n; i++) {
    const m = g.moves[i];
    if (!m.pass) {
      const r = mb.play(m.color, m.x, m.y);
      if (r.ok) mb = r.board;
    }
  }
  const stones = mb.stones();
  const last = n > 0 && !g.moves[n - 1].pass ? { x: g.moves[n - 1].x, y: g.moves[n - 1].y } : null;
  // 前 10 选覆盖（实时选点推荐）：取自该手分析结果，仅落在空点上
  let candidates = [];
  // 实时盘面会话优先：若用户正查看这手，直接用实时候选（含空盘第 0 手）
  let liveCands = null;
  for (const j of jobs.values()) {
    if (j.gameId === game.id && (j.status === 'running' || j.status === 'stopping') && j.liveView
        && j.liveView.kind === 'board' && j.liveView.move === n && j.liveCandidates
        && j.liveCandidates.seq === j.liveViewSeq
        && Date.now() - (j.liveCandidates.ts || 0) < 8000) {
      liveCands = j.liveCandidates.list;
      break;
    }
  }
  if (liveCands && liveCands.length) {
    const occupied = new Set(stones.map((s) => `${s.x},${s.y}`));
    candidates = liveCands
      .filter((c) => !occupied.has(`${c.x},${c.y}`))
      .map((c, i) => ({ x: c.x, y: c.y, winrate: c.winrate, order: i }));
  } else {
    // 数据库 → 会话内存（未保存棋谱库的棋谱）
    let topStr = null;
    const row = getDb().prepare('SELECT top_moves FROM moves WHERE game_id = ? AND move_no = ?').get(game.id, n);
    if (row && row.top_moves) topStr = row.top_moves;
    else {
      for (const j of jobs.values()) {
        if (j.gameId === game.id && j.latestMoves && j.latestMoves[n - 1]) {
          topStr = j.latestMoves[n - 1].topMoves;
          break;
        }
      }
      if (!topStr && n === 0) {
        // 空盘第 0 手：会话内存记录（未存库棋谱）
        for (const j of jobs.values()) {
          if (j.gameId === game.id && j.moveZero) {
            topStr = j.moveZero.topMoves;
            break;
          }
        }
      }
    }
    if (topStr) {
      const tops = filterCandidates(safeParse(topStr));
      const onlyMove = tops[0] && tops[1] && ((tops[0].winrate ?? 0) - (tops[1].winrate ?? 0)) * 100 >= 80;
      if (!onlyMove) {
        const occupied = new Set(stones.map((s) => `${s.x},${s.y}`));
        const filtered = tops.slice(0, 10).map((c) => {
          const [x, y] = gtpToXY(c.move, g.size);
          return { x, y, winrate: c.winrate };
        }).filter((c) => c.x != null && !occupied.has(`${c.x},${c.y}`));
        // 滤掉已落子点后重新编号：序号恒为 1..N
        candidates = filtered.map((c, i) => ({ ...c, order: i }));
      }
    }
  }
  const svg = renderSvg({
    size: g.size, stones, last, px: 560,
    caption: `第 ${n} 手 / 共 ${g.moves.length} 手`,
    theme: user.board_style || 'classic',
    stoneStyle: req.query.stone === 'convex' ? 'convex' : 'flat',
    candidates,
  });
  return reply.type('image/svg+xml').send(svg);
});

// 指定手数的盘面（供试下/编辑用）
app.get('/api/games/:id/stones', async (req) => {
  const user = userFromReq(req);
  if (!user) return fail(401, '请先登录');
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  const g = extractGame(game.sgf);
  const n = Math.max(0, Math.min(g.moves.length, Number(req.query.move ?? g.moves.length)));
  let mb = new MiniBoard(g.size, [...g.setupB.map((s) => ({ ...s, c: 'B' })), ...g.setupW.map((s) => ({ ...s, c: 'W' }))]);
  for (let i = 0; i < n; i++) {
    const m = g.moves[i];
    if (!m.pass) {
      const r = mb.play(m.color, m.x, m.y);
      if (r.ok) mb = r.board;
    }
  }
  const stones = mb.stones();
  const last = n > 0 && !g.moves[n - 1].pass ? { x: g.moves[n - 1].x, y: g.moves[n - 1].y } : null;
  return { size: g.size, stones, last, moveCount: n };
});

app.get('/api/growth.svg', async (req, reply) => {
  const user = userFromReq(req);
  if (!user) return fail(401, '请先登录');
  const rows = getDb().prepare(`
    SELECT g.id, g.created_at,
      AVG(CASE WHEN m.phase='opening' THEN m.points_lost END) AS open_loss,
      AVG(CASE WHEN m.phase='middlegame' THEN m.points_lost END) AS mid_loss,
      AVG(CASE WHEN m.phase='endgame' THEN m.points_lost END) AS end_loss
    FROM games g LEFT JOIN moves m ON m.game_id = g.id
    WHERE g.user_id = ? AND g.status IN ('analyzed','partial')
    GROUP BY g.id ORDER BY g.id`).all(user.id);
  const rows2 = rows.map((r) => ({ id: r.id, at: r.created_at, openLoss: r.open_loss, midLoss: r.mid_loss, endLoss: r.end_loss }));
  return reply.type('image/svg+xml').send(growthSvg(rows2));
});

app.get('/api/games/:id/winrate.svg', async (req, reply) => {
  const user = userFromReq(req);
  if (!user) return fail(401, '请先登录');
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  const rows = getDb().prepare('SELECT * FROM moves WHERE game_id = ? ORDER BY move_no').all(game.id);
  const moves = rows.map((m) => ({ ...m, no: m.move_no, scoreLead: m.score_lead, pointsLost: m.points_lost }));
  const rep = getReport(game.id);
  return reply.type('image/svg+xml').send(winrateSvg(moves, { threshold: rep ? rep.threshold : null }));
});

// 逐手数据（含前 10 候选），供回放面板与手数区间统计使用
app.get('/api/games/:id/moves', async (req) => {
  const user = userFromReq(req);
  if (!user) return fail(401, '请先登录');
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  let rows = getDb().prepare('SELECT * FROM moves WHERE game_id = ? ORDER BY move_no').all(game.id);
  if (rows.length === 0) {
    // 未保存棋谱库的棋谱：会话内存数据
    for (const j of jobs.values()) {
      if (j.gameId === game.id && j.latestMoves && j.latestMoves.length) {
        rows = j.latestMoves.map((m) => ({ move_no: m.no, color: m.color, vertex: m.vertex, phase: m.phase,
          points_lost: m.pointsLost, best_vertex: m.bestVertex, played_rank: m.playedRank,
          cand_count: m.candCount, score_stdev: m.scoreStdev, top_moves: m.topMoves,
          verified_loss: m.verifiedLoss, verified_best: m.verifiedBest }));
        break;
      }
    }
  }
  return rows.map((m) => ({
    no: m.move_no, color: m.color, vertex: m.vertex, phase: m.phase,
    pointsLost: m.points_lost, bestVertex: m.best_vertex, playedRank: m.played_rank,
    candCount: m.cand_count, scoreStdev: m.score_stdev,
    topMoves: m.top_moves ? filterCandidates(safeParse(m.top_moves)) : null,
    verifiedLoss: m.verified_loss, verifiedBest: m.verified_best,
  }));
});

// 黑白双方数据表（支持手数区间）
app.get('/api/games/:id/table', async (req) => {
  const user = userFromReq(req);
  if (!user) return fail(401, '请先登录');
  const game = getGame(Number(req.params.id), user.id);
  if (!game) return fail(404, '棋谱不存在');
  const from = Math.max(1, Number(req.query.from) || 1);
  const to = Math.min(9999, Number(req.query.to) || 9999);
  let rows = getDb().prepare('SELECT * FROM moves WHERE game_id = ? ORDER BY move_no').all(game.id);
  if (rows.length === 0) {
    for (const j of jobs.values()) {
      if (j.gameId === game.id && j.latestMoves && j.latestMoves.length) {
        rows = j.latestMoves.map((m) => ({ move_no: m.no, color: m.color, vertex: m.vertex, phase: m.phase,
          points_lost: m.pointsLost, best_vertex: m.bestVertex, played_rank: m.playedRank,
          cand_count: m.candCount, score_stdev: m.scoreStdev, top_moves: m.topMoves }));
        break;
      }
    }
  }
  const inRange = rows.filter((m) => m.move_no >= from && m.move_no <= to)
    .map((m) => ({ ...m, no: m.move_no, color: m.color, vertex: m.vertex, phase: m.phase,
      pointsLost: m.points_lost, bestVertex: m.best_vertex, playedRank: m.played_rank, candCount: m.cand_count, scoreStdev: m.score_stdev,
      topMoves: m.top_moves }));
  annotateGoodMoves(inRange);
  return {
    from, to,
    black: playerMetrics(inRange.filter((m) => m.color === 'B')),
    white: playerMetrics(inRange.filter((m) => m.color === 'W')),
  };
});

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

// 推荐选点过滤（社区通行做法）：策略先验极低（不合棋理）或探索不足（visits<3）的候选剔除；
// 保留前三顺位候选兜底（KataGo 排序本身有信息量）
function filterCandidates(tops) {
  if (!Array.isArray(tops)) return [];
  return tops
    .filter((c, i) => (c.visits ?? 0) >= 3 && ((c.prior == null || c.prior >= 0.005) || i <= 2))
    .slice(0, 10);
}

// 六维雷达（0-10；棋谱不足或未做题的维度标「待积累」）
app.get('/api/me/radar.svg', async (req, reply) => {
  const user = userFromReq(req);
  if (!user) return fail(401, '请先登录');
  const db = getDb();
  const phase = db.prepare(`
    SELECT AVG(CASE WHEN m.phase='opening' THEN m.points_lost END) o,
           AVG(CASE WHEN m.phase='middlegame' THEN m.points_lost END) m,
           AVG(CASE WHEN m.phase='endgame' THEN m.points_lost END) e
    FROM games g JOIN moves m ON m.game_id = g.id
    WHERE g.user_id = ? AND g.status IN ('analyzed','partial')`).get(user.id) || {};
  const rated = db.prepare(`
    SELECT p.category, AVG(r.score) s, COUNT(*) n
    FROM ratings r JOIN problems p ON p.id = r.problem_id
    WHERE r.user_id = ? GROUP BY p.category`).all(user.id);
  const byCat = {};
  for (const r of rated) byCat[r.category] = r;
  const lossScore = (v) => (v == null ? null : Math.max(0, Math.min(10, 10 - v)));
  const rateScore = (r) => (r ? Math.max(0, Math.min(10, (r.s - 1) * 2.5)) : null);
  const analyzed = db.prepare("SELECT COUNT(*) n FROM games WHERE user_id = ? AND status IN ('analyzed','partial')").get(user.id).n;
  const dims = [
    { name: '布局', score: lossScore(phase.o), note: analyzed < 3 ? '棋谱不足' : '' },
    { name: '战斗', score: lossScore(phase.m), note: analyzed < 3 ? '棋谱不足' : '' },
    { name: '对杀', score: rateScore(byCat.capture), note: byCat.capture ? '' : '做题解锁' },
    { name: '死活', score: rateScore(byCat['life-death']), note: byCat['life-death'] ? '' : '做题解锁' },
    { name: '计算', score: null, note: '待积累' },
    { name: '官子', score: lossScore(phase.e), note: analyzed < 3 ? '棋谱不足' : '' },
  ];
  return reply.type('image/svg+xml').send(radarSvg(dims));
});

// ---------- 题目 ----------
app.get('/api/problems/categories', async () => CATEGORIES.map((c) => ({
  ...c,
  children: c.children.map((s) => ({ ...s, count: TEMPLATES.filter((t) => t.sub === s.id).length })),
})));
app.get('/api/problems/ranks', async () => RANKS);

app.post('/api/problems/generate', async (req) => {
  const { category = null, subs = null, difficultyRank = null, count = 3, save = false, setId = null } = req.body || {};
  const n = Math.max(1, Math.min(20, Number(count)));
  const items = generateProblems({ category, subs: Array.isArray(subs) ? subs : null, difficultyRank, count: n });
  const saved = [];
  if (save) {
    const user = requireUser(req);
    for (const it of items) {
      const sc = checkStones(it.stones, it.size);
      if (!sc.ok) continue;
      saved.push(addProblem({ ...it, userId: user.id, setId: setId || null }));
    }
  }
  const slim = items.map((it) => ({
    templateId: it.templateId, technique: it.technique, category: it.category, sub: it.sub,
    name: it.name, mover: it.mover, size: it.size, problemSvg: it.problemSvg, answerSvg: it.answerSvg,
    note: it.note, selfcheck: it.selfcheck, difficulty: it.difficulty, rank: it.rank,
    stones: it.stones, solution: it.solution,
    autoValidate: it.autoValidate,
  }));
  return { items: slim, saved };
});

app.post('/api/problems/:id/rate', async (req) => {
  const user = requireUser(req);
  const { score } = req.body || {};
  rateProblem(Number(req.params.id), user.id, Math.max(1, Math.min(5, Number(score))));
  return { ok: true };
});

// 修改题目档位/备注（题库绑定用户 id）
app.put('/api/problems/:id', async (req) => {
  const user = requireUser(req);
  const { rank, note, name, mover, stones, solution, setId } = req.body || {};
  if (rank != null && !RANKS.includes(rank)) return fail(400, '档位无效（15k–6d）');
  if (stones != null) {
    const sc = checkStones(stones, 19);
    if (!sc.ok) return fail(400, '摆子异常：' + sc.why);
  }
  updateProblemMeta(Number(req.params.id), user.id, { rank, note, name, mover, stones, solution, setId });
  return { ok: true };
});

// 创建自定义题目（编辑后保存）
app.post('/api/problems', async (req) => {
  const user = requireUser(req);
  const { name, mover, stones, solution, rank, note, setId, category, sub } = req.body || {};
  if (!stones || !Array.isArray(stones) || stones.length === 0) return fail(400, '需要棋子数据');
  const sc = checkStones(stones, 19);
  if (!sc.ok) return fail(400, '摆子异常：' + sc.why);
  const id = addProblem({
    technique: category || 'custom', name: name || '自定义题目', mover: mover || 'B',
    size: 19, stones, solution: solution || [], note: note || '', rank: rank || null,
    userId: user.id, category: category || 'custom', sub: sub || 'custom', setId: setId || null,
  });
  return { id };
});

app.delete('/api/problems/:id', async (req) => {
  const user = requireUser(req);
  const n = deleteProblem(Number(req.params.id), user.id);
  if (n === 0) return fail(404, '题目不存在或不属于你');
  return { ok: true };
});

app.get('/api/problems/library', async (req) => {
  const user = userFromReq(req);
  const setId = req.query.setId != null && req.query.setId !== '' ? Number(req.query.setId) : null;
  const rows = listProblems({ userId: user ? user.id : null, setId: setId == null ? undefined : setId });
  return rows.map((p) => ({
    id: p.id, technique: p.technique, category: p.category, sub: p.sub, name: p.name, mover: p.mover,
    rating_sum: p.rating_sum, rating_count: p.rating_count, difficulty: p.difficulty,
    validated: p.validated, rank: p.rank, note: p.note, mine: p.user_id === (user ? user.id : null),
  }));
});

app.get('/api/problems/:id/data', async (req) => {
  const p = getDb().prepare('SELECT * FROM problems WHERE id = ?').get(Number(req.params.id));
  if (!p) return fail(404, '题目不存在');
  return {
    id: p.id, name: p.name, mover: p.mover, size: p.board_size, rank: p.rank, note: p.note,
    category: p.category, sub: p.sub, setId: p.set_id,
    stones: JSON.parse(p.stones), solution: JSON.parse(p.solution),
  };
});

// 题库（多题库）
app.get('/api/sets', async (req) => {
  const user = requireUser(req);
  return { sets: listSets(user.id), defaultCount: getDb().prepare('SELECT COUNT(*) n FROM problems WHERE user_id = ? AND set_id IS NULL').get(user.id).n };
});

app.post('/api/sets', async (req) => {
  const user = requireUser(req);
  const { name } = req.body || {};
  if (!name || !String(name).trim()) return fail(400, '题库名称必填');
  const id = createSet(user.id, String(name).trim().slice(0, 30));
  return { id, name: String(name).trim() };
});

app.get('/api/problems/:id/svg', async (req, reply) => {
  const p = getDb().prepare('SELECT * FROM problems WHERE id = ?').get(Number(req.params.id));
  if (!p) return fail(404, '题目不存在');
  const stones = JSON.parse(p.stones);
  const solution = JSON.parse(p.solution);
  const withAnswer = req.query.answer === '1';
  let ss = stones;
  const labels = [];
  if (withAnswer) {
    ss = [...stones];
    for (let i = 0; i < solution.length; i++) {
      ss.push(solution[i]);
      labels.push({ x: solution[i].x, y: solution[i].y, c: solution[i].c, text: String(i + 1) });
    }
  }
  const svg = renderSvg({
    size: p.board_size, stones: ss, labels, crop: true,
    caption: `${withAnswer ? p.name + ' · 解答' : p.name + ' · ' + (p.mover === 'B' ? '黑先' : '白先')}${p.rank ? ' · ' + p.rank : ''}`,
    theme: req.query.theme === 'bamboo' ? 'bamboo' : req.query.theme === 'slate' ? 'slate' : 'classic',
  });
  return reply.type('image/svg+xml').send(svg);
});

app.get('/api/problems/:id.sgf', async (req, reply) => {
  const p = getDb().prepare('SELECT * FROM problems WHERE id = ?').get(Number(req.params.id));
  if (!p) return fail(404, '题目不存在');
  const sgf = problemToSgf({
    size: p.board_size,
    stones: JSON.parse(p.stones),
    solution: JSON.parse(p.solution),
    mover: p.mover,
    name: p.name,
    note: p.note,
  });
  return reply.type('application/x-go-sgf').header('Content-Disposition', `attachment; filename="go-sensei-${p.id}.sgf"`).send(sgf);
});

app.get('/api/problems/:id.png', async (req, reply) => {
  const p = getDb().prepare('SELECT * FROM problems WHERE id = ?').get(Number(req.params.id));
  if (!p) return fail(404, '题目不存在');
  const stones = JSON.parse(p.stones);
  const withAnswer = req.query.answer === '1';
  let ss = stones;
  const labels = [];
  if (withAnswer) {
    const solution = JSON.parse(p.solution);
    ss = [...stones];
    for (let i = 0; i < solution.length; i++) {
      ss.push(solution[i]);
      labels.push({ x: solution[i].x, y: solution[i].y, c: solution[i].c, text: String(i + 1) });
    }
  }
  const svg = renderSvg({ size: p.board_size, stones: ss, labels, crop: true, caption: `${p.name}${withAnswer ? ' · 解答' : ''}` });
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return reply.type('image/png').header('Content-Disposition', `attachment; filename="go-sensei-${p.id}${withAnswer ? '-answer' : ''}.png"`).send(png);
});

// 智子校验题目
app.post('/api/problems/validate', async (req) => {
  const user = requireUser(req);
  const zz = getZhiziState(user.id);
  if (!zz || !zz.user_token) return fail(400, '未登录智子：请先在「我的 / 智子」页登录');
  const { problemId } = req.body || {};
  const p = getDb().prepare('SELECT * FROM problems WHERE id = ?').get(Number(problemId));
  if (!p) return fail(404, '题目不存在');
  const { token: socketToken, socketIOURL } = await fetchSocketToken(zz.user_token, buildArgs({ gpuType: '1x' }));
  const engine = await new ZhiziEngine({ token: socketToken, socketIOURL }).connect();
  try {
    const r = await validateProblemWithEngine(engine, {
      size: p.board_size,
      stones: JSON.parse(p.stones),
      mover: p.mover,
      solution: JSON.parse(p.solution),
    }, { maxVisits: 300 });
    if (r.ok) {
      const diff = adjustedDifficulty(p.difficulty ?? 3, r.marginPts ?? 10, r.visits ?? 300);
      r.difficulty = diff;
      r.difficultyLabel = DIFFICULTY_LABELS[diff];
      getDb().prepare('UPDATE problems SET validated = 1, difficulty = ? WHERE id = ?').run(diff, p.id);
    }
    return r;
  } finally {
    await engine.close();
  }
});

app.get('/api/health', async () => ({ ok: true, version: '0.2.0' }));

app.setErrorHandler((err, req, reply) => {
  const status = err.statusCode || 500;
  if (status >= 500) console.error('[server]', err.message);
  reply.status(status).send({ error: err.message || '服务错误' });
});

export function startServer() {
  return app.listen({ port: PORT, host: '0.0.0.0' }).then(() => {
    console.log(`go-sensei 已启动 (build v20): http://127.0.0.1:${PORT} pid=${process.pid}`);
  });
}
export function stopServer() {
  return app.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer();
}
