#!/usr/bin/env node
/**
 * Nexus-scoped read-only Git tool.
 *
 * The prior implementation interpolated user parameters into shell commands
 * and exposed write operations to arbitrary callers. This interface cannot
 * authorize writes: use an explicit reviewed capability for future mutations.
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const ROOT = realpathSync(process.cwd());
const MAX_OUTPUT = 1024 * 1024;
const EXPECTED_REMOTES = new Set([
  'https://github.com/NeuralBlitz/Nexus',
  'git@github.com:NeuralBlitz/Nexus',
  'ssh://git@github.com/NeuralBlitz/Nexus'
]);
const SAFE_ENV = Object.freeze({
  PATH: '/usr/bin:/bin',
  HOME: ROOT,
  LANG: 'C',
  GIT_TERMINAL_PROMPT: '0',
  GIT_PAGER: 'cat',
  GIT_EXTERNAL_DIFF: '',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_OPTIONAL_LOCKS: '0'
});

function insideRoot(location) {
  const rel = path.relative(ROOT, location);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function git(args, cwd = ROOT, timeout = 30000) {
  // Neutralize repository-local helper settings that can otherwise execute
  // commands during seemingly read-only operations (notably status/diff).
  const safeArgs = [
    '--no-pager', '-c', 'core.fsmonitor=false',
    '-c', 'core.hooksPath=/dev/null', '-c', 'diff.external=',
    ...args
  ];
  return execFileSync('git', safeArgs, {
    cwd, env: SAFE_ENV, encoding: 'utf8', timeout,
    maxBuffer: MAX_OUTPUT, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function scopedCwd(cwd) {
  const directory = realpathSync(path.resolve(cwd));
  if (!insideRoot(directory)) throw new Error('Git working directory outside Nexus workspace');
  const top = realpathSync(git(['rev-parse', '--show-toplevel'], directory).trim());
  if (top !== ROOT) throw new Error('Git command must target the Nexus checkout');
  const remote = git(['remote', 'get-url', 'origin'], directory).trim().replace(/\.git$/, '');
  if (!EXPECTED_REMOTES.has(remote)) throw new Error('Git remote is not NeuralBlitz/Nexus');
  return directory;
}

function checkedLimit(value, max = 100) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid Git result limit');
  return value;
}

function checkedRef(ref) {
  if (typeof ref !== 'string' || !/^(?:HEAD(?:~\d{1,3})?|[0-9a-fA-F]{7,40})$/.test(ref)) {
    throw new Error('Unsupported Git revision');
  }
  return ref;
}

function checkedPath(file) {
  if (typeof file !== 'string' || !file || file.length > 1024 || /[\0\r\n]/.test(file)) {
    throw new Error('Invalid path');
  }
  const absolute = path.resolve(ROOT, file);
  if (!insideRoot(absolute)) throw new Error('Path outside Nexus workspace');
  // Existing files may be symlinks. Never follow them outside this checkout.
  try {
    if (!insideRoot(realpathSync(absolute))) throw new Error('Symlink outside Nexus workspace');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return path.relative(ROOT, absolute);
}

function parseReadOnly(command) {
  if (typeof command !== 'string' || command.length > 1024 ||
      /[\0\r\n;&|<>$\x60\\'"(){}!?*]/.test(command)) {
    throw new Error('Shell syntax forbidden');
  }
  const [binary, ...args] = command.trim().split(/\s+/);
  if (binary !== 'git') throw new Error('Command must start with git');
  const joined = args.join(' ');
  const permitted = new Set([
    'status', 'status --porcelain',
    'branch --show-current',
    'log', 'diff'
  ]);
  if (!permitted.has(joined)) throw new Error('Only explicit read-only Git commands are supported');
  return args[0] === 'diff' ? ['diff', '--no-ext-diff', '--no-textconv'] : args;
}

/** Reject writes and shell syntax in the legacy command-string interface. */
export function validateGitCommand(command) {
  try {
    parseReadOnly(command);
    return { valid: true };
  } catch (error) {
    return { valid: false, reason: error.message };
  }
}

/** Execute one validated read-only Git command without a shell. */
export async function executeGitCommand(command, options = {}) {
  const args = parseReadOnly(command);
  if (Object.hasOwn(options, 'env') || Object.hasOwn(options, 'shell')) {
    throw new Error('Custom Git environment and shell execution are forbidden');
  }
  const cwd = scopedCwd(options.cwd ?? ROOT);
  const timeout = options.timeout ?? 30000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 30000) {
    throw new Error('Invalid Git timeout');
  }
  const start = Date.now();
  const stdout = git(args, cwd, timeout);
  return { success: true, command, stdout, duration: Date.now() - start };
}

