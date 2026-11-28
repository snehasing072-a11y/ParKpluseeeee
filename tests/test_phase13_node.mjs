import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

async function waitForHealth(baseUrl, proc) {
  for (let i = 0; i < 40; i++) {
    if (proc.exitCode !== null) {
      throw new Error(`Node server exited prematurely with code ${proc.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}`);
}

function futureWindow(hoursAhead = 4, durationHours = 2) {
  const start = new Date(Date.now() + hoursAhead * 3600_000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + durationHours * 3600_000);
  const fmt = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(
      d.getHours(),
    ).padStart(2, '0')}:00:00`;
  return [fmt(start), fmt(end)];
}

function startMockSmtpServer() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let current = { from: '', to: [], raw: '' };
    socket.write('220 mock.smtp.local ESMTP ParkPulse\r\n');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        if (inData) {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx === -1) break;
          current.raw += buffer.slice(0, endIdx);
          buffer = buffer.slice(endIdx + 5);
          inData = false;
          messages.push({ ...current });
          current = { from: '', to: [], raw: '' };
          socket.write('250 2.0.0 OK queued\r\n');
          continue;
        }
        const nlIdx = buffer.indexOf('\r\n');
        if (nlIdx === -1) break;
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 2);
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-mock.smtp.local\r\n250 SIZE 10485760\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          current.from = line.slice(10).trim();
          socket.write('250 2.1.0 Ok\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          current.to.push(line.slice(8).trim());
          socket.write('250 2.1.5 Ok\r\n');
        } else if (upper === 'DATA') {
          inData = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
          return;
        } else if (upper === 'RSET' || upper === 'NOOP') {
          socket.write('250 2.0.0 Ok\r\n');
        } else {
          socket.write('502 Command not implemented\r\n');
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        messages,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

function extractTokenFromSmtpRaw(rawBody) {
  const unfolded = String(rawBody || '')
    .replace(/=\r?\n/g, '')
    .replace(/=3D/gi, '=');
  const match = unfolded.match(/\/verify-email\?token=([A-Za-z0-9_-]+)/);
  assert.ok(match && match[1], `Verification token not found in SMTP payload:\n${unfolded}`);
  return match[1];
}

test('Phase 13 Node: unconfigured SMTP reports truthful status, hashes tokens, and blocks unverified actions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-p13-unconf-'));
  const dbPath = path.join(tmpDir, 'p13_unconf.db');
  const port = 3463;
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      PARK_DB_PATH: dbPath,
      PARK_AUTH_SECRET: 'node-p13-unconf-secret',
      ENVIRONMENT: 'development',
      NODE_ENV: 'development',
      PARK_ENV: 'development',
      K_SERVICE: '',
      SMTP_HOST: '',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      PARK_EMAIL_OUTBOX_DIR: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(baseUrl, proc);

    const rDrv = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Unconf Driver',
        email: 'p13_unconf_drv@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(rDrv.status, 201);
    const drvAuth = await rDrv.json();
    assert.equal(drvAuth.user.email_verified, false);
    assert.equal(drvAuth.user.email_verified_at, null);
    assert.equal(drvAuth.verification_email_sent, false);
    assert.ok(drvAuth.verification_delivery_error && drvAuth.verification_delivery_error.includes('SMTP_HOST'));

    const rOwn = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Unconf Owner',
        email: 'p13_unconf_own@example.com',
        password: 'Password123!',
        role: 'owner',
      }),
    });
    assert.equal(rOwn.status, 201);
    const ownAuth = await rOwn.json();
    assert.equal(ownAuth.user.email_verified, false);
    assert.equal(ownAuth.verification_email_sent, false);

    // Check DB stores SHA-256 hash only (64 hex chars), no raw token column
    const rawDb = new DatabaseSync(dbPath);
    const tokenRows = rawDb.prepare('SELECT * FROM email_verification_tokens').all();
    rawDb.close();
    assert.equal(tokenRows.length, 2);
    for (const row of tokenRows) {
      assert.match(row.token_hash, /^[0-9a-f]{64}$/);
      assert.equal(row.used_at, null);
      assert.ok(row.expires_at);
    }

    const drvHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${drvAuth.access_token}`,
    };
    const ownHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownAuth.access_token}`,
    };

    // Unverified driver can still view My Bookings (navigation allowed)
    const myRes = await fetch(`${baseUrl}/api/bookings/my`, { headers: drvHeaders });
    assert.equal(myRes.status, 200);

    // Unverified driver blocked from creating booking holds
    const [st, en] = futureWindow(5, 2);
    const holdBlocked = await fetch(`${baseUrl}/api/bookings/hold`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({
        lot_id: 1,
        start_time: st,
        end_time: en,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(holdBlocked.status, 403);
    assert.match((await holdBlocked.json()).detail, /verify your email/i);

    // Unverified driver blocked from Razorpay order & verify endpoints
    const orderBlocked = await fetch(`${baseUrl}/api/payments/razorpay/order`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({ booking_id: 1 }),
    });
    assert.equal(orderBlocked.status, 403);

    // Unverified owner can inspect dashboard (200) but cannot create facilities (403)
    const dashRes = await fetch(`${baseUrl}/api/owner/dashboard`, { headers: ownHeaders });
    assert.equal(dashRes.status, 200);

    const facBlocked = await fetch(`${baseUrl}/api/owner/facilities`, {
      method: 'POST',
      headers: ownHeaders,
      body: JSON.stringify({
        name: 'Blocked Plaza',
        address: 'Alpha 1, Greater Noida',
        area: 'Alpha 1',
        lot_type: 'office',
        latitude: 28.4744,
        longitude: 77.5039,
        capacity: 20,
        bookable_capacity: 10,
        price_per_hour: 40,
        supported_vehicles: 'both',
        opening_time: '00:00',
        closing_time: '24:00',
        is_24_hours: true,
        is_active: true,
      }),
    });
    assert.equal(facBlocked.status, 403);
    assert.match((await facBlocked.json()).detail, /verify your email/i);
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 13 Node: SMTP email verification lifecycle, expiry, resend invalidation, and unlocked flows', async () => {
  const smtp = await startMockSmtpServer();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-p13-smtp-'));
  const dbPath = path.join(tmpDir, 'p13_smtp.db');
  const port = 3464;
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      PARK_DB_PATH: dbPath,
      PARK_AUTH_SECRET: 'node-p13-smtp-secret',
      ENVIRONMENT: 'development',
      NODE_ENV: 'development',
      PARK_ENV: 'development',
      K_SERVICE: '',
      APP_URL: 'https://parkpulse.example.com',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp.port),
      SMTP_USE_TLS: 'false',
      SMTP_FROM_EMAIL: 'verify@parkpulse.test',
      PARK_ADMIN_EMAIL: 'p13_admin@parkpulse.test',
      PARK_ADMIN_PASSWORD: 'AdminStrongPass99!',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(baseUrl, proc);

    // 1. Register driver & owner -> SMTP sends verification emails
    const rDrv = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'SMTP Driver',
        email: 'p13_smtp_drv@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(rDrv.status, 201);
    const drvAuth = await rDrv.json();
    assert.equal(drvAuth.verification_email_sent, true);
    assert.equal(drvAuth.verification_delivery_error, null);
    assert.equal(drvAuth.user.email_verified, false);

    const rOwn = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'SMTP Owner',
        email: 'p13_smtp_own@example.com',
        password: 'Password123!',
        role: 'owner',
      }),
    });
    assert.equal(rOwn.status, 201);
    const ownAuth = await rOwn.json();
    assert.equal(ownAuth.verification_email_sent, true);
    assert.equal(ownAuth.user.email_verified, false);

    assert.equal(smtp.messages.length, 2);
    const unfoldedFirst = smtp.messages[0].raw.replace(/=\r?\n/g, '').replace(/=3D/gi, '=');
    assert.match(unfoldedFirst, /https:\/\/parkpulse\.example\.com\/verify-email\?token=/);
    const initialDrvToken = extractTokenFromSmtpRaw(smtp.messages[0].raw);
    const initialOwnToken = extractTokenFromSmtpRaw(smtp.messages[1].raw);

    const drvHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${drvAuth.access_token}`,
    };
    const ownHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownAuth.access_token}`,
    };

    // 2. Invalid token fails (400)
    const badVer = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'invalid-token-value-0000' }),
    });
    assert.equal(badVer.status, 400);

    // 3. Authenticated resend issues new token and invalidates old unused token
    const resendDrv = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(resendDrv.status, 200);
    const resendJson = await resendDrv.json();
    assert.equal(resendJson.sent, true);
    assert.equal(resendJson.provider, 'smtp');
    assert.equal(smtp.messages.length, 3);
    const newDrvToken = extractTokenFromSmtpRaw(smtp.messages[2].raw);
    assert.notEqual(newDrvToken, initialDrvToken);

    // Old superseded token rejected with 409
    const oldTokenUse = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: initialDrvToken }),
    });
    assert.equal(oldTokenUse.status, 409);

    // New token verifies driver cleanly
    const verDrv = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: newDrvToken }),
    });
    assert.equal(verDrv.status, 200);
    const verDrvJson = await verDrv.json();
    assert.equal(verDrvJson.verified, true);
    assert.equal(verDrvJson.user.email_verified, true);
    assert.ok(verDrvJson.user.email_verified_at);

    // Reusing verified token rejected with 409; resend while verified rejected with 409
    const reuseDrv = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: newDrvToken }),
    });
    assert.equal(reuseDrv.status, 409);

    const resendVerified = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(resendVerified.status, 409);

    // 4. Expired token returns 400; unauthenticated resend issues fresh token & verifies owner
    const rawDb = new DatabaseSync(dbPath);
    const ownHash = crypto.createHash('sha256').update(initialOwnToken).digest('hex');
    rawDb.prepare("UPDATE email_verification_tokens SET expires_at = '2020-01-01 00:00:00' WHERE token_hash = ?").run(
      ownHash,
    );
    rawDb.close();

    const expRes = await fetch(`${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(initialOwnToken)}`);
    assert.equal(expRes.status, 400);
    assert.match((await expRes.json()).detail, /expired/i);

    // Unknown email resend does not enumerate account existence
    const anonUnknown = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'does-not-exist@example.com' }),
    });
    assert.equal(anonUnknown.status, 200);
    assert.equal((await anonUnknown.json()).sent, false);

    // Unauthenticated resend for unverified owner sends email
    const anonOwn = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'p13_smtp_own@example.com' }),
    });
    assert.equal(anonOwn.status, 200);
    assert.equal((await anonOwn.json()).sent, true);
    assert.equal(smtp.messages.length, 4);
    const freshOwnToken = extractTokenFromSmtpRaw(smtp.messages[3].raw);

    const verOwn = await fetch(`${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(freshOwnToken)}`);
    assert.equal(verOwn.status, 200);
    assert.equal((await verOwn.json()).user.email_verified, true);

    // 5. Verified owner creates facility & verified driver completes booking + payment
    const facRes = await fetch(`${baseUrl}/api/owner/facilities`, {
      method: 'POST',
      headers: ownHeaders,
      body: JSON.stringify({
        name: 'Verified Owner Hub',
        address: 'Alpha 1, Greater Noida',
        area: 'Alpha 1',
        lot_type: 'office',
        latitude: 28.4744,
        longitude: 77.5039,
        capacity: 20,
        bookable_capacity: 10,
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

    const [st, en] = futureWindow(4, 2);
    const holdRes = await fetch(`${baseUrl}/api/bookings/hold`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({
        lot_id: lot.id,
        start_time: st,
        end_time: en,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(holdRes.status, 201);
    const held = await holdRes.json();

    const payRes = await fetch(`${baseUrl}/api/bookings/${held.id}/pay`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({ payment_method: 'test_upi', simulate_outcome: 'success' }),
    });
    assert.equal(payRes.status, 200);
    assert.equal((await payRes.json()).status, 'confirmed');

    // 6. Admin governance user list reflects email verification state cleanly
    const admLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'p13_admin@parkpulse.test',
        password: 'AdminStrongPass99!',
      }),
    });
    assert.equal(admLogin.status, 200);
    const admAuth = await admLogin.json();
    assert.equal(admAuth.user.email_verified, true);

    const admUsers = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${admAuth.access_token}` },
    });
    assert.equal(admUsers.status, 200);
    const userRows = await admUsers.json();
    const drvRow = userRows.find((u) => u.email === 'p13_smtp_drv@example.com');
    const ownRow = userRows.find((u) => u.email === 'p13_smtp_own@example.com');
    assert.equal(drvRow.email_verified, true);
    assert.ok(drvRow.email_verified_at);
    assert.equal(ownRow.email_verified, true);
    assert.ok(ownRow.email_verified_at);
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    await smtp.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 13 Node: legacy migration backfills pre-existing users while new users start unverified', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-p13-mig-'));
  const dbPath = path.join(tmpDir, 'p13_mig.db');
  const outboxDir = path.join(tmpDir, 'outbox');
  const port = 3465;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Seed legacy users table without email_verified columns
  const initDb = new DatabaseSync(dbPath);
  initDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'driver',
      is_active BOOLEAN NOT NULL DEFAULT 1,
      membership_tier VARCHAR(24) NOT NULL DEFAULT 'bronze',
      reward_points_balance INTEGER NOT NULL DEFAULT 0,
      lifetime_points_earned INTEGER NOT NULL DEFAULT 0,
      lifetime_points_redeemed INTEGER NOT NULL DEFAULT 0,
      membership_upgraded_at DATETIME,
      created_at DATETIME NOT NULL
    );
  `);
  initDb
    .prepare("INSERT INTO users (name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)")
    .run('Legacy Driver', 'legacy_p13@example.com', 'pbkdf2$sha256$1$00$00', 'driver', '2025-01-01 00:00:00');
  initDb.close();

  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      PARK_DB_PATH: dbPath,
      PARK_AUTH_SECRET: 'node-p13-mig-secret',
      ENVIRONMENT: 'development',
      NODE_ENV: 'development',
      PARK_ENV: 'development',
      K_SERVICE: '',
      PARK_EMAIL_OUTBOX_DIR: outboxDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(baseUrl, proc);

    const checkDb = new DatabaseSync(dbPath);
    const legacy = checkDb.prepare('SELECT email_verified, email_verified_at FROM users WHERE email = ?').get(
      'legacy_p13@example.com',
    );
    checkDb.close();
    assert.equal(Boolean(legacy.email_verified), true);
    assert.ok(legacy.email_verified_at);

    const rNew = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Outbox Driver',
        email: 'outbox_p13@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(rNew.status, 201);
    const newAuth = await rNew.json();
    assert.equal(newAuth.user.email_verified, false);
    assert.equal(newAuth.verification_email_sent, true);

    const files = fs.readdirSync(outboxDir).filter((f) => f.endsWith('.json'));
    assert.equal(files.length, 1);
    const record = JSON.parse(fs.readFileSync(path.join(outboxDir, files[0]), 'utf8'));
    assert.equal(record.to, 'outbox_p13@example.com');
    assert.ok(record.token);

    const verRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: record.token }),
    });
    assert.equal(verRes.status, 200);
    assert.equal((await verRes.json()).user.email_verified, true);
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
