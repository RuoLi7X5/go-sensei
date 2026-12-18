const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('gs_token') || '';
let curGame = null, curMove = 0, totalMoves = 0;
let jobId = null;
let meTheme = 'light', meBoard = 'classic', meStone = 'flat';
let gamePage = 0, gameListCache = [];
let categories = [], ranks = [], selectedSubs = [];
let moveData = [];        // 逐手数据（含前10候选）
let curGameMeta = null;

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
  if (name === 'problems') { refreshLibrary(); }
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
    renderGamePage();
    $('gameCount').textContent = `（共 ${gameListCache.length} 盘）`;
  } catch (e) {}
}
function renderGamePage() {
  const pages = Math.max(1, Math.ceil(gameListCache.length / PAGE_SIZE));
  gamePage = Math.min(gamePage, pages - 1);
  const statusText = { imported: '已导入', analyzed: '已分析', partial: '部分分析' };
  const slice = gameListCache.slice(gamePage * PAGE_SIZE, (gamePage + 1) * PAGE_SIZE);
  $('gameList').innerHTML = slice.map((g) => {
    const m = g.meta || {};
    return `<div class="gameitem ${g.id === curGame ? 'open' : ''}">
      <span style="flex:1;min-width:0"><b>${g.name || '棋谱'}</b><br><span class="muted">${m.black} vs ${m.white} · ${m.moves} 手 · ${statusText[g.status] || g.status}</span></span>
      <button class="openBtn" data-id="${g.id}">打开</button></div>`;
  }).join('') || '<p class="muted">暂无棋谱，先在上方导入。</p>';
  document.querySelectorAll('.openBtn').forEach((b) => b.onclick = () => openGame(Number(b.dataset.id)));
  $('gamePager').innerHTML = pages > 1
    ? `<button id="pgPrev">上一页</button><span class="muted">${gamePage + 1}/${pages}</span><button id="pgNext">下一页</button>`
    : '';
  const pgPrev = $('pgPrev'), pgNext = $('pgNext');
  if (pgPrev) pgPrev.onclick = () => { gamePage--; renderGamePage(); };
  if (pgNext) pgNext.onclick = () => { gamePage++; renderGamePage(); };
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
}
$('btnFirst').onclick = () => { curMove = 0; showBoard(); };
$('btnPrev').onclick = () => { curMove = Math.max(0, curMove - 1); showBoard(); };
$('btnNext').onclick = () => { curMove = Math.min(totalMoves, curMove + 1); showBoard(); };
$('btnLast').onclick = () => { curMove = totalMoves; showBoard(); };

function setAnalyzeBtn(running) {
  const b = $('btnAnalyze');
  b.textContent = running ? '⏹ 停止分析' : '▶ 开始分析';
  b.classList.toggle('running', running);
}
$('btnAnalyze').onclick = async () => {
  if (!curGame) return;
  if (jobId) {
    try { await api(`/api/jobs/${jobId}/stop`, { method: 'POST' }); } catch (e) { alert(e.message); }
    return;
  }
  try {
    const r = await api(`/api/games/${curGame}/analyze`, { method: 'POST', body: JSON.stringify({ maxVisits: Number($('visitsSel').value), recheck: $('recheckSel').checked }) });
    jobId = r.jobId;
    setAnalyzeBtn(true);
    $('jobInfo').textContent = '排队中…';
    pollJob(r.jobId);
  } catch (e) { alert(e.message); }
};
async function pollJob(id) {
  const j = await api(`/api/jobs/${id}`);
  if (j.status === 'stopping') { setAnalyzeBtn(true); }
  const phaseTxt = j.progress.phase === 'recheck' ? '（高精度复查失误手中）' : '（逐手分析中）';
  $('jobInfo').textContent = `任务状态：${j.status === 'queued' ? '排队中' : j.status === 'done' ? '完成' : j.status === 'stopped' ? '已停止' : j.status === 'error' ? '出错' : '分析中'}${j.progress.phase === 'recheck' ? phaseTxt : '（' + j.progress.done + '/' + j.progress.total + ' 手）'}`
    + (j.error && j.status !== 'stopped' ? '｜' + j.error : '');
  if (j.status === 'done' || j.status === 'error' || j.status === 'stopped') {
    jobId = null;
    setAnalyzeBtn(false);
    if (j.report) renderReport(j.report, j.partial ? 'partial' : 'analyzed');
    refreshGames();
    return;
  }
  setTimeout(() => pollJob(id), 2500);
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
    return `<li>第 ${m.no} 手 ${m.color === 'B' ? '黑' : '白'} ${m.vertex}：${lossText} ${badge}
      <span class="muted">（${m.phase}，建议 ${m.verified && m.verified.status !== 'confirmed' ? (m.verified.best || m.best) : (m.best || '—')}${m.verified && m.verified.pv ? ' ' + m.verified.pv : (m.bestPv ? ' ' + m.bestPv : '')}）</span></li>`;
  }).join('');
  const sug = (rp.suggestions || []).map((s) => `<li><b>${s.title}</b>：${s.reason}</li>`).join('');
  $('reportBody').innerHTML = `
    ${status === 'partial' ? '<div class="report-note">⚠ 部分分析（任务被中止/预算到限），以下基于已完成手数。</div>' : ''}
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
    <h3>黑方领先曲线</h3>
    <img src="/api/games/${curGame}/winrate.svg?auth=${encodeURIComponent(token)}" alt="领先曲线" style="width:100%;border-radius:8px">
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
      <td>${p.agreement != null ? p.agreement + '%' : '—'}</td>
      <td>${p.avgPointsLost ?? '—'}</td>
      <td>${p.top1Rate != null ? Math.round(p.top1Rate * 100) + '%' : '—'}</td>
      <td>${p.top3Rate != null ? Math.round(p.top3Rate * 100) + '%' : '—'}</td>
      <td>${p.difficultyLabel || '—'}</td>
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
      }),
    });
    showProblems(r.items);
    if (save) { alert(`已保存 ${r.saved.length} 题到你的题库`); refreshLibrary(); }
  } catch (e) { alert(e.message); }
}
$('btnGen').onclick = () => generate(false);
$('btnGenSave').onclick = () => generate(true);

function showProblems(items) {
  $('problemGrid').innerHTML = items.map((p) => `
    <div class="probitem">
      <img src="${p.problemSvg}" alt="${p.name}">
      <div class="muted">${p.name} · ${p.mover === 'B' ? '黑先' : '白先'} · ${p.rank} · 自检${p.selfcheck.ok ? '✅' : '❌'}</div>
      <details><summary>看答案</summary><div class="ans"><img src="${p.answerSvg}" alt="解答"></div></details>
    </div>`).join('');
}

async function refreshLibrary() {
  try {
    const rows = await fetch('/api/problems/library' + (token ? '?auth=' + encodeURIComponent(token) : '')).then((r) => r.json()).catch(() => []);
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
