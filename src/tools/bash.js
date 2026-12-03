/**
 * Restricted legacy command tool. This is not a general-purpose shell:
 * untrusted code requires a separate operating-system sandbox.
 */
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const ROOT = realpathSync(process.cwd());
const MAX_OUTPUT = 1024 * 1024;
const active = new Map();
const ALLOWED = new Set(['echo', 'pwd', 'ls', 'wc', 'head', 'tail', 'sleep', 'date', 'uname', 'whoami']);
const FORBIDDEN = /[\0\r\n;&|<>$\x60\\'"(){}!*?~]/;
const SAFE_ENV = Object.freeze({ PATH: '/usr/bin:/bin', LANG: 'C', HOME: ROOT });

function inRoot(candidate) {
  const relative = path.relative(ROOT, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function safeDirectory(cwd) {
  const resolved = realpathSync(path.resolve(cwd));
  if (!inRoot(resolved)) throw new Error('Working directory outside workspace');
  return resolved;
}

function safeFile(filename, cwd) {
  const resolved = realpathSync(path.resolve(cwd, filename));
  if (!inRoot(resolved)) throw new Error('File access outside workspace');
}

function parse(command, cwd) {
  if (typeof command !== 'string' || !command.trim() || command.length > 4096 || FORBIDDEN.test(command)) {
    throw new Error('Invalid command or forbidden shell syntax');
  }
  const [binary, ...args] = command.trim().split(/\s+/);
  if (!ALLOWED.has(binary)) throw new Error('Executable not allowed: ' + binary);
  const directory = safeDirectory(cwd);
  if (['pwd', 'date', 'uname', 'whoami'].includes(binary) && args.length) {
    throw new Error('Arguments not supported');
  }
  if (binary === 'echo' && args.length > 40) throw new Error('Too many arguments');
  if (binary === 'sleep' && (args.length !== 1 || !/^(?:[0-4](?:\.\d+)?|5(?:\.0+)?)$/.test(args[0]))) {
    throw new Error('Sleep is limited to five seconds');
  }
  if (binary === 'ls') {
    if (args.length > 10) throw new Error('Too many path arguments');
    for (const arg of args) {
      if (/^-[alhA1]+$/.test(arg)) continue;
      if (arg.startsWith('-')) throw new Error('Unsupported ls flag');
      safeFile(arg, directory);
    }
  }
  if (['wc', 'head', 'tail'].includes(binary)) {
    if (args.length > 20) throw new Error('Too many arguments');
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (binary === 'wc' && /^-[clmw]+$/.test(arg)) continue;
      if (['head', 'tail'].includes(binary) && arg === '-n') {
        if (!/^\d{1,4}$/.test(args[++i] || '')) throw new Error('Invalid line count');
        continue;
      }
      if (arg.startsWith('-')) throw new Error('Unsupported option');
      safeFile(arg, directory);
    }
  }
  return { binary, args, cwd: directory };
}

/** Validate a single, read-only command and its filesystem boundary. */
export function validateCommand(command, cwd = ROOT) {
  try {
    parse(command, cwd);
    return { valid: true };
  } catch (error) {
    return { valid: false, reason: error.message };
  }
}

function prepare(command, options = {}) {
  if (options.shell === true || Object.hasOwn(options, 'env')) {
    throw new Error('Shell execution and caller-supplied environment are forbidden');
  }
  const timeout = options.timeout ?? 10000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60000) {
    throw new Error('Invalid timeout');
  }
  return { ...parse(command, options.cwd ?? ROOT), timeout };
}

function launch(spec) {
  return spawn(spec.binary, spec.args, {
    shell: false, cwd: spec.cwd, env: SAFE_ENV,
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
}

function bounded(old, chunk) { return (old + chunk.toString('utf8')).slice(-MAX_OUTPUT); }

/** Run one approved command without invoking a shell. */
export async function execute(command, options = {}) {
  const spec = prepare(command, options);
  return new Promise((resolve, reject) => {
    const child = launch(spec);
    let stdout = '', stderr = '', settled = false;
    const done = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done(new Error('Command timed out'));
    }, spec.timeout);
    child.stdout.on('data', d => { stdout = bounded(stdout, d); });
    child.stderr.on('data', d => { stderr = bounded(stderr, d); });
    child.on('error', e => done(e));
    child.on('close', (code, signal) =>
      done(null, { stdout, stderr, exitCode: Number.isInteger(code) ? code : (signal ? 128 : 1) }));
  });
}

/** Spawn and track an approved background command without a shell. */
export function executeBackground(command, options = {}) {
  const spec = prepare(command, options);
  const child = launch(spec);
  const pid = child.pid;
  if (!Number.isSafeInteger(pid)) throw new Error('Cannot start child');
  const info = { pid, command, cwd: spec.cwd, startTime: Date.now(), stdout: '', stderr: '',
    exitCode: null, killed: false, child };
  active.set(pid, info);
  child.stdout.on('data', d => { info.stdout = bounded(info.stdout, d); });
  child.stderr.on('data', d => { info.stderr = bounded(info.stderr, d); });
  child.on('error', err => {
    info.stderr = bounded(info.stderr, Buffer.from(err.message));
    if (info.exitCode === null) info.exitCode = 1;
  });
  const timer = setTimeout(() => {
    if (info.exitCode === null) {
      info.killed = true;
      child.kill('SIGKILL');
    }
  }, spec.timeout);
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    info.exitCode = Number.isInteger(code) ? code : (signal ? 128 : 1);
    const cleanup = setTimeout(() => active.delete(pid), 300000);
    cleanup.unref?.();
  });
  return { pid, command };
}

/** Read status only for a process launched by this module. */
export function getProcessStatus(pid) {
  const info = active.get(pid);
  if (!info) return null;
  const { child, ...visible } = info;
  return { ...visible, running: info.exitCode === null && !info.killed };
}

/** Signal only processes launched by this module. */
export function killProcess(pid, signal = 'SIGTERM') {
  const info = active.get(pid);
  if (!info || info.exitCode !== null || !['SIGTERM', 'SIGINT', 'SIGKILL'].includes(signal)) return false;
  const ok = info.child.kill(signal);
  if (ok) info.killed = true;
  return ok;
}

/** Expose only nonsecret diagnostic environment values. */
export function getEnvironment() {
  const allowed = ['PATH', 'HOME', 'USER', 'LANG', 'TERM', 'NODE_ENV', 'CI'];
  return {
    ...Object.fromEntries(allowed.filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]])),
    CWD: ROOT, NODE_VERSION: process.version, PLATFORM: process.platform, ARCH: process.arch
  };
}
