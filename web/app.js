import { createBoard, GoRules } from './board-ui.js';

const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('gs_token') || '';
let curGame = null, curMove = 0, totalMoves = 0;
let jobId = null;
let meTheme = 'light', meBoard = 'classic', meStone = 'flat';
let gamePage = 0, gameListCache = [];
let categories = [], ranks = [], selectedSubs = [];
let moveData = [];        // 逐手数据（含前10候选）
let curGameMeta = null;
let lastGenItems = [];
let curSetId = null;
let edMode = null, edBoard = null, edColor = 'B';
let tryBoard = null, tryColor = 'B';
let tryEntryMove = 0;
let tryRules = null;
let lastReportSavedAt = 0;
let gameSets = [];
let gsTarget = null;

async function api(path, opts = {}) {
  const headers = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// ---------- 导航 ----------
document.querySelectorAll('#tabs button').forEach((b) => {
  b.onclick = () => switchTab(b.dataset.tab);
});
function switchTab(name) {
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.id === 'tab-' + name));
  if (name === 'problems') { refreshLibrary(); loadSets(); }
  if (name === 'me') { refreshMe(); refreshZhizi(); refreshGrowth(); refreshRadar(); }
  if (name === 'analyze') refreshGames();
}

// ---------- 账号 ----------
function applyTheme() {
  document.body.classList.toggle('dark', meTheme === 'dark');
}
function authUI() {
  const u = localStorage.getItem('gs_user') || '';
  $('who').textContent = token ? ('已登录：' + u) : '未登录';
  $('authCard').classList.toggle('hidden', !!token);
  $('profileCard').classList.toggle('hidden', !token);
  $('settingsCard').classList.toggle('hidden', !token);
}
$('btnRegister').onclick = async () => {
  try {
    const r = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }) });
    token = r.token; localStorage.setItem('gs_token', token); localStorage.setItem('gs_user', r.username);
    authUI(); switchTab('me'); alert('注册成功，已登录');
  } catch (e) { alert(e.message); }
};
$('btnLogin').onclick = async () => {
  try {
    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }) });
    token = r.token; localStorage.setItem('gs_token', token); localStorage.setItem('gs_user', r.username);
    authUI(); switchTab('me'); alert('登录成功');
  } catch (e) { alert(e.message); }
};
$('btnLogout').onclick = () => {
  token = ''; localStorage.removeItem('gs_token'); localStorage.removeItem('gs_user');
  curGame = null; $('boardCard').classList.add('hidden'); $('reportCard').classList.add('hidden');
  $('gameList').innerHTML = '';
  authUI(); alert('已退出');
};
$('btnChangePass').onclick = async () => {
  try {
    await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ oldPassword: $('oldPass').value, newPassword: $('newPass').value }) });
    $('oldPass').value = ''; $('newPass').value = '';
    alert('密码已修改');
  } catch (e) { alert(e.message); }
};

async function refreshMe() {
  if (!token) return;
  try {
    const me = await api('/api/me');
    meTheme = me.theme || 'light'; meBoard = me.boardStyle || 'classic';
    applyTheme();
    $('themeSel').value = meTheme; $('boardStyleSel').value = meBoard; $('stoneStyleSel').value = meStone;
    $('meName').textContent = me.username;
    const s = me.stats;
    $('meStats').innerHTML = `
      <div class="stat"><b>${s.games}</b><span>棋谱</span></div>
      <div class="stat"><b>${s.analyzed}</b><span>已分析</span></div>
      <div class="stat"><b>${s.problems}</b><span>题目</span></div>
      <div class="stat"><b>${s.rated}</b><span>已评级</span></div>`;
    try {
      const sets = await api('/api/sets');
      $('meSets').innerHTML = '<span class="muted">题库：默认 ' + sets.defaultCount + ' 题' + sets.sets.map((x) => ' ｜ ' + x.name + ' ' + x.cnt + ' 题').join('') + '</span>';
    } catch (e) {}
  } catch (e) {}
}
$('themeSel').onchange = () => saveSettings();
$('boardStyleSel').onchange = () => saveSettings();
$('stoneStyleSel').onchange = () => { meStone = $('stoneStyleSel').value; saveSettings(false); refreshBoard(); };
async function saveSettings(alertOnErr = true) {
  try {
    meTheme = $('themeSel').value; meBoard = $('boardStyleSel').value;
    await api('/api/me/settings', { method: 'PUT', body: JSON.stringify({ theme: meTheme, boardStyle: meBoard }) });
    applyTheme();
    refreshBoard();
  } catch (e) { if (alertOnErr) alert(e.message); }
}
function refreshBoard() {
  if (curGame) showBoard();
}

