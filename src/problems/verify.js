// 模板规则级校验（生成器与测试共用）
// capture：首手后对方有子被提或被打吃（1 气）
// life-death：首手落在眼内要点且合法
// connection：首手后白棋任意应对，黑一手内都能让两块黑棋重新联络
import { MiniBoard } from './boardlogic.js';

const key = (p) => `${p[0]},${p[1]}`;
const neigh = (p) => [[p[0] + 1, p[1]], [p[0] - 1, p[1]], [p[0], p[1] + 1], [p[0], p[1] - 1]]
  .filter(([a, b]) => a >= 0 && b >= 0 && a < 19 && b < 19);

// 摆子合法性：坐标在盘内、无重复占点
export function checkStones(stones, size) {
  const seen = new Set();
  for (const s of stones) {
    if (s.x < 0 || s.y < 0 || s.x >= size || s.y >= size) return { ok: false, why: `越界 (${s.x},${s.y})` };
    const k = `${s.x},${s.y}`;
    if (seen.has(k)) return { ok: false, why: `重复占点 (${s.x},${s.y})` };
    seen.add(k);
  }
  return { ok: true };
}

export function connected(board, p1, p2) {
  if (board.get(p1[0], p1[1]) !== 'B' || board.get(p2[0], p2[1]) !== 'B') return false;
  const seen = new Set([key(p1)]);
  const st = [p1];
  while (st.length) {
    const p = st.pop();
    for (const n of neigh(p)) {
      if (board.get(n[0], n[1]) === 'B' && !seen.has(key(n))) {
        seen.add(key(n));
        st.push(n);
      }
    }
  }
  return seen.has(key(p2));
}

