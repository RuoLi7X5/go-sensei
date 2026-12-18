// 题目模板（0-based 坐标，boardSize 为模板坐标系大小；生成时映射到 19 路左下角）
// 每个模板：{ technique(大类), sub(子分支), name, mover, stones, solution, baseDifficulty }
export const TEMPLATES = [
  {
    id: 'double-atari',
    technique: 'capture',
    sub: 'double-atari',
    name: '双打吃',
    baseDifficulty: 2,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 3, y: 3, c: 'B' }, { x: 4, y: 2, c: 'B' },
      { x: 4, y: 3, c: 'W' },
      { x: 5, y: 4, c: 'W' },
      { x: 5, y: 5, c: 'B' }, { x: 6, y: 4, c: 'B' },
    ],
    solution: [{ x: 4, y: 4, c: 'B' }],
    note: '黑 1 同时打吃两块白棋，白只能救一块。',
  },
  {
    id: 'double-atari-diag',
    technique: 'capture',
    sub: 'double-atari',
    name: '双打吃（对角）',
    baseDifficulty: 2,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 3, y: 4, c: 'B' }, { x: 4, y: 3, c: 'B' }, { x: 4, y: 5, c: 'B' },
      { x: 3, y: 3, c: 'W' }, { x: 4, y: 4, c: 'W' }, { x: 5, y: 5, c: 'W' },
    ],
    solution: [{ x: 2, y: 3, c: 'B' }],
    note: '黑 1 同时打吃斜列两块白棋，白只能救一块，黑吃另一块。',
  },
  {
    id: 'ladder-side',
    technique: 'capture',
    sub: 'ladder',
    name: '征吃（边路）',
    baseDifficulty: 3,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 4, y: 6, c: 'B' }, { x: 3, y: 7, c: 'B' },
      { x: 2, y: 5, c: 'B' }, { x: 2, y: 4, c: 'B' }, { x: 2, y: 3, c: 'B' },
      { x: 2, y: 2, c: 'B' }, { x: 2, y: 1, c: 'B' }, { x: 4, y: 1, c: 'B' },
      { x: 3, y: 6, c: 'W' },
    ],
    solution: [
      { x: 2, y: 6, c: 'B' }, { x: 3, y: 5, c: 'W' }, { x: 4, y: 5, c: 'B' },
      { x: 3, y: 4, c: 'W' }, { x: 4, y: 4, c: 'B' }, { x: 3, y: 3, c: 'W' },
      { x: 4, y: 3, c: 'B' }, { x: 3, y: 2, c: 'W' }, { x: 4, y: 2, c: 'B' },
      { x: 3, y: 1, c: 'W' }, { x: 3, y: 0, c: 'B' },
    ],
    note: '黑 1 征吃：白每手只有一口气被迫逃，至边上黑 11 提净。',
  },
  {
    id: 'embrace',
    technique: 'capture',
    sub: 'embrace',
    name: '抱吃',
    baseDifficulty: 1,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 2, y: 4, c: 'B' }, { x: 3, y: 3, c: 'B' },
      { x: 4, y: 3, c: 'B' }, { x: 4, y: 5, c: 'B' },
      { x: 4, y: 4, c: 'W' },
    ],
    solution: [{ x: 5, y: 4, c: 'B' }],
    note: '黑 1 抱吃：白 2 逃出后仍只有一口气（黑 3 位可提），白无法逃脱。',
  },
  {
    id: 'geta',
    technique: 'capture',
    sub: 'geta',
    name: '枷吃',
    baseDifficulty: 3,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 3, y: 4, c: 'B' }, { x: 4, y: 3, c: 'B' }, { x: 5, y: 3, c: 'B' },
      { x: 4, y: 6, c: 'B' }, { x: 6, y: 4, c: 'B' }, { x: 3, y: 6, c: 'B' },
      { x: 2, y: 5, c: 'B' },
      { x: 4, y: 4, c: 'W' },
    ],
    solution: [{ x: 5, y: 5, c: 'B' }],
    note: '黑 1 飞枷：白从任何方向突围，黑都能顺势打吃提净（枷吃）。',
  },
  {
    id: 'cut-atari',
    technique: 'capture',
    sub: 'cut-capture',
    name: '断吃',
    baseDifficulty: 2,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 3, y: 6, c: 'B' }, { x: 4, y: 3, c: 'B' }, { x: 4, y: 5, c: 'B' },
      { x: 3, y: 3, c: 'W' }, { x: 3, y: 5, c: 'W' },
    ],
    solution: [{ x: 3, y: 4, c: 'B' }],
    note: '黑 1 断吃：切断两块白棋联络的同时打吃下方白棋，白顾此失彼。',
  },
  {
    id: 'connect-and-die',
    technique: 'capture',
    sub: 'connect-and-die',
    name: '接不归',
    baseDifficulty: 3,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 5, y: 5, c: 'B' }, { x: 4, y: 4, c: 'B' },
      { x: 2, y: 5, c: 'B' }, { x: 3, y: 6, c: 'B' }, { x: 2, y: 4, c: 'B' },
      { x: 4, y: 5, c: 'W' }, { x: 3, y: 4, c: 'W' },
    ],
    solution: [{ x: 4, y: 6, c: 'B' }, { x: 3, y: 5, c: 'W' }, { x: 3, y: 3, c: 'B' }],
    note: '黑 1 打吃，白 2 接（接不归），黑 3 提掉整块三子。',
  },
  {
    id: 'snapback',
    technique: 'capture',
    sub: 'snapback',
    name: '倒扑',
    baseDifficulty: 3,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 4, y: 2, c: 'B' }, { x: 3, y: 3, c: 'B' }, { x: 5, y: 2, c: 'B' },
      { x: 6, y: 3, c: 'B' }, { x: 6, y: 4, c: 'B' }, { x: 6, y: 5, c: 'B' },
      { x: 5, y: 6, c: 'B' }, { x: 4, y: 6, c: 'B' }, { x: 2, y: 5, c: 'B' },
      { x: 3, y: 6, c: 'B' }, { x: 2, y: 4, c: 'B' },
      { x: 4, y: 3, c: 'W' }, { x: 5, y: 3, c: 'W' }, { x: 5, y: 4, c: 'W' },
      { x: 5, y: 5, c: 'W' }, { x: 4, y: 5, c: 'W' }, { x: 3, y: 5, c: 'W' },
    ],
    solution: [{ x: 4, y: 4, c: 'B' }, { x: 3, y: 4, c: 'W' }, { x: 4, y: 4, c: 'B' }],
    note: '黑 1 扑入打吃；白 2 提掉黑 1，黑 3 反提整块白棋（倒扑）。',
  },
  {
    id: 'straight-three',
    technique: 'life-death',
    sub: 'straight-three',
    name: '直三要点',
    baseDifficulty: 1,
    mover: 'W',
    boardSize: 9,
    stones: [
      { x: 2, y: 2, c: 'B' }, { x: 3, y: 1, c: 'B' }, { x: 4, y: 1, c: 'B' }, { x: 5, y: 1, c: 'B' }, { x: 6, y: 2, c: 'B' },
      { x: 3, y: 3, c: 'B' }, { x: 4, y: 3, c: 'B' }, { x: 5, y: 3, c: 'B' },
      { x: 2, y: 3, c: 'W' }, { x: 6, y: 3, c: 'W' }, { x: 2, y: 1, c: 'W' }, { x: 6, y: 1, c: 'W' },
    ],
    solution: [{ x: 4, y: 2, c: 'W' }],
    note: '白 1 点直三中间要点，黑眼位被破，成死棋。',
  },
  {
    id: 'bent-three',
    technique: 'life-death',
    sub: 'bent-three',
    name: '弯三要点',
    baseDifficulty: 1,
    mover: 'W',
    boardSize: 9,
    stones: [
      { x: 4, y: 2, c: 'B' }, { x: 3, y: 3, c: 'B' }, { x: 5, y: 3, c: 'B' },
      { x: 3, y: 4, c: 'B' }, { x: 4, y: 5, c: 'B' }, { x: 6, y: 4, c: 'B' }, { x: 5, y: 5, c: 'B' },
      { x: 6, y: 3, c: 'W' }, { x: 5, y: 2, c: 'W' }, { x: 3, y: 5, c: 'W' }, { x: 4, y: 6, c: 'W' },
    ],
    solution: [{ x: 4, y: 4, c: 'W' }],
    note: '白 1 点弯三拐弯处要点，黑眼位被破，成死棋。',
  },
  {
    id: 't-four',
    technique: 'life-death',
    sub: 't-four',
    name: '丁四要点',
    baseDifficulty: 2,
    mover: 'W',
    boardSize: 9,
    stones: [
      { x: 4, y: 2, c: 'B' }, { x: 5, y: 3, c: 'B' }, { x: 3, y: 3, c: 'B' },
      { x: 2, y: 4, c: 'B' }, { x: 3, y: 5, c: 'B' }, { x: 4, y: 5, c: 'B' },
      { x: 6, y: 4, c: 'B' }, { x: 5, y: 5, c: 'B' },
      { x: 6, y: 3, c: 'W' }, { x: 5, y: 2, c: 'W' }, { x: 2, y: 5, c: 'W' }, { x: 3, y: 6, c: 'W' },
    ],
    solution: [{ x: 4, y: 4, c: 'W' }],
    note: '白 1 点丁四中心要点，黑眼位被破，成死棋。',
  },
  {
    id: 'bulky-five',
    technique: 'life-death',
    sub: 'bulky-five',
    name: '刀把五要点',
    baseDifficulty: 2,
    mover: 'W',
    boardSize: 9,
    stones: [
      { x: 4, y: 2, c: 'B' }, { x: 5, y: 3, c: 'B' }, { x: 3, y: 3, c: 'B' },
      { x: 2, y: 4, c: 'B' }, { x: 3, y: 5, c: 'B' }, { x: 4, y: 6, c: 'B' },
      { x: 5, y: 5, c: 'B' }, { x: 6, y: 4, c: 'B' },
      { x: 6, y: 3, c: 'W' }, { x: 5, y: 2, c: 'W' }, { x: 2, y: 5, c: 'W' }, { x: 3, y: 6, c: 'W' },
    ],
    solution: [{ x: 4, y: 4, c: 'W' }],
    note: '白 1 点刀把五中心要点，黑眼位被破，成死棋。',
  },
  {
    id: 'indirect-connect',
    technique: 'tesuji',
    sub: 'connection',
    name: '间接联络',
    baseDifficulty: 4,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 2, y: 2, c: 'B' },
      { x: 3, y: 2, c: 'W' },
      { x: 3, y: 4, c: 'B' },
    ],
    anchor: [{ x: 2, y: 2 }, { x: 3, y: 4 }],
    solution: [{ x: 2, y: 3, c: 'B' }],
    note: '黑 1 尖，两块黑棋取得联络；白无论从哪边切断，黑都能一手连回。',
  },
  {
    id: 'endgame-capture',
    technique: 'endgame',
    sub: 'endgame-simple',
    name: '一路提子（简单官子）',
    baseDifficulty: 1,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 3, y: 8, c: 'B' }, { x: 5, y: 8, c: 'B' },
      { x: 4, y: 8, c: 'W' },
    ],
    solution: [{ x: 4, y: 7, c: 'B' }],
    note: '黑 1 一路扳提白子，是常见的边线官子手段。',
  },
  {
    id: 'endgame-sente',
    technique: 'endgame',
    sub: 'endgame-sente',
    name: '先手官子（一路扳）',
    baseDifficulty: 2,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 3, y: 8, c: 'B' }, { x: 4, y: 8, c: 'B' },
      { x: 5, y: 8, c: 'W' },
    ],
    solution: [{ x: 5, y: 7, c: 'B' }],
    note: '黑 1 一路扳打吃，白须应一手，黑得先手官子便宜。',
  },
  {
    id: 'cut-tesuji',
    technique: 'tesuji',
    sub: 'cut-tesuji',
    name: '切断手筋',
    baseDifficulty: 3,
    mover: 'B',
    boardSize: 9,
    stones: [
      { x: 3, y: 5, c: 'B' }, { x: 5, y: 5, c: 'B' },
      { x: 3, y: 4, c: 'W' }, { x: 5, y: 4, c: 'W' },
    ],
    solution: [{ x: 4, y: 4, c: 'B' }],
    note: '黑 1 切断两块白棋的联络，且断子自身安全（白无法吃掉）。',
  },
];

