// 极简围棋规则引擎：气、串、提子、落子合法性（用于模板自检与题目判定）
export class MiniBoard {
  constructor(size, stones = []) {
    this.size = size;
    this.grid = Array.from({ length: size }, () => Array(size).fill(null));
    for (const s of stones) this.grid[s.y][s.x] = s.c;
  }
  get(x, y) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return undefined;
    return this.grid[y][x];
  }
  neighbors(x, y) {
    return [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < this.size && b < this.size);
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
    const g = this.group(x, y);
    const libs = new Set();
    for (const [a, b] of g) {
      for (const [na, nb] of this.neighbors(a, b)) {
        if (this.get(na, nb) === null) libs.add(`${na},${nb}`);
      }
    }
    return [...libs].map((k) => k.split(',').map(Number));
  }
  // 尝试落子：返回 { ok, board, captured }；非法（自杀/已有子）返回 { ok:false }
  play(color, x, y) {
    if (this.get(x, y) !== null) return { ok: false, reason: 'occupied' };
    const b = new MiniBoard(this.size, this.stones());
    b.grid[y][x] = color;
    // 提掉对方无气串
    let captured = [];
    for (const [na, nb] of b.neighbors(x, y)) {
      if (b.get(na, nb) && b.get(na, nb) !== color) {
        if (b.liberties(na, nb).length === 0) {
          const g = b.group(na, nb);
          for (const [ga, gb] of g) b.grid[gb][ga] = null;
          captured = captured.concat(g);
        }
      }
    }
    if (b.liberties(x, y).length === 0) return { ok: false, reason: 'suicide' };
    return { ok: true, board: b, captured };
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
}
