// 野狐围棋分享链接 → SGF
// 历史棋谱（已结束）走公开 API；进行中对局 API 返回错误码 101200（暂不支持）
const FETCH_SGF = 'https://h5.foxwq.com/yehuDiamond/chessbook_local/YHWQFetchChess';
const FETCH_SUMMARY = 'https://h5.foxwq.com/yehuDiamond/chessbook_local/FetchChessSummaryByChessID';

export function looksLikeFoxUrl(text) {
  return /foxwq\.com/i.test(String(text || ''));
}

export function parseFoxUrl(url) {
  const m = /(?:chessid|chess_id|chessID)[=/](\d{6,25})/i.exec(String(url));
  if (!m) return null;
  return { chessid: m[1] };
}

export async function fetchFoxSgf(chessid) {
  const res = await fetch(`${FETCH_SGF}?chessid=${encodeURIComponent(chessid)}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'go-sensei/0.1' },
  });
  if (!res.ok) {
    const e = new Error(`野狐接口 HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  const data = await res.json();
  if (data && typeof data === 'object' && data.result !== 0) {
    if (data.result === 101200) throw new Error('该对局进行中或已不可用（野狐仅对已结束棋谱开放下载）');
    throw new Error(`野狐返回错误码 ${data.result}`);
  }
  const sgf = typeof data.chess === 'string' ? data.chess : data && data.chess ? data.chess[0] : null;
  if (!sgf || !String(sgf).includes(';')) throw new Error('野狐未返回棋谱内容');
  return String(sgf);
}

export async function fetchFoxSummary(chessid) {
  try {
    const res = await fetch(`${FETCH_SUMMARY}?chessid=${encodeURIComponent(chessid)}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'go-sensei/0.1' },
    });
    if (!res.ok) return null;
    const d = await res.json();
    return d && d.result === 0 ? d : null;
  } catch {
    return null;
  }
}

export async function foxUrlToSgf(url) {
  const parsed = parseFoxUrl(url);
  if (!parsed) throw new Error('链接里没找到 chessid（请复制野狐「分享→复制链接」的完整地址）');
  return fetchFoxSgf(parsed.chessid);
}

// 按 UID 拉取公开棋谱列表（type=1：全部）
export async function fetchFoxGameList(uid, { limit = 10 } = {}) {
  const url = `https://h5.foxwq.com/yehuDiamond/chessbook_local/YHWQFetchChessList?dstuid=${encodeURIComponent(uid)}&type=1&lastcode=0`;
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'go-sensei/0.1' } });
  if (!res.ok) throw new Error(`野狐列表接口 HTTP ${res.status}`);
  const d = await res.json();
  if (!d || d.result !== 0 || !Array.isArray(d.chesslist)) throw new Error('野狐未返回棋谱列表（UID 可能无效）');
  return d.chesslist.slice(0, limit).map((g) => ({
    chessid: String(g.chessid),
    black: g.blacknick || '黑',
    white: g.whitenick || '白',
    winner: g.winner,
    movenum: g.movenum,
    starttime: g.starttime || '',
  }));
}