// ---------- 智子 ----------
$('btnSendCode').onclick = async () => {
  try {
    if (!token) { alert('请先登录本应用'); return; }
    const r = await api('/api/zhizi/send-code', { method: 'POST', body: JSON.stringify({ phone: $('phone').value.trim() }) });
    alert(r.msg || '已发送');
  } catch (e) { alert(e.message); }
};
$('btnZhiziLogin').onclick = async () => {
  try {
    const r = await api('/api/zhizi/confirm', { method: 'POST', body: JSON.stringify({ phone: $('phone').value.trim(), code: $('code').value.trim() }) });
    alert('智子登录成功'); refreshZhizi();
  } catch (e) { alert(e.message); }
};
async function refreshZhizi() {
  if (!token) { $('zhiziStatus').textContent = '请先登录本应用账号'; return; }
  try {
    const s = await api('/api/zhizi/status');
    $('zhiziStatus').textContent = s.connected
      ? `已接入：${s.phone}｜余额 ¥${s.balance ? s.balance.remainingBalance : '…'}`
      + (s.balanceError ? '（余额读取失败）' : '')
      : '未登录智子（分析棋谱 / 校验题目前需要）';
  } catch (e) { $('zhiziStatus').textContent = '状态读取失败'; }
}

// ---------- 成长曲线 & 雷达 ----------
async function refreshGrowth() {
  if (!token) return;
  try {
    const me = await api('/api/me');
    const n = me.stats.analyzed;
    const need = 10;
    $('growthHint').textContent = n >= need
      ? `已分析 ${n} 盘，成长曲线已解锁。`
      : `已分析 ${n} 盘，分析满 ${need} 盘解锁完整成长曲线（当前可预览已有数据）。`;
    $('growthImg').src = '/api/growth.svg?auth=' + encodeURIComponent(token);
  } catch (e) {}
}
async function refreshRadar() {
  if (!token) return;
  $('radarImg').src = '/api/me/radar.svg?auth=' + encodeURIComponent(token);
}

// ---------- 棋谱 ----------
$('btnImport').onclick = async () => {
  try {
    if (!token) { alert('请先登录'); return; }
    const file = $('sgfFile').files[0];
    let sgf = $('sgfText').value;
    if (file) sgf = await file.text();
    if (!sgf.trim()) { alert('请先粘贴 SGF 或选择文件'); return; }
    const g = await api('/api/games/import', { method: 'POST', body: JSON.stringify({ sgf }) });
    alert(`导入成功：${g.black} vs ${g.white}（${g.moves} 手）`);
    $('sgfText').value = ''; refreshGames();
  } catch (e) { alert(e.message); }
};
$('btnFoxBatch').onclick = async () => {
  try {
    if (!token) { alert('请先登录'); return; }
    const uid = $('foxUid').value.trim();
    if (!uid) { alert('请输入野狐 UID'); return; }
    const r = await api('/api/games/import-fox', { method: 'POST', body: JSON.stringify({ uid, limit: 5 }) });
    alert(`批量导入：新增 ${r.imported}，跳过 ${r.skipped}，失败 ${r.failed.length}` + (r.failed.length ? '｜' + r.failed[0] : ''));
    refreshGames();
  } catch (e) { alert(e.message); }
};

const PAGE_SIZE = 10;
async function refreshGames() {
  if (!token) return;
  try {
    gameListCache = await api('/api/games');
    if (gameSets.length === 0) await loadGameSets();
    renderGamePage();
    $('gameCount').textContent = `（共 ${gameListCache.length} 盘）`;
  } catch (e) {}
}
function renderGamePage() {
  const pages = Math.max(1, Math.ceil(gameListCache.length / PAGE_SIZE));
  gamePage = Math.min(gamePage, pages - 1);
  const statusText = { imported: '已导入', analyzed: '已分析', partial: '部分分析' };
  const slice = gameListCache.slice(gamePage * PAGE_SIZE, (gamePage + 1) * PAGE_SIZE);
  const setName = (sid) => {
    const s = gameSets.find((x) => x.id === sid);
    return s ? s.name : '';
  };
  $('gameList').innerHTML = slice.map((g) => {
    const m = g.meta || {};
    const sname = g.set_id ? setName(g.set_id) : '';
    return `<div class="gswipe ${g.id === curGame ? 'open' : ''}" data-id="${g.id}">
      <div class="gactions">
        <button class="gsave" data-id="${g.id}">保存</button>
        <button class="gdel danger" data-id="${g.id}">删除</button>
      </div>
      <div class="gmain ${g.id === curGame ? 'open' : ''}">
        <div class="gameitem">
          <span style="flex:1;min-width:0"><b>${g.name || '棋谱'}</b><br><span class="muted">${m.black} vs ${m.white} · ${m.moves} 手 · ${statusText[g.status] || g.status}${sname ? ' · ' + sname : ''}</span></span>
          <button class="openBtn" data-id="${g.id}">打开</button>
        </div>
      </div>
    </div>`;
  }).join('') || '<p class="muted">暂无棋谱，先在上方导入。</p>';
  document.querySelectorAll('.openBtn').forEach((b) => b.onclick = () => openGame(Number(b.dataset.id)));
  document.querySelectorAll('.gsave').forEach((b) => b.onclick = (e) => { e.stopPropagation(); openGameSetModal(Number(b.dataset.id)); });
  document.querySelectorAll('.gdel').forEach((b) => b.onclick = async (e) => {
    e.stopPropagation();
    const id = Number(b.dataset.id);
    if (!confirm('确定删除这盘棋谱（含分析数据）？')) return;
    try {
      await api(`/api/games/${id}`, { method: 'DELETE' });
      if (curGame === id) { curGame = null; $('boardCard').classList.add('hidden'); $('reportCard').classList.add('hidden'); }
      refreshGames();
    } catch (err) { alert(err.message); }
  });
  document.querySelectorAll('.gswipe').forEach((w) => attachSwipe(w));
  $('gamePager').innerHTML = pages > 1
    ? `<button id="pgPrev">上一页</button><span class="muted">${gamePage + 1}/${pages}</span><button id="pgNext">下一页</button>`
    : '';
  const pgPrev = $('pgPrev'), pgNext = $('pgNext');
  if (pgPrev) pgPrev.onclick = () => { gamePage--; renderGamePage(); };
  if (pgNext) pgNext.onclick = () => { gamePage++; renderGamePage(); };
}

