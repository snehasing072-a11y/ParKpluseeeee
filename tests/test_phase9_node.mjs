import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';

const PORT = 3459;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-node-p9-'));
const DB_PATH = path.join(TMP_DIR, 'node_p9.db');
const OUTBOX_DIR = path.join(TMP_DIR, 'outbox');

function readOutboxToken(email) {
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

test('Node fallback Phase 9 admin dashboard & governance parity', async () => {
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      PARK_DB_PATH: DB_PATH,
      PARK_AUTH_SECRET: 'node-p9-auth-secret',
      PARK_ADMIN_EMAIL: 'node_admin@parkpulse.test',
      PARK_ADMIN_PASSWORD: 'AdminStrongPass99!',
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

    // 1. Register driver & owner, verify public admin registration blocked
    const regAdmin = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        name: 'Rogue',
        email: 'rogue_node@example.com',
        password: 'Password123!',
        role: 'admin',
      }),
    });
    assert.equal(regAdmin.status, 422);

    const regDrv = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        name: 'Node P9 Driver',
        email: 'node_p9_drv@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(regDrv.status, 201);
    const drvAuth = await regDrv.json();
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ token: readOutboxToken('node_p9_drv@example.com') }),
        })
      ).status,
      200,
    );
    const drvHeaders = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Authorization: `Bearer ${drvAuth.access_token}`,
    };

    const regOwn = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        name: 'Node P9 Owner',
        email: 'node_p9_own@example.com',
        password: 'Password123!',
        role: 'owner',
      }),
    });
    assert.equal(regOwn.status, 201);
    const ownAuth = await regOwn.json();
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify({ token: readOutboxToken('node_p9_own@example.com') }),
        })
      ).status,
      200,
    );
    const ownHeaders = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Authorization: `Bearer ${ownAuth.access_token}`,
    };

    // Non-admin rejected
    const drvAdminCheck = await fetch(`${BASE_URL}/api/admin/overview`, { headers: drvHeaders });
    assert.equal(drvAdminCheck.status, 403);

    // 2. Admin login
    const admLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        email: 'node_admin@parkpulse.test',
        password: 'AdminStrongPass99!',
      }),
    });
    assert.equal(admLogin.status, 200);
    const admAuth = await admLogin.json();
    assert.equal(admAuth.user.role, 'admin');
    const admHeaders = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Authorization: `Bearer ${admAuth.access_token}`,
    };

    // 3. Owner creates lot, driver hits 2 payment failures + 1 facility cancel incident
    const facRes = await fetch(`${BASE_URL}/api/owner/facilities`, {
      method: 'POST',
      headers: ownHeaders,
      body: JSON.stringify({
        name: 'Node P9 Plaza',
        address: 'Alpha 1, Greater Noida',
        area: 'Alpha 1',
        lot_type: 'office',
        latitude: 28.475,
        longitude: 77.505,
        capacity: 30,
        bookable_capacity: 15,
        price_per_hour: 50,
        supported_vehicles: 'both',
        opening_time: '00:00',
        closing_time: '24:00',
        is_24_hours: true,
        is_active: true,
      }),
    });
    assert.equal(facRes.status, 201);
    const lot = await facRes.json();

    const pad = (n) => String(n).padStart(2, '0');
    const fmtIso = (d) =>
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
    const baseDt = new Date(Date.now() + 6 * 3600 * 1000);
    baseDt.setMinutes(0, 0, 0);

    for (let i = 0; i < 2; i++) {
      const st = new Date(baseDt.getTime() + i * 3 * 3600 * 1000);
      const en = new Date(st.getTime() + 2 * 3600 * 1000);
      const hold = await fetch(`${BASE_URL}/api/bookings/hold`, {
        method: 'POST',
        headers: drvHeaders,
        body: JSON.stringify({
          lot_id: lot.id,
          start_time: fmtIso(st),
          end_time: fmtIso(en),
          vehicle_type: 'car',
          spaces_reserved: 1,
        }),
      });
      assert.equal(hold.status, 201);
      const held = await hold.json();
      const payFail = await fetch(`${BASE_URL}/api/bookings/${held.id}/pay`, {
        method: 'POST',
        headers: drvHeaders,
        body: JSON.stringify({ payment_method: 'test_upi', simulate_outcome: 'fail' }),
      });
      assert.equal(payFail.status, 200);
    }

    const stOk = new Date(baseDt.getTime() + 10 * 3600 * 1000);
    const enOk = new Date(stOk.getTime() + 2 * 3600 * 1000);
    const holdOk = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({
        lot_id: lot.id,
        start_time: fmtIso(stOk),
        end_time: fmtIso(enOk),
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(holdOk.status, 201);
    const heldOk = await holdOk.json();
    const payOk = await fetch(`${BASE_URL}/api/bookings/${heldOk.id}/pay`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({ payment_method: 'test_card', simulate_outcome: 'success' }),
    });
    assert.equal(payOk.status, 200);

    const cancRes = await fetch(`${BASE_URL}/api/owner/bookings/${heldOk.id}/cancel`, {
      method: 'POST',
      headers: ownHeaders,
      body: JSON.stringify({ reason: 'Gate repair', is_facility_issue: true }),
    });
    assert.equal(cancRes.status, 200);

    // 4. Verify admin overview payload parity
    const ovRes = await fetch(`${BASE_URL}/api/admin/overview`, { headers: admHeaders });
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.ok(ov.summary.total_bookings >= 3);
    assert.equal(ov.booking_trends.length, 14);
    assert.equal(ov.weekly_trends.length, 8);
    assert.equal(ov.monthly_trends.length, 6);
    assert.ok(ov.payment_status_breakdown.length >= 1);
    assert.ok(ov.recent_bookings.length >= 3);
    assert.ok(ov.reported_issues.length >= 1);
    assert.ok(
      ov.suspicious_activities.some(
        (s) => s.user_id === drvAuth.user.id && s.signal_type === 'repeated_payment_failures',
      ),
    );

    const incRes = await fetch(`${BASE_URL}/api/admin/incidents/${ov.reported_issues[0].id}`, {
      method: 'PATCH',
      headers: admHeaders,
      body: JSON.stringify({ status: 'under_review' }),
    });
    assert.equal(incRes.status, 200);
    assert.equal((await incRes.json()).status, 'under_review');

    // 5. Verify user suspend blocks login & token
    const suspRes = await fetch(`${BASE_URL}/api/admin/users/${drvAuth.user.id}`, {
      method: 'PATCH',
      headers: admHeaders,
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(suspRes.status, 200);
    assert.equal((await suspRes.json()).is_active, false);

    const blockedMe = await fetch(`${BASE_URL}/api/auth/me`, { headers: drvHeaders });
    assert.equal(blockedMe.status, 403);
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
});
