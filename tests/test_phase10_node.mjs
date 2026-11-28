import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';

const PORT = 3460;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-node-p10-'));
const DB_PATH = path.join(TMP_DIR, 'node_p10.db');

async function waitForHealth(proc) {
  for (let i = 0; i < 40; i++) {
    if (proc.exitCode !== null) {
      throw new Error(`Node fallback server exited prematurely with code ${proc.exitCode}`);
    }
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for Node fallback server');
}

test('Node fallback Phase 10 security headers, auth guard, and rate limiting parity', async () => {
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      PARK_DB_PATH: DB_PATH,
      PARK_AUTH_SECRET: 'node-p10-auth-secret',
      PARK_RATE_LIMIT_AUTH_MAX: '4',
      PARK_RATE_LIMIT_WINDOW_SECONDS: '60',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(proc);

    // 1. Security headers and health check
    const health = await fetch(`${BASE_URL}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(health.headers.get('x-request-id'));
    const hJson = await health.json();
    assert.equal(hJson.status, 'ok');
    assert.equal(hJson.auth_secret_configured, true);

    const sess = await fetch(`${BASE_URL}/api/auth/session`);
    assert.equal(sess.status, 200);
    assert.equal(sess.headers.get('cache-control'), 'no-store');

    // 2. /api/seed blocked without admin
    const seedAnon = await fetch(`${BASE_URL}/api/seed`, { method: 'POST' });
    assert.equal(seedAnon.status, 401);

    // 3. Rate limit on /api/auth/login returns 429 after 4 calls from same IP
    const ipHeaders = {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '203.0.113.88',
    };
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: ipHeaders,
        body: JSON.stringify({ email: 'missing@example.com', password: 'WrongPassword1!' }),
      });
      assert.equal(r.status, 401);
      assert.equal(r.headers.get('x-ratelimit-limit'), '4');
    }
    const blocked = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: ipHeaders,
      body: JSON.stringify({ email: 'missing@example.com', password: 'WrongPassword1!' }),
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
});