function attachSwipe(w) {
  let startX = 0, base = 0, dragging = false;
  const main = w.querySelector('.gmain');
  w.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    startX = e.clientX;
    base = w.classList.contains('open') ? -124 : 0;
    dragging = true;
  });
  w.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = Math.max(-130, Math.min(30, e.clientX - startX + base));
    main.style.transform = `translateX(${dx}px)`;
  });
  w.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    const dx = e.clientX - startX + base;
    const open = dx < -50;
    w.classList.toggle('open', open);
    main.style.transform = '';
  });
}

// ---------- 棋谱库（保存/新建）----------
async function openGameSetModal(gameId) {
  gsTarget = gameId;
  const r = await api('/api/game-sets');
  gameSets = r.sets;
  $('gsSetSel').innerHTML = '<option value="">默认棋谱库（' + r.defaultCount + ' 盘）</option>'
    + r.sets.map((s) => `<option value="${s.id}">${s.name}（${s.cnt} 盘）</option>`).join('');
  $('gsNewName').value = '';
  $('gameSetModal').classList.remove('hidden');
}
$('gsCancel').onclick = () => { $('gameSetModal').classList.add('hidden'); };
$('gsNew').onclick = async () => {
  const name = $('gsNewName').value.trim();
  if (!name) { alert('请输入棋谱库名称'); return; }
  try {
    const r = await api('/api/game-sets', { method: 'POST', body: JSON.stringify({ name }) });
    $('gsNewName').value = '';
    await openGameSetModal(gsTarget);
    $('gsSetSel').value = String(r.id);
  } catch (e) { alert(e.message); }
};
$('gsSave').onclick = async () => {
  if (gsTarget == null) return;
  try {
    await api(`/api/games/${gsTarget}`, { method: 'PUT', body: JSON.stringify({ setId: $('gsSetSel').value ? Number($('gsSetSel').value) : null }) });
    $('gameSetModal').classList.add('hidden');
    await loadGameSets();
    refreshGames();
  } catch (e) { alert(e.message); }
};
async function loadGameSets() {
  if (!token) return;
  try {
    const r = await api('/api/game-sets');
    gameSets = r.sets;
  } catch (e) {}
}

async function openGame(id) {
  try {
    const r = await api(`/api/games/${id}/report`);
    curGame = id;
    const list = await api('/api/games');
    const meta = (list.find((g) => g.id === id) || {}).meta || {};
    curGameMeta = meta;
    totalMoves = meta.moves || 0;
    curMove = 0;
    jobId = null;
    setAnalyzeBtn(false);
    $('boardCard').classList.remove('hidden');
    $('reportCard').classList.remove('hidden');
    $('boardTitle').textContent = `${meta.black} vs ${meta.white} · ${meta.result || '无结果'}`;
    if (r.report) renderReport(r.report, r.status);
    else $('reportBody').innerHTML = '<p class="muted">尚未分析。点击上方「开始分析」调用智子 KataGo 逐手分析（按 GPU 时长计费）。</p>';
    showBoard();
    try {
      moveData = await api(`/api/games/${id}/moves`);
    } catch (e) { moveData = []; }
    updateCandidatesPanel();
    renderGamePage();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) { alert(e.message); }
}

function showBoard() {
  if (!curGame) return;
  $('boardImg').src = `/api/games/${curGame}/board.svg?move=${curMove}&auth=${encodeURIComponent(token)}&stone=${meStone}`;
  $('moveInfo').textContent = `第 ${curMove} / ${totalMoves} 手`;
  updateCandidatesPanel();
  if (jobId && !tryBoard) pushFocus();
}
// 焦点算力：切换手数时告知服务端当前盘面，优先深析该手
function pushFocus() {
  if (!jobId) return;
  api(`/api/jobs/${jobId}/focus`, { method: 'PUT', body: JSON.stringify({ move: curMove }) }).catch(() => {});
}
// 试下模式中导航：先结束试下回到原盘面，再前进后退
$('btnFirst').onclick = () => { endTry(); curMove = 0; showBoard(); pushFocus(); };
$('btnPrev').onclick = () => { endTry(); curMove = Math.max(0, curMove - 1); showBoard(); pushFocus(); };
$('btnNext').onclick = () => { endTry(); curMove = Math.min(totalMoves, curMove + 1); showBoard(); pushFocus(); };
$('btnLast').onclick = () => { endTry(); curMove = totalMoves; showBoard(); pushFocus(); };

