import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CodeSandbox } from './code-sandbox.js';
import { assertHostExecutionAllowed } from './host-execution-policy.js';

const ACK = 'I_ACCEPT_UNISOLATED_HOST_CODE_EXECUTION';
const DENIAL = /Nexus host code execution is disabled/;

test('host execution policy fails closed in production even when explicitly requested', () => {
  for (const env of [
    {},
    { NODE_ENV: 'production', NEXUS_UNSAFE_HOST_EXECUTION: ACK },
    { NODE_ENV: 'test', NEXUS_UNSAFE_HOST_EXECUTION: ACK },
    { NODE_ENV: 'development' },
    { NODE_ENV: 'development', NEXUS_UNSAFE_HOST_EXECUTION: ACK, NEXUS_HOST: '0.0.0.0' },
    { NODE_ENV: 'development', NEXUS_UNSAFE_HOST_EXECUTION: ACK, NEXUS_HOST: 'nexus.example.com' }
  ]) {
    assert.throws(() => assertHostExecutionAllowed(env), DENIAL);
  }
});

test('explicit local development acknowledgement is the only temporary compatibility path', () => {
  assert.equal(assertHostExecutionAllowed({
    NODE_ENV: 'development',
    NEXUS_UNSAFE_HOST_EXECUTION: ACK,
    NEXUS_HOST: '127.0.0.1'
  }), true);
});

test('every direct host-interpreter entry point rejects untrusted code by default', async () => {
  const sandbox = new CodeSandbox();
  const methods = [
    'executeJS', 'executePython', 'executePerl', 'executeGo', 'executeC',
    'executeCpp', 'executeRuby', 'executePHP', 'executeLua', 'executeR',
    'executeSQL', 'executeRust', 'executeTypeScript', 'executeBun', 'executeBash'
  ];
  try {
    for (const method of methods) {
      await assert.rejects(sandbox[method]('print(1)'), DENIAL, method);
    }
    assert.equal(sandbox.getStats().total, 0, 'rejected code must not reach the execution recorder');
  } finally {
    sandbox.cleanup();
  }
});

test('generic dispatch aliases and stateful dispatch cannot bypass interpreter policy', async () => {
  const sandbox = new CodeSandbox();
  const aliases = [
    'javascript', 'js', 'typescript', 'ts', 'python', 'py', 'bash', 'sh',
    'go', 'c', 'cpp', 'ruby', 'php', 'lua', 'rust', 'bun', 'r', 'sql'
  ];
  try {
    for (const language of aliases) {
      await assert.rejects(sandbox.execute('dangerous()', { language }), DENIAL, language);
    }
    await assert.rejects(sandbox.executeWithState('dangerous()', { language: 'javascript' }), DENIAL);
  } finally {
    sandbox.cleanup();
  }
});

test('passive document parsers remain available with host execution blocked', async () => {
  const sandbox = new CodeSandbox();
  try {
    const result = await sandbox.execute('{"verified":true}', { language: 'json' });
    assert.ok(result.id);
    assert.equal(result.status, 'completed');
    const markdown = await sandbox.execute('# Heading', { language: 'markdown' });
    assert.equal(markdown.status, 'completed');
    const html = await sandbox.execute('<main>content</main>', { language: 'html' });
    assert.equal(html.status, 'completed');
  } finally {
    sandbox.cleanup();
  }
});

test('future interpreter additions must install an immediate host-execution guard', () => {
  // Reflect on the actual public entry points, rather than checking only a
  // fixed list: future executeFoo methods must fail CI until protected.
  const passive = new Set(['executeJSON', 'executeYAML', 'executeHTML', 'executeMarkdown']);
  const dispatchers = new Set(['execute', 'executeWithState']);
  const methods = Object.getOwnPropertyNames(CodeSandbox.prototype)
    .filter(name => /^execute/.test(name) && !passive.has(name) && !dispatchers.has(name));
  assert.ok(methods.length >= 15, 'expected the legacy interpreter entry points');
  for (const name of methods) {
    const body = CodeSandbox.prototype[name].toString();
    assert.match(
      body,
      /^async\s+execute\w*\s*\([^]*?\)\s*\{\s*assertHostExecutionAllowed\(\)/,
      name + ' must call the policy before any side effect'
    );
  }
});

test('untrusted caller options cannot opt in to host execution', async () => {
  const sandbox = new CodeSandbox();
  try {
    await assert.rejects(sandbox.execute('1+1', {
      language: 'javascript',
      NODE_ENV: 'development',
      NEXUS_HOST: '127.0.0.1',
      NEXUS_UNSAFE_HOST_EXECUTION: ACK,
      networkAccess: true,
      fileSystemAccess: true
    }), DENIAL);
  } finally {
    sandbox.cleanup();
  }
});

test('Nexus CLI has no interpreter fallback when CodeSandbox import fails', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const cli = readFileSync(join(here, '..', 'cli.js'), 'utf8');
  assert.doesNotMatch(cli, /sandboxExecuteFallback/, 'CLI must never route around the sandbox module');
  assert.doesNotMatch(cli, /new Function\(/, 'CLI must not evaluate untrusted code');
  assert.doesNotMatch(cli, /spawn\(['"]\/bin\/bash['"],\s*\[['"]-c/, 'CLI must not invoke Bash with untrusted code');
  assert.match(cli, /assertHostExecutionAllowed\(\)/, 'CLI must check the host-execution policy');
  assert.match(cli, /const sandbox = getCodeSandbox\(/, 'CLI must use canonical CodeSandbox');
});
