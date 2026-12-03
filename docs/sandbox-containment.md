# Nexus host code-execution containment

> **Status:** This is an interim fail-closed control, not an operating-system sandbox. Relevant only to `NeuralBlitz/Nexus`.

## Why the default is disabled

The legacy `CodeSandbox` implementation can launch Bash, Python, native programs, and other interpreters under the privileges of the running Node.js service. Its JavaScript implementation uses an evaluated worker program, and its SQL implementation connects to the application's persistence store. Temporary folders, worker threads, language-level keyword checks, and the `networkAccess`/`fileSystemAccess` configuration flags **do not enforce a kernel-level isolation boundary**.

The default is therefore to **reject host execution before creating a task or launching a child process**, including direct calls to individual language methods. This covers JavaScript, TypeScript, Bun, Python, Perl, Go, C, C++, Ruby, PHP, Lua, R, Rust, Bash and SQL. The general `execute()` and `executeWithState()` entry points are covered through those direct method checks.

Passive JSON, YAML, HTML and Markdown analysis can remain enabled. They are not a general code execution service and must still receive ordinary input-size and denial-of-service controls.

## CLI fallback containment

The legacy Nexus CLI formerly used a separate JavaScript `new Function` or Bash/Python process fallback when it failed to import `CodeSandbox`. That bypassed host execution policy. The containment branch removes the fallback entirely: `sandbox` commands and interactive mode must use the canonical `CodeSandbox` implementation. Missing or broken imports now result in an error, not fallback execution. The CLI language list indicates blocked execution by default rather than implying all listed interpreters are safe and available.

This change covers the **CLI sandbox command**, not every separate command provided by `src/cli.js`. Other privileged CLI actions (including system inspection and external provider integrations) still require a capability-scoped security audit.

## Local developer compatibility only

This legacy functionality may be deliberately enabled *only* in a loopback-bound development process with both settings below:

```env
NODE_ENV=development
NEXUS_UNSAFE_HOST_EXECUTION=I_ACCEPT_UNISOLATED_HOST_CODE_EXECUTION
NEXUS_HOST=127.0.0.1
```

This does **not make the interpreter safe for untrusted input**. Any code run with this opt-in may have all privileges of the Nexus process and may read its accessible files or network. Never use this opt-in for remotely reachable services, production, shared workstations processing untrusted code, or automated agents without human review. A caller cannot enable it through request parameters or `CodeSandbox` options.

## Production replacement requirements

Before reintroducing arbitrary code execution as a production capability:

1. Use a separate, restricted worker identity and an OS-enforced sandbox (namespaces, seccomp/LSM and cgroups, or an isolated VM).
2. Restrict filesystem access to a temporary mount namespace and remove secrets and parent application credentials.
3. Disable network access at the OS boundary by default; use an explicitly allowed egress policy when truly needed.
4. Use hard CPU, memory, file, disk and wall-time limits enforced *outside* the interpreter process.
5. Bind a typed execution grant to the authenticated principal and requested capability, enforce per-user RBAC and audit all executions.
6. Add adversarial tests for filesystem escape, network attempts, subprocess spawning, cross-tenant access, timeout and cleanup failures.
7. Prove the actual deployed entry point invokes the isolated worker; tests of `src/sandbox/code-sandbox.js` alone do not establish that property.

Tracking: [Audit #1](https://github.com/NeuralBlitz/Nexus/issues/1).