// ---------- 试下模式：点击盘面立即落子 ----------
let tryPollGen = 0;
$('boardImg').onclick = (e) => {
  if (!curGame || tryBoard) return;
  const rect = $('boardImg').getBoundingClientRect();
  const gx = Math.round((e.clientX - rect.left) / rect.width * 19 - 0.5);
  const gy = Math.round((e.clientY - rect.top) / rect.height * 19 - 0.5);
  if (gx < 0 || gy < 0 || gx > 18 || gy > 18) return;
  enterTryAt(gx, gy);   // 点击即落子（进入试下 + 第一步一次完成）
};
async function enterTryAt(gx, gy) {
  if (!curGame) return;
  try {
    tryEntryMove = curMove;
    const pos = await api(`/api/games/${curGame}/stones?move=${curMove}`);
    tryColor = pos.moveCount % 2 === 0 ? 'B' : 'W';   // 跟随实际轮次
    tryRules = new GoRules(pos.size, pos.stones);
    $('boardImg').classList.add('hidden');
    $('tryBar').classList.remove('hidden');
    const div = document.createElement('div');
    div.id = 'tryBoardDiv';
    $('boardWrap').appendChild(div);
    tryBoard = createBoard(div, {
      size: pos.size, stones: pos.stones, last: pos.last, theme: meBoard, crop: false,
      onPlace: placeTry,
    });
    $('tryHint').textContent = '轮到' + (tryColor === 'B' ? '黑方' : '白方');
    placeTry(gx, gy);
  } catch (e) { alert(e.message); }
}
function placeTry(x, y) {
  const r = tryRules.play(tryColor, x, y);
  if (!r.ok) { toast(r.msg); return; }
  tryRules = r.board;
  tryBoard.setStones(tryRules.stones(), { x, y });
  tryColor = tryColor === 'B' ? 'W' : 'B';
  $('tryHint').textContent = '轮到' + (tryColor === 'B' ? '黑方' : '白方');
  pushTryFocus();
}
async function pushTryFocus() {
  if (!jobId || !tryRules) return;
  const gen = ++tryPollGen;
  const putRes = await api(`/api/jobs/${jobId}/try`, { method: 'PUT', body: JSON.stringify({ stones: tryRules.stones(), next: tryColor }) }).catch(() => null);
  const wantSeq = putRes && putRes.seq;   // 只接受本次落子后的新候选，旧候选不再回刷
  // 快帧轮询（150ms）→ 空闲加深轮询（800ms）
  for (let i = 0; i < 10 && tryBoard && tryPollGen === gen; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (!tryBoard || tryPollGen !== gen) return;
    const c = await api(`/api/jobs/${jobId}/try-candidates`).catch(() => null);
    if (c && c.list && c.list.length && c.seq === wantSeq && tryBoard) tryBoard.setCandidates(c.list);
  }
  // 持续计算轮询：只要试下模式未结束，推荐选点持续刷新（换序/进出前十实时可见）
  while (tryBoard && tryPollGen === gen) {
    await new Promise((r) => setTimeout(r, 800));
    if (!tryBoard || tryPollGen !== gen) return;
    const c = await api(`/api/jobs/${jobId}/try-candidates`).catch(() => null);
    if (c && c.list && c.list.length && c.seq === wantSeq && tryBoard) tryBoard.setCandidates(c.list);
  }
}
function endTry() {
  if (!tryBoard) return;
  tryPollGen++;
  const d = $('tryBoardDiv');
  if (d) d.remove();
  tryBoard = null;
  curMove = tryEntryMove; // 回到进入试下前的盘面
  $('boardImg').classList.remove('hidden');
  $('tryBar').classList.add('hidden');
  showBoard();
}
$('btnEndTry').onclick = endTry;

