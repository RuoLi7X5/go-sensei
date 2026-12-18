// 成长曲线：SVG 折线图（各阶段平均目差损失随棋谱数量的变化，越低越好）
import { rankForAvgLoss } from './rank.js';

export function growthSvg(rows, { w = 640, h = 340 } = {}) {
  const clean = rows
    .map((r, i) => ({ i, ...r, overall: avgOf(r.openLoss, r.midLoss, r.endLoss) }))
    .filter((r) => r.overall != null);
  if (clean.length < 2) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
      <rect width="${w}" height="${h}" fill="#faf8f2"/>
      <text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="16" fill="#8a8372">分析过的棋谱 ≥2 盘后显示成长曲线</text>
    </svg>`;
  }
  const pad = { l: 46, r: 14, t: 18, b: 44 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;
  const series = [
    { name: '总体', key: 'overall', color: '#26221c' },
    { name: '布局', key: 'openLoss', color: '#1e6f9f' },
    { name: '中盘', key: 'midLoss', color: '#b4541f' },
    { name: '官子', key: 'endLoss', color: '#4a7c3a' },
  ];
  const allVals = clean.flatMap((r) => series.map((s) => r[s.key]).filter((v) => v != null));
  const maxV = Math.max(2, Math.max(...allVals) * 1.15);
  const X = (i) => pad.l + (clean.length === 1 ? iw / 2 : (i / (clean.length - 1)) * iw);
  const Y = (v) => pad.t + (1 - Math.min(1, v / maxV)) * ih;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="#faf8f2"/>`;
  for (let g = 0; g <= 4; g++) {
    const y = pad.t + (g / 4) * ih;
    const v = maxV * (1 - g / 4);
    out += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#e6dfce" stroke-width="1"/>
      <text x="${pad.l - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="#8a8372">${v.toFixed(1)}</text>`;
  }
  for (const s of series) {
    const pts = clean.map((r, i) => (r[s.key] == null ? null : [X(i), Y(r[s.key])]));
    let path = '';
    for (const p of pts) {
      if (!p) continue;
      path += path === '' ? `M ${p[0]},${p[1]}` : ` L ${p[0]},${p[1]}`;
    }
    if (path) out += `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="2"/>`;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i]) out += `<circle cx="${pts[i][0]}" cy="${pts[i][1]}" r="3" fill="${s.color}"/>`;
    }
  }
  const step = Math.max(1, Math.ceil(clean.length / 8));
  for (let i = 0; i < clean.length; i += step) {
    out += `<text x="${X(i)}" y="${h - pad.b + 18}" text-anchor="middle" font-size="10" fill="#8a8372">#${i + 1}</text>
      <text x="${X(i)}" y="${h - pad.b + 32}" text-anchor="middle" font-size="10" fill="#8a6d1f">${rankForAvgLoss(clean[i].overall).label}</text>`;
  }
  let lx = pad.l;
  for (const s of series) {
    out += `<rect x="${lx}" y="${h - 14}" width="10" height="10" fill="${s.color}"/>
      <text x="${lx + 14}" y="${h - 5}" font-size="11" fill="#5b5344">${s.name}</text>`;
    lx += 64;
  }
  out += `<text x="${pad.l}" y="${pad.t - 6}" font-size="12" fill="#5b5344">平均每手目差损失（越低越好）</text></svg>`;
  return out;
}

function avgOf(...vals) {
  const v = vals.filter((x) => x != null && Number.isFinite(x));
  if (v.length === 0) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}