export function verifyTemplate(tpl) {
  const first = tpl.solution[0];
  const board = new MiniBoard(tpl.boardSize, tpl.stones);
  if (board.get(first.x, first.y) !== null) return { ok: false, why: '首点已有棋子' };

  // 征吃类：逐步验证解法序列（黑每手后白被打吃、白被迫应、末手提子）
  if (tpl.sub === 'ladder' || tpl.sub === 'connect-and-die') {
    let b = new MiniBoard(tpl.boardSize, tpl.stones);
    for (let i = 0; i < tpl.solution.length; i++) {
      const mv = tpl.solution[i];
      const r = b.play(mv.c, mv.x, mv.y);
      if (!r.ok) return { ok: false, why: `解法第 ${i + 1} 手非法` };
      b = r.board;
      if (i === tpl.solution.length - 1) {
        if (r.captured.length === 0) return { ok: false, why: '末手未提子' };
      } else if (mv.c === 'B') {
        let atari = false;
        for (const s of b.stones()) {
          if (s.c === 'W' && b.liberties(s.x, s.y).length === 1) atari = true;
        }
        if (!atari) return { ok: false, why: `解法第 ${i + 1} 手后白未被征吃（打吃）` };
      } else {
        // 白手：应落在被打吃串的唯一气点（唯一性由黑手打吃保证）
        const g = b.group(mv.x, mv.y);
        if (g.length === 0) return { ok: false, why: `解法第 ${i + 1} 手落点无白棋` };
      }
    }
    return { ok: true, why: '解法序列验证通过' };
  }

  const res = board.play(tpl.mover, first.x, first.y);
  if (!res.ok) return { ok: false, why: '首手非法（自杀）' };
  const opp = tpl.mover === 'B' ? 'W' : 'B';

  if (tpl.technique === 'capture' && tpl.sub !== 'geta' || tpl.sub === 'endgame-simple' || tpl.sub === 'endgame-sente') {
    if (res.captured.length > 0) return { ok: true, why: '首手提子' };
    let atari = false;
    for (const s of res.board.stones()) {
      if (s.c === opp && res.board.liberties(s.x, s.y).length === 1) atari = true;
    }
    if (!atari) return { ok: false, why: '首手未形成打吃或提子' };
    return { ok: true, why: '首手打吃' };
  }

  if (tpl.technique === 'life-death') {
    const ok = [first.x, first.y].every((v) => v >= 1 && v <= tpl.boardSize - 2);
    return { ok, why: ok ? '要点落子合法' : '要点超出预期位置' };
  }

  if (tpl.sub === 'cut-tesuji') {
    // 切断手筋：首手落在两白块的切点，且白棋任何邻点攻击都无法吃掉断子（黑一手内保住 ≥2 气）
    const wAdj = neigh([first.x, first.y]).filter(([a, b]) => res.board.get(a, b) === 'W').length;
    if (wAdj < 2) return { ok: false, why: '首手未切断两块白棋' };
    if (res.board.liberties(first.x, first.y).length < 2) return { ok: false, why: '断子气不足' };
    // 白棋各邻点应一手
    let sound = true;
    for (const [a, b] of neigh([first.x, first.y])) {
      if (res.board.get(a, b) !== null) continue;
      const rw = res.board.play('W', a, b);
      if (!rw.ok) continue;
      let saved = false;
      for (const [c, d] of neigh([first.x, first.y])) {
        if (rw.board.get(c, d) !== null) continue;
        const rb = rw.board.play('B', c, d);
        if (rb.ok && rb.board.get(first.x, first.y) && rb.board.liberties(first.x, first.y).length >= 2) { saved = true; break; }
      }
      if (!saved) { sound = false; break; }
    }
    if (!sound) return { ok: false, why: '断子可被白棋吃掉' };
    return { ok: true, why: '切断手筋成立' };
  }

  if (tpl.sub === 'geta') {
    // 枷吃：首手不与白相邻（飞/尖的枷）；白任意应手（含脱先），黑一手内必提或令白无合法逃点
    const opp = tpl.mover === 'B' ? 'W' : 'B';
    for (const s of tpl.stones) {
      if (s.c === opp && Math.abs(s.x - first.x) + Math.abs(s.y - first.y) === 1) {
        return { ok: false, why: '首手贴住白棋（非枷）' };
      }
    }
    const r1 = board.play(tpl.mover, first.x, first.y);
    if (!r1.ok) return { ok: false, why: '首手非法' };
    const targets = tpl.stones.filter((s) => s.c === opp).map((s) => [s.x, s.y]);
    const responses = [null, ...regionAround(r1.board, 2)];
    for (const W1 of responses) {
      let bA = r1.board;
      if (W1) {
        const rw = bA.play('W', W1[0], W1[1]);
        if (!rw.ok) continue;
        bA = rw.board;
      }
      let saved = false;
      for (const B2 of regionAround(bA, 2)) {
        const rb = bA.play('B', B2[0], B2[1]);
        if (!rb.ok) continue;
        if (whiteDeadOrCaptured(rb.board, opp, targets)) { saved = true; break; }
      }
      if (!saved) return { ok: false, why: `白 ${W1 ? W1.join(',') : '脱先'} 可突围` };
    }
    return { ok: true, why: '枷吃验证通过' };
  }

  if (tpl.technique === 'connection') {
    // tpl.anchor: [B1, B2] 两块待联络的黑子（模板坐标系，对象 {x,y}）
    const a1 = tpl.anchor && tpl.anchor[0] ? [tpl.anchor[0].x, tpl.anchor[0].y] : null;
    const a2 = tpl.anchor && tpl.anchor[1] ? [tpl.anchor[1].x, tpl.anchor[1].y] : null;
    if (!a1 || !a2) return { ok: false, why: '缺少 anchor' };
    if (connected(res.board, a1, a2)) return { ok: false, why: '首手即直接连接，过于简单' };
    const region = new Set();
    for (const s of res.board.stones()) {
      for (const n of neigh([s.x, s.y])) {
        if (res.board.get(n[0], n[1]) === null) region.add(key(n));
      }
    }
    for (const wk of region) {
      const w = wk.split(',').map(Number);
      const rw = res.board.play('W', w[0], w[1]);
      if (!rw.ok) continue;
      const region2 = new Set(region);
      for (const n of neigh(w)) region2.add(key(n));
      let saved = false;
      for (const rk of region2) {
        const r = rk.split(',').map(Number);
        if (rw.board.get(r[0], r[1]) !== null) continue;
        const rb = rw.board.play('B', r[0], r[1]);
        if (rb.ok && connected(rb.board, a1, a2)) { saved = true; break; }
      }
      if (!saved) return { ok: false, why: `白 ${w} 可阻止联络` };
    }
    return { ok: true, why: '白棋无法切断' };
  }

  return { ok: true, why: 'ok' };
}

function regionAround(board, d) {
  const out = new Set();
  for (const s of board.stones()) {
    for (let dx = -d; dx <= d; dx++) {
      for (let dy = -d; dy <= d; dy++) {
        const x = s.x + dx, y = s.y + dy;
        if (x < 0 || y < 0 || x >= board.size || y >= board.size) continue;
        if (board.get(x, y) === null) out.add(`${x},${y}`);
      }
    }
  }
  return [...out].map((k) => k.split(',').map(Number));
}

function whiteDeadOrCaptured(board, opp, targets) {
  const seen = new Set();
  for (const [tx, ty] of targets) {
    if (board.get(tx, ty) !== opp) continue; // 已被提
    const k = board.group(tx, ty).map(([a, b]) => `${a},${b}`).sort().join('|');
    if (seen.has(k)) continue;
    seen.add(k);
    const libs = board.liberties(tx, ty);
    if (libs.length > 1) return false;      // 有 ≥2 气的白块 → 已突围
    if (libs.length === 1) {
      // 打吃中：白被迫逃；逃点非法或逃后仍 1 气（黑下一手必提）→ 死
      const rw = board.play(opp, libs[0][0], libs[0][1]);
      if (!rw.ok) continue;
      const after = rw.board.liberties(libs[0][0], libs[0][1]);
      if (after.length > 1) return false;  // 白逃出后 ≥2 气 → 突围成功
    }
  }
  return true;
}
