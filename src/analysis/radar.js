// 六维风格雷达图：布局/战斗/对杀/死活/计算/官子
export function radarSvg(dims, { w = 620, h = 480 } = {}) {
  const n = dims.length;
  const cx = w / 2;
  const cy = h / 2 - 10;
  const R = Math.min(w, h) / 2 - 80;
  const angle = (i) => (Math.PI * 2 * i) / n - Math.PI / 2;
  const pt = (i, r) => [cx + Math.cos(angle(i)) * r, cy + Math.sin(angle(i)) * r];
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="#faf8f2"/>`;
  // 网格（5 圈）
  for (let g = 1; g <= 5; g++) {
    const pts = [];
    for (let i = 0; i < n; i++) pts.push(pt(i, (R * g) / 5).join(','));
    out += `<polygon points="${pts.join(' ')}" fill="none" stroke="#e0d8c4" stroke-width="1"/>`;
  }
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i, R);
    out += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#e0d8c4" stroke-width="1"/>`;
  }
  // 数值多边形
  const vals = [];
  for (let i = 0; i < n; i++) {
    const s = Math.max(0, Math.min(10, dims[i].score || 0));
    vals.push(pt(i, (R * s) / 10).join(','));
  }
  out += `<polygon points="${vals.join(' ')}" fill="rgba(138,109,31,0.25)" stroke="#8a6d1f" stroke-width="2"/>`;
  // 标签
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i, R + 26);
    const d = dims[i];
    out += `<text x="${x}" y="${y}" text-anchor="middle" font-size="13" fill="#5b5344">${d.name} ${d.score != null ? d.score.toFixed(1) : ''}</text>`;
    if (d.note) {
      out += `<text x="${x}" y="${y + 16}" text-anchor="middle" font-size="10" fill="#8a8372">${d.note}</text>`;
    }
  }
  out += `<text x="${cx}" y="${h - 14}" text-anchor="middle" font-size="11" fill="#8a8372">六维能力（0-10；棋谱分析不足或未做题时相应维度按待积累计）</text></svg>`;
  return out;
}
