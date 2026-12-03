#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/**
 * Validate production secrets and select the Replit ingress listener.
 * Deliberately does not log or persist the API key.
 */
export function configureDeploymentEnvironment(env) {
  if (typeof env.NEXUS_API_KEY !== 'string' || env.NEXUS_API_KEY.length < 32) {
    throw new Error('NEXUS_API_KEY must be configured as a strong, randomly generated deployment secret (at least 32 characters)');
  }
  return {
    ...env,
    NODE_ENV: 'production',
    NEXUS_HOST: '0.0.0.0',
    NEXUS_PORT: '3000',
    PORT: '3000'
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    Object.assign(process.env, configureDeploymentEnvironment(process.env));
    // Load the canonical secured server, never the legacy root index.js.
    await import('../src/server.js');
  } catch (error) {
    console.error('[NEXUS] Deployment startup refused: ' + error.message);
    process.exitCode = 78;
  }
}