function setAnalyzeBtn(running) {
  const b = $('btnAnalyze');
  b.textContent = running ? '⏹ 停止分析' : '▶ 开始分析';
  b.classList.toggle('running', running);
}
$('btnAnalyze').onclick = async () => {
  if (!curGame) return;
  if (jobId) {
    try { await api(`/api/jobs/${jobId}/stop`, { method: 'POST' }); } catch (e) { alert(e.message); }
    // 乐观更新：立即显示已停止并恢复按钮
    $('jobInfo').textContent = '任务状态：已停止';
    setAnalyzeBtn(false);
    jobId = null;
    return;
  }
  try {
    const r = await api(`/api/games/${curGame}/analyze`, { method: 'POST', body: JSON.stringify({ mode: $('visitsSel').value, recheck: $('recheckSel').checked }) });
    jobId = r.jobId;
    setAnalyzeBtn(true);
    $('jobInfo').textContent = '排队中…';
    // 立即清空旧报告/候选显示，进入全新分析状态
    $('reportCard').classList.remove('hidden');
    $('reportBody').innerHTML = '<p class="muted">正在重新分析…第一遍预览完成后报告与选点即逐步呈现。</p>';
    $('candPanel').innerHTML = '';
    showBoard();
    pollJob(r.jobId);
  } catch (e) { alert(e.message); }
};
async function pollJob(id) {
  const j = await api(`/api/jobs/${id}`);
  if (j.status === 'stopping') { setAnalyzeBtn(true); }
  const stTxt = {
    queued: j.queuePos >= 0 ? '排队中（前面还有 ' + j.queuePos + ' 个任务）…' : '排队中…',
    running: j.progress.phase === 'connect' ? '正在连接智子引擎（约 5-10 秒）…'
      : j.progress.phase === 'recheck' ? '高精度复查失误手中…'
      : '分析中',
    done: '完成', stopped: '已停止', stopping: '停止中…', error: '出错',
  };
  const passTxt = j.progress.phase === 'analyze' && j.progress.pass ? `（第 ${j.progress.pass} 遍 · 每手 ${j.progress.tier} visits · ${j.progress.done}/${j.progress.total} 手）` : j.status === 'running' && j.progress.phase === 'recheck' ? '（' + j.progress.done + '/' + j.progress.total + ' 手）' : '';
  $('jobInfo').textContent = `任务状态：${stTxt[j.status] || j.status}${passTxt}`
    + (j.error && j.status !== 'stopped' ? '｜' + j.error : '');
  if (j.status === 'done' || j.status === 'error' || j.status === 'stopped') {
    jobId = null;
    setAnalyzeBtn(false);
    $('reportCard').classList.remove('hidden');
    if (j.report) renderReport(j.report, j.partial ? 'partial' : 'analyzed');
    else $('reportBody').innerHTML = '<p class="muted">分析未产生数据（' + (j.error || '任务异常') + '），可重新点击「开始分析」。</p>';
    refreshGames();
    return;
  }
  // 分析进行中：刷新当前盘面（焦点深析与选点换位实时可见）
  showBoard();
  if (j.report && j.report.savedAt && j.report.savedAt !== lastReportSavedAt) {
    lastReportSavedAt = j.report.savedAt;
    renderReport(j.report, 'partial');
  }
  setTimeout(() => pollJob(id), 1200);
}

function renderReport(rp, status) {
  const ms = (rp.mistakes || []).map((m) => {
    let badge = '';
    let lossText = `损失 ${m.pointsLost} 目`;
    if (m.verified) {
      if (m.verified.status === 'confirmed') {
        badge = '<span class="badge" style="background:#3a7a3a">✅ 已复查确认</span>';
      } else if (m.verified.status === 'corrected') {
        badge = '<span class="badge" style="background:#8a6d1f">🔁 已修正</span>';
        lossText = `损失 ${m.pointsLost} 目 → 复查实测 ${m.verified.loss} 目`;
      }
    }
    const wr = m.winrateBefore != null && m.winrateAfter != null
      ? `黑胜率 ${m.winrateBefore}% → ${m.winrateAfter}%（${m.winrateLoss > 0 ? '-' : '+'}${Math.abs(m.winrateLoss)}点）`
      : '';
    return `<li>第 ${m.no} 手 ${m.color === 'B' ? '黑' : '白'} ${m.vertex}：${wr}${wr ? '；' : ''}${lossText} ${badge}
      <span class="muted">（${m.phase}，一选建议 ${m.best || '—'}）</span></li>`;
  }).join('');
  const sug = (rp.suggestions || []).map((s) => `<li><b>${s.title}</b>：${s.reason}</li>`).join('');
  $('reportBody').innerHTML = `
    ${status === 'partial' ? `<div class="report-note">⚠ 部分分析：该盘分析曾被中途停止（手动停止或预算到限），以下基于已完成的 ${rp.game.analyzed} / ${rp.game.moves} 手。重新点「开始分析」可补全。</div>` : ''}
    ${rp.savedAt ? `<div class="muted" style="font-size:12px">分析数据更新于 ${new Date(rp.savedAt).toLocaleString('zh-CN', { hour12: false })}</div>` : ''}
    <h3>对局数据</h3>
    <div class="row">
      <select id="rangeSel">
        <option value="global">全局</option>
        <option value="opening">布局</option>
        <option value="middlegame">中盘</option>
        <option value="endgame">官子</option>
        <option value="custom">指定手数区间</option>
      </select>
      <span class="hidden" id="rangeCustom"><input id="rangeFrom" type="number" min="1" style="width:64px">–<input id="rangeTo" type="number" min="1" style="width:64px"><button id="btnRange">应用</button></span>
    </div>
    <div class="tablewrap"><table id="dataTable"></table></div>
    <h3>胜率 / 目差曲线</h3>
    <img src="/api/games/${curGame}/winrate.svg?auth=${encodeURIComponent(token)}" alt="胜率目差曲线" style="width:100%;border-radius:8px">
    ${ms ? `<h3>明显失误 TOP${rp.mistakes.length}</h3><ul>${ms}</ul>` : '<p class="muted">未发现超过阈值的明显失误。</p>'}
    ${rp.falsePositives ? `<p class="muted">⚠️ ${rp.falsePositives} 处低精度误报已自动排除（复查后未达失误阈值）。</p>` : ''}
    ${sug ? '<h3>针对性训练建议</h3><ul>' + sug + '</ul>' : ''}
    <p class="muted">风格：占角 ${JSON.stringify(rp.style['开局占角偏好'])} ｜ 脱先率 ${rp.style['脱先率'] != null ? Math.round(rp.style['脱先率'] * 100) + '%' : '—'} ｜ 失误集中在${rp.style['失误集中阶段']}</p>`;
  window.__lastReport = rp;
  $('rangeSel').onchange = () => {
    $('rangeCustom').classList.toggle('hidden', $('rangeSel').value !== 'custom');
    applyRangeTable();
  };
  $('btnRange').onclick = applyRangeTable;
  applyRangeTable();
}

