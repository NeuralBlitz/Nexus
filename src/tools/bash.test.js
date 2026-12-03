import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  validateCommand, execute, executeBackground,
  getProcessStatus, killProcess, getEnvironment
} from './bash.js';

test('keeps simple read-only commands operational without a shell', async () => {
  assert.equal(validateCommand('ls -la').valid, true);
  assert.equal(validateCommand('echo hello').valid, true);
  assert.equal(validateCommand('sleep 1').valid, true);
  assert.equal((await execute('echo hello')).stdout.trim(), 'hello');
  assert.equal((await execute('pwd')).exitCode, 0);
  assert.equal((await execute('sleep 0.01')).exitCode, 0);
});

test('rejects arbitrary executables, dangerous shell metacharacters and path escapes', () => {
  for (const command of [
    'bash -c whoami', 'node -e process.exit(0)', 'git status',
    'echo hello; whoami', 'echo hello && whoami', 'echo $(whoami)',
    'echo one|cat', 'echo abc > output', 'echo \`id\`',
    'ls /', 'ls ../', 'ls --color=always', 'ls -R',
    'sleep 100', 'sleep 5.01', 'echo hi\nwhoami'
  ]) {
    assert.equal(validateCommand(command).valid, false, command);
  }
});

test('restricts existing symlinks and working directories to the workspace', () => {
  const dir = mkdtempSync(join(process.cwd(), '.nexus-bash-test-'));
  try {
    const link = join(dir, 'outside');
    symlinkSync('/etc', link, 'dir');
    assert.equal(validateCommand('ls ' + link).valid, false);
    assert.equal(validateCommand('ls -la', '/tmp').valid, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('forbids shell option and caller-controlled process environment', async () => {
  await assert.rejects(execute('echo safe', { shell: true }), /forbidden/i);
  await assert.rejects(execute('echo safe', { env: { PATH: '/tmp' } }), /forbidden/i);
});

test('time limits terminate the child process', async () => {
  await assert.rejects(execute('sleep 1', { timeout: 20 }), /timed out/);
});

test('background process status and termination are restricted to owned children', async () => {
  assert.equal(killProcess(process.pid), false);
  assert.equal(getProcessStatus(process.pid), null);
  const { pid } = executeBackground('sleep 4');
  assert.equal(getProcessStatus(pid)?.running, true);
  assert.equal(killProcess(pid), true);
  assert.equal(getProcessStatus(pid)?.killed, true);
  await delay(60);
});

test('diagnostics do not expose operator API credentials', () => {
  const previous = process.env.NEXUS_API_KEY;
  try {
    process.env.NEXUS_API_KEY = 'private-test-key';
    assert.equal(getEnvironment().NEXUS_API_KEY, undefined);
  } finally {
    if (previous === undefined) delete process.env.NEXUS_API_KEY;
    else process.env.NEXUS_API_KEY = previous;
  }
});
