// 题目 → SGF（摆子 + 解答主变），可导入 Lizzie/野狐等工具练习
import { sgfVertex } from '../board.js';

export function problemToSgf({ size, stones, solution, mover, name, note }) {
  const black = stones.filter((s) => s.c === 'B');
  const white = stones.filter((s) => s.c === 'W');
  const props = [];
  props.push('GM[1]FF[4]CA[UTF-8]AP[go-sensei:0.1]');
  props.push(`SZ[${size}]`);
  props.push(`PB[${mover === 'B' ? '解答方' : '题面黑'}]`);
  props.push(`PW[${mover === 'W' ? '解答方' : '题面白'}]`);
  if (name) props.push(`GN[${name}]`);
  if (note) props.push(`GC[${note}]`);
  if (black.length) props.push('AB[' + black.map((s) => sgfVertex(s.x, s.y, size)).join('][') + ']');
  if (white.length) props.push('AW[' + white.map((s) => sgfVertex(s.x, s.y, size)).join('][') + ']');
  const moves = solution.map((s, i) => `;${s.c}[${sgfVertex(s.x, s.y, size)}]`).join('');
  return `(${props.join('')}${moves})`;
}
