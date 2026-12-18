import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSvg, svgDataUri, sgfVertex, gtpVertex } from '../src/board.js';

test('坐标换算', () => {
  assert.equal(sgfVertex(4, 4, 9), 'ee');
  assert.equal(gtpVertex(4, 4, 9), 'E5');
  assert.equal(gtpVertex(0, 0, 19), 'A19');
});

test('SVG 渲染', () => {
  const svg = renderSvg({ size: 9, stones: [{ x: 4, y: 4, c: 'B' }, { x: 5, y: 4, c: 'W' }], last: { x: 5, y: 4 }, caption: '测试' });
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('测试'));
  assert.equal((svg.match(/<circle/g) || []).length, 8); // 2 棋子 + 5 星位 + 1 最后一手标记
  assert.ok(svgDataUri(svg).startsWith('data:image/svg+xml,'));
});
