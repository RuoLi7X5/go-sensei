// 可交互棋盘组件（客户端 SVG 渲染 + 点击落子）
// 与服务器端 board.js 渲染风格一致，支持 19 路局部裁剪与坐标标注
const GTP_LETTERS = 'ABCDEFGHJKLMNOPQRST';
const STAR_19 = [[3, 3], [9, 3], [15, 3], [3, 9], [9, 9], [15, 9], [3, 15], [9, 15], [15, 15]];
const THEMES = {
  classic: { board: '#dcb35c', line: '#5b3a1a', border: '#3a2410', text: '#3a2410' },
  bamboo: { board: '#e8d9a0', line: '#6b5a2e', border: '#4a3d1c', text: '#4a3d1c' },
  slate: { board: '#9db4d0', line: '#2e3d4f', border: '#1d2a38', text: '#1d2a38' },
};

// 围棋规则引擎（试下模式用）：提子、禁入点（自杀）、劫
export class GoRules {
  constructor(size, stones = []) {
    this.size = size;
    this.grid = Array.from({ length: size }, () => Array(size).fill(null));
    for (const s of stones) this.grid[s.y][s.x] = s.c;
    this.history = [this.hash()];
  }
  get(x, y) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return undefined;
    return this.grid[y][x];
  }
  neighbors(x, y) {
    return [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]
      .filter(([a, b]) => a >= 0 && b >= 0 && a < this.size && b < this.size);
  }
  group(x, y) {
    const c = this.get(x, y);
    if (!c) return [];
    const seen = new Set([`${x},${y}`]);
    const stack = [[x, y]];
    const out = [];
    while (stack.length) {
      const [a, b] = stack.pop();
      out.push([a, b]);
      for (const [na, nb] of this.neighbors(a, b)) {
        const k = `${na},${nb}`;
        if (!seen.has(k) && this.get(na, nb) === c) {
          seen.add(k);
          stack.push([na, nb]);
        }
      }
    }
    return out;
  }
  liberties(x, y) {
    const libs = new Set();
    for (const [a, b] of this.group(x, y)) {
      for (const [na, nb] of this.neighbors(a, b)) {
        if (this.get(na, nb) === null) libs.add(`${na},${nb}`);
      }
    }
    return [...libs].map((k) => k.split(',').map(Number));
  }
  stones() {
    const out = [];
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (this.grid[y][x]) out.push({ x, y, c: this.grid[y][x] });
      }
    }
    return out;
  }
  hash() {
    return this.grid.map((r) => r.map((c) => c || '.').join('')).join('/');
  }
  play(color, x, y) {
    if (this.get(x, y) !== null) return { ok: false, reason: 'occupied', msg: '该点已有棋子' };
    const b = new GoRules(this.size, this.stones());
    b.history = this.history;
    b.grid[y][x] = color;
    let captured = [];
    for (const [nx, ny] of b.neighbors(x, y)) {
      const c = b.get(nx, ny);
      if (c && c !== color && b.liberties(nx, ny).length === 0) {
        const g = b.group(nx, ny);
        captured = captured.concat(g);
        for (const [gx, gy] of g) b.grid[gy][gx] = null;
      }
    }
    if (b.liberties(x, y).length === 0) return { ok: false, reason: 'suicide', msg: '禁入点：落子后己方无气（自杀禁手）' };
    // 劫：落子后局面与两步前完全相同 → 立即回提禁止
    const h = b.hash();
    if (this.history.length >= 2 && this.history[this.history.length - 2] === h) {
      return { ok: false, reason: 'ko', msg: '打劫：不能立即回提，需先找劫材' };
    }
    b.history = [...this.history, h];
    return { ok: true, board: b, captured, msg: captured.length ? `提掉对方 ${captured.length} 子` : null };
  }
}

