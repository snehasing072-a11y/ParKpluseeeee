import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const PORT = 3461;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'parkpulse-node-p11-'));
const DB_PATH = path.join(TMP_DIR, 'node_p11.db');
const OUTBOX_DIR = path.join(TMP_DIR, 'outbox');

function readOutboxToken(email) {
  const files = fs.readdirSync(OUTBOX_DIR).filter((f) => f.endsWith('.json')).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const data = JSON.parse(fs.readFileSync(path.join(OUTBOX_DIR, files[i]), 'utf8'));
    if (data.to === email && data.token) return data.token;
  }
  throw new Error(`No outbox token found for ${email}`);
}

function futureWindow(hoursAhead = 5, durationHours = 2) {
  const start = new Date(Date.now() + hoursAhead * 3600_000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + durationHours * 3600_000);
  const fmt = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(
      d.getHours(),
    ).padStart(2, '0')}:00:00`;
  return [fmt(start), fmt(end)];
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

test('Node fallback Phase 11 BookMyShow-style parking slot selection parity', async () => {
  const proc = spawn('node', ['scripts/cloudrun_server.mjs'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      PARK_DB_PATH: DB_PATH,
      PARK_AUTH_SECRET: 'node-p11-auth-secret',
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

    // Register owner & two drivers
    const rOwner = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Node P11 Owner',
        email: 'np11_owner@example.com',
        password: 'Password123!',
        role: 'owner',
      }),
    });
    assert.equal(rOwner.status, 201);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: readOutboxToken('np11_owner@example.com') }),
        })
      ).status,
      200,
    );
    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(await rOwner.json()).access_token}`,
    };

    const rDrv1 = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Node P11 Driver1',
        email: 'np11_drv1@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(rDrv1.status, 201);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: readOutboxToken('np11_drv1@example.com') }),
        })
      ).status,
      200,
    );
    const drv1Headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(await rDrv1.json()).access_token}`,
    };

    const rDrv2 = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Node P11 Driver2',
        email: 'np11_drv2@example.com',
        password: 'Password123!',
        role: 'driver',
      }),
    });
    assert.equal(rDrv2.status, 201);
    assert.equal(
      (
        await fetch(`${BASE_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: readOutboxToken('np11_drv2@example.com') }),
        })
      ).status,
      200,
    );
    const drv2Headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(await rDrv2.json()).access_token}`,
    };

    // 1. General-capacity facility (backward compatibility, zero fake slots)
    const rGenFac = await fetch(`${BASE_URL}/api/owner/facilities`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Node General Lot',
        address: 'Alpha 2, Greater Noida',
        area: 'Alpha 2',
        lot_type: 'market',
        latitude: 28.475,
        longitude: 77.504,
        capacity: 10,
        bookable_capacity: 6,
        price_per_hour: 40,
        supported_vehicles: 'both',
        opening_time: '00:00',
        closing_time: '24:00',
        is_24_hours: true,
        is_active: true,
      }),
    });
    assert.equal(rGenFac.status, 201);
    const genLotId = (await rGenFac.json()).id;

    const [st, en] = futureWindow(5, 2);
    const emptyMap = await (
      await fetch(`${BASE_URL}/api/lots/${genLotId}/spaces?start_time=${st}&end_time=${en}&vehicle_type=car`)
    ).json();
    assert.equal(emptyMap.has_numbered_spaces, false);
    assert.equal(emptyMap.spaces.length, 0);

    const genHold = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drv1Headers,
      body: JSON.stringify({
        lot_id: genLotId,
        start_time: st,
        end_time: en,
        vehicle_type: 'car',
        spaces_reserved: 2,
      }),
    });
    assert.equal(genHold.status, 201);
    assert.equal((await genHold.json()).allocation_mode, 'facility_general');

    // 2. Multi-floor visual bay facility
    const rFac = await fetch(`${BASE_URL}/api/owner/facilities`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Node Visual Slot Hub',
        address: 'Sector 15, Noida',
        area: 'Sector 15',
        lot_type: 'office',
        latitude: 28.584,
        longitude: 77.311,
        capacity: 6,
        bookable_capacity: 6,
        price_per_hour: 50,
        supported_vehicles: 'both',
        opening_time: '00:00',
        closing_time: '24:00',
        is_24_hours: true,
        is_active: true,
      }),
    });
    assert.equal(rFac.status, 201);
    const lotId = (await rFac.json()).id;

    // Create floor & zone with price override 65
    const rFloor = await fetch(`${BASE_URL}/api/owner/facilities/${lotId}/floors`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Level 1', level_order: 1, is_active: true }),
    });
    assert.equal(rFloor.status, 201);
    const floorId = (await rFloor.json()).floors[0].id;

    const rZone = await fetch(`${BASE_URL}/api/owner/floors/${floorId}/zones`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Zone A',
        total_capacity: 4,
        bookable_capacity: 4,
        supported_vehicles: 'both',
        price_per_hour_override: 65,
        is_24_hours: true,
        opening_time: '00:00',
        closing_time: '24:00',
        availability_status: 'available',
        is_active: true,
      }),
    });
    assert.equal(rZone.status, 201);
    const zoneId = (await rZone.json()).floors[0].zones[0].id;

    // Bulk create P-01..P-03 in Zone A (with individual override 80) + create P-04 inheriting zone price 65
    const bulkRes = await fetch(`${BASE_URL}/api/owner/facilities/${lotId}/spaces/bulk`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        floor_id: floorId,
        zone_id: zoneId,
        prefix: 'P-',
        start_number: 1,
        count: 3,
        pad_width: 2,
        row_label: 'Row P',
        vehicle_type: 'car',
        price_per_hour_override: 80,
      }),
    });
    assert.equal(bulkRes.status, 201);

    const singleRes = await fetch(`${BASE_URL}/api/owner/facilities/${lotId}/spaces`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        floor_id: floorId,
        zone_id: zoneId,
        space_code: 'P-04',
        row_label: 'Row P',
        vehicle_type: 'both',
      }),
    });
    assert.equal(singleRes.status, 201);
    const spMap = await singleRes.json();
    assert.equal(spMap.has_numbered_spaces, true);
    assert.equal(spMap.total_spaces, 4);
    const p01 = spMap.spaces.find((s) => s.space_code === 'P-01');
    const p02 = spMap.spaces.find((s) => s.space_code === 'P-02');
    const p04 = spMap.spaces.find((s) => s.space_code === 'P-04');
    assert.ok(p01 && p02 && p04);
    assert.equal(p01.effective_price_per_hour, 80);
    assert.equal(p04.effective_price_per_hour, 65);

    // Edit P-04 price override and then delete/recreate verification
    const editRes = await fetch(`${BASE_URL}/api/owner/spaces/${p04.id}`, {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        floor_id: floorId,
        zone_id: zoneId,
        space_code: 'P-04',
        row_label: 'Row P',
        vehicle_type: 'car',
        price_per_hour_override: 75,
        is_active: true,
        availability_status: 'available',
      }),
    });
    assert.equal(editRes.status, 200);
    assert.equal((await editRes.json()).spaces.find((s) => s.id === p04.id).effective_price_per_hour, 75);

    const delRes = await fetch(`${BASE_URL}/api/owner/spaces/${p04.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).total_spaces, 3);

    // 3. Hold P-01 -> locked, no QR token before payment
    const holdRes = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drv1Headers,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: p01.id,
        start_time: st,
        end_time: en,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(holdRes.status, 201);
    const bk = await holdRes.json();
    assert.equal(bk.space_id, p01.id);
    assert.equal(bk.space_code, 'P-01');
    assert.equal(bk.qr_token, null);
    assert.equal(bk.base_parking_amount_inr, 160);

    const mapLocked = await (
      await fetch(`${BASE_URL}/api/lots/${lotId}/spaces?start_time=${st}&end_time=${en}&vehicle_type=car`)
    ).json();
    assert.equal(mapLocked.spaces.find((s) => s.id === p01.id).slot_state, 'locked');

    // Overlapping partial window (starts 1h after st) also blocked with 409
    const [stOverlap, enOverlap] = futureWindow(6, 2);
    const overlapRes = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drv2Headers,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: p01.id,
        start_time: stOverlap,
        end_time: enOverlap,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(overlapRes.status, 409);

    // Non-overlapping window (starts right at en) succeeds
    const [stNext, enNext] = futureWindow(7, 2);
    const nextRes = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drv2Headers,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: p01.id,
        start_time: stNext,
        end_time: enNext,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(nextRes.status, 201);
    // Cancel the future hold to keep state clean
    await fetch(`${BASE_URL}/api/bookings/${(await nextRes.json()).id}/cancel`, {
      method: 'POST',
      headers: drv2Headers,
      body: JSON.stringify({ reason: 'cleanup' }),
    });

    // 4. Failed simulated payment releases lock back to available and issues no QR
    const failPay = await fetch(`${BASE_URL}/api/bookings/${bk.id}/pay`, {
      method: 'POST',
      headers: drv1Headers,
      body: JSON.stringify({ payment_method: 'test_upi', simulate_outcome: 'fail' }),
    });
    assert.equal(failPay.status, 200);
    const failBk = await failPay.json();
    assert.equal(failBk.status, 'failed');
    assert.equal(failBk.qr_token, null);

    const mapAfterFail = await (
      await fetch(`${BASE_URL}/api/lots/${lotId}/spaces?start_time=${st}&end_time=${en}&vehicle_type=car`)
    ).json();
    assert.equal(mapAfterFail.spaces.find((s) => s.id === p01.id).slot_state, 'available');

    // 5. Hold expiration releases lock automatically
    const expHoldRes = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drv2Headers,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: p01.id,
        start_time: st,
        end_time: en,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(expHoldRes.status, 201);
    const expBk = await expHoldRes.json();

    const rawDb = new DatabaseSync(DB_PATH);
    rawDb.prepare("UPDATE bookings SET hold_expires_at = '2020-01-01T00:00:00' WHERE id = ?").run(expBk.id);
    rawDb.close();

    // Expired hold auto-releases so Driver 1 can hold P-01 again
    const holdRes2 = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drv1Headers,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: p01.id,
        start_time: st,
        end_time: en,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(holdRes2.status, 201);
    const bk2 = await holdRes2.json();

    // 6. Confirm payment -> booked + QR pass issued
    const payRes = await fetch(`${BASE_URL}/api/bookings/${bk2.id}/pay`, {
      method: 'POST',
      headers: drv1Headers,
      body: JSON.stringify({ payment_method: 'test_upi', simulate_outcome: 'success' }),
    });
    assert.equal(payRes.status, 200);
    const paidBk = await payRes.json();
    assert.equal(paidBk.status, 'confirmed');
    assert.ok(paidBk.qr_token);

    const mapBooked = await (
      await fetch(`${BASE_URL}/api/lots/${lotId}/spaces?start_time=${st}&end_time=${en}&vehicle_type=car`)
    ).json();
    assert.equal(mapBooked.spaces.find((s) => s.id === p01.id).slot_state, 'booked');

    // 7. Cancel -> available again
    const canRes = await fetch(`${BASE_URL}/api/bookings/${bk2.id}/cancel`, {
      method: 'POST',
      headers: drv1Headers,
      body: JSON.stringify({ reason: 'Changed plan' }),
    });
    assert.equal(canRes.status, 200);
    const mapFree = await (
      await fetch(`${BASE_URL}/api/lots/${lotId}/spaces?start_time=${st}&end_time=${en}&vehicle_type=car`)
    ).json();
    assert.equal(mapFree.spaces.find((s) => s.id === p01.id).slot_state, 'available');

    // 8. Owner marks P-02 maintenance -> unavailable + 422 on hold
    const maintRes = await fetch(`${BASE_URL}/api/owner/spaces/${p02.id}/status`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ availability_status: 'maintenance' }),
    });
    assert.equal(maintRes.status, 200);
    const holdMaint = await fetch(`${BASE_URL}/api/bookings/hold`, {
      method: 'POST',
      headers: drv2Headers,
      body: JSON.stringify({
        lot_id: lotId,
        space_id: p02.id,
        start_time: st,
        end_time: en,
        vehicle_type: 'car',
        spaces_reserved: 1,
      }),
    });
    assert.equal(holdMaint.status, 422);
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
});
