import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'gs-test-'));
process.env.PORT = '8931';
process.env.DB_PATH = join(dir, 'test.db');

const SAMPLE_SGF = '(;GM[1]FF[4]SZ[9]KM[6.5]PB[黑方]PW[白方]RE[B+2.5];B[ee];W[eg];B[cf];W[cc])';
let token;

before(async () => {
  const { startServer } = await import('../src/server.js');
  await startServer();
});

after(async () => {
  const { stopServer } = await import('../src/server.js');
  await stopServer();
  rmSync(dir, { recursive: true, force: true });
});

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch('http://127.0.0.1:8931' + path, { ...opts, headers });
  const data = await res.json();
  assert.equal(res.status < 400, true, path + ' 应成功: ' + JSON.stringify(data));
  return data;
}

test('健康检查', async () => {
  const h = await (await fetch('http://127.0.0.1:8931/api/health')).json();
  assert.equal(h.ok, true);
});

test('注册→导入棋谱→棋盘图→报告占位', async () => {
  const r = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: 'tester', password: 'test123456' }) });
  token = r.token;
  const g = await api('/api/games/import', { method: 'POST', body: JSON.stringify({ sgf: SAMPLE_SGF }) });
  assert.equal(g.moves, 4);
  const list = await api('/api/games');
  assert.equal(list.length, 1);
  const board = await fetch('http://127.0.0.1:8931/api/games/' + g.id + '/board.svg?move=2', { headers: { Authorization: `Bearer ${token}` } });
  const svg = await board.text();
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes('第 2 手'));
  const rep = await api('/api/games/' + g.id + '/report');
  assert.equal(rep.report, null);
});

test('题目生成与题库', async () => {
  const r = await api('/api/problems/generate', { method: 'POST', body: JSON.stringify({ count: 2, save: true }) });
  assert.equal(r.items.length, 2);
  assert.equal(r.saved.length, 2);
  const lib = await fetch('http://127.0.0.1:8931/api/problems/library').then((x) => x.json());
  assert.equal(lib.length, 2);
  const svg = await fetch('http://127.0.0.1:8931/api/problems/' + lib[0].id + '/svg?answer=1').then((x) => x.text());
  assert.ok(svg.includes('解答'));
});
