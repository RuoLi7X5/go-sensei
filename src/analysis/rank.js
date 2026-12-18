// 平均每手目差损失（KataGo scoreLead 口径）→ 段位（社区标定近似，可在 config 调整）
// 参考 KataGo 官方人类段位研究（https://github.com/lightvector/KataGo#human-strength）近似标定
const RANK_TABLE = [
  [0.05, '9D', '职业级'],
  [0.12, '8D'],
  [0.2, '7D'],
  [0.3, '6D'],
  [0.45, '5D'],
  [0.65, '4D'],
  [0.9, '3D'],
  [1.2, '2D'],
  [1.6, '1D'],
  [2.1, '1K'],
  [2.7, '2K'],
  [3.5, '3K'],
  [4.5, '4K'],
  [5.7, '5K'],
  [7.0, '6K'],
  [8.5, '7K'],
  [10.0, '8K'],
  [12.0, '9K'],
  [14.0, '10K'],
  [16.0, '12K'],
  [18.0, '14K'],
  [20.0, '16K'],
  [22.0, '18K'],
  [24.0, '20K'],
];

export function rankForAvgLoss(avgLoss) {
  if (avgLoss == null || !Number.isFinite(avgLoss)) return { label: '—', desc: '无数据' };
  const v = Math.max(0, avgLoss);
  if (v <= RANK_TABLE[0][0]) return { label: RANK_TABLE[0][1], desc: RANK_TABLE[0][2] || '', loss: v };
  const last = RANK_TABLE[RANK_TABLE.length - 1];
  if (v >= last[0]) return { label: last[1] + '+', desc: '入门以下', loss: v };
  for (let i = 1; i < RANK_TABLE.length; i++) {
    if (v <= RANK_TABLE[i][0]) {
      const [x0, l0] = RANK_TABLE[i - 1];
      const [x1, l1] = RANK_TABLE[i];
      const mid = (x0 + x1) / 2;
      return { label: v <= mid ? l0 : l1, loss: v };
    }
  }
  return { label: '—', loss: v };
}
