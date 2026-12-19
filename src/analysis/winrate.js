// 单一图表双曲线：黑方胜率曲线（蓝，左轴 %）+ 黑方目差领先曲线（黄，右轴 目）；红点=明显失误手
export function winrateSvg(moves, { w = 640, h = 300, threshold = null } = {}) {
  const rows = moves.filter((m) => m.scoreLead != null && Number.isFinite(m.scoreLead));
  if (rows.length < 2) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
      <rect width="${w}" height="${h}" fill="#faf8f2"/>
      <text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="15" fill="#8a8372">分析后显示胜率 / 目差曲线</text>
    </svg>`;
  }
  const pad = { l: 40, r: 40, t: 26, b: 26 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;
  // 数据
  const wrPts = [{ i: 0, v: 0.5 }];
  const leadPts = [{ i: 0, v: 0 }];
  let wr = 0.5, blackLead = 0;
  for (const m of rows) {
    if (m.winrateLoss != null && Number.isFinite(m.winrateLoss)) {
      wr += m.color === 'B' ? -m.winrateLoss : m.winrateLoss;
    }
    blackLead = m.color === 'W' ? m.scoreLead : -m.scoreLead;
    wrPts.push({ i: m.no, v: wr });
    leadPts.push({ i: m.no, v: blackLead });
  }
  const maxAbs = Math.max(5, ...leadPts.map((p) => Math.abs(p.v))) * 1.15;
  const X = (i) => pad.l + (i / rows.length) * iw;
  const YW = (v) => pad.t + (1 - Math.max(0, Math.min(1, v))) * ih;
  const YL = (v) => pad.t + (1 - (v + maxAbs) / (2 * maxAbs)) * ih;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="#faf8f2"/>`;
  // 左轴：胜率 %（0/25/50/75/100 网格）
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    out += `<line x1="${pad.l}" y1="${YW(v)}" x2="${w - pad.r}" y2="${YW(v)}" stroke="#e6dfce" stroke-width="1"/>
      <text x="${pad.l - 5}" y="${YW(v) + 4}" text-anchor="end" font-size="10" fill="#1e6f9f">${Math.round(v * 100)}%</text>`;
  }
  // 右轴：目差（±maxAbs）
  for (const v of [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs]) {
    out += `<text x="${w - pad.r + 5}" y="${YL(v) + 4}" font-size="10" fill="#b8860b">${v > 0 ? '+' : ''}${v.toFixed(1)}</text>`;
  }
  // 胜率曲线（蓝）
  const wrPath = wrPts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${X(p.i)},${YW(p.v)}`).join(' ');
  out += `<path d="${wrPath}" fill="none" stroke="#1e6f9f" stroke-width="2"/>`;
  // 目差曲线（黄）
  const leadPath = leadPts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${X(p.i)},${YL(p.v)}`).join(' ');
  out += `<path d="${leadPath}" fill="none" stroke="#d9a300" stroke-width="2"/>`;
  // 失误红点（画在目差曲线上）
  const th = threshold ?? (rows.reduce((a, m) => a + (Number.isFinite(m.pointsLost) ? m.pointsLost : 0), 0) / rows.length) * 1.2;
  for (const m of rows) {
    if (m.pointsLost != null && Number.isFinite(m.pointsLost) && m.pointsLost >= Math.max(0.5, th)) {
      out += `<circle cx="${X(m.no)}" cy="${YL(m.color === 'W' ? m.scoreLead : -m.scoreLead)}" r="4" fill="#b43a2a"/>`;
    }
  }
  // x 轴手数
  const step = Math.max(1, Math.ceil(rows.length / 10));
  for (let i = 0; i <= rows.length; i += step) {
    out += `<text x="${X(i)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="#8a8372">${i}</text>`;
  }
  // 图例
  out += `<rect x="${pad.l}" y="${pad.t - 16}" width="10" height="10" fill="#1e6f9f"/>
    <text x="${pad.l + 14}" y="${pad.t - 7}" font-size="11" fill="#5b5344">黑方胜率（左轴 %）</text>
    <rect x="${pad.l + 150}" y="${pad.t - 16}" width="10" height="10" fill="#d9a300"/>
    <text x="${pad.l + 164}" y="${pad.t - 7}" font-size="11" fill="#5b5344">黑方目差（右轴 目，红点=失误）</text>`;
  out += '</svg>';
  return out;
}
