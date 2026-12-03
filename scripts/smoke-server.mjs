#!/usr/bin/env node
// End-to-end startup probe for the canonical secured Nexus server.
// Uses only loopback and an ephemeral port; never contacts cloud providers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';

const secret = 'CI-TEST-ONLY-NEXUS-KEY-DO-NOT-USE-IN-PRODUCTION';
const host = '127.0.0.1';

async function freePort() {
  const socket = createServer();
  socket.listen(0, host);
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

async function checkWebSocketDenied(url) {
  return new Promise((resolve, reject) => {
    const client = new WebSocket(url);
    const timer = setTimeout(() => {
      client.terminate();
      reject(new Error('WebSocket denial timed out'));
    }, 4000);
    client.once('unexpected-response', (_request, response) => {
      clearTimeout(timer);
      response.resume();
      resolve(response.statusCode);
    });
    client.once('open', () => {
      clearTimeout(timer);
      client.terminate();
      reject(new Error('Unauthenticated WebSocket was accepted'));
    });
    client.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function main() {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NEXUS_HOST: host,
      NEXUS_PORT: String(port),
      PORT: String(port),
      NEXUS_API_KEY: secret,
      NODE_ENV: 'test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  const capture = (chunk) => {
    logs = (logs + chunk.toString()).slice(-12000);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  try {
    const base = 'http://' + host + ':' + port;
    let ready = false;
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('Server process exited before becoming ready');
      try {
        const response = await fetch(base + '/api/health', { signal: AbortSignal.timeout(800) });
        assert.equal(response.status, 401, 'Unauthenticated API should be denied');
        ready = true;
        break;
      } catch (error) {
        if (error?.code === 'ERR_ASSERTION') throw error;
        await sleep(250);
      }
    }
    if (!ready) throw new Error('Server did not become healthy within the startup deadline');

    const response = await fetch(base + '/api/health', {
      headers: { 'x-api-key': secret },
      signal: AbortSignal.timeout(2000)
    });
    assert.equal(response.status, 200, 'Header-authenticated health API should succeed');
    const result = await response.json();
    assert.equal(result.status, 'ok');
    assert.equal(await checkWebSocketDenied('ws://' + host + ':' + port), 401);
    console.log('Nexus production-entrypoint smoke test passed: API denied/allowed and WS denied');
  } catch (error) {
    // Avoid accidentally echoing the key in logs.
    console.error('Nexus startup smoke test failed: ' + error.message);
    console.error(logs.replaceAll(secret, '[REDACTED]'));
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    if (child.exitCode === null) {
      await Promise.race([once(child, 'exit'), sleep(2500)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }
}

await main();