function rangeBounds() {
  const rp = window.__lastReport;
  if (!rp) return { from: 1, to: totalMoves };
  const o = rp.phases.opening.moves;
  const m = rp.phases.middlegame.moves;
  const sel = $('rangeSel').value;
  if (sel === 'opening') return { from: 1, to: o };
  if (sel === 'middlegame') return { from: o + 1, to: o + m };
  if (sel === 'endgame') return { from: o + m + 1, to: totalMoves };
  if (sel === 'custom') {
    return { from: Math.max(1, Number($('rangeFrom').value) || 1), to: Math.min(totalMoves, Number($('rangeTo').value) || totalMoves) };
  }
  return { from: 1, to: totalMoves };
}

async function applyRangeTable() {
  const { from, to } = rangeBounds();
  const d = await api(`/api/games/${curGame}/table?from=${from}&to=${to}`).catch(() => null);
  if (!d) return;
  const row = (name, p, color) => `
    <tr>
      <td>${color}<br><b>${name || '—'}</b></td>
      <td>${p.agreement != null ? p.agreement + '% <span class="qmark" onclick="showTip(event, \'吻合度（社区口径）= AI 推荐着法的占比：落子在前三选内，或与一选胜率差 ≤5 个百分点的着法。参考：职业棋手 60%+（发挥好可达 70-80%）、5d 约 55-60%、3d 约 35%；纯 AI 作弊可达 90%+。\')">❓</span>' : '—'}</td>
      <td>${p.avgPointsLost ?? '—'}</td>
      <td>${p.top1Rate != null ? Math.round(p.top1Rate * 100) + '%' : '—'}</td>
      <td>${p.top3Rate != null ? Math.round(p.top3Rate * 100) + '%' : '—'}</td>
      <td>${p.difficulty != null ? p.difficulty + ' <span class="qmark" onclick="showTip(event, \'复杂度（社区口径，0-10 分）= KataGo 每手分析的 scoreStdev（得分标准差，单位分）均值归一化：开局通常 5-9 分，收官 1-3 分。局面越复杂越未定型，AI 对各分支得分分歧越大，分数越高。参考日本 2024 学会论文与 KataGo 官方分析引擎的复杂度指标；与段位评分（平均目损）是两个不同维度。\')">❓</span>' : '—'}</td>
      <td><span class="badge">${p.rank}</span></td>
    </tr>`;
  $('dataTable').innerHTML = `
    <thead><tr>
      <th>棋手（${from}-${to} 手）</th><th>吻合度</th><th>平均目损</th><th>一选率</th><th>好手率</th><th>难度</th><th>段位评分</th>
    </tr></thead>
    <tbody>
      ${row(curGameMeta ? curGameMeta.black : '黑', d.black, '⚫')}
      ${row(curGameMeta ? curGameMeta.white : '白', d.white, '⚪')}
    </tbody>`;
}

// 当前盘面前 10 选推荐（二选与一选胜率差 ≥80 点时视为只此一手，不展示）
function updateCandidatesPanel() {
  const panel = $('candPanel');
  if (!curGame) return;
  const m = moveData.find((x) => x.no === curMove);
  const list = (m && m.topMoves) || [];
  const c0 = list[0], c1 = list[1];
  const onlyMove = c0 && c1 && ((c0.winrate ?? 0) - (c1.winrate ?? 0)) * 100 >= 80;
  if (list.length === 0 || onlyMove) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  $('candList').innerHTML = list.slice(0, 10).map((c, i) => {
    const wr = c.winrate != null ? (c.winrate * 100).toFixed(1) + '%' : '—';
    const lead = c.scoreLead != null ? (c.scoreLead > 0 ? '+' : '') + Number(c.scoreLead).toFixed(1) : '—';
    return `<div class="candrow"><span class="candrank ${i === 0 ? 'top' : ''}">${i + 1}</span>
      <b>${c.move}</b> <span class="muted">胜率 ${wr} 目差 ${lead}</span>
      <span class="muted candpv">${c.pv || ''}</span></div>`;
  }).join('');
}

