// SQLite（node:sqlite 内置模块，零原生依赖）
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

let db = null;

export function initDb(path = 'data/go-sensei.db') {
  mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      pass_hash TEXT NOT NULL,
      pass_salt TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS zhizi_state (
      user_id INTEGER PRIMARY KEY,
      phone TEXT,
      user_token TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT,
      sgf TEXT NOT NULL,
      meta TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'imported',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS moves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game_id INTEGER NOT NULL,
      move_no INTEGER NOT NULL,
      color TEXT NOT NULL,
      vertex TEXT,
      phase TEXT,
      visits INTEGER,
      winrate_loss REAL,
      points_lost REAL,
      points_lost_lead REAL,
      score_lead REAL,
      score_mean REAL,
      best_vertex TEXT,
      best_pv TEXT,
      pv TEXT
    );
    CREATE TABLE IF NOT EXISTS reports (
      game_id INTEGER PRIMARY KEY,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS problems (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      technique TEXT NOT NULL,
      name TEXT NOT NULL,
      mover TEXT NOT NULL,
      board_size INTEGER NOT NULL,
      stones TEXT NOT NULL,
      solution TEXT NOT NULL,
      note TEXT,
      difficulty REAL,
      rating_sum REAL NOT NULL DEFAULT 0,
      rating_count INTEGER NOT NULL DEFAULT 0,
      validated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS problem_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS game_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ratings (
      problem_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      score INTEGER NOT NULL,
      PRIMARY KEY (problem_id, user_id)
    );
  `);
  migrate(db);
  return db;
}

function migrate(d) {
  const cols = new Set(d.prepare('PRAGMA table_info(moves)').all().map((c) => c.name));
  const add = {
    points_lost_lead: 'REAL',
    score_mean: 'REAL',
    best_pv: 'TEXT',
    verified_loss: 'REAL',
    verified_best: 'TEXT',
    verified_pv: 'TEXT',
    top_moves: 'TEXT',
    played_rank: 'INTEGER',
    cand_count: 'INTEGER',
    winrate_before: 'REAL',
    winrate_after: 'REAL',
    score_stdev: 'REAL',
  };
  for (const [name, type] of Object.entries(add)) {
    if (!cols.has(name)) d.exec(`ALTER TABLE moves ADD COLUMN ${name} ${type}`);
  }
  // problems 表加用户归属与档位字段
  const pcols = new Set(d.prepare('PRAGMA table_info(problems)').all().map((c) => c.name));
  const padd = { user_id: 'INTEGER', category: 'TEXT', sub: 'TEXT', rank: 'TEXT', set_id: 'INTEGER' };
  for (const [name, type] of Object.entries(padd)) {
    if (!pcols.has(name)) d.exec(`ALTER TABLE problems ADD COLUMN ${name} ${type}`);
  }
  const ucols = new Set(d.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!ucols.has('theme')) d.exec('ALTER TABLE users ADD COLUMN theme TEXT DEFAULT \'light\'');
  if (!ucols.has('board_style')) d.exec('ALTER TABLE users ADD COLUMN board_style TEXT DEFAULT \'classic\'');
  const gcols = new Set(d.prepare('PRAGMA table_info(games)').all().map((c) => c.name));
  if (!gcols.has('set_id')) d.exec('ALTER TABLE games ADD COLUMN set_id INTEGER');
}

export function getDb() {
  if (!db) throw new Error('数据库未初始化');
  return db;
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32).toString('hex');
  return { salt, hash };
}
export function verifyPassword(password, salt, hash) {
  const h = scryptSync(password, salt, 32);
  const stored = Buffer.from(hash, 'hex');
  return stored.length === h.length && timingSafeEqual(stored, h);
}

export function createUser(username, password) {
  const { salt, hash } = hashPassword(password);
  try {
    const r = getDb().prepare('INSERT INTO users (username, pass_hash, pass_salt) VALUES (?, ?, ?)').run(username, hash, salt);
    return { id: Number(r.lastInsertRowid), username };
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw new Error('用户名已存在');
    throw e;
  }
}
export function getUser(username) {
  return getDb().prepare('SELECT * FROM users WHERE username = ?').get(username);
}
export function createSession(userId) {
  const token = randomBytes(24).toString('hex');
  getDb().prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, userId);
  return token;
}
export function sessionUser(token) {
  if (!token) return null;
  const row = getDb().prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(token);
  return row || null;
}

export function setZhiziToken(userId, phone, userToken) {
  getDb().prepare(`
    INSERT INTO zhizi_state (user_id, phone, user_token, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET phone = excluded.phone, user_token = excluded.user_token, updated_at = datetime('now')
  `).run(userId, phone, userToken);
}
export function getZhiziState(userId) {
  return getDb().prepare('SELECT * FROM zhizi_state WHERE user_id = ?').get(userId) || null;
}

export function addGame(userId, { name, sgf, meta }) {
  const r = getDb().prepare('INSERT INTO games (user_id, name, sgf, meta) VALUES (?, ?, ?, ?)').run(userId, name, sgf, JSON.stringify(meta));
  return Number(r.lastInsertRowid);
}
export function getGame(id, userId) {
  const row = getDb().prepare('SELECT * FROM games WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) return null;
  row.meta = JSON.parse(row.meta || '{}');
  return row;
}
export function listGames(userId) {
  return getDb().prepare('SELECT id, name, status, created_at, meta, set_id FROM games WHERE user_id = ? ORDER BY id DESC LIMIT 500').all(userId);
}
export function saveMoves(gameId, moves) {
  const ins = getDb().prepare(`INSERT INTO moves (game_id, move_no, color, vertex, phase, visits, winrate_loss, points_lost, points_lost_lead, score_lead, score_mean, best_vertex, best_pv, pv, top_moves, played_rank, cand_count, winrate_before, winrate_after, score_stdev)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  getDb().prepare('DELETE FROM moves WHERE game_id = ?').run(gameId);
  getDb().exec('BEGIN');
  try {
    for (const m of moves) {
      ins.run(gameId, m.no, m.color, m.vertex, m.phase || null, m.visits ?? null,
        m.winrateLoss ?? null, m.pointsLost ?? null, m.pointsLostLead ?? null,
        m.scoreLead ?? null, m.scoreMean ?? null, m.bestVertex || null, m.bestPv || null, m.pv || null,
        m.topMoves || null, m.playedRank ?? null, m.candCount ?? null,
        m.winrateBefore ?? null, m.winrateAfter ?? null, m.scoreStdev ?? null);
    }
    getDb().exec('COMMIT');
  } catch (e) {
    getDb().exec('ROLLBACK');
    throw e;
  }
}
export function saveReport(gameId, report) {
  getDb().prepare('INSERT INTO reports (game_id, json, updated_at) VALUES (?, ?, datetime(\'now\')) ON CONFLICT(game_id) DO UPDATE SET json = excluded.json, updated_at = datetime(\'now\')').run(gameId, JSON.stringify(report));
}

// 高精度复查结果回写（verified_loss 等）
export function saveRechecks(gameId, list) {
  const up = getDb().prepare('UPDATE moves SET verified_loss = ?, verified_best = ?, verified_pv = ? WHERE game_id = ? AND move_no = ?');
  for (const r of list) {
    up.run(r.verifiedLoss ?? null, r.bestVertex || null, (r.bestPv || '').slice(0, 200) || null, gameId, r.no);
  }
}

// 焦点加深：仅更新单手的分析字段（不影响其他手）
export function updateMoveDeep(gameId, no, f) {
  getDb().prepare(`UPDATE moves SET visits = ?, winrate_loss = ?, points_lost = ?, winrate_before = ?, winrate_after = ?,
    score_lead = ?, score_mean = ?, score_stdev = ?, best_vertex = ?, pv = ?, top_moves = ?, played_rank = ?, cand_count = ?
    WHERE game_id = ? AND move_no = ?`).run(
    f.visits ?? null, f.winrateLoss ?? null, f.pointsLost ?? null, f.winrateBefore ?? null, f.winrateAfter ?? null,
    f.scoreLead ?? null, f.scoreMean ?? null, f.scoreStdev ?? null, f.bestVertex ?? null, f.pv ?? null,
    f.topMoves ?? null, f.playedRank ?? null, f.candCount ?? null, gameId, no);
}

// 实时盘面会话回写：仅更新「该手之后局面」的分析字段（选点/分数），不动损失指标
export function updateMoveView(gameId, no, f) {
  getDb().prepare(`UPDATE moves SET visits = ?, score_lead = ?, score_mean = ?, score_stdev = ?, pv = ?, top_moves = ?
    WHERE game_id = ? AND move_no = ?`).run(
    f.visits ?? null, f.scoreLead ?? null, f.scoreMean ?? null, f.scoreStdev ?? null,
    f.pv ?? null, f.topMoves ?? null, gameId, no);
}

// 第 0 手（空盘）候选记录：供空盘推荐显示
export function upsertMoveZero(gameId, f) {
  getDb().prepare(`INSERT OR REPLACE INTO moves (id, game_id, move_no, color, vertex, visits, score_lead, score_mean, score_stdev, pv, top_moves)
    VALUES (COALESCE((SELECT id FROM moves WHERE game_id = ? AND move_no = 0), NULL), ?, 0, 'B', '', ?, ?, ?, ?, ?, ?)`)
    .run(gameId, gameId, f.visits ?? null, f.scoreLead ?? null, f.scoreMean ?? null, f.scoreStdev ?? null,
      f.pv ?? null, f.topMoves ?? null);
}
export function getReport(gameId) {
  const r = getDb().prepare('SELECT * FROM reports WHERE game_id = ?').get(gameId);
  return r ? JSON.parse(r.json) : null;
}
export function setGameStatus(gameId, status) {
  getDb().prepare('UPDATE games SET status = ? WHERE id = ?').run(status, gameId);
}

export function addProblem(p) {
  const r = getDb().prepare(`INSERT INTO problems (technique, name, mover, board_size, stones, solution, note, difficulty, validated, user_id, category, sub, rank, set_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.technique, p.name, p.mover, p.size, JSON.stringify(p.stones), JSON.stringify(p.solution), p.note || '', p.difficulty ?? null, p.validated ? 1 : 0, p.userId ?? null, p.category ?? null, p.sub ?? null, p.rank ?? null, p.setId ?? null);
  return Number(r.lastInsertRowid);
}
export function listProblems({ userId = null, setId = undefined, limit = 200 } = {}) {
  if (userId != null && setId != null) {
    return getDb().prepare('SELECT * FROM problems WHERE user_id = ? AND set_id = ? ORDER BY id DESC LIMIT ?').all(userId, setId, limit);
  }
  if (userId != null) {
    return getDb().prepare('SELECT * FROM problems WHERE user_id = ? AND set_id IS NULL ORDER BY id DESC LIMIT ?').all(userId, limit);
  }
  return getDb().prepare('SELECT * FROM problems ORDER BY id DESC LIMIT ?').all(limit);
}
export function rateProblem(problemId, userId, score) {
  getDb().prepare('INSERT INTO ratings (problem_id, user_id, score) VALUES (?, ?, ?) ON CONFLICT(problem_id, user_id) DO UPDATE SET score = excluded.score').run(problemId, userId, score);
  const r = getDb().prepare('SELECT SUM(score) s, COUNT(*) n FROM ratings WHERE problem_id = ?').get(problemId);
  getDb().prepare('UPDATE problems SET rating_sum = ?, rating_count = ? WHERE id = ?').run(r.s, r.n, problemId);
}

export function updateProblemMeta(id, userId, { rank, note, name, mover, stones, solution, setId } = {}) {
  if (rank != null) {
    getDb().prepare('UPDATE problems SET rank = ? WHERE id = ? AND user_id = ?').run(rank, id, userId);
  }
  if (note != null) {
    getDb().prepare('UPDATE problems SET note = ? WHERE id = ? AND user_id = ?').run(note, id, userId);
  }
  if (name != null) {
    getDb().prepare('UPDATE problems SET name = ? WHERE id = ? AND user_id = ?').run(name, id, userId);
  }
  if (mover != null) {
    getDb().prepare('UPDATE problems SET mover = ? WHERE id = ? AND user_id = ?').run(mover, id, userId);
  }
  if (stones != null) {
    getDb().prepare('UPDATE problems SET stones = ? WHERE id = ? AND user_id = ?').run(JSON.stringify(stones), id, userId);
  }
  if (solution != null) {
    getDb().prepare('UPDATE problems SET solution = ? WHERE id = ? AND user_id = ?').run(JSON.stringify(solution), id, userId);
  }
  if (setId !== undefined) {
    getDb().prepare('UPDATE problems SET set_id = ? WHERE id = ? AND user_id = ?').run(setId, id, userId);
  }
}

export function deleteProblem(id, userId) {
  getDb().prepare('DELETE FROM ratings WHERE problem_id = ?').run(id);
  return getDb().prepare('DELETE FROM problems WHERE id = ? AND user_id = ?').run(id, userId).changes;
}

export function updateUserSettings(userId, { theme, boardStyle } = {}) {
  if (theme != null) getDb().prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, userId);
  if (boardStyle != null) getDb().prepare('UPDATE users SET board_style = ? WHERE id = ?').run(boardStyle, userId);
}

export function changePassword(userId, oldPassword, newPassword) {
  const u = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u || !verifyPassword(oldPassword, u.pass_salt, u.pass_hash)) throw Object.assign(new Error('原密码错误'), { statusCode: 400 });
  const { salt, hash } = hashPassword(newPassword);
  getDb().prepare('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?').run(hash, salt, userId);
}

export function userStats(userId) {
  const db = getDb();
  const games = db.prepare('SELECT COUNT(*) n FROM games WHERE user_id = ?').get(userId).n;
  const analyzed = db.prepare("SELECT COUNT(*) n FROM games WHERE user_id = ? AND status IN ('analyzed','partial')").get(userId).n;
  const problems = db.prepare('SELECT COUNT(*) n FROM problems WHERE user_id = ?').get(userId).n;
  const rated = db.prepare('SELECT COUNT(*) n FROM ratings WHERE user_id = ?').get(userId).n;
  const sets = db.prepare('SELECT COUNT(*) n FROM problem_sets WHERE user_id = ?').get(userId).n;
  return { games, analyzed, problems, rated, sets };
}

export function createSet(userId, name) {
  const r = getDb().prepare('INSERT INTO problem_sets (user_id, name) VALUES (?, ?)').run(userId, name);
  return Number(r.lastInsertRowid);
}

export function createGameSet(userId, name) {
  const r = getDb().prepare('INSERT INTO game_sets (user_id, name) VALUES (?, ?)').run(userId, name);
  return Number(r.lastInsertRowid);
}
export function listGameSets(userId) {
  return getDb().prepare(`
    SELECT s.*, (SELECT COUNT(*) FROM games g WHERE g.set_id = s.id AND g.user_id = s.user_id) AS cnt
    FROM game_sets s WHERE s.user_id = ? ORDER BY s.id`).all(userId);
}
export function updateGameSet(id, userId, setId) {
  getDb().prepare('UPDATE games SET set_id = ? WHERE id = ? AND user_id = ?').run(setId, id, userId);
}
export function deleteGame(id, userId) {
  const g = getDb().prepare('SELECT id FROM games WHERE id = ? AND user_id = ?').get(id, userId);
  if (!g) return 0;
  getDb().prepare('DELETE FROM moves WHERE game_id = ?').run(id);
  getDb().prepare('DELETE FROM reports WHERE game_id = ?').run(id);
  return getDb().prepare('DELETE FROM games WHERE id = ?').run(id).changes;
}

// 清空分析数据（重新分析前）
export function clearAnalysis(gameId) {
  getDb().prepare('DELETE FROM moves WHERE game_id = ?').run(gameId);
  getDb().prepare('DELETE FROM reports WHERE game_id = ?').run(gameId);
  getDb().prepare("UPDATE games SET status = 'imported' WHERE id = ?").run(gameId);
}
export function listSets(userId) {
  return getDb().prepare(`
    SELECT s.*, (SELECT COUNT(*) FROM problems p WHERE p.set_id = s.id AND p.user_id = s.user_id) AS cnt
    FROM problem_sets s WHERE s.user_id = ? ORDER BY s.id`).all(userId);
}
