import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';

const PORT = 3458;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-node-p8-'));
const DB_PATH = path.join(TMP_DIR, 'node_p8.db');
const OUTBOX_DIR = path.join(TMP_DIR, 'outbox');

function verifyEmailFromOutbox(email) {
  const files = fs.readdirSync(OUTBOX_DIR).filter((f) => f.endsWith('.json')).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const data = JSON.parse(fs.readFileSync(path.join(OUTBOX_DIR, files[i]), 'utf8'));
    if (data.to === email && data.token) return data.token;
  }
  throw new Error(`No outbox token found for ${email}`);
}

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

test('Node fallback Phase 8 AI recommendations & personalization parity', async () => {
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      PARK_DB_PATH: DB_PATH,
      PARK_AUTH_SECRET: 'node-p8-auth-secret',
      ENVIRONMENT: 'development',
      NODE_ENV: 'development',
      PARK_ENV: 'development',
      K_SERVICE: '',
      PARK_EMAIL_OUTBOX_DIR: OUTBOX_DIR,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(proc);

    const arr = new Date(Date.now() + 5 * 3600 * 1000);
    arr.setMinutes(0, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const arrDate = `${arr.getFullYear()}-${pad(arr.getMonth() + 1)}-${pad(arr.getDate())}`;
    const arrTime = `${pad(arr.getHours())}:${pad(arr.getMinutes())}`;

    // 1. Anonymous discovery returns explainable recommendations & comparisons
    const anonRes = await fetch(
      `${BASE_URL}/api/discover?destination=Pari%20Chowk&arrival_date=${arrDate}&arrival_time=${arrTime}&max_walking_distance_m=3000&duration_minutes=120`,
    );
    assert.equal(anonRes.status, 200);
    const anonBody = await anonRes.json();
    assert.ok(anonBody.total_results >= 2);
    assert.ok(anonBody.recommendation_summary);
    assert.equal(anonBody.recommendation_summary.personalized_for_user, false);
    assert.equal(anonBody.results[0].recommendation.badge, 'Top AI Pick');
    assert.ok(anonBody.results[0].recommendation.reasons.length >= 1);
    assert.ok(['low', 'moderate', 'high', 'surging', 'unknown'].includes(anonBody.results[0].demand_level));
    assert.ok(['filling_fast', 'steady', 'easing', 'unknown'].includes(anonBody.results[0].occupancy_trend));
    assert.ok(anonBody.results.some((r) => r.is_cheapest));
    assert.ok(anonBody.results.some((r) => r.is_nearest));

    // 2. Register driver, book & pay at target lot to verify personalization
    const regRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        name: 'Node P8 Driver',
        email: 'node_p8@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(regRes.status, 201);
    const auth = await regRes.json();
    const verRes = await fetch(`${BASE_URL}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ token: verifyEmailFromOutbox('node_p8@example.com') }),
    });
    assert.equal(verRes.status, 200);
    const headers = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Authorization: `Bearer ${auth.access_token}`,
    };

    const targetLot = anonBody.results[anonBody.results.length - 1];
    const startDt = new Date(Date.now() + 8 * 3600 * 1000);
    startDt.setMinutes(0, 0, 0);
    const endDt = new Date(startDt.getTime() + 2 * 3600 * 1000);
    const fmtIso = (d) =>
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;

    const holdRes = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        lot_id: targetLot.id,
        start_time: fmtIso(startDt),
        end_time: fmtIso(endDt),
        vehicle_type: 'car',
        spaces_reserved: 1,
        redeem_points: 0,
      }),
    });
    assert.equal(holdRes.status, 201);
    const held = await holdRes.json();

    const payRes = await fetch(`${BASE_URL}/api/bookings/${held.id}/pay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ simulate_outcome: 'success' }),
    });
    assert.equal(payRes.status, 200);

    const persRes = await fetch(
      `${BASE_URL}/api/discover?destination=Pari%20Chowk&arrival_date=${arrDate}&arrival_time=${arrTime}&max_walking_distance_m=3000&duration_minutes=120`,
      { headers },
    );
    assert.equal(persRes.status, 200);
    const persBody = await persRes.json();
    assert.equal(persBody.recommendation_summary.personalized_for_user, true);
    const visitedLot = persBody.results.find((r) => r.id === targetLot.id);
    assert.ok(visitedLot);
    assert.ok(visitedLot.recommendation.personalization_score > 0);
    assert.ok(
      visitedLot.recommendation.reasons.some((r) => r.toLowerCase().includes('parked here 1x previously')),
    );
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
});
