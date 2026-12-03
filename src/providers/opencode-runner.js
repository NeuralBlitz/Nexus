import { spawn } from 'node:child_process';

const DEFAULT_TIMEOUT = 60_000;
const MAX_OUTPUT = 1_048_576;

/**
 * Execute a single OpenCode request without passing user input to a shell.
 * Returns CLI output only when the subprocess exits successfully.
 */
export function runOpenCode(prompt, { timeoutMs = DEFAULT_TIMEOUT, maxOutputBytes = MAX_OUTPUT, spawnProcess = spawn } = {}) {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    return Promise.reject(new TypeError('A non-empty prompt is required'));
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 240_000) {
    return Promise.reject(new RangeError('Invalid timeout'));
  }
  if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > 10 * MAX_OUTPUT) {
    return Promise.reject(new RangeError('Invalid output limit'));
  }

  return new Promise((resolve, reject) => {
    let child;
    try {
      // Keep the gateway credential and unrelated application tokens out of
      // provider subprocesses. Provider-specific model credentials are still
      // inherited; a dedicated worker identity remains a future hardening step.
      const childEnv = Object.fromEntries(Object.entries(process.env)
        .filter(([name]) => !/^(NEXUS_|WEBHOOK_SECRET$|DISCORD_TOKEN$|TELEGRAM_TOKEN$)/.test(name)));
      child = spawnProcess('opencode', ['run', '--', prompt], {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: childEnv
      });
    } catch (error) {
      reject(error);
      return;
    }

    // Count raw bytes and decode only after all chunks arrive. Converting
    // individual chunks to strings corrupts split UTF-8 code points.
    const chunks = { stdout: [], stderr: [] };
    let totalBytes = 0;
    let done = false;
    const settle = (error, result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      settle(new Error('OpenCode execution timed out'));
    }, timeoutMs);
    const collect = (stream, chunk) => {
      if (done) return;
      const next = Buffer.from(chunk);
      if (totalBytes + next.length > maxOutputBytes) {
        child.kill('SIGKILL');
        settle(new Error('OpenCode output exceeded the configured limit'));
        return;
      }
      totalBytes += next.length;
      chunks[stream].push(next);
    };

    child.stdout?.on('data', (chunk) => collect('stdout', chunk));
    child.stderr?.on('data', (chunk) => collect('stderr', chunk));
    child.on('error', (error) => settle(error));
    child.on('close', (code, signal) => {
      if (done) return;
      const stdout = Buffer.concat(chunks.stdout).toString('utf8');
      const stderr = Buffer.concat(chunks.stderr).toString('utf8');
      if (code !== 0) {
        settle(new Error('OpenCode execution failed' + (signal ? ' (' + signal + ')' : '') + (stderr ? ': ' + stderr.slice(0, 200) : '')));
        return;
      }
      const content = stdout.replace(/\x1b\[[0-9;]*m/g, '')
        .replace(/^> build · .+$/gm, '')
        .replace(/^◈ .+$/gm, '').trim();
      settle(null, { content, provider: 'OpenCode' });
    });
  });
}
