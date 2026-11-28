import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const PORT = 3462;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-node-p12-'));
const DB_PATH = path.join(TMP_DIR, 'node_p12.db');
const OUTBOX_DIR = path.join(TMP_DIR, 'outbox');

function readOutboxToken(email) {
  const files = fs.readdirSync(OUTBOX_DIR).filter((f) => f.endsWith('.json')).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const data = JSON.parse(fs.readFileSync(path.join(OUTBOX_DIR, files[i]), 'utf8'));
    if (data.to === email && data.token) return data.token;
  }
  throw new Error(`No outbox token found for ${email}`);
}

function fmtLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
}

function activeWindow(durationHours = 2) {
  const start = new Date(Date.now() + 2 * 60_000);
  const end = new Date(start.getTime() + durationHours * 3600_000);
  return [fmtLocal(start), fmtLocal(end)];
}

function futureWindow(hoursAhead = 6, durationHours = 2) {
  const start = new Date(Date.now() + hoursAhead * 3600_000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + durationHours * 3600_000);
  return [fmtLocal(start), fmtLocal(end)];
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

test('Node fallback Phase 12 secure QR entry & exit verification parity', async () => {
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      PARK_DB_PATH: DB_PATH,
      PARK_AUTH_SECRET: 'node-p12-auth-secret',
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

    // Register two owners and one driver
    const rOwner1 = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'QR Owner One',
        email: 'p12_owner1@example.com',
        password: 'Password123!',
        role: 'owner',
      }),
    });
    assert.equal(rOwner1.status, 201);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: readOutboxToken('p12_owner1@example.com') }),
        })
      ).status,
      200,
    );
    const owner1Headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(await rOwner1.json()).access_token}`,
    };

    const rOwner2 = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'QR Owner Two',
        email: 'p12_owner2@example.com',
        password: 'Password123!',
        role: 'owner',
      }),
    });
    assert.equal(rOwner2.status, 201);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: readOutboxToken('p12_owner2@example.com') }),
        })
      ).status,
      200,
    );
    const owner2Headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(await rOwner2.json()).access_token}`,
    };

    const rDrv = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'QR Driver SensitiveName',
        email: 'p12_secret_driver@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(rDrv.status, 201);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: readOutboxToken('p12_secret_driver@example.com') }),
        })
      ).status,
      200,
    );
    const drvHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(await rDrv.json()).access_token}`,
    };

    // Owner 1 creates a facility with floor, zone, and numbered slot P01
    const rFac = await fetch(`${BASE_URL}/api/owner/facilities`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({
        name: 'Node QR Smart Plaza',
        address: 'Sector Alpha 1, Greater Noida',
        area: 'Alpha 1',
        lot_type: 'mall',
        latitude: 28.475,
        longitude: 77.504,
        capacity: 10,
        bookable_capacity: 8,
        price_per_hour: 60,
        supported_vehicles: 'both',
        opening_time: '00:00',
        closing_time: '24:00',
        is_24_hours: true,
        is_active: true,
      }),
    });
    assert.equal(rFac.status, 201);
    const lotId = (await rFac.json()).id;

    const rFloor = await fetch(`${BASE_URL}/api/owner/facilities/${lotId}/floors`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ name: 'Ground Floor', floor_code: 'GF', level_order: 0, is_active: true }),
    });
    assert.equal(rFloor.status, 201);
    const floorId = (await rFloor.json()).floors[0].id;

    const rZone = await fetch(`${BASE_URL}/api/owner/floors/${floorId}/zones`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({
        name: 'Gate A Zone',
        zone_code: 'GA',
        total_capacity: 6,
        bookable_capacity: 6,
        supported_vehicles: 'both',
        is_active: true,
        availability_status: 'available',
      }),
    });
    assert.equal(rZone.status, 201);
    const zoneId = (await rZone.json()).floors[0].zones[0].id;

    const rSpace = await fetch(`${BASE_URL}/api/owner/facilities/${lotId}/spaces`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({
        space_code: 'P01',
        floor_id: floorId,
        zone_id: zoneId,
        row_label: 'Row P',
        vehicle_type: 'car',
        is_active: true,
        availability_status: 'available',
      }),
    });
    assert.equal(rSpace.status, 201);
    const spaceId = (await rSpace.json()).spaces[0].id;

    // 1. Hold -> unpaid booking must NOT have a QR token
    const [actStart, actEnd] = activeWindow(2);
    const rHold = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: spaceId,
        start_time: actStart,
        end_time: actEnd,
        vehicle_type: 'car',
        vehicle_number: 'UP16ZZ9999',
        spaces_reserved: 1,
      }),
    });
    assert.equal(rHold.status, 201);
    const heldBooking = await rHold.json();
    assert.equal(heldBooking.qr_token, null);

    // Pay booking -> signed opaque PPQR1 token issued without PII
    const rPay = await fetch(`${BASE_URL}/api/bookings/${heldBooking.id}/pay`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({ payment_method: 'test_upi', simulate_outcome: 'success' }),
    });
    assert.equal(rPay.status, 200);
    const confirmed = await rPay.json();
    assert.equal(confirmed.status, 'confirmed');
    assert.ok(confirmed.qr_token && confirmed.qr_token.startsWith(`PPQR1.${confirmed.id}.`), confirmed.qr_token);
    assert.ok(!confirmed.qr_token.includes('p12_secret_driver'));
    assert.ok(!confirmed.qr_token.includes('SensitiveName'));
    assert.ok(!confirmed.qr_token.includes('UP16ZZ9999'));

    const qrToken = confirmed.qr_token;

    // 2. Driver cannot call owner verify-qr endpoint
    const rDrvScan = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({ qr_token: qrToken, action: 'check_in' }),
    });
    assert.equal(rDrvScan.status, 403);

    // 3. Tampered QR signature is rejected (400)
    const tampered = qrToken.slice(0, -4) + (qrToken.endsWith('0000') ? '1111' : '0000');
    const rTamper = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: tampered, action: 'check_in' }),
    });
    assert.equal(rTamper.status, 400);

    // 4. Unauthorized owner2 cannot scan owner1's QR pass (403)
    const rOtherOwner = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner2Headers,
      body: JSON.stringify({ qr_token: qrToken, action: 'check_in' }),
    });
    assert.equal(rOtherOwner.status, 403);

    // 5. Preview works without altering booking status
    const rPreview = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: qrToken, action: 'preview' }),
    });
    assert.equal(rPreview.status, 200);
    const previewJson = await rPreview.json();
    assert.equal(previewJson.verified, true);
    assert.equal(previewJson.entry_window_status, 'valid');
    assert.equal(previewJson.booking.status, 'confirmed');
    assert.equal(previewJson.booking.qr_token, null);

    // 6. Check-in succeeds -> checked_in + checked_in_at recorded
    const rCheckIn = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: qrToken, action: 'check_in' }),
    });
    assert.equal(rCheckIn.status, 200);
    const checkedInJson = await rCheckIn.json();
    assert.equal(checkedInJson.verified, true);
    assert.equal(checkedInJson.booking.status, 'checked_in');
    assert.ok(checkedInJson.booking.checked_in_at);
    assert.equal(checkedInJson.booking.space_code, 'P01');

    // Duplicate check-in is rejected (409)
    const rDupIn = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: qrToken, action: 'check_in' }),
    });
    assert.equal(rDupIn.status, 409);

    // Driver My Bookings still displays same QR pass while checked_in for exit
    const rMyBookings = await fetch(`${BASE_URL}/api/bookings/my`, { headers: drvHeaders });
    assert.equal(rMyBookings.status, 200);
    const myList = (await rMyBookings.json()).bookings;
    const activePass = myList.find((b) => b.id === confirmed.id);
    assert.equal(activePass.status, 'checked_in');
    assert.equal(activePass.qr_token, qrToken);

    // 7. Exit verification with SAME QR -> completed, checked_out_at recorded, QR invalidated
    const rCheckOut = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: qrToken, action: 'check_out' }),
    });
    assert.equal(rCheckOut.status, 200);
    const checkedOutJson = await rCheckOut.json();
    assert.equal(checkedOutJson.verified, true);
    assert.equal(checkedOutJson.booking.status, 'completed');
    assert.ok(checkedOutJson.booking.checked_out_at);

    // Reuse of QR after check-out fails (409)
    const rReuse = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: qrToken, action: 'check_out' }),
    });
    assert.equal(rReuse.status, 409);

    const rReuseIn = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: qrToken, action: 'check_in' }),
    });
    assert.equal(rReuseIn.status, 409);

    // 8. Early-entry validation: booking starting 6 hours from now cannot check in yet
    const [futStart, futEnd] = futureWindow(6, 2);
    const rFutHold = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: spaceId,
        start_time: futStart,
        end_time: futEnd,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(rFutHold.status, 201);
    const futHeld = await rFutHold.json();
    const rFutPay = await fetch(`${BASE_URL}/api/bookings/${futHeld.id}/pay`, {
      method: 'POST',
      headers: drvHeaders,
      body: JSON.stringify({ payment_method: 'test_card', simulate_outcome: 'success' }),
    });
    assert.equal(rFutPay.status, 200);
    const futConfirmed = await rFutPay.json();

    const rFutPreview = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: futConfirmed.qr_token, action: 'preview' }),
    });
    assert.equal(rFutPreview.status, 200);
    assert.equal((await rFutPreview.json()).entry_window_status, 'too_early');

    const rFutIn = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: futConfirmed.qr_token, action: 'check_in' }),
    });
    assert.equal(rFutIn.status, 409);

    // 9. Payment status validation & expired window check via SQLite
    const rawDb = new DatabaseSync(DB_PATH);
    // Mark future booking payment as failed to confirm payment check blocks entry (402)
    rawDb.prepare("UPDATE payment_transactions SET status = 'simulated_failed' WHERE booking_id = ?").run(futConfirmed.id);
    const rUnpaidQr = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: futConfirmed.qr_token, action: 'preview' }),
    });
    assert.equal(rUnpaidQr.status, 402);

    // Restore payment, backdate window to 4h ago -> expired check-in rejected (409)
    rawDb.prepare("UPDATE payment_transactions SET status = 'simulated_succeeded' WHERE booking_id = ?").run(futConfirmed.id);
    const pastStart = fmtLocal(new Date(Date.now() - 6 * 3600_000));
    const pastEnd = fmtLocal(new Date(Date.now() - 4 * 3600_000));
    rawDb.prepare('UPDATE bookings SET start_time = ?, end_time = ? WHERE id = ?').run(pastStart, pastEnd, futConfirmed.id);
    rawDb.close();

    const rExpiredIn = await fetch(`${BASE_URL}/api/owner/bookings/verify-qr`, {
      method: 'POST',
      headers: owner1Headers,
      body: JSON.stringify({ qr_token: futConfirmed.qr_token, action: 'check_in' }),
    });
    assert.equal(rExpiredIn.status, 409);

    // 10. Check Owner QR Audit Logs endpoint
    const rLogs = await fetch(`${BASE_URL}/api/owner/qr-logs?lot_id=${lotId}`, {
      headers: owner1Headers,
    });
    assert.equal(rLogs.status, 200);
    const logsJson = await rLogs.json();
    assert.ok(logsJson.total_scans >= 7);
    assert.ok(logsJson.accepted_count >= 3);
    assert.ok(logsJson.rejected_count >= 4);
    assert.ok(logsJson.logs.some((l) => l.action === 'check_in' && l.outcome === 'accepted'));
    assert.ok(logsJson.logs.some((l) => l.action === 'check_out' && l.outcome === 'accepted'));
    assert.ok(logsJson.logs.some((l) => l.outcome === 'rejected' && l.rejection_reason));
    // Verify audit log never leaks full secret QR tokens
    for (const l of logsJson.logs) {
      if (l.qr_token_prefix) {
        assert.ok(l.qr_token_prefix.length <= 18);
      }
    }
  } finally {
    proc.kill('SIGTERM');
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
});
