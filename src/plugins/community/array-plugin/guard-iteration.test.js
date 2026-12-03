import test from 'node:test';
import assert from 'node:assert/strict';
import { functions as f } from './index.js';

test("guard-iteration", { timeout: 2000 }, async () => {
assert.throws(() => f.chunk([1], 0), RangeError);
assert.throws(() => f.range(0, 5, 0), RangeError);
assert.throws(() => f.chunkEvery([1], 2, -1), RangeError);
assert.deepEqual(f.range(4, 0, -2), [4, 2]);
});
