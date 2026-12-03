import test from 'node:test';
import assert from 'node:assert/strict';
import {functions as f} from './index.js';
test('timer-rearm', {timeout: 2000}, async () => {
const b = f.create('timer-test', {size: 2, maxWait: 10});
let done;
const received = new Promise(resolve => { done = resolve; });
b.onProcess(items => { if (items.includes(3)) done(items); });
try { await b.add(1); await b.add(2); b.add(3); assert.deepEqual(await received, [3]); } finally { f.delete('timer-test'); }
});