export function createBoard(container, { size = 19, stones = [], theme = 'classic', onPlace = null, crop = true, px = 480 } = {}) {
  const T = THEMES[theme] || THEMES.classic;
  const grid = new Map(); // "x,y" -> 'B'|'W'
   let ox = 0, oy = 0, n = size;
   let last = null;
   let cands = [];

  const setStones = (list, lastMove = null) => {
    grid.clear();
    for (const s of list) grid.set(`${s.x},${s.y}`, s.c);
    if (crop && list.length > 0) {
      const xs = list.map((s) => s.x);
      const ys = list.map((s) => s.y);
      ox = Math.max(0, Math.min(...xs) - 1);
      oy = Math.max(0, Math.min(...ys) - 1);
      n = Math.max(Math.max(...xs) - ox, Math.max(...ys) - oy) + 2;
      if (n < 5) n = 5;
      if (ox + n > size) ox = size - n;
      if (oy + n > size) oy = size - n;
    } else {
      ox = 0; oy = 0; n = size;
    }
    last = lastMove;
    render();
  };

  // 推荐选点覆盖（与主棋盘同口径：1选天蓝、差≤10点中绿、其余浅绿；右上角序号）
  const setCandidates = (list) => {
    cands = Array.isArray(list) ? list : [];
    render();
  };

  const pad = Math.round(px * 0.075);
  const cell = (px - pad * 2) / (n - 1);
  const X = (i) => pad + (i - ox) * cell;
  const Y = (j) => pad + (j - oy) * cell;
  const r = cell * 0.45;

  function render() {
    let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${px} ${px}" width="100%" height="auto" style="display:block;touch-action:manipulation">
      <rect width="${px}" height="${px}" fill="${T.board}"/>`;
    for (let i = 0; i < n; i++) {
      out += `<line x1="${X(i + ox)}" y1="${Y(oy)}" x2="${X(i + ox)}" y2="${Y(n - 1 + oy)}" stroke="${T.line}" stroke-width="1"/>`;
      out += `<line x1="${X(ox)}" y1="${Y(i + oy)}" x2="${X(n - 1 + ox)}" y2="${Y(i + oy)}" stroke="${T.line}" stroke-width="1"/>`;
    }
    out += `<rect x="${X(ox) - 1}" y="${Y(oy) - 1}" width="${px - pad * 2 + 2}" height="${px - pad * 2 + 2}" fill="none" stroke="${T.border}" stroke-width="2"/>`;
    if (!crop && size === 19) {
      for (const [sx, sy] of STAR_19) {
        out += `<circle cx="${X(sx)}" cy="${Y(sy)}" r="${cell * 0.09}" fill="${T.text}"/>`;
      }
    }
    for (let i = 0; i < n; i++) {
      out += `<text x="${X(i + ox)}" y="${pad * 0.62}" font-size="${cell * 0.32}" text-anchor="middle" fill="${T.text}">${GTP_LETTERS[i + ox]}</text>`;
      out += `<text x="${pad * 0.42}" y="${Y(i + oy) + cell * 0.12}" font-size="${cell * 0.32}" text-anchor="middle" fill="${T.text}">${size - (i + oy)}</text>`;
    }
    for (const [k, c] of grid) {
      const [x, y] = k.split(',').map(Number);
      if (x < ox || y < oy || x >= ox + n || y >= oy + n) continue;
      out += `<circle cx="${X(x)}" cy="${Y(y)}" r="${r}" fill="${c === 'B' ? '#1a1a1a' : '#f5f2e8'}" stroke="${c === 'B' ? '#000' : '#8a8577'}" stroke-width="1.2"/>`;
      if (last && last.x === x && last.y === y) {
        out += `<circle cx="${X(x)}" cy="${Y(y)}" r="${r * 0.3}" fill="none" stroke="${c === 'B' ? '#fff' : '#000'}" stroke-width="1.5"/>`;
      }
    }
    if (cands.length > 0) {
      const topWr = cands[0].winrate ?? 0;
      for (const c of cands) {
        if (c.x < ox || c.y < oy || c.x >= ox + n || c.y >= oy + n) continue;
        if (grid.has(`${c.x},${c.y}`)) continue;   // 已有棋子的点不画候选（防重合）
        const col = c.order === 0 ? '#1e90d4'
          : ((topWr - (c.winrate ?? 0)) * 100 <= 10 ? '#2f9e44' : '#a8e063');
        out += `<circle cx="${X(c.x)}" cy="${Y(c.y)}" r="${r * 0.98}" fill="${col}" fill-opacity="0.9"/>`;
        out += `<text x="${X(c.x) + r * 0.5}" y="${Y(c.y) - r * 0.5 + r * 0.14}" font-size="${cell * 0.32}" text-anchor="middle" font-weight="bold" fill="#111111" stroke="#ffffff" stroke-width="0.8" paint-order="stroke">${(c.order ?? 0) + 1}</text>`;
      }
    }
    out += '</svg>';
    container.innerHTML = out;
    const svg = container.querySelector('svg');
    if (svg && onPlace) {
      svg.addEventListener('pointerdown', (e) => {
        const rect = svg.getBoundingClientRect();
        const sx = (e.clientX - rect.left) / rect.width * px;
        const sy = (e.clientY - rect.top) / rect.width * px; // 视图比例与 viewBox 一致（方形）
        const ix = Math.round((sx - pad) / cell) + ox;
        const iy = Math.round((sy - pad) / cell) + oy;
        if (ix < 0 || iy < 0 || ix >= size || iy >= size) return;
        onPlace(ix, iy);
      });
    }
  }

  const place = (x, y, c) => {
    if (c === null) grid.delete(`${x},${y}`);
    else grid.set(`${x},${y}`, c);
    last = { x, y };
    render();
  };
  const stonesList = () => [...grid].map(([k, c]) => {
    const [x, y] = k.split(',').map(Number);
    return { x, y, c };
  });

  setStones(stones);
  return { setStones, place, stonesList, render, setCandidates };
}
