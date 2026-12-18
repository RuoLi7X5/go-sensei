// 题目生成：模板 → 19 路左下角映射 + 二面体变换 → 自动裁剪渲染题面/解答图
import { TEMPLATES, rankForDifficulty, RANKS, rankIndexOf } from './templates.js';
import { verifyTemplate, checkStones } from './verify.js';
import { renderSvg, svgDataUri } from '../board.js';
import { DIFFICULTY_LABELS } from './kata-validate.js';

export const BOARD_SIZE = 19;

const rng = (seed) => {
  let s = seed >>> 0 || 42;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
};

// 二面体变换：t ∈ 0..7（0 原样，1-3 旋转，4 镜像，5-7 镜像+旋转）
export function transform(x, y, t, size) {
  let [a, b] = [x, y];
  if (t & 4) a = size - 1 - a;
  const r = t & 3;
  for (let i = 0; i < r; i++) {
    const na = size - 1 - b;
    b = a;
    a = na;
  }
  return [a, b];
}

export function templateDifficulty(tpl) {
  return tpl.difficulty != null ? tpl.difficulty : (tpl.baseDifficulty ?? 3);
}
export function templateRank(tpl) {
  return tpl.rank || rankForDifficulty(templateDifficulty(tpl));
}

// 校验策略：低级题（15k–11k）规则自检即足够，无需 KataGo；10k 及以上建议校验
export function needsValidation(rank) {
  const i = rankIndexOf(rank);
  return i >= rankIndexOf('10k');
}

export function generateProblems({
  category = null,      // 大类 id
  subs = null,          // 子分支 id 数组（多选；null = 该大类全部）
  difficultyRank = null,// 档位如 '15k'（null = 不限）
  count = 1,
  seed = Date.now(),
} = {}) {
  let pool = TEMPLATES.filter((t) => !category || t.technique === category);
  if (subs && subs.length > 0) {
    const exact = pool.filter((t) => subs.includes(t.sub));
    pool = exact.length > 0 ? exact : pool;
  }
  if (difficultyRank != null) {
    const ri = RANKS.indexOf(difficultyRank);
    const exact = pool.filter((t) => Math.abs(RANKS.indexOf(templateRank(t)) - ri) <= 0);
    pool = exact.length > 0 ? exact : pool;
  }
  if (pool.length === 0) throw new Error('该选择下暂无模板（子类标注「待扩充」）');
  const rand = rng(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    const tpl = pool[Math.floor(rand() * pool.length)];
    const size = BOARD_SIZE;
    const t = Math.floor(rand() * 8);
    // 模板 9 路坐标 → 19 路左下角（小 x、大 y）
    const offY = size - tpl.boardSize;
    const map = (p) => {
      const [nx, ny] = transform(p.x, p.y, t, tpl.boardSize);
      return { x: nx, y: ny + offY, c: p.c };
    };
    const stones = tpl.stones.map(map);
    const solution = tpl.solution.map(map);
    const sc = checkStones(stones, size);
    if (!sc.ok) throw new Error(`模板 ${tpl.name} 变换后摆子异常: ${sc.why}`);
    const first = solution[0];
    const rank = templateRank(tpl);
    const problemSvg = renderSvg({
      size, stones, last: first, crop: true, px: 640,
      caption: `${tpl.name} · ${tpl.mover === 'B' ? '黑先' : '白先'} · ${rank}`,
    });
    const seqStones = [...stones];
    const labels = [];
    const marks = [];
    for (let k = 0; k < solution.length; k++) {
      const sp = solution[k];
      seqStones.push(sp);
      labels.push({ x: sp.x, y: sp.y, c: sp.c, text: String(k + 1) });
      if (k === solution.length - 1) marks.push({ x: sp.x, y: sp.y, type: 'triangle' });
    }
    const answerSvg = renderSvg({ size, stones: seqStones, labels, marks, crop: true, px: 640, caption: `${tpl.name} · 解答` });
    const selfcheck = verifyTemplate({ ...tpl });
    out.push({
      templateId: tpl.id,
      technique: tpl.technique,
      category: tpl.technique,
      sub: tpl.sub,
      name: tpl.name,
      mover: tpl.mover,
      size,
      stones,
      solution,
      problemSvg: svgDataUri(problemSvg),
      answerSvg: svgDataUri(answerSvg),
      note: tpl.note,
      selfcheck,
      validated: false,
      difficulty: templateDifficulty(tpl),
      rank,
      autoValidate: needsValidation(rank),
    });
  }
  return out;
}
