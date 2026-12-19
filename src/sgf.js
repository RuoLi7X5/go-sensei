// SGF 解析：提取主变手数、贴目、对局信息、让子与摆子
import sgflib from '@sabaki/sgf';

const { parse } = sgflib;

const COL_INDEX = {};
'abcdefghijklmnopqrs'.split('').forEach((c, i) => (COL_INDEX[c] = i));

function num(v) {
  if (v == null) return null;
  if (Array.isArray(v)) v = v[0];
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function str(v) {
  if (v == null) return null;
  if (Array.isArray(v)) v = v[0];
  return v === '' ? null : String(v);
}

function moveOf(node, color, size, flip = false) {
  const raw = node.data[color];
  if (!raw) return null;
  const first = raw[0];
  if (first === undefined || first === null) return null;
  if (Array.isArray(first)) {
    if (first.length === 0) return { pass: true };
    if (first.length === 2 && typeof first[0] === 'number') return { x: first[0], y: first[1] };
    if (Array.isArray(first[0]) && first[0].length === 2) return { x: first[0][0], y: first[0][1] };
    return null;
  }
  if (typeof first === 'string') return parseVertexStr(first, size, flip);
  return null;
}

function parseVertexStr(s, size, flip = false) {
  if (s === '' || s === 'tt') return { pass: true };
  if (s.length < 2) return null;
  const x = COL_INDEX[s[0]];
  const row = COL_INDEX[s[1]];
  if (x === undefined || row === undefined) return null;
  // 野狐导出的 SGF 行坐标上下颠倒（AP[foxwq] 标记），需翻转
  return { x, y: flip ? row : size - 1 - row };
}

export function extractGame(text) {
  const roots = parse(text);
  if (!roots || roots.length === 0) throw new Error('SGF 解析失败：无棋谱');
  const root = roots[0];
  const data = root.data || {};
  const size = num(data.SZ) || 19;
  let komi = num(data.KM) ?? 0;
  // 中文平台常见写法：KM[75]=7.5目、KM[375]=3.75目（省略小数点）
  // 无小数点且数值 ≥20 时按 10 的幂还原到 20 以下
  if (Number.isFinite(komi)) {
    const raw = String((data.KM || [])[0] ?? '');
    if (!raw.includes('.')) {
      const neg = komi < 0;
      let k = Math.abs(komi);
      while (k >= 20) k /= 10;
      komi = neg ? -k : k;
    }
  }
  // 中国规则贴子（如 3.75 子）→ 贴目 ×2（3.75子 = 7.5目）
  if (Number.isFinite(komi) && komi > 0 && komi < 5) komi *= 2;
  const handicap = num(data.HA) ?? 0;
  const app = (data.AP || []).map((v) => String(v)).join(' ');
  const flip = /foxwq/i.test(app);

  const setupB = (data.AB || []).map((v) => parseVertexStr(String(v), size, flip)).filter((v) => v && !v.pass);
  const setupW = (data.AW || []).map((v) => parseVertexStr(String(v), size, flip)).filter((v) => v && !v.pass);

  const moves = [];
  let node = root;
  let branches = 0;
  while (node) {
    const kids = node.children || [];
    branches += Math.max(0, kids.length - 1);
    if (kids.length === 0) break;
    node = kids[0];
    const b = moveOf(node, 'B', size, flip);
    const w = moveOf(node, 'W', size, flip);
    if (b) moves.push({ color: 'B', ...b });
    if (w) moves.push({ color: 'W', ...w });
  }

  return {
    size,
    komi,
    handicap,
    black: str(data.PB) || '黑',
    white: str(data.PW) || '白',
    result: str(data.RE) || '',
    date: str(data.DT) || '',
    event: str(data.EV) || '',
    setupB,
    setupW,
    moves,
    branches,
    finalStones: buildFinalStones(setupB, setupW, moves),
  };
}

function buildFinalStones(setupB, setupW, moves) {
  const board = new Map();
  const key = (x, y) => `${x},${y}`;
  for (const s of setupB) board.set(key(s.x, s.y), 'B');
  for (const s of setupW) board.set(key(s.x, s.y), 'W');
  for (const m of moves) {
    if (m.pass) continue;
    board.set(key(m.x, m.y), m.color);
  }
  const stones = [];
  for (const [k, c] of board) {
    const [x, y] = k.split(',').map(Number);
    stones.push({ x, y, c });
  }
  return stones;
}
