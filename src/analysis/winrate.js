// 黑方目差领先曲线（scoreLead 累计）SVG；红点=明显失误（points_lost 超过阈值的手）
export function winrateSvg(moves, { w = 640, h = 260, threshold = null } = {}) {
  const rows = moves.filter((m) => m.scoreLead != null && Number.isFinite(m.scoreLead));
  if (rows.length < 2) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
      <rect width="${w}" height="${h}" fill="#faf8f2"/>
      <text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="15" fill="#8a8372">分析后显示黑方领先目数曲线</text>
    </svg>`;
  }
  const pad = { l: 42, r: 12, t: 14, b: 30 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;
  // 黑方视角领先：score_lead 是「下一手方」视角（下一手方 = 该手颜色相反）
  const pts = [{ i: 0, lead: 0 }];
  let blackLead = 0;
  for (const m of rows) {
    blackLead = m.color === 'W' ? m.scoreLead : -m.scoreLead;
    pts.push({ i: m.no, lead: blackLead });
  }
  const maxAbs = Math.max(5, ...pts.map((p) => Math.abs(p.lead))) * 1.15;
  const X = (i) => pad.l + (i / rows.length) * iw;
  const Y = (v) => pad.t + (1 - (v + maxAbs) / (2 * maxAbs)) * ih;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="#faf8f2"/>`;
  // 零线 + 网格
  out += `<line x1="${pad.l}" y1="${Y(0)}" x2="${w - pad.r}" y2="${Y(0)}" stroke="#c8bfa8" stroke-width="1" stroke-dasharray="4 3"/>`;
  for (const v of [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs]) {
    out += `<text x="${pad.l - 5}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="#8a8372">${v > 0 ? '+' : ''}${v.toFixed(1)}</text>`;
  }
  const path = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${X(p.i)},${Y(p.lead)}`).join(' ');
  out += `<path d="${path}" fill="none" stroke="#26221c" stroke-width="2"/>`;
  // 失误点（pointsLost ≥ 阈值）
  const th = threshold ?? (rows.reduce((a, m) => a + (Number.isFinite(m.pointsLost) ? m.pointsLost : 0), 0) / rows.length) * 1.2;
  for (const m of rows) {
    if (m.pointsLost != null && Number.isFinite(m.pointsLost) && m.pointsLost >= Math.max(0.5, th)) {
      const y = Y(m.color === 'W' ? m.scoreLead : -m.scoreLead);
      out += `<circle cx="${X(m.no)}" cy="${y}" r="4" fill="#b43a2a"/>`;
    }
  }
  const step = Math.max(1, Math.ceil(rows.length / 10));
  for (let i = 0; i <= rows.length; i += step) {
    out += `<text x="${X(i)}" y="${h - pad.b + 15}" text-anchor="middle" font-size="10" fill="#8a8372">${i}</text>`;
  }
  out += `<text x="${pad.l}" y="${pad.t - 5}" font-size="12" fill="#5b5344">黑方领先目数（红点=明显失误手）</text></svg>`;
  return out;
}
