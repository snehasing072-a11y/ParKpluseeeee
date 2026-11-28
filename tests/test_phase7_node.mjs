import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';

const PORT = 3457;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-node-p7-'));
const DB_PATH = path.join(TMP_DIR, 'node_p7.db');
const TEST_SECRET = 'rzp_test_node_secret_123';
const WH_SECRET = 'whsec_node_test_123';

function signWebhook(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function startMockSmtpServer() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let current = '';
    socket.write('220 mock.smtp.local ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        if (inData) {
          const idx = buffer.indexOf('\r\n.\r\n');
          if (idx === -1) break;
          current += buffer.slice(0, idx);
          buffer = buffer.slice(idx + 5);
          inData = false;
          messages.push(current);
          current = '';
          socket.write('250 2.0.0 OK\r\n');
          continue;
        }
        const nl = buffer.indexOf('\r\n');
        if (nl === -1) break;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const up = line.toUpperCase();
        if (up.startsWith('EHLO') || up.startsWith('HELO')) socket.write('250-localhost\r\n250 OK\r\n');
        else if (up.startsWith('MAIL FROM:') || up.startsWith('RCPT TO:') || up === 'RSET' || up === 'NOOP') socket.write('250 OK\r\n');
        else if (up === 'DATA') {
          inData = true;
          socket.write('354 End data\r\n');
        } else if (up === 'QUIT') {
          socket.write('221 Bye\r\n');
          socket.end();
          return;
        } else socket.write('502 Unsupported\r\n');
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, messages, close: () => new Promise((r) => server.close(r)) }));
  });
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

test('Node fallback Phase 7 Razorpay endpoints & schema parity', async () => {
  const smtp = await startMockSmtpServer();
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      PARK_DB_PATH: DB_PATH,
      PARK_AUTH_SECRET: 'node-p7-auth-secret',
      RAZORPAY_KEY_ID: 'rzp_test_node123',
      RAZORPAY_KEY_SECRET: TEST_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WH_SECRET,
      ENVIRONMENT: 'production',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp.port),
      SMTP_USE_TLS: 'false',
      SMTP_FROM_EMAIL: 'verify@parkpulse.test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(proc);

    // 1. Config endpoint reflects test mode & production simulated block
    const cfgRes = await fetch(`${BASE_URL}/api/payments/config`);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.razorpay_enabled, true);
    assert.equal(cfg.razorpay_mode, 'razorpay_test');
    assert.equal(cfg.fallback_simulated_enabled, false);
    assert.equal(cfg.webhook_configured, true);

    // 2. Register driver, verify email, & create hold
    const regRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        name: 'Node Driver',
        email: 'node_p7@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(regRes.status, 201);
    const auth = await regRes.json();
    assert.equal(auth.verification_email_sent, true);
    const rawEmail = smtp.messages[0].replace(/=\r?\n/g, '').replace(/=3D/gi, '=');
    const tokenMatch = rawEmail.match(/\/verify-email\?token=([A-Za-z0-9_-]+)/);
    assert.ok(tokenMatch && tokenMatch[1]);
    const verRes = await fetch(`${BASE_URL}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ token: tokenMatch[1] }),
    });
    assert.equal(verRes.status, 200);
    const headers = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Authorization: `Bearer ${auth.access_token}`,
    };

    const start = new Date(Date.now() + 4 * 3600 * 1000);
    start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 2 * 3600 * 1000);
    const fmt = (d) => {
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
    };

    const holdRes = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        lot_id: 1,
        start_time: fmt(start),
        end_time: fmt(end),
        vehicle_type: 'car',
        spaces_reserved: 1,
        redeem_points: 0,
      }),
    });
    assert.equal(holdRes.status, 201);
    const hold = await holdRes.json();

    // 3. Production blocks simulated payment endpoint
    const simRes = await fetch(`${BASE_URL}/api/bookings/${hold.id}/pay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ payment_method: 'test_upi', simulate_outcome: 'success' }),
    });
    assert.equal(simRes.status, 403);

    // 4. Verify signature mismatch returns 400 and logs failed charge
    const badVerify = await fetch(`${BASE_URL}/api/payments/razorpay/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        booking_id: hold.id,
        razorpay_order_id: 'order_node_001',
        razorpay_payment_id: 'pay_node_bad',
        razorpay_signature: '0'.repeat(64),
      }),
    });
    assert.equal(badVerify.status, 400);

    // 5. Webhook invalid signature -> 400, valid signature -> 200 confirms booking via webhook
    const whPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_node_wh_001',
            order_id: 'order_node_wh_001',
            status: 'captured',
            method: 'upi',
            amount: Math.round(hold.total_amount_inr * 100),
            notes: { booking_id: String(hold.id) },
          },
        },
      },
    });
    const whBad = await fetch(`${BASE_URL}/api/payments/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': 'bad_sig',
        'X-Razorpay-Event-Id': 'evt_node_1',
      },
      body: whPayload,
    });
    assert.equal(whBad.status, 400);

    const whSig = signWebhook(whPayload, WH_SECRET);
    const whGood = await fetch(`${BASE_URL}/api/payments/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': whSig,
        'X-Razorpay-Event-Id': 'evt_node_1',
      },
      body: whPayload,
    });
    assert.equal(whGood.status, 200);
    const whJson = await whGood.json();
    assert.equal(whJson.status, 'confirmed_via_webhook');

    // Replay deduplication
    const whReplay = await fetch(`${BASE_URL}/api/payments/razorpay/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': whSig,
        'X-Razorpay-Event-Id': 'evt_node_1',
      },
      body: whPayload,
    });
    assert.equal(whReplay.status, 200);
    assert.equal((await whReplay.json()).status, 'already_processed');

    // 6. Payment history reflects 1 failed + 1 succeeded
    const histRes = await fetch(`${BASE_URL}/api/payments/my`, { headers });
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.equal(hist.summary.succeeded_charges_count, 1);
    assert.equal(hist.summary.failed_charges_count, 1);
    assert.equal(hist.transactions[0].gateway, 'razorpay');
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
    await smtp.close();
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
});
