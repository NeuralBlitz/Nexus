import test from 'node:test';
import assert from 'node:assert/strict';
import {functions as f} from './index.js';
test('caesar-normalization', {timeout: 2000}, async () => {
assert.equal(f.caesar('Abz', -53), 'Zay');
assert.equal(f.caesar(f.caesar('Hello!', 80), -80), 'Hello!');
});
