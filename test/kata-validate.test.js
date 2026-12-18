import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustedDifficulty, DIFFICULTY_LABELS } from '../src/problems/kata-validate.js';

test('难度修正（基础难度 + 引擎信号）', () => {
  assert.equal(adjustedDifficulty(2, 10, 200), 1);   // 明显唯一解 → 降档
  assert.equal(adjustedDifficulty(2, 0.7, 200), 2);  // 小目差 → 保持
  assert.equal(adjustedDifficulty(2, 2, 2000), 3);   // 搜索量大 → 升档
  assert.equal(adjustedDifficulty(1, 10, 200), 1);   // 下限
  assert.equal(adjustedDifficulty(5, 0.7, 200), 5);  // 上限
  assert.equal(DIFFICULTY_LABELS[3], '中等');
});
