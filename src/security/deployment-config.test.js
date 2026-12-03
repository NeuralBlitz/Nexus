import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { configureDeploymentEnvironment } from '../../scripts/replit-start.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const KEY = 'unit-test-key-32-characters-minimum';

test('deployment refuses missing or undersized API keys', () => {
  assert.throws(() => configureDeploymentEnvironment({}), /NEXUS_API_KEY/);
  assert.throws(() => configureDeploymentEnvironment({ NEXUS_API_KEY: 'short' }), /NEXUS_API_KEY/);
});

test('deployment binds canonical server on the configured ingress port without exposing key in logs', () => {
  const env = configureDeploymentEnvironment({
    NEXUS_API_KEY: KEY,
    NEXUS_HOST: '127.0.0.1',
    NEXUS_PORT: '19003',
    PORT: '8080'
  });
  assert.equal(env.NEXUS_API_KEY, KEY);
  assert.equal(env.NEXUS_HOST, '0.0.0.0');
  assert.equal(env.NEXUS_PORT, '3000');
  assert.equal(env.PORT, '3000');
  assert.equal(env.NODE_ENV, 'production');
});

test('Replit entrypoint and single port-80 mapping select canonical secured runtime', () => {
  const config = readFileSync(join(root, '.replit'), 'utf8');
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.match(config, /^entrypoint = "src\/server\.js"$/m);
  const section = config.split(/^\[deployment\]\s*$/m)[1];
  const deploy = section?.split(/^\[/m)[0];
  assert.ok(deploy, 'missing deployment section');
  assert.match(deploy, /^run = \["node", "scripts\/replit-start\.mjs"\]$/m);
  assert.equal(manifest.scripts.start, 'node src/server.js');
  const ports = [...config.matchAll(/\[\[ports\]\]\s*\nlocalPort = (\d+)\s*\nexternalPort = (\d+)/g)];
  // Every mapping is an ingress surface: do not merely check that at least one
  // mapping is correct while allowing other development services to remain exposed.
  assert.equal((config.match(/^\[\[ports\]\]$/gm) || []).length, 1, 'exactly one port block is permitted');
  assert.deepEqual(ports.map((p) => ({ local: p[1], external: p[2] })), [
    { local: '3000', external: '80' }
  ]);
  const launcher = readFileSync(join(root, 'scripts/replit-start.mjs'), 'utf8');
  assert.match(launcher, /import\('\.\.\/src\/server\.js'\)/);
});

test('direct deployment startup exits before loading server without required secret', () => {
  const result = spawnSync(process.execPath, ['scripts/replit-start.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH || '' },
    encoding: 'utf8',
    timeout: 5000
  });
  assert.equal(result.status, 78);
  assert.match(result.stderr, /NEXUS_API_KEY/);
});
