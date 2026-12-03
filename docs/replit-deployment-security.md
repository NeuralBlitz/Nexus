# Nexus Replit deployment security

This runbook applies **only** to `NeuralBlitz/Nexus`. Authentication/deployment security PR #2 was merged into `main` on December 3, 2026. Source control changes do **not** establish that Replit Publishing has adopted the configuration or that production is secure.

## Canonical command and network mapping

- `package.json`: `npm start` runs `node src/server.js`.
- `.replit` production run: `node scripts/replit-start.mjs`.
- The deployment launcher validates `NEXUS_API_KEY`, then runs **the same** secured `src/server.js`.
- The launcher sets `NEXUS_HOST=0.0.0.0`, `NEXUS_PORT=3000`, `PORT=3000`, and `NODE_ENV=production`. The Replit external port-80 mapping must target local port 3000. Ordinary `npm start` continues binding loopback by default.
- The supported deployment configuration has **exactly one** `[[ports]]` block: local `3000` to external `80`. Historical development/debug mappings (3001, 3002, 8080, and others) were removed because every mapped port expands the possible external ingress surface. Workflows that relied on those preview ports must use local-only tools or a separately reviewed configuration; do not re-expose unauthenticated services.
- The historical root `index.js` remains in Git history/source but **is not the supported production entry point**. Do not point a public deployment at it without equivalent authenticated HTTP and WebSocket controls.

## Secrets and TLS requirements

1. Generate a new, high-entropy operator key using a secure random generator (for example `openssl rand -hex 32`).
2. Store `NEXUS_API_KEY` **only in Replit Publishing / production Secrets**. Development secrets and production secrets are separate. Never commit it, put it in the README, share it in an issue, or transmit it in a URL.
3. The launcher refuses to start unless this value is at least 32 characters. It does not validate key entropy; operators must use randomly generated credentials.
4. Replit's public ingress must terminate HTTPS/WSS and restrict direct access to the plain HTTP listener. The `0.0.0.0` bind allows the platform's reverse proxy to reach the server; it is **not itself TLS protection**.
5. The browser dashboard exchanges the operator key once through `POST /auth/session` for a one-hour, HttpOnly, SameSite=Strict session cookie. Remote session creation requires an HTTPS same-origin request. WebSocket upgrades and messages recheck authorization. A shared operator key is not a substitute for user accounts or RBAC.
6. Rotate `NEXUS_API_KEY` after suspected exposure and after any change to deployment ownership. Rotation also requires invalidating established sessions; a process restart clears the current in-memory session table.

## Pre-publish verification

- Review `scripts/replit-start.mjs`, `.replit`, `src/server.js`, `src/security/network-entry.js`, and `src/security/browser-session.js` together.
- Run `npm ci` and the repository's Node.js CI matrix.
- Run `node --test src/security/deployment-config.test.js src/security/network-entry.test.js src/security/browser-session.test.js src/security/network-gate.test.js` to validate the configuration and perimeter.
- On the deployed URL, verify that an unauthenticated `GET /api/health` is rejected (401), a valid operator-key request succeeds, and an unauthenticated WebSocket upgrade is rejected.
- Verify operator dashboard login from the public HTTPS origin, subsequent WSS functionality, session expiry/logout, cookie Secure/HttpOnly flags, and denial of cross-origin upgrade attempts.
- Verify that no direct plain HTTP port is accessible from an untrusted network, and test clean startup, shutdown, rollback, secret rotation, and persistence behavior.
- Check the actual Replit Publishing run command and port mapping **after publishing**, since the connected GitHub branch is not the deployed application.

## Known release blockers

- Per-user RBAC and least-privilege capability grants remain incomplete. The legacy Git tool now fails closed for writes, and the Bash tool permits only restricted diagnostics; neither provides an OS isolation boundary.
- The legacy code sandbox is guarded against host interpreter execution by default after PR #10, but its temporary acknowledged local developer opt-in is **not isolated**. A verified OS-level execution worker remains a release prerequisite for any public code-execution feature.
- **Autoscale/browser session consistency:** `.replit` currently selects autoscale, while `src/security/browser-session.js` keeps browser sessions in a process-local `Map`. Without verified single-instance routing or a shared session store, browser login and WebSocket upgrades can land on different replicas. Track this P0 risk in [issue #14](https://github.com/NeuralBlitz/Nexus/issues/14).
- Persistence currently writes SQLite under the repository's local `data/` directory; confirm production durability/backup requirements before publishing an autoscaled instance.
- Continuous green CI cannot substitute for an independent production smoke test or security review.

Tracking: [Nexus audit #1](https://github.com/NeuralBlitz/Nexus/issues/1), [Replit deployment blocker #4](https://github.com/NeuralBlitz/Nexus/issues/4), [Security PR #2](https://github.com/NeuralBlitz/Nexus/pull/2).