// ---------- 题目 ----------
async function refreshCategories() {
  const [cats, rs] = await Promise.all([api('/api/problems/categories'), api('/api/problems/ranks')]);
  categories = cats; ranks = rs;
  $('catSel').innerHTML = cats.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  $('rankSel').innerHTML = '<option value="">难度不限</option>' + rs.map((r) => `<option value="${r}">${r}</option>`).join('');
  renderSubs();
}
function renderSubs() {
  const cat = categories.find((c) => c.id === $('catSel').value) || categories[0];
  $('subBox').innerHTML = cat.children.map((s) => {
    const on = selectedSubs.includes(s.id) && !s.empty;
    return `<span class="subchip ${on ? 'on' : ''} ${s.count > 0 ? '' : 'empty'}" data-sub="${s.id}">${s.name}${s.count > 0 ? '' : '（待扩充）'}</span>`;
  }).join('');
  document.querySelectorAll('#subBox .subchip').forEach((c) => {
    c.onclick = () => {
      const id = c.dataset.sub;
      if (c.classList.contains('empty')) return;
      const i = selectedSubs.indexOf(id);
      if (i >= 0) selectedSubs.splice(i, 1); else selectedSubs.push(id);
      c.classList.toggle('on', i < 0);
    };
  });
}
$('catSel').onchange = () => { selectedSubs = []; renderSubs(); };

async function generate(save) {
  try {
    if (save && !token) { alert('保存到题库需要先登录'); return; }
    const r = await api('/api/problems/generate', {
      method: 'POST',
      body: JSON.stringify({
        category: $('catSel').value,
        subs: selectedSubs,
        difficultyRank: $('rankSel').value || null,
        count: Number($('countSel').value),
        save,
        setId: $('saveSetSel').value ? Number($('saveSetSel').value) : null,
      }),
    });
    showProblems(r.items);
    if (save) { alert(`已保存 ${r.saved.length} 题到你的题库`); refreshLibrary(); }
  } catch (e) { alert(e.message); }
}
$('btnGen').onclick = () => generate(false);
$('btnGenSave').onclick = () => generate(true);

function showProblems(items) {
  lastGenItems = items;
  $('problemGrid').innerHTML = items.map((p, i) => `
    <div class="probitem">
      <img src="${p.problemSvg}" alt="${p.name}">
      <div class="muted">${p.name} · ${p.mover === 'B' ? '黑先' : '白先'} · ${p.rank} · 自检${p.selfcheck.ok ? '✅' : '❌'}</div>
      <details><summary>看答案</summary><div class="ans"><img src="${p.answerSvg}" alt="解答"></div></details>
      <button onclick="editGenItem(${i})">🖊 编辑</button>
    </div>`).join('');
}
window.editGenItem = (i) => {
  const it = lastGenItems[i];
  if (!it || !it.stones) { alert('该题数据不可编辑（请刷新后重试）'); return; }
  openEditor({ mode: 'new', item: it });
};