/** Read Git status within the NeuralBlitz/Nexus checkout only. */
export async function getStatus(cwd = ROOT) {
  try {
    const scoped = scopedCwd(cwd);
    const status = git(['status', '--porcelain'], scoped);
    const branch = git(['branch', '--show-current'], scoped).trim();
    const lastCommit = git(['log', '-1', '--format=%H %s %an %ar'], scoped).trim();
    const remote = git(['remote', 'get-url', 'origin'], scoped).trim().replace(/(https?:\/\/)[^/@\s]+@/g, '$1[REDACTED]@');
    return {
      branch, remotes: [remote], lastCommit,
      changes: parseGitStatus(status), isClean: !status.trim()
    };
  } catch (error) {
    return { error: error.message, isGitRepo: false };
  }
}

function parseGitStatus(output) {
  return output.split('\n').filter(Boolean).map(line => {
    const code = line.slice(0, 2);
    const filename = line.slice(3);
    let status = 'unknown';
    if (code === '??') status = 'untracked';
    else if (code.startsWith('A')) status = 'added';
    else if (code.startsWith('D') || code.endsWith('D')) status = 'deleted';
    else if (code.includes('M')) status = 'modified';
    else if (code.includes('R')) status = 'renamed';
    return { filename, status, code };
  });
}

/** Fetch a bounded number of Git commits, shell-free. */
export async function getLog(cwd = ROOT, limit = 20) {
  try {
    const scoped = scopedCwd(cwd);
    const output = git(['log', '-' + checkedLimit(limit), '--format=%H|%an|%ae|%ar|%s'], scoped);
    return output.split('\n').filter(Boolean).map(line => {
      const [hash, author, email, date, ...rest] = line.split('|');
      return { hash, author, email, date, message: rest.join('|') };
    });
  } catch (error) {
    return { error: error.message };
  }
}

/** Fetch diffs without Git external diff helpers or shell interpolation. */
export async function getDiff(options = {}) {
  try {
    const scoped = scopedCwd(options.cwd ?? ROOT);
    const args = ['diff', '--no-ext-diff', '--no-textconv'];
    if (options.commit1) args.push(checkedRef(options.commit1));
    if (options.commit2) args.push(checkedRef(options.commit2));
    if (options.file) args.push('--', checkedPath(options.file));
    const diff = git(args, scoped);
    return { diff, hasChanges: diff.length > 0 };
  } catch (error) {
    return { error: error.message };
  }
}

function denyWrite() {
  throw new Error('Git write operation denied: use an authorized, repository-scoped capability');
}

/** Disabled pending per-user authorization and an explicit Git write grant. */
export async function stage() { denyWrite(); }
/** Disabled pending per-user authorization and an explicit Git write grant. */
export async function commit() { denyWrite(); }
/** Disabled pending per-user authorization and an explicit Git write grant. */
export async function push() { denyWrite(); }
/** Disabled pending per-user authorization and an explicit Git write grant. */
export async function pull() { denyWrite(); }
/** Disabled pending per-user authorization and an explicit Git write grant. */
export async function createBranch() { denyWrite(); }
/** Disabled pending per-user authorization and an explicit Git write grant. */
export async function switchBranch() { denyWrite(); }

/** Enumerate local and remote branch names without invoking a shell. */
export async function listBranches(cwd = ROOT) {
  try {
    const scoped = scopedCwd(cwd);
    return {
      local: git(['branch', '--format=%(refname:short)'], scoped).split('\n').filter(Boolean),
      remote: git(['branch', '-r', '--format=%(refname:short)'], scoped).split('\n').filter(Boolean)
    };
  } catch (error) {
    return { error: error.message };
  }
}

/** Search commit messages using bounded, argument-vector Git options. */
export async function searchLog(query, options = {}) {
  try {
    if (typeof query !== 'string' || query.length > 200 || !query.trim()) {
      throw new Error('Invalid search query');
    }
    const scoped = scopedCwd(options.cwd ?? ROOT);
    const args = [
      'log', '-' + checkedLimit(options.limit ?? 50),
      '--fixed-strings', '--grep=' + query,
      '--format=%H|%an|%ar|%s'
    ];
    if (options.author) {
      if (typeof options.author !== 'string' || options.author.length > 100) throw new Error('Invalid author');
      args.push('--author=' + options.author);
    }
    for (const [flag, field] of [['--since=', 'since'], ['--until=', 'until']]) {
      if (options[field]) {
        if (typeof options[field] !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(options[field])) {
          throw new Error('Invalid date filter');
        }
        args.push(flag + options[field]);
      }
    }
    const output = git(args, scoped);
    return output.split('\n').filter(Boolean).map(line => {
      const [hash, author, date, ...rest] = line.split('|');
      return { hash, author, date, message: rest.join('|') };
    });
  } catch (error) {
    return { error: error.message, results: [] };
  }
}

export default {
  validateGitCommand, executeGitCommand, getStatus, getLog, getDiff,
  stage, commit, push, pull, createBranch, switchBranch, listBranches, searchLog
};
