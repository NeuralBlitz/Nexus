import test from 'node:test';
import assert from 'node:assert/strict';
import { functions as f } from './index.js';

test("strict-expression", { timeout: 2000 }, async () => {
assert.equal(f.calculate('2x+3').success, false);
assert.equal(f.calculate('1/0').success, false);
assert.equal(f.calculate('2+3*4').result, 14);
});
