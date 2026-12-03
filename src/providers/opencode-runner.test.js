import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { runOpenCode } from './opencode-runner.js';

function fakeProcess({ code = 0, stdout = 'OK', stderr = '', leaveRunning = false } = {}) {
  const captured = {};
  const spawnProcess = (file, args, options) => {
    captured.file = file;
    captured.args = args;
    captured.options = options;
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { captured.killed = true; return true; };
    queueMicrotask(() => {
      if (leaveRunning) return;
      for (const chunk of Array.isArray(stdout) ? stdout : (stdout ? [stdout] : [])) {
        child.stdout.emit('data', Buffer.from(chunk));
      }
      for (const chunk of Array.isArray(stderr) ? stderr : (stderr ? [stderr] : [])) {
        child.stderr.emit('data', Buffer.from(chunk));
      }
      child.emit('close', code, null);
    });
    return child;
  };
  return { spawnProcess, captured };
}

test('passes shell metacharacters as a literal single argument', async () => {
  const fake = fakeProcess();
  const prompt = '$(touch /tmp/should-not-run); echo "hello" && whoami';
  const result = await runOpenCode(prompt, { spawnProcess: fake.spawnProcess });
  assert.equal(fake.captured.file, 'opencode');
  assert.deepEqual(fake.captured.args, ['run', '--', prompt]);
  assert.equal(fake.captured.options.shell, false);
  assert.equal(result.content, 'OK');
});

test('rejects failing commands rather than returning output as success', async () => {
  const fake = fakeProcess({ code: 1, stderr: 'provider unavailable' });
  await assert.rejects(runOpenCode('test', { spawnProcess: fake.spawnProcess }), /provider unavailable/);
});

test('rejects invalid input before invoking the subprocess', async () => {
  const fake = fakeProcess();
  await assert.rejects(runOpenCode('', { spawnProcess: fake.spawnProcess }), TypeError);
  assert.equal(fake.captured.file, undefined);
});

test('terminates subprocesses exceeding output budget', async () => {
  const fake = fakeProcess({ stdout: 'abcdef' });
  await assert.rejects(runOpenCode('test', { spawnProcess: fake.spawnProcess, maxOutputBytes: 3 }), /output exceeded/);
  assert.equal(fake.captured.killed, true);
});

test('terminates subprocesses after timeout', async () => {
  const fake = fakeProcess({ leaveRunning: true });
  await assert.rejects(runOpenCode('test', { spawnProcess: fake.spawnProcess, timeoutMs: 1 }), /timed out/);
  assert.equal(fake.captured.killed, true);
});

test('decodes UTF-8 code points split across stdout chunks without false overflow', async () => {
  const euro = Buffer.from('€', 'utf8');
  const fake = fakeProcess({ stdout: [euro.subarray(0, 1), euro.subarray(1, 2), euro.subarray(2)] });
  const result = await runOpenCode('test', { spawnProcess: fake.spawnProcess, maxOutputBytes: 3 });
  assert.equal(result.content, '€');
});

test('limits combined stdout and stderr bytes', async () => {
  const fake = fakeProcess({ stdout: 'ab', stderr: 'cd' });
  await assert.rejects(runOpenCode('test', { spawnProcess: fake.spawnProcess, maxOutputBytes: 3 }), /output exceeded/);
  assert.equal(fake.captured.killed, true);
});

test('does not forward gateway operator or unrelated bot credentials to model subprocesses', async () => {
  const names = ['NEXUS_API_KEY', 'WEBHOOK_SECRET', 'DISCORD_TOKEN', 'TELEGRAM_TOKEN'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  try {
    for (const name of names) process.env[name] = 'sentinel-do-not-forward';
    const fake = fakeProcess();
    await runOpenCode('hello', { spawnProcess: fake.spawnProcess });
    for (const name of names) assert.equal(fake.captured.options.env[name], undefined, name);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