// 轻提示 + 问号气泡
function toast(msg) {
  let t = $('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2200);
}
window.showTip = (e, text) => {
  let b = $('tipBubble');
  if (!b) {
    b = document.createElement('div');
    b.id = 'tipBubble';
    document.body.appendChild(b);
  }
  b.textContent = text;
  b.style.left = Math.min(window.innerWidth - 240, e.clientX - 100) + 'px';
  b.style.top = (e.clientY + 18) + 'px';
  b.classList.add('show');
  setTimeout(() => b.classList.remove('show'), 6000);
};

// ---------- 题目编辑器 ----------
function openEditor(data) {
  $('editorCard').classList.remove('hidden');
  $('edName').value = data.name || '';
  $('edMover').value = data.mover || 'B';
  $('edRankSel').innerHTML = '<option value="">档位</option>' + ranks.map((r) => `<option value="${r}" ${r === data.rank ? 'selected' : ''}>${r}</option>`).join('');
  $('edBoard').innerHTML = '';
  edBoard = createBoard($('edBoard'), {
    size: data.size || 19, stones: data.stones || [], theme: meBoard, crop: true,
    onPlace: (x, y) => {
      const existing = edBoard.stonesList().find((s) => s.x === x && s.y === y);
      if (edColor === 'erase') { edBoard.place(x, y, null); return; }
      if (existing) { if (existing.c !== edColor) edBoard.place(x, y, edColor); return; }
      edBoard.place(x, y, edColor);
    },
  });
  edMode = data.mode === 'edit' ? { type: 'edit', id: data.id } : { type: 'new' };
  edColor = 'B';
  markTool();
  $('editorCard').scrollIntoView({ behavior: 'smooth' });
}
window.editLibItem = async (id) => {
  try {
    const d = await api(`/api/problems/${id}/data`);
    openEditor({ mode: 'edit', id, ...d });
  } catch (e) { alert(e.message); }
};
$('edB').onclick = () => { edColor = 'B'; markTool(); };
$('edW').onclick = () => { edColor = 'W'; markTool(); };
$('edErase').onclick = () => { edColor = 'erase'; markTool(); };
function markTool() {
  $('edB').classList.toggle('primary', edColor === 'B');
  $('edW').classList.toggle('primary', edColor === 'W');
  $('edErase').classList.toggle('primary', edColor === 'erase');
}
$('edCancel').onclick = () => { $('editorCard').classList.add('hidden'); };
$('edSave').onclick = async () => {
  try {
    if (!token) { alert('请先登录'); return; }
    const stones = edBoard.stonesList();
    if (stones.length === 0) { alert('棋盘上没有棋子'); return; }
    const body = {
      name: $('edName').value || '自定义题目',
      mover: $('edMover').value,
      stones,
      rank: $('edRankSel').value || null,
    };
    if (edMode.type === 'edit') {
      await api(`/api/problems/${edMode.id}`, { method: 'PUT', body: JSON.stringify(body) });
    } else {
      await api('/api/problems', { method: 'POST', body: JSON.stringify({ ...body, setId: $('saveSetSel').value ? Number($('saveSetSel').value) : null, category: 'custom', sub: 'custom' }) });
    }
    $('editorCard').classList.add('hidden');
    alert('已保存到题库');
    refreshLibrary(); loadSets(); refreshMe();
  } catch (e) { alert(e.message); }
};

// ---------- 多题库 ----------
async function loadSets() {
  if (!token) return;
  try {
    const r = await api('/api/sets');
    const opts = '<option value="">默认题库（' + r.defaultCount + ' 题）</option>'
      + r.sets.map((s) => `<option value="${s.id}">${s.name}（${s.cnt} 题）</option>`).join('');
    $('setSel').innerHTML = opts;
    $('saveSetSel').innerHTML = '<option value="">默认题库</option>' + r.sets.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
    $('setSel').value = curSetId ?? '';
  } catch (e) {}
}
$('setSel').onchange = () => { curSetId = $('setSel').value ? Number($('setSel').value) : null; refreshLibrary(); };
$('btnNewSet').onclick = async () => {
  try {
    if (!token) { alert('请先登录'); return; }
    const name = $('newSetName').value.trim();
    if (!name) { alert('请输入题库名称'); return; }
    await api('/api/sets', { method: 'POST', body: JSON.stringify({ name }) });
    $('newSetName').value = '';
    await loadSets();
    alert('题库已创建');
  } catch (e) { alert(e.message); }
};

async function refreshLibrary() {
  try {
    const qs = (token ? '?auth=' + encodeURIComponent(token) : '?') + (curSetId ? (token ? '&' : '') + 'setId=' + curSetId : '');
    const rows = await fetch('/api/problems/library' + qs).then((r) => r.json()).catch(() => []);
    const mine = rows.filter((p) => p.mine);
    $('libCount').textContent = mine.length ? `（${mine.length} 题）` : '';
    $('library').innerHTML = mine.length === 0
      ? '<p class="muted">还没有保存题目。生成时点「生成并保存」即可加入题库。</p>'
      : mine.map((p) => `
      <div class="libitem" style="margin-bottom:10px">
        <img src="/api/problems/${p.id}/svg?theme=${meBoard}" alt="${p.name}">
        <div class="muted">${p.name} · ${p.rank || '—'} · 评级 ${p.rating_count ? (p.rating_sum / p.rating_count).toFixed(1) : '—'}${p.validated ? ' · 已校验' : ''}</div>
        <div class="libtoolbar">
          <select onchange="setRank(${p.id}, this.value)">
            <option value="">改档位</option>${ranks.map((r) => `<option value="${r}" ${r === p.rank ? 'selected' : ''}>${r}</option>`).join('')}
          </select>
          <button onclick="rate(${p.id},1)">太难</button>
          <button onclick="rate(${p.id},3)">适中</button>
          <button onclick="rate(${p.id},5)">太易</button>
          <button onclick="editLibItem(${p.id})">🖊 编辑</button>
          <a href="/api/problems/${p.id}.sgf" download>下载SGF</a>
          <button class="danger" onclick="delProblem(${p.id})">删除</button>
        </div>
      </div>`).join('');
  } catch (e) {}
}
function rankIdx(r) {
  const list = [];
  for (let k = 15; k >= 1; k--) list.push(k + 'k');
  for (let d = 1; d <= 6; d++) list.push(d + 'd');
  const i = list.indexOf(r);
  return i < 0 ? 99 : i;
}
window.setRank = async (id, rank) => {
  if (!rank) return;
  try { await api(`/api/problems/${id}`, { method: 'PUT', body: JSON.stringify({ rank }) }); alert('档位已更新'); } catch (e) { alert(e.message); }
};
window.rate = async (id, score) => {
  try {
    if (!token) { alert('评级需要先登录'); return; }
    await api(`/api/problems/${id}/rate`, { method: 'POST', body: JSON.stringify({ score }) });
    alert('已记录评级'); refreshLibrary();
  } catch (e) { alert(e.message); }
};
window.delProblem = async (id) => {
  if (!confirm('确定删除这道题？')) return;
  try { await api(`/api/problems/${id}`, { method: 'DELETE' }); refreshLibrary(); } catch (e) { alert(e.message); }
};

// ---------- 初始化 ----------
authUI();
applyTheme();
refreshCategories();
refreshMe();
if (token) refreshGames();
