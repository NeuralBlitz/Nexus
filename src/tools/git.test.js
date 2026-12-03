import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validateGitCommand, executeGitCommand, getStatus, getLog, getDiff,
  stage, commit, push, pull, createBranch, switchBranch, listBranches, searchLog
} from './git.js';

test('legacy Git command parser permits only explicit read-only operations', () => {
  for (const command of ['git status', 'git status --porcelain', 'git branch --show-current', 'git log', 'git diff']) {
    assert.equal(validateGitCommand(command).valid, true, command);
  }
  for (const command of [
    'git push', 'git add .', 'git commit -m message', 'git reset --hard',
    'git -c core.pager=whoami status', 'git diff --ext-diff',
    'git status; whoami', 'git status && whoami',
    'git status $(whoami)', 'git status | cat',
    'git status\nwhoami', 'git clone https://example.com/repo'
  ]) {
    assert.equal(validateGitCommand(command).valid, false, command);
  }
});

test('Git mutations are denied at every exported write entry point', async () => {
  const commands = [
    () => stage('.'), () => commit('test'), () => push(),
    () => pull(), () => createBranch('unsafe'), () => switchBranch('main')
  ];
  for (const run of commands) {
    await assert.rejects(run(), /Git write operation denied/);
  }
});

test('generic Git executor refuses shell environment and command injection', async () => {
  await assert.rejects(executeGitCommand('git push'), /read-only Git commands/);
  await assert.rejects(executeGitCommand('git status; whoami'), /Shell syntax forbidden/);
  await assert.rejects(executeGitCommand('git status', { shell: true }), /forbidden/);
  await assert.rejects(executeGitCommand('git status', { env: { PATH: '/tmp' } }), /forbidden/);
});

test('Git read operations refuse non-Nexus directories and unsafe file paths', async () => {
  const status = await getStatus('/tmp');
  assert.equal(status.isGitRepo, false);
  const diff = await getDiff({ file: '../../etc/passwd' });
  assert.match(diff.error || '', /outside Nexus workspace/);
});

test('Git read APIs work inside the actual NeuralBlitz/Nexus checkout', async (t) => {
  const status = await getStatus();
  if (status.error) {
    t.diagnostic('Nexus origin remote verification failed: ' + status.error);
    assert.fail('CI must run these checks from the canonical Nexus checkout');
  }
  assert.equal(typeof status.branch, 'string');
  const log = await getLog(process.cwd(), 1);
  assert.ok(Array.isArray(log));
  assert.equal(log.length, 1);
  const generic = await executeGitCommand('git status --porcelain');
  assert.equal(generic.success, true);
  const safeDiff = await executeGitCommand('git diff');
  assert.equal(safeDiff.success, true);
  const fileDiff = await getDiff();
  assert.equal(typeof fileDiff.diff, 'string');
  const branches = await listBranches();
  assert.ok(Array.isArray(branches.local));
  const search = await searchLog('Nexus', { limit: 5 });
  assert.ok(Array.isArray(search));
});
