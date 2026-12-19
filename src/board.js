// 棋盘 SVG 渲染（服务端用；坐标统一 0-based，x 向右，y 向下，(0,0)=左上）
const COL_LETTERS = 'abcdefghijklmnopqrs';
const GTP_LETTERS = 'ABCDEFGHJKLMNOPQRST';

export function sgfVertex(x, y, size) {
  return COL_LETTERS[x] + COL_LETTERS[size - 1 - y];
}
export function gtpVertex(x, y, size) {
  return GTP_LETTERS[x] + String(size - y);
}

const STAR_POINTS = {
  19: [[3, 3], [9, 3], [15, 3], [3, 9], [9, 9], [15, 9], [3, 15], [9, 15], [15, 15]],
  13: [[3, 3], [9, 3], [3, 6], [9, 6], [3, 9], [9, 9]],
  9: [[2, 2], [6, 2], [4, 4], [2, 6], [6, 6]],
};

export function renderSvg({
  size = 19,
  stones = [],
  marks = [],
  labels = [],
  last = null,
  px = 640,
  coord = true,
  caption = '',
  crop = false,           // 只渲染棋子的最小包围盒（外扩 1 格）
  theme = 'classic',      // classic | bamboo | slate
  stoneStyle = 'flat',    // flat | convex
  candidates = [],        // 前 10 选覆盖：{x, y, order, winrate}（绿色圆 + 序号）
} = {}) {
  const THEMES = {
    classic: { board: '#dcb35c', line: '#5b3a1a', border: '#3a2410', star: '#3a2410', text: '#3a2410' },
    bamboo: { board: '#e8d9a0', line: '#6b5a2e', border: '#4a3d1c', star: '#4a3d1c', text: '#4a3d1c' },
    slate: { board: '#9db4d0', line: '#2e3d4f', border: '#1d2a38', star: '#1d2a38', text: '#1d2a38' },
  };
  const T = THEMES[theme] || THEMES.classic;
  // 裁剪：外扩 1 格；无棋子时按全盘
  let ox = 0, oy = 0, n = size;
  if (crop && stones.length > 0) {
    const xs = stones.map((s) => s.x);
    const ys = stones.map((s) => s.y);
    ox = Math.max(0, Math.min(...xs) - 1);
    oy = Math.max(0, Math.min(...ys) - 1);
    n = Math.max(Math.max(...xs) - ox, Math.max(...ys) - oy) + 2; // 各轴独立包围盒
    if (n < 5) n = 5;
    if (ox + n > size) ox = size - n;
    if (oy + n > size) oy = size - n;
  }
  const pad = coord ? Math.round(px * 0.075) : Math.round(px * 0.045);
  const grid = px - pad * 2;
  const cell = grid / (n - 1);
  const X = (i) => pad + (i - ox) * cell;
  const Y = (j) => pad + (j - oy) * cell;
  const r = cell * 0.46;
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${px} ${px}" width="${px}" height="${px}">`);
  parts.push(`<rect width="${px}" height="${px}" fill="${T.board}"/>`);
  let lines = '';
  for (let i = 0; i < n; i++) {
    lines += `<line x1="${X(i + ox)}" y1="${Y(0 + oy)}" x2="${X(i + ox)}" y2="${Y(n - 1 + oy)}" stroke="${T.line}" stroke-width="1"/>`;
    lines += `<line x1="${X(0 + ox)}" y1="${Y(i + oy)}" x2="${X(n - 1 + ox)}" y2="${Y(i + oy)}" stroke="${T.line}" stroke-width="1"/>`;
  }
  parts.push(`<g>${lines}</g>`);
  parts.push(`<rect x="${X(ox) - 1}" y="${Y(oy) - 1}" width="${grid + 2}" height="${grid + 2}" fill="none" stroke="${T.border}" stroke-width="2"/>`);
  const stars = STAR_POINTS[n] || [];
  let starSvg = '';
  for (const [sx, sy] of stars) {
    if (!crop) starSvg += `<circle cx="${X(sx)}" cy="${Y(sy)}" r="${cell * 0.09}" fill="${T.star}"/>`;
  }
  parts.push(`<g>${starSvg}</g>`);
  if (coord) {
    let cs = '';
    for (let i = 0; i < n; i++) {
      cs += `<text x="${X(i + ox)}" y="${pad * 0.62}" font-size="${cell * 0.32}" text-anchor="middle" fill="${T.text}">${GTP_LETTERS[i + ox]}</text>`;
      cs += `<text x="${pad * 0.42}" y="${Y(i + oy) + cell * 0.12}" font-size="${cell * 0.32}" text-anchor="middle" fill="${T.text}">${size - (i + oy)}</text>`;
    }
    parts.push(`<g>${cs}</g>`);
  }
  let ss = '';
  for (const s of stones) {
    if (s.x < ox || s.y < oy || s.x >= ox + n || s.y >= oy + n) continue;
    if (stoneStyle === 'convex' && s.c === 'B') {
      ss += `<circle cx="${X(s.x)}" cy="${Y(s.y)}" r="${r}" fill="#26221c" stroke="#000" stroke-width="1.2"/>`;
      ss += `<circle cx="${X(s.x) - r * 0.3}" cy="${Y(s.y) - r * 0.3}" r="${r * 0.55}" fill="#3a342c"/>`;
    } else {
      const c = s.c === 'B' ? '#1a1a1a' : '#f5f2e8';
      const stroke = s.c === 'B' ? '#000' : '#8a8577';
      ss += `<circle cx="${X(s.x)}" cy="${Y(s.y)}" r="${r}" fill="${c}" stroke="${stroke}" stroke-width="1.2"/>`;
    }
    if (last && last.x === s.x && last.y === s.y) {
      ss += `<circle cx="${X(s.x)}" cy="${Y(s.y)}" r="${r * 0.3}" fill="none" stroke="${s.c === 'B' ? '#fff' : '#000'}" stroke-width="1.5"/>`;
    }
  }
  parts.push(`<g>${ss}</g>`);
  let ms = '';
  for (const m of marks) {
    const cx = X(m.x), cy = Y(m.y), d = cell * 0.34;
    const col = '#1e3a8a';
    if (m.type === 'circle') ms += `<circle cx="${cx}" cy="${cy}" r="${d}" fill="none" stroke="${col}" stroke-width="2"/>`;
    else if (m.type === 'cross') ms += `<path d="M ${cx - d} ${cy} L ${cx + d} ${cy} M ${cx} ${cy - d} L ${cx} ${cy + d}" stroke="${col}" stroke-width="2"/>`;
    else if (m.type === 'square') ms += `<rect x="${cx - d}" y="${cy - d}" width="${2 * d}" height="${2 * d}" fill="none" stroke="${col}" stroke-width="2"/>`;
    else if (m.type === 'triangle') ms += `<polygon points="${cx},${cy - d} ${cx - d},${cy + d * 0.8} ${cx + d},${cy + d * 0.8}" fill="none" stroke="${col}" stroke-width="2"/>`;
  }
  parts.push(`<g>${ms}</g>`);
  let ls = '';
  for (const lb of labels) {
    ls += `<text x="${X(lb.x)}" y="${Y(lb.y) + cell * 0.12}" font-size="${cell * 0.42}" text-anchor="middle" fill="${lb.c === 'W' ? '#000' : '#fff'}" font-weight="bold">${lb.text}</text>`;
  }
  parts.push(`<g>${ls}</g>`);
  // 前 10 选推荐覆盖（绿圆，三档深浅，右上角序号）
  if (candidates.length > 0) {
    const topWr = candidates[0].winrate ?? 0;
    const tierColor = (c) => {
      if (c.order === 0) return '#0a5c2c'; // 1 选最深，唯一
      const d = (topWr - (c.winrate ?? 0)) * 100;
      return d <= 10 ? '#2f9e44' : '#a8e063'; // 与1选差≤10点次之，其余最浅
    };
    let cv = '';
    for (const c of candidates) {
      if (c.x < ox || c.y < oy || c.x >= ox + n || c.y >= oy + n) continue;
      const col = tierColor(c);
      cv += `<circle cx="${X(c.x)}" cy="${Y(c.y)}" r="${r * 0.98}" fill="${col}" fill-opacity="0.9"/>`;
      cv += `<text x="${X(c.x) + r * 0.5}" y="${Y(c.y) - r * 0.5 + r * 0.14}" font-size="${cell * 0.32}" text-anchor="middle" font-weight="bold" fill="#111111" stroke="#ffffff" stroke-width="0.8" paint-order="stroke">${(c.order ?? 0) + 1}</text>`;
    }
    parts.push(`<g>${cv}</g>`);
  }
  if (caption) {
    parts.push(`<text x="${px / 2}" y="${px - pad * 0.28}" font-size="${cell * 0.3}" text-anchor="middle" fill="${T.text}">${caption}</text>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

export function svgDataUri(svg) {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
