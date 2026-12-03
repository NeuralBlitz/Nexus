/**
 * Temporary containment policy for legacy CodeSandbox interpreter backends.
 *
 * Worker threads, temporary directories, language runtimes and compile steps
 * are not OS security boundaries. Until Nexus has an independently isolated
 * execution worker, reject all host-executing languages by default.
 *
 * Deliberate developer opt-in is ONLY permitted for a loopback-bound local
 * development process. Never interpret caller-supplied execution options as
 * authority to override this check.
 */
const ACKNOWLEDGEMENT = 'I_ACCEPT_UNISOLATED_HOST_CODE_EXECUTION';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function assertHostExecutionAllowed(env = process.env) {
  const host = env.NEXUS_HOST || '127.0.0.1';
  const explicitlyEnabled = env.NODE_ENV === 'development'
    && env.NEXUS_UNSAFE_HOST_EXECUTION === ACKNOWLEDGEMENT
    && LOOPBACK_HOSTS.has(host);
  if (!explicitlyEnabled) {
    throw new Error(
      'Nexus host code execution is disabled: no verified OS sandbox is configured. ' +
      'Only an explicitly acknowledged, loopback-bound development process may use legacy interpreters.'
    );
  }
  return true;
}