// 大类 → 子分支（多选）；暂无模板的子类在 UI 标注「待扩充」
export const CATEGORIES = [
  {
    id: 'capture', name: '吃子',
    children: [
      { id: 'ladder', name: '征吃' }, { id: 'geta', name: '枷吃' },
      { id: 'double-atari', name: '双打吃' }, { id: 'embrace', name: '抱吃' },
      { id: 'cut-capture', name: '断吃' }, { id: 'connect-and-die', name: '接不归' },
      { id: 'snapback', name: '倒扑' },
    ],
  },
  {
    id: 'tesuji', name: '手筋',
    children: [
      { id: 'connection', name: '连接手筋' }, { id: 'cut-tesuji', name: '切断手筋' },
    ],
  },
  {
    id: 'life-death', name: '死活',
    children: [
      { id: 'straight-three', name: '直三' }, { id: 'bent-three', name: '弯三' },
      { id: 't-four', name: '丁四' }, { id: 'bulky-five', name: '刀把五' }, { id: 'square-four', name: '方四' },
    ],
  },
  {
    id: 'endgame', name: '官子',
    children: [
      { id: 'endgame-simple', name: '简单官子' }, { id: 'endgame-sente', name: '先手官子' },
    ],
  },
];

// 15k → 6d 档位（21 档）
export const RANKS = [];
for (let k = 15; k >= 1; k--) RANKS.push(k + 'k');
for (let d = 1; d <= 6; d++) RANKS.push(d + 'd');

// 模板基础难度 1-5 → 初始档位
export const BASE_RANK_OF_DIFF = { 1: '15k', 2: '11k', 3: '6k', 4: '1d', 5: '5d' };
export function rankForDifficulty(diff) {
  return BASE_RANK_OF_DIFF[diff] || '6k';
}
export function rankIndexOf(rank) {
  return RANKS.indexOf(rank);
}
