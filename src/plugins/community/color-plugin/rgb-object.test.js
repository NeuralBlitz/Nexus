import test from 'node:test';
import assert from 'node:assert/strict';
import {functions as f} from './index.js';
test('rgb-object', {timeout: 2000}, async () => {
assert.equal(f.mix('#000000', '#FFFFFF'), '#808080');
assert.equal(f.grayscale('#FFFFFF'), '#FFFFFF');
assert.equal(f.toHex({r: 256, g: 0, b: 0}), null);
});
