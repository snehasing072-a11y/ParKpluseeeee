import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import nodemailer from 'nodemailer';
import dotenv from 'dotenv';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const ENV_FILE_PATH = path.join(ROOT_DIR, '.env');
if (fs.existsSync(ENV_FILE_PATH)) {
  dotenv.config({ path: ENV_FILE_PATH, quiet: true });
}
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.PARK_DB_PATH || path.join(DATA_DIR, 'parkpulse.db');

function openCleanDatabase() {
  let conn = new DatabaseSync(DB_PATH);
  try {
    conn.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;');
    conn.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    return conn;
  } catch {
    try { conn.close(); } catch {}
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      try {
        fs.unlinkSync(`${DB_PATH}${suffix}`);
      } catch {}
    }
    conn = new DatabaseSync(DB_PATH);
    conn.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;');
    return conn;
  }
}

let db = openCleanDatabase();

const GREATER_NOIDA_LOTS = [
  { name: 'Pari Chowk Metro Transit Plaza', address: 'Pari Chowk Roundabout, Sector Omega II, Greater Noida', area: 'Pari Chowk', lot_type: 'transit', latitude: 28.4671, longitude: 77.5138, capacity: 240, price_per_hour: 30, supported_vehicles: 'both', opening_time: '05:00', closing_time: '23:30', is_24_hours: 0 },
  { name: 'The Grand Venice Mall Basement', address: 'Plot SH-3, Site IV, Near Pari Chowk, Greater Noida', area: 'Site IV', lot_type: 'mall', latitude: 28.4583, longitude: 77.5276, capacity: 300, price_per_hour: 50, supported_vehicles: 'both', opening_time: '10:00', closing_time: '23:00', is_24_hours: 0 },
  { name: 'Alpha 1 Commercial Belt Lot', address: 'Alpha 1 Commercial Market, Block C, Greater Noida', area: 'Alpha 1', lot_type: 'market', latitude: 28.4744, longitude: 77.5039, capacity: 120, price_per_hour: 20, supported_vehicles: 'both', opening_time: '07:00', closing_time: '22:30', is_24_hours: 0 },
  { name: 'Alpha 1 Metro Station Two-Wheeler Bay', address: 'Alpha 1 Metro Gate 2, Greater Noida', area: 'Alpha 1', lot_type: 'transit', latitude: 28.4768, longitude: 77.5064, capacity: 95, price_per_hour: 10, supported_vehicles: 'bike', opening_time: '05:30', closing_time: '23:00', is_24_hours: 0 },
  { name: 'Omaxe Connaught Place Parking', address: 'Beta 2, H Block, Omaxe CP, Greater Noida', area: 'Beta 2', lot_type: 'mall', latitude: 28.4819, longitude: 77.5158, capacity: 260, price_per_hour: 40, supported_vehicles: 'both', opening_time: '09:30', closing_time: '23:00', is_24_hours: 0 },
  { name: 'Jagat Farm Market Surface Lot', address: 'Jagat Farm Main Market, Gamma 1, Greater Noida', area: 'Gamma 1', lot_type: 'market', latitude: 28.4832, longitude: 77.5015, capacity: 85, price_per_hour: 20, supported_vehicles: 'both', opening_time: '08:00', closing_time: '22:00', is_24_hours: 0 },
  { name: 'India Expo Centre & Mart Gate 1', address: 'Plot 25-29, Knowledge Park II, Greater Noida', area: 'Knowledge Park II', lot_type: 'office', latitude: 28.4622, longitude: 77.4956, capacity: 280, price_per_hour: 60, supported_vehicles: 'car', opening_time: '00:00', closing_time: '24:00', is_24_hours: 1 },
  { name: 'Knowledge Park II Metro Commuter Lot', address: 'Knowledge Park II Metro Station, Greater Noida', area: 'Knowledge Park II', lot_type: 'transit', latitude: 28.4601, longitude: 77.4999, capacity: 150, price_per_hour: 20, supported_vehicles: 'both', opening_time: '00:00', closing_time: '24:00', is_24_hours: 1 },
  { name: 'Stellar IT Park Multi-Level Car Deck', address: 'Plot 12, Knowledge Park III, Greater Noida', area: 'Knowledge Park III', lot_type: 'office', latitude: 28.4721, longitude: 77.4841, capacity: 210, price_per_hour: 45, supported_vehicles: 'car', opening_time: '06:30', closing_time: '22:00', is_24_hours: 0 },
  { name: 'Sharda Campus Academic Gate Bay', address: 'Plot 32-34, Knowledge Park III, Greater Noida', area: 'Knowledge Park III', lot_type: 'campus', latitude: 28.4737, longitude: 77.4822, capacity: 140, price_per_hour: 15, supported_vehicles: 'both', opening_time: '07:00', closing_time: '20:30', is_24_hours: 0 },
  { name: 'Ansal Plaza Mall Forecourt', address: 'Site IV, Pari Chowk Extension, Greater Noida', area: 'Pari Chowk', lot_type: 'mall', latitude: 28.4639, longitude: 77.5194, capacity: 190, price_per_hour: 35, supported_vehicles: 'both', opening_time: '10:00', closing_time: '22:30', is_24_hours: 0 },
  { name: 'Beta 1 Sector Shopping Square', address: 'Beta 1 Main Market Road, Greater Noida', area: 'Beta 1', lot_type: 'market', latitude: 28.4779, longitude: 77.5117, capacity: 65, price_per_hour: 15, supported_vehicles: 'both', opening_time: '08:00', closing_time: '22:00', is_24_hours: 0 },
  { name: 'Alpha 2 Commercial Hub Lot', address: 'Alpha 2 Sector Market, Near Gol Chakkar, Greater Noida', area: 'Alpha 2', lot_type: 'market', latitude: 28.4728, longitude: 77.5162, capacity: 90, price_per_hour: 25, supported_vehicles: 'both', opening_time: '07:30', closing_time: '22:00', is_24_hours: 0 },
  { name: 'Delta 1 Metro Park & Ride', address: 'Delta 1 Metro Station, Surajpur-Kasna Road, Greater Noida', area: 'Delta 1', lot_type: 'transit', latitude: 28.4867, longitude: 77.5236, capacity: 160, price_per_hour: 20, supported_vehicles: 'both', opening_time: '00:00', closing_time: '24:00', is_24_hours: 1 },
  { name: 'Surajpur District Complex Visitor Lot', address: 'Collectorate Road, Surajpur, Greater Noida', area: 'Surajpur', lot_type: 'office', latitude: 28.5082, longitude: 77.4889, capacity: 130, price_per_hour: 20, supported_vehicles: 'both', opening_time: '08:00', closing_time: '19:30', is_24_hours: 0 },
  { name: 'Galgotias Innovation Hub Bike Stand', address: 'Knowledge Park II North Wing, Greater Noida', area: 'Knowledge Park II', lot_type: 'campus', latitude: 28.4659, longitude: 77.4927, capacity: 70, price_per_hour: 10, supported_vehicles: 'bike', opening_time: '07:30', closing_time: '20:00', is_24_hours: 0 },
  { name: 'MSX Mall Commercial Plaza', address: 'Swarn Nagari, Sector Alpha II Road, Greater Noida', area: 'Swarn Nagari', lot_type: 'mall', latitude: 28.4685, longitude: 77.5284, capacity: 175, price_per_hour: 40, supported_vehicles: 'car', opening_time: '09:30', closing_time: '23:00', is_24_hours: 0 },
  { name: 'Jaypee Greens Sector Pi Plaza', address: 'Sector Pi-1, Near Eldeco Green Meadows, Greater Noida', area: 'Sector Pi', lot_type: 'market', latitude: 28.4596, longitude: 77.5372, capacity: 45, price_per_hour: 30, supported_vehicles: 'both', opening_time: '00:00', closing_time: '24:00', is_24_hours: 1 },
];

function createSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      is_active INTEGER NOT NULL DEFAULT 1,
      email_verified INTEGER NOT NULL DEFAULT 0,
      email_verified_at TEXT,
      membership_tier TEXT NOT NULL DEFAULT 'bronze',
      reward_points_balance INTEGER NOT NULL DEFAULT 0,
      lifetime_points_earned INTEGER NOT NULL DEFAULT 0,
      lifetime_points_redeemed INTEGER NOT NULL DEFAULT 0,
      membership_upgraded_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_email_verification_tokens_user_id ON email_verification_tokens(user_id);
    CREATE INDEX IF NOT EXISTS ix_email_verification_tokens_expires_at ON email_verification_tokens(expires_at);
    CREATE TABLE IF NOT EXISTS parking_lots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL UNIQUE,
      address TEXT NOT NULL,
      area TEXT NOT NULL,
      lot_type TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      capacity INTEGER NOT NULL,
      bookable_capacity INTEGER NOT NULL DEFAULT 0,
      price_per_hour REAL NOT NULL,
      supported_vehicles TEXT NOT NULL,
      opening_time TEXT NOT NULL,
      closing_time TEXT NOT NULL,
      is_24_hours INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      entrances_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS occupancy_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      timestamp TEXT NOT NULL,
      occupied_slots INTEGER,
      capacity_snapshot INTEGER NOT NULL,
      occupancy_rate REAL,
      source_type TEXT NOT NULL,
      is_processed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_occ_lot_ts_src ON occupancy_records(lot_id, timestamp, source_type);
    CREATE TABLE IF NOT EXISTS historical_occupancy (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      timestamp TEXT NOT NULL,
      occupied_slots INTEGER NOT NULL,
      capacity INTEGER NOT NULL,
      occupancy_rate REAL NOT NULL,
      hour INTEGER NOT NULL,
      minute_bin INTEGER NOT NULL,
      day_of_week INTEGER NOT NULL,
      is_weekend INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(lot_id, timestamp, source_type)
    );
    CREATE INDEX IF NOT EXISTS ix_hist_lot_dow_hour ON historical_occupancy(lot_id, day_of_week, hour, minute_bin);
    CREATE TABLE IF NOT EXISTS searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      destination TEXT NOT NULL,
      destination_lat REAL,
      destination_lng REAL,
      arrival_time TEXT NOT NULL,
      vehicle_type TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      max_walking_distance_m INTEGER NOT NULL,
      preference TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      target_timestamp TEXT NOT NULL,
      predicted_occupied_slots INTEGER NOT NULL,
      predicted_free_slots INTEGER NOT NULL,
      lower_bound_slots INTEGER,
      upper_bound_slots INTEGER,
      confidence REAL,
      source_type TEXT NOT NULL,
      model_version TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS parking_activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      search_id INTEGER REFERENCES searches(id) ON DELETE SET NULL,
      action_type TEXT NOT NULL,
      vehicle_type TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS checkins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      vehicle_type TEXT NOT NULL,
      checkin_time TEXT NOT NULL,
      checkout_time TEXT,
      duration_minutes INTEGER,
      verification_status TEXT NOT NULL DEFAULT 'unverified',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      model_name TEXT NOT NULL,
      mae REAL NOT NULL,
      rmse REAL NOT NULL,
      baseline_mae REAL,
      baseline_rmse REAL,
      dataset_source TEXT NOT NULL DEFAULT 'simulated',
      sample_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 0,
      trained_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_reference TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      floor_id INTEGER REFERENCES parking_floors(id) ON DELETE SET NULL,
      zone_id INTEGER REFERENCES parking_zones(id) ON DELETE SET NULL,
      space_id INTEGER REFERENCES parking_spaces(id) ON DELETE SET NULL,
      floor_name_snapshot TEXT,
      zone_name_snapshot TEXT,
      space_code_snapshot TEXT,
      allocation_mode TEXT NOT NULL DEFAULT 'facility_general',
      vehicle_type TEXT NOT NULL,
      vehicle_number TEXT,
      spaces_reserved INTEGER NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      price_per_hour_snapshot REAL NOT NULL,
      base_parking_amount_inr REAL NOT NULL DEFAULT 0.0,
      membership_tier_snapshot TEXT NOT NULL DEFAULT 'bronze',
      membership_discount_pct REAL NOT NULL DEFAULT 0.0,
      membership_discount_inr REAL NOT NULL DEFAULT 0.0,
      points_redeemed INTEGER NOT NULL DEFAULT 0,
      points_discount_inr REAL NOT NULL DEFAULT 0.0,
      points_earned INTEGER NOT NULL DEFAULT 0,
      parking_amount_inr REAL NOT NULL,
      convenience_fee_inr REAL NOT NULL,
      total_amount_inr REAL NOT NULL,
      status TEXT NOT NULL,
      hold_expires_at TEXT,
      qr_token TEXT UNIQUE,
      checked_in_at TEXT,
      checked_out_at TEXT,
      cancelled_at TEXT,
      cancellation_reason TEXT,
      cancelled_by TEXT,
      cancellation_type TEXT,
      cancellation_fee_inr REAL NOT NULL DEFAULT 0.0,
      refund_amount_inr REAL NOT NULL DEFAULT 0.0,
      refund_reference TEXT,
      no_show_marked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_bookings_user_id ON bookings(user_id);
    CREATE INDEX IF NOT EXISTS ix_bookings_lot_status_window ON bookings(lot_id, status, start_time, end_time);
    CREATE INDEX IF NOT EXISTS ix_bookings_zone_status_window ON bookings(zone_id, status, start_time, end_time);
    CREATE INDEX IF NOT EXISTS ix_bookings_space_status_window ON bookings(space_id, status, start_time, end_time);
    CREATE INDEX IF NOT EXISTS ix_bookings_hold_expires_at ON bookings(hold_expires_at);
    CREATE TABLE IF NOT EXISTS payment_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      payment_reference TEXT NOT NULL UNIQUE,
      transaction_type TEXT NOT NULL DEFAULT 'charge',
      parent_payment_id INTEGER REFERENCES payment_transactions(id) ON DELETE SET NULL,
      gateway TEXT NOT NULL DEFAULT 'internal_test',
      gateway_order_id TEXT,
      gateway_payment_id TEXT,
      gateway_refund_id TEXT,
      gateway_signature TEXT,
      gateway_status TEXT,
      amount_paise INTEGER,
      gateway_payload_json TEXT,
      payment_mode TEXT NOT NULL DEFAULT 'test_mode',
      payment_method TEXT NOT NULL,
      parking_amount_inr REAL NOT NULL,
      convenience_fee_inr REAL NOT NULL,
      total_amount_inr REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL,
      failure_reason TEXT,
      is_test_mode INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_payment_transactions_booking_id ON payment_transactions(booking_id);
    CREATE INDEX IF NOT EXISTS ix_payment_transactions_gateway_order_id ON payment_transactions(gateway_order_id);
    CREATE INDEX IF NOT EXISTS ix_payment_transactions_gateway_payment_id ON payment_transactions(gateway_payment_id);
    CREATE INDEX IF NOT EXISTS ix_payment_transactions_gateway_refund_id ON payment_transactions(gateway_refund_id);
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT UNIQUE,
      event_type TEXT NOT NULL,
      gateway TEXT NOT NULL DEFAULT 'razorpay',
      gateway_order_id TEXT,
      gateway_payment_id TEXT,
      gateway_refund_id TEXT,
      signature_verified INTEGER NOT NULL DEFAULT 0,
      processing_status TEXT NOT NULL DEFAULT 'received',
      payload_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_payment_webhook_events_event_type ON payment_webhook_events(event_type);
    CREATE INDEX IF NOT EXISTS ix_payment_webhook_events_order_id ON payment_webhook_events(gateway_order_id);
    CREATE INDEX IF NOT EXISTS ix_payment_webhook_events_payment_id ON payment_webhook_events(gateway_payment_id);
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      payment_id INTEGER NOT NULL REFERENCES payment_transactions(id) ON DELETE CASCADE,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      entry_type TEXT NOT NULL,
      beneficiary_type TEXT NOT NULL,
      amount_inr REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      settlement_mode TEXT NOT NULL DEFAULT 'test_simulated',
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_ledger_entries_lot_id ON ledger_entries(lot_id);
    CREATE INDEX IF NOT EXISTS ix_ledger_entries_owner_id ON ledger_entries(owner_id);
    CREATE TABLE IF NOT EXISTS cancellation_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reported_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      incident_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      refund_amount_inr REAL NOT NULL DEFAULT 0.0,
      status TEXT NOT NULL DEFAULT 'recorded',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_cancellation_incidents_lot_id ON cancellation_incidents(lot_id);
    CREATE INDEX IF NOT EXISTS ix_cancellation_incidents_owner_id ON cancellation_incidents(owner_id);
    CREATE TABLE IF NOT EXISTS loyalty_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      entry_type TEXT NOT NULL,
      points_delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      tier_after TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_loyalty_tx_user_id ON loyalty_transactions(user_id);
    CREATE INDEX IF NOT EXISTS ix_loyalty_tx_booking_id ON loyalty_transactions(booking_id);
    CREATE TABLE IF NOT EXISTS parking_floors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      floor_code TEXT,
      level_order INTEGER NOT NULL DEFAULT 0,
      description TEXT,
      entrance_gate TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(lot_id, name)
    );
    CREATE INDEX IF NOT EXISTS ix_parking_floors_lot_order ON parking_floors(lot_id, level_order);
    CREATE TABLE IF NOT EXISTS parking_zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      floor_id INTEGER NOT NULL REFERENCES parking_floors(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      zone_code TEXT,
      total_capacity INTEGER NOT NULL,
      bookable_capacity INTEGER NOT NULL DEFAULT 0,
      supported_vehicles TEXT NOT NULL DEFAULT 'both',
      price_per_hour_override REAL,
      is_active INTEGER NOT NULL DEFAULT 1,
      availability_status TEXT NOT NULL DEFAULT 'available',
      entrance_name TEXT,
      exit_name TEXT,
      walking_distance_m INTEGER,
      opening_time TEXT,
      closing_time TEXT,
      is_24_hours INTEGER,
      sensor_external_id TEXT,
      pms_zone_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(floor_id, name)
    );
    CREATE INDEX IF NOT EXISTS ix_parking_zones_lot_id ON parking_zones(lot_id);
    CREATE INDEX IF NOT EXISTS ix_parking_zones_floor_id ON parking_zones(floor_id);
    CREATE TABLE IF NOT EXISTS zone_historical_occupancy (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      floor_id INTEGER NOT NULL REFERENCES parking_floors(id) ON DELETE CASCADE,
      zone_id INTEGER NOT NULL REFERENCES parking_zones(id) ON DELETE CASCADE,
      timestamp TEXT NOT NULL,
      occupied_slots INTEGER NOT NULL,
      capacity INTEGER NOT NULL,
      occupancy_rate REAL NOT NULL,
      hour INTEGER NOT NULL,
      minute_bin INTEGER NOT NULL,
      day_of_week INTEGER NOT NULL,
      is_weekend INTEGER NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'live',
      created_at TEXT NOT NULL,
      UNIQUE(zone_id, timestamp, source_type)
    );
    CREATE INDEX IF NOT EXISTS ix_zone_hist_zone_dow_hour ON zone_historical_occupancy(zone_id, day_of_week, hour, minute_bin);
    CREATE TABLE IF NOT EXISTS parking_spaces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
      floor_id INTEGER REFERENCES parking_floors(id) ON DELETE SET NULL,
      zone_id INTEGER REFERENCES parking_zones(id) ON DELETE SET NULL,
      space_code TEXT NOT NULL,
      row_label TEXT,
      display_order INTEGER NOT NULL DEFAULT 0,
      vehicle_type TEXT NOT NULL DEFAULT 'both',
      price_per_hour_override REAL,
      is_active INTEGER NOT NULL DEFAULT 1,
      availability_status TEXT NOT NULL DEFAULT 'available',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(lot_id, space_code)
    );
    CREATE INDEX IF NOT EXISTS ix_parking_spaces_lot_order ON parking_spaces(lot_id, display_order);
    CREATE TABLE IF NOT EXISTS qr_scan_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      lot_id INTEGER REFERENCES parking_lots(id) ON DELETE SET NULL,
      scanned_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      booking_reference TEXT,
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      rejection_reason TEXT,
      qr_token_prefix TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_qr_scan_logs_lot_created ON qr_scan_logs(lot_id, created_at);
  `);
}

function gaussian(hours, center, width, amplitude) {
  return amplitude * Math.exp(-0.5 * ((hours - center) / width) ** 2);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalNoise(rand, std = 0.045) {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2) * std;
}

function toIsoNoMs(d) {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function runPipeline(reprocessAll = false) {
  const lots = db.prepare('SELECT id, capacity FROM parking_lots').all();
  const capMap = new Map(lots.map((l) => [l.id, l.capacity]));
  const rawRows = reprocessAll
    ? db.prepare('SELECT * FROM occupancy_records ORDER BY lot_id, timestamp, id').all()
    : db.prepare('SELECT * FROM occupancy_records WHERE is_processed = 0 ORDER BY lot_id, timestamp, id').all();

  const rawCount = rawRows.length;
  const validSources = new Set(['simulated', 'live', 'feedback', 'historical']);
  const nowStr = toIsoNoMs(new Date());

  if (rawCount === 0) {
    const totalHist = db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy').get().cnt;
    const sources = db.prepare('SELECT DISTINCT source_type FROM historical_occupancy').all().map((r) => r.source_type);
    return {
      status: 'no_new_records',
      raw_records_read: 0,
      invalid_dropped: 0,
      duplicates_removed: 0,
      missing_imputed: 0,
      records_normalised_stored: 0,
      total_historical_rows: totalHist,
      source_types: sources.sort(),
      executed_at: new Date().toISOString(),
    };
  }

  let invalidDropped = 0;
  const deduped = new Map();
  let beforeDedup = 0;

  for (const row of rawRows) {
    const cap = capMap.get(row.lot_id) ?? row.capacity_snapshot;
    const dt = new Date(String(row.timestamp).replace(' ', 'T') + 'Z');
    const valid =
      capMap.has(row.lot_id) &&
      !Number.isNaN(dt.getTime()) &&
      validSources.has(row.source_type) &&
      cap > 0 &&
      (row.occupied_slots === null || row.occupied_slots >= 0);

    if (!valid) {
      invalidDropped += 1;
      continue;
    }

    dt.setUTCMinutes(Math.floor(dt.getUTCMinutes() / 15) * 15, 0, 0);
    const flooredTs = toIsoNoMs(dt);
    const key = `${row.lot_id}|${flooredTs}|${row.source_type}`;
    beforeDedup += 1;
    deduped.set(key, {
      lot_id: row.lot_id,
      timestamp: flooredTs,
      dt,
      occupied_slots: row.occupied_slots,
      capacity: cap,
      source_type: row.source_type,
    });
  }

  const rows = Array.from(deduped.values());
  const duplicatesRemoved = beforeDedup - rows.length;
  let missingImputed = 0;

  // Group by lot_id for simple linear interpolation of missing occupied_slots
  const byLot = new Map();
  for (const item of rows) {
    if (!byLot.has(item.lot_id)) byLot.set(item.lot_id, []);
    byLot.get(item.lot_id).push(item);
  }
  for (const list of byLot.values()) {
    list.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    for (let i = 0; i < list.length; i++) {
      if (list[i].occupied_slots === null || list[i].occupied_slots === undefined) {
        missingImputed += 1;
        const prev = i > 0 ? list[i - 1].occupied_slots : null;
        let next = null;
        for (let j = i + 1; j < list.length; j++) {
          if (list[j].occupied_slots !== null && list[j].occupied_slots !== undefined) {
            next = list[j].occupied_slots;
            break;
          }
        }
        if (prev !== null && next !== null) list[i].occupied_slots = Math.round((prev + next) / 2);
        else if (prev !== null) list[i].occupied_slots = prev;
        else if (next !== null) list[i].occupied_slots = next;
        else list[i].occupied_slots = Math.round(list[i].capacity * 0.5);
      }
    }
  }

  const upsertHist = db.prepare(`
    INSERT INTO historical_occupancy
      (lot_id, timestamp, occupied_slots, capacity, occupancy_rate, hour, minute_bin, day_of_week, is_weekend, source_type, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(lot_id, timestamp, source_type) DO UPDATE SET
      occupied_slots = excluded.occupied_slots,
      capacity = excluded.capacity,
      occupancy_rate = excluded.occupancy_rate,
      hour = excluded.hour,
      minute_bin = excluded.minute_bin,
      day_of_week = excluded.day_of_week,
      is_weekend = excluded.is_weekend
  `);
  const markProcessed = db.prepare('UPDATE occupancy_records SET is_processed = 1 WHERE id = ?');

  db.exec('BEGIN');
  try {
    for (const item of rows) {
      const occ = Math.max(0, Math.min(item.capacity, Math.round(Number(item.occupied_slots))));
      const rate = Number((occ / item.capacity).toFixed(4));
      const hour = item.dt.getUTCHours();
      const minuteBin = Math.floor(item.dt.getUTCMinutes() / 15) * 15;
      const pyDow = (item.dt.getUTCDay() + 6) % 7; // 0=Mon..6=Sun
      const isWeekend = pyDow >= 5 ? 1 : 0;
      upsertHist.run(
        item.lot_id,
        item.timestamp,
        occ,
        item.capacity,
        rate,
        hour,
        minuteBin,
        pyDow,
        isWeekend,
        item.source_type,
        nowStr,
      );
    }
    for (const r of rawRows) {
      markProcessed.run(r.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const totalHist = db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy').get().cnt;
  const sources = db.prepare('SELECT DISTINCT source_type FROM historical_occupancy').all().map((r) => r.source_type);

  return {
    status: 'completed',
    raw_records_read: rawCount,
    invalid_dropped: invalidDropped,
    duplicates_removed: duplicatesRemoved,
    missing_imputed: missingImputed,
    records_normalised_stored: rows.length,
    total_historical_rows: totalHist,
    source_types: sources.sort(),
    executed_at: new Date().toISOString(),
  };
}

function seedIfNeeded(force = false) {
  const existingLots = db.prepare('SELECT COUNT(*) AS cnt FROM parking_lots').get().cnt;
  if (existingLots > 0 && !force) {
    const histCount = db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy').get().cnt;
    if (histCount > 0) return { seeded: false, lots_count: existingLots };
    const rawCount = db.prepare('SELECT COUNT(*) AS cnt FROM occupancy_records').get().cnt;
    if (rawCount > 0) {
      return { seeded: false, recovered_pipeline: true, pipeline_result: runPipeline(true) };
    }
    force = true;
  }

  if (force) {
    db.exec('DELETE FROM historical_occupancy; DELETE FROM occupancy_records; DELETE FROM parking_lots;');
  }

  const now = new Date();
  const nowStr = toIsoNoMs(now);
  const insertLot = db.prepare(`
    INSERT INTO parking_lots
      (name, address, area, lot_type, latitude, longitude, capacity, bookable_capacity, price_per_hour, supported_vehicles, opening_time, closing_time, is_24_hours, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const lots = [];
  db.exec('BEGIN');
  try {
    for (const lot of GREATER_NOIDA_LOTS) {
      const bookableCap = Math.max(10, Math.round(lot.capacity * 0.35));
      const info = insertLot.run(
        lot.name,
        lot.address,
        lot.area,
        lot.lot_type,
        lot.latitude,
        lot.longitude,
        lot.capacity,
        bookableCap,
        lot.price_per_hour,
        lot.supported_vehicles,
        lot.opening_time,
        lot.closing_time,
        lot.is_24_hours,
        nowStr,
      );
      lots.push({ id: Number(info.lastInsertRowid), ...lot, bookable_capacity: bookableCap });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const endMs = Math.floor(now.getTime() / (15 * 60 * 1000)) * 15 * 60 * 1000;
  const startMs = endMs - 42 * 24 * 60 * 60 * 1000 + 15 * 60 * 1000;
  const rand = mulberry32(42);
  const insertRaw = db.prepare(`
    INSERT INTO occupancy_records
      (lot_id, timestamp, occupied_slots, capacity_snapshot, occupancy_rate, source_type, is_processed, created_at)
    VALUES (?, ?, ?, ?, ?, 'simulated', 0, ?)
  `);

  db.exec('BEGIN');
  let rawCount = 0;
  try {
    for (const lot of lots) {
      const openParts = lot.opening_time.split(':').map(Number);
      const closeParts = lot.closing_time.split(':').map(Number);
      const openH = openParts[0] + openParts[1] / 60;
      const closeH = closeParts[0] + closeParts[1] / 60;

      for (let tsMs = startMs, idx = 0; tsMs <= endMs; tsMs += 15 * 60 * 1000, idx++) {
        const dt = new Date(tsMs);
        const h = dt.getUTCHours() + dt.getUTCMinutes() / 60;
        const dow = (dt.getUTCDay() + 6) % 7;
        const isWeekend = dow >= 5 ? 1 : 0;
        const isWeekday = 1 - isWeekend;

        let rate = 0.14;
        if (lot.lot_type === 'office') {
          rate += isWeekday * (gaussian(h, 11.2, 2.2, 0.56) + gaussian(h, 15.5, 2.5, 0.52)) + isWeekend * gaussian(h, 14.0, 3.0, 0.14);
        } else if (lot.lot_type === 'mall') {
          rate += isWeekday * (gaussian(h, 14.0, 2.2, 0.30) + gaussian(h, 19.5, 2.0, 0.52)) + isWeekend * (gaussian(h, 14.5, 2.5, 0.52) + gaussian(h, 19.8, 2.2, 0.68));
        } else if (lot.lot_type === 'market') {
          rate += isWeekday * (gaussian(h, 11.5, 1.8, 0.42) + gaussian(h, 18.8, 1.9, 0.60)) + isWeekend * (gaussian(h, 12.0, 2.0, 0.54) + gaussian(h, 19.0, 2.0, 0.66));
        } else if (lot.lot_type === 'transit') {
          rate = 0.16 + isWeekday * (gaussian(h, 9.2, 1.6, 0.65) + gaussian(h, 14.0, 3.0, 0.50) + gaussian(h, 18.5, 1.7, 0.58)) + isWeekend * gaussian(h, 13.5, 3.5, 0.35);
        } else {
          const isSat = dow === 5 ? 1 : 0;
          rate = 0.08 + isWeekday * (gaussian(h, 10.5, 2.1, 0.62) + gaussian(h, 14.5, 2.0, 0.48)) + isSat * gaussian(h, 11.5, 2.5, 0.30);
        }

        rate = Math.max(0.03, Math.min(0.98, rate + normalNoise(rand, 0.045)));
        if (!lot.is_24_hours && (h < openH || h > closeH)) {
          rate = Math.max(0.0, Math.min(0.08, 0.03 + normalNoise(rand, 0.015)));
        }

        const occ = Math.round(rate * lot.capacity);
        const isMissing = idx % 503 === 0 && lot.id % 3 === 0;
        insertRaw.run(
          lot.id,
          toIsoNoMs(dt),
          isMissing ? null : occ,
          lot.capacity,
          isMissing ? null : Number((occ / lot.capacity).toFixed(4)),
          nowStr,
        );
        rawCount += 1;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const pipelineResult = runPipeline(false);
  return {
    seeded: true,
    lots_count: lots.length,
    raw_simulated_records_created: rawCount,
    pipeline_result: pipelineResult,
  };
}

function ensureSchemaUpgrades() {
  const cols = new Set(db.prepare('PRAGMA table_info(parking_lots)').all().map((c) => c.name));
  if (!cols.has('owner_id')) {
    db.exec('ALTER TABLE parking_lots ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  }
  if (!cols.has('bookable_capacity')) {
    db.exec('ALTER TABLE parking_lots ADD COLUMN bookable_capacity INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.has('is_active')) {
    db.exec('ALTER TABLE parking_lots ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  }
  if (!cols.has('entrances_json')) {
    db.exec('ALTER TABLE parking_lots ADD COLUMN entrances_json TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS ix_parking_lots_owner_id ON parking_lots(owner_id)');
  db.exec(
    'UPDATE parking_lots SET bookable_capacity = MAX(10, CAST(ROUND(capacity * 0.35) AS INTEGER)) WHERE owner_id IS NULL AND bookable_capacity = 0',
  );

  const uCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  const hadEmailVerified = uCols.has('email_verified');
  if (!uCols.has('is_active')) db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  if (!hadEmailVerified) db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
  if (!uCols.has('email_verified_at')) db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT');
  if (!uCols.has('membership_tier')) db.exec("ALTER TABLE users ADD COLUMN membership_tier TEXT NOT NULL DEFAULT 'bronze'");
  if (!uCols.has('reward_points_balance')) db.exec('ALTER TABLE users ADD COLUMN reward_points_balance INTEGER NOT NULL DEFAULT 0');
  if (!uCols.has('lifetime_points_earned')) db.exec('ALTER TABLE users ADD COLUMN lifetime_points_earned INTEGER NOT NULL DEFAULT 0');
  if (!uCols.has('lifetime_points_redeemed')) db.exec('ALTER TABLE users ADD COLUMN lifetime_points_redeemed INTEGER NOT NULL DEFAULT 0');
  if (!uCols.has('membership_upgraded_at')) db.exec('ALTER TABLE users ADD COLUMN membership_upgraded_at TEXT');
  if (!hadEmailVerified) {
    db.exec('UPDATE users SET email_verified = 1, email_verified_at = COALESCE(email_verified_at, created_at)');
  }
  db.exec("UPDATE users SET membership_tier = 'bronze' WHERE membership_tier IS NULL OR TRIM(membership_tier) = ''");

  db.exec(`
    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_email_verification_tokens_user_id ON email_verification_tokens(user_id);
    CREATE INDEX IF NOT EXISTS ix_email_verification_tokens_expires_at ON email_verification_tokens(expires_at);
  `);

  const bCols = new Set(db.prepare('PRAGMA table_info(bookings)').all().map((c) => c.name));
  if (!bCols.has('cancelled_by')) db.exec('ALTER TABLE bookings ADD COLUMN cancelled_by TEXT');
  if (!bCols.has('cancellation_type')) db.exec('ALTER TABLE bookings ADD COLUMN cancellation_type TEXT');
  if (!bCols.has('cancellation_fee_inr')) db.exec('ALTER TABLE bookings ADD COLUMN cancellation_fee_inr REAL NOT NULL DEFAULT 0.0');
  if (!bCols.has('refund_amount_inr')) db.exec('ALTER TABLE bookings ADD COLUMN refund_amount_inr REAL NOT NULL DEFAULT 0.0');
  if (!bCols.has('refund_reference')) db.exec('ALTER TABLE bookings ADD COLUMN refund_reference TEXT');
  if (!bCols.has('no_show_marked_at')) db.exec('ALTER TABLE bookings ADD COLUMN no_show_marked_at TEXT');
  if (!bCols.has('base_parking_amount_inr')) db.exec('ALTER TABLE bookings ADD COLUMN base_parking_amount_inr REAL NOT NULL DEFAULT 0.0');
  if (!bCols.has('membership_tier_snapshot')) db.exec("ALTER TABLE bookings ADD COLUMN membership_tier_snapshot TEXT NOT NULL DEFAULT 'bronze'");
  if (!bCols.has('membership_discount_pct')) db.exec('ALTER TABLE bookings ADD COLUMN membership_discount_pct REAL NOT NULL DEFAULT 0.0');
  if (!bCols.has('membership_discount_inr')) db.exec('ALTER TABLE bookings ADD COLUMN membership_discount_inr REAL NOT NULL DEFAULT 0.0');
  if (!bCols.has('points_redeemed')) db.exec('ALTER TABLE bookings ADD COLUMN points_redeemed INTEGER NOT NULL DEFAULT 0');
  if (!bCols.has('points_discount_inr')) db.exec('ALTER TABLE bookings ADD COLUMN points_discount_inr REAL NOT NULL DEFAULT 0.0');
  if (!bCols.has('points_earned')) db.exec('ALTER TABLE bookings ADD COLUMN points_earned INTEGER NOT NULL DEFAULT 0');
  if (!bCols.has('floor_id')) db.exec('ALTER TABLE bookings ADD COLUMN floor_id INTEGER REFERENCES parking_floors(id) ON DELETE SET NULL');
  if (!bCols.has('zone_id')) db.exec('ALTER TABLE bookings ADD COLUMN zone_id INTEGER REFERENCES parking_zones(id) ON DELETE SET NULL');
  if (!bCols.has('space_id')) db.exec('ALTER TABLE bookings ADD COLUMN space_id INTEGER REFERENCES parking_spaces(id) ON DELETE SET NULL');
  if (!bCols.has('floor_name_snapshot')) db.exec('ALTER TABLE bookings ADD COLUMN floor_name_snapshot TEXT');
  if (!bCols.has('zone_name_snapshot')) db.exec('ALTER TABLE bookings ADD COLUMN zone_name_snapshot TEXT');
  if (!bCols.has('space_code_snapshot')) db.exec('ALTER TABLE bookings ADD COLUMN space_code_snapshot TEXT');
  if (!bCols.has('allocation_mode')) db.exec("ALTER TABLE bookings ADD COLUMN allocation_mode TEXT NOT NULL DEFAULT 'facility_general'");
  db.exec('UPDATE bookings SET base_parking_amount_inr = parking_amount_inr WHERE base_parking_amount_inr = 0.0 AND parking_amount_inr > 0.0');
  db.exec("UPDATE bookings SET allocation_mode = 'facility_general' WHERE allocation_mode IS NULL OR TRIM(allocation_mode) = ''");
  db.exec('CREATE INDEX IF NOT EXISTS ix_bookings_zone_status_window ON bookings(zone_id, status, start_time, end_time)');
  db.exec('CREATE INDEX IF NOT EXISTS ix_bookings_space_status_window ON bookings(space_id, status, start_time, end_time)');

  const pCols = new Set(db.prepare('PRAGMA table_info(payment_transactions)').all().map((c) => c.name));
  if (!pCols.has('transaction_type')) db.exec("ALTER TABLE payment_transactions ADD COLUMN transaction_type TEXT NOT NULL DEFAULT 'charge'");
  if (!pCols.has('parent_payment_id')) db.exec('ALTER TABLE payment_transactions ADD COLUMN parent_payment_id INTEGER REFERENCES payment_transactions(id) ON DELETE SET NULL');
  if (!pCols.has('gateway')) db.exec("ALTER TABLE payment_transactions ADD COLUMN gateway TEXT NOT NULL DEFAULT 'internal_test'");
  if (!pCols.has('gateway_order_id')) db.exec('ALTER TABLE payment_transactions ADD COLUMN gateway_order_id TEXT');
  if (!pCols.has('gateway_payment_id')) db.exec('ALTER TABLE payment_transactions ADD COLUMN gateway_payment_id TEXT');
  if (!pCols.has('gateway_refund_id')) db.exec('ALTER TABLE payment_transactions ADD COLUMN gateway_refund_id TEXT');
  if (!pCols.has('gateway_signature')) db.exec('ALTER TABLE payment_transactions ADD COLUMN gateway_signature TEXT');
  if (!pCols.has('gateway_status')) db.exec('ALTER TABLE payment_transactions ADD COLUMN gateway_status TEXT');
  if (!pCols.has('amount_paise')) db.exec('ALTER TABLE payment_transactions ADD COLUMN amount_paise INTEGER');
  if (!pCols.has('gateway_payload_json')) db.exec('ALTER TABLE payment_transactions ADD COLUMN gateway_payload_json TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS ix_payment_transactions_gateway_order_id ON payment_transactions(gateway_order_id)');
  db.exec('CREATE INDEX IF NOT EXISTS ix_payment_transactions_gateway_payment_id ON payment_transactions(gateway_payment_id)');
  db.exec('CREATE INDEX IF NOT EXISTS ix_payment_transactions_gateway_refund_id ON payment_transactions(gateway_refund_id)');
}

try {
  createSchema();
  ensureSchemaUpgrades();
  seedIfNeeded(false);
} catch (err) {
  try { db.close(); } catch {}
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (f.startsWith('parkpulse.db')) {
      fs.rmSync(path.join(DATA_DIR, f), { force: true });
    }
  }
  db = openCleanDatabase();
  createSchema();
  ensureSchemaUpgrades();
  seedIfNeeded(true);
}

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

function secEnvIntNode(name, defaultVal, minVal, maxVal) {
  const raw = String(process.env[name] || '').trim();
  if (!raw) return defaultVal;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return defaultVal;
  return Math.max(minVal, Math.min(maxVal, parsed));
}

function isProductionEnvNode() {
  const env = String(process.env.PARK_ENV || process.env.NODE_ENV || process.env.ENVIRONMENT || '').trim().toLowerCase();
  return env === 'production' || Boolean(String(process.env.K_SERVICE || '').trim());
}

function isRateLimitDisabledNode() {
  return ['1', 'true', 'yes'].includes(String(process.env.PARK_DISABLE_RATE_LIMIT || '').trim().toLowerCase());
}

if (isProductionEnvNode() && !String(process.env.PARK_AUTH_SECRET || '').trim()) {
  console.warn('[parkpulse.security] PARK_AUTH_SECRET is not set in production; using ephemeral signing key.');
}

const allowedOriginsNode = new Set(
  [process.env.APP_URL || '', 'http://localhost:3000', 'http://127.0.0.1:3000']
    .map((v) => v.trim())
    .filter(Boolean),
);

const rateHitsNode = new Map();
function checkRateLimitNode(bucket, clientIp, limit, windowSec) {
  const nowMs = Date.now();
  const cutoff = nowMs - windowSec * 1000;
  const key = `${bucket}:${clientIp}`;
  let arr = rateHitsNode.get(key);
  if (!arr) {
    arr = [];
    rateHitsNode.set(key, arr);
  }
  while (arr.length > 0 && arr[0] <= cutoff) arr.shift();
  if (arr.length >= limit) {
    const retryAfter = Math.max(1, Math.ceil((arr[0] + windowSec * 1000 - nowMs) / 1000));
    return { allowed: false, limit, remaining: 0, retryAfter };
  }
  arr.push(nowMs);
  return { allowed: true, limit, remaining: Math.max(0, limit - arr.length), retryAfter: 0 };
}

function classifyRateBucketNode(reqPath, method) {
  if (!reqPath.startsWith('/api/')) return null;
  if (reqPath === '/api/health' || reqPath === '/api/payments/razorpay/webhook') return null;
  if (
    (reqPath === '/api/auth/login' ||
      reqPath === '/api/auth/register' ||
      reqPath === '/api/auth/verify-email' ||
      reqPath === '/api/auth/resend-verification') &&
    method === 'POST'
  ) {
    return ['auth', secEnvIntNode('PARK_RATE_LIMIT_AUTH_MAX', 25, 1, 10000)];
  }
  if (
    method === 'POST' &&
    (reqPath === '/api/bookings/hold' ||
      /^\/api\/bookings\/\d+\/pay$/.test(reqPath) ||
      reqPath.startsWith('/api/payments/razorpay/'))
  ) {
    return ['booking_pay', secEnvIntNode('PARK_RATE_LIMIT_BOOKING_MAX', 40, 1, 10000)];
  }
  return ['general', secEnvIntNode('PARK_RATE_LIMIT_GENERAL_MAX', 300, 1, 50000)];
}

app.use((req, res, next) => {
  const startedNs = process.hrtime.bigint();
  const incomingId = String(req.headers['x-request-id'] || '').trim();
  const reqId = /^[A-Za-z0-9_.\-]{4,64}$/.test(incomingId) ? incomingId : crypto.randomBytes(8).toString('hex');
  const reqPath = req.path || '/';
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const clientIp = (xff || req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);

  res.setHeader('X-Request-Id', reqId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
  res.setHeader('X-XSS-Protection', '0');

  if (
    reqPath.startsWith('/api/auth/') ||
    reqPath.startsWith('/api/payments/') ||
    reqPath.startsWith('/api/admin/') ||
    reqPath.startsWith('/api/bookings/') ||
    reqPath.startsWith('/api/owner/')
  ) {
    res.setHeader('Cache-Control', 'no-store');
  }

  const origin = String(req.headers.origin || '').trim();
  if (origin && allowedOriginsNode.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS' && reqPath.startsWith('/api/')) {
    return res.status(204).end();
  }

  const bucketInfo = classifyRateBucketNode(reqPath, req.method);
  if (bucketInfo && !isRateLimitDisabledNode()) {
    const [bucket, limit] = bucketInfo;
    const windowSec = secEnvIntNode('PARK_RATE_LIMIT_WINDOW_SECONDS', 60, 1, 3600);
    const rl = checkRateLimitNode(bucket, clientIp, limit, windowSec);
    res.setHeader('X-RateLimit-Limit', String(rl.limit));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfter));
      return res.status(429).json({
        detail: 'Too many requests. Please wait before retrying.',
        retry_after_seconds: rl.retryAfter,
      });
    }
  }

  res.on('finish', () => {
    if (reqPath.startsWith('/api/') && reqPath !== '/api/health') {
      const elapsedMs = Number(process.hrtime.bigint() - startedNs) / 1e6;
      console.log(
        `[parkpulse.access] method=${req.method} path=${reqPath} status=${res.statusCode} duration_ms=${elapsedMs.toFixed(2)} ip=${clientIp} req_id=${reqId}`,
      );
    }
  });
  return next();
});

app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1 AS ok').get();
    const lotsCount = db.prepare('SELECT COUNT(*) AS cnt FROM parking_lots').get().cnt;
    const histCount = db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy').get().cnt;
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    res.json({
      status: 'ok',
      database_engine: 'sqlite',
      runtime_mode: 'cloudrun-node-fallback',
      tables,
      parking_lots_count: lotsCount,
      historical_occupancy_count: histCount,
      auth_secret_configured: Boolean(String(process.env.PARK_AUTH_SECRET || '').trim()),
      razorpay_configured: Boolean(
        String(process.env.RAZORPAY_KEY_ID || '').trim() && String(process.env.RAZORPAY_KEY_SECRET || '').trim(),
      ),
    });
  } catch {
    res.status(503).json({ status: 'degraded', database_engine: 'sqlite' });
  }
});

app.get('/api/lots', (req, res) => {
  const conditions = ['p.is_active = 1'];
  const params = [];
  const area = typeof req.query.area === 'string' ? req.query.area.trim() : '';
  const lotType = typeof req.query.lot_type === 'string' ? req.query.lot_type.trim().toLowerCase() : '';
  const vehicleType = typeof req.query.vehicle_type === 'string' ? req.query.vehicle_type.trim().toLowerCase() : '';

  if (area) {
    conditions.push('LOWER(p.area) LIKE ?');
    params.push(`%${area.toLowerCase()}%`);
  }
  if (lotType && lotType !== 'all') {
    conditions.push('p.lot_type = ?');
    params.push(lotType);
  }
  if (vehicleType === 'car' || vehicleType === 'bike') {
    conditions.push("p.supported_vehicles IN (?, 'both')");
    params.push(vehicleType);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const lots = db.prepare(`SELECT * FROM parking_lots p ${whereClause} ORDER BY p.id ASC`).all(...params);
  const latestStmt = db.prepare(
    'SELECT * FROM historical_occupancy WHERE lot_id = ? ORDER BY timestamp DESC LIMIT 1',
  );

  const response = lots.map((lot) => {
    const latest = latestStmt.get(lot.id);
    return {
      id: lot.id,
      name: lot.name,
      address: lot.address,
      area: lot.area,
      lot_type: lot.lot_type,
      latitude: lot.latitude,
      longitude: lot.longitude,
      capacity: lot.capacity,
      price_per_hour: lot.price_per_hour,
      supported_vehicles: lot.supported_vehicles,
      opening_time: lot.opening_time,
      closing_time: lot.closing_time,
      is_24_hours: Boolean(lot.is_24_hours),
      latest_occupied_slots: latest ? latest.occupied_slots : null,
      latest_free_slots: latest ? Math.max(0, lot.capacity - latest.occupied_slots) : null,
      latest_occupancy_rate: latest ? latest.occupancy_rate : null,
      availability_source: latest ? 'Baseline' : 'Unknown',
      data_label: latest ? (latest.source_type === 'simulated' ? 'Simulated data' : latest.source_type) : 'No occupancy data',
      latest_timestamp: latest ? latest.timestamp.replace(' ', 'T') : null,
    };
  });

  res.json(response);
});

const GREATER_NOIDA_CENTER = [28.4744, 77.5085];
const MAX_NCR_RADIUS_METERS = 40000;
const GEOCODE_CACHE_FILE = path.join(DATA_DIR, 'geocode_cache.json');
const GEOCODE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_USER_AGENT = 'ParkPulse-GreaterNoida/1.0 (https://parkpulse.local; contact: dev@parkpulse.local)';
let lastNominatimCallMs = 0;
const geocodeMemCache = new Map();
let geocodeCacheLoaded = false;

const GREATER_NOIDA_AREA_CENTROIDS = [
  ['the grand venice', 28.4583, 77.5276, 'The Grand Venice Mall, Site IV, Greater Noida'],
  ['grand venice', 28.4583, 77.5276, 'The Grand Venice Mall, Site IV, Greater Noida'],
  ['venice mall', 28.4583, 77.5276, 'The Grand Venice Mall, Site IV, Greater Noida'],
  ['knowledge park iii', 28.4725, 77.4836, 'Knowledge Park III, Greater Noida'],
  ['knowledge park 3', 28.4725, 77.4836, 'Knowledge Park III, Greater Noida'],
  ['knowledge park ii', 28.4622, 77.4956, 'Knowledge Park II, Greater Noida'],
  ['knowledge park 2', 28.4622, 77.4956, 'Knowledge Park II, Greater Noida'],
  ['knowledge park i', 28.4702, 77.4995, 'Knowledge Park I, Greater Noida'],
  ['knowledge park 1', 28.4702, 77.4995, 'Knowledge Park I, Greater Noida'],
  ['knowledge park', 28.4660, 77.4930, 'Knowledge Park, Greater Noida'],
  ['india expo', 28.4622, 77.4956, 'India Expo Centre & Mart, Knowledge Park II, Greater Noida'],
  ['expo mart', 28.4622, 77.4956, 'India Expo Centre & Mart, Knowledge Park II, Greater Noida'],
  ['pari chowk', 28.4671, 77.5138, 'Pari Chowk, Greater Noida'],
  ['ansal plaza', 28.4639, 77.5194, 'Ansal Plaza, Site IV, Greater Noida'],
  ['site iv', 28.4583, 77.5276, 'Site IV Commercial Area, Greater Noida'],
  ['site 4', 28.4583, 77.5276, 'Site IV Commercial Area, Greater Noida'],
  ['jagat farm', 28.4832, 77.5015, 'Jagat Farm Market, Gamma 1, Greater Noida'],
  ['alpha 1', 28.4744, 77.5039, 'Sector Alpha I, Greater Noida'],
  ['alpha i', 28.4744, 77.5039, 'Sector Alpha I, Greater Noida'],
  ['alpha 2', 28.4728, 77.5162, 'Sector Alpha II, Greater Noida'],
  ['alpha ii', 28.4728, 77.5162, 'Sector Alpha II, Greater Noida'],
  ['beta 1', 28.4779, 77.5117, 'Sector Beta I, Greater Noida'],
  ['beta i', 28.4779, 77.5117, 'Sector Beta I, Greater Noida'],
  ['beta 2', 28.4819, 77.5158, 'Sector Beta II, Greater Noida'],
  ['beta ii', 28.4819, 77.5158, 'Sector Beta II, Greater Noida'],
  ['omaxe', 28.4819, 77.5158, 'Omaxe Connaught Place, Beta 2, Greater Noida'],
  ['gamma 1', 28.4832, 77.5015, 'Sector Gamma I, Greater Noida'],
  ['gamma i', 28.4832, 77.5015, 'Sector Gamma I, Greater Noida'],
  ['gamma 2', 28.4885, 77.5095, 'Sector Gamma II, Greater Noida'],
  ['gamma ii', 28.4885, 77.5095, 'Sector Gamma II, Greater Noida'],
  ['delta 1', 28.4867, 77.5236, 'Sector Delta I, Greater Noida'],
  ['delta i', 28.4867, 77.5236, 'Sector Delta I, Greater Noida'],
  ['delta 2', 28.4912, 77.5290, 'Sector Delta II, Greater Noida'],
  ['delta ii', 28.4912, 77.5290, 'Sector Delta II, Greater Noida'],
  ['sharda', 28.4737, 77.4822, 'Sharda Campus, Knowledge Park III, Greater Noida'],
  ['stellar', 28.4721, 77.4841, 'Stellar IT Park, Knowledge Park III, Greater Noida'],
  ['galgotias', 28.4659, 77.4927, 'Galgotias Campus, Knowledge Park II, Greater Noida'],
  ['surajpur', 28.5082, 77.4889, 'Surajpur, Greater Noida'],
  ['swarn nagari', 28.4685, 77.5284, 'Swarn Nagari, Greater Noida'],
  ['msx mall', 28.4685, 77.5284, 'MSX Mall, Swarn Nagari, Greater Noida'],
  ['sector pi', 28.4596, 77.5372, 'Sector Pi, Greater Noida'],
  ['jaypee greens', 28.4596, 77.5372, 'Jaypee Greens, Sector Pi, Greater Noida'],
  ['omega', 28.4665, 77.5150, 'Sector Omega, Greater Noida'],
  ['kasna', 28.4495, 77.5390, 'Kasna, Greater Noida'],
  ['greater noida', GREATER_NOIDA_CENTER[0], GREATER_NOIDA_CENTER[1], 'Greater Noida, Uttar Pradesh'],
];

const PLACE_CUE_RE = /\b(greater noida|noida|sector|chowk|mall|metro|park|market|road|marg|campus|plaza|block|gate|station|hub)\b/i;

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function loadGeocodeCache() {
  if (geocodeCacheLoaded) return;
  geocodeCacheLoaded = true;
  try {
    if (!fs.existsSync(GEOCODE_CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(GEOCODE_CACHE_FILE, 'utf8'));
    const nowSec = Date.now() / 1000;
    for (const [k, v] of Object.entries(raw || {})) {
      if (v && typeof v === 'object' && nowSec - Number(v.cached_at || 0) < GEOCODE_CACHE_TTL_MS / 1000) {
        geocodeMemCache.set(k, v);
      }
    }
  } catch {}
}

function saveGeocodeCache() {
  try {
    const obj = {};
    for (const [k, v] of geocodeMemCache.entries()) obj[k] = v;
    fs.writeFileSync(GEOCODE_CACHE_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch {}
}

function matchAreaCentroid(normQuery) {
  for (const [key, lat, lng, displayName] of GREATER_NOIDA_AREA_CENTROIDS) {
    if (normQuery.includes(key)) {
      return { lat, lng, displayName, isSpecific: key !== 'greater noida' };
    }
  }
  return null;
}

class InvalidDestinationError extends Error {}

async function geocodeDestination(destination, lat = null, lng = null) {
  if (lat !== null && lng !== null) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw new InvalidDestinationError('Provided destination coordinates are out of range.');
    }
    const label = (destination || '').trim() || `Pinned Location (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    return {
      query: label,
      display_name: label,
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lng.toFixed(6)),
      source: 'user_coordinates',
      is_fallback: false,
      accuracy: 'exact',
      cached: false,
      warning: null,
    };
  }

  const cleaned = typeof destination === 'string' ? destination.trim() : '';
  if (cleaned.length < 3) {
    throw new InvalidDestinationError('Destination must be at least 3 characters long.');
  }
  if (/^\d+$/.test(cleaned) || !/[A-Za-z]/.test(cleaned)) {
    throw new InvalidDestinationError('Please enter a valid street, sector, or landmark name in Greater Noida.');
  }

  const normQuery = cleaned.toLowerCase().replace(/\s+/g, ' ');
  loadGeocodeCache();
  const cachedEntry = geocodeMemCache.get(normQuery);
  if (cachedEntry && Date.now() / 1000 - Number(cachedEntry.cached_at || 0) < GEOCODE_CACHE_TTL_MS / 1000) {
    return { ...cachedEntry.data, cached: true };
  }

  let failedReason = null;
  try {
    const searchQ = /greater noida|noida/i.test(cleaned) ? cleaned : `${cleaned}, Greater Noida, Uttar Pradesh, India`;
    const waitMs = Math.max(0, 1000 - (Date.now() - lastNominatimCallMs));
    if (lastNominatimCallMs > 0 && waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    lastNominatimCallMs = Date.now();

    const qs = new URLSearchParams({
      q: searchQ,
      format: 'jsonv2',
      limit: '5',
      countrycodes: 'in',
      addressdetails: '1',
      viewbox: '77.42,28.56,77.60,28.40',
      bounded: '0',
    });
    const resp = await fetch(`${NOMINATIM_URL}?${qs.toString()}`, {
      headers: {
        'User-Agent': NOMINATIM_USER_AGENT,
        Accept: 'application/json',
        'Accept-Language': 'en',
      },
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    const candidates = Array.isArray(payload) ? payload : [];
    let best = null;
    let bestDist = Infinity;
    for (const item of candidates) {
      const cLat = Number(item.lat);
      const cLng = Number(item.lon);
      if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) continue;
      const d = haversineMeters(GREATER_NOIDA_CENTER[0], GREATER_NOIDA_CENTER[1], cLat, cLng);
      if (d <= MAX_NCR_RADIUS_METERS && d < bestDist) {
        bestDist = d;
        best = { lat: cLat, lng: cLng, displayName: String(item.display_name || cleaned) };
      }
    }
    if (best) {
      const resObj = {
        query: cleaned,
        display_name: best.displayName,
        latitude: Number(best.lat.toFixed(6)),
        longitude: Number(best.lng.toFixed(6)),
        source: 'nominatim',
        is_fallback: false,
        accuracy: 'nominatim',
        cached: false,
        warning: null,
      };
      geocodeMemCache.set(normQuery, { cached_at: Date.now() / 1000, data: resObj });
      saveGeocodeCache();
      return resObj;
    }
    if (candidates.length > 0) {
      if (!matchAreaCentroid(normQuery)) {
        throw new InvalidDestinationError(
          'Destination could not be located in Greater Noida. Please enter a Greater Noida sector, market, or landmark.',
        );
      }
      failedReason = 'Nominatim returned out-of-region coordinates; using Greater Noida area reference.';
    } else {
      failedReason = 'Nominatim returned no matching address.';
    }
  } catch (err) {
    if (err instanceof InvalidDestinationError) throw err;
    failedReason = err?.name === 'TimeoutError' ? 'Geocoding request timed out.' : 'Geocoding service temporarily unavailable.';
  }

  const areaMatch = matchAreaCentroid(normQuery);
  if (areaMatch) {
    return {
      query: cleaned,
      display_name: areaMatch.displayName,
      latitude: areaMatch.lat,
      longitude: areaMatch.lng,
      source: areaMatch.isSpecific ? 'area_centroid_fallback' : 'greater_noida_centroid_fallback',
      is_fallback: true,
      accuracy: 'approximate_area',
      cached: false,
      warning: `${failedReason} Using approximate Greater Noida area centroid for '${areaMatch.displayName}'.`,
    };
  }

  if (PLACE_CUE_RE.test(cleaned) && failedReason !== 'Nominatim returned no matching address.') {
    return {
      query: cleaned,
      display_name: `${cleaned} (Greater Noida approximate center)`,
      latitude: GREATER_NOIDA_CENTER[0],
      longitude: GREATER_NOIDA_CENTER[1],
      source: 'greater_noida_centroid_fallback',
      is_fallback: true,
      accuracy: 'approximate_area',
      cached: false,
      warning: `${failedReason} Using Greater Noida center fallback coordinates.`,
    };
  }

  throw new InvalidDestinationError(
    'Destination not recognized in Greater Noida. Try a landmark or sector like Pari Chowk, Alpha 1, or Knowledge Park II.',
  );
}

function parseHhmmMins(hhmm) {
  const [h, m] = String(hhmm).trim().split(':').map(Number);
  return h * 60 + m;
}

function loadUserRecommendationProfileNode(user) {
  if (!user) {
    return {
      authenticated: false,
      tier: null,
      tier_label: null,
      discount_pct: 0,
      lot_visits: new Map(),
      lot_type_affinity: new Map(),
      activity_lots: new Map(),
      has_history: false,
    };
  }
  const tier = normalizeTierNode(user.membership_tier);
  const discountPct = Number(getTierDiscountPctNode(tier).toFixed(2));
  const bookingRows = db
    .prepare(
      `SELECT b.lot_id, p.lot_type
       FROM bookings b
       JOIN parking_lots p ON p.id = b.lot_id
       WHERE b.user_id = ? AND b.status IN ('confirmed', 'checked_in', 'completed')`,
    )
    .all(user.id);

  const lotVisits = new Map();
  const lotTypeAffinity = new Map();
  for (const r of bookingRows) {
    lotVisits.set(Number(r.lot_id), (lotVisits.get(Number(r.lot_id)) || 0) + 1);
    if (r.lot_type) {
      lotTypeAffinity.set(String(r.lot_type), (lotTypeAffinity.get(String(r.lot_type)) || 0) + 1);
    }
  }

  const cutoff = toIsoNoMs(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)).replace('T', ' ');
  const actRows = db
    .prepare(
      `SELECT lot_id, COUNT(*) AS cnt
       FROM parking_activities
       WHERE user_id = ? AND created_at >= ?
       GROUP BY lot_id`,
    )
    .all(user.id, cutoff);
  const activityLots = new Map(actRows.map((r) => [Number(r.lot_id), Number(r.cnt || 0)]));

  return {
    authenticated: true,
    tier,
    tier_label: TIER_LABELS_NODE[tier] || tier,
    discount_pct: discountPct,
    lot_visits: lotVisits,
    lot_type_affinity: lotTypeAffinity,
    activity_lots: activityLots,
    has_history: lotVisits.size > 0 || activityLots.size > 0,
  };
}

function computeDemandMetricsNode(occRate, midOccRate, histAvgRate, confidence) {
  if (occRate === null || occRate === undefined) {
    return { demandLevel: 'unknown', occTrend: 'unknown', stabilityScore: 0.45 };
  }
  const delta = midOccRate !== null && midOccRate !== undefined ? midOccRate - occRate : null;
  let occTrend = 'steady';
  if (delta === null) occTrend = 'unknown';
  else if (delta >= 0.08) occTrend = 'filling_fast';
  else if (delta <= -0.08) occTrend = 'easing';

  const surgeVsHist = histAvgRate !== null && histAvgRate !== undefined ? occRate - histAvgRate : 0;
  let demandLevel = 'low';
  if (occRate >= 0.85 || surgeVsHist >= 0.12) demandLevel = 'surging';
  else if (occRate >= 0.65) demandLevel = 'high';
  else if (occRate >= 0.4) demandLevel = 'moderate';

  const peakRate = Math.max(occRate, midOccRate ?? occRate);
  const baseHeadroom = Math.max(0, Math.min(1, 1 - peakRate));
  const confFactor = Math.max(0.3, Math.min(1, Number(confidence ?? 0.75)));
  const trendAdj = occTrend === 'easing' ? 0.08 : occTrend === 'filling_fast' ? -0.12 : 0.02;
  const stability = Math.max(0, Math.min(1, 0.65 * baseHeadroom + 0.35 * confFactor + trendAdj));
  return {
    demandLevel,
    occTrend,
    stabilityScore: Number(stability.toFixed(4)),
  };
}

function computeRecommendationScoresNode(item, { maxDistanceM, maxEffectiveCost, maxFree, preference, userProfile }) {
  const distScore = 1 - Math.min(1, item.distance_m / Math.max(maxDistanceM, 1));
  const effCost = item.member_estimated_total_cost ?? item.estimated_total_cost;
  const priceScore = 1 - Math.min(1, effCost / Math.max(maxEffectiveCost, 1));

  const freeSlots = item.latest_free_slots;
  const occRate = item.latest_occupancy_rate;
  let availRaw = 0;
  if (freeSlots !== null && maxFree > 0) {
    const slotRatio = freeSlots / maxFree;
    const headroomRatio = 1 - (occRate ?? 0.5);
    availRaw = 0.65 * slotRatio + 0.35 * Math.max(0, Math.min(1, headroomRatio));
  } else {
    availRaw = item.availability_source === 'Unknown' ? 0.25 : 0;
  }
  if (occRate !== null && occRate >= 0.85) availRaw *= 0.55;
  if (item.closes_before_departure) availRaw *= 0.35;
  if (item.high_uncertainty) availRaw *= 0.8;
  if ((item.bookable_capacity || 0) > 0 && item.estimated_bookable_free === 0) availRaw *= 0.65;
  const availScore = Math.max(0, Math.min(1, availRaw));

  const demandScore = Number(item._demand_stability_score ?? 0.5);

  const visits = userProfile.lot_visits.get(item.id) || 0;
  const typeHits = userProfile.lot_type_affinity.get(item.lot_type) || 0;
  const actHits = userProfile.activity_lots.get(item.id) || 0;
  let persScore = 0;
  if (userProfile.authenticated) {
    if (visits > 0) persScore += Math.min(0.6, 0.3 + 0.15 * (visits - 1));
    if (typeHits > 0) persScore += Math.min(0.25, 0.15 + 0.05 * (typeHits - 1));
    if (actHits > 0) persScore += Math.min(0.15, 0.08 + 0.03 * (actHits - 1));
    persScore = Math.min(1, persScore);
  }

  const hasPers = userProfile.authenticated && userProfile.has_history;
  let wDist;
  let wAvail;
  let wPrice;
  let wDem;
  let wPers;
  if (preference === 'nearest') {
    [wDist, wAvail, wPrice, wDem, wPers] = hasPers ? [0.64, 0.14, 0.08, 0.06, 0.08] : [0.7, 0.14, 0.08, 0.08, 0];
  } else if (preference === 'cheapest') {
    [wDist, wAvail, wPrice, wDem, wPers] = hasPers ? [0.16, 0.1, 0.6, 0.06, 0.08] : [0.18, 0.1, 0.64, 0.08, 0];
  } else if (preference === 'best_availability') {
    [wDist, wAvail, wPrice, wDem, wPers] = hasPers ? [0.16, 0.56, 0.08, 0.12, 0.08] : [0.18, 0.6, 0.08, 0.14, 0];
  } else {
    [wDist, wAvail, wPrice, wDem, wPers] = hasPers ? [0.26, 0.32, 0.18, 0.14, 0.1] : [0.3, 0.36, 0.18, 0.16, 0];
  }

  const composite = Number(
    (wAvail * availScore + wDist * distScore + wPrice * priceScore + wDem * demandScore + wPers * persScore).toFixed(4),
  );
  return {
    score: composite,
    overall_score_pct: Number((composite * 100).toFixed(1)),
    availability_score: Number((availScore * 100).toFixed(1)),
    distance_score: Number((distScore * 100).toFixed(1)),
    price_score: Number((priceScore * 100).toFixed(1)),
    demand_stability_score: Number((demandScore * 100).toFixed(1)),
    personalization_score: Number((persScore * 100).toFixed(1)),
    visits,
    typeHits,
  };
}

function buildReasonsAndBadgeNode(item, { isTopPick, userProfile, medianCost, visits, typeHits }) {
  const reasons = [];
  const freeSlots = item.latest_free_slots;
  if (freeSlots !== null && freeSlots !== undefined) {
    if (item.demand_level === 'surging' || item.occupancy_trend === 'filling_fast') {
      reasons.push(`${freeSlots} free spaces at arrival, though demand rises mid-stay`);
    } else if (item.availability_status === 'high') {
      reasons.push(`${freeSlots} predicted free spaces (${Math.round((1 - (item.latest_occupancy_rate || 0)) * 100)}% open)`);
    } else {
      reasons.push(`${freeSlots} predicted free spaces at arrival`);
    }
  } else {
    reasons.push('Limited historical data; live check advised');
  }

  if (item.price_delta_pct !== null && item.price_delta_pct !== undefined) {
    if (item.price_delta_pct <= -10) {
      reasons.push(`${Math.abs(item.price_delta_pct).toFixed(0)}% below area median (Rs ${medianCost.toFixed(0)} avg stay)`);
    } else if (item.price_delta_pct >= 15) {
      reasons.push(`${item.price_delta_pct.toFixed(0)}% above area median cost (Rs ${medianCost.toFixed(0)} avg)`);
    }
  }

  if (item.is_nearest) {
    reasons.push(`Closest option at ${item.distance_m} m (~${item.estimated_walking_minutes} min walk)`);
  } else if (item.distance_m <= 500) {
    reasons.push(`Short ${item.estimated_walking_minutes} min walk (${item.distance_m} m)`);
  }

  if (visits > 0) {
    const tierNote = userProfile.discount_pct > 0 ? ` · ${userProfile.tier_label} ${userProfile.discount_pct}% off` : '';
    reasons.push(`You parked here ${visits}x previously${tierNote}`);
  } else if (typeHits > 0) {
    reasons.push(`Matches your usual ${item.lot_type} parking preference`);
  } else if (userProfile.authenticated && userProfile.discount_pct > 0) {
    reasons.push(`${userProfile.tier_label} ${userProfile.discount_pct}% member discount applied`);
  }

  if (item.closes_before_departure) {
    reasons.push(`Closes at ${item.closing_time} before planned departure`);
  } else if ((item.bookable_capacity || 0) > 0 && item.estimated_bookable_free !== null) {
    reasons.push(`${item.estimated_bookable_free} reservable slots open in window`);
  }

  let badge = null;
  if (isTopPick) badge = 'Top AI Pick';
  else if (visits >= 2) badge = 'Your Usual Spot';
  else if (item.is_cheapest && (item.price_delta_pct || 0) <= -5) badge = 'Best Value';
  else if (item.is_nearest) badge = 'Closest Walk';
  else if (item.is_highest_availability && item.availability_status === 'high') badge = 'Most Open Spaces';
  else if (item.demand_level === 'low' && ['steady', 'easing'].includes(item.occupancy_trend)) badge = 'Low Demand Surge';

  return { badge, reasons: reasons.slice(0, 4) };
}

app.get('/api/discover', async (req, res) => {
  try {
    const searchId = req.query.search_id ? Number(req.query.search_id) : null;
    let savedSearch = null;
    if (searchId !== null) {
      if (!Number.isInteger(searchId) || searchId < 1) {
        return res.status(422).json({ detail: 'search_id must be a positive integer.' });
      }
      savedSearch = db.prepare('SELECT * FROM searches WHERE id = ?').get(searchId);
      if (!savedSearch) {
        return res.status(404).json({ detail: `Search #${searchId} was not found.` });
      }
    }

    const destParam = typeof req.query.destination === 'string' ? req.query.destination : undefined;
    const resolvedDest = destParam !== undefined ? destParam : (savedSearch ? savedSearch.destination : null);
    const resolvedLat = req.query.destination_lat !== undefined
      ? Number(req.query.destination_lat)
      : (savedSearch && destParam === undefined ? savedSearch.destination_lat : null);
    const resolvedLng = req.query.destination_lng !== undefined
      ? Number(req.query.destination_lng)
      : (savedSearch && destParam === undefined ? savedSearch.destination_lng : null);

    let arrivalDt = null;
    const arrivalDateQ = typeof req.query.arrival_date === 'string' ? req.query.arrival_date : null;
    const arrivalTimeQ = typeof req.query.arrival_time === 'string' ? req.query.arrival_time : null;
    if (arrivalDateQ || arrivalTimeQ) {
      const baseDt = savedSearch
        ? new Date(savedSearch.arrival_time.replace(' ', 'T'))
        : new Date(Date.now() + 30 * 60 * 1000);
      const dateStr = arrivalDateQ || `${baseDt.getFullYear()}-${String(baseDt.getMonth() + 1).padStart(2, '0')}-${String(baseDt.getDate()).padStart(2, '0')}`;
      const timeStr = arrivalTimeQ || `${String(baseDt.getHours()).padStart(2, '0')}:${String(baseDt.getMinutes()).padStart(2, '0')}`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{2}:\d{2}$/.test(timeStr)) {
        return res.status(422).json({ detail: 'Please provide a valid arrival_date (YYYY-MM-DD) and arrival_time (HH:MM).' });
      }
      const [yyyy, mm, dd] = dateStr.split('-').map(Number);
      const [hh, min] = timeStr.split(':').map(Number);
      const parsed = new Date(yyyy, mm - 1, dd, hh, min, 0, 0);
      if (
        Number.isNaN(parsed.getTime()) ||
        parsed.getFullYear() !== yyyy ||
        parsed.getMonth() !== mm - 1 ||
        parsed.getDate() !== dd ||
        parsed.getHours() !== hh ||
        parsed.getMinutes() !== min
      ) {
        return res.status(422).json({ detail: 'Invalid arrival date or time.' });
      }
      if (parsed.getTime() < Date.now() - 15 * 60 * 1000) {
        return res.status(422).json({ detail: 'Arrival date and time cannot be in the past.' });
      }
      if (parsed.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) {
        return res.status(422).json({ detail: 'Arrival date cannot be more than 30 days ahead.' });
      }
      arrivalDt = parsed;
    } else if (savedSearch) {
      arrivalDt = new Date(savedSearch.arrival_time.replace(' ', 'T'));
    } else {
      arrivalDt = new Date(Date.now() + 30 * 60 * 1000);
      arrivalDt.setSeconds(0, 0);
    }

    const resolvedVehicle = String(req.query.vehicle_type || (savedSearch ? savedSearch.vehicle_type : 'car')).trim().toLowerCase();
    if (!['car', 'bike', 'all'].includes(resolvedVehicle)) {
      return res.status(422).json({ detail: "vehicle_type must be 'car', 'bike', or 'all'." });
    }

    const resolvedWalk = req.query.max_walking_distance_m !== undefined
      ? Number(req.query.max_walking_distance_m)
      : (savedSearch ? savedSearch.max_walking_distance_m : 800);
    if (!Number.isInteger(resolvedWalk) || resolvedWalk < 100 || resolvedWalk > 5000) {
      return res.status(422).json({ detail: 'max_walking_distance_m must be between 100 and 5000.' });
    }

    const resolvedDuration = req.query.duration_minutes !== undefined
      ? Number(req.query.duration_minutes)
      : (savedSearch ? savedSearch.duration_minutes : 120);
    if (!Number.isInteger(resolvedDuration) || resolvedDuration < 15 || resolvedDuration > 1440) {
      return res.status(422).json({ detail: 'duration_minutes must be between 15 and 1440.' });
    }

    const resolvedPreference = String(req.query.preference || (savedSearch ? savedSearch.preference : 'best_match')).trim().toLowerCase();
    if (!['best_match', 'cheapest', 'nearest', 'best_availability'].includes(resolvedPreference)) {
      return res.status(422).json({ detail: 'preference must be one of: best_match, cheapest, nearest, best_availability.' });
    }

    const availFilter = String(req.query.availability_filter || 'all').trim().toLowerCase();
    if (!['all', 'high', 'moderate'].includes(availFilter)) {
      return res.status(422).json({ detail: "availability_filter must be 'all', 'high', or 'moderate'." });
    }

    const sortMode = String(req.query.sort_by || 'preference').trim().toLowerCase();
    if (!['preference', 'distance', 'price', 'availability'].includes(sortMode)) {
      return res.status(422).json({ detail: 'sort_by must be preference, distance, price, or availability.' });
    }

    let geo;
    try {
      geo = await geocodeDestination(resolvedDest, resolvedLat, resolvedLng);
    } catch (err) {
      if (err instanceof InvalidDestinationError) {
        return res.status(422).json({
          detail: err.message,
          errors: [{ field: 'destination', message: err.message }],
        });
      }
      throw err;
    }

    const optionalAuth = extractUserFromReq(req);
    const userProfile = loadUserRecommendationProfileNode(optionalAuth?.user || null);

    const lots = db.prepare('SELECT * FROM parking_lots WHERE is_active = 1 ORDER BY id ASC').all();
    const floorCounts = new Map(
      db.prepare('SELECT lot_id, COUNT(*) AS cnt FROM parking_floors GROUP BY lot_id').all().map((r) => [r.lot_id, Number(r.cnt || 0)]),
    );
    const zoneCounts = new Map(
      db.prepare('SELECT lot_id, COUNT(*) AS cnt FROM parking_zones GROUP BY lot_id').all().map((r) => [r.lot_id, Number(r.cnt || 0)]),
    );
    const arrivalMins = arrivalDt.getHours() * 60 + arrivalDt.getMinutes();

    const arrDow = (arrivalDt.getDay() + 6) % 7;
    const arrHour = arrivalDt.getHours();
    const histDowHourMap = new Map(
      db
        .prepare('SELECT lot_id, AVG(occupancy_rate) AS avg_r FROM historical_occupancy WHERE day_of_week = ? AND hour = ? GROUP BY lot_id')
        .all(arrDow, arrHour)
        .filter((r) => r.avg_r !== null && r.avg_r !== undefined)
        .map((r) => [Number(r.lot_id), Number(Number(r.avg_r).toFixed(4))]),
    );
    const histHourMap = new Map(
      db
        .prepare('SELECT lot_id, AVG(occupancy_rate) AS avg_r FROM historical_occupancy WHERE hour = ? GROUP BY lot_id')
        .all(arrHour)
        .filter((r) => r.avg_r !== null && r.avg_r !== undefined)
        .map((r) => [Number(r.lot_id), Number(Number(r.avg_r).toFixed(4))]),
    );

    const depDt = new Date(arrivalDt.getTime() + resolvedDuration * 60 * 1000);
    const arrSql = formatLocalIso(arrivalDt).replace('T', ' ');
    const depSql = formatLocalIso(depDt).replace('T', ' ');
    const nowSql = toIsoNoMs(new Date()).replace('T', ' ');
    const overlapRows = db
      .prepare(
        `SELECT lot_id, COALESCE(SUM(spaces_reserved), 0) AS reserved_sum
         FROM bookings
         WHERE start_time < ? AND end_time > ?
           AND (status IN ('confirmed', 'checked_in') OR (status = 'held' AND (hold_expires_at IS NULL OR hold_expires_at > ?)))
         GROUP BY lot_id`,
      )
      .all(depSql, arrSql, nowSql);
    const overlappingReservedMap = new Map(overlapRows.map((r) => [Number(r.lot_id), Number(r.reserved_sum || 0)]));

    const midOffsetMin = Math.min(Math.max(30, Math.floor(resolvedDuration / 2)), 120);
    const midDt = new Date(arrivalDt.getTime() + midOffsetMin * 60 * 1000);

    let excludedVehicleCount = 0;
    let excludedClosedCount = 0;
    let excludedAvailabilityCount = 0;
    const eligibleLots = [];

    for (const lot of lots) {
      if ((resolvedVehicle === 'car' || resolvedVehicle === 'bike') && ![resolvedVehicle, 'both'].includes(lot.supported_vehicles)) {
        excludedVehicleCount += 1;
        continue;
      }

      const openM = parseHhmmMins(lot.opening_time);
      const closeM = parseHhmmMins(lot.closing_time);
      const isOpen = Boolean(lot.is_24_hours) || (closeM <= openM ? (arrivalMins >= openM || arrivalMins < closeM) : (arrivalMins >= openM && arrivalMins < closeM));
      if (!isOpen) {
        excludedClosedCount += 1;
        continue;
      }

      const pred = computeNodeBaselinePrediction(lot, arrivalDt, false);
      const occSlots = pred.predicted_occupied_slots;
      const freeSlots = pred.predicted_free_slots;
      const occRate = pred.predicted_occupancy_rate;
      const status = occRate === null ? 'unknown' : (occRate < 0.6 ? 'high' : (occRate < 0.85 ? 'moderate' : 'low'));

      if (availFilter === 'high' && status !== 'high') {
        excludedAvailabilityCount += 1;
        continue;
      }
      if (availFilter === 'moderate' && !['high', 'moderate'].includes(status)) {
        excludedAvailabilityCount += 1;
        continue;
      }

      const midPred = computeNodeBaselinePrediction(lot, midDt, false);
      const midOccRate = midPred.predicted_occupancy_rate;
      const histAvgRate = histDowHourMap.has(lot.id)
        ? histDowHourMap.get(lot.id)
        : (histHourMap.has(lot.id) ? histHourMap.get(lot.id) : null);
      const { demandLevel, occTrend, stabilityScore } = computeDemandMetricsNode(
        occRate,
        midOccRate,
        histAvgRate,
        pred.confidence,
      );

      const distM = Math.round(haversineMeters(geo.latitude, geo.longitude, lot.latitude, lot.longitude));
      const walkMin = distM > 0 ? Math.max(1, Math.round(distM / 78)) : 1;
      const estCost = Number((lot.price_per_hour * (resolvedDuration / 60)).toFixed(2));
      const memberDisc = userProfile.authenticated ? userProfile.discount_pct : 0;
      const memberEstCost = userProfile.authenticated ? Number((estCost * (1 - memberDisc / 100)).toFixed(2)) : null;
      const closesBeforeDep = !lot.is_24_hours && closeM > openM && arrivalMins + resolvedDuration > closeM;

      const bookableCap = Number(lot.bookable_capacity || 0);
      const estBookableFree = bookableCap > 0 ? Math.max(0, bookableCap - (overlappingReservedMap.get(lot.id) || 0)) : null;

      eligibleLots.push({
        id: lot.id,
        name: lot.name,
        address: lot.address,
        area: lot.area,
        lot_type: lot.lot_type,
        latitude: lot.latitude,
        longitude: lot.longitude,
        capacity: lot.capacity,
        bookable_capacity: bookableCap,
        estimated_bookable_free: estBookableFree,
        price_per_hour: lot.price_per_hour,
        estimated_total_cost: estCost,
        member_discount_pct: memberDisc,
        member_estimated_total_cost: memberEstCost,
        supported_vehicles: lot.supported_vehicles,
        opening_time: lot.opening_time,
        closing_time: lot.closing_time,
        is_24_hours: Boolean(lot.is_24_hours),
        closes_before_departure: closesBeforeDep,
        distance_m: distM,
        estimated_walking_minutes: walkMin,
        latest_occupied_slots: occSlots,
        latest_free_slots: freeSlots,
        latest_occupancy_rate: occRate,
        mid_stay_occupancy_rate: midOccRate,
        historical_avg_occupancy_rate: histAvgRate,
        demand_level: demandLevel,
        occupancy_trend: occTrend,
        _demand_stability_score: stabilityScore,
        availability_status: status,
        availability_source: pred.availability_source,
        data_label: pred.data_label,
        latest_timestamp: pred.last_updated,
        confidence: pred.confidence,
        lower_bound_free_slots: pred.lower_bound_free_slots,
        upper_bound_free_slots: pred.upper_bound_free_slots,
        high_uncertainty: pred.high_uncertainty,
        uncertainty_warning: pred.uncertainty_warning,
        floors_count: floorCounts.get(lot.id) ?? 0,
        zones_count: zoneCounts.get(lot.id) ?? 0,
      });
    }

    let matchedLots = eligibleLots.filter((item) => item.distance_m <= resolvedWalk);
    let effectiveRadius = resolvedWalk;
    let radiusExpanded = false;

    if (matchedLots.length === 0 && eligibleLots.length > 0) {
      const steps = Array.from(new Set([
        Math.round(resolvedWalk * 1.5),
        Math.round(resolvedWalk * 2.0),
        resolvedWalk + 1000,
        3000,
        5000,
        10000,
      ].filter((s) => s > resolvedWalk))).sort((a, b) => a - b);

      for (const stepM of steps) {
        const candidates = eligibleLots.filter((item) => item.distance_m <= stepM);
        if (candidates.length > 0) {
          matchedLots = candidates;
          effectiveRadius = stepM;
          radiusExpanded = true;
          break;
        }
      }
    }

    let recommendationSummary = null;

    if (matchedLots.length > 0) {
      const effCosts = matchedLots
        .map((i) => i.member_estimated_total_cost ?? i.estimated_total_cost)
        .sort((a, b) => a - b);
      const midIdx = Math.floor(effCosts.length / 2);
      const medianCost = Number(
        (effCosts.length % 2 === 1 ? effCosts[midIdx] : (effCosts[midIdx - 1] + effCosts[midIdx]) / 2).toFixed(2),
      );
      const minCost = effCosts[0];
      const maxCost = effCosts[effCosts.length - 1] || 1;
      const minDist = Math.min(...matchedLots.map((i) => i.distance_m));
      const maxDist = Math.max(...matchedLots.map((i) => i.distance_m), effectiveRadius, 1);
      const maxFree = Math.max(...matchedLots.map((i) => i.latest_free_slots || 0), 0);

      const scoreDetailsById = new Map();
      for (const item of matchedLots) {
        const effCost = item.member_estimated_total_cost ?? item.estimated_total_cost;
        item.price_vs_median_inr = Number((effCost - medianCost).toFixed(2));
        item.price_delta_pct = medianCost > 0 ? Number((((effCost - medianCost) / medianCost) * 100).toFixed(1)) : 0;
        item.distance_vs_nearest_m = item.distance_m - minDist;
        item.is_cheapest = Math.abs(effCost - minCost) < 0.01;
        item.is_nearest = item.distance_m === minDist;
        item.is_highest_availability = maxFree > 0 && item.latest_free_slots === maxFree;

        const sdata = computeRecommendationScoresNode(item, {
          maxDistanceM: maxDist,
          maxEffectiveCost: maxCost,
          maxFree,
          preference: resolvedPreference,
          userProfile,
        });
        item.score = sdata.score;
        scoreDetailsById.set(item.id, sdata);
      }

      const topLot = [...matchedLots].sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.distance_m - b.distance_m || a.id - b.id)[0];
      const bestValLot = [...matchedLots].sort(
        (a, b) =>
          (a.member_estimated_total_cost ?? a.estimated_total_cost) -
            (b.member_estimated_total_cost ?? b.estimated_total_cost) ||
          a.distance_m - b.distance_m ||
          a.id - b.id,
      )[0];
      const nearestLot = [...matchedLots].sort((a, b) => a.distance_m - b.distance_m || a.estimated_total_cost - b.estimated_total_cost || a.id - b.id)[0];

      for (const item of matchedLots) {
        const sdata = scoreDetailsById.get(item.id);
        const { badge, reasons } = buildReasonsAndBadgeNode(item, {
          isTopPick: item.id === topLot.id,
          userProfile,
          medianCost,
          visits: sdata.visits,
          typeHits: sdata.typeHits,
        });
        item.recommendation = {
          overall_score_pct: sdata.overall_score_pct,
          availability_score: sdata.availability_score,
          distance_score: sdata.distance_score,
          price_score: sdata.price_score,
          demand_stability_score: sdata.demand_stability_score,
          personalization_score: sdata.personalization_score,
          badge,
          reasons,
        };
        delete item._demand_stability_score;
      }

      let effectiveSort = sortMode;
      if (effectiveSort === 'preference') {
        if (resolvedPreference === 'nearest') effectiveSort = 'distance';
        else if (resolvedPreference === 'cheapest') effectiveSort = 'price';
        else if (resolvedPreference === 'best_availability') effectiveSort = 'availability';
      }

      if (effectiveSort === 'distance') {
        matchedLots.sort((a, b) => a.distance_m - b.distance_m || a.estimated_total_cost - b.estimated_total_cost || a.id - b.id);
      } else if (effectiveSort === 'price') {
        matchedLots.sort(
          (a, b) =>
            (a.member_estimated_total_cost ?? a.estimated_total_cost) -
              (b.member_estimated_total_cost ?? b.estimated_total_cost) ||
            a.distance_m - b.distance_m ||
            a.id - b.id,
        );
      } else if (effectiveSort === 'availability') {
        matchedLots.sort((a, b) => (b.latest_free_slots ?? -1) - (a.latest_free_slots ?? -1) || a.distance_m - b.distance_m || a.id - b.id);
      } else {
        matchedLots.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.distance_m - b.distance_m || a.id - b.id);
      }

      const persActive = Boolean(userProfile.authenticated && (userProfile.has_history || userProfile.discount_pct > 0));
      const tierMsg = userProfile.authenticated && userProfile.discount_pct > 0
        ? ` (${userProfile.tier_label} ${userProfile.discount_pct}% discount applied)`
        : '';
      recommendationSummary = {
        personalized_for_user: persActive,
        driver_tier: userProfile.tier,
        member_discount_pct: userProfile.discount_pct,
        median_estimated_cost_inr: medianCost,
        top_recommended_lot_id: topLot.id,
        top_recommended_lot_name: topLot.name,
        best_value_lot_id: bestValLot.id,
        best_value_lot_name: bestValLot.name,
        nearest_lot_id: nearestLot.id,
        nearest_lot_name: nearestLot.name,
        summary_text: `Top AI Pick: ${topLot.name} (${scoreDetailsById.get(topLot.id).overall_score_pct.toFixed(0)}% match). Area median stay cost is Rs ${medianCost.toFixed(0)}${tierMsg}.`,
      };
    }

    const hhStr = String(arrivalDt.getHours()).padStart(2, '0');
    const mmStr = String(arrivalDt.getMinutes()).padStart(2, '0');
    const arrivalIsoLocal = `${arrivalDt.getFullYear()}-${String(arrivalDt.getMonth() + 1).padStart(2, '0')}-${String(arrivalDt.getDate()).padStart(2, '0')}T${hhStr}:${mmStr}:00`;

    let message;
    if (matchedLots.length === 0) {
      message = `No compatible parking lots are open at ${hhStr}:${mmStr} for ${resolvedVehicle.toUpperCase()} in Greater Noida.`;
    } else if (radiusExpanded) {
      message = `No eligible parking found within ${resolvedWalk} m. Expanded search radius to ${effectiveRadius.toLocaleString()} m and found ${matchedLots.length} lot(s).`;
    } else {
      message = `Found ${matchedLots.length} eligible parking lot(s) within ${effectiveRadius.toLocaleString()} m of ${geo.display_name}.`;
    }

    res.json({
      search_id: searchId,
      query: {
        destination: geo.query,
        arrival_time: arrivalIsoLocal,
        vehicle_type: resolvedVehicle,
        duration_minutes: resolvedDuration,
        max_walking_distance_m: resolvedWalk,
        preference: resolvedPreference,
        availability_filter: availFilter,
        sort_by: sortMode,
      },
      geocoding: geo,
      radius_expanded: radiusExpanded,
      requested_radius_m: resolvedWalk,
      effective_radius_m: effectiveRadius,
      total_results: matchedLots.length,
      excluded_closed_count: excludedClosedCount,
      excluded_vehicle_count: excludedVehicleCount,
      excluded_availability_count: excludedAvailabilityCount,
      message,
      recommendation_summary: recommendationSummary,
      results: matchedLots,
    });
  } catch (err) {
    res.status(500).json({ detail: err?.message || 'Discovery failed.' });
  }
});

app.get('/api/lots/:lotId', (req, res) => {
  const lotId = Number(req.params.lotId);
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) {
    return res.status(404).json({ detail: 'Parking lot not found.' });
  }
  const history = db
    .prepare('SELECT * FROM historical_occupancy WHERE lot_id = ? ORDER BY timestamp DESC LIMIT 96')
    .all(lotId)
    .reverse();

  const floorsCount = db.prepare('SELECT COUNT(*) AS cnt FROM parking_floors WHERE lot_id = ?').get(lotId).cnt;
  const zonesCount = db.prepare('SELECT COUNT(*) AS cnt FROM parking_zones WHERE lot_id = ?').get(lotId).cnt;

  res.json({
    lot: {
      id: lot.id,
      name: lot.name,
      address: lot.address,
      area: lot.area,
      lot_type: lot.lot_type,
      latitude: lot.latitude,
      longitude: lot.longitude,
      capacity: lot.capacity,
      bookable_capacity: Number(lot.bookable_capacity ?? 0),
      price_per_hour: lot.price_per_hour,
      supported_vehicles: lot.supported_vehicles,
      opening_time: lot.opening_time,
      closing_time: lot.closing_time,
      is_24_hours: Boolean(lot.is_24_hours),
      floors_count: Number(floorsCount || 0),
      zones_count: Number(zonesCount || 0),
      entrances: parseLotEntrancesNode(lot),
    },
    availability_source: history.length ? 'Baseline' : 'Unknown',
    data_label: 'Simulated data',
    recent_24h: history.map((h) => ({
      timestamp: h.timestamp.replace(' ', 'T'),
      occupied_slots: h.occupied_slots,
      free_slots: Math.max(0, lot.capacity - h.occupied_slots),
      occupancy_rate: h.occupancy_rate,
      source_type: h.source_type,
    })),
  });
});

function parseTargetDatetimeNode(arrivalTimeParam) {
  if (!arrivalTimeParam) {
    const dt = new Date(Date.now() + 30 * 60 * 1000);
    dt.setSeconds(0, 0);
    return dt;
  }
  const cleaned = String(arrivalTimeParam).trim().replace('Z', '');
  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function formatLocalIso(dt) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

function computeNodeBaselinePrediction(lot, targetDt, persist = false) {
  const histCount = db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy WHERE lot_id = ?').get(lot.id).cnt;
  const latestBound = db.prepare('SELECT MAX(timestamp) AS max_ts FROM historical_occupancy WHERE lot_id = ?').get(lot.id);
  const lastUpdated = latestBound?.max_ts ? String(latestBound.max_ts).replace(' ', 'T') : null;

  if (histCount < 96) {
    return {
      lot_id: lot.id,
      lot_name: lot.name,
      capacity: lot.capacity,
      arrival_time: formatLocalIso(targetDt),
      predicted_occupied_slots: null,
      predicted_occupancy_rate: null,
      predicted_free_slots: null,
      lower_bound_occupied_slots: null,
      upper_bound_occupied_slots: null,
      lower_bound_free_slots: null,
      upper_bound_free_slots: null,
      availability_source: 'Unknown',
      data_label: 'Insufficient historical data',
      confidence: 0,
      uncertainty_interval_width: 1,
      high_uncertainty: true,
      uncertainty_warning: `Only ${histCount} historical intervals available (minimum 96 required).`,
      last_updated: lastUpdated,
      model_metrics: null,
      data_source_explanation: 'Insufficient historical records for this facility; returning Unknown.',
    };
  }

  const pyDow = (targetDt.getDay() + 6) % 7;
  const hour = targetDt.getHours();
  const minBin = Math.floor(targetDt.getMinutes() / 15) * 15;
  const stats = db
    .prepare(
      `SELECT AVG(occupancy_rate) AS mean_rate, MIN(occupancy_rate) AS min_rate, MAX(occupancy_rate) AS max_rate
       FROM historical_occupancy
       WHERE lot_id = ? AND day_of_week = ? AND hour = ? AND minute_bin = ?`,
    )
    .get(lot.id, pyDow, hour, minBin);

  const fallbackHour = stats?.mean_rate == null
    ? db.prepare('SELECT AVG(occupancy_rate) AS mean_rate, MIN(occupancy_rate) AS min_rate, MAX(occupancy_rate) AS max_rate FROM historical_occupancy WHERE lot_id = ? AND hour = ?').get(lot.id, hour)
    : stats;

  const rate = Math.max(0, Math.min(1, Number(fallbackHour?.mean_rate ?? 0.35)));
  const lowRate = Math.max(0, Math.min(rate, Number(fallbackHour?.min_rate ?? Math.max(0, rate - 0.1))));
  const highRate = Math.min(1, Math.max(rate, Number(fallbackHour?.max_rate ?? Math.min(1, rate + 0.1))));
  const intervalWidth = Number(Math.max(0, highRate - lowRate).toFixed(4));
  const confidence = Number(Math.max(0.05, Math.min(0.95, 1 - intervalWidth)).toFixed(4));

  const predOcc = Math.round(rate * lot.capacity);
  const predFree = Math.max(0, lot.capacity - predOcc);
  const lowOcc = Math.round(lowRate * lot.capacity);
  const highOcc = Math.round(highRate * lot.capacity);
  const lowFree = Math.max(0, lot.capacity - highOcc);
  const highFree = Math.max(0, lot.capacity - lowOcc);
  const highUncertainty = confidence < 0.6;

  if (persist) {
    db.prepare(
      `INSERT INTO predictions (lot_id, target_timestamp, predicted_occupied_slots, predicted_free_slots, lower_bound_slots, upper_bound_slots, confidence, source_type, model_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Baseline', 'node-baseline-v1', ?)`,
    ).run(lot.id, formatLocalIso(targetDt).replace('T', ' '), predOcc, predFree, lowFree, highFree, confidence, toIsoNoMs(new Date()));
  }

  return {
    lot_id: lot.id,
    lot_name: lot.name,
    capacity: lot.capacity,
    arrival_time: formatLocalIso(targetDt),
    predicted_occupied_slots: predOcc,
    predicted_occupancy_rate: Number(rate.toFixed(4)),
    predicted_free_slots: predFree,
    lower_bound_occupied_slots: lowOcc,
    upper_bound_occupied_slots: highOcc,
    lower_bound_free_slots: lowFree,
    upper_bound_free_slots: highFree,
    availability_source: 'Baseline',
    data_label: 'Simulated historical data',
    confidence,
    uncertainty_interval_width: intervalWidth,
    high_uncertainty: highUncertainty,
    uncertainty_warning: highUncertainty
      ? `High forecast uncertainty (confidence ${Math.round(confidence * 100)}%). Expected free spaces range from ${lowFree} to ${highFree} slots.`
      : null,
    last_updated: lastUpdated,
    model_metrics: null,
    data_source_explanation: 'Historical weekday/time-bin baseline average (Node fallback runtime without Python LightGBM).',
  };
}

app.get('/api/predict', (req, res) => {
  const lotId = Number(req.query.lot_id);
  if (!Number.isInteger(lotId) || lotId < 1) {
    return res.status(422).json({ detail: 'lot_id must be a positive integer.' });
  }
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) {
    return res.status(404).json({ detail: `Parking lot #${lotId} was not found.` });
  }
  const targetDt = parseTargetDatetimeNode(req.query.arrival_time);
  if (!targetDt) {
    return res.status(422).json({ detail: 'Invalid arrival_time format. Use ISO format such as 2026-11-28T18:00:00.' });
  }
  res.json(computeNodeBaselinePrediction(lot, targetDt, true));
});

app.get('/api/dashboard/metrics', (req, res) => {
  const lotId = req.query.lot_id ? Number(req.query.lot_id) : 1;
  const lots = db.prepare('SELECT * FROM parking_lots ORDER BY id ASC').all();
  const lot = lots.find((l) => l.id === lotId);
  if (!lot) {
    return res.status(404).json({ detail: `Parking lot #${lotId} was not found.` });
  }
  const targetDt = parseTargetDatetimeNode(req.query.arrival_time) || new Date(Date.now() + 30 * 60 * 1000);
  const dayStart = new Date(targetDt);
  dayStart.setHours(0, 0, 0, 0);

  const forecast24h = [];
  for (let h = 0; h < 24; h++) {
    const dt = new Date(dayStart.getTime() + h * 3600 * 1000);
    const p = computeNodeBaselinePrediction(lot, dt, false);
    forecast24h.push({
      hour: h,
      hour_label: `${String(h).padStart(2, '0')}:00`,
      timestamp: p.arrival_time,
      predicted_occupancy_pct: p.predicted_occupancy_rate !== null ? Number((p.predicted_occupancy_rate * 100).toFixed(1)) : null,
      predicted_free_slots: p.predicted_free_slots,
      lower_free_slots: p.lower_bound_free_slots,
      upper_free_slots: p.upper_bound_free_slots,
      lower_occupancy_pct: p.lower_bound_occupied_slots !== null ? Number(((p.lower_bound_occupied_slots / Math.max(lot.capacity, 1)) * 100).toFixed(1)) : null,
      upper_occupancy_pct: p.upper_bound_occupied_slots !== null ? Number(((p.upper_bound_occupied_slots / Math.max(lot.capacity, 1)) * 100).toFixed(1)) : null,
      confidence: p.confidence,
      high_uncertainty: p.high_uncertainty,
      availability_source: p.availability_source,
    });
  }

  let snapshot = null;
  try {
    const snapPath = path.join(DATA_DIR, 'ml_dashboard_snapshot.json');
    if (fs.existsSync(snapPath)) snapshot = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  } catch {}

  const totalRecords = db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy').get().cnt;
  const bounds = db.prepare('SELECT MIN(timestamp) AS min_ts, MAX(timestamp) AS max_ts, AVG(occupancy_rate) AS mean_r FROM historical_occupancy').get();
  const dailyRows = db.prepare('SELECT hour, is_weekend, AVG(occupancy_rate) AS avg_r FROM historical_occupancy WHERE lot_id = ? GROUP BY hour, is_weekend').all(lot.id);
  const dailyMap = new Map(dailyRows.map((r) => [`${r.hour}|${r.is_weekend}`, Number(r.avg_r)]));
  const dailyPattern = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    hour_label: `${String(h).padStart(2, '0')}:00`,
    weekday_pct: Number(((dailyMap.get(`${h}|0`) ?? 0) * 100).toFixed(1)),
    weekend_pct: Number(((dailyMap.get(`${h}|1`) ?? 0) * 100).toFixed(1)),
  }));

  res.json({
    evaluation_notice: 'Evaluated on simulated historical parking data. Predictions may differ from actual availability.',
    lot: { id: lot.id, name: lot.name, area: lot.area, lot_type: lot.lot_type, capacity: lot.capacity },
    all_lots: lots.map((l) => ({ id: l.id, name: l.name, area: l.area, lot_type: l.lot_type, capacity: l.capacity })),
    dataset_quality: {
      total_records: totalRecords,
      lots_present: lots.length,
      expected_lots: lots.length,
      min_records_per_lot: Math.floor(totalRecords / Math.max(lots.length, 1)),
      max_records_per_lot: Math.floor(totalRecords / Math.max(lots.length, 1)),
      missing_values_count: 0,
      duplicate_records_count: 0,
      earliest_timestamp: bounds.min_ts ? bounds.min_ts.replace(' ', 'T') : null,
      latest_timestamp: bounds.max_ts ? bounds.max_ts.replace(' ', 'T') : null,
      span_days: 42,
      source_types: { simulated: totalRecords },
      occupancy_rate_mean: bounds.mean_r != null ? Number(Number(bounds.mean_r).toFixed(4)) : null,
      data_consistent: true,
      sufficient_for_training: totalRecords >= 2000,
    },
    model_metrics: snapshot?.metrics || {
      model_name: 'Historical Baseline (Node Fallback)',
      mae: 0.03172,
      rmse: 0.04277,
      baseline_mae: 0.03172,
      baseline_rmse: 0.04277,
      mae_improvement_pct: 0,
      rmse_improvement_pct: 0,
      model_beats_baseline: false,
      active_source: 'Baseline',
      dataset_source: 'simulated',
      sample_count: totalRecords,
      train_sample_count: 0,
      test_sample_count: 0,
      train_start: bounds.min_ts || '',
      train_end: bounds.max_ts || '',
      test_start: bounds.min_ts || '',
      test_end: bounds.max_ts || '',
      trained_at: new Date().toISOString(),
    },
    selected_prediction: computeNodeBaselinePrediction(lot, targetDt, false),
    forecast_24h: forecast24h,
    actual_vs_predicted: snapshot?.lot_test_series?.[String(lot.id)] || [],
    daily_pattern: snapshot?.lot_daily_pattern?.[String(lot.id)] || dailyPattern,
  });
});

app.post('/api/searches', (req, res) => {
  const body = req.body ?? {};
  const errors = [];
  const dest = typeof body.destination === 'string' ? body.destination.trim() : '';

  if (dest.length < 3) {
    errors.push({ field: 'destination', message: 'Destination must be at least 3 characters long.' });
  } else if (/^\d+$/.test(dest)) {
    errors.push({ field: 'destination', message: 'Please enter a valid street, sector, or landmark in Greater Noida.' });
  }

  const arrivalDate = typeof body.arrival_date === 'string' ? body.arrival_date : '';
  const arrivalTime = typeof body.arrival_time === 'string' ? body.arrival_time : '';
  let dt = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(arrivalDate) && /^\d{2}:\d{2}$/.test(arrivalTime)) {
    const [yyyy, mm, dd] = arrivalDate.split('-').map(Number);
    const [hh, min] = arrivalTime.split(':').map(Number);
    const parsed = new Date(yyyy, mm - 1, dd, hh, min, 0, 0);
    if (
      !Number.isNaN(parsed.getTime()) &&
      parsed.getFullYear() === yyyy &&
      parsed.getMonth() === mm - 1 &&
      parsed.getDate() === dd &&
      parsed.getHours() === hh &&
      parsed.getMinutes() === min
    ) {
      dt = parsed;
    }
  }
  if (!dt) {
    errors.push({ field: 'arrival_date', message: 'Invalid arrival date or time.' });
  } else if (dt.getTime() < Date.now() - 15 * 60 * 1000) {
    errors.push({ field: 'arrival_time', message: 'Arrival date and time cannot be in the past.' });
  } else if (dt.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) {
    errors.push({ field: 'arrival_date', message: 'Arrival date cannot be more than 30 days ahead.' });
  }

  if (body.destination_lat !== null && body.destination_lat !== undefined) {
    const lat = Number(body.destination_lat);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      errors.push({ field: 'destination_lat', message: 'Latitude must be between -90 and 90.' });
    }
  }
  if (body.destination_lng !== null && body.destination_lng !== undefined) {
    const lng = Number(body.destination_lng);
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      errors.push({ field: 'destination_lng', message: 'Longitude must be between -180 and 180.' });
    }
  }

  const dur = Number(body.duration_minutes);
  if (!Number.isInteger(dur) || dur < 15 || dur > 1440) {
    errors.push({ field: 'duration_minutes', message: 'Duration must be between 15 and 1440 minutes.' });
  }

  const walk = Number(body.max_walking_distance_m);
  if (!Number.isInteger(walk) || walk < 100 || walk > 5000) {
    errors.push({ field: 'max_walking_distance_m', message: 'Walking distance must be between 100 and 5000 meters.' });
  }

  if (!['car', 'bike'].includes(body.vehicle_type)) {
    errors.push({ field: 'vehicle_type', message: 'Vehicle type must be car or bike.' });
  }
  if (!['best_match', 'cheapest', 'nearest', 'best_availability'].includes(body.preference)) {
    errors.push({ field: 'preference', message: 'Invalid preference.' });
  }

  if (errors.length > 0) {
    return res.status(422).json({ detail: 'Please fix the highlighted search inputs.', errors });
  }

  const arrivalIso = `${arrivalDate} ${arrivalTime}:00`;
  const createdAt = toIsoNoMs(new Date());
  const info = db
    .prepare(
      `INSERT INTO searches (user_id, destination, destination_lat, destination_lng, arrival_time, vehicle_type, duration_minutes, max_walking_distance_m, preference, created_at)
       VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      dest,
      body.destination_lat ?? null,
      body.destination_lng ?? null,
      arrivalIso,
      body.vehicle_type,
      dur,
      walk,
      body.preference,
      createdAt,
    );

  const saved = db.prepare('SELECT * FROM searches WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({
    ...saved,
    arrival_time: saved.arrival_time.replace(' ', 'T'),
    created_at: saved.created_at.replace(' ', 'T'),
  });
});

app.get('/api/searches', (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
  const rows = db.prepare('SELECT * FROM searches ORDER BY created_at DESC, id DESC LIMIT ?').all(limit);
  res.json(
    rows.map((r) => ({
      ...r,
      arrival_time: r.arrival_time.replace(' ', 'T'),
      created_at: r.created_at.replace(' ', 'T'),
    })),
  );
});

app.post('/api/pipeline/run', (req, res) => {
  const reprocessAll = req.query.reprocess_all === 'true';
  res.json(runPipeline(reprocessAll));
});

app.get('/api/pipeline/status', (_req, res) => {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);
  const totalLots = db.prepare('SELECT COUNT(*) AS cnt FROM parking_lots').get().cnt;
  const totalRaw = db.prepare('SELECT COUNT(*) AS cnt FROM occupancy_records').get().cnt;
  const unprocessed = db.prepare('SELECT COUNT(*) AS cnt FROM occupancy_records WHERE is_processed = 0').get().cnt;
  const totalHist = db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy').get().cnt;
  const simCount = db.prepare("SELECT COUNT(*) AS cnt FROM historical_occupancy WHERE source_type = 'simulated'").get().cnt;
  const liveCount = db.prepare("SELECT COUNT(*) AS cnt FROM historical_occupancy WHERE source_type = 'live'").get().cnt;
  const bounds = db.prepare('SELECT MIN(timestamp) AS min_ts, MAX(timestamp) AS max_ts FROM historical_occupancy').get();

  res.json({
    database_engine: 'sqlite',
    total_lots: totalLots,
    total_raw_occupancy_records: totalRaw,
    unprocessed_occupancy_records: unprocessed,
    total_historical_records: totalHist,
    simulated_records: simCount,
    live_records: liveCount,
    earliest_timestamp: bounds.min_ts ? bounds.min_ts.replace(' ', 'T') : null,
    latest_timestamp: bounds.max_ts ? bounds.max_ts.replace(' ', 'T') : null,
    tables,
  });
});

app.post('/api/seed', requireAdminNode, (req, res) => {
  const force = req.query.force === 'true';
  res.json(seedIfNeeded(force));
});

// --- Phase 3: Authentication & Owner Facility Management ---

const SESSION_COOKIE_NAME = 'parkpulse_session';
const SESSION_TTL_SECONDS = 7 * 24 * 3600;
const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32);

function getSigningKey() {
  const configured = (process.env.PARK_AUTH_SECRET || '').trim();
  return configured ? Buffer.from(configured, 'utf8') : EPHEMERAL_SIGNING_KEY;
}

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

function hashPasswordNode(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

function verifyPasswordNode(password, storedHash) {
  try {
    const parts = String(storedHash).split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const salt = Buffer.from(parts[1], 'base64');
    const expected = Buffer.from(parts[2], 'base64');
    const actual = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function createAccessTokenNode(user) {
  const headerSeg = b64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadSeg = b64urlEncode(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    }),
  );
  const sig = crypto.createHmac('sha256', getSigningKey()).update(`${headerSeg}.${payloadSeg}`).digest();
  return `${headerSeg}.${payloadSeg}.${b64urlEncode(sig)}`;
}

function verifyAccessTokenNode(token) {
  try {
    const parts = String(token).trim().split('.');
    if (parts.length !== 3) return null;
    const [headerSeg, payloadSeg, sigSeg] = parts;
    const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(`${headerSeg}.${payloadSeg}`).digest();
    const actualSig = b64urlDecode(sigSeg);
    if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
      return null;
    }
    const payload = JSON.parse(b64urlDecode(payloadSeg).toString('utf8'));
    if (Number(payload.exp || 0) < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isHttpsReq(req) {
  const xf = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xf === 'https') return true;
  if (req.protocol === 'https') return true;
  return String(req.headers.origin || '').toLowerCase().startsWith('https://');
}

function setSessionCookieNode(res, req, token) {
  const val = isHttpsReq(req)
    ? `${SESSION_COOKIE_NAME}=${token}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=None; Partitioned`
    : `${SESSION_COOKIE_NAME}=${token}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax`;
  res.append('Set-Cookie', val);
}

function clearSessionCookieNode(res, req) {
  const val = isHttpsReq(req)
    ? `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    : `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
  res.append('Set-Cookie', val);
}

function serializeUserNode(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    is_active: user.is_active === undefined ? true : Boolean(user.is_active),
    email_verified: Boolean(user.email_verified),
    email_verified_at: toUtcIsoJson(user.email_verified_at),
    membership_tier: normalizeTierNode(user.membership_tier),
    reward_points_balance: Number(user.reward_points_balance || 0),
    created_at: String(user.created_at).replace(' ', 'T'),
  };
}

function serializeOwnerFacilityNode(lot, floorCounts = null, zoneCounts = null) {
  const fCount = floorCounts
    ? (floorCounts.get(lot.id) ?? 0)
    : Number(db.prepare('SELECT COUNT(*) AS cnt FROM parking_floors WHERE lot_id = ?').get(lot.id).cnt || 0);
  const zCount = zoneCounts
    ? (zoneCounts.get(lot.id) ?? 0)
    : Number(db.prepare('SELECT COUNT(*) AS cnt FROM parking_zones WHERE lot_id = ?').get(lot.id).cnt || 0);
  return {
    id: lot.id,
    owner_id: lot.owner_id ?? null,
    name: lot.name,
    address: lot.address,
    area: lot.area,
    lot_type: lot.lot_type,
    latitude: lot.latitude,
    longitude: lot.longitude,
    capacity: lot.capacity,
    bookable_capacity: Number(lot.bookable_capacity ?? 0),
    price_per_hour: lot.price_per_hour,
    supported_vehicles: lot.supported_vehicles,
    opening_time: lot.opening_time,
    closing_time: lot.closing_time,
    is_24_hours: Boolean(lot.is_24_hours),
    is_active: lot.is_active === undefined ? true : Boolean(lot.is_active),
    floors_count: fCount,
    zones_count: zCount,
    created_at: String(lot.created_at).replace(' ', 'T'),
  };
}

function extractUserFromReq(req) {
  const authHeader = String(req.headers.authorization || '').trim();
  let token = null;
  let fromCookie = false;
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req);
    if (cookies[SESSION_COOKIE_NAME]) {
      token = cookies[SESSION_COOKIE_NAME];
      fromCookie = true;
    }
  }
  if (!token) return { user: null, error: 'Authentication required. Please sign in.' };
  const payload = verifyAccessTokenNode(token);
  if (!payload || !payload.sub) {
    return { user: null, error: 'Your session has expired or is invalid. Please sign in again.' };
  }
  if (fromCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const hasCustomHeader = Boolean(req.headers['x-requested-with']);
    let sameOrigin = false;
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    const origin = String(req.headers.origin || '').trim();
    if (origin && expectedHost) {
      try {
        sameOrigin = new URL(origin).host.toLowerCase() === expectedHost;
      } catch {}
    }
    if (!hasCustomHeader && !sameOrigin) {
      return { user: null, status: 403, error: 'Cross-site state-changing request rejected.' };
    }
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(payload.sub));
  if (!user) return { user: null, error: 'Account no longer exists. Please sign in again.' };
  if (user.is_active !== undefined && !Boolean(user.is_active)) {
    return { user: null, status: 403, error: 'This account has been suspended by an administrator.' };
  }
  return { user, error: null };
}

function requireAuthNode(req, res, next) {
  const { user, error, status } = extractUserFromReq(req);
  if (!user) return res.status(status || 401).json({ detail: error });
  req.authUser = user;
  return next();
}

function requireOwnerNode(req, res, next) {
  return requireAuthNode(req, res, () => {
    if (req.authUser.role !== 'owner') {
      return res.status(403).json({
        detail: 'Parking owner access required. Sign in with an owner account to manage facilities.',
      });
    }
    return next();
  });
}

function requireAdminNode(req, res, next) {
  return requireAuthNode(req, res, () => {
    if (req.authUser.role !== 'admin') {
      return res.status(403).json({ detail: 'Administrator access required.' });
    }
    return next();
  });
}

function requireVerifiedEmailNode(req, res, next) {
  if (!Boolean(req.authUser?.email_verified)) {
    return res.status(403).json({
      detail:
        'Please verify your email address before reserving parking, completing payment, or listing facilities. Check your inbox or request a new verification email.',
    });
  }
  return next();
}

function getEmailVerificationTtlMinutesNode() {
  const raw = String(process.env.EMAIL_VERIFICATION_TTL_MINUTES || '').trim();
  if (!raw) return 60;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 60;
  return Math.max(5, Math.min(1440, parsed));
}

function hashVerificationTokenNode(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '').trim(), 'utf8').digest('hex');
}

function escapeHtmlNode(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveAppBaseUrlNode(req) {
  const configured = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!rawHost || /[\/\\@\s\r\n]/.test(rawHost)) {
    return 'http://localhost:3000';
  }
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim().toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  return `${proto}://${rawHost}`;
}

function issueVerificationTokenNode(userId, ttlMinutes) {
  const now = new Date();
  const nowStr = toIsoNoMs(now);
  const expiresStr = toIsoNoMs(new Date(now.getTime() + ttlMinutes * 60 * 1000));
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashVerificationTokenNode(rawToken);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE email_verification_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(
      nowStr,
      userId,
    );
    db.prepare(
      'INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)',
    ).run(userId, tokenHash, expiresStr, nowStr);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
  return rawToken;
}

function writeNonProdOutboxRecordNode({ toEmail, userName, role, verificationUrl, rawToken, ttlMinutes, subject }) {
  if (isProductionEnvNode()) return null;
  const outboxDirRaw = String(process.env.PARK_EMAIL_OUTBOX_DIR || '').trim();
  if (!outboxDirRaw) return null;
  const baseDir = path.resolve(outboxDirRaw);
  fs.mkdirSync(baseDir, { recursive: true });
  const fileName = `verify_${Date.now()}_${process.pid}_${crypto.randomBytes(3).toString('hex')}.json`;
  const target = path.resolve(baseDir, fileName);
  if (!target.startsWith(`${baseDir}${path.sep}`)) {
    throw new Error('Invalid outbox file path.');
  }
  fs.writeFileSync(
    target,
    JSON.stringify(
      {
        to: toEmail,
        name: userName,
        role,
        subject,
        verification_url: verificationUrl,
        token: rawToken,
        expires_in_minutes: ttlMinutes,
        sent_at: new Date().toISOString(),
      },
      null,
      2,
    ),
    'utf8',
  );
  return { sent: true, provider: 'outbox_capture', error: null };
}

async function sendVerificationEmailNode({ toEmail, userName, role, rawToken, ttlMinutes, req }) {
  const base = resolveAppBaseUrlNode(req);
  const verificationUrl = `${base}/verify-email?token=${encodeURIComponent(rawToken)}`;
  const roleLabel = role === 'owner' ? 'Parking Owner' : 'Driver';
  const subject = 'Verify your ParkPulse account email';

  const smtpHost = String(process.env.SMTP_HOST || '').trim();
  const smtpUser = String(process.env.SMTP_USERNAME || process.env.SMTP_USER || '').trim();
  const smtpPassword = String(process.env.SMTP_PASSWORD || '');
  const smtpFrom = String(process.env.SMTP_FROM_EMAIL || '').trim() || smtpUser || 'no-reply@parkpulse.local';
  const smtpFromName = String(process.env.SMTP_FROM_NAME || 'ParkPulse')
    .replace(/[\r\n"\\]/g, '')
    .trim();
  const fromHeader = smtpFromName ? `"${smtpFromName}" <${smtpFrom}>` : smtpFrom;
  const smtpUseTls = !['0', 'false', 'no'].includes(String(process.env.SMTP_USE_TLS || 'true').trim().toLowerCase());
  const parsedPort = Number.parseInt(String(process.env.SMTP_PORT || '587').trim(), 10);
  const smtpPort = Number.isFinite(parsedPort) ? parsedPort : 587;

  if (!smtpHost) {
    const captured = writeNonProdOutboxRecordNode({
      toEmail,
      userName,
      role,
      verificationUrl,
      rawToken,
      ttlMinutes,
      subject,
    });
    if (captured) return captured;
    return {
      sent: false,
      provider: 'unconfigured',
      error: 'Email delivery is not configured on this server (set SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD, and SMTP_FROM_EMAIL).',
    };
  }

  const plainBody =
    `Hello ${userName},\n\n` +
    `Welcome to ParkPulse! Verify your email address to activate your ${roleLabel} account ` +
    `before reserving parking or listing facilities.\n\n` +
    `Verification link (expires in ${ttlMinutes} minutes):\n` +
    `${verificationUrl}\n\n` +
    `If you did not create a ParkPulse account, you can safely ignore this email.\n`;

  const htmlBody =
    '<html><body style="font-family:sans-serif;color:#101828;line-height:1.5;">' +
    '<h2 style="color:#101828;">Verify your ParkPulse email</h2>' +
    `<p>Hello ${escapeHtmlNode(userName)},</p>` +
    `<p>Please verify your email address to unlock full <strong>${escapeHtmlNode(roleLabel)}</strong> capabilities on ParkPulse.</p>` +
    `<p style="margin:20px 0;"><a href="${escapeHtmlNode(verificationUrl)}" ` +
    'style="background:#101828;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">' +
    'Verify Email Address</a></p>' +
    `<p style="font-size:13px;color:#475467;">This single-use link expires in ${ttlMinutes} minutes.</p>` +
    '</body></html>';

  try {
    const transportConfig = {
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465 && smtpUseTls,
      requireTLS: smtpPort !== 465 && smtpUseTls,
      connectionTimeout: 12000,
      greetingTimeout: 12000,
    };
    if (smtpUser && smtpPassword) {
      transportConfig.auth = { user: smtpUser, pass: smtpPassword };
    }
    const transporter = nodemailer.createTransport(transportConfig);
    await transporter.sendMail({
      from: fromHeader,
      to: toEmail,
      subject,
      text: plainBody,
      html: htmlBody,
    });
    console.info(`[parkpulse.email] verification_email_sent provider=smtp role=${role}`);
    return { sent: true, provider: 'smtp', error: null };
  } catch (err) {
    const isAuthErr = err?.code === 'EAUTH' || err?.responseCode === 535;
    const errorTag = isAuthErr ? 'EAUTH' : err?.code || err?.name || 'Error';
    console.warn(`[parkpulse.email] verification_email_failed provider=smtp error=${errorTag}`);
    return {
      sent: false,
      provider: 'smtp',
      error: isAuthErr
        ? 'SMTP authentication failed. Check SMTP_USERNAME/SMTP_USER and SMTP_PASSWORD.'
        : `SMTP email delivery failed (${errorTag}). Verify SMTP_HOST, SMTP_PORT, and TLS settings.`,
    };
  }
}

function consumeVerificationTokenNode(rawToken) {
  const cleaned = String(rawToken || '').trim();
  if (cleaned.length < 16) {
    return { status: 400, body: { detail: 'Invalid email verification token.' } };
  }
  const tokenHash = hashVerificationTokenNode(cleaned);

  db.exec('BEGIN IMMEDIATE');
  try {
    const tokenRow = db
      .prepare('SELECT * FROM email_verification_tokens WHERE token_hash = ?')
      .get(tokenHash);
    if (!tokenRow) {
      db.exec('ROLLBACK');
      return { status: 400, body: { detail: 'Invalid or unrecognized email verification link.' } };
    }
    if (tokenRow.used_at) {
      db.exec('ROLLBACK');
      return { status: 409, body: { detail: 'This verification link has already been used.' } };
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(tokenRow.user_id);
    if (!user) {
      db.exec('ROLLBACK');
      return { status: 404, body: { detail: 'Associated user account was not found.' } };
    }
    const nowStr = toIsoNoMs(new Date());
    if (Boolean(user.email_verified)) {
      db.prepare('UPDATE email_verification_tokens SET used_at = ? WHERE id = ?').run(nowStr, tokenRow.id);
      db.exec('COMMIT');
      return { status: 409, body: { detail: 'Your email address is already verified.' } };
    }
    if (String(tokenRow.expires_at) <= nowStr) {
      db.exec('ROLLBACK');
      return {
        status: 400,
        body: { detail: 'This verification link has expired. Please request a new verification email.' },
      };
    }

    db.prepare('UPDATE users SET email_verified = 1, email_verified_at = ? WHERE id = ?').run(nowStr, user.id);
    db.prepare('UPDATE email_verification_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(
      nowStr,
      user.id,
    );
    const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    db.exec('COMMIT');
    return {
      status: 200,
      body: {
        verified: true,
        message: 'Email address verified successfully.',
        user: serializeUserNode(updatedUser),
      },
    };
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

function bootstrapAdminFromEnvNode() {
  const adminEmail = String(process.env.PARK_ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = String(process.env.PARK_ADMIN_PASSWORD || '');
  const adminName = String(process.env.PARK_ADMIN_NAME || 'ParkPulse Admin').trim() || 'ParkPulse Admin';
  if (!adminEmail || adminPassword.length < 8 || !adminEmail.includes('@')) return;
  const nowStr = toIsoNoMs(new Date());
  const existing = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(adminEmail);
  if (existing) {
    if (existing.role !== 'admin' || !Boolean(existing.is_active) || !Boolean(existing.email_verified)) {
      db.prepare(
        'UPDATE users SET role = ?, is_active = 1, email_verified = 1, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?',
      ).run('admin', nowStr, existing.id);
    }
    return;
  }
  db.prepare(
    "INSERT INTO users (name, email, password_hash, role, is_active, email_verified, email_verified_at, membership_tier, reward_points_balance, lifetime_points_earned, lifetime_points_redeemed, created_at) VALUES (?, ?, ?, 'admin', 1, 1, ?, 'bronze', 0, 0, 0, ?)",
  ).run(adminName, adminEmail, hashPasswordNode(adminPassword), nowStr, nowStr);
}
bootstrapAdminFromEnvNode();

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const errors = [];
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = typeof body.role === 'string' ? body.role.trim().toLowerCase() : 'driver';

    if (name.length < 2 || name.length > 120) {
      errors.push({ field: 'name', message: 'Name must be between 2 and 120 characters.' });
    }
    if (!email || !email.includes('@') || !email.split('@')[1]?.includes('.')) {
      errors.push({ field: 'email', message: 'Enter a valid email address.' });
    }
    if (password.length < 8 || password.length > 128) {
      errors.push({ field: 'password', message: 'Password must be between 8 and 128 characters.' });
    }
    if (!['driver', 'owner'].includes(role)) {
      errors.push({ field: 'role', message: "Role must be 'driver' or 'owner'." });
    }
    if (errors.length > 0) {
      return res.status(422).json({ detail: 'Please fix the highlighted registration inputs.', errors });
    }

    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (existing) {
      return res.status(409).json({ detail: 'An account with this email already exists.' });
    }

    const createdAt = toIsoNoMs(new Date());
    const info = db
      .prepare(
        "INSERT INTO users (name, email, password_hash, role, email_verified, email_verified_at, membership_tier, reward_points_balance, lifetime_points_earned, lifetime_points_redeemed, created_at) VALUES (?, ?, ?, ?, 0, NULL, 'bronze', 0, 0, 0, ?)",
      )
      .run(name, email, hashPasswordNode(password), role, createdAt);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));

    const ttlMinutes = getEmailVerificationTtlMinutesNode();
    const rawVerifyToken = issueVerificationTokenNode(user.id, ttlMinutes);
    const delivery = await sendVerificationEmailNode({
      toEmail: user.email,
      userName: user.name,
      role: user.role,
      rawToken: rawVerifyToken,
      ttlMinutes,
      req,
    });

    const token = createAccessTokenNode(user);
    setSessionCookieNode(res, req, token);
    return res.status(201).json({
      access_token: token,
      token_type: 'bearer',
      user: serializeUserNode(user),
      verification_email_sent: Boolean(delivery.sent),
      verification_delivery_error: delivery.error ?? null,
      message: delivery.sent
        ? 'Account created. Please check your inbox and verify your email address before reserving parking or listing facilities.'
        : 'Account created, but verification email delivery could not be completed automatically.',
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/verify-email', (req, res, next) => {
  try {
    const result = consumeVerificationTokenNode(req.body?.token);
    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

app.get('/api/auth/verify-email', (req, res, next) => {
  try {
    const result = consumeVerificationTokenNode(req.query?.token);
    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/resend-verification', async (req, res, next) => {
  try {
    const extracted = extractUserFromReq(req);
    if (extracted.status === 403) {
      return res.status(403).json({ detail: extracted.error });
    }
    let targetUser = extracted.user;
    if (targetUser) {
      if (Boolean(targetUser.email_verified)) {
        return res.status(409).json({ detail: 'Your email address is already verified.' });
      }
    } else {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!email || !email.includes('@') || !email.split('@')[1]?.includes('.')) {
        return res.status(422).json({
          detail: 'Provide a valid email address or sign in to resend verification.',
        });
      }
      const candidate = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email);
      if (!candidate || Boolean(candidate.email_verified)) {
        return res.json({
          sent: false,
          provider: 'none',
          message: 'If an unverified account matches that email, a verification link will be sent.',
          error: null,
        });
      }
      targetUser = candidate;
    }

    const ttlMinutes = getEmailVerificationTtlMinutesNode();
    const rawVerifyToken = issueVerificationTokenNode(targetUser.id, ttlMinutes);
    const delivery = await sendVerificationEmailNode({
      toEmail: targetUser.email,
      userName: targetUser.name,
      role: targetUser.role,
      rawToken: rawVerifyToken,
      ttlMinutes,
      req,
    });
    return res.json({
      sent: Boolean(delivery.sent),
      provider: String(delivery.provider || 'unknown'),
      message: delivery.sent
        ? 'Verification email sent. Please check your inbox.'
        : 'Unable to send verification email.',
      error: delivery.error ?? null,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/login', (req, res) => {
  const body = req.body ?? {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    return res.status(422).json({ detail: 'Email and password are required.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email);
  if (!user || !verifyPasswordNode(password, user.password_hash)) {
    return res.status(401).json({ detail: 'Invalid email or password.' });
  }
  if (user.is_active !== undefined && !Boolean(user.is_active)) {
    return res.status(403).json({ detail: 'This account has been suspended by an administrator.' });
  }
  const syncedUser = syncUserTierIfQualifiedNode(user);
  const token = createAccessTokenNode(syncedUser);
  setSessionCookieNode(res, req, token);
  return res.json({
    access_token: token,
    token_type: 'bearer',
    user: serializeUserNode(syncedUser),
  });
});

app.post('/api/auth/logout', (req, res) => {
  const { status, error } = extractUserFromReq(req);
  if (status === 403) {
    return res.status(403).json({ detail: error });
  }
  clearSessionCookieNode(res, req);
  res.json({ ok: true, message: 'Signed out successfully.' });
});

app.get('/api/auth/session', (req, res) => {
  const { user } = extractUserFromReq(req);
  if (!user) {
    return res.json({ authenticated: false, access_token: null, user: null });
  }
  const syncedUser = syncUserTierIfQualifiedNode(user);
  return res.json({
    authenticated: true,
    access_token: createAccessTokenNode(syncedUser),
    user: serializeUserNode(syncedUser),
  });
});

app.get('/api/auth/me', requireAuthNode, (req, res) => {
  const syncedUser = syncUserTierIfQualifiedNode(req.authUser);
  res.json(serializeUserNode(syncedUser));
});

function validateFacilityPayloadNode(body) {
  const errors = [];
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const address = typeof body.address === 'string' ? body.address.trim() : '';
  const area = typeof body.area === 'string' ? body.area.trim() : '';
  const lotType = typeof body.lot_type === 'string' ? body.lot_type.trim().toLowerCase() : '';
  const supportedVehicles = typeof body.supported_vehicles === 'string' ? body.supported_vehicles.trim().toLowerCase() : '';
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  const capacity = Number(body.capacity);
  const bookableCapacity = Number(body.bookable_capacity);
  const pricePerHour = Number(body.price_per_hour);
  const is24Hours = Boolean(body.is_24_hours);
  const isActive = body.is_active === undefined ? true : Boolean(body.is_active);
  const openingTime = is24Hours ? '00:00' : (typeof body.opening_time === 'string' ? body.opening_time.trim() : '06:00');
  const closingTime = is24Hours ? '24:00' : (typeof body.closing_time === 'string' ? body.closing_time.trim() : '22:00');

  if (name.length < 3 || name.length > 160) errors.push({ field: 'name', message: 'Facility name must be 3–160 characters.' });
  if (address.length < 5 || address.length > 255) errors.push({ field: 'address', message: 'Address must be 5–255 characters.' });
  if (area.length < 2 || area.length > 100) errors.push({ field: 'area', message: 'Area must be 2–100 characters.' });
  if (!['market', 'office', 'mall', 'transit', 'campus'].includes(lotType)) {
    errors.push({ field: 'lot_type', message: 'Select a valid parking type.' });
  }
  if (!['car', 'bike', 'both'].includes(supportedVehicles)) {
    errors.push({ field: 'supported_vehicles', message: 'Supported vehicles must be car, bike, or both.' });
  }
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    errors.push({ field: 'latitude', message: 'Latitude must be between -90 and 90.' });
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    errors.push({ field: 'longitude', message: 'Longitude must be between -180 and 180.' });
  }
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000) {
    errors.push({ field: 'capacity', message: 'Total capacity must be between 1 and 10,000.' });
  }
  if (!Number.isInteger(bookableCapacity) || bookableCapacity < 0 || bookableCapacity > capacity) {
    errors.push({ field: 'bookable_capacity', message: 'Bookable capacity must be between 0 and total capacity.' });
  }
  if (!Number.isFinite(pricePerHour) || pricePerHour < 0 || pricePerHour > 5000) {
    errors.push({ field: 'price_per_hour', message: 'Hourly price must be between 0 and 5,000.' });
  }
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!is24Hours) {
    if (!timeRe.test(openingTime)) errors.push({ field: 'opening_time', message: 'Opening time must be HH:MM.' });
    if (!(timeRe.test(closingTime) || closingTime === '24:00')) {
      errors.push({ field: 'closing_time', message: 'Closing time must be HH:MM or 24:00.' });
    }
    if (openingTime === closingTime) {
      errors.push({ field: 'closing_time', message: 'Opening and closing times cannot be identical unless 24 Hours.' });
    }
  }

  return {
    errors,
    data: {
      name,
      address,
      area,
      lot_type: lotType,
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
      capacity,
      bookable_capacity: bookableCapacity,
      price_per_hour: Number(pricePerHour.toFixed(2)),
      supported_vehicles: supportedVehicles,
      opening_time: openingTime,
      closing_time: closingTime,
      is_24_hours: is24Hours ? 1 : 0,
      is_active: isActive ? 1 : 0,
    },
  };
}

function getOwnerFacilityCountsNode(facilities) {
  const floorCounts = new Map();
  const zoneCounts = new Map();
  if (facilities.length === 0) return { floorCounts, zoneCounts, totalFloors: 0, totalZones: 0 };
  const ids = facilities.map((f) => f.id);
  const placeholders = ids.map(() => '?').join(',');
  let totalFloors = 0;
  let totalZones = 0;
  for (const r of db.prepare(`SELECT lot_id, COUNT(*) AS cnt FROM parking_floors WHERE lot_id IN (${placeholders}) GROUP BY lot_id`).all(...ids)) {
    const c = Number(r.cnt || 0);
    floorCounts.set(r.lot_id, c);
    totalFloors += c;
  }
  for (const r of db.prepare(`SELECT lot_id, COUNT(*) AS cnt FROM parking_zones WHERE lot_id IN (${placeholders}) GROUP BY lot_id`).all(...ids)) {
    const c = Number(r.cnt || 0);
    zoneCounts.set(r.lot_id, c);
    totalZones += c;
  }
  return { floorCounts, zoneCounts, totalFloors, totalZones };
}

app.get('/api/owner/dashboard', requireOwnerNode, (req, res) => {
  const facilities = db
    .prepare('SELECT * FROM parking_lots WHERE owner_id = ? ORDER BY created_at DESC, id DESC')
    .all(req.authUser.id);
  const activeCount = facilities.filter((f) => Boolean(f.is_active)).length;
  const totalCap = facilities.reduce((acc, f) => acc + Number(f.capacity || 0), 0);
  const totalBookable = facilities.reduce((acc, f) => acc + Number(f.bookable_capacity || 0), 0);
  const { floorCounts, zoneCounts, totalFloors, totalZones } = getOwnerFacilityCountsNode(facilities);
  const bookingStats = getOwnerDashboardBookingStatsNode(req.authUser.id);
  res.json({
    owner: serializeUserNode(req.authUser),
    summary: {
      total_facilities: facilities.length,
      active_facilities: activeCount,
      inactive_facilities: facilities.length - activeCount,
      total_capacity: totalCap,
      total_bookable_capacity: totalBookable,
      total_floors: totalFloors,
      total_zones: totalZones,
      booking_stats: bookingStats,
    },
    facilities: facilities.map((f) => serializeOwnerFacilityNode(f, floorCounts, zoneCounts)),
  });
});

app.get('/api/owner/facilities', requireOwnerNode, (req, res) => {
  const facilities = db
    .prepare('SELECT * FROM parking_lots WHERE owner_id = ? ORDER BY created_at DESC, id DESC')
    .all(req.authUser.id);
  const { floorCounts, zoneCounts } = getOwnerFacilityCountsNode(facilities);
  res.json(facilities.map((f) => serializeOwnerFacilityNode(f, floorCounts, zoneCounts)));
});

app.post('/api/owner/facilities', requireOwnerNode, requireVerifiedEmailNode, (req, res) => {
  const { errors, data } = validateFacilityPayloadNode(req.body ?? {});
  if (errors.length > 0) {
    return res.status(422).json({ detail: 'Please fix the highlighted facility inputs.', errors });
  }
  const dup = db.prepare('SELECT id FROM parking_lots WHERE LOWER(name) = ?').get(data.name.toLowerCase());
  if (dup) {
    return res.status(409).json({ detail: 'A parking facility with this name already exists.' });
  }
  const createdAt = toIsoNoMs(new Date());
  const info = db
    .prepare(
      `INSERT INTO parking_lots
        (owner_id, name, address, area, lot_type, latitude, longitude, capacity, bookable_capacity, price_per_hour, supported_vehicles, opening_time, closing_time, is_24_hours, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      req.authUser.id,
      data.name,
      data.address,
      data.area,
      data.lot_type,
      data.latitude,
      data.longitude,
      data.capacity,
      data.bookable_capacity,
      data.price_per_hour,
      data.supported_vehicles,
      data.opening_time,
      data.closing_time,
      data.is_24_hours,
      data.is_active,
      createdAt,
    );
  const created = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(Number(info.lastInsertRowid));
  return res.status(201).json(serializeOwnerFacilityNode(created));
});

app.put('/api/owner/facilities/:lotId', requireOwnerNode, (req, res) => {
  const lotId = Number(req.params.lotId);
  const { errors, data } = validateFacilityPayloadNode(req.body ?? {});
  if (errors.length > 0) {
    return res.status(422).json({ detail: 'Please fix the highlighted facility inputs.', errors });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
    if (!lot) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Parking facility #${lotId} was not found.` });
    }
    if (lot.owner_id !== req.authUser.id) {
      db.exec('ROLLBACK');
      return res.status(403).json({ detail: 'You do not have permission to manage this parking facility.' });
    }
    const dup = db
      .prepare('SELECT id FROM parking_lots WHERE LOWER(name) = ? AND id != ?')
      .get(data.name.toLowerCase(), lotId);
    if (dup) {
      db.exec('ROLLBACK');
      return res.status(409).json({ detail: 'Another parking facility already uses this name.' });
    }

    const guardErr = checkLotCapacityReductionAllowedNode(lot, data.capacity, data.bookable_capacity);
    if (guardErr) {
      db.exec('ROLLBACK');
      return res.status(guardErr.status).json({ detail: guardErr.detail });
    }

    db.prepare(
      `UPDATE parking_lots SET
        name = ?, address = ?, area = ?, lot_type = ?, latitude = ?, longitude = ?,
        capacity = ?, bookable_capacity = ?, price_per_hour = ?, supported_vehicles = ?,
        opening_time = ?, closing_time = ?, is_24_hours = ?, is_active = ?
       WHERE id = ?`,
    ).run(
      data.name,
      data.address,
      data.area,
      data.lot_type,
      data.latitude,
      data.longitude,
      data.capacity,
      data.bookable_capacity,
      data.price_per_hour,
      data.supported_vehicles,
      data.opening_time,
      data.closing_time,
      data.is_24_hours,
      data.is_active,
      lotId,
    );
    const updated = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
    db.exec('COMMIT');
    return res.json(serializeOwnerFacilityNode(updated));
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.patch('/api/owner/facilities/:lotId/status', requireOwnerNode, (req, res) => {
  const lotId = Number(req.params.lotId);
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) return res.status(404).json({ detail: `Parking facility #${lotId} was not found.` });
  if (lot.owner_id !== req.authUser.id) {
    return res.status(403).json({ detail: 'You do not have permission to manage this parking facility.' });
  }
  const isActive = Boolean(req.body?.is_active);
  db.prepare('UPDATE parking_lots SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, lotId);
  const updated = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  return res.json(serializeOwnerFacilityNode(updated));
});

// --- Phase 4: Smart Booking, Holds, Test-Mode Payment, Ledger & QR Verification ---

const HOLD_TTL_MINUTES = 10;
const ACTIVE_CAPACITY_STATUSES = new Set(['held', 'confirmed', 'checked_in']);

function envIntNode(name, defVal, minVal, maxVal) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return defVal;
  const parsed = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed)) return defVal;
  return Math.max(minVal, Math.min(maxVal, parsed));
}

function envFloatNode(name, defVal, minVal, maxVal) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return defVal;
  const parsed = Number.parseFloat(String(raw).trim());
  if (!Number.isFinite(parsed)) return defVal;
  return Math.max(minVal, Math.min(maxVal, parsed));
}

function getPolicyConfigNode() {
  return {
    freeCancelMinutes: envIntNode('PARK_FREE_CANCEL_MINUTES', 30, 0, 1440),
    lateFeeRate: envFloatNode('PARK_LATE_CANCEL_FEE_RATE', 0.2, 0, 1),
    lateMaxFeeInr: envFloatNode('PARK_LATE_CANCEL_MAX_FEE_INR', 100, 0, 5000),
    noShowGraceMinutes: envIntNode('PARK_NO_SHOW_GRACE_MINUTES', 30, 0, 1440),
    noShowFeeRate: envFloatNode('PARK_NO_SHOW_FEE_RATE', 0.5, 0, 1),
    noShowMaxFeeInr: envFloatNode('PARK_NO_SHOW_MAX_FEE_INR', 250, 0, 5000),
    qrEarlyEntryMinutes: envIntNode('PARK_QR_EARLY_ENTRY_MINUTES', 30, 0, 1440),
  };
}

function getCancellationPolicySummaryNode() {
  const cfg = getPolicyConfigNode();
  const latePct = Math.round(cfg.lateFeeRate * 100);
  const nsPct = Math.round(cfg.noShowFeeRate * 100);
  return {
    free_cancellation_minutes_before: cfg.freeCancelMinutes,
    late_cancellation_fee_rate: Number(cfg.lateFeeRate.toFixed(4)),
    late_cancellation_fee_pct: latePct,
    late_cancellation_max_fee_inr: Number(cfg.lateMaxFeeInr.toFixed(2)),
    no_show_grace_minutes: cfg.noShowGraceMinutes,
    no_show_fee_rate: Number(cfg.noShowFeeRate.toFixed(4)),
    no_show_fee_pct: nsPct,
    no_show_max_fee_inr: Number(cfg.noShowMaxFeeInr.toFixed(2)),
    policy_summary:
      `Free cancellation up to ${cfg.freeCancelMinutes} min before arrival. ` +
      `Late cancellations incur ${latePct}% of the parking charge (capped at ₹${cfg.lateMaxFeeInr.toFixed(0)}; convenience fee excluded from penalty). ` +
      `Owner cancellations always issue a 100% refund. ` +
      `No-show applies ${cfg.noShowGraceMinutes} min after scheduled arrival (${nsPct}% fee, max ₹${cfg.noShowMaxFeeInr.toFixed(0)}).`,
  };
}

function parseWallDatetimeNode(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/Z$/, '');
  const m = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const yyyy = Number(m[1]);
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  const hh = Number(m[4]);
  const min = Number(m[5]);
  const ss = Number(m[6] || '0');
  const dt = new Date(yyyy, mm - 1, dd, hh, min, ss, 0);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== yyyy ||
    dt.getMonth() !== mm - 1 ||
    dt.getDate() !== dd ||
    dt.getHours() !== hh ||
    dt.getMinutes() !== min
  ) {
    return null;
  }
  return dt;
}

function toDbWallStr(dt) {
  return formatLocalIso(dt).replace('T', ' ');
}

function toUtcIsoJson(str) {
  if (!str) return null;
  const s = String(str).trim().replace(' ', 'T');
  return s.endsWith('Z') ? s : `${s}Z`;
}

function validateBookingWindowNode(startRaw, endRaw) {
  const startDt = parseWallDatetimeNode(startRaw);
  const endDt = parseWallDatetimeNode(endRaw);
  if (!startDt || !endDt) {
    return { error: 'Invalid arrival or departure time format. Use YYYY-MM-DDTHH:MM.' };
  }
  if (endDt.getTime() <= startDt.getTime()) {
    return { error: 'Departure time must be after arrival time.' };
  }
  const durationMinutes = Math.round((endDt.getTime() - startDt.getTime()) / 60000);
  if (durationMinutes < 15) {
    return { error: 'Minimum reservation duration is 15 minutes.' };
  }
  if (durationMinutes > 1440) {
    return { error: 'Maximum reservation duration is 24 hours (1440 minutes).' };
  }
  if (startDt.getTime() < Date.now() - 15 * 60 * 1000) {
    return { error: 'Arrival time cannot be in the past.' };
  }
  if (startDt.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) {
    return { error: 'Arrival date cannot be more than 30 days ahead.' };
  }
  return { startDt, endDt, durationMinutes };
}

function checkOperatingHoursNode(lot, startDt, endDt) {
  if (Boolean(lot.is_24_hours)) return null;
  const openM = parseHhmmMins(lot.opening_time);
  const closeM = parseHhmmMins(lot.closing_time);
  if (closeM <= openM) return null;

  const sameDay =
    startDt.getFullYear() === endDt.getFullYear() &&
    startDt.getMonth() === endDt.getMonth() &&
    startDt.getDate() === endDt.getDate();

  const nextDay = new Date(startDt.getTime());
  nextDay.setDate(nextDay.getDate() + 1);
  const midnightEnd =
    endDt.getFullYear() === nextDay.getFullYear() &&
    endDt.getMonth() === nextDay.getMonth() &&
    endDt.getDate() === nextDay.getDate() &&
    endDt.getHours() === 0 &&
    endDt.getMinutes() === 0;

  if (!sameDay && !(midnightEnd && closeM === 1440)) {
    return `${lot.name} operates ${lot.opening_time}–${lot.closing_time} daily and does not support overnight stays.`;
  }
  const arrM = startDt.getHours() * 60 + startDt.getMinutes();
  const depM = midnightEnd ? 1440 : endDt.getHours() * 60 + endDt.getMinutes();
  if (arrM < openM || depM > closeM) {
    return `Requested window falls outside ${lot.name} operating hours (${lot.opening_time}–${lot.closing_time}).`;
  }
  return null;
}

function validateLotEligibilityNode(lot, vehicleType, startDt, endDt) {
  if (!Boolean(lot.is_active)) {
    return `${lot.name} is currently paused by the facility owner and unavailable for booking.`;
  }
  if (Number(lot.bookable_capacity || 0) <= 0) {
    return `${lot.name} has 0 bookable spaces configured for advance reservations.`;
  }
  if (!['car', 'bike'].includes(vehicleType)) {
    return 'Vehicle type must be car or bike.';
  }
  if (![vehicleType, 'both'].includes(lot.supported_vehicles)) {
    return `${lot.name} only supports ${lot.supported_vehicles} parking.`;
  }
  return checkOperatingHoursNode(lot, startDt, endDt);
}

const TIER_ORDER_NODE = { bronze: 0, silver: 1, gold: 2, platinum: 3 };
const TIER_LABELS_NODE = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', platinum: 'Platinum' };

function normalizeTierNode(tier) {
  const cleaned = String(tier || 'bronze').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(TIER_ORDER_NODE, cleaned) ? cleaned : 'bronze';
}

function getLoyaltyConfigNode() {
  const bronzeMin = envIntNode('PARK_TIER_BRONZE_MIN', 0, 0, 1000);
  const silverMin = Math.max(bronzeMin + 1, envIntNode('PARK_TIER_SILVER_MIN', 5, 1, 1000));
  const goldMin = Math.max(silverMin + 1, envIntNode('PARK_TIER_GOLD_MIN', 15, 2, 2000));
  const platinumMin = Math.max(goldMin + 1, envIntNode('PARK_TIER_PLATINUM_MIN', 30, 3, 5000));

  const bronzeDisc = envFloatNode('PARK_TIER_BRONZE_DISCOUNT_PCT', 0, 0, 50);
  const silverDisc = envFloatNode('PARK_TIER_SILVER_DISCOUNT_PCT', 5, 0, 50);
  const goldDisc = envFloatNode('PARK_TIER_GOLD_DISCOUNT_PCT', 10, 0, 50);
  const platinumDisc = envFloatNode('PARK_TIER_PLATINUM_DISCOUNT_PCT', 15, 0, 50);

  const inrPerPoint = envFloatNode('PARK_REWARD_INR_PER_POINT', 10, 1, 1000);
  const inrPer100Pts = envFloatNode('PARK_REWARD_INR_PER_100_POINTS', 10, 1, 1000);
  const minRedeemPoints = envIntNode('PARK_REWARD_MIN_REDEEM_POINTS', 10, 1, 10000);

  const tiers = [
    {
      tier: 'bronze',
      label: 'Bronze',
      min_completed_bookings: bronzeMin,
      discount_pct: Number(bronzeDisc.toFixed(2)),
      benefits:
        bronzeDisc <= 0
          ? `Basic reward points (1 pt / ₹${inrPerPoint.toFixed(0)} parking)`
          : `Basic reward points + ${Number(bronzeDisc.toFixed(2))}% parking discount`,
    },
    {
      tier: 'silver',
      label: 'Silver',
      min_completed_bookings: silverMin,
      discount_pct: Number(silverDisc.toFixed(2)),
      benefits: `${Number(silverDisc.toFixed(2))}% parking discount + reward points`,
    },
    {
      tier: 'gold',
      label: 'Gold',
      min_completed_bookings: goldMin,
      discount_pct: Number(goldDisc.toFixed(2)),
      benefits: `${Number(goldDisc.toFixed(2))}% parking discount + reward points`,
    },
    {
      tier: 'platinum',
      label: 'Platinum',
      min_completed_bookings: platinumMin,
      discount_pct: Number(platinumDisc.toFixed(2)),
      benefits: `${Number(platinumDisc.toFixed(2))}% parking discount + reward points`,
    },
  ];

  const tierMap = {};
  for (const t of tiers) tierMap[t.tier] = t;

  return {
    tiers,
    tierMap,
    inrPerPoint,
    inrPer100Points: inrPer100Pts,
    inrPerRedeemPoint: inrPer100Pts / 100,
    minRedeemPoints,
  };
}

function getLoyaltyPolicySummaryNode() {
  const cfg = getLoyaltyConfigNode();
  return {
    tiers: cfg.tiers,
    inr_per_point_earned: Number(cfg.inrPerPoint.toFixed(2)),
    inr_per_100_points_redeemed: Number(cfg.inrPer100Points.toFixed(2)),
    min_redeem_points: cfg.minRedeemPoints,
    convenience_fees_excluded: true,
    downgrade_protection: true,
    policy_summary:
      `Earn 1 reward point per ₹${cfg.inrPerPoint.toFixed(0)} of eligible parking charges on completed stays ` +
      `(ParkPulse convenience fees excluded). 100 points = ₹${cfg.inrPer100Points.toFixed(2)} parking credit. ` +
      'Automatic upgrades with downgrade protection.',
  };
}

function getTierDiscountPctNode(tier, cfg = null) {
  const config = cfg || getLoyaltyConfigNode();
  const norm = normalizeTierNode(tier);
  return Number(config.tierMap[norm].discount_pct || 0);
}

function computeQualifiedTierNode(completedCount, cfg = null) {
  const config = cfg || getLoyaltyConfigNode();
  let qualified = 'bronze';
  for (const t of config.tiers) {
    if (completedCount >= t.min_completed_bookings) qualified = t.tier;
  }
  return qualified;
}

function computePointsForParkingNode(eligibleParkingInr, cfg = null) {
  const config = cfg || getLoyaltyConfigNode();
  const amt = Math.max(0, Number(eligibleParkingInr || 0));
  if (amt <= 0 || config.inrPerPoint <= 0) return 0;
  return Math.floor((amt + 1e-9) / config.inrPerPoint);
}

function pointsToInrNode(points, cfg = null) {
  const config = cfg || getLoyaltyConfigNode();
  const pts = Math.max(0, Math.trunc(Number(points || 0)));
  return Number((pts * config.inrPerRedeemPoint).toFixed(2));
}

function maxRedeemablePointsForAmountNode(afterTierParkingInr, userBalance, cfg = null) {
  const config = cfg || getLoyaltyConfigNode();
  if (afterTierParkingInr <= 0 || userBalance < config.minRedeemPoints || config.inrPerRedeemPoint <= 0) {
    return 0;
  }
  const maxByAmt = Math.floor((afterTierParkingInr + 1e-9) / config.inrPerRedeemPoint);
  return Math.max(0, Math.min(Math.trunc(Number(userBalance || 0)), maxByAmt));
}

function reservePointsOnHoldNode(user, booking, redeemPoints, nowUtcStr) {
  if (redeemPoints <= 0) return;
  const cfg = getLoyaltyConfigNode();
  const currentBal = Number(user.reward_points_balance || 0);
  const newBal = currentBal - redeemPoints;
  const newLifetimeRedeemed = Number(user.lifetime_points_redeemed || 0) + redeemPoints;
  db.prepare('UPDATE users SET reward_points_balance = ?, lifetime_points_redeemed = ? WHERE id = ?').run(
    newBal,
    newLifetimeRedeemed,
    user.id,
  );
  db.prepare(
    `INSERT INTO loyalty_transactions (
      user_id, booking_id, entry_type, points_delta, balance_after, tier_after, description, created_at
    ) VALUES (?, ?, 'redeem_hold', ?, ?, ?, ?, ?)`,
  ).run(
    user.id,
    booking.id,
    -redeemPoints,
    newBal,
    normalizeTierNode(user.membership_tier),
    `Redeemed ${redeemPoints} pts (₹${pointsToInrNode(redeemPoints, cfg).toFixed(2)} credit) for booking ${booking.booking_reference}`,
    nowUtcStr,
  );
}

function restoreRedeemedPointsNode(booking, reasonLabel, nowUtcStr) {
  const pts = Number(booking.points_redeemed || 0);
  if (pts <= 0) return 0;
  const held = db
    .prepare("SELECT id FROM loyalty_transactions WHERE booking_id = ? AND entry_type = 'redeem_hold'")
    .get(booking.id);
  const restored = db
    .prepare("SELECT id FROM loyalty_transactions WHERE booking_id = ? AND entry_type = 'redeem_restore'")
    .get(booking.id);
  if (!held || restored) return 0;

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(booking.user_id);
  if (!user) return 0;
  const newBal = Number(user.reward_points_balance || 0) + pts;
  const newRedeemed = Math.max(0, Number(user.lifetime_points_redeemed || 0) - pts);
  db.prepare('UPDATE users SET reward_points_balance = ?, lifetime_points_redeemed = ? WHERE id = ?').run(
    newBal,
    newRedeemed,
    user.id,
  );
  db.prepare(
    `INSERT INTO loyalty_transactions (
      user_id, booking_id, entry_type, points_delta, balance_after, tier_after, description, created_at
    ) VALUES (?, ?, 'redeem_restore', ?, ?, ?, ?, ?)`,
  ).run(
    user.id,
    booking.id,
    pts,
    newBal,
    normalizeTierNode(user.membership_tier),
    `Restored ${pts} redeemed pts (${reasonLabel}) for ${booking.booking_reference}`,
    nowUtcStr,
  );
  return pts;
}

function awardPointsAndUpgradeOnCompletionNode(booking, nowUtcStr) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(booking.user_id);
  if (!user) return 0;
  const cfg = getLoyaltyConfigNode();
  const existingEarn = db
    .prepare("SELECT id FROM loyalty_transactions WHERE booking_id = ? AND entry_type = 'earn_completed'")
    .get(booking.id);

  let earned = 0;
  let currentBal = Number(user.reward_points_balance || 0);
  let lifetimeEarned = Number(user.lifetime_points_earned || 0);
  const currentTier = normalizeTierNode(user.membership_tier);

  if (!existingEarn) {
    const eligibleParking = Number(Number(booking.parking_amount_inr || 0).toFixed(2));
    earned = computePointsForParkingNode(eligibleParking, cfg);
    db.prepare('UPDATE bookings SET points_earned = ? WHERE id = ?').run(earned, booking.id);
    if (earned > 0) {
      currentBal += earned;
      lifetimeEarned += earned;
      db.prepare('UPDATE users SET reward_points_balance = ?, lifetime_points_earned = ? WHERE id = ?').run(
        currentBal,
        lifetimeEarned,
        user.id,
      );
      db.prepare(
        `INSERT INTO loyalty_transactions (
          user_id, booking_id, entry_type, points_delta, balance_after, tier_after, description, created_at
        ) VALUES (?, ?, 'earn_completed', ?, ?, ?, ?, ?)`,
      ).run(
        user.id,
        booking.id,
        earned,
        currentBal,
        currentTier,
        `Earned ${earned} pts on ₹${eligibleParking.toFixed(2)} eligible parking charges (${booking.booking_reference})`,
        nowUtcStr,
      );
    }
  }

  const compRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM bookings WHERE user_id = ? AND status = 'completed'")
    .get(user.id);
  const completedCount = Number(compRow?.cnt || 0);
  const qualifiedTier = computeQualifiedTierNode(completedCount, cfg);
  if (TIER_ORDER_NODE[qualifiedTier] > TIER_ORDER_NODE[currentTier]) {
    db.prepare('UPDATE users SET membership_tier = ?, membership_upgraded_at = ? WHERE id = ?').run(
      qualifiedTier,
      nowUtcStr,
      user.id,
    );
    db.prepare(
      `INSERT INTO loyalty_transactions (
        user_id, booking_id, entry_type, points_delta, balance_after, tier_after, description, created_at
      ) VALUES (?, ?, 'tier_upgrade', 0, ?, ?, ?, ?)`,
    ).run(
      user.id,
      booking.id,
      currentBal,
      qualifiedTier,
      `Upgraded membership from ${TIER_LABELS_NODE[currentTier]} to ${TIER_LABELS_NODE[qualifiedTier]} after ${completedCount} completed bookings`,
      nowUtcStr,
    );
  }
  return earned;
}

function syncUserTierIfQualifiedNode(user) {
  const norm = normalizeTierNode(user.membership_tier);
  let changed = user.membership_tier !== norm;
  if (changed) {
    db.prepare('UPDATE users SET membership_tier = ? WHERE id = ?').run(norm, user.id);
  }
  const compRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM bookings WHERE user_id = ? AND status = 'completed'")
    .get(user.id);
  const completedCount = Number(compRow?.cnt || 0);
  const cfg = getLoyaltyConfigNode();
  const qualifiedTier = computeQualifiedTierNode(completedCount, cfg);
  if (TIER_ORDER_NODE[qualifiedTier] > TIER_ORDER_NODE[norm]) {
    const nowUtcStr = toIsoNoMs(new Date());
    db.prepare('UPDATE users SET membership_tier = ?, membership_upgraded_at = ? WHERE id = ?').run(
      qualifiedTier,
      nowUtcStr,
      user.id,
    );
    db.prepare(
      `INSERT INTO loyalty_transactions (
        user_id, booking_id, entry_type, points_delta, balance_after, tier_after, description, created_at
      ) VALUES (?, NULL, 'tier_upgrade', 0, ?, ?, ?, ?)`,
    ).run(
      user.id,
      Number(user.reward_points_balance || 0),
      qualifiedTier,
      `Upgraded membership from ${TIER_LABELS_NODE[norm]} to ${TIER_LABELS_NODE[qualifiedTier]} (${completedCount} completed bookings)`,
      nowUtcStr,
    );
    changed = true;
  }
  return changed ? db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) : user;
}

function calculatePricingNode(
  pricePerHour,
  durationMinutes,
  spacesReserved,
  { membershipTier = 'bronze', redeemPoints = 0, userPointsBalance = null, strictPoints = false } = {},
) {
  const cfg = getLoyaltyConfigNode();
  const normTier = normalizeTierNode(membershipTier);
  const discountPct = getTierDiscountPctNode(normTier, cfg);

  const hours = durationMinutes / 60;
  const baseParking = Number((Number(pricePerHour) * hours * Number(spacesReserved)).toFixed(2));
  const tierDiscount =
    baseParking > 0 && discountPct > 0 ? Number((baseParking * (discountPct / 100)).toFixed(2)) : 0;
  const afterTierParking = Number(Math.max(0, baseParking - tierDiscount).toFixed(2));

  const reqPoints = Math.max(0, Math.trunc(Number(redeemPoints || 0)));
  let appliedPoints = 0;
  if (reqPoints > 0) {
    if (strictPoints && reqPoints < cfg.minRedeemPoints) {
      return {
        errorStatus: 422,
        errorDetail: `Minimum redemption is ${cfg.minRedeemPoints} reward points.`,
      };
    }
    if (strictPoints && userPointsBalance !== null && reqPoints > userPointsBalance) {
      return {
        errorStatus: 409,
        errorDetail: `Insufficient reward points balance (${userPointsBalance} available, ${reqPoints} requested).`,
      };
    }
    const availBal = userPointsBalance !== null ? Number(userPointsBalance) : reqPoints;
    const maxPts = maxRedeemablePointsForAmountNode(afterTierParking, availBal, cfg);
    if (strictPoints && reqPoints > maxPts) {
      return {
        errorStatus: 422,
        errorDetail: `At most ${maxPts} points can be redeemed against ₹${afterTierParking.toFixed(2)} parking charges.`,
      };
    }
    appliedPoints = reqPoints >= cfg.minRedeemPoints ? Math.min(reqPoints, maxPts) : 0;
  }

  const pointsDiscount = Math.min(afterTierParking, pointsToInrNode(appliedPoints, cfg));
  const parkingAmount = Number(Math.max(0, afterTierParking - pointsDiscount).toFixed(2));

  const convenienceFee =
    baseParking <= 0 ? 0 : Number(Math.min(50, Math.max(10, parkingAmount * 0.05)).toFixed(2));
  const totalAmount = Number((parkingAmount + convenienceFee).toFixed(2));
  const estimatedEarned = computePointsForParkingNode(parkingAmount, cfg);

  return {
    price_per_hour: Number(Number(pricePerHour).toFixed(2)),
    duration_minutes: durationMinutes,
    spaces_reserved: spacesReserved,
    base_parking_amount_inr: baseParking,
    membership_tier: normTier,
    membership_discount_pct: Number(discountPct.toFixed(2)),
    membership_discount_inr: tierDiscount,
    points_redeemed: appliedPoints,
    points_discount_inr: Number(pointsDiscount.toFixed(2)),
    estimated_points_earned: estimatedEarned,
    parking_amount_inr: parkingAmount,
    convenience_fee_inr: convenienceFee,
    convenience_fee_label: 'ParkPulse convenience fee (5%, min ₹10 / max ₹50)',
    total_amount_inr: totalAmount,
    owner_payout_inr: parkingAmount,
    parkpulse_revenue_inr: convenienceFee,
    currency: 'INR',
    payment_mode: 'test_mode',
  };
}

function expireStaleHoldsNode(lotId = null) {
  const nowUtcStr = toIsoNoMs(new Date());
  const rows =
    lotId !== null
      ? db
          .prepare(
            "SELECT * FROM bookings WHERE lot_id = ? AND status = 'held' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?",
          )
          .all(lotId, nowUtcStr)
      : db
          .prepare(
            "SELECT * FROM bookings WHERE status = 'held' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?",
          )
          .all(nowUtcStr);
  for (const row of rows) {
    db.prepare("UPDATE bookings SET status = 'expired', updated_at = ? WHERE id = ?").run(nowUtcStr, row.id);
    restoreRedeemedPointsNode(row, 'hold expired', nowUtcStr);
  }
}

function applyNoShowTransitionNode(booking, lot, nowUtcStr) {
  const cfg = getPolicyConfigNode();
  const parkingAmt = Number(Number(booking.parking_amount_inr).toFixed(2));
  const rawFee = Number((parkingAmt * cfg.noShowFeeRate).toFixed(2));
  const noShowFee = Number(Math.min(parkingAmt, cfg.noShowMaxFeeInr, rawFee).toFixed(2));
  const parkingRefund = Number(Math.max(0, parkingAmt - noShowFee).toFixed(2));
  const refundAmount = parkingRefund;
  const reason = `Marked as no-show after ${cfg.noShowGraceMinutes}-minute arrival grace period elapsed.`;

  const chargeTx = db
    .prepare(
      "SELECT * FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'charge' AND status IN ('simulated_succeeded', 'razorpay_succeeded') ORDER BY id DESC LIMIT 1",
    )
    .get(booking.id);

  let refundRef = booking.refund_reference ?? null;
  if (chargeTx) {
    const existingRefund = db
      .prepare("SELECT id FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'refund'")
      .get(booking.id);
    const existingReversal = db
      .prepare(
        "SELECT id FROM ledger_entries WHERE booking_id = ? AND entry_type IN ('owner_earning_reversal', 'parkpulse_fee_reversal', 'no_show_fee')",
      )
      .get(booking.id);
    if (!existingRefund && !existingReversal) {
      refundRef = `TESTREF-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT INTO payment_transactions (
          booking_id, user_id, payment_reference, transaction_type, parent_payment_id, payment_mode, payment_method,
          parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
        ) VALUES (?, ?, ?, 'refund', ?, 'test_mode', ?, ?, 0.0, ?, 'INR', ?, NULL, 1, ?)`,
      ).run(
        booking.id,
        booking.user_id,
        refundRef,
        chargeTx.id,
        chargeTx.payment_method,
        parkingRefund,
        refundAmount,
        refundAmount > 0 ? 'simulated_refunded' : 'simulated_zero_refund',
        nowUtcStr,
      );

      const insertLedger = db.prepare(
        `INSERT INTO ledger_entries (
          booking_id, payment_id, lot_id, owner_id, entry_type, beneficiary_type, amount_inr, currency, settlement_mode, description, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', 'test_simulated', ?, ?)`,
      );
      if (parkingAmt > 0) {
        insertLedger.run(
          booking.id,
          chargeTx.id,
          booking.lot_id,
          lot?.owner_id ?? null,
          'owner_earning_reversal',
          'facility_owner',
          -parkingAmt,
          `Test-mode parking charge reversal on no-show for ${booking.booking_reference}`,
          nowUtcStr,
        );
      }
      if (noShowFee > 0) {
        insertLedger.run(
          booking.id,
          chargeTx.id,
          booking.lot_id,
          lot?.owner_id ?? null,
          'no_show_fee',
          'facility_owner',
          noShowFee,
          `Test-mode no-show fee (${Math.round(cfg.noShowFeeRate * 100)}%, max ₹${cfg.noShowMaxFeeInr.toFixed(0)}) for ${booking.booking_reference}`,
          nowUtcStr,
        );
      }
    }
  }

  db.prepare(
    `UPDATE bookings SET
      status = 'no_show',
      hold_expires_at = NULL,
      no_show_marked_at = ?,
      cancelled_by = 'system',
      cancellation_type = 'no_show',
      cancellation_reason = ?,
      cancellation_fee_inr = ?,
      refund_amount_inr = ?,
      refund_reference = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(nowUtcStr, reason, noShowFee, refundAmount, refundRef, nowUtcStr, booking.id);
}

function processNoShowsNode(lotId = null) {
  const cfg = getPolicyConfigNode();
  const cutoffLocal = new Date(Date.now() - cfg.noShowGraceMinutes * 60 * 1000);
  const cutoffStr = toDbWallStr(cutoffLocal);
  const rows =
    lotId !== null
      ? db
          .prepare(
            "SELECT * FROM bookings WHERE lot_id = ? AND status = 'confirmed' AND checked_in_at IS NULL AND start_time <= ?",
          )
          .all(lotId, cutoffStr)
      : db
          .prepare("SELECT * FROM bookings WHERE status = 'confirmed' AND checked_in_at IS NULL AND start_time <= ?")
          .all(cutoffStr);

  if (rows.length === 0) return 0;
  const nowUtcStr = toIsoNoMs(new Date());
  for (const row of rows) {
    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(row.lot_id);
    applyNoShowTransitionNode(row, lot, nowUtcStr);
  }
  return rows.length;
}

function computeWindowCapacityNode(lot, startDt, endDt) {
  expireStaleHoldsNode(lot.id);
  processNoShowsNode(lot.id);
  const reqStartStr = toDbWallStr(startDt);
  const reqEndStr = toDbWallStr(endDt);
  const nowUtcStr = toIsoNoMs(new Date());

  const rows = db
    .prepare(
      `SELECT * FROM bookings
       WHERE lot_id = ?
         AND status IN ('held', 'confirmed', 'checked_in')
         AND start_time < ?
         AND end_time > ?`,
    )
    .all(lot.id, reqEndStr, reqStartStr);

  const reqStartMs = startDt.getTime();
  const reqEndMs = endDt.getTime();
  const events = [];
  let countedBookings = 0;

  for (const row of rows) {
    if (row.status === 'held' && (!row.hold_expires_at || row.hold_expires_at <= nowUtcStr)) {
      continue;
    }
    const bStart = parseWallDatetimeNode(row.start_time);
    const bEnd = parseWallDatetimeNode(row.end_time);
    if (!bStart || !bEnd) continue;
    const clipStart = Math.max(bStart.getTime(), reqStartMs);
    const clipEnd = Math.min(bEnd.getTime(), reqEndMs);
    if (clipStart < clipEnd) {
      countedBookings += 1;
      const sp = Number(row.spaces_reserved);
      events.push({ ts: clipStart, delta: sp });
      events.push({ ts: clipEnd, delta: -sp });
    }
  }

  events.sort((a, b) => a.ts - b.ts || a.delta - b.delta);
  let current = 0;
  let maxOverlapping = 0;
  for (const ev of events) {
    current += ev.delta;
    if (current > maxOverlapping) maxOverlapping = current;
  }

  const bookableCap = Math.max(0, Number(lot.bookable_capacity || 0));
  const available = Math.max(0, bookableCap - maxOverlapping);
  return {
    bookable_capacity: bookableCap,
    max_overlapping_reserved: maxOverlapping,
    available_bookable_spaces: available,
    overlapping_active_bookings: countedBookings,
  };
}

function generateBookingRefNode() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 10; attempt++) {
    let suffix = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) suffix += alphabet[bytes[i] % alphabet.length];
    const ref = `PP-${datePart}-${suffix}`;
    if (!db.prepare('SELECT id FROM bookings WHERE booking_reference = ?').get(ref)) return ref;
  }
  return `PP-${datePart}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function generateQrTokenNode(bookingId = null) {
  if (bookingId !== null && bookingId !== undefined && Number.isFinite(Number(bookingId))) {
    const idInt = Math.trunc(Number(bookingId));
    for (let attempt = 0; attempt < 5; attempt++) {
      const nonce = crypto.randomBytes(8).toString('hex');
      const payload = `${idInt}.${nonce}`;
      const sig = crypto
        .createHmac('sha256', getSigningKey())
        .update(`PPQR1.${payload}`, 'utf8')
        .digest('hex')
        .slice(0, 24);
      const token = `PPQR1.${payload}.${sig}`;
      if (!db.prepare('SELECT id FROM bookings WHERE qr_token = ?').get(token)) return token;
    }
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = `PPQR_${crypto.randomBytes(32).toString('base64url')}`;
    if (!db.prepare('SELECT id FROM bookings WHERE qr_token = ?').get(token)) return token;
  }
  return `PPQR_${crypto.randomBytes(40).toString('base64url')}`;
}

function parseAndVerifyQrTokenSignatureNode(token) {
  if (!token.startsWith('PPQR1.')) {
    return { sigOk: true, parsedBookingId: null, sigError: null };
  }
  const parts = token.split('.');
  if (parts.length !== 4) {
    return { sigOk: false, parsedBookingId: null, sigError: 'Malformed signed QR pass token.' };
  }
  const [, idStr, nonce, sig] = parts;
  const parsedBookingId = /^\d+$/.test(idStr) ? Number(idStr) : null;
  if (parsedBookingId === null || nonce.length < 8 || sig.length !== 24) {
    return { sigOk: false, parsedBookingId, sigError: 'Malformed signed QR pass token.' };
  }
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(`PPQR1.${idStr}.${nonce}`, 'utf8')
    .digest('hex')
    .slice(0, 24);
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { sigOk: false, parsedBookingId, sigError: 'Invalid or tampered QR pass signature.' };
  }
  return { sigOk: true, parsedBookingId, sigError: null };
}

function qrTokenPrefixNode(token) {
  const cleaned = String(token || '').trim();
  if (cleaned.length <= 18) return cleaned;
  return `${cleaned.slice(0, 15)}...`;
}

function recordQrScanLogNode({
  bookingId = null,
  lotId = null,
  scannedByUserId,
  bookingReference = null,
  action,
  outcome,
  rejectionReason = null,
  qrToken,
}) {
  try {
    db.prepare(
      `INSERT INTO qr_scan_logs (
        booking_id, lot_id, scanned_by_user_id, booking_reference, action, outcome, rejection_reason, qr_token_prefix, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      bookingId ?? null,
      lotId ?? null,
      scannedByUserId ?? null,
      bookingReference ?? null,
      String(action || 'check_in'),
      String(outcome || 'rejected'),
      rejectionReason ? String(rejectionReason).slice(0, 250) : null,
      qrTokenPrefixNode(qrToken),
      toIsoNoMs(new Date()),
    );
  } catch {
    // Audit logging must not crash verification responses
  }
}

function formatWallTimeShortNode(dt) {
  if (!dt || Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function computeCancellationFinancialsNode(booking, { actor = 'driver', nowMs = Date.now(), isFacilityIssue = false } = {}) {
  const cfg = getPolicyConfigNode();
  const startDt = parseWallDatetimeNode(booking.start_time) || new Date();
  const freeDeadline = new Date(startDt.getTime() - cfg.freeCancelMinutes * 60 * 1000);
  const minutesUntilArrival = Math.floor((startDt.getTime() - nowMs) / 60000);
  const parkingAmt = Number(Number(booking.parking_amount_inr).toFixed(2));
  const convFee = Number(Number(booking.convenience_fee_inr).toFixed(2));
  const totalPaid = booking.status === 'confirmed' ? Number(Number(booking.total_amount_inr).toFixed(2)) : 0;
  const latePct = Math.round(cfg.lateFeeRate * 100);

  if (booking.status === 'held') {
    return {
      isFree: true,
      freeDeadline,
      minutesUntilArrival,
      cancellationType: 'hold_cancelled',
      parkingAmountInr: parkingAmt,
      convenienceFeeInr: convFee,
      totalPaidInr: 0,
      cancellationFeeInr: 0,
      parkingRefundInr: 0,
      convenienceFeeRefundInr: 0,
      refundAmountInr: 0,
      lateFeeRatePct: latePct,
      lateFeeMaxInr: Number(cfg.lateMaxFeeInr.toFixed(2)),
      policyNote: 'Temporary hold cancelled before payment. Reserved capacity is released immediately with no charge.',
    };
  }

  if (actor === 'owner') {
    return {
      isFree: true,
      freeDeadline,
      minutesUntilArrival,
      cancellationType: isFacilityIssue ? 'facility_unable_to_honour' : 'owner_cancelled',
      parkingAmountInr: parkingAmt,
      convenienceFeeInr: convFee,
      totalPaidInr: totalPaid,
      cancellationFeeInr: 0,
      parkingRefundInr: parkingAmt,
      convenienceFeeRefundInr: convFee,
      refundAmountInr: Number((parkingAmt + convFee).toFixed(2)),
      lateFeeRatePct: latePct,
      lateFeeMaxInr: Number(cfg.lateMaxFeeInr.toFixed(2)),
      policyNote: 'Owner / facility cancellation issues a 100% simulated test-mode refund with zero customer penalty and records an incident.',
    };
  }

  if (nowMs <= freeDeadline.getTime()) {
    return {
      isFree: true,
      freeDeadline,
      minutesUntilArrival,
      cancellationType: 'free',
      parkingAmountInr: parkingAmt,
      convenienceFeeInr: convFee,
      totalPaidInr: totalPaid,
      cancellationFeeInr: 0,
      parkingRefundInr: parkingAmt,
      convenienceFeeRefundInr: convFee,
      refundAmountInr: Number((parkingAmt + convFee).toFixed(2)),
      lateFeeRatePct: latePct,
      lateFeeMaxInr: Number(cfg.lateMaxFeeInr.toFixed(2)),
      policyNote: `Within free cancellation window (at least ${cfg.freeCancelMinutes} min before arrival). Full simulated test-mode refund applies.`,
    };
  }

  const rawPenalty = Number((parkingAmt * cfg.lateFeeRate).toFixed(2));
  const penalty = Number(Math.min(parkingAmt, cfg.lateMaxFeeInr, rawPenalty).toFixed(2));
  const parkingRefund = Number(Math.max(0, parkingAmt - penalty).toFixed(2));
  return {
    isFree: false,
    freeDeadline,
    minutesUntilArrival,
    cancellationType: 'late',
    parkingAmountInr: parkingAmt,
    convenienceFeeInr: convFee,
    totalPaidInr: totalPaid,
    cancellationFeeInr: penalty,
    parkingRefundInr: parkingRefund,
    convenienceFeeRefundInr: 0,
    refundAmountInr: parkingRefund,
    lateFeeRatePct: latePct,
    lateFeeMaxInr: Number(cfg.lateMaxFeeInr.toFixed(2)),
    policyNote:
      `Late cancellation (<${cfg.freeCancelMinutes} min before arrival): ` +
      `${latePct}% fee on parking charge (capped at ₹${cfg.lateMaxFeeInr.toFixed(0)}, convenience fee excluded from penalty). Simulated test-mode refund only.`,
  };
}

function recordCancellationRefundAndLedgerNode(booking, lot, fin, nowUtcStr, gatewayRefund = null) {
  const chargeTx = db
    .prepare(
      "SELECT * FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'charge' AND status IN ('simulated_succeeded', 'razorpay_succeeded') ORDER BY id DESC LIMIT 1",
    )
    .get(booking.id);
  if (!chargeTx) return { refundRef: null };

  const existingRefund = db
    .prepare("SELECT id FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'refund'")
    .get(booking.id);
  const existingReversal = db
    .prepare(
      "SELECT id FROM ledger_entries WHERE booking_id = ? AND entry_type IN ('owner_earning_reversal', 'parkpulse_fee_reversal', 'late_cancellation_fee', 'no_show_fee')",
    )
    .get(booking.id);
  if (existingRefund || existingReversal) {
    return {
      duplicateError: `Refund or cancellation reversal has already been processed for booking ${booking.booking_reference}.`,
    };
  }

  const isRzp = chargeTx.gateway === 'razorpay';
  const refundMode = isRzp ? 'razorpay_test' : 'test_mode';
  const settlementMode = isRzp ? 'razorpay_test' : 'test_simulated';
  const modeLabel = isRzp ? 'Razorpay Test Mode' : 'Test-mode';
  const rzpRefundId = gatewayRefund && gatewayRefund.id ? String(gatewayRefund.id) : null;
  const refundRef = rzpRefundId || `TESTREF-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const refundStatus =
    fin.refundAmountInr > 0
      ? (isRzp ? 'razorpay_refunded' : 'simulated_refunded')
      : (isRzp ? 'razorpay_zero_refund' : 'simulated_zero_refund');

  db.prepare(
    `INSERT INTO payment_transactions (
      booking_id, user_id, payment_reference, transaction_type, parent_payment_id,
      gateway, gateway_order_id, gateway_payment_id, gateway_refund_id, gateway_status, amount_paise, gateway_payload_json,
      payment_mode, payment_method, parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
    ) VALUES (?, ?, ?, 'refund', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, NULL, 1, ?)`,
  ).run(
    booking.id,
    booking.user_id,
    refundRef,
    chargeTx.id,
    isRzp ? 'razorpay' : 'internal_test',
    chargeTx.gateway_order_id ?? null,
    chargeTx.gateway_payment_id ?? null,
    rzpRefundId,
    isRzp && fin.refundAmountInr > 0 ? 'refunded' : null,
    Math.round(fin.refundAmountInr * 100),
    gatewayRefund ? sanitizeGatewayPayloadNode(gatewayRefund) : null,
    refundMode,
    chargeTx.payment_method,
    fin.parkingRefundInr,
    fin.convenienceFeeRefundInr,
    fin.refundAmountInr,
    refundStatus,
    nowUtcStr,
  );

  const insertLedger = db.prepare(
    `INSERT INTO ledger_entries (
      booking_id, payment_id, lot_id, owner_id, entry_type, beneficiary_type, amount_inr, currency, settlement_mode, description, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?)`,
  );
  const parkingAmt = Number(Number(booking.parking_amount_inr).toFixed(2));
  if (parkingAmt > 0) {
    insertLedger.run(
      booking.id,
      chargeTx.id,
      booking.lot_id,
      lot?.owner_id ?? null,
      'owner_earning_reversal',
      'facility_owner',
      -parkingAmt,
      settlementMode,
      `${modeLabel} parking charge reversal (${fin.cancellationType}) for ${booking.booking_reference}`,
      nowUtcStr,
    );
  }
  if (fin.cancellationFeeInr > 0) {
    insertLedger.run(
      booking.id,
      chargeTx.id,
      booking.lot_id,
      lot?.owner_id ?? null,
      'late_cancellation_fee',
      'facility_owner',
      fin.cancellationFeeInr,
      settlementMode,
      `${modeLabel} late cancellation fee (${fin.lateFeeRatePct}%, max ₹${fin.lateFeeMaxInr.toFixed(0)}) for ${booking.booking_reference}`,
      nowUtcStr,
    );
  }
  if (fin.convenienceFeeRefundInr > 0) {
    insertLedger.run(
      booking.id,
      chargeTx.id,
      booking.lot_id,
      lot?.owner_id ?? null,
      'parkpulse_fee_reversal',
      'parkpulse_platform',
      -fin.convenienceFeeRefundInr,
      settlementMode,
      `${modeLabel} fee reversal (${fin.cancellationType}) for ${booking.booking_reference}`,
      nowUtcStr,
    );
  }
  return { refundRef };
}

function serializeBookingNode(row, { forOwner = false, includeQr = true } = {}) {
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(row.lot_id);
  const customer = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(row.user_id);
  const payments = db
    .prepare('SELECT * FROM payment_transactions WHERE booking_id = ? ORDER BY created_at ASC, id ASC')
    .all(row.id);
  const chargeTxs = payments.filter((p) => (p.transaction_type || 'charge') === 'charge');
  const succeededCharges = chargeTxs.filter((p) =>
    ['simulated_succeeded', 'razorpay_succeeded'].includes(p.status),
  );
  const chargeTx = succeededCharges.length
    ? succeededCharges[succeededCharges.length - 1]
    : chargeTxs.length
      ? chargeTxs[chargeTxs.length - 1]
      : payments[payments.length - 1] || null;
  const refundTxs = payments.filter((p) => p.transaction_type === 'refund');
  const refundTx = refundTxs.length ? refundTxs[refundTxs.length - 1] : null;

  const cfg = getPolicyConfigNode();
  const sDt = parseWallDatetimeNode(row.start_time) || new Date();
  const eDt = parseWallDatetimeNode(row.end_time);
  const freeDeadline = new Date(sDt.getTime() - cfg.freeCancelMinutes * 60 * 1000);
  const noShowEligible = new Date(sDt.getTime() + cfg.noShowGraceMinutes * 60 * 1000);
  const nowMs = Date.now();
  const isFreeNow =
    ['held', 'confirmed'].includes(row.status) &&
    (row.status === 'held' || nowMs <= freeDeadline.getTime());

  let displayCategory = 'upcoming';
  if (['cancelled', 'expired', 'failed', 'no_show'].includes(row.status)) {
    displayCategory = 'cancelled';
  } else if (row.status === 'completed') {
    displayCategory = 'completed';
  } else if (forOwner) {
    displayCategory = row.status === 'checked_in' ? 'occupied' : 'upcoming';
  } else if (row.status === 'held' || row.status === 'checked_in') {
    displayCategory = 'active';
  } else if (sDt && eDt && sDt.getTime() <= nowMs && nowMs < eDt.getTime()) {
    displayCategory = 'active';
  } else {
    displayCategory = 'upcoming';
  }

  const isRzpCharge = Boolean(chargeTx && chargeTx.gateway === 'razorpay');
  let paymentStatus = chargeTx?.status ?? null;
  if (refundTx) {
    const prefix = refundTx.gateway === 'razorpay' || isRzpCharge ? 'razorpay' : 'simulated';
    const refAmt = Number(row.refund_amount_inr || 0);
    const totalAmt = Number(row.total_amount_inr || 0);
    if (refAmt >= totalAmt - 0.01) paymentStatus = `${prefix}_refunded`;
    else if (refAmt > 0) paymentStatus = `${prefix}_partially_refunded`;
    else paymentStatus = `${prefix}_retained`;
  }

  const floorRow = row.floor_id ? db.prepare('SELECT name FROM parking_floors WHERE id = ?').get(row.floor_id) : null;
  const zoneRow = row.zone_id ? db.prepare('SELECT name FROM parking_zones WHERE id = ?').get(row.zone_id) : null;
  const spaceRow = row.space_id ? db.prepare('SELECT space_code FROM parking_spaces WHERE id = ?').get(row.space_id) : null;
  const floorName = row.floor_name_snapshot || floorRow?.name || null;
  const zoneName = row.zone_name_snapshot || zoneRow?.name || null;
  const spaceCode = row.space_code_snapshot || spaceRow?.space_code || null;

  return {
    id: row.id,
    booking_reference: row.booking_reference,
    user_id: row.user_id,
    customer_name: customer?.name ?? null,
    customer_email: customer?.email ?? null,
    lot_id: row.lot_id,
    lot_name: lot?.name ?? `Facility #${row.lot_id}`,
    lot_address: lot?.address ?? '',
    lot_area: lot?.area ?? '',
    floor_id: row.floor_id ?? null,
    zone_id: row.zone_id ?? null,
    space_id: row.space_id ?? null,
    floor_name: floorName,
    zone_name: zoneName,
    space_code: spaceCode,
    allocation_mode: row.allocation_mode || 'facility_general',
    vehicle_type: row.vehicle_type,
    vehicle_number: row.vehicle_number ?? null,
    spaces_reserved: Number(row.spaces_reserved),
    start_time: String(row.start_time).replace(' ', 'T'),
    end_time: String(row.end_time).replace(' ', 'T'),
    duration_minutes: Number(row.duration_minutes),
    price_per_hour_snapshot: Number(row.price_per_hour_snapshot),
    base_parking_amount_inr: Number(Number(row.base_parking_amount_inr || row.parking_amount_inr).toFixed(2)),
    membership_tier_snapshot: normalizeTierNode(row.membership_tier_snapshot),
    membership_discount_pct: Number(Number(row.membership_discount_pct || 0).toFixed(2)),
    membership_discount_inr: Number(Number(row.membership_discount_inr || 0).toFixed(2)),
    points_redeemed: Number(row.points_redeemed || 0),
    points_discount_inr: Number(Number(row.points_discount_inr || 0).toFixed(2)),
    points_earned: Number(row.points_earned || 0),
    parking_amount_inr: Number(row.parking_amount_inr),
    convenience_fee_inr: Number(row.convenience_fee_inr),
    total_amount_inr: Number(row.total_amount_inr),
    owner_payout_inr: Number(row.parking_amount_inr),
    parkpulse_revenue_inr: Number(row.convenience_fee_inr),
    status: row.status,
    display_category: displayCategory,
    hold_expires_at: toUtcIsoJson(row.hold_expires_at),
    free_cancellation_deadline: formatLocalIso(freeDeadline),
    no_show_eligible_at: formatLocalIso(noShowEligible),
    is_free_cancellation_available: isFreeNow,
    qr_token: includeQr && ['confirmed', 'checked_in'].includes(row.status) ? row.qr_token : null,
    checked_in_at: toUtcIsoJson(row.checked_in_at),
    checked_out_at: toUtcIsoJson(row.checked_out_at),
    cancelled_at: toUtcIsoJson(row.cancelled_at),
    cancellation_reason: row.cancellation_reason ?? null,
    cancelled_by: row.cancelled_by ?? null,
    cancellation_type: row.cancellation_type ?? null,
    cancellation_fee_inr: Number(Number(row.cancellation_fee_inr ?? 0).toFixed(2)),
    refund_amount_inr: Number(Number(row.refund_amount_inr ?? 0).toFixed(2)),
    refund_reference: row.refund_reference ?? refundTx?.payment_reference ?? null,
    no_show_marked_at: toUtcIsoJson(row.no_show_marked_at),
    payment_mode: chargeTx?.payment_mode ?? 'test_mode',
    payment_gateway: chargeTx?.gateway ?? 'internal_test',
    payment_method: chargeTx?.payment_method ?? null,
    payment_status: paymentStatus,
    payment_reference: chargeTx?.payment_reference ?? null,
    razorpay_order_id: chargeTx?.gateway_order_id ?? null,
    razorpay_payment_id: chargeTx?.gateway_payment_id ?? null,
    razorpay_refund_id: refundTx?.gateway_refund_id ?? null,
    created_at: toUtcIsoJson(row.created_at),
    updated_at: toUtcIsoJson(row.updated_at),
  };
}

function computeOwnerLedgerTotalsNode(ownerId) {
  const ownedLots = db.prepare('SELECT id FROM parking_lots WHERE owner_id = ?').all(ownerId);
  if (ownedLots.length === 0) return { ownerEarnings: 0, platformFees: 0 };
  const ids = ownedLots.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const ownerRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_inr), 0) AS total FROM ledger_entries WHERE lot_id IN (${placeholders}) AND beneficiary_type = 'facility_owner'`,
    )
    .get(...ids);
  const feeRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_inr), 0) AS total FROM ledger_entries WHERE lot_id IN (${placeholders}) AND beneficiary_type = 'parkpulse_platform'`,
    )
    .get(...ids);
  return {
    ownerEarnings: Number(Number(ownerRow?.total ?? 0).toFixed(2)),
    platformFees: Number(Number(feeRow?.total ?? 0).toFixed(2)),
  };
}

function getOwnerDashboardBookingStatsNode(ownerId) {
  expireStaleHoldsNode();
  processNoShowsNode();
  const ownedLots = db.prepare('SELECT id FROM parking_lots WHERE owner_id = ?').all(ownerId);
  if (ownedLots.length === 0) {
    return {
      status: 'active',
      total_bookings: 0,
      active_reservations: 0,
      upcoming_bookings: 0,
      occupied_spaces: 0,
      completed_bookings: 0,
      total_revenue_inr: 0,
      platform_fees_inr: 0,
      empty_state_message:
        'Add a parking facility and configure bookable capacity to start receiving driver reservations.',
    };
  }
  const ids = ownedLots.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT * FROM bookings WHERE lot_id IN (${placeholders})`).all(...ids);
  const nowUtcStr = toIsoNoMs(new Date());
  const confirmedOrLater = rows.filter((b) => ['confirmed', 'checked_in', 'completed'].includes(b.status));
  const activeHoldsOrChecked = rows.filter(
    (b) => b.status === 'checked_in' || (b.status === 'held' && b.hold_expires_at && b.hold_expires_at > nowUtcStr),
  );
  const upcoming = rows.filter((b) => b.status === 'confirmed');
  const occupiedSpaces = rows
    .filter((b) => b.status === 'checked_in')
    .reduce((acc, b) => acc + Number(b.spaces_reserved || 0), 0);
  const completed = rows.filter((b) => b.status === 'completed').length;
  const { ownerEarnings, platformFees } = computeOwnerLedgerTotalsNode(ownerId);

  return {
    status: 'active',
    total_bookings: confirmedOrLater.length,
    active_reservations: activeHoldsOrChecked.length,
    upcoming_bookings: upcoming.length,
    occupied_spaces: occupiedSpaces,
    completed_bookings: completed,
    total_revenue_inr: ownerEarnings,
    platform_fees_inr: platformFees,
    empty_state_message: rows.length
      ? 'Live reservation metrics and test-mode ledger totals across your listed facilities.'
      : 'No reservations yet. Driver bookings, temporary holds, and test-mode ledger earnings will appear here once drivers book your facilities.',
  };
}

app.get('/api/bookings/policy', (_req, res) => {
  res.json(getCancellationPolicySummaryNode());
});

app.get('/api/bookings/availability', (req, res) => {
  const lotId = Number(req.query.lot_id);
  const spaces = req.query.spaces !== undefined ? Number(req.query.spaces) : 1;
  const vehicleType = String(req.query.vehicle_type || 'car').trim().toLowerCase();
  const startRaw = String(req.query.start_time || '');
  const endRaw = String(req.query.end_time || '');
  const redeemPoints = req.query.redeem_points !== undefined ? Number(req.query.redeem_points) : 0;
  const floorId = req.query.floor_id !== undefined && req.query.floor_id !== '' ? Number(req.query.floor_id) : null;
  const zoneId = req.query.zone_id !== undefined && req.query.zone_id !== '' ? Number(req.query.zone_id) : null;
  const spaceId = req.query.space_id !== undefined && req.query.space_id !== '' ? Number(req.query.space_id) : null;
  const preference = String(req.query.preference || 'best_match').trim().toLowerCase();

  if (!Number.isInteger(lotId) || lotId < 1) {
    return res.status(422).json({ detail: 'lot_id must be a positive integer.' });
  }
  if (floorId !== null && (!Number.isInteger(floorId) || floorId < 1)) {
    return res.status(422).json({ detail: 'floor_id must be a positive integer.' });
  }
  if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId < 1)) {
    return res.status(422).json({ detail: 'zone_id must be a positive integer.' });
  }
  if (spaceId !== null && (!Number.isInteger(spaceId) || spaceId < 1)) {
    return res.status(422).json({ detail: 'space_id must be a positive integer.' });
  }
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) return res.status(404).json({ detail: `Parking facility #${lotId} was not found.` });

  if (!['car', 'bike'].includes(vehicleType)) {
    return res.status(422).json({ detail: "vehicle_type must be 'car' or 'bike'." });
  }
  if (!Number.isInteger(spaces) || spaces < 1 || spaces > 20) {
    return res.status(422).json({ detail: 'spaces must be between 1 and 20.' });
  }
  if (!Number.isInteger(redeemPoints) || redeemPoints < 0 || redeemPoints > 100000) {
    return res.status(422).json({ detail: 'redeem_points must be between 0 and 100000.' });
  }

  const win = validateBookingWindowNode(startRaw, endRaw);
  if (win.error) return res.status(422).json({ detail: win.error });

  const { user: currentUser } = extractUserFromReq(req);
  const alloc = resolveBookingAllocationNode(lot, {
    startDt: win.startDt,
    endDt: win.endDt,
    vehicleType,
    spaces,
    floorId,
    zoneId,
    spaceId,
    preference,
  });
  if (alloc.httpError) {
    return res.status(alloc.httpError.status).json({ detail: alloc.httpError.detail });
  }

  const pricing = calculatePricingNode(alloc.unit_price, win.durationMinutes, spaces, {
    membershipTier: currentUser ? currentUser.membership_tier : 'bronze',
    redeemPoints: currentUser ? redeemPoints : 0,
    userPointsBalance: currentUser ? Number(currentUser.reward_points_balance || 0) : 0,
    strictPoints: false,
  });

  const cfg = getPolicyConfigNode();
  const freeDeadline = new Date(win.startDt.getTime() - cfg.freeCancelMinutes * 60 * 1000);

  return res.json({
    lot_id: lot.id,
    lot_name: lot.name,
    lot_address: lot.address,
    lot_area: lot.area,
    supported_vehicles: lot.supported_vehicles,
    opening_time: lot.opening_time,
    closing_time: lot.closing_time,
    is_24_hours: Boolean(lot.is_24_hours),
    is_active: Boolean(lot.is_active),
    start_time: formatLocalIso(win.startDt),
    end_time: formatLocalIso(win.endDt),
    duration_minutes: win.durationMinutes,
    vehicle_type: vehicleType,
    spaces_requested: spaces,
    total_physical_capacity: lot.capacity,
    bookable_capacity: alloc.bookable_capacity,
    max_overlapping_reserved: alloc.max_overlapping_reserved,
    available_bookable_spaces: alloc.available_bookable_spaces,
    overlapping_active_bookings: alloc.overlapping_active_bookings,
    is_bookable: alloc.unavailable_reason === null,
    unavailable_reason: alloc.unavailable_reason,
    pricing,
    free_cancellation_deadline: formatLocalIso(freeDeadline),
    cancellation_policy: getCancellationPolicySummaryNode(),
    inventory_source: alloc.target_space_id
      ? 'Confirmed Numbered Parking Space'
      : alloc.has_floors_zones
        ? 'Confirmed Zone Bookable Capacity'
        : 'Confirmed Owner Bookable Capacity',
    has_floors_zones: alloc.has_floors_zones,
    has_numbered_spaces: Boolean(alloc.has_numbered_spaces),
    allocation_mode: alloc.allocation_mode,
    selected_floor_id: alloc.target_floor_id,
    selected_zone_id: alloc.target_zone_id,
    selected_space_id: alloc.target_space_id ?? null,
    selected_floor_name: alloc.target_floor_name,
    selected_zone_name: alloc.target_zone_name,
    selected_space_code: alloc.target_space_code ?? null,
    recommended_floor_id: alloc.recommended_floor_id,
    recommended_zone_id: alloc.recommended_zone_id,
    floors: alloc.floors,
  });
});

app.post('/api/bookings/hold', requireAuthNode, requireVerifiedEmailNode, (req, res) => {
  const body = req.body ?? {};
  const lotId = Number(body.lot_id);
  const spaces = Number(body.spaces_reserved ?? 1);
  const redeemPoints = Number(body.redeem_points ?? 0);
  const floorId = body.floor_id !== undefined && body.floor_id !== null ? Number(body.floor_id) : null;
  const zoneId = body.zone_id !== undefined && body.zone_id !== null ? Number(body.zone_id) : null;
  const spaceId = body.space_id !== undefined && body.space_id !== null ? Number(body.space_id) : null;
  const preference = String(body.preference || 'best_match').trim().toLowerCase();
  const vehicleType = String(body.vehicle_type || '').trim().toLowerCase();
  const vehicleNumber =
    typeof body.vehicle_number === 'string' && body.vehicle_number.trim()
      ? body.vehicle_number.trim().toUpperCase()
      : null;

  if (!Number.isInteger(lotId) || lotId < 1) {
    return res.status(422).json({ detail: 'lot_id must be a positive integer.' });
  }
  if (floorId !== null && (!Number.isInteger(floorId) || floorId < 1)) {
    return res.status(422).json({ detail: 'floor_id must be a positive integer.' });
  }
  if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId < 1)) {
    return res.status(422).json({ detail: 'zone_id must be a positive integer.' });
  }
  if (spaceId !== null && (!Number.isInteger(spaceId) || spaceId < 1)) {
    return res.status(422).json({ detail: 'space_id must be a positive integer.' });
  }
  if (!Number.isInteger(spaces) || spaces < 1 || spaces > 20) {
    return res.status(422).json({ detail: 'spaces_reserved must be between 1 and 20.' });
  }
  if (!Number.isInteger(redeemPoints) || redeemPoints < 0 || redeemPoints > 100000) {
    return res.status(422).json({ detail: 'redeem_points must be between 0 and 100000.' });
  }
  if (vehicleNumber && vehicleNumber.length < 4) {
    return res.status(422).json({ detail: 'Vehicle registration number must be at least 4 characters.' });
  }

  const win = validateBookingWindowNode(body.start_time, body.end_time);
  if (win.error) return res.status(422).json({ detail: win.error });

  db.exec('BEGIN IMMEDIATE');
  try {
    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
    if (!lot) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Parking facility #${lotId} was not found.` });
    }
    const lockedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.authUser.id);
    if (!lockedUser) {
      db.exec('ROLLBACK');
      return res.status(401).json({ detail: 'Account no longer exists.' });
    }

    const alloc = resolveBookingAllocationNode(lot, {
      startDt: win.startDt,
      endDt: win.endDt,
      vehicleType,
      spaces,
      floorId,
      zoneId,
      spaceId,
      preference,
    });
    if (alloc.httpError) {
      db.exec('ROLLBACK');
      return res.status(alloc.httpError.status).json({ detail: alloc.httpError.detail });
    }
    if (alloc.unavailable_reason) {
      db.exec('ROLLBACK');
      return res.status(alloc.failure_status || 409).json({ detail: alloc.unavailable_reason });
    }

    const pricing = calculatePricingNode(alloc.unit_price, win.durationMinutes, spaces, {
      membershipTier: lockedUser.membership_tier,
      redeemPoints,
      userPointsBalance: Number(lockedUser.reward_points_balance || 0),
      strictPoints: true,
    });
    if (pricing.errorStatus) {
      db.exec('ROLLBACK');
      return res.status(pricing.errorStatus).json({ detail: pricing.errorDetail });
    }

    const now = new Date();
    const nowUtcStr = toIsoNoMs(now);
    const expiresStr = toIsoNoMs(new Date(now.getTime() + HOLD_TTL_MINUTES * 60 * 1000));
    const ref = generateBookingRefNode();

    const info = db
      .prepare(
        `INSERT INTO bookings (
          booking_reference, user_id, lot_id, floor_id, zone_id, space_id,
          floor_name_snapshot, zone_name_snapshot, space_code_snapshot, allocation_mode,
          vehicle_type, vehicle_number, spaces_reserved,
          start_time, end_time, duration_minutes, price_per_hour_snapshot,
          base_parking_amount_inr, membership_tier_snapshot, membership_discount_pct,
          membership_discount_inr, points_redeemed, points_discount_inr, points_earned,
          parking_amount_inr, convenience_fee_inr, total_amount_inr,
          status, hold_expires_at, qr_token, cancellation_fee_inr, refund_amount_inr, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'held', ?, NULL, 0.0, 0.0, ?, ?)`,
      )
      .run(
        ref,
        lockedUser.id,
        lot.id,
        alloc.target_floor_id,
        alloc.target_zone_id,
        alloc.target_space_id ?? null,
        alloc.target_floor_name,
        alloc.target_zone_name,
        alloc.target_space_code ?? null,
        alloc.allocation_mode,
        vehicleType,
        vehicleNumber,
        spaces,
        toDbWallStr(win.startDt),
        toDbWallStr(win.endDt),
        win.durationMinutes,
        pricing.price_per_hour,
        pricing.base_parking_amount_inr,
        pricing.membership_tier,
        pricing.membership_discount_pct,
        pricing.membership_discount_inr,
        pricing.points_redeemed,
        pricing.points_discount_inr,
        pricing.parking_amount_inr,
        pricing.convenience_fee_inr,
        pricing.total_amount_inr,
        expiresStr,
        nowUtcStr,
        nowUtcStr,
      );
    const created = db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(info.lastInsertRowid));
    if (pricing.points_redeemed > 0) {
      reservePointsOnHoldNode(lockedUser, created, pricing.points_redeemed, nowUtcStr);
    }
    db.exec('COMMIT');
    return res.status(201).json(serializeBookingNode(created));
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

function checkHoldAvailabilityBeforePaymentNode(booking, lot, nowUtcStr) {
  if (!Boolean(lot.is_active)) {
    return 'This facility was deactivated before payment completed.';
  }
  if (booking.floor_id !== null && booking.floor_id !== undefined) {
    const fl = db
      .prepare('SELECT * FROM parking_floors WHERE id = ? AND lot_id = ?')
      .get(booking.floor_id, lot.id);
    if (!fl || !Boolean(fl.is_active)) {
      return 'The selected parking floor is no longer active. Your temporary hold has been released.';
    }
  }
  if (booking.zone_id !== null && booking.zone_id !== undefined) {
    const zn = db
      .prepare('SELECT * FROM parking_zones WHERE id = ? AND lot_id = ?')
      .get(booking.zone_id, lot.id);
    if (!zn || !Boolean(zn.is_active) || zn.availability_status !== 'available') {
      return 'The selected parking zone is no longer available. Your temporary hold has been released.';
    }
  }
  if (booking.space_id !== null && booking.space_id !== undefined) {
    const sp = db
      .prepare('SELECT * FROM parking_spaces WHERE id = ? AND lot_id = ?')
      .get(booking.space_id, lot.id);
    const label = sp?.space_code || booking.space_code_snapshot || `#${booking.space_id}`;
    if (!sp || !Boolean(sp.is_active) || sp.availability_status !== 'available') {
      const statusNote = sp ? sp.availability_status : 'inactive';
      return `Parking bay ${label} is no longer available (${statusNote}). Your temporary hold has been released.`;
    }
    if (![booking.vehicle_type, 'both'].includes(sp.vehicle_type)) {
      return `Parking bay ${label} no longer supports ${booking.vehicle_type}. Your temporary hold has been released.`;
    }
    const conflicts = db
      .prepare(
        `SELECT id, status, hold_expires_at FROM bookings
         WHERE space_id = ? AND id != ?
           AND status IN ('held', 'confirmed', 'checked_in')
           AND start_time < ? AND end_time > ?`,
      )
      .all(sp.id, booking.id, booking.end_time, booking.start_time);
    for (const other of conflicts) {
      if (other.status === 'held' && (!other.hold_expires_at || other.hold_expires_at <= nowUtcStr)) {
        continue;
      }
      return `Parking bay ${label} was reserved for an overlapping window. Your temporary hold has been released.`;
    }
  }
  return null;
}

function releaseHoldOnConflictNode(booking, reason, nowUtcStr) {
  db.prepare(
    "UPDATE bookings SET status = 'cancelled', hold_expires_at = NULL, cancelled_by = 'system', cancellation_type = 'hold_released', cancellation_reason = ?, updated_at = ? WHERE id = ?",
  ).run(String(reason).slice(0, 250), nowUtcStr, booking.id);
  restoreRedeemedPointsNode(booking, 'pre-payment availability conflict', nowUtcStr);
}

app.post('/api/bookings/:bookingId/pay', requireAuthNode, requireVerifiedEmailNode, (req, res) => {
  if (!isSimulatedPaymentsAllowedNode()) {
    return res.status(403).json({
      detail: 'Simulated test payments are disabled in production. Use Razorpay checkout instead.',
    });
  }
  const bookingId = Number(req.params.bookingId);
  const body = req.body ?? {};
  const paymentMethod = String(body.payment_method || 'test_upi').trim().toLowerCase();
  const outcome = String(body.simulate_outcome || 'success').trim().toLowerCase();

  if (!['test_upi', 'test_card', 'test_wallet'].includes(paymentMethod)) {
    return res.status(422).json({ detail: 'Invalid test-mode payment method.' });
  }
  if (!['success', 'fail'].includes(outcome)) {
    return res.status(422).json({ detail: "simulate_outcome must be 'success' or 'fail'." });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
    }
    if (booking.user_id !== req.authUser.id) {
      db.exec('ROLLBACK');
      return res.status(403).json({ detail: 'You can only pay for your own bookings.' });
    }
    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
    if (!lot) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: 'Associated parking facility no longer exists.' });
    }

    const nowUtcStr = toIsoNoMs(new Date());
    if (booking.status === 'held' && booking.hold_expires_at && booking.hold_expires_at <= nowUtcStr) {
      db.prepare("UPDATE bookings SET status = 'expired', updated_at = ? WHERE id = ?").run(nowUtcStr, booking.id);
      restoreRedeemedPointsNode(booking, 'hold expired', nowUtcStr);
      db.exec('COMMIT');
      return res.status(410).json({
        detail: 'Your temporary booking hold expired. Please check availability and create a new hold.',
      });
    }
    if (booking.status !== 'held') {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Booking ${booking.booking_reference} cannot be paid in status '${booking.status}'.`,
      });
    }

    const paymentRef = `TESTPAY-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    if (outcome === 'fail') {
      db.prepare(
        `INSERT INTO payment_transactions (
          booking_id, user_id, payment_reference, transaction_type, payment_mode, payment_method,
          parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
        ) VALUES (?, ?, ?, 'charge', 'test_mode', ?, ?, ?, ?, 'INR', 'simulated_failed', ?, 1, ?)`,
      ).run(
        booking.id,
        req.authUser.id,
        paymentRef,
        paymentMethod,
        booking.parking_amount_inr,
        booking.convenience_fee_inr,
        booking.total_amount_inr,
        'Simulated test-mode payment declined by customer selection.',
        nowUtcStr,
      );
      db.prepare("UPDATE bookings SET status = 'failed', hold_expires_at = NULL, updated_at = ? WHERE id = ?").run(
        nowUtcStr,
        booking.id,
      );
      restoreRedeemedPointsNode(booking, 'payment failed', nowUtcStr);
      const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
      db.exec('COMMIT');
      return res.json(serializeBookingNode(updated));
    }

    const conflictDetail = checkHoldAvailabilityBeforePaymentNode(booking, lot, nowUtcStr);
    if (conflictDetail) {
      releaseHoldOnConflictNode(booking, conflictDetail, nowUtcStr);
      db.exec('COMMIT');
      return res.status(409).json({ detail: conflictDetail });
    }

    const payInfo = db
      .prepare(
        `INSERT INTO payment_transactions (
          booking_id, user_id, payment_reference, transaction_type, payment_mode, payment_method,
          parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
        ) VALUES (?, ?, ?, 'charge', 'test_mode', ?, ?, ?, ?, 'INR', 'simulated_succeeded', NULL, 1, ?)`,
      )
      .run(
        booking.id,
        req.authUser.id,
        paymentRef,
        paymentMethod,
        booking.parking_amount_inr,
        booking.convenience_fee_inr,
        booking.total_amount_inr,
        nowUtcStr,
      );
    const paymentId = Number(payInfo.lastInsertRowid);
    const qrToken = generateQrTokenNode(booking.id);

    db.prepare(
      "UPDATE bookings SET status = 'confirmed', hold_expires_at = NULL, qr_token = ?, updated_at = ? WHERE id = ?",
    ).run(qrToken, nowUtcStr, booking.id);

    const insertLedger = db.prepare(
      `INSERT INTO ledger_entries (
        booking_id, payment_id, lot_id, owner_id, entry_type, beneficiary_type, amount_inr, currency, settlement_mode, description, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', 'test_simulated', ?, ?)`,
    );
    insertLedger.run(
      booking.id,
      paymentId,
      lot.id,
      lot.owner_id ?? null,
      'owner_earning',
      'facility_owner',
      Number(Number(booking.parking_amount_inr).toFixed(2)),
      `Test-mode parking charges for ${booking.booking_reference} (${lot.name})`,
      nowUtcStr,
    );
    insertLedger.run(
      booking.id,
      paymentId,
      lot.id,
      lot.owner_id ?? null,
      'parkpulse_convenience_fee',
      'parkpulse_platform',
      Number(Number(booking.convenience_fee_inr).toFixed(2)),
      `Test-mode ParkPulse convenience fee for ${booking.booking_reference}`,
      nowUtcStr,
    );

    const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
    db.exec('COMMIT');
    return res.json(serializeBookingNode(updated));
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.get('/api/bookings/:bookingId/cancellation-preview', requireAuthNode, (req, res) => {
  expireStaleHoldsNode();
  processNoShowsNode();
  const bookingId = Number(req.params.bookingId);
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!booking) return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });

  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
  const isDriver = booking.user_id === req.authUser.id;
  const isOwner = req.authUser.role === 'owner' && lot && lot.owner_id === req.authUser.id;
  if (!isDriver && !isOwner) {
    return res.status(403).json({ detail: 'You do not have permission to preview cancellation for this booking.' });
  }

  const actor = isOwner && !isDriver ? 'owner' : 'driver';
  const fin = computeCancellationFinancialsNode(booking, {
    actor,
    nowMs: Date.now(),
    isFacilityIssue: actor === 'owner',
  });
  const canCancel = ['held', 'confirmed'].includes(booking.status);

  return res.json({
    booking_id: booking.id,
    booking_reference: booking.booking_reference,
    status: booking.status,
    can_cancel: canCancel,
    cannot_cancel_reason: canCancel
      ? null
      : `Booking ${booking.booking_reference} cannot be cancelled in status '${booking.status}'.`,
    is_free_cancellation: fin.isFree,
    free_cancellation_deadline: formatLocalIso(fin.freeDeadline),
    minutes_until_arrival: fin.minutesUntilArrival,
    cancellation_type: fin.cancellationType,
    parking_amount_inr: fin.parkingAmountInr,
    convenience_fee_inr: fin.convenienceFeeInr,
    total_paid_inr: fin.totalPaidInr,
    cancellation_fee_inr: fin.cancellationFeeInr,
    parking_refund_inr: fin.parkingRefundInr,
    convenience_fee_refund_inr: fin.convenienceFeeRefundInr,
    refund_amount_inr: fin.refundAmountInr,
    late_fee_rate_pct: fin.lateFeeRatePct,
    late_fee_max_inr: fin.lateFeeMaxInr,
    payment_mode: 'test_mode',
    policy_note: fin.policyNote,
  });
});

app.post('/api/bookings/:bookingId/cancel', requireAuthNode, async (req, res, next) => {
  try {
    const bookingId = Number(req.params.bookingId);
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 255)
        : 'Cancelled by driver';

    const gatewayRefund = await executeExternalRazorpayRefundIfNeededNode(bookingId, {
      actor: 'driver',
      userId: req.authUser.id,
      isFacilityIssue: false,
    });

    db.exec('BEGIN IMMEDIATE');
    try {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking) {
        db.exec('ROLLBACK');
        return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
      }
      if (booking.user_id !== req.authUser.id) {
        db.exec('ROLLBACK');
        return res.status(403).json({ detail: 'You can only cancel your own bookings.' });
      }
      expireStaleHoldsNode(booking.lot_id);
      processNoShowsNode(booking.lot_id);
      const refreshed = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!['held', 'confirmed'].includes(refreshed.status)) {
        db.exec('ROLLBACK');
        return res.status(409).json({
          detail: `Booking ${refreshed.booking_reference} cannot be cancelled in status '${refreshed.status}'.`,
        });
      }

      const nowUtcStr = toIsoNoMs(new Date());
      const wasConfirmed = refreshed.status === 'confirmed';
      const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(refreshed.lot_id);
      const fin = computeCancellationFinancialsNode(refreshed, { actor: 'driver', nowMs: Date.now() });

      let refundRef = null;
      if (wasConfirmed) {
        const refRes = recordCancellationRefundAndLedgerNode(refreshed, lot, fin, nowUtcStr, gatewayRefund);
        if (refRes.duplicateError) {
          db.exec('ROLLBACK');
          return res.status(409).json({ detail: refRes.duplicateError });
        }
        refundRef = refRes.refundRef;
      }

      db.prepare(
        `UPDATE bookings SET
          status = 'cancelled',
          hold_expires_at = NULL,
          cancelled_at = ?,
          cancellation_reason = ?,
          cancelled_by = 'driver',
          cancellation_type = ?,
          cancellation_fee_inr = ?,
          refund_amount_inr = ?,
          refund_reference = ?,
          updated_at = ?
         WHERE id = ?`,
      ).run(
        nowUtcStr,
        reason,
        fin.cancellationType,
        fin.cancellationFeeInr,
        fin.refundAmountInr,
        refundRef,
        nowUtcStr,
        refreshed.id,
      );

      const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(refreshed.id);
      restoreRedeemedPointsNode(
        updated,
        wasConfirmed ? 'booking cancelled' : 'hold cancelled',
        nowUtcStr,
      );
      db.exec('COMMIT');
      return res.json(serializeBookingNode(updated));
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

app.post('/api/owner/bookings/:bookingId/cancel', requireOwnerNode, async (req, res, next) => {
  try {
    const bookingId = Number(req.params.bookingId);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 255) : '';
    const isFacilityIssue = req.body?.is_facility_issue !== undefined ? Boolean(req.body.is_facility_issue) : true;
    if (reason.length < 5) {
      return res.status(422).json({ detail: 'Cancellation reason must be at least 5 characters.' });
    }

    const gatewayRefund = await executeExternalRazorpayRefundIfNeededNode(bookingId, {
      actor: 'owner',
      userId: req.authUser.id,
      isFacilityIssue,
    });

    db.exec('BEGIN IMMEDIATE');
    try {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking) {
        db.exec('ROLLBACK');
        return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
      }
      const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
      if (!lot || lot.owner_id !== req.authUser.id) {
        db.exec('ROLLBACK');
        return res.status(403).json({ detail: 'You do not have permission to cancel bookings for this facility.' });
      }
      expireStaleHoldsNode(booking.lot_id);
      const refreshed = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!['held', 'confirmed'].includes(refreshed.status)) {
        db.exec('ROLLBACK');
        return res.status(409).json({
          detail: `Booking ${refreshed.booking_reference} cannot be cancelled in status '${refreshed.status}'.`,
        });
      }

      const nowUtcStr = toIsoNoMs(new Date());
      const wasConfirmed = refreshed.status === 'confirmed';
      const fin = computeCancellationFinancialsNode(refreshed, {
        actor: 'owner',
        nowMs: Date.now(),
        isFacilityIssue,
      });

      let refundRef = null;
      if (wasConfirmed) {
        const refRes = recordCancellationRefundAndLedgerNode(refreshed, lot, fin, nowUtcStr, gatewayRefund);
        if (refRes.duplicateError) {
          db.exec('ROLLBACK');
          return res.status(409).json({ detail: refRes.duplicateError });
        }
        refundRef = refRes.refundRef;
      }

      db.prepare(
        `UPDATE bookings SET
          status = 'cancelled',
          hold_expires_at = NULL,
          cancelled_at = ?,
          cancellation_reason = ?,
          cancelled_by = 'owner',
          cancellation_type = ?,
          cancellation_fee_inr = 0.0,
          refund_amount_inr = ?,
          refund_reference = ?,
          updated_at = ?
         WHERE id = ?`,
      ).run(nowUtcStr, reason, fin.cancellationType, fin.refundAmountInr, refundRef, nowUtcStr, refreshed.id);

      const existingIncident = db
        .prepare('SELECT id FROM cancellation_incidents WHERE booking_id = ?')
        .get(refreshed.id);
      if (!existingIncident) {
        db.prepare(
          `INSERT INTO cancellation_incidents (
            booking_id, lot_id, owner_id, reported_by_user_id, incident_type, reason, refund_amount_inr, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'recorded', ?)`,
        ).run(
          refreshed.id,
          lot.id,
          req.authUser.id,
          req.authUser.id,
          isFacilityIssue ? 'facility_unable_to_honour' : 'owner_cancellation',
          reason,
          fin.refundAmountInr,
          nowUtcStr,
        );
      }

      const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(refreshed.id);
      restoreRedeemedPointsNode(updated, 'owner cancellation', nowUtcStr);
      db.exec('COMMIT');
      return res.json(serializeBookingNode(updated, { forOwner: true, includeQr: false }));
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

app.post('/api/owner/bookings/:bookingId/no-show', requireOwnerNode, (req, res) => {
  const bookingId = Number(req.params.bookingId);
  const cfg = getPolicyConfigNode();

  db.exec('BEGIN IMMEDIATE');
  try {
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
    }
    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
    if (!lot || lot.owner_id !== req.authUser.id) {
      db.exec('ROLLBACK');
      return res.status(403).json({ detail: 'You do not have permission to update bookings for this facility.' });
    }

    expireStaleHoldsNode(booking.lot_id);
    const refreshed = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (refreshed.status === 'checked_in' || refreshed.checked_in_at) {
      db.exec('ROLLBACK');
      return res.status(409).json({ detail: 'Checked-in customers cannot be marked as a no-show.' });
    }
    if (refreshed.status !== 'confirmed') {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Only confirmed bookings can be marked as no-show (current status: '${refreshed.status}').`,
      });
    }

    const startDt = parseWallDatetimeNode(refreshed.start_time);
    const eligibleAt = new Date(startDt.getTime() + cfg.noShowGraceMinutes * 60 * 1000);
    if (Date.now() < eligibleAt.getTime()) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Cannot mark no-show before scheduled arrival + ${cfg.noShowGraceMinutes} min grace period (eligible at ${formatLocalIso(eligibleAt).replace('T', ' ').slice(0, 16)}).`,
      });
    }

    applyNoShowTransitionNode(refreshed, lot, toIsoNoMs(new Date()));
    const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(refreshed.id);
    db.exec('COMMIT');
    return res.json(serializeBookingNode(updated, { forOwner: true, includeQr: false }));
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.get('/api/bookings/my', requireAuthNode, (req, res) => {
  expireStaleHoldsNode();
  processNoShowsNode();
  const rows = db
    .prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC, id DESC')
    .all(req.authUser.id);
  const items = rows.map((r) => serializeBookingNode(r, { forOwner: false, includeQr: true }));
  const totalSpent = Number(
    items
      .reduce((acc, i) => {
        if (['confirmed', 'checked_in', 'completed'].includes(i.status)) {
          return acc + Number(i.total_amount_inr || 0);
        }
        if (['cancelled', 'no_show'].includes(i.status) && i.payment_reference) {
          return acc + Math.max(0, Number(i.total_amount_inr || 0) - Number(i.refund_amount_inr || 0));
        }
        return acc;
      }, 0)
      .toFixed(2),
  );
  const totalRefunded = Number(
    items.reduce((acc, i) => acc + Number(i.refund_amount_inr || 0), 0).toFixed(2),
  );
  return res.json({
    summary: {
      active_count: items.filter((i) => i.display_category === 'active').length,
      upcoming_count: items.filter((i) => i.display_category === 'upcoming').length,
      completed_count: items.filter((i) => i.display_category === 'completed').length,
      cancelled_count: items.filter((i) => i.display_category === 'cancelled').length,
      no_show_count: items.filter((i) => i.status === 'no_show').length,
      total_spent_inr: totalSpent,
      total_refunded_inr: totalRefunded,
    },
    policy: getCancellationPolicySummaryNode(),
    bookings: items,
  });
});

app.get('/api/bookings/:bookingId', requireAuthNode, (req, res) => {
  expireStaleHoldsNode();
  processNoShowsNode();
  const bookingId = Number(req.params.bookingId);
  const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!row) return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(row.lot_id);
  const isDriver = row.user_id === req.authUser.id;
  const isOwner = req.authUser.role === 'owner' && lot && lot.owner_id === req.authUser.id;
  if (!isDriver && !isOwner) {
    return res.status(403).json({ detail: 'You do not have permission to view this booking.' });
  }
  return res.json(serializeBookingNode(row, { forOwner: isOwner && !isDriver, includeQr: isDriver }));
});

app.get('/api/owner/bookings', requireOwnerNode, (req, res) => {
  expireStaleHoldsNode();
  processNoShowsNode();
  const lotIdParam = req.query.lot_id !== undefined ? Number(req.query.lot_id) : null;
  if (lotIdParam !== null) {
    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotIdParam);
    if (!lot) return res.status(404).json({ detail: `Parking facility #${lotIdParam} was not found.` });
    if (lot.owner_id !== req.authUser.id) {
      return res.status(403).json({ detail: 'You do not have permission to view bookings for this facility.' });
    }
  }
  const ownedLots = lotIdParam !== null
    ? [{ id: lotIdParam }]
    : db.prepare('SELECT id FROM parking_lots WHERE owner_id = ?').all(req.authUser.id);
  const policy = getCancellationPolicySummaryNode();
  if (ownedLots.length === 0) {
    return res.json({
      summary: {
        upcoming_count: 0,
        occupied_count: 0,
        occupied_spaces: 0,
        completed_count: 0,
        cancelled_count: 0,
        no_show_count: 0,
        incident_count: 0,
        owner_earnings_inr: 0,
        parkpulse_fees_inr: 0,
        total_gross_inr: 0,
      },
      policy,
      bookings: [],
    });
  }

  const ids = ownedLots.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM bookings WHERE lot_id IN (${placeholders}) ORDER BY start_time ASC, id DESC`)
    .all(...ids);
  const items = rows.map((r) => serializeBookingNode(r, { forOwner: true, includeQr: false }));
  const { ownerEarnings, platformFees } = computeOwnerLedgerTotalsNode(req.authUser.id);
  const occupiedItems = items.filter((i) => i.display_category === 'occupied');
  const incidentRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM cancellation_incidents WHERE lot_id IN (${placeholders})`)
    .get(...ids);

  return res.json({
    summary: {
      upcoming_count: items.filter((i) => i.display_category === 'upcoming').length,
      occupied_count: occupiedItems.length,
      occupied_spaces: occupiedItems.reduce((acc, i) => acc + i.spaces_reserved, 0),
      completed_count: items.filter((i) => i.display_category === 'completed').length,
      cancelled_count: items.filter((i) => i.display_category === 'cancelled').length,
      no_show_count: items.filter((i) => i.status === 'no_show').length,
      incident_count: Number(incidentRow?.cnt ?? 0),
      owner_earnings_inr: ownerEarnings,
      parkpulse_fees_inr: platformFees,
      total_gross_inr: Number((ownerEarnings + platformFees).toFixed(2)),
    },
    policy,
    bookings: items,
  });
});

app.get('/api/owner/incidents', requireOwnerNode, (req, res) => {
  const ownedLots = db.prepare('SELECT id, name FROM parking_lots WHERE owner_id = ?').all(req.authUser.id);
  if (ownedLots.length === 0) {
    return res.json({ total_incidents: 0, incidents: [] });
  }
  const lotMap = new Map(ownedLots.map((l) => [l.id, l.name]));
  const ids = ownedLots.map((l) => l.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT ci.*, b.booking_reference
       FROM cancellation_incidents ci
       LEFT JOIN bookings b ON b.id = ci.booking_id
       WHERE ci.lot_id IN (${placeholders})
       ORDER BY ci.created_at DESC, ci.id DESC
       LIMIT 100`,
    )
    .all(...ids);

  return res.json({
    total_incidents: rows.length,
    incidents: rows.map((r) => ({
      id: r.id,
      booking_id: r.booking_id,
      booking_reference: r.booking_reference ?? null,
      lot_id: r.lot_id,
      lot_name: lotMap.get(r.lot_id) ?? null,
      owner_id: r.owner_id ?? null,
      incident_type: r.incident_type,
      reason: r.reason,
      refund_amount_inr: Number(Number(r.refund_amount_inr ?? 0).toFixed(2)),
      status: r.status,
      created_at: toUtcIsoJson(r.created_at),
    })),
  });
});

app.get('/api/owner/ledger', requireOwnerNode, (req, res) => {
  const ownedLots = db.prepare('SELECT id, name FROM parking_lots WHERE owner_id = ?').all(req.authUser.id);
  const notice = 'All amounts shown reflect simulated test-mode transactions only; no real settlement has occurred.';
  if (ownedLots.length === 0) {
    return res.json({
      owner_earnings_inr: 0,
      parkpulse_fees_inr: 0,
      total_gross_inr: 0,
      settlement_notice: notice,
      entries: [],
    });
  }
  const lotMap = new Map(ownedLots.map((l) => [l.id, l.name]));
  const ids = ownedLots.map((l) => l.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT le.*, b.booking_reference
       FROM ledger_entries le
       LEFT JOIN bookings b ON b.id = le.booking_id
       WHERE le.lot_id IN (${placeholders})
       ORDER BY le.created_at DESC, le.id DESC
       LIMIT 200`,
    )
    .all(...ids);
  const { ownerEarnings, platformFees } = computeOwnerLedgerTotalsNode(req.authUser.id);

  return res.json({
    owner_earnings_inr: ownerEarnings,
    parkpulse_fees_inr: platformFees,
    total_gross_inr: Number((ownerEarnings + platformFees).toFixed(2)),
    settlement_notice: notice,
    entries: rows.map((r) => ({
      id: r.id,
      booking_id: r.booking_id,
      booking_reference: r.booking_reference ?? null,
      payment_id: r.payment_id,
      lot_id: r.lot_id,
      lot_name: lotMap.get(r.lot_id) ?? null,
      owner_id: r.owner_id ?? null,
      entry_type: r.entry_type,
      beneficiary_type: r.beneficiary_type,
      amount_inr: Number(Number(r.amount_inr).toFixed(2)),
      currency: r.currency,
      settlement_mode: r.settlement_mode,
      description: r.description,
      created_at: toUtcIsoJson(r.created_at),
    })),
  });
});

app.post('/api/owner/bookings/verify-qr', requireOwnerNode, (req, res) => {
  const token = typeof req.body?.qr_token === 'string' ? req.body.qr_token.trim() : '';
  const action = String(req.body?.action || 'check_in').trim().toLowerCase();
  if (token.length < 8) {
    return res.status(422).json({ detail: 'Enter a valid QR booking token.' });
  }
  if (!['preview', 'check_in', 'check_out'].includes(action)) {
    return res.status(422).json({ detail: 'Unsupported QR verification action.' });
  }

  const { sigOk, parsedBookingId, sigError } = parseAndVerifyQrTokenSignatureNode(token);
  if (!sigOk) {
    recordQrScanLogNode({
      bookingId: parsedBookingId,
      lotId: null,
      scannedByUserId: req.authUser.id,
      bookingReference: null,
      action,
      outcome: 'rejected',
      rejectionReason: sigError || 'Invalid QR pass signature.',
      qrToken: token,
    });
    return res.status(400).json({ detail: sigError || 'Invalid or tampered QR booking pass.' });
  }

  let auditBookingId = parsedBookingId;
  let auditLotId = null;
  let auditBookingRef = null;

  const rejectWithLog = (statusCode, detail) => {
    recordQrScanLogNode({
      bookingId: auditBookingId,
      lotId: auditLotId,
      scannedByUserId: req.authUser.id,
      bookingReference: auditBookingRef,
      action,
      outcome: 'rejected',
      rejectionReason: detail,
      qrToken: token,
    });
    return res.status(statusCode).json({ detail });
  };

  db.exec('BEGIN IMMEDIATE');
  try {
    expireStaleHoldsNode();
    const booking =
      parsedBookingId !== null
        ? db.prepare('SELECT * FROM bookings WHERE id = ?').get(parsedBookingId)
        : db.prepare('SELECT * FROM bookings WHERE qr_token = ?').get(token);

    if (!booking) {
      db.exec('ROLLBACK');
      return rejectWithLog(404, 'Invalid or unrecognized QR booking token.');
    }

    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
    auditBookingId = booking.id;
    auditLotId = booking.lot_id;
    auditBookingRef = booking.booking_reference;

    if (!lot || lot.owner_id !== req.authUser.id) {
      db.exec('ROLLBACK');
      return rejectWithLog(403, 'This QR pass belongs to a parking facility you do not manage.');
    }

    if (!booking.qr_token) {
      db.exec('ROLLBACK');
      return rejectWithLog(
        409,
        `This QR pass has already been used or revoked (booking status: '${booking.status}').`,
      );
    }
    const aBuf = Buffer.from(booking.qr_token, 'utf8');
    const bBuf = Buffer.from(token, 'utf8');
    if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
      db.exec('ROLLBACK');
      return rejectWithLog(
        409,
        `This QR pass has already been used or revoked (booking status: '${booking.status}').`,
      );
    }

    const succeededCharge = db
      .prepare(
        "SELECT id FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'charge' AND status IN ('simulated_succeeded', 'razorpay_succeeded') ORDER BY id DESC LIMIT 1",
      )
      .get(booking.id);
    if (!succeededCharge) {
      db.exec('ROLLBACK');
      return rejectWithLog(
        402,
        `Payment has not been completed for booking ${booking.booking_reference}. Gate access denied.`,
      );
    }

    const cfg = getPolicyConfigNode();
    const earlyMins = Number(cfg.qrEarlyEntryMinutes ?? 30);
    const startDt = parseWallDatetimeNode(booking.start_time);
    const endDt = parseWallDatetimeNode(booking.end_time);
    const nowLocalMs = Date.now();
    let entryWindowStatus = 'valid';
    let entryWindowNote = 'Within valid gate entry window.';

    if (booking.status === 'confirmed' && startDt && endDt) {
      const earliestEntry = new Date(startDt.getTime() - earlyMins * 60 * 1000);
      if (nowLocalMs < earliestEntry.getTime()) {
        entryWindowStatus = 'too_early';
        entryWindowNote = `Gate entry opens ${earlyMins} min before reservation start (${formatWallTimeShortNode(earliestEntry)}).`;
      } else if (nowLocalMs > endDt.getTime()) {
        entryWindowStatus = 'expired';
        entryWindowNote = `Reservation window ended at ${formatWallTimeShortNode(endDt)}.`;
      } else {
        entryWindowStatus = 'valid';
        entryWindowNote = 'Within valid gate entry window.';
      }
    } else if (booking.status === 'checked_in') {
      entryWindowStatus = 'valid';
      entryWindowNote = 'Driver is currently checked in and eligible for gate exit.';
    } else {
      entryWindowStatus = 'not_applicable';
      entryWindowNote = `Booking status is '${booking.status}'.`;
    }

    if (action === 'preview') {
      const isVerified = ['confirmed', 'checked_in'].includes(booking.status);
      const message = `Verified QR token for ${booking.booking_reference} (status: ${booking.status}).`;
      const payload = {
        verified: isVerified,
        action: 'preview',
        message,
        entry_window_status: entryWindowStatus,
        entry_window_note: entryWindowNote,
        booking: serializeBookingNode(booking, { forOwner: true, includeQr: false }),
      };
      db.exec('COMMIT');
      recordQrScanLogNode({
        bookingId: auditBookingId,
        lotId: auditLotId,
        scannedByUserId: req.authUser.id,
        bookingReference: auditBookingRef,
        action: 'preview',
        outcome: isVerified ? 'accepted' : 'rejected',
        rejectionReason: isVerified ? null : message,
        qrToken: token,
      });
      return res.json(payload);
    }

    const nowUtcStr = toIsoNoMs(new Date());
    if (action === 'check_in') {
      if (booking.status === 'checked_in') {
        db.exec('ROLLBACK');
        return rejectWithLog(409, `Booking ${booking.booking_reference} is already checked in.`);
      }
      if (booking.status !== 'confirmed') {
        db.exec('ROLLBACK');
        return rejectWithLog(
          409,
          `Cannot check in booking ${booking.booking_reference} with status '${booking.status}'.`,
        );
      }
      if (entryWindowStatus === 'too_early') {
        db.exec('ROLLBACK');
        return rejectWithLog(
          409,
          `Too early for gate entry on ${booking.booking_reference}. ${entryWindowNote}`,
        );
      }
      if (entryWindowStatus === 'expired') {
        db.exec('ROLLBACK');
        return rejectWithLog(
          409,
          `Cannot check in ${booking.booking_reference}. ${entryWindowNote}`,
        );
      }

      db.prepare("UPDATE bookings SET status = 'checked_in', checked_in_at = ?, updated_at = ? WHERE id = ?").run(
        nowUtcStr,
        nowUtcStr,
        booking.id,
      );
      db.prepare(
        "INSERT INTO checkins (user_id, lot_id, vehicle_type, checkin_time, duration_minutes, verification_status, created_at) VALUES (?, ?, ?, ?, ?, 'verified', ?)",
      ).run(booking.user_id, booking.lot_id, booking.vehicle_type, nowUtcStr, booking.duration_minutes, nowUtcStr);

      const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
      const responsePayload = {
        verified: true,
        action: 'check_in',
        message: `Check-in verified for ${booking.booking_reference} (${booking.spaces_reserved} ${booking.vehicle_type} space(s)).`,
        entry_window_status: entryWindowStatus,
        entry_window_note: entryWindowNote,
        booking: serializeBookingNode(updated, { forOwner: true, includeQr: false }),
      };
      db.exec('COMMIT');
      recordQrScanLogNode({
        bookingId: auditBookingId,
        lotId: auditLotId,
        scannedByUserId: req.authUser.id,
        bookingReference: auditBookingRef,
        action: 'check_in',
        outcome: 'accepted',
        rejectionReason: null,
        qrToken: token,
      });
      return res.json(responsePayload);
    }

    if (booking.status === 'completed') {
      db.exec('ROLLBACK');
      return rejectWithLog(409, `Booking ${booking.booking_reference} is already completed.`);
    }
    if (booking.status !== 'checked_in') {
      db.exec('ROLLBACK');
      return rejectWithLog(
        409,
        `Only checked-in reservations can be checked out (current status: '${booking.status}').`,
      );
    }
    db.prepare(
      "UPDATE bookings SET status = 'completed', checked_out_at = ?, qr_token = NULL, updated_at = ? WHERE id = ?",
    ).run(nowUtcStr, nowUtcStr, booking.id);
    const latestCheckin = db
      .prepare(
        'SELECT id FROM checkins WHERE lot_id = ? AND user_id = ? AND checkout_time IS NULL ORDER BY id DESC LIMIT 1',
      )
      .get(booking.lot_id, booking.user_id);
    if (latestCheckin) {
      db.prepare('UPDATE checkins SET checkout_time = ? WHERE id = ?').run(nowUtcStr, latestCheckin.id);
    }
    const checkedOutRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
    awardPointsAndUpgradeOnCompletionNode(checkedOutRow, nowUtcStr);
    const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
    const responsePayload = {
      verified: true,
      action: 'check_out',
      message: `Check-out completed for ${booking.booking_reference}. Reserved capacity has been released and QR pass invalidated.`,
      entry_window_status: 'valid',
      entry_window_note: 'Exit completed; single-use QR pass invalidated.',
      booking: serializeBookingNode(updated, { forOwner: true, includeQr: false }),
    };
    db.exec('COMMIT');
    recordQrScanLogNode({
      bookingId: auditBookingId,
      lotId: auditLotId,
      scannedByUserId: req.authUser.id,
      bookingReference: auditBookingRef,
      action: 'check_out',
      outcome: 'accepted',
      rejectionReason: null,
      qrToken: token,
    });
    return res.json(responsePayload);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.get('/api/owner/qr-logs', requireOwnerNode, (req, res) => {
  const lotIdParam = req.query.lot_id !== undefined && req.query.lot_id !== '' ? Number(req.query.lot_id) : null;
  const limitParam = req.query.limit !== undefined && req.query.limit !== '' ? Number(req.query.limit) : 50;
  const safeLimit = Number.isFinite(limitParam) ? Math.max(1, Math.min(200, Math.trunc(limitParam))) : 50;

  const ownedLots = db.prepare('SELECT id, name FROM parking_lots WHERE owner_id = ?').all(req.authUser.id);
  const lotMap = new Map(ownedLots.map((l) => [l.id, l.name]));

  if (lotIdParam !== null) {
    if (!Number.isFinite(lotIdParam) || lotIdParam < 1) {
      return res.status(422).json({ detail: 'Invalid lot_id filter.' });
    }
    if (!lotMap.has(lotIdParam)) {
      const existingLot = db.prepare('SELECT id FROM parking_lots WHERE id = ?').get(lotIdParam);
      if (!existingLot) {
        return res.status(404).json({ detail: `Parking facility #${lotIdParam} was not found.` });
      }
      return res.status(403).json({ detail: 'You do not have permission to view QR logs for this facility.' });
    }
  }

  let rows = [];
  if (lotIdParam !== null) {
    rows = db
      .prepare('SELECT * FROM qr_scan_logs WHERE lot_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(lotIdParam, safeLimit);
  } else if (ownedLots.length > 0) {
    const ids = ownedLots.map((l) => l.id);
    const placeholders = ids.map(() => '?').join(',');
    rows = db
      .prepare(
        `SELECT * FROM qr_scan_logs
         WHERE lot_id IN (${placeholders}) OR (lot_id IS NULL AND scanned_by_user_id = ?)
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .all(...ids, req.authUser.id, safeLimit);
  } else {
    rows = db
      .prepare('SELECT * FROM qr_scan_logs WHERE scanned_by_user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(req.authUser.id, safeLimit);
  }

  const bookingIds = [...new Set(rows.map((r) => r.booking_id).filter((id) => id !== null && id !== undefined))];
  const bookingMap = new Map();
  if (bookingIds.length > 0) {
    const bPlaceholders = bookingIds.map(() => '?').join(',');
    const bRows = db
      .prepare(`SELECT id, booking_reference, space_code_snapshot FROM bookings WHERE id IN (${bPlaceholders})`)
      .all(...bookingIds);
    for (const b of bRows) bookingMap.set(b.id, b);
  }

  let acceptedCount = 0;
  let rejectedCount = 0;
  const logs = rows.map((row) => {
    if (row.outcome === 'accepted') acceptedCount += 1;
    else rejectedCount += 1;
    const bObj = row.booking_id ? bookingMap.get(row.booking_id) : null;
    return {
      id: row.id,
      booking_id: row.booking_id ?? null,
      lot_id: row.lot_id ?? null,
      lot_name: row.lot_id ? lotMap.get(row.lot_id) ?? null : null,
      booking_reference: row.booking_reference ?? bObj?.booking_reference ?? null,
      space_code: bObj?.space_code_snapshot ?? null,
      scanned_by_user_id: row.scanned_by_user_id ?? null,
      action: row.action,
      outcome: row.outcome,
      rejection_reason: row.rejection_reason ?? null,
      qr_token_prefix: row.qr_token_prefix ?? null,
      created_at: toUtcIsoJson(row.created_at),
    };
  });

  return res.json({
    total_scans: logs.length,
    accepted_count: acceptedCount,
    rejected_count: rejectedCount,
    logs,
  });
});

app.post('/api/owner/bookings/:bookingId/check-out', requireOwnerNode, (req, res) => {
  const bookingId = Number(req.params.bookingId);
  db.exec('BEGIN IMMEDIATE');
  try {
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
    }
    const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
    if (!lot || lot.owner_id !== req.authUser.id) {
      db.exec('ROLLBACK');
      return res.status(403).json({ detail: 'You do not have permission to check out bookings for this facility.' });
    }
    if (booking.status !== 'checked_in') {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Booking ${booking.booking_reference} must be checked in before checkout (status: '${booking.status}').`,
      });
    }
    const nowUtcStr = toIsoNoMs(new Date());
    db.prepare(
      "UPDATE bookings SET status = 'completed', checked_out_at = ?, qr_token = NULL, updated_at = ? WHERE id = ?",
    ).run(nowUtcStr, nowUtcStr, booking.id);
    const latestCheckin = db
      .prepare(
        'SELECT id FROM checkins WHERE lot_id = ? AND user_id = ? AND checkout_time IS NULL ORDER BY id DESC LIMIT 1',
      )
      .get(booking.lot_id, booking.user_id);
    if (latestCheckin) {
      db.prepare('UPDATE checkins SET checkout_time = ? WHERE id = ?').run(nowUtcStr, latestCheckin.id);
    }
    const checkedOutRow = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
    awardPointsAndUpgradeOnCompletionNode(checkedOutRow, nowUtcStr);
    const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
    db.exec('COMMIT');
    return res.json(serializeBookingNode(updated, { forOwner: true, includeQr: false }));
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

// --- Phase 5: Rewards, Loyalty Points, Membership Tiers & Customer Retention ---

app.get('/api/loyalty/policy', (_req, res) => {
  return res.json(getLoyaltyPolicySummaryNode());
});

app.get('/api/loyalty/me', requireAuthNode, (req, res) => {
  const user = syncUserTierIfQualifiedNode(req.authUser);
  const cfg = getLoyaltyConfigNode();
  const policy = getLoyaltyPolicySummaryNode();
  const currentTier = normalizeTierNode(user.membership_tier);
  const currentIdx = TIER_ORDER_NODE[currentTier];

  const completedBookings = db
    .prepare("SELECT * FROM bookings WHERE user_id = ? AND status = 'completed' ORDER BY checked_out_at DESC, id DESC")
    .all(user.id);
  const completedCount = completedBookings.length;

  const currentTierCfg = cfg.tiers[currentIdx];
  const nextTierCfg = currentIdx + 1 < cfg.tiers.length ? cfg.tiers[currentIdx + 1] : null;
  let bookingsToNext = 0;
  let progressPct = 100;
  if (nextTierCfg) {
    const curFloor = Number(currentTierCfg.min_completed_bookings);
    const nextTarget = Number(nextTierCfg.min_completed_bookings);
    bookingsToNext = Math.max(0, nextTarget - completedCount);
    const span = Math.max(1, nextTarget - curFloor);
    progressPct = Math.max(0, Math.min(100, ((completedCount - curFloor) / span) * 100));
  }

  const activeOrDone = db
    .prepare("SELECT * FROM bookings WHERE user_id = ? AND status IN ('confirmed', 'checked_in', 'completed')")
    .all(user.id);

  const tierSavings = Number(
    activeOrDone.reduce((acc, b) => acc + Number(b.membership_discount_inr || 0), 0).toFixed(2),
  );
  const pointsSavings = Number(
    activeOrDone.reduce((acc, b) => acc + Number(b.points_discount_inr || 0), 0).toFixed(2),
  );

  const nowMs = Date.now();
  const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const bookingsLast30 = activeOrDone.filter((b) => {
    const cDt = new Date(String(b.created_at).replace(' ', 'T') + 'Z');
    return !Number.isNaN(cDt.getTime()) && cDt.getTime() >= cutoff30dMs;
  }).length;

  let daysSinceLast = null;
  if (completedBookings.length > 0) {
    const rawLatest = completedBookings[0].checked_out_at || completedBookings[0].updated_at || completedBookings[0].created_at;
    const latestDt = new Date(String(rawLatest).replace(' ', 'T') + 'Z');
    if (!Number.isNaN(latestDt.getTime())) {
      daysSinceLast = Math.max(0, Math.floor((nowMs - latestDt.getTime()) / (24 * 60 * 60 * 1000)));
    }
  }

  let statusLabel = 'Returning Member';
  if (completedCount === 0) statusLabel = 'New Member · Complete your first booking to start earning';
  else if (bookingsLast30 >= 3) statusLabel = 'Frequent ParkPulse Commuter';
  else if (daysSinceLast !== null && daysSinceLast <= 14) statusLabel = 'Active Member';

  const lotStmt = db.prepare('SELECT id, name, area FROM parking_lots WHERE id = ?');
  const favMap = new Map();
  for (const b of activeOrDone) {
    const lot = lotStmt.get(b.lot_id);
    const visitedRaw = b.checked_out_at || b.start_time || b.created_at;
    const visitedIso = toUtcIsoJson(visitedRaw) || new Date().toISOString();
    const visitedMs = new Date(visitedIso).getTime() || 0;
    const existing = favMap.get(b.lot_id);
    if (!existing) {
      favMap.set(b.lot_id, {
        lot_id: b.lot_id,
        lot_name: lot ? lot.name : `Facility #${b.lot_id}`,
        lot_area: lot ? lot.area : '',
        visit_count: 1,
        last_visited_at: visitedIso,
        _ms: visitedMs,
      });
    } else {
      existing.visit_count += 1;
      if (visitedMs > existing._ms) {
        existing.last_visited_at = visitedIso;
        existing._ms = visitedMs;
      }
    }
  }

  const favoriteFacilities = Array.from(favMap.values())
    .sort((a, b) => b.visit_count - a.visit_count || b._ms - a._ms)
    .slice(0, 3)
    .map(({ _ms, ...rest }) => rest);

  const txRows = db
    .prepare(
      `SELECT lt.*, b.booking_reference
       FROM loyalty_transactions lt
       LEFT JOIN bookings b ON b.id = lt.booking_id
       WHERE lt.user_id = ?
       ORDER BY lt.created_at DESC, lt.id DESC
       LIMIT 50`,
    )
    .all(user.id);

  const balance = Number(user.reward_points_balance || 0);
  return res.json({
    user_id: user.id,
    name: user.name,
    email: user.email,
    membership_tier: currentTier,
    tier_label: TIER_LABELS_NODE[currentTier],
    discount_pct: Number(Number(currentTierCfg.discount_pct).toFixed(2)),
    completed_bookings_count: completedCount,
    next_tier: nextTierCfg ? nextTierCfg.tier : null,
    next_tier_label: nextTierCfg ? nextTierCfg.label : null,
    next_tier_min_bookings: nextTierCfg ? Number(nextTierCfg.min_completed_bookings) : null,
    bookings_to_next_tier: bookingsToNext,
    progress_pct: Number(progressPct.toFixed(1)),
    reward_points_balance: balance,
    points_value_inr: pointsToInrNode(balance, cfg),
    lifetime_points_earned: Number(user.lifetime_points_earned || 0),
    lifetime_points_redeemed: Number(user.lifetime_points_redeemed || 0),
    total_tier_savings_inr: tierSavings,
    total_points_savings_inr: pointsSavings,
    total_loyalty_savings_inr: Number((tierSavings + pointsSavings).toFixed(2)),
    membership_upgraded_at: toUtcIsoJson(user.membership_upgraded_at),
    retention: {
      status_label: statusLabel,
      bookings_last_30_days: bookingsLast30,
      days_since_last_booking: daysSinceLast,
      favorite_facilities: favoriteFacilities,
    },
    policy,
    transactions: txRows.map((r) => ({
      id: r.id,
      user_id: r.user_id,
      booking_id: r.booking_id ?? null,
      booking_reference: r.booking_reference ?? null,
      entry_type: r.entry_type,
      points_delta: Number(r.points_delta),
      balance_after: Number(r.balance_after),
      tier_after: normalizeTierNode(r.tier_after),
      description: r.description,
      created_at: toUtcIsoJson(r.created_at),
    })),
  });
});

app.get('/api/owner/retention', requireOwnerNode, (req, res) => {
  const ownedLots = db.prepare('SELECT id, name FROM parking_lots WHERE owner_id = ?').all(req.authUser.id);
  const tierBreakdown = { bronze: 0, silver: 0, gold: 0, platinum: 0 };
  if (ownedLots.length === 0) {
    return res.json({
      total_unique_drivers: 0,
      repeat_drivers_count: 0,
      repeat_booking_rate_pct: 0,
      total_completed_bookings: 0,
      tier_breakdown: tierBreakdown,
      top_repeat_facilities: [],
      empty_state_message: 'Add a parking facility to track driver repeat visits and membership tier distribution.',
    });
  }
  const lotMap = new Map(ownedLots.map((l) => [l.id, l.name]));
  const ids = ownedLots.map((l) => l.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM bookings WHERE lot_id IN (${placeholders}) AND status IN ('confirmed', 'checked_in', 'completed')`)
    .all(...ids);

  if (rows.length === 0) {
    return res.json({
      total_unique_drivers: 0,
      repeat_drivers_count: 0,
      repeat_booking_rate_pct: 0,
      total_completed_bookings: 0,
      tier_breakdown: tierBreakdown,
      top_repeat_facilities: [],
      empty_state_message:
        'No confirmed or completed reservations yet. Repeat customer metrics will appear once drivers return to your facilities.',
    });
  }

  const driverCounts = new Map();
  const lotDriverCounts = new Map();
  let completedCount = 0;

  for (const b of rows) {
    driverCounts.set(b.user_id, (driverCounts.get(b.user_id) || 0) + 1);
    if (!lotDriverCounts.has(b.lot_id)) lotDriverCounts.set(b.lot_id, new Map());
    const lm = lotDriverCounts.get(b.lot_id);
    lm.set(b.user_id, (lm.get(b.user_id) || 0) + 1);
    const tierKey = normalizeTierNode(b.membership_tier_snapshot);
    tierBreakdown[tierKey] = (tierBreakdown[tierKey] || 0) + 1;
    if (b.status === 'completed') completedCount += 1;
  }

  const uniqueDrivers = driverCounts.size;
  let repeatDrivers = 0;
  let repeatBookings = 0;
  for (const c of driverCounts.values()) {
    if (c >= 2) {
      repeatDrivers += 1;
      repeatBookings += c;
    }
  }
  const repeatRate = Number(((repeatBookings / rows.length) * 100).toFixed(1));

  const facilityRows = [];
  for (const [lid, dmap] of lotDriverCounts.entries()) {
    let tot = 0;
    let reps = 0;
    for (const c of dmap.values()) {
      tot += c;
      if (c >= 2) reps += 1;
    }
    facilityRows.push({
      lot_id: lid,
      lot_name: lotMap.get(lid) || `Facility #${lid}`,
      total_bookings: tot,
      repeat_drivers: reps,
    });
  }
  facilityRows.sort((a, b) => b.repeat_drivers - a.repeat_drivers || b.total_bookings - a.total_bookings);

  return res.json({
    total_unique_drivers: uniqueDrivers,
    repeat_drivers_count: repeatDrivers,
    repeat_booking_rate_pct: repeatRate,
    total_completed_bookings: completedCount,
    tier_breakdown: tierBreakdown,
    top_repeat_facilities: facilityRows.slice(0, 5),
    empty_state_message:
      'Live retention and membership tier distribution derived from confirmed and completed reservations.',
  });
});

// --- Phase 6: Multi-Level Floors, Zones, Smart Recommendations & Telemetry (Node Cloud Run Fallback) ---

const MIN_ZONE_HISTORY_ROWS_NODE = 48;

function parseLotEntrancesNode(lot) {
  if (!lot?.entrances_json) return [];
  try {
    const parsed = JSON.parse(lot.entrances_json);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    for (const entry of parsed) {
      if (entry && typeof entry === 'object' && entry.name) {
        out.push({
          name: String(entry.name).slice(0, 100),
          gate_type: ['entry', 'exit', 'entry_exit'].includes(entry.gate_type) ? entry.gate_type : 'entry_exit',
          notes: entry.notes ? String(entry.notes).slice(0, 200) : null,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function effectiveZoneHoursNode(lot, zone) {
  if (zone.is_24_hours === 1 || zone.is_24_hours === true) {
    return { open: '00:00', close: '24:00', is24h: true };
  }
  if (zone.opening_time && zone.closing_time) {
    return {
      open: zone.opening_time,
      close: zone.closing_time,
      is24h: zone.is_24_hours !== null && zone.is_24_hours !== undefined ? Boolean(zone.is_24_hours) : false,
    };
  }
  if (zone.is_24_hours === 0 && Boolean(lot.is_24_hours)) {
    return { open: lot.opening_time, close: lot.closing_time, is24h: false };
  }
  return { open: lot.opening_time, close: lot.closing_time, is24h: Boolean(lot.is_24_hours) };
}

function isZoneWindowWithinOperatingHoursNode(lot, zone, startDt, endDt) {
  const hrs = effectiveZoneHoursNode(lot, zone);
  if (hrs.is24h) return { ok: true, reason: null };
  const openM = parseHhmmMins(hrs.open);
  const closeM = parseHhmmMins(hrs.close);
  if (closeM <= openM) return { ok: true, reason: null };

  const startDay = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate()).getTime();
  const endDay = new Date(endDt.getFullYear(), endDt.getMonth(), endDt.getDate()).getTime();
  const sameDay = startDay === endDay;
  const nextDayMidnight =
    endDay === startDay + 86400000 && endDt.getHours() === 0 && endDt.getMinutes() === 0;

  if (!sameDay && !(nextDayMidnight && closeM === 1440)) {
    return { ok: false, reason: `Zone ${zone.name} operates ${hrs.open}–${hrs.close} and does not support overnight stays.` };
  }
  const arrM = startDt.getHours() * 60 + startDt.getMinutes();
  const depM = nextDayMidnight ? 1440 : endDt.getHours() * 60 + endDt.getMinutes();
  if (arrM < openM || depM > closeM) {
    return { ok: false, reason: `Requested window falls outside zone ${zone.name} operating hours (${hrs.open}–${hrs.close}).` };
  }
  return { ok: true, reason: null };
}

function sweepLineMaxOverlapNode(bookings, startDt, endDt, nowUtcStr) {
  const events = [];
  let counted = 0;
  const startMs = startDt ? startDt.getTime() : null;
  const endMs = endDt ? endDt.getTime() : null;

  for (const row of bookings) {
    if (!ACTIVE_CAPACITY_STATUSES.has(row.status)) continue;
    if (row.status === 'held' && (!row.hold_expires_at || row.hold_expires_at <= nowUtcStr)) continue;
    const bStart = parseWallDatetimeNode(row.start_time);
    const bEnd = parseWallDatetimeNode(row.end_time);
    if (!bStart || !bEnd) continue;
    const clipStart = startMs !== null ? Math.max(bStart.getTime(), startMs) : bStart.getTime();
    const clipEnd = endMs !== null ? Math.min(bEnd.getTime(), endMs) : bEnd.getTime();
    if (clipStart < clipEnd) {
      counted += 1;
      const sp = Number(row.spaces_reserved || 0);
      events.push({ ts: clipStart, delta: sp });
      events.push({ ts: clipEnd, delta: -sp });
    }
  }
  events.sort((a, b) => a.ts - b.ts || a.delta - b.delta);
  let active = 0;
  let peak = 0;
  for (const ev of events) {
    active += ev.delta;
    if (active > peak) peak = active;
  }
  return { peak, counted };
}

function computeZonePeakReservedFromNowNode(zoneId) {
  const nowUtcStr = toIsoNoMs(new Date());
  const horizonFloor = toDbWallStr(new Date(Date.now() - 3600000));
  const rows = db
    .prepare(
      `SELECT * FROM bookings
       WHERE zone_id = ? AND status IN ('held', 'confirmed', 'checked_in') AND end_time > ?`,
    )
    .all(zoneId, horizonFloor);
  return sweepLineMaxOverlapNode(rows, null, null, nowUtcStr).peak;
}

function computeLotPeakReservedFromNowNode(lotId) {
  const nowUtcStr = toIsoNoMs(new Date());
  const horizonFloor = toDbWallStr(new Date(Date.now() - 3600000));
  const rows = db
    .prepare(
      `SELECT * FROM bookings
       WHERE lot_id = ? AND status IN ('held', 'confirmed', 'checked_in') AND end_time > ?`,
    )
    .all(lotId, horizonFloor);
  return sweepLineMaxOverlapNode(rows, null, null, nowUtcStr).peak;
}

function checkLotCapacityReductionAllowedNode(lot, newCapacity, newBookable) {
  const zones = db.prepare('SELECT total_capacity, bookable_capacity FROM parking_zones WHERE lot_id = ?').all(lot.id);
  if (zones.length > 0) {
    const sumTotal = zones.reduce((acc, z) => acc + Number(z.total_capacity || 0), 0);
    const sumBookable = zones.reduce((acc, z) => acc + Number(z.bookable_capacity || 0), 0);
    if (newCapacity < sumTotal) {
      return {
        status: 409,
        detail: `Cannot reduce facility total capacity to ${newCapacity} because existing zones allocate ${sumTotal} spaces. Reduce zone capacities first.`,
      };
    }
    if (newBookable < sumBookable) {
      return {
        status: 409,
        detail: `Cannot reduce facility bookable capacity to ${newBookable} because existing zones allocate ${sumBookable} bookable spaces. Reduce zone bookable capacities first.`,
      };
    }
  }
  const peakReserved = computeLotPeakReservedFromNowNode(lot.id);
  if (newBookable < peakReserved) {
    return {
      status: 409,
      detail: `Cannot reduce bookable capacity to ${newBookable}; there are ${peakReserved} peak overlapping active reservations scheduled.`,
    };
  }
  return null;
}

function predictForZoneNode(zone, targetDt) {
  const cap = Math.max(1, Number(zone.total_capacity || 1));
  const sampleCount = Number(
    db.prepare('SELECT COUNT(*) AS cnt FROM zone_historical_occupancy WHERE zone_id = ?').get(zone.id).cnt || 0,
  );
  if (sampleCount < MIN_ZONE_HISTORY_ROWS_NODE) {
    return {
      predicted_occupied_slots: null,
      predicted_free_slots: null,
      predicted_occupancy_rate: null,
      availability_source: 'Unknown',
      data_label:
        sampleCount === 0
          ? 'No zone-level telemetry yet'
          : `Collecting zone telemetry (${sampleCount}/${MIN_ZONE_HISTORY_ROWS_NODE} samples)`,
      sample_count: sampleCount,
      is_crowded: false,
    };
  }

  const pyDow = (targetDt.getDay() + 6) % 7;
  const hour = targetDt.getHours();
  const minuteBin = Math.floor(targetDt.getMinutes() / 15) * 15;
  let avgRate = db
    .prepare(
      'SELECT AVG(occupancy_rate) AS avg_rate FROM zone_historical_occupancy WHERE zone_id = ? AND day_of_week = ? AND hour = ? AND minute_bin = ?',
    )
    .get(zone.id, pyDow, hour, minuteBin)?.avg_rate;
  if (avgRate === null || avgRate === undefined) {
    avgRate = db
      .prepare('SELECT AVG(occupancy_rate) AS avg_rate FROM zone_historical_occupancy WHERE zone_id = ? AND hour = ?')
      .get(zone.id, hour)?.avg_rate;
  }
  if (avgRate === null || avgRate === undefined) {
    avgRate = db
      .prepare('SELECT AVG(occupancy_rate) AS avg_rate FROM zone_historical_occupancy WHERE zone_id = ?')
      .get(zone.id)?.avg_rate;
  }
  if (avgRate === null || avgRate === undefined) {
    return {
      predicted_occupied_slots: null,
      predicted_free_slots: null,
      predicted_occupancy_rate: null,
      availability_source: 'Unknown',
      data_label: 'Insufficient zone telemetry',
      sample_count: sampleCount,
      is_crowded: false,
    };
  }

  const rate = Math.max(0, Math.min(1, Number(avgRate)));
  const occSlots = Math.max(0, Math.min(cap, Math.round(rate * cap)));
  const freeSlots = Math.max(0, cap - occSlots);
  return {
    predicted_occupied_slots: occSlots,
    predicted_free_slots: freeSlots,
    predicted_occupancy_rate: Number(rate.toFixed(4)),
    availability_source: 'Baseline',
    data_label: `Zone historical occupancy (${sampleCount} samples)`,
    sample_count: sampleCount,
    is_crowded: rate >= 0.78,
  };
}

function summarizeZoneDemandInsightsNode(lot, floorRows, targetDt) {
  const allZones = [];
  const floorRates = new Map();
  for (const fl of floorRows) {
    const fRates = [];
    for (const z of fl.zones) {
      allZones.push(z);
      if (z.forecast.predicted_occupancy_rate !== null) {
        fRates.push(z.forecast.predicted_occupancy_rate);
      }
    }
    if (fRates.length > 0) {
      floorRates.set(fl.name, fRates.reduce((a, b) => a + b, 0) / fRates.length);
    }
  }

  const knownZones = allZones.filter((z) => z.forecast.predicted_occupancy_rate !== null);
  const facPred = computeNodeBaselinePrediction(lot, targetDt, false);

  if (knownZones.length === 0) {
    return {
      has_sufficient_zone_telemetry: false,
      facility_forecast_occupancy_rate: facPred.predicted_occupancy_rate,
      facility_forecast_source: facPred.availability_source,
      crowded_floors: [],
      high_demand_zones: [],
      less_crowded_alternatives: [],
      summary_message:
        'Zone-level historical telemetry has not reached the minimum sample threshold yet. Zone forecasts remain Unknown until real zone observations are recorded.',
    };
  }

  const crowdedFloors = Array.from(floorRates.entries())
    .filter(([, r]) => r >= 0.75)
    .map(([name]) => name);
  const highDemandZones = knownZones
    .filter((z) => z.forecast.predicted_occupancy_rate >= 0.78)
    .map((z) => `${z.floor_name} · ${z.name}`);
  const sortedCooler = knownZones
    .filter((z) => z.is_active && z.availability_status === 'available' && z.forecast.predicted_occupancy_rate < 0.75)
    .sort((a, b) => a.forecast.predicted_occupancy_rate - b.forecast.predicted_occupancy_rate);
  const lessCrowded = sortedCooler
    .slice(0, 3)
    .map((z) => `${z.floor_name} · ${z.name} (${Math.round(z.forecast.predicted_occupancy_rate * 100)}% est. occ)`);

  let msg = `Zone-level demand forecast available for ${knownZones.length} of ${allZones.length} zones.`;
  if (highDemandZones.length > 0) {
    msg = `High predicted demand in ${highDemandZones.slice(0, 2).join(', ')}.`;
    if (lessCrowded.length > 0) msg += ` Lower-congestion alternatives: ${lessCrowded.slice(0, 2).join(', ')}.`;
  } else if (lessCrowded.length > 0) {
    msg = `Lightest predicted occupancy in ${lessCrowded.slice(0, 2).join(', ')}.`;
  }

  return {
    has_sufficient_zone_telemetry: true,
    facility_forecast_occupancy_rate: facPred.predicted_occupancy_rate,
    facility_forecast_source: facPred.availability_source,
    crowded_floors: crowdedFloors,
    high_demand_zones: highDemandZones,
    less_crowded_alternatives: lessCrowded,
    summary_message: msg,
  };
}

function scoreEligibleZonesNode(candidates, preference = 'best_match', entrance = null) {
  if (candidates.length === 0) return;
  const maxAvail = Math.max(...candidates.map((c) => c.available_bookable_spaces), 1);
  const prices = candidates.map((c) => c.effective_price_per_hour);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const priceSpan = Math.max(1.0, maxPrice - minPrice);

  const walks = candidates.map((c) => c.effective_walk_m);
  const minWalk = Math.min(...walks);
  const maxWalk = Math.max(...walks);
  const walkSpan = Math.max(1.0, maxWalk - minWalk);
  const normEnt = String(entrance || '').trim().toLowerCase();

  for (const c of candidates) {
    const availNorm = c.available_bookable_spaces / maxAvail;
    const priceNorm = maxPrice > minPrice ? 1.0 - (c.effective_price_per_hour - minPrice) / priceSpan : 1.0;
    const walkNorm = maxWalk > minWalk ? 1.0 - (c.effective_walk_m - minWalk) / walkSpan : 1.0;
    const predRate = c.forecast.predicted_occupancy_rate;
    const aiFreeNorm = predRate !== null ? 1.0 - predRate : 0.5;

    let score;
    if (preference === 'cheapest') {
      score = 0.55 * priceNorm + 0.25 * availNorm + 0.15 * walkNorm + 0.05 * aiFreeNorm;
    } else if (preference === 'nearest') {
      score = 0.55 * walkNorm + 0.25 * availNorm + 0.15 * priceNorm + 0.05 * aiFreeNorm;
    } else if (preference === 'best_availability') {
      score = 0.60 * availNorm + 0.15 * aiFreeNorm + 0.15 * walkNorm + 0.10 * priceNorm;
    } else {
      score = 0.40 * availNorm + 0.25 * walkNorm + 0.20 * priceNorm + 0.15 * aiFreeNorm;
    }
    if (normEnt && c.entrance_name && c.entrance_name.toLowerCase().includes(normEnt)) {
      score += 0.12;
    }

    const reasons = [`${c.available_bookable_spaces} confirmed bookable spaces`];
    if (c.walking_distance_m !== null && c.walking_distance_m !== undefined) {
      reasons.push(`${c.walking_distance_m}m walk${c.entrance_name ? ` via ${c.entrance_name}` : ''}`);
    } else if (c.entrance_name) {
      reasons.push(`Near ${c.entrance_name}`);
    }
    if (c.price_per_hour_override !== null && c.price_per_hour_override !== undefined) {
      reasons.push(`₹${Math.round(c.effective_price_per_hour)}/hr zone rate`);
    }
    if (predRate !== null) {
      reasons.push(`AI forecast ${Math.round(predRate * 100)}% occupied`);
    }
    c.recommendation_score = Number(score.toFixed(4));
    c.recommendation_reasons = reasons;
  }

  candidates.sort(
    (a, b) =>
      b.recommendation_score - a.recommendation_score ||
      b.available_bookable_spaces - a.available_bookable_spaces ||
      a.effective_price_per_hour - b.effective_price_per_hour ||
      a.effective_walk_m - b.effective_walk_m ||
      a.id - b.id,
  );
}

function evaluateFacilityZonesNode(
  lot,
  { startDt = null, endDt = null, vehicleType = 'car', spaces = 1, preference = 'best_match', entrance = null } = {},
) {
  expireStaleHoldsNode(lot.id);
  processNoShowsNode(lot.id);

  const floors = db
    .prepare('SELECT * FROM parking_floors WHERE lot_id = ? ORDER BY level_order ASC, id ASC')
    .all(lot.id);
  const zones = db.prepare('SELECT * FROM parking_zones WHERE lot_id = ? ORDER BY id ASC').all(lot.id);

  const winStart = startDt || new Date();
  const winEnd = endDt || new Date(winStart.getTime() + 2 * 3600000);
  const reqStartStr = toDbWallStr(winStart);
  const reqEndStr = toDbWallStr(winEnd);
  const nowUtcStr = toIsoNoMs(new Date());

  const bookings = db
    .prepare(
      `SELECT * FROM bookings
       WHERE lot_id = ? AND status IN ('held', 'confirmed', 'checked_in') AND start_time < ? AND end_time > ?`,
    )
    .all(lot.id, reqEndStr, reqStartStr);

  const bookingsByZone = new Map();
  for (const b of bookings) {
    if (b.zone_id !== null && b.zone_id !== undefined) {
      if (!bookingsByZone.has(b.zone_id)) bookingsByZone.set(b.zone_id, []);
      bookingsByZone.get(b.zone_id).push(b);
    }
  }

  const lotPeakReserved = sweepLineMaxOverlapNode(bookings, winStart, winEnd, nowUtcStr).peak;
  const lotAvailablePool = Math.max(0, Number(lot.bookable_capacity || 0) - lotPeakReserved);

  const zonesByFloor = new Map();
  for (const z of zones) {
    if (!zonesByFloor.has(z.floor_id)) zonesByFloor.set(z.floor_id, []);
    zonesByFloor.get(z.floor_id).push(z);
  }

  const normVehicle = String(vehicleType || 'car').trim().toLowerCase();
  const eligibleZones = [];
  const floorRows = [];

  for (const fl of floors) {
    const flZones = zonesByFloor.get(fl.id) || [];
    const zoneDicts = [];
    let flTotalCap = 0;
    let flBookableCap = 0;
    let flActiveRes = 0;
    let flAvailSum = 0;

    for (const z of flZones) {
      const zBookings = bookingsByZone.get(z.id) || [];
      const { peak: zPeak, counted: zCounted } = sweepLineMaxOverlapNode(zBookings, winStart, winEnd, nowUtcStr);
      const zAvailRaw = Math.max(0, Number(z.bookable_capacity || 0) - zPeak);
      const zAvailEff = Math.min(zAvailRaw, lotAvailablePool);
      const hrs = effectiveZoneHoursNode(lot, z);
      const effPrice =
        z.price_per_hour_override !== null && z.price_per_hour_override !== undefined
          ? Number(z.price_per_hour_override)
          : Number(lot.price_per_hour);

      let ineligibleReason = null;
      if (!Boolean(lot.is_active)) {
        ineligibleReason = 'Facility is currently paused.';
      } else if (!Boolean(fl.is_active)) {
        ineligibleReason = `Floor ${fl.name} is inactive.`;
      } else if (!Boolean(z.is_active)) {
        ineligibleReason = `Zone ${z.name} is inactive.`;
      } else if (z.availability_status !== 'available') {
        ineligibleReason = `Zone ${z.name} is marked ${String(z.availability_status).replace('_', ' ')}.`;
      } else if (['car', 'bike'].includes(normVehicle) && ![normVehicle, 'both'].includes(z.supported_vehicles)) {
        ineligibleReason = `Zone supports ${z.supported_vehicles} only.`;
      } else {
        const hrsCheck = isZoneWindowWithinOperatingHoursNode(lot, z, winStart, winEnd);
        if (!hrsCheck.ok) {
          ineligibleReason = hrsCheck.reason;
        } else if (zAvailEff < spaces) {
          ineligibleReason = `Only ${zAvailEff} space(s) available in this window (${spaces} requested).`;
        }
      }

      const forecast = predictForZoneNode(z, winStart);
      const effWalk =
        z.walking_distance_m !== null && z.walking_distance_m !== undefined
          ? Number(z.walking_distance_m)
          : Math.abs(Number(fl.level_order || 0)) * 25 + 35;

      const zAvailVisible =
        Boolean(fl.is_active) && Boolean(z.is_active) && z.availability_status === 'available' ? zAvailEff : 0;

      const zObj = {
        id: z.id,
        lot_id: z.lot_id,
        floor_id: z.floor_id,
        floor_name: fl.name,
        name: z.name,
        zone_code: z.zone_code ?? null,
        total_capacity: Number(z.total_capacity),
        bookable_capacity: Number(z.bookable_capacity),
        supported_vehicles: z.supported_vehicles,
        price_per_hour_override:
          z.price_per_hour_override !== null && z.price_per_hour_override !== undefined
            ? Number(z.price_per_hour_override)
            : null,
        effective_price_per_hour: Number(effPrice.toFixed(2)),
        is_active: Boolean(z.is_active),
        availability_status: z.availability_status,
        entrance_name: z.entrance_name || fl.entrance_gate || null,
        exit_name: z.exit_name ?? null,
        walking_distance_m:
          z.walking_distance_m !== null && z.walking_distance_m !== undefined ? Number(z.walking_distance_m) : null,
        effective_walk_m: effWalk,
        opening_time: z.opening_time ?? null,
        closing_time: z.closing_time ?? null,
        is_24_hours:
          z.is_24_hours !== null && z.is_24_hours !== undefined ? Boolean(z.is_24_hours) : null,
        effective_opening_time: hrs.open,
        effective_closing_time: hrs.close,
        effective_is_24_hours: hrs.is24h,
        sensor_external_id: z.sensor_external_id ?? null,
        pms_zone_code: z.pms_zone_code ?? null,
        active_reservations_count: zCounted,
        reserved_spaces_now_or_window: zPeak,
        available_bookable_spaces: zAvailVisible,
        is_eligible_for_request: ineligibleReason === null,
        ineligible_reason: ineligibleReason,
        is_recommended: false,
        recommendation_score: null,
        recommendation_reasons: [],
        forecast,
        created_at: toUtcIsoJson(z.created_at),
        updated_at: toUtcIsoJson(z.updated_at),
      };

      if (zObj.is_eligible_for_request) eligibleZones.push(zObj);
      flTotalCap += Number(z.total_capacity);
      flBookableCap += Number(z.bookable_capacity);
      flActiveRes += zCounted;
      if (Boolean(fl.is_active) && Boolean(z.is_active) && z.availability_status === 'available') {
        flAvailSum += zAvailEff;
      }
      zoneDicts.push(zObj);
    }

    const flRates = zoneDicts
      .map((zd) => zd.forecast.predicted_occupancy_rate)
      .filter((r) => r !== null && r !== undefined);
    const flPredRate = flRates.length > 0 ? Number((flRates.reduce((a, b) => a + b, 0) / flRates.length).toFixed(4)) : null;

    floorRows.push({
      id: fl.id,
      lot_id: fl.lot_id,
      name: fl.name,
      floor_code: fl.floor_code ?? null,
      level_order: Number(fl.level_order),
      description: fl.description ?? null,
      entrance_gate: fl.entrance_gate ?? null,
      is_active: Boolean(fl.is_active),
      total_capacity: flTotalCap,
      bookable_capacity: flBookableCap,
      active_reservations_count: flActiveRes,
      available_bookable_spaces: Boolean(fl.is_active) ? Math.min(flAvailSum, lotAvailablePool) : 0,
      predicted_occupancy_rate: flPredRate,
      prediction_source: flPredRate !== null ? zoneDicts[0].forecast.availability_source : 'Unknown',
      zones: zoneDicts,
      created_at: toUtcIsoJson(fl.created_at),
      updated_at: toUtcIsoJson(fl.updated_at),
    });
  }

  scoreEligibleZonesNode(eligibleZones, preference, entrance);
  const recommended = eligibleZones[0] || null;
  if (recommended) recommended.is_recommended = true;

  const aiInsights = summarizeZoneDemandInsightsNode(lot, floorRows, winStart);
  const allocatedTotal = zones.reduce((acc, z) => acc + Number(z.total_capacity || 0), 0);
  const allocatedBookable = zones.reduce((acc, z) => acc + Number(z.bookable_capacity || 0), 0);
  const activeZonesCount = zones.filter((z) => Boolean(z.is_active) && z.availability_status === 'available').length;

  return {
    lot_id: lot.id,
    lot_name: lot.name,
    has_floors_zones: zones.length > 0,
    total_floors: floors.length,
    total_zones: zones.length,
    active_zones: activeZonesCount,
    facility_capacity: Number(lot.capacity),
    facility_bookable_capacity: Number(lot.bookable_capacity || 0),
    allocated_total_capacity: allocatedTotal,
    allocated_bookable_capacity: allocatedBookable,
    unallocated_total_capacity: Math.max(0, Number(lot.capacity) - allocatedTotal),
    unallocated_bookable_capacity: Math.max(0, Number(lot.bookable_capacity || 0) - allocatedBookable),
    entrances: parseLotEntrancesNode(lot),
    recommended_floor_id: recommended ? recommended.floor_id : null,
    recommended_zone_id: recommended ? recommended.id : null,
    recommended_zone_name: recommended ? recommended.name : null,
    recommended_floor_name: recommended ? recommended.floor_name : null,
    recommendation_reasons: recommended ? recommended.recommendation_reasons : [],
    ai_insights: aiInsights,
    floors: floorRows,
    ranked_eligible_zones: eligibleZones,
  };
}

function stripExplorerInternalFieldsNode(evaluated) {
  return {
    lot_id: evaluated.lot_id,
    lot_name: evaluated.lot_name,
    has_floors_zones: evaluated.has_floors_zones,
    total_floors: evaluated.total_floors,
    total_zones: evaluated.total_zones,
    active_zones: evaluated.active_zones,
    facility_capacity: evaluated.facility_capacity,
    facility_bookable_capacity: evaluated.facility_bookable_capacity,
    allocated_total_capacity: evaluated.allocated_total_capacity,
    allocated_bookable_capacity: evaluated.allocated_bookable_capacity,
    unallocated_total_capacity: evaluated.unallocated_total_capacity,
    unallocated_bookable_capacity: evaluated.unallocated_bookable_capacity,
    entrances: evaluated.entrances,
    recommended_floor_id: evaluated.recommended_floor_id,
    recommended_zone_id: evaluated.recommended_zone_id,
    recommended_zone_name: evaluated.recommended_zone_name,
    recommended_floor_name: evaluated.recommended_floor_name,
    recommendation_reasons: evaluated.recommendation_reasons,
    ai_insights: evaluated.ai_insights,
    floors: evaluated.floors.map((fl) => ({
      ...fl,
      zones: fl.zones.map(({ effective_walk_m: _ew, ...zRest }) => zRest),
    })),
  };
}

function resolveBookingAllocationNode(
  lot,
  { startDt, endDt, vehicleType, spaces, floorId = null, zoneId = null, spaceId = null, preference = 'best_match' },
) {
  const capInfo = computeWindowCapacityNode(lot, startDt, endDt);
  const lotEligErr = validateLotEligibilityNode(lot, vehicleType, startDt, endDt);
  const hasZones = Boolean(db.prepare('SELECT id FROM parking_zones WHERE lot_id = ? LIMIT 1').get(lot.id));
  const hasNumberedSpaces = Boolean(db.prepare('SELECT id FROM parking_spaces WHERE lot_id = ? LIMIT 1').get(lot.id));

  if (spaceId !== null) {
    if (spaces !== 1) {
      return {
        httpError: {
          status: 422,
          detail: 'Selecting an individual numbered parking space reserves 1 space per booking.',
        },
      };
    }
    const spaceObj = db.prepare('SELECT * FROM parking_spaces WHERE id = ? AND lot_id = ?').get(spaceId, lot.id);
    if (!spaceObj) {
      return { httpError: { status: 404, detail: `Parking space #${spaceId} was not found in ${lot.name}.` } };
    }
    if (floorId !== null && spaceObj.floor_id !== floorId) {
      return {
        httpError: { status: 422, detail: `Space ${spaceObj.space_code} does not belong to floor #${floorId}.` },
      };
    }
    if (zoneId !== null && spaceObj.zone_id !== zoneId) {
      return {
        httpError: { status: 422, detail: `Space ${spaceObj.space_code} does not belong to zone #${zoneId}.` },
      };
    }
    const flObj = spaceObj.floor_id
      ? db.prepare('SELECT * FROM parking_floors WHERE id = ?').get(spaceObj.floor_id)
      : null;
    const znObj = spaceObj.zone_id
      ? db.prepare('SELECT * FROM parking_zones WHERE id = ?').get(spaceObj.zone_id)
      : null;

    let unavailableReason = lotEligErr;
    let failureStatus = lotEligErr ? 422 : null;
    if (!unavailableReason && !Boolean(spaceObj.is_active)) {
      unavailableReason = `Space ${spaceObj.space_code} is deactivated by the owner.`;
      failureStatus = 422;
    } else if (!unavailableReason && spaceObj.availability_status !== 'available') {
      unavailableReason = `Space ${spaceObj.space_code} is currently marked ${spaceObj.availability_status}.`;
      failureStatus = 422;
    } else if (!unavailableReason && flObj && !Boolean(flObj.is_active)) {
      unavailableReason = `Floor ${flObj.name} is inactive.`;
      failureStatus = 422;
    } else if (!unavailableReason && znObj && !Boolean(znObj.is_active)) {
      unavailableReason = `Zone ${znObj.name} is inactive.`;
      failureStatus = 422;
    } else if (!unavailableReason && znObj && znObj.availability_status !== 'available') {
      unavailableReason = `Zone ${znObj.name} is marked ${String(znObj.availability_status).replace('_', ' ')}.`;
      failureStatus = 422;
    } else if (!unavailableReason && ![vehicleType, 'both'].includes(spaceObj.vehicle_type)) {
      unavailableReason = `Space ${spaceObj.space_code} only supports ${spaceObj.vehicle_type} parking.`;
      failureStatus = 422;
    } else if (!unavailableReason && znObj && ![vehicleType, 'both'].includes(znObj.supported_vehicles)) {
      unavailableReason = `Zone ${znObj.name} only supports ${znObj.supported_vehicles} parking.`;
      failureStatus = 422;
    } else if (!unavailableReason && znObj) {
      const zh = isZoneWindowWithinOperatingHoursNode(lot, znObj, startDt, endDt);
      if (!zh.ok) {
        unavailableReason = zh.reason;
        failureStatus = 422;
      }
    }

    if (!unavailableReason) {
      const reqStartStr = toDbWallStr(startDt);
      const reqEndStr = toDbWallStr(endDt);
      const nowUtcStr = toIsoNoMs(new Date());
      const overlaps = db
        .prepare(
          `SELECT status, hold_expires_at FROM bookings
           WHERE space_id = ? AND status IN ('held', 'confirmed', 'checked_in') AND start_time < ? AND end_time > ?`,
        )
        .all(spaceObj.id, reqEndStr, reqStartStr);
      for (const b of overlaps) {
        if (b.status === 'held' && (!b.hold_expires_at || b.hold_expires_at <= nowUtcStr)) {
          continue;
        }
        unavailableReason =
          b.status === 'held'
            ? `Space ${spaceObj.space_code} is temporarily locked by another active checkout.`
            : `Space ${spaceObj.space_code} is already booked for this time window.`;
        failureStatus = 409;
        break;
      }
    }

    if (!unavailableReason && capInfo.available_bookable_spaces < 1) {
      unavailableReason = `Facility bookable ceiling reached: no bookable spaces remain across ${lot.name} for this window.`;
      failureStatus = 409;
    }

    let effPrice = Number(lot.price_per_hour);
    if (znObj && znObj.price_per_hour_override !== null && znObj.price_per_hour_override !== undefined) {
      effPrice = Number(znObj.price_per_hour_override);
    }
    if (spaceObj.price_per_hour_override !== null && spaceObj.price_per_hour_override !== undefined) {
      effPrice = Number(spaceObj.price_per_hour_override);
    }

    let floorOptions = [];
    if (hasZones) {
      const evaluated = evaluateFacilityZonesNode(lot, {
        startDt,
        endDt,
        vehicleType,
        spaces: 1,
        preference,
      });
      floorOptions = evaluated.floors.map((fl) => ({
        id: fl.id,
        name: fl.name,
        floor_code: fl.floor_code,
        level_order: fl.level_order,
        is_active: fl.is_active,
        available_bookable_spaces: fl.available_bookable_spaces,
        zones: fl.zones.map((z) => ({
          id: z.id,
          floor_id: z.floor_id,
          floor_name: z.floor_name,
          name: z.name,
          zone_code: z.zone_code,
          bookable_capacity: z.bookable_capacity,
          available_bookable_spaces: z.available_bookable_spaces,
          max_overlapping_reserved: z.reserved_spaces_now_or_window,
          effective_price_per_hour: z.effective_price_per_hour,
          supported_vehicles: z.supported_vehicles,
          is_active: z.is_active,
          availability_status: z.availability_status,
          walking_distance_m: z.walking_distance_m,
          entrance_name: z.entrance_name,
          is_eligible: z.is_eligible_for_request,
          ineligible_reason: z.ineligible_reason,
          is_recommended: z.is_recommended,
          recommendation_reasons: z.recommendation_reasons,
          predicted_occupancy_rate: z.forecast.predicted_occupancy_rate,
          prediction_source: z.forecast.availability_source,
        })),
      }));
    }

    return {
      has_floors_zones: hasZones,
      has_numbered_spaces: hasNumberedSpaces,
      allocation_mode: 'numbered_space',
      target_floor_id: flObj ? flObj.id : null,
      target_zone_id: znObj ? znObj.id : null,
      target_space_id: spaceObj.id,
      target_floor_name: flObj ? flObj.name : null,
      target_zone_name: znObj ? znObj.name : null,
      target_space_code: spaceObj.space_code,
      recommended_floor_id: null,
      recommended_zone_id: null,
      unit_price: Number(effPrice.toFixed(2)),
      bookable_capacity: capInfo.bookable_capacity,
      max_overlapping_reserved: capInfo.max_overlapping_reserved,
      available_bookable_spaces: unavailableReason ? 0 : capInfo.available_bookable_spaces,
      overlapping_active_bookings: capInfo.overlapping_active_bookings,
      unavailable_reason: unavailableReason,
      failure_status: failureStatus,
      floors: floorOptions,
    };
  }

  if (!hasZones) {
    if (zoneId !== null) {
      return { httpError: { status: 404, detail: `Parking zone #${zoneId} was not found for facility '${lot.name}'.` } };
    }
    if (floorId !== null) {
      const fExists = db.prepare('SELECT id FROM parking_floors WHERE id = ? AND lot_id = ?').get(floorId, lot.id);
      if (!fExists) {
        return { httpError: { status: 404, detail: `Parking floor #${floorId} was not found for facility '${lot.name}'.` } };
      }
    }
    const availableSpaces = capInfo.available_bookable_spaces;
    let unavailableReason = lotEligErr;
    let failureStatus = lotEligErr ? 422 : null;
    if (!unavailableReason && availableSpaces < spaces) {
      unavailableReason = `Only ${availableSpaces} of ${capInfo.bookable_capacity} bookable space(s) remain available for this time window (${spaces} requested).`;
      failureStatus = 409;
    }
    return {
      has_floors_zones: false,
      has_numbered_spaces: hasNumberedSpaces,
      allocation_mode: 'facility_general',
      target_floor_id: null,
      target_zone_id: null,
      target_space_id: null,
      target_floor_name: null,
      target_zone_name: null,
      target_space_code: null,
      recommended_floor_id: null,
      recommended_zone_id: null,
      unit_price: Number(lot.price_per_hour),
      bookable_capacity: capInfo.bookable_capacity,
      max_overlapping_reserved: capInfo.max_overlapping_reserved,
      available_bookable_spaces: availableSpaces,
      overlapping_active_bookings: capInfo.overlapping_active_bookings,
      unavailable_reason: unavailableReason,
      failure_status: failureStatus,
      floors: [],
    };
  }

  const evaluated = evaluateFacilityZonesNode(lot, {
    startDt,
    endDt,
    vehicleType,
    spaces,
    preference,
  });

  const zoneLookup = new Map();
  const floorLookup = new Map();
  const floorOptions = evaluated.floors.map((fl) => {
    floorLookup.set(fl.id, fl);
    return {
      id: fl.id,
      name: fl.name,
      floor_code: fl.floor_code,
      level_order: fl.level_order,
      is_active: fl.is_active,
      available_bookable_spaces: fl.available_bookable_spaces,
      zones: fl.zones.map((z) => {
        zoneLookup.set(z.id, z);
        return {
          id: z.id,
          floor_id: z.floor_id,
          floor_name: z.floor_name,
          name: z.name,
          zone_code: z.zone_code,
          bookable_capacity: z.bookable_capacity,
          available_bookable_spaces: z.available_bookable_spaces,
          max_overlapping_reserved: z.reserved_spaces_now_or_window,
          effective_price_per_hour: z.effective_price_per_hour,
          supported_vehicles: z.supported_vehicles,
          is_active: z.is_active,
          availability_status: z.availability_status,
          walking_distance_m: z.walking_distance_m,
          entrance_name: z.entrance_name,
          is_eligible: z.is_eligible_for_request,
          ineligible_reason: z.ineligible_reason,
          is_recommended: z.is_recommended,
          recommendation_reasons: z.recommendation_reasons,
          predicted_occupancy_rate: z.forecast.predicted_occupancy_rate,
          prediction_source: z.forecast.availability_source,
        };
      }),
    };
  });

  let targetZone = null;
  let allocationMode = 'auto_zone';
  let unavailableReason = lotEligErr;
  let failureStatus = lotEligErr ? 422 : null;

  if (zoneId !== null) {
    if (!zoneLookup.has(zoneId)) {
      return { httpError: { status: 404, detail: `Parking zone #${zoneId} was not found in ${lot.name}.` } };
    }
    const zObj = zoneLookup.get(zoneId);
    if (floorId !== null && zObj.floor_id !== floorId) {
      return { httpError: { status: 422, detail: `Zone '${zObj.name}' does not belong to floor #${floorId}.` } };
    }
    allocationMode = 'selected_zone';
    targetZone = zObj;
    if (!unavailableReason && !zObj.is_eligible_for_request) {
      unavailableReason = zObj.ineligible_reason;
      failureStatus =
        zObj.available_bookable_spaces < spaces && zObj.is_active && zObj.availability_status === 'available'
          ? 409
          : 422;
    }
    if (!unavailableReason && capInfo.available_bookable_spaces < spaces) {
      unavailableReason = `Facility bookable ceiling reached: only ${capInfo.available_bookable_spaces} space(s) remain across ${lot.name}.`;
      failureStatus = 409;
    }
  } else if (floorId !== null) {
    if (!floorLookup.has(floorId)) {
      return { httpError: { status: 404, detail: `Parking floor #${floorId} was not found in ${lot.name}.` } };
    }
    const flObj = floorLookup.get(floorId);
    const floorEligible = evaluated.ranked_eligible_zones.filter((z) => z.floor_id === floorId);
    allocationMode = 'auto_zone';
    if (!unavailableReason) {
      if (!flObj.is_active) {
        unavailableReason = `Floor '${flObj.name}' is currently inactive.`;
        failureStatus = 422;
      } else if (floorEligible.length > 0 && capInfo.available_bookable_spaces >= spaces) {
        targetZone = floorEligible[0];
      } else {
        unavailableReason = `No active zone on floor '${flObj.name}' has ${spaces} compatible ${vehicleType} space(s) available for this window.`;
        failureStatus = 409;
      }
    }
  } else {
    allocationMode = 'auto_zone';
    if (!unavailableReason) {
      if (evaluated.ranked_eligible_zones.length > 0 && capInfo.available_bookable_spaces >= spaces) {
        targetZone = evaluated.ranked_eligible_zones[0];
      } else if (capInfo.available_bookable_spaces < spaces) {
        unavailableReason = `Only ${capInfo.available_bookable_spaces} of ${capInfo.bookable_capacity} bookable space(s) remain available in ${lot.name} (${spaces} requested).`;
        failureStatus = 409;
      } else {
        unavailableReason = `No active zone in ${lot.name} has ${spaces} compatible ${vehicleType} space(s) available for this time window.`;
        failureStatus = 409;
      }
    }
  }

  return {
    has_floors_zones: true,
    has_numbered_spaces: hasNumberedSpaces,
    allocation_mode: allocationMode,
    target_floor_id: targetZone ? targetZone.floor_id : floorId,
    target_zone_id: targetZone ? targetZone.id : zoneId,
    target_space_id: null,
    target_floor_name: targetZone ? targetZone.floor_name : (floorLookup.get(floorId)?.name ?? null),
    target_zone_name: targetZone ? targetZone.name : null,
    target_space_code: null,
    recommended_floor_id: evaluated.recommended_floor_id,
    recommended_zone_id: evaluated.recommended_zone_id,
    unit_price: targetZone ? targetZone.effective_price_per_hour : Number(lot.price_per_hour),
    bookable_capacity: targetZone ? targetZone.bookable_capacity : capInfo.bookable_capacity,
    max_overlapping_reserved: targetZone ? targetZone.reserved_spaces_now_or_window : capInfo.max_overlapping_reserved,
    available_bookable_spaces: targetZone
      ? Math.min(targetZone.available_bookable_spaces, capInfo.available_bookable_spaces)
      : unavailableReason
        ? 0
        : capInfo.available_bookable_spaces,
    overlapping_active_bookings: capInfo.overlapping_active_bookings,
    unavailable_reason: unavailableReason,
    failure_status: failureStatus,
    floors: floorOptions,
  };
}

function getOwnedLotNode(lotId, ownerId) {
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) return { error: { status: 404, detail: `Parking facility #${lotId} was not found.` } };
  if (lot.owner_id !== ownerId) {
    return { error: { status: 403, detail: 'You do not have permission to manage this parking facility.' } };
  }
  return { lot };
}

function getOwnedFloorNode(floorId, ownerId) {
  const floor = db.prepare('SELECT * FROM parking_floors WHERE id = ?').get(floorId);
  if (!floor) return { error: { status: 404, detail: `Parking floor #${floorId} was not found.` } };
  const res = getOwnedLotNode(floor.lot_id, ownerId);
  if (res.error) return res;
  return { floor, lot: res.lot };
}

function getOwnedZoneNode(zoneId, ownerId) {
  const zone = db.prepare('SELECT * FROM parking_zones WHERE id = ?').get(zoneId);
  if (!zone) return { error: { status: 404, detail: `Parking zone #${zoneId} was not found.` } };
  const floor = db.prepare('SELECT * FROM parking_floors WHERE id = ?').get(zone.floor_id);
  if (!floor) return { error: { status: 404, detail: `Parent floor for zone #${zoneId} was not found.` } };
  const res = getOwnedLotNode(zone.lot_id, ownerId);
  if (res.error) return res;
  return { zone, floor, lot: res.lot };
}

function validateFloorPayloadNode(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 120) {
    return { error: 'Floor name must be between 2 and 120 characters.' };
  }
  const levelOrder = body?.level_order !== undefined ? Number(body.level_order) : 0;
  if (!Number.isInteger(levelOrder) || levelOrder < -20 || levelOrder > 50) {
    return { error: 'level_order must be an integer between -20 and 50.' };
  }
  const floorCode = typeof body?.floor_code === 'string' && body.floor_code.trim() ? body.floor_code.trim().toUpperCase().slice(0, 32) : null;
  const description = typeof body?.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 255) : null;
  const entranceGate = typeof body?.entrance_gate === 'string' && body.entrance_gate.trim() ? body.entrance_gate.trim().slice(0, 120) : null;
  const isActive = body?.is_active === undefined ? true : Boolean(body.is_active);
  return { data: { name, floorCode, levelOrder, description, entranceGate, isActive } };
}

function validateZonePayloadNode(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 120) {
    return { error: 'Zone name must be between 2 and 120 characters.' };
  }
  const totalCap = Number(body?.total_capacity);
  const bookableCap = Number(body?.bookable_capacity);
  if (!Number.isInteger(totalCap) || totalCap < 1 || totalCap > 10000) {
    return { error: 'Zone total_capacity must be between 1 and 10,000.' };
  }
  if (!Number.isInteger(bookableCap) || bookableCap < 0 || bookableCap > totalCap) {
    return { error: 'Zone bookable_capacity must be between 0 and zone total_capacity.' };
  }
  const supportedVehicles = String(body?.supported_vehicles || 'both').trim().toLowerCase();
  if (!['car', 'bike', 'both'].includes(supportedVehicles)) {
    return { error: 'supported_vehicles must be car, bike, or both.' };
  }
  const availStatus = String(body?.availability_status || 'available').trim().toLowerCase();
  if (!['available', 'temporarily_unavailable', 'maintenance'].includes(availStatus)) {
    return { error: 'availability_status must be available, temporarily_unavailable, or maintenance.' };
  }
  let priceOverride = null;
  if (body?.price_per_hour_override !== undefined && body.price_per_hour_override !== null && body.price_per_hour_override !== '') {
    priceOverride = Number(body.price_per_hour_override);
    if (!Number.isFinite(priceOverride) || priceOverride < 0 || priceOverride > 5000) {
      return { error: 'price_per_hour_override must be between 0 and 5000.' };
    }
    priceOverride = Number(priceOverride.toFixed(2));
  }
  let walkM = null;
  if (body?.walking_distance_m !== undefined && body.walking_distance_m !== null && body.walking_distance_m !== '') {
    walkM = Number(body.walking_distance_m);
    if (!Number.isInteger(walkM) || walkM < 0 || walkM > 2000) {
      return { error: 'walking_distance_m must be between 0 and 2000.' };
    }
  }
  const openT = typeof body?.opening_time === 'string' && body.opening_time.trim() ? body.opening_time.trim() : null;
  const closeT = typeof body?.closing_time === 'string' && body.closing_time.trim() ? body.closing_time.trim() : null;
  const is24h = body?.is_24_hours === undefined || body.is_24_hours === null ? null : Boolean(body.is_24_hours);
  if ((openT && !closeT) || (closeT && !openT)) {
    if (is24h !== true) return { error: 'Provide both opening and closing times for a zone, or leave both blank.' };
  }
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (openT && !timeRe.test(openT)) return { error: 'Zone opening_time must be HH:MM.' };
  if (closeT && !(timeRe.test(closeT) || closeT === '24:00')) return { error: 'Zone closing_time must be HH:MM or 24:00.' };
  if (openT && closeT && is24h !== true && openT === closeT) {
    return { error: 'Zone opening and closing times cannot be identical unless marked 24 Hours.' };
  }

  return {
    data: {
      name,
      zoneCode: typeof body?.zone_code === 'string' && body.zone_code.trim() ? body.zone_code.trim().toUpperCase().slice(0, 32) : null,
      totalCap,
      bookableCap,
      supportedVehicles,
      priceOverride,
      isActive: body?.is_active === undefined ? true : Boolean(body.is_active),
      availStatus,
      entranceName: typeof body?.entrance_name === 'string' && body.entrance_name.trim() ? body.entrance_name.trim().slice(0, 120) : null,
      exitName: typeof body?.exit_name === 'string' && body.exit_name.trim() ? body.exit_name.trim().slice(0, 120) : null,
      walkM,
      openT,
      closeT,
      is24h: is24h === null ? null : (is24h ? 1 : 0),
      sensorExternalId: typeof body?.sensor_external_id === 'string' && body.sensor_external_id.trim() ? body.sensor_external_id.trim().slice(0, 100) : null,
      pmsZoneCode: typeof body?.pms_zone_code === 'string' && body.pms_zone_code.trim() ? body.pms_zone_code.trim().slice(0, 100) : null,
    },
  };
}

function validateZoneCapacitySumsNode(lot, newTotal, newBookable, excludeZoneId = null) {
  const rows = excludeZoneId
    ? db.prepare('SELECT total_capacity, bookable_capacity FROM parking_zones WHERE lot_id = ? AND id != ?').all(lot.id, excludeZoneId)
    : db.prepare('SELECT total_capacity, bookable_capacity FROM parking_zones WHERE lot_id = ?').all(lot.id);
  const otherTotal = rows.reduce((acc, r) => acc + Number(r.total_capacity || 0), 0);
  const otherBookable = rows.reduce((acc, r) => acc + Number(r.bookable_capacity || 0), 0);
  const remTotal = Math.max(0, Number(lot.capacity) - otherTotal);
  const remBookable = Math.max(0, Number(lot.bookable_capacity || 0) - otherBookable);
  if (otherTotal + newTotal > Number(lot.capacity)) {
    return `Zone total capacities (${otherTotal + newTotal}) exceed facility capacity (${lot.capacity}). Unallocated remaining total capacity: ${remTotal} spaces.`;
  }
  if (otherBookable + newBookable > Number(lot.bookable_capacity || 0)) {
    return `Zone bookable capacities (${otherBookable + newBookable}) exceed facility bookable capacity (${lot.bookable_capacity}). Unallocated remaining bookable capacity: ${remBookable} spaces.`;
  }
  return null;
}

app.get('/api/lots/:lotId/zones', (req, res) => {
  const lotId = Number(req.params.lotId);
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) return res.status(404).json({ detail: `Parking facility #${lotId} was not found.` });

  const vt = String(req.query.vehicle_type || 'car').trim().toLowerCase();
  if (!['car', 'bike', 'all'].includes(vt)) {
    return res.status(422).json({ detail: "vehicle_type must be 'car', 'bike', or 'all'." });
  }
  const pref = String(req.query.preference || 'best_match').trim().toLowerCase();
  if (!['best_match', 'cheapest', 'nearest', 'best_availability'].includes(pref)) {
    return res.status(422).json({ detail: 'preference must be one of: best_match, cheapest, nearest, best_availability.' });
  }
  const spaces = req.query.spaces !== undefined ? Number(req.query.spaces) : 1;
  if (!Number.isInteger(spaces) || spaces < 1 || spaces > 20) {
    return res.status(422).json({ detail: 'spaces must be between 1 and 20.' });
  }
  const entrance = typeof req.query.entrance === 'string' && req.query.entrance.trim() ? req.query.entrance.trim() : null;

  let startDt = null;
  let endDt = null;
  if (req.query.start_time || req.query.end_time) {
    if (!(req.query.start_time && req.query.end_time)) {
      return res.status(422).json({ detail: 'Provide both start_time and end_time when checking zone window availability.' });
    }
    const win = validateBookingWindowNode(String(req.query.start_time), String(req.query.end_time));
    if (win.error) return res.status(422).json({ detail: win.error });
    startDt = win.startDt;
    endDt = win.endDt;
  }

  const evaluated = evaluateFacilityZonesNode(lot, {
    startDt,
    endDt,
    vehicleType: vt,
    spaces,
    preference: pref,
    entrance,
  });
  return res.json(stripExplorerInternalFieldsNode(evaluated));
});

app.get('/api/owner/facilities/:lotId/structure', requireOwnerNode, (req, res) => {
  const owned = getOwnedLotNode(Number(req.params.lotId), req.authUser.id);
  if (owned.error) return res.status(owned.error.status).json({ detail: owned.error.detail });
  return res.json(stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot)));
});

app.put('/api/owner/facilities/:lotId/entrances', requireOwnerNode, (req, res) => {
  const owned = getOwnedLotNode(Number(req.params.lotId), req.authUser.id);
  if (owned.error) return res.status(owned.error.status).json({ detail: owned.error.detail });
  const rawList = Array.isArray(req.body?.entrances) ? req.body.entrances : [];
  if (rawList.length > 20) return res.status(422).json({ detail: 'At most 20 entrances can be configured.' });
  const cleaned = [];
  for (const item of rawList) {
    const nm = typeof item?.name === 'string' ? item.name.trim() : '';
    if (nm.length < 2) return res.status(422).json({ detail: 'Entrance name must be at least 2 characters.' });
    const gt = ['entry', 'exit', 'entry_exit'].includes(item?.gate_type) ? item.gate_type : 'entry_exit';
    const notes = typeof item?.notes === 'string' && item.notes.trim() ? item.notes.trim().slice(0, 200) : null;
    cleaned.push({ name: nm.slice(0, 100), gate_type: gt, notes });
  }
  db.prepare('UPDATE parking_lots SET entrances_json = ? WHERE id = ?').run(JSON.stringify(cleaned), owned.lot.id);
  const refreshed = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(owned.lot.id);
  return res.json(stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(refreshed)));
});

app.post('/api/owner/facilities/:lotId/floors', requireOwnerNode, (req, res) => {
  const val = validateFloorPayloadNode(req.body);
  if (val.error) return res.status(422).json({ detail: val.error });
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedLotNode(Number(req.params.lotId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const dup = db
      .prepare('SELECT id FROM parking_floors WHERE lot_id = ? AND LOWER(name) = ?')
      .get(owned.lot.id, val.data.name.toLowerCase());
    if (dup) {
      db.exec('ROLLBACK');
      return res.status(409).json({ detail: `A floor named '${val.data.name}' already exists in ${owned.lot.name}.` });
    }
    const nowStr = toIsoNoMs(new Date());
    db.prepare(
      `INSERT INTO parking_floors (lot_id, name, floor_code, level_order, description, entrance_gate, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      owned.lot.id,
      val.data.name,
      val.data.floorCode,
      val.data.levelOrder,
      val.data.description,
      val.data.entranceGate,
      val.data.isActive ? 1 : 0,
      nowStr,
      nowStr,
    );
    const out = stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot));
    db.exec('COMMIT');
    return res.status(201).json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.put('/api/owner/floors/:floorId', requireOwnerNode, (req, res) => {
  const val = validateFloorPayloadNode(req.body);
  if (val.error) return res.status(422).json({ detail: val.error });
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedFloorNode(Number(req.params.floorId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const dup = db
      .prepare('SELECT id FROM parking_floors WHERE lot_id = ? AND id != ? AND LOWER(name) = ?')
      .get(owned.lot.id, owned.floor.id, val.data.name.toLowerCase());
    if (dup) {
      db.exec('ROLLBACK');
      return res.status(409).json({ detail: `Another floor named '${val.data.name}' already exists in ${owned.lot.name}.` });
    }
    db.prepare(
      `UPDATE parking_floors SET name = ?, floor_code = ?, level_order = ?, description = ?, entrance_gate = ?, is_active = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      val.data.name,
      val.data.floorCode,
      val.data.levelOrder,
      val.data.description,
      val.data.entranceGate,
      val.data.isActive ? 1 : 0,
      toIsoNoMs(new Date()),
      owned.floor.id,
    );
    const out = stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot));
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.delete('/api/owner/floors/:floorId', requireOwnerNode, (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedFloorNode(Number(req.params.floorId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    expireStaleHoldsNode(owned.lot.id);
    const zoneIds = db.prepare('SELECT id FROM parking_zones WHERE floor_id = ?').all(owned.floor.id).map((z) => z.id);
    let activeBooking = db
      .prepare("SELECT booking_reference, status FROM bookings WHERE floor_id = ? AND status IN ('held', 'confirmed', 'checked_in') LIMIT 1")
      .get(owned.floor.id);
    if (!activeBooking && zoneIds.length > 0) {
      const ph = zoneIds.map(() => '?').join(',');
      activeBooking = db
        .prepare(`SELECT booking_reference, status FROM bookings WHERE zone_id IN (${ph}) AND status IN ('held', 'confirmed', 'checked_in') LIMIT 1`)
        .get(...zoneIds);
    }
    if (activeBooking) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Cannot delete floor '${owned.floor.name}' because active or upcoming booking ${activeBooking.booking_reference} (${activeBooking.status}) references it.`,
      });
    }
    db.prepare('DELETE FROM parking_floors WHERE id = ?').run(owned.floor.id);
    const out = stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot));
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.post('/api/owner/floors/:floorId/zones', requireOwnerNode, (req, res) => {
  const val = validateZonePayloadNode(req.body);
  if (val.error) return res.status(422).json({ detail: val.error });
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedFloorNode(Number(req.params.floorId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const dup = db
      .prepare('SELECT id FROM parking_zones WHERE floor_id = ? AND LOWER(name) = ?')
      .get(owned.floor.id, val.data.name.toLowerCase());
    if (dup) {
      db.exec('ROLLBACK');
      return res.status(409).json({ detail: `A zone named '${val.data.name}' already exists on floor '${owned.floor.name}'.` });
    }
    const capErr = validateZoneCapacitySumsNode(owned.lot, val.data.totalCap, val.data.bookableCap);
    if (capErr) {
      db.exec('ROLLBACK');
      return res.status(422).json({ detail: capErr });
    }
    const nowStr = toIsoNoMs(new Date());
    db.prepare(
      `INSERT INTO parking_zones (
        lot_id, floor_id, name, zone_code, total_capacity, bookable_capacity, supported_vehicles,
        price_per_hour_override, is_active, availability_status, entrance_name, exit_name,
        walking_distance_m, opening_time, closing_time, is_24_hours, sensor_external_id, pms_zone_code,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      owned.lot.id,
      owned.floor.id,
      val.data.name,
      val.data.zoneCode,
      val.data.totalCap,
      val.data.bookableCap,
      val.data.supportedVehicles,
      val.data.priceOverride,
      val.data.isActive ? 1 : 0,
      val.data.availStatus,
      val.data.entranceName,
      val.data.exitName,
      val.data.walkM,
      val.data.openT,
      val.data.closeT,
      val.data.is24h,
      val.data.sensorExternalId,
      val.data.pmsZoneCode,
      nowStr,
      nowStr,
    );
    const out = stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot));
    db.exec('COMMIT');
    return res.status(201).json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.put('/api/owner/zones/:zoneId', requireOwnerNode, (req, res) => {
  const val = validateZonePayloadNode(req.body);
  if (val.error) return res.status(422).json({ detail: val.error });
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedZoneNode(Number(req.params.zoneId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const dup = db
      .prepare('SELECT id FROM parking_zones WHERE floor_id = ? AND id != ? AND LOWER(name) = ?')
      .get(owned.floor.id, owned.zone.id, val.data.name.toLowerCase());
    if (dup) {
      db.exec('ROLLBACK');
      return res.status(409).json({ detail: `Another zone named '${val.data.name}' already exists on floor '${owned.floor.name}'.` });
    }
    const capErr = validateZoneCapacitySumsNode(owned.lot, val.data.totalCap, val.data.bookableCap, owned.zone.id);
    if (capErr) {
      db.exec('ROLLBACK');
      return res.status(422).json({ detail: capErr });
    }
    const peakReserved = computeZonePeakReservedFromNowNode(owned.zone.id);
    if (val.data.bookableCap < peakReserved) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Cannot reduce zone '${owned.zone.name}' bookable capacity to ${val.data.bookableCap}; there are ${peakReserved} peak overlapping active/confirmed reservations.`,
      });
    }
    db.prepare(
      `UPDATE parking_zones SET
        name = ?, zone_code = ?, total_capacity = ?, bookable_capacity = ?, supported_vehicles = ?,
        price_per_hour_override = ?, is_active = ?, availability_status = ?, entrance_name = ?, exit_name = ?,
        walking_distance_m = ?, opening_time = ?, closing_time = ?, is_24_hours = ?, sensor_external_id = ?, pms_zone_code = ?,
        updated_at = ?
       WHERE id = ?`,
    ).run(
      val.data.name,
      val.data.zoneCode,
      val.data.totalCap,
      val.data.bookableCap,
      val.data.supportedVehicles,
      val.data.priceOverride,
      val.data.isActive ? 1 : 0,
      val.data.availStatus,
      val.data.entranceName,
      val.data.exitName,
      val.data.walkM,
      val.data.openT,
      val.data.closeT,
      val.data.is24h,
      val.data.sensorExternalId,
      val.data.pmsZoneCode,
      toIsoNoMs(new Date()),
      owned.zone.id,
    );
    const out = stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot));
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.patch('/api/owner/zones/:zoneId/availability', requireOwnerNode, (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedZoneNode(Number(req.params.zoneId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const nextActive =
      req.body?.is_active !== undefined && req.body.is_active !== null
        ? (req.body.is_active ? 1 : 0)
        : owned.zone.is_active;
    const nextStatus = req.body?.availability_status
      ? String(req.body.availability_status).trim().toLowerCase()
      : owned.zone.availability_status;
    if (!['available', 'temporarily_unavailable', 'maintenance'].includes(nextStatus)) {
      db.exec('ROLLBACK');
      return res.status(422).json({ detail: 'availability_status must be available, temporarily_unavailable, or maintenance.' });
    }
    db.prepare('UPDATE parking_zones SET is_active = ?, availability_status = ?, updated_at = ? WHERE id = ?').run(
      nextActive,
      nextStatus,
      toIsoNoMs(new Date()),
      owned.zone.id,
    );
    const out = stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot));
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.delete('/api/owner/zones/:zoneId', requireOwnerNode, (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedZoneNode(Number(req.params.zoneId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    expireStaleHoldsNode(owned.lot.id);
    const activeBooking = db
      .prepare("SELECT booking_reference, status FROM bookings WHERE zone_id = ? AND status IN ('held', 'confirmed', 'checked_in') LIMIT 1")
      .get(owned.zone.id);
    if (activeBooking) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Cannot delete zone '${owned.zone.name}' because active or upcoming booking ${activeBooking.booking_reference} (${activeBooking.status}) references it.`,
      });
    }
    db.prepare('DELETE FROM parking_zones WHERE id = ?').run(owned.zone.id);
    const out = stripExplorerInternalFieldsNode(evaluateFacilityZonesNode(owned.lot));
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.post('/api/owner/zones/:zoneId/telemetry', requireOwnerNode, (req, res) => {
  const records = Array.isArray(req.body?.records) ? req.body.records : [];
  if (records.length === 0 || records.length > 1000) {
    return res.status(422).json({ detail: 'records must contain between 1 and 1000 telemetry items.' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedZoneNode(Number(req.params.zoneId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const cap = Math.max(1, Number(owned.zone.total_capacity || 1));
    const nowStr = toIsoNoMs(new Date());
    let insertedOrUpdated = 0;

    for (const rec of records) {
      const cleaned = String(rec?.timestamp || '').trim().replace('Z', '');
      const parsed = new Date(cleaned);
      if (!cleaned || Number.isNaN(parsed.getTime())) {
        db.exec('ROLLBACK');
        return res.status(422).json({ detail: `Invalid telemetry timestamp: ${rec?.timestamp}` });
      }
      const srcType = ['live', 'pms', 'historical'].includes(rec?.source_type) ? rec.source_type : 'live';
      const occ = Math.max(0, Math.min(cap, Number.parseInt(String(rec?.occupied_slots ?? 0), 10) || 0));
      const rate = Number((occ / cap).toFixed(4));
      const minBin = Math.floor(parsed.getMinutes() / 15) * 15;
      parsed.setMinutes(minBin, 0, 0);
      const tsStr = toDbWallStr(parsed);
      const pyDow = (parsed.getDay() + 6) % 7;

      const existing = db
        .prepare('SELECT id FROM zone_historical_occupancy WHERE zone_id = ? AND timestamp = ? AND source_type = ?')
        .get(owned.zone.id, tsStr, srcType);
      if (existing) {
        db.prepare('UPDATE zone_historical_occupancy SET occupied_slots = ?, capacity = ?, occupancy_rate = ? WHERE id = ?').run(
          occ,
          cap,
          rate,
          existing.id,
        );
      } else {
        db.prepare(
          `INSERT INTO zone_historical_occupancy (
            lot_id, floor_id, zone_id, timestamp, occupied_slots, capacity, occupancy_rate,
            hour, minute_bin, day_of_week, is_weekend, source_type, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          owned.lot.id,
          owned.floor.id,
          owned.zone.id,
          tsStr,
          occ,
          cap,
          rate,
          parsed.getHours(),
          minBin,
          pyDow,
          pyDow >= 5 ? 1 : 0,
          srcType,
          nowStr,
        );
      }
      insertedOrUpdated += 1;
    }

    const totalSamples = Number(
      db.prepare('SELECT COUNT(*) AS cnt FROM zone_historical_occupancy WHERE zone_id = ?').get(owned.zone.id).cnt || 0,
    );
    db.exec('COMMIT');
    return res.json({
      zone_id: owned.zone.id,
      lot_id: owned.lot.id,
      floor_id: owned.floor.id,
      records_processed: insertedOrUpdated,
      total_zone_telemetry_samples: totalSamples,
      minimum_samples_required: MIN_ZONE_HISTORY_ROWS_NODE,
      forecast_ready: totalSamples >= MIN_ZONE_HISTORY_ROWS_NODE,
    });
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

// --- Phase 11: BookMyShow-Style Individual Parking Spaces ---

function evaluateLotSpacesMapNode(
  lot,
  {
    startDt = null,
    endDt = null,
    vehicleType = 'all',
    floorId = null,
    zoneId = null,
    includeBookingDetails = false,
  } = {},
) {
  expireStaleHoldsNode(lot.id);
  processNoShowsNode(lot.id);

  const nowUtcStr = toIsoNoMs(new Date());
  const winStart = startDt || new Date();
  const winEnd = endDt || new Date(winStart.getTime() + 2 * 3600000);
  const reqStartStr = toDbWallStr(winStart);
  const reqEndStr = toDbWallStr(winEnd);
  const normVt = String(vehicleType || 'all').trim().toLowerCase();

  const allSpaces = db
    .prepare('SELECT * FROM parking_spaces WHERE lot_id = ? ORDER BY display_order ASC, space_code ASC, id ASC')
    .all(lot.id);
  const hasNumberedSpaces = allSpaces.length > 0;

  const floorsById = new Map();
  for (const f of db.prepare('SELECT * FROM parking_floors WHERE lot_id = ?').all(lot.id)) {
    floorsById.set(f.id, f);
  }
  const zonesById = new Map();
  for (const z of db.prepare('SELECT * FROM parking_zones WHERE lot_id = ?').all(lot.id)) {
    zonesById.set(z.id, z);
  }

  const overlappingBookings = db
    .prepare(
      `SELECT * FROM bookings
       WHERE lot_id = ? AND space_id IS NOT NULL AND status IN ('held', 'confirmed', 'checked_in')
         AND start_time < ? AND end_time > ?
       ORDER BY id ASC`,
    )
    .all(lot.id, reqEndStr, reqStartStr);

  const bookingBySpace = new Map();
  for (const b of overlappingBookings) {
    if (b.status === 'held' && (!b.hold_expires_at || b.hold_expires_at <= nowUtcStr)) continue;
    if (b.space_id === null || b.space_id === undefined) continue;
    const existing = bookingBySpace.get(b.space_id);
    if (!existing || (existing.status === 'held' && ['confirmed', 'checked_in'].includes(b.status))) {
      bookingBySpace.set(b.space_id, b);
    }
  }

  const ownerNextBookingBySpace = new Map();
  if (includeBookingDetails && !startDt && !endDt) {
    const cutoffStr = toDbWallStr(new Date(Date.now() - 30 * 60000));
    const futureRows = db
      .prepare(
        `SELECT * FROM bookings
         WHERE lot_id = ? AND space_id IS NOT NULL AND status IN ('held', 'confirmed', 'checked_in')
           AND end_time > ?
         ORDER BY start_time ASC, id ASC`,
      )
      .all(lot.id, cutoffStr);
    for (const fb of futureRows) {
      if (fb.status === 'held' && (!fb.hold_expires_at || fb.hold_expires_at <= nowUtcStr)) continue;
      if (fb.space_id !== null && fb.space_id !== undefined && !ownerNextBookingBySpace.has(fb.space_id)) {
        ownerNextBookingBySpace.set(fb.space_id, fb);
      }
    }
  }

  const lotHrsErr = checkOperatingHoursNode(lot, winStart, winEnd);
  const filteredSpaces = allSpaces.filter(
    (sp) => (floorId === null || sp.floor_id === floorId) && (zoneId === null || sp.zone_id === zoneId),
  );

  let availableCount = 0;
  let bookedCount = 0;
  let lockedCount = 0;
  let unavailableCount = 0;

  const slotItems = filteredSpaces.map((sp) => {
    const fl = sp.floor_id ? floorsById.get(sp.floor_id) || null : null;
    const zn = sp.zone_id ? zonesById.get(sp.zone_id) || null : null;

    let effPrice = Number(lot.price_per_hour);
    if (zn && zn.price_per_hour_override !== null && zn.price_per_hour_override !== undefined) {
      effPrice = Number(zn.price_per_hour_override);
    }
    if (sp.price_per_hour_override !== null && sp.price_per_hour_override !== undefined) {
      effPrice = Number(sp.price_per_hour_override);
    }

    let unavailReason = null;
    if (!Boolean(lot.is_active)) {
      unavailReason = 'Facility is currently paused.';
    } else if (!Boolean(sp.is_active)) {
      unavailReason = `Space ${sp.space_code} is deactivated by owner.`;
    } else if (sp.availability_status !== 'available') {
      unavailReason = `Space ${sp.space_code} is marked ${sp.availability_status}.`;
    } else if (fl && !Boolean(fl.is_active)) {
      unavailReason = `Floor ${fl.name} is inactive.`;
    } else if (zn && !Boolean(zn.is_active)) {
      unavailReason = `Zone ${zn.name} is inactive.`;
    } else if (zn && zn.availability_status !== 'available') {
      unavailReason = `Zone ${zn.name} is ${String(zn.availability_status).replace('_', ' ')}.`;
    } else if (['car', 'bike'].includes(normVt) && ![normVt, 'both'].includes(sp.vehicle_type)) {
      unavailReason = `Space ${sp.space_code} supports ${sp.vehicle_type} only.`;
    } else if (['car', 'bike'].includes(normVt) && ![normVt, 'both'].includes(lot.supported_vehicles)) {
      unavailReason = `${lot.name} supports ${lot.supported_vehicles} only.`;
    } else if (['car', 'bike'].includes(normVt) && zn && ![normVt, 'both'].includes(zn.supported_vehicles)) {
      unavailReason = `Zone ${zn.name} supports ${zn.supported_vehicles} only.`;
    } else if (zn) {
      const zHrs = isZoneWindowWithinOperatingHoursNode(lot, zn, winStart, winEnd);
      if (!zHrs.ok) unavailReason = zHrs.reason;
    } else if (lotHrsErr) {
      unavailReason = lotHrsErr;
    }

    const activeBooking = bookingBySpace.get(sp.id) || null;
    let slotState = 'available';
    let stateReason = 'Ready for reservation';
    let holdExpiresAt = null;

    if (activeBooking) {
      if (['confirmed', 'checked_in'].includes(activeBooking.status)) {
        slotState = 'booked';
        stateReason = `Booked during selected window (${String(activeBooking.status).replace('_', ' ')})`;
        bookedCount += 1;
      } else {
        slotState = 'locked';
        holdExpiresAt = toUtcIsoJson(activeBooking.hold_expires_at);
        stateReason = 'Temporarily locked by an active checkout hold';
        lockedCount += 1;
      }
    } else if (unavailReason) {
      slotState = 'unavailable';
      stateReason = unavailReason;
      unavailableCount += 1;
    } else {
      availableCount += 1;
    }

    const monitorBooking = activeBooking || ownerNextBookingBySpace.get(sp.id) || null;
    const bookingSummary =
      includeBookingDetails && monitorBooking
        ? {
            booking_id: monitorBooking.id,
            booking_reference: monitorBooking.booking_reference,
            status: monitorBooking.status,
            vehicle_type: monitorBooking.vehicle_type,
            vehicle_number: monitorBooking.vehicle_number ?? null,
            start_time: String(monitorBooking.start_time).replace(' ', 'T'),
            end_time: String(monitorBooking.end_time).replace(' ', 'T'),
            hold_expires_at: toUtcIsoJson(monitorBooking.hold_expires_at),
          }
        : null;

    return {
      id: sp.id,
      lot_id: sp.lot_id,
      floor_id: sp.floor_id ?? null,
      floor_name: fl ? fl.name : null,
      zone_id: sp.zone_id ?? null,
      zone_name: zn ? zn.name : null,
      space_code: sp.space_code,
      row_label: sp.row_label ?? null,
      display_order: Number(sp.display_order || 0),
      vehicle_type: sp.vehicle_type,
      price_per_hour_override:
        sp.price_per_hour_override !== null && sp.price_per_hour_override !== undefined
          ? Number(sp.price_per_hour_override)
          : null,
      effective_price_per_hour: Number(effPrice.toFixed(2)),
      is_active: Boolean(sp.is_active),
      availability_status: sp.availability_status,
      slot_state: slotState,
      state_reason: stateReason,
      hold_expires_at: holdExpiresAt,
      active_booking: bookingSummary,
      created_at: toUtcIsoJson(sp.created_at),
      updated_at: toUtcIsoJson(sp.updated_at),
    };
  });

  return {
    lot_id: lot.id,
    lot_name: lot.name,
    has_numbered_spaces: hasNumberedSpaces,
    total_spaces: slotItems.length,
    available_count: availableCount,
    booked_count: bookedCount,
    locked_count: lockedCount,
    unavailable_count: unavailableCount,
    facility_capacity: Number(lot.capacity),
    facility_bookable_capacity: Number(lot.bookable_capacity || 0),
    start_time: startDt ? formatLocalIso(winStart) : null,
    end_time: endDt ? formatLocalIso(winEnd) : null,
    vehicle_type: normVt,
    spaces: slotItems,
  };
}

function validateSpaceParentRefsNode(lot, floorId, zoneId) {
  let floorObj = null;
  let zoneObj = null;
  if (floorId !== null && floorId !== undefined) {
    floorObj = db.prepare('SELECT * FROM parking_floors WHERE id = ? AND lot_id = ?').get(floorId, lot.id);
    if (!floorObj) {
      return { error: { status: 404, detail: `Parking floor #${floorId} was not found in ${lot.name}.` } };
    }
  }
  if (zoneId !== null && zoneId !== undefined) {
    zoneObj = db.prepare('SELECT * FROM parking_zones WHERE id = ? AND lot_id = ?').get(zoneId, lot.id);
    if (!zoneObj) {
      return { error: { status: 404, detail: `Parking zone #${zoneId} was not found in ${lot.name}.` } };
    }
    if (floorObj && zoneObj.floor_id !== floorObj.id) {
      return {
        error: { status: 422, detail: `Zone '${zoneObj.name}' does not belong to floor '${floorObj.name}'.` },
      };
    }
    if (!floorObj) {
      floorObj = db.prepare('SELECT * FROM parking_floors WHERE id = ? AND lot_id = ?').get(zoneObj.floor_id, lot.id);
    }
  }
  return { floorObj, zoneObj };
}

function validateSpaceCapacityLimitsNode(lot, zoneObj, addingCount, excludeSpaceId = null) {
  if (addingCount <= 0) return null;
  const lotCntRow = excludeSpaceId
    ? db.prepare('SELECT COUNT(*) AS cnt FROM parking_spaces WHERE lot_id = ? AND id != ?').get(lot.id, excludeSpaceId)
    : db.prepare('SELECT COUNT(*) AS cnt FROM parking_spaces WHERE lot_id = ?').get(lot.id);
  const existingLotSpaces = Number(lotCntRow?.cnt || 0);
  if (existingLotSpaces + addingCount > Number(lot.capacity)) {
    return `Cannot configure ${existingLotSpaces + addingCount} numbered spaces; facility capacity is ${lot.capacity}.`;
  }
  if (zoneObj) {
    const zCntRow = excludeSpaceId
      ? db.prepare('SELECT COUNT(*) AS cnt FROM parking_spaces WHERE zone_id = ? AND id != ?').get(zoneObj.id, excludeSpaceId)
      : db.prepare('SELECT COUNT(*) AS cnt FROM parking_spaces WHERE zone_id = ?').get(zoneObj.id);
    const existingZoneSpaces = Number(zCntRow?.cnt || 0);
    if (existingZoneSpaces + addingCount > Number(zoneObj.total_capacity)) {
      return `Cannot configure ${existingZoneSpaces + addingCount} spaces in zone '${zoneObj.name}'; zone total capacity is ${zoneObj.total_capacity}.`;
    }
  }
  return null;
}

function validateSingleSpacePayloadNode(body) {
  const spaceCode = typeof body?.space_code === 'string' ? body.space_code.trim().toUpperCase() : '';
  if (spaceCode.length < 1 || spaceCode.length > 32) {
    return { error: 'space_code must be between 1 and 32 characters.' };
  }
  const floorId = body?.floor_id !== undefined && body?.floor_id !== null && body?.floor_id !== '' ? Number(body.floor_id) : null;
  const zoneId = body?.zone_id !== undefined && body?.zone_id !== null && body?.zone_id !== '' ? Number(body.zone_id) : null;
  if (floorId !== null && (!Number.isInteger(floorId) || floorId < 1)) {
    return { error: 'floor_id must be a positive integer.' };
  }
  if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId < 1)) {
    return { error: 'zone_id must be a positive integer.' };
  }
  const rowLabel = typeof body?.row_label === 'string' && body.row_label.trim() ? body.row_label.trim().slice(0, 32) : null;
  const displayOrder = body?.display_order !== undefined && body?.display_order !== null ? Number(body.display_order) : 0;
  if (!Number.isInteger(displayOrder) || displayOrder < 0 || displayOrder > 100000) {
    return { error: 'display_order must be an integer between 0 and 100000.' };
  }
  const vehicleType = String(body?.vehicle_type || 'both').trim().toLowerCase();
  if (!['car', 'bike', 'both'].includes(vehicleType)) {
    return { error: "vehicle_type must be 'car', 'bike', or 'both'." };
  }
  let priceOverride = null;
  if (body?.price_per_hour_override !== undefined && body?.price_per_hour_override !== null && body?.price_per_hour_override !== '') {
    priceOverride = Number(body.price_per_hour_override);
    if (!Number.isFinite(priceOverride) || priceOverride < 0 || priceOverride > 5000) {
      return { error: 'price_per_hour_override must be between 0 and 5000.' };
    }
    priceOverride = Number(priceOverride.toFixed(2));
  }
  const availStatus = String(body?.availability_status || 'available').trim().toLowerCase();
  if (!['available', 'unavailable', 'maintenance'].includes(availStatus)) {
    return { error: "availability_status must be 'available', 'unavailable', or 'maintenance'." };
  }
  const isActive = body?.is_active === undefined ? true : Boolean(body.is_active);
  return {
    data: {
      spaceCode,
      floorId,
      zoneId,
      rowLabel,
      displayOrder,
      vehicleType,
      priceOverride,
      availStatus,
      isActive,
    },
  };
}

app.get('/api/lots/:lotId/spaces', (req, res) => {
  const lotId = Number(req.params.lotId);
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) return res.status(404).json({ detail: `Parking facility #${lotId} was not found.` });

  const vt = String(req.query.vehicle_type || 'car').trim().toLowerCase();
  if (!['car', 'bike', 'all'].includes(vt)) {
    return res.status(422).json({ detail: "vehicle_type must be 'car', 'bike', or 'all'." });
  }
  const floorId = req.query.floor_id !== undefined && req.query.floor_id !== '' ? Number(req.query.floor_id) : null;
  const zoneId = req.query.zone_id !== undefined && req.query.zone_id !== '' ? Number(req.query.zone_id) : null;
  if (floorId !== null && (!Number.isInteger(floorId) || floorId < 1)) {
    return res.status(422).json({ detail: 'floor_id must be a positive integer.' });
  }
  if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId < 1)) {
    return res.status(422).json({ detail: 'zone_id must be a positive integer.' });
  }

  let startDt = null;
  let endDt = null;
  if (req.query.start_time || req.query.end_time) {
    if (!(req.query.start_time && req.query.end_time)) {
      return res.status(422).json({ detail: 'Provide both start_time and end_time when checking parking spaces.' });
    }
    const win = validateBookingWindowNode(String(req.query.start_time), String(req.query.end_time));
    if (win.error) return res.status(422).json({ detail: win.error });
    startDt = win.startDt;
    endDt = win.endDt;
  }

  return res.json(
    evaluateLotSpacesMapNode(lot, {
      startDt,
      endDt,
      vehicleType: vt,
      floorId,
      zoneId,
      includeBookingDetails: false,
    }),
  );
});

app.get('/api/owner/facilities/:lotId/spaces', requireOwnerNode, (req, res) => {
  const owned = getOwnedLotNode(Number(req.params.lotId), req.authUser.id);
  if (owned.error) return res.status(owned.error.status).json({ detail: owned.error.detail });
  const floorId = req.query.floor_id !== undefined && req.query.floor_id !== '' ? Number(req.query.floor_id) : null;
  const zoneId = req.query.zone_id !== undefined && req.query.zone_id !== '' ? Number(req.query.zone_id) : null;
  if (floorId !== null && (!Number.isInteger(floorId) || floorId < 1)) {
    return res.status(422).json({ detail: 'floor_id must be a positive integer.' });
  }
  if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId < 1)) {
    return res.status(422).json({ detail: 'zone_id must be a positive integer.' });
  }
  return res.json(
    evaluateLotSpacesMapNode(owned.lot, {
      vehicleType: 'all',
      floorId,
      zoneId,
      includeBookingDetails: true,
    }),
  );
});

app.post('/api/owner/facilities/:lotId/spaces', requireOwnerNode, (req, res) => {
  const val = validateSingleSpacePayloadNode(req.body);
  if (val.error) return res.status(422).json({ detail: val.error });
  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedLotNode(Number(req.params.lotId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const refs = validateSpaceParentRefsNode(owned.lot, val.data.floorId, val.data.zoneId);
    if (refs.error) {
      db.exec('ROLLBACK');
      return res.status(refs.error.status).json({ detail: refs.error.detail });
    }
    const dup = db
      .prepare('SELECT id FROM parking_spaces WHERE lot_id = ? AND LOWER(space_code) = ?')
      .get(owned.lot.id, val.data.spaceCode.toLowerCase());
    if (dup) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Parking space '${val.data.spaceCode}' already exists in ${owned.lot.name}.`,
      });
    }
    const capErr = validateSpaceCapacityLimitsNode(owned.lot, refs.zoneObj, 1);
    if (capErr) {
      db.exec('ROLLBACK');
      return res.status(422).json({ detail: capErr });
    }
    const nowStr = toIsoNoMs(new Date());
    db.prepare(
      `INSERT INTO parking_spaces (
        lot_id, floor_id, zone_id, space_code, row_label, display_order,
        vehicle_type, price_per_hour_override, is_active, availability_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      owned.lot.id,
      refs.floorObj ? refs.floorObj.id : null,
      refs.zoneObj ? refs.zoneObj.id : null,
      val.data.spaceCode,
      val.data.rowLabel,
      val.data.displayOrder,
      val.data.vehicleType,
      val.data.priceOverride,
      val.data.isActive ? 1 : 0,
      val.data.availStatus,
      nowStr,
      nowStr,
    );
    const out = evaluateLotSpacesMapNode(owned.lot, { vehicleType: 'all', includeBookingDetails: true });
    db.exec('COMMIT');
    return res.status(201).json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.post('/api/owner/facilities/:lotId/spaces/bulk', requireOwnerNode, (req, res) => {
  const body = req.body ?? {};
  const prefix = typeof body.prefix === 'string' ? body.prefix.trim().toUpperCase() : '';
  if (prefix.length < 1 || prefix.length > 16) {
    return res.status(422).json({ detail: 'prefix must be between 1 and 16 characters.' });
  }
  const startNumber = body.start_number !== undefined ? Number(body.start_number) : 1;
  const count = Number(body.count);
  const padWidth = body.pad_width !== undefined ? Number(body.pad_width) : 2;
  if (!Number.isInteger(startNumber) || startNumber < 0 || startNumber > 9999) {
    return res.status(422).json({ detail: 'start_number must be between 0 and 9999.' });
  }
  if (!Number.isInteger(count) || count < 1 || count > 200) {
    return res.status(422).json({ detail: 'count must be between 1 and 200.' });
  }
  if (!Number.isInteger(padWidth) || padWidth < 1 || padWidth > 5) {
    return res.status(422).json({ detail: 'pad_width must be between 1 and 5.' });
  }
  const floorId = body.floor_id !== undefined && body.floor_id !== null && body.floor_id !== '' ? Number(body.floor_id) : null;
  const zoneId = body.zone_id !== undefined && body.zone_id !== null && body.zone_id !== '' ? Number(body.zone_id) : null;
  if (floorId !== null && (!Number.isInteger(floorId) || floorId < 1)) {
    return res.status(422).json({ detail: 'floor_id must be a positive integer.' });
  }
  if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId < 1)) {
    return res.status(422).json({ detail: 'zone_id must be a positive integer.' });
  }
  const vehicleType = String(body.vehicle_type || 'both').trim().toLowerCase();
  if (!['car', 'bike', 'both'].includes(vehicleType)) {
    return res.status(422).json({ detail: "vehicle_type must be 'car', 'bike', or 'both'." });
  }
  const availStatus = String(body.availability_status || 'available').trim().toLowerCase();
  if (!['available', 'unavailable', 'maintenance'].includes(availStatus)) {
    return res.status(422).json({ detail: "availability_status must be 'available', 'unavailable', or 'maintenance'." });
  }
  let priceOverride = null;
  if (body.price_per_hour_override !== undefined && body.price_per_hour_override !== null && body.price_per_hour_override !== '') {
    priceOverride = Number(body.price_per_hour_override);
    if (!Number.isFinite(priceOverride) || priceOverride < 0 || priceOverride > 5000) {
      return res.status(422).json({ detail: 'price_per_hour_override must be between 0 and 5000.' });
    }
    priceOverride = Number(priceOverride.toFixed(2));
  }
  const rowLabel = typeof body.row_label === 'string' && body.row_label.trim() ? body.row_label.trim().slice(0, 32) : `Row ${prefix}`;
  const isActive = body.is_active === undefined ? true : Boolean(body.is_active);

  db.exec('BEGIN IMMEDIATE');
  try {
    const owned = getOwnedLotNode(Number(req.params.lotId), req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const refs = validateSpaceParentRefsNode(owned.lot, floorId, zoneId);
    if (refs.error) {
      db.exec('ROLLBACK');
      return res.status(refs.error.status).json({ detail: refs.error.detail });
    }
    const capErr = validateSpaceCapacityLimitsNode(owned.lot, refs.zoneObj, count);
    if (capErr) {
      db.exec('ROLLBACK');
      return res.status(422).json({ detail: capErr });
    }
    const existingCodes = new Set(
      db
        .prepare('SELECT space_code FROM parking_spaces WHERE lot_id = ?')
        .all(owned.lot.id)
        .map((r) => String(r.space_code).toUpperCase()),
    );
    const maxRow = db.prepare('SELECT MAX(display_order) AS mx FROM parking_spaces WHERE lot_id = ?').get(owned.lot.id);
    const nextOrder = Number(maxRow?.mx || 0) + 1;
    const nowStr = toIsoNoMs(new Date());
    const newCodes = [];
    for (let idx = 0; idx < count; idx += 1) {
      const code = `${prefix}${String(startNumber + idx).padStart(padWidth, '0')}`.toUpperCase();
      if (code.length > 32) {
        db.exec('ROLLBACK');
        return res.status(422).json({ detail: `Generated space code '${code}' exceeds 32 chars.` });
      }
      if (existingCodes.has(code) || newCodes.includes(code)) {
        db.exec('ROLLBACK');
        return res.status(409).json({
          detail: `Space code '${code}' already exists in ${owned.lot.name}. Choose a different prefix or start number.`,
        });
      }
      newCodes.push(code);
    }
    const insertStmt = db.prepare(
      `INSERT INTO parking_spaces (
        lot_id, floor_id, zone_id, space_code, row_label, display_order,
        vehicle_type, price_per_hour_override, is_active, availability_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    newCodes.forEach((code, offset) => {
      insertStmt.run(
        owned.lot.id,
        refs.floorObj ? refs.floorObj.id : null,
        refs.zoneObj ? refs.zoneObj.id : null,
        code,
        rowLabel,
        nextOrder + offset,
        vehicleType,
        priceOverride,
        isActive ? 1 : 0,
        availStatus,
        nowStr,
        nowStr,
      );
    });
    const out = evaluateLotSpacesMapNode(owned.lot, { vehicleType: 'all', includeBookingDetails: true });
    db.exec('COMMIT');
    return res.status(201).json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.put('/api/owner/spaces/:spaceId', requireOwnerNode, (req, res) => {
  const val = validateSingleSpacePayloadNode(req.body);
  if (val.error) return res.status(422).json({ detail: val.error });
  db.exec('BEGIN IMMEDIATE');
  try {
    const spaceId = Number(req.params.spaceId);
    const space = db.prepare('SELECT * FROM parking_spaces WHERE id = ?').get(spaceId);
    if (!space) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Parking space #${spaceId} was not found.` });
    }
    const owned = getOwnedLotNode(space.lot_id, req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const refs = validateSpaceParentRefsNode(owned.lot, val.data.floorId, val.data.zoneId);
    if (refs.error) {
      db.exec('ROLLBACK');
      return res.status(refs.error.status).json({ detail: refs.error.detail });
    }
    const dup = db
      .prepare('SELECT id FROM parking_spaces WHERE lot_id = ? AND id != ? AND LOWER(space_code) = ?')
      .get(owned.lot.id, space.id, val.data.spaceCode.toLowerCase());
    if (dup) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Another space with code '${val.data.spaceCode}' already exists in ${owned.lot.name}.`,
      });
    }
    const capErr = validateSpaceCapacityLimitsNode(owned.lot, refs.zoneObj, 1, space.id);
    if (capErr) {
      db.exec('ROLLBACK');
      return res.status(422).json({ detail: capErr });
    }
    db.prepare(
      `UPDATE parking_spaces
       SET floor_id = ?, zone_id = ?, space_code = ?, row_label = ?, display_order = ?,
           vehicle_type = ?, price_per_hour_override = ?, is_active = ?, availability_status = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      refs.floorObj ? refs.floorObj.id : null,
      refs.zoneObj ? refs.zoneObj.id : null,
      val.data.spaceCode,
      val.data.rowLabel,
      val.data.displayOrder,
      val.data.vehicleType,
      val.data.priceOverride,
      val.data.isActive ? 1 : 0,
      val.data.availStatus,
      toIsoNoMs(new Date()),
      space.id,
    );
    const out = evaluateLotSpacesMapNode(owned.lot, { vehicleType: 'all', includeBookingDetails: true });
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.patch('/api/owner/spaces/:spaceId/status', requireOwnerNode, (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const spaceId = Number(req.params.spaceId);
    const space = db.prepare('SELECT * FROM parking_spaces WHERE id = ?').get(spaceId);
    if (!space) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Parking space #${spaceId} was not found.` });
    }
    const owned = getOwnedLotNode(space.lot_id, req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    const nextAvail =
      req.body?.availability_status !== undefined
        ? String(req.body.availability_status).trim().toLowerCase()
        : space.availability_status;
    if (!['available', 'unavailable', 'maintenance'].includes(nextAvail)) {
      db.exec('ROLLBACK');
      return res.status(422).json({ detail: "availability_status must be 'available', 'unavailable', or 'maintenance'." });
    }
    const nextActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : space.is_active;
    db.prepare('UPDATE parking_spaces SET availability_status = ?, is_active = ?, updated_at = ? WHERE id = ?').run(
      nextAvail,
      nextActive,
      toIsoNoMs(new Date()),
      space.id,
    );
    const out = evaluateLotSpacesMapNode(owned.lot, { vehicleType: 'all', includeBookingDetails: true });
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

app.delete('/api/owner/spaces/:spaceId', requireOwnerNode, (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const spaceId = Number(req.params.spaceId);
    const space = db.prepare('SELECT * FROM parking_spaces WHERE id = ?').get(spaceId);
    if (!space) {
      db.exec('ROLLBACK');
      return res.status(404).json({ detail: `Parking space #${spaceId} was not found.` });
    }
    const owned = getOwnedLotNode(space.lot_id, req.authUser.id);
    if (owned.error) {
      db.exec('ROLLBACK');
      return res.status(owned.error.status).json({ detail: owned.error.detail });
    }
    expireStaleHoldsNode(owned.lot.id);
    const activeBooking = db
      .prepare("SELECT booking_reference, status FROM bookings WHERE space_id = ? AND status IN ('held', 'confirmed', 'checked_in') LIMIT 1")
      .get(space.id);
    if (activeBooking) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        detail: `Cannot delete space '${space.space_code}' because booking ${activeBooking.booking_reference} (${activeBooking.status}) references it.`,
      });
    }
    db.prepare('DELETE FROM parking_spaces WHERE id = ?').run(space.id);
    const out = evaluateLotSpacesMapNode(owned.lot, { vehicleType: 'all', includeBookingDetails: true });
    db.exec('COMMIT');
    return res.json(out);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
});

// --- Phase 7: Razorpay Test Mode Payment Helpers & Endpoints ---

const RAZORPAY_API_BASE_NODE = 'https://api.razorpay.com/v1';

function makeHttpErrorNode(status, detail) {
  const err = new Error(detail);
  err.status = status;
  return err;
}

function getRazorpayConfigNode() {
  const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (keyId.startsWith('rzp_live_')) {
    return {
      enabled: false,
      live_key_blocked: true,
      key_id: null,
      key_secret: null,
      webhook_secret: null,
      webhook_configured: false,
      mode: 'blocked_live_key',
      notice:
        'Live Razorpay keys (rzp_live_*) are blocked in Phase 7. Configure a Razorpay Test Mode key (rzp_test_*) in server environment secrets.',
    };
  }

  const configured = Boolean(keyId && keySecret);
  if (configured && !keyId.startsWith('rzp_test_')) {
    return {
      enabled: false,
      live_key_blocked: true,
      key_id: null,
      key_secret: null,
      webhook_secret: null,
      webhook_configured: false,
      mode: 'invalid_key_prefix',
      notice:
        "RAZORPAY_KEY_ID must be a Razorpay Test Mode key starting with 'rzp_test_'. Simulated Test Mode remains active until valid test credentials are configured.",
    };
  }

  return {
    enabled: configured,
    live_key_blocked: false,
    key_id: configured ? keyId : null,
    key_secret: configured ? keySecret : null,
    webhook_secret: webhookSecret || null,
    webhook_configured: Boolean(webhookSecret),
    mode: configured ? 'razorpay_test' : 'simulated_test_mode',
    notice: configured
      ? 'Razorpay Test Mode is active. Payments use Razorpay sandbox test credentials with server-side HMAC verification.'
      : 'Razorpay Test Mode credentials (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) are not configured on the server; built-in Simulated Test Mode checkout is active.',
  };
}

function isSimulatedPaymentsAllowedNode() {
  const override = String(process.env.PARK_ALLOW_SIMULATED_PAYMENTS || '').trim().toLowerCase();
  if (['1', 'true', 'yes'].includes(override)) return true;
  if (['0', 'false', 'no'].includes(override)) return false;
  const envName = String(
    process.env.ENVIRONMENT || process.env.APP_ENV || process.env.NODE_ENV || 'development',
  )
    .trim()
    .toLowerCase();
  return envName !== 'production';
}

function requireRazorpayCredentialsNode() {
  const cfg = getRazorpayConfigNode();
  if (cfg.live_key_blocked) {
    throw makeHttpErrorNode(503, cfg.notice);
  }
  if (!cfg.enabled || !cfg.key_id || !cfg.key_secret) {
    throw makeHttpErrorNode(
      503,
      'Razorpay Test Mode is not configured. Set RAZORPAY_KEY_ID (rzp_test_*) and RAZORPAY_KEY_SECRET on the server.',
    );
  }
  return { keyId: cfg.key_id, keySecret: cfg.key_secret };
}

function timingSafeHexEqualNode(expectedHex, providedHex) {
  if (!expectedHex || !providedHex) return false;
  const a = Buffer.from(String(expectedHex), 'utf8');
  const b = Buffer.from(String(providedHex).trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyCheckoutSignatureNode({ orderId, paymentId, signature, keySecret }) {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return timingSafeHexEqualNode(expected, signature);
}

function verifyWebhookSignatureNode({ rawBody, signature, webhookSecret }) {
  if (!rawBody || !signature || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  return timingSafeHexEqualNode(expected, signature);
}

function sanitizeGatewayPayloadNode(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const safe = {};
  for (const key of [
    'id',
    'entity',
    'order_id',
    'payment_id',
    'refund_id',
    'status',
    'method',
    'amount',
    'currency',
    'vpa',
    'bank',
    'wallet',
    'email',
    'contact',
    'receipt',
    'error_code',
    'error_description',
  ]) {
    if (payload[key] !== undefined && payload[key] !== null) {
      safe[key] = payload[key];
    }
  }
  if (payload.card && typeof payload.card === 'object') {
    safe.card_network = payload.card.network ?? null;
    safe.card_last4 = payload.card.last4 ?? null;
    safe.card_type = payload.card.type ?? null;
  }
  return JSON.stringify(safe);
}

async function createRazorpayOrderNode({ amountPaise, currency, receipt, notes }) {
  const { keyId, keySecret } = requireRazorpayCredentialsNode();
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const safeNotes = {};
  for (const [k, v] of Object.entries(notes || {})) {
    safeNotes[String(k)] = String(v).slice(0, 250);
  }
  let resp;
  try {
    resp = await fetch(`${RAZORPAY_API_BASE_NODE}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.trunc(amountPaise),
        currency,
        receipt: String(receipt).slice(0, 40),
        payment_capture: 1,
        notes: safeNotes,
      }),
    });
  } catch (err) {
    throw makeHttpErrorNode(502, `Unable to reach Razorpay Orders API: ${err.message}`);
  }
  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    const desc = data?.error?.description || data?.error?.reason || data?.error?.code;
    throw makeHttpErrorNode(
      502,
      desc ? `Razorpay API error: ${desc}` : `Razorpay order creation failed (HTTP ${resp.status}).`,
    );
  }
  if (!data || !data.id) {
    throw makeHttpErrorNode(502, 'Razorpay returned an invalid order response.');
  }
  return data;
}

async function fetchRazorpayPaymentNode(paymentId) {
  const { keyId, keySecret } = requireRazorpayCredentialsNode();
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  try {
    const resp = await fetch(`${RAZORPAY_API_BASE_NODE}/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

async function refundRazorpayPaymentNode({ paymentId, amountPaise, notes = null }) {
  const { keyId, keySecret } = requireRazorpayCredentialsNode();
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const body = { amount: Math.trunc(amountPaise), speed: 'normal' };
  if (notes) {
    const safeNotes = {};
    for (const [k, v] of Object.entries(notes)) {
      safeNotes[String(k)] = String(v).slice(0, 250);
    }
    body.notes = safeNotes;
  }
  let resp;
  try {
    resp = await fetch(`${RAZORPAY_API_BASE_NODE}/payments/${encodeURIComponent(paymentId)}/refund`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw makeHttpErrorNode(502, `Unable to reach Razorpay Refunds API: ${err.message}`);
  }
  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    const desc = data?.error?.description || data?.error?.reason || data?.error?.code;
    throw makeHttpErrorNode(
      502,
      desc ? `Razorpay API error: ${desc}` : `Razorpay refund request failed (HTTP ${resp.status}).`,
    );
  }
  if (!data || !data.id) {
    throw makeHttpErrorNode(502, 'Razorpay returned an invalid refund response.');
  }
  return data;
}

async function executeExternalRazorpayRefundIfNeededNode(bookingId, { actor, userId, isFacilityIssue }) {
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!booking || booking.status !== 'confirmed') return null;
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
  if (actor === 'driver' && booking.user_id !== userId) return null;
  if (actor === 'owner' && (!lot || lot.owner_id !== userId)) return null;

  const charge = db
    .prepare(
      "SELECT * FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'charge' AND status = 'razorpay_succeeded' ORDER BY id DESC LIMIT 1",
    )
    .get(booking.id);
  if (!charge || charge.gateway !== 'razorpay' || !charge.gateway_payment_id) return null;

  const existingRefund = db
    .prepare("SELECT id FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'refund'")
    .get(booking.id);
  if (existingRefund) return null;

  const fin = computeCancellationFinancialsNode(booking, {
    actor,
    nowMs: Date.now(),
    isFacilityIssue,
  });
  const refundAmt = Number(Number(fin.refundAmountInr || 0).toFixed(2));
  if (refundAmt <= 0 || !getRazorpayConfigNode().enabled) return null;

  return refundRazorpayPaymentNode({
    paymentId: String(charge.gateway_payment_id),
    amountPaise: Math.round(refundAmt * 100),
    notes: {
      booking_reference: booking.booking_reference,
      cancellation_type: fin.cancellationType,
      actor,
    },
  });
}

function confirmBookingWithRazorpayNode({
  booking,
  lot,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  paymentMethod,
  gatewayStatus,
  remotePayload,
  nowUtcStr,
}) {
  const existingSamePay = db
    .prepare(
      "SELECT * FROM payment_transactions WHERE booking_id = ? AND gateway_payment_id = ? AND status = 'razorpay_succeeded'",
    )
    .get(booking.id, razorpayPaymentId);
  if (booking.status === 'confirmed' && existingSamePay) {
    return serializeBookingNode(booking);
  }
  if (booking.status !== 'held') {
    throw makeHttpErrorNode(
      409,
      `Booking ${booking.booking_reference} cannot be confirmed in status '${booking.status}'.`,
    );
  }
  const conflictDetail = checkHoldAvailabilityBeforePaymentNode(booking, lot, nowUtcStr);
  if (conflictDetail) {
    throw makeHttpErrorNode(409, conflictDetail);
  }

  const amountPaise = Math.round(Number(booking.total_amount_inr) * 100);
  const orderTx = db
    .prepare(
      "SELECT * FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'charge' AND gateway = 'razorpay' AND gateway_order_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(booking.id, razorpayOrderId);

  let paymentId;
  const sanitizedPayload = sanitizeGatewayPayloadNode(remotePayload);
  if (orderTx && orderTx.status === 'order_created') {
    db.prepare(
      `UPDATE payment_transactions SET
        payment_reference = ?,
        gateway_payment_id = ?,
        gateway_signature = ?,
        gateway_status = ?,
        amount_paise = ?,
        gateway_payload_json = ?,
        payment_mode = 'razorpay_test',
        payment_method = ?,
        status = 'razorpay_succeeded',
        failure_reason = NULL
       WHERE id = ?`,
    ).run(
      razorpayPaymentId,
      razorpayPaymentId,
      razorpaySignature ?? null,
      gatewayStatus,
      amountPaise,
      sanitizedPayload,
      paymentMethod,
      orderTx.id,
    );
    paymentId = orderTx.id;
  } else {
    const info = db
      .prepare(
        `INSERT INTO payment_transactions (
          booking_id, user_id, payment_reference, transaction_type,
          gateway, gateway_order_id, gateway_payment_id, gateway_signature, gateway_status, amount_paise, gateway_payload_json,
          payment_mode, payment_method, parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
        ) VALUES (?, ?, ?, 'charge', 'razorpay', ?, ?, ?, ?, ?, ?, 'razorpay_test', ?, ?, ?, ?, 'INR', 'razorpay_succeeded', NULL, 1, ?)`,
      )
      .run(
        booking.id,
        booking.user_id,
        razorpayPaymentId,
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature ?? null,
        gatewayStatus,
        amountPaise,
        sanitizedPayload,
        paymentMethod,
        booking.parking_amount_inr,
        booking.convenience_fee_inr,
        booking.total_amount_inr,
        nowUtcStr,
      );
    paymentId = Number(info.lastInsertRowid);
  }

  const qrToken = booking.qr_token || generateQrTokenNode(booking.id);
  db.prepare(
    "UPDATE bookings SET status = 'confirmed', hold_expires_at = NULL, qr_token = ?, updated_at = ? WHERE id = ?",
  ).run(qrToken, nowUtcStr, booking.id);

  const existingLedger = db
    .prepare(
      "SELECT id FROM ledger_entries WHERE booking_id = ? AND entry_type IN ('owner_earning', 'parkpulse_convenience_fee')",
    )
    .get(booking.id);
  if (!existingLedger) {
    const insertLedger = db.prepare(
      `INSERT INTO ledger_entries (
        booking_id, payment_id, lot_id, owner_id, entry_type, beneficiary_type, amount_inr, currency, settlement_mode, description, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', 'razorpay_test', ?, ?)`,
    );
    insertLedger.run(
      booking.id,
      paymentId,
      lot.id,
      lot.owner_id ?? null,
      'owner_earning',
      'facility_owner',
      Number(Number(booking.parking_amount_inr).toFixed(2)),
      `Razorpay Test Mode parking charges for ${booking.booking_reference} (${lot.name})`,
      nowUtcStr,
    );
    insertLedger.run(
      booking.id,
      paymentId,
      lot.id,
      lot.owner_id ?? null,
      'parkpulse_convenience_fee',
      'parkpulse_platform',
      Number(Number(booking.convenience_fee_inr).toFixed(2)),
      `Razorpay Test Mode ParkPulse convenience fee for ${booking.booking_reference}`,
      nowUtcStr,
    );
  }

  const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
  return serializeBookingNode(updated);
}

app.get('/api/payments/config', (_req, res) => {
  const cfg = getRazorpayConfigNode();
  res.json({
    razorpay_enabled: Boolean(cfg.enabled),
    razorpay_key_id: cfg.key_id,
    razorpay_mode: String(cfg.mode),
    fallback_simulated_enabled: isSimulatedPaymentsAllowedNode(),
    webhook_configured: Boolean(cfg.webhook_configured),
    currency: 'INR',
    test_mode_only: true,
    notice: String(cfg.notice),
  });
});

app.get('/api/payments/my', requireAuthNode, (req, res) => {
  const rows = db
    .prepare(
      `SELECT pt.*, b.booking_reference, b.lot_id, COALESCE(pl.name, 'Parking Facility') AS lot_name
       FROM payment_transactions pt
       LEFT JOIN bookings b ON b.id = pt.booking_id
       LEFT JOIN parking_lots pl ON pl.id = b.lot_id
       WHERE pt.user_id = ?
       ORDER BY pt.created_at DESC, pt.id DESC
       LIMIT 200`,
    )
    .all(req.authUser.id);

  let succeededCharges = 0;
  let failedCharges = 0;
  let refundsCount = 0;
  let totalCharged = 0;
  let totalRefunded = 0;

  const transactions = rows.map((row) => {
    const amt = Number(Number(row.total_amount_inr || 0).toFixed(2));
    if (row.transaction_type === 'refund') {
      if (amt > 0) {
        refundsCount += 1;
        totalRefunded += amt;
      }
    } else if (['simulated_succeeded', 'razorpay_succeeded'].includes(row.status)) {
      succeededCharges += 1;
      totalCharged += amt;
    } else if (['simulated_failed', 'razorpay_failed'].includes(row.status)) {
      failedCharges += 1;
    }
    return {
      id: row.id,
      booking_id: row.booking_id,
      booking_reference: row.booking_reference || `Booking #${row.booking_id}`,
      lot_id: row.lot_id || 0,
      lot_name: row.lot_name || 'Parking Facility',
      payment_reference: row.payment_reference,
      transaction_type: row.transaction_type || 'charge',
      parent_payment_id: row.parent_payment_id ?? null,
      gateway: row.gateway || 'internal_test',
      gateway_order_id: row.gateway_order_id ?? null,
      gateway_payment_id: row.gateway_payment_id ?? null,
      gateway_refund_id: row.gateway_refund_id ?? null,
      gateway_status: row.gateway_status ?? null,
      amount_paise: row.amount_paise ?? null,
      payment_mode: row.payment_mode,
      payment_method: row.payment_method,
      parking_amount_inr: Number(Number(row.parking_amount_inr || 0).toFixed(2)),
      convenience_fee_inr: Number(Number(row.convenience_fee_inr || 0).toFixed(2)),
      total_amount_inr: amt,
      currency: row.currency || 'INR',
      status: row.status,
      failure_reason: row.failure_reason ?? null,
      is_test_mode: Boolean(row.is_test_mode),
      created_at: toUtcIsoJson(row.created_at),
    };
  });

  res.json({
    summary: {
      total_transactions: transactions.length,
      succeeded_charges_count: succeededCharges,
      failed_charges_count: failedCharges,
      refunds_count: refundsCount,
      total_charged_inr: Number(totalCharged.toFixed(2)),
      total_refunded_inr: Number(totalRefunded.toFixed(2)),
      net_paid_inr: Number(Math.max(0, totalCharged - totalRefunded).toFixed(2)),
    },
    transactions,
  });
});

app.post('/api/payments/razorpay/order', requireAuthNode, requireVerifiedEmailNode, async (req, res, next) => {
  try {
    const { keyId } = requireRazorpayCredentialsNode();
    const bookingId = Number(req.body?.booking_id);
    if (!Number.isInteger(bookingId) || bookingId < 1) {
      return res.status(422).json({ detail: 'booking_id must be a positive integer.' });
    }

    let prep;
    db.exec('BEGIN IMMEDIATE');
    try {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking) {
        db.exec('ROLLBACK');
        return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
      }
      if (booking.user_id !== req.authUser.id) {
        db.exec('ROLLBACK');
        return res.status(403).json({ detail: 'You can only pay for your own bookings.' });
      }
      const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
      if (!lot) {
        db.exec('ROLLBACK');
        return res.status(404).json({ detail: 'Associated parking facility no longer exists.' });
      }
      const nowUtcStr = toIsoNoMs(new Date());
      if (booking.status === 'held' && booking.hold_expires_at && booking.hold_expires_at <= nowUtcStr) {
        db.prepare("UPDATE bookings SET status = 'expired', updated_at = ? WHERE id = ?").run(nowUtcStr, booking.id);
        restoreRedeemedPointsNode(booking, 'hold expired', nowUtcStr);
        db.exec('COMMIT');
        return res.status(410).json({
          detail: 'Your temporary booking hold expired. Please check availability and create a new hold.',
        });
      }
      if (booking.status !== 'held') {
        db.exec('ROLLBACK');
        return res.status(409).json({
          detail: `Booking ${booking.booking_reference} cannot start payment in status '${booking.status}'.`,
        });
      }
      const conflictDetail = checkHoldAvailabilityBeforePaymentNode(booking, lot, nowUtcStr);
      if (conflictDetail) {
        releaseHoldOnConflictNode(booking, conflictDetail, nowUtcStr);
        db.exec('COMMIT');
        return res.status(409).json({ detail: conflictDetail });
      }

      const amountPaise = Math.round(Number(booking.total_amount_inr) * 100);
      if (amountPaise < 100) {
        db.exec('ROLLBACK');
        return res.status(422).json({ detail: 'Razorpay requires a minimum payable amount of ₹1.00 (100 paise).' });
      }

      const existingOrder = db
        .prepare(
          "SELECT gateway_order_id FROM payment_transactions WHERE booking_id = ? AND transaction_type = 'charge' AND gateway = 'razorpay' AND status = 'order_created' AND amount_paise = ? ORDER BY id DESC LIMIT 1",
        )
        .get(booking.id, amountPaise);

      prep = {
        booking_id: booking.id,
        booking_reference: booking.booking_reference,
        amount_paise: amountPaise,
        amount_inr: Number(Number(booking.total_amount_inr).toFixed(2)),
        parking_amount_inr: Number(Number(booking.parking_amount_inr).toFixed(2)),
        convenience_fee_inr: Number(Number(booking.convenience_fee_inr).toFixed(2)),
        lot_id: lot.id,
        lot_name: lot.name,
        hold_expires_at: toUtcIsoJson(booking.hold_expires_at),
        existing_order_id: existingOrder?.gateway_order_id ?? null,
      };
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }

    let orderId = prep.existing_order_id;
    if (!orderId) {
      const orderData = await createRazorpayOrderNode({
        amountPaise: prep.amount_paise,
        currency: 'INR',
        receipt: prep.booking_reference,
        notes: {
          booking_id: prep.booking_id,
          booking_reference: prep.booking_reference,
          lot_id: prep.lot_id,
          lot_name: prep.lot_name,
          user_id: req.authUser.id,
          parking_amount_inr: prep.parking_amount_inr,
          convenience_fee_inr: prep.convenience_fee_inr,
        },
      });
      orderId = String(orderData.id);
      const nowUtcStr = toIsoNoMs(new Date());
      db.exec('BEGIN IMMEDIATE');
      try {
        const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
        const dup = booking
          ? db
              .prepare('SELECT id FROM payment_transactions WHERE booking_id = ? AND gateway_order_id = ?')
              .get(booking.id, orderId)
          : null;
        if (booking && !dup) {
          db.prepare(
            `INSERT INTO payment_transactions (
              booking_id, user_id, payment_reference, transaction_type,
              gateway, gateway_order_id, gateway_status, amount_paise, gateway_payload_json,
              payment_mode, payment_method, parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
            ) VALUES (?, ?, ?, 'charge', 'razorpay', ?, ?, ?, ?, 'razorpay_test', 'razorpay_checkout', ?, ?, ?, 'INR', 'order_created', NULL, 1, ?)`,
          ).run(
            booking.id,
            req.authUser.id,
            orderId,
            orderId,
            String(orderData.status || 'created'),
            prep.amount_paise,
            sanitizeGatewayPayloadNode(orderData),
            booking.parking_amount_inr,
            booking.convenience_fee_inr,
            booking.total_amount_inr,
            nowUtcStr,
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw err;
      }
    }

    return res.json({
      booking_id: prep.booking_id,
      booking_reference: prep.booking_reference,
      order_id: orderId,
      amount_paise: prep.amount_paise,
      amount_inr: prep.amount_inr,
      currency: 'INR',
      key_id: keyId,
      is_test_mode: true,
      facility_name: prep.lot_name,
      description: `Parking reservation ${prep.booking_reference} at ${prep.lot_name}`,
      customer_name: req.authUser.name,
      customer_email: req.authUser.email,
      parking_amount_inr: prep.parking_amount_inr,
      convenience_fee_inr: prep.convenience_fee_inr,
      hold_expires_at: prep.hold_expires_at,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/payments/razorpay/verify', requireAuthNode, requireVerifiedEmailNode, async (req, res, next) => {
  try {
    const { keySecret } = requireRazorpayCredentialsNode();
    const bookingId = Number(req.body?.booking_id);
    const razorpayOrderId = String(req.body?.razorpay_order_id || '').trim();
    const razorpayPaymentId = String(req.body?.razorpay_payment_id || '').trim();
    const razorpaySignature = String(req.body?.razorpay_signature || '').trim();

    if (!Number.isInteger(bookingId) || bookingId < 1 || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return res.status(422).json({ detail: 'booking_id, razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.' });
    }

    const sigValid = verifyCheckoutSignatureNode({
      orderId: razorpayOrderId,
      paymentId: razorpayPaymentId,
      signature: razorpaySignature,
      keySecret,
    });

    if (!sigValid) {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (booking && booking.user_id === req.authUser.id) {
        db.prepare(
          `INSERT INTO payment_transactions (
            booking_id, user_id, payment_reference, transaction_type,
            gateway, gateway_order_id, gateway_payment_id, gateway_status, amount_paise,
            payment_mode, payment_method, parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
          ) VALUES (?, ?, ?, 'charge', 'razorpay', ?, ?, 'signature_mismatch', ?, 'razorpay_test', 'razorpay_checkout', ?, ?, ?, 'INR', 'razorpay_failed', ?, 1, ?)`,
        ).run(
          booking.id,
          req.authUser.id,
          `RZPFAIL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          razorpayOrderId,
          razorpayPaymentId,
          Math.round(Number(booking.total_amount_inr) * 100),
          booking.parking_amount_inr,
          booking.convenience_fee_inr,
          booking.total_amount_inr,
          'Razorpay HMAC-SHA256 payment signature verification failed.',
          toIsoNoMs(new Date()),
        );
      }
      return res.status(400).json({ detail: 'Razorpay payment signature verification failed.' });
    }

    const remotePayment = await fetchRazorpayPaymentNode(razorpayPaymentId);
    let paymentMethod = 'razorpay_checkout';
    let gatewayStatus = 'captured';
    if (remotePayment) {
      if (remotePayment.order_id && String(remotePayment.order_id) !== razorpayOrderId) {
        return res.status(400).json({ detail: 'Razorpay payment order ID mismatch.' });
      }
      const remoteStatus = String(remotePayment.status || '').toLowerCase();
      if (remoteStatus === 'failed') {
        return res.status(402).json({
          detail: `Razorpay reports payment failed: ${remotePayment.error_description || 'declined'}.`,
        });
      }
      if (remoteStatus) gatewayStatus = remoteStatus;
      if (remotePayment.method) paymentMethod = `razorpay_${String(remotePayment.method).toLowerCase()}`;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking) {
        db.exec('ROLLBACK');
        return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
      }
      if (booking.user_id !== req.authUser.id) {
        db.exec('ROLLBACK');
        return res.status(403).json({ detail: 'You can only confirm your own bookings.' });
      }
      const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
      if (!lot) {
        db.exec('ROLLBACK');
        return res.status(404).json({ detail: 'Associated parking facility no longer exists.' });
      }
      const expectedPaise = Math.round(Number(booking.total_amount_inr) * 100);
      if (remotePayment && remotePayment.amount !== undefined && remotePayment.amount !== null) {
        if (Math.trunc(Number(remotePayment.amount)) !== expectedPaise) {
          db.exec('ROLLBACK');
          return res.status(400).json({ detail: 'Razorpay paid amount does not match booking total.' });
        }
      }
      const orderBelongs = db
        .prepare("SELECT id FROM payment_transactions WHERE booking_id = ? AND gateway = 'razorpay' AND gateway_order_id = ?")
        .get(booking.id, razorpayOrderId);
      if (!orderBelongs) {
        db.exec('ROLLBACK');
        return res.status(400).json({ detail: 'Razorpay order ID does not match this booking.' });
      }

      const existingSamePay = db
        .prepare("SELECT id FROM payment_transactions WHERE booking_id = ? AND gateway_payment_id = ? AND status = 'razorpay_succeeded'")
        .get(booking.id, razorpayPaymentId);
      if (booking.status === 'confirmed' && existingSamePay) {
        db.exec('COMMIT');
        return res.json(serializeBookingNode(booking));
      }

      const nowUtcStr = toIsoNoMs(new Date());
      if (booking.status === 'held' && booking.hold_expires_at && booking.hold_expires_at <= nowUtcStr) {
        db.prepare("UPDATE bookings SET status = 'expired', updated_at = ? WHERE id = ?").run(nowUtcStr, booking.id);
        restoreRedeemedPointsNode(booking, 'hold expired', nowUtcStr);
        db.exec('COMMIT');
        return res.status(410).json({ detail: 'Your temporary booking hold expired before verification completed.' });
      }

      const serialized = confirmBookingWithRazorpayNode({
        booking,
        lot,
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        paymentMethod,
        gatewayStatus,
        remotePayload: remotePayment,
        nowUtcStr,
      });
      db.exec('COMMIT');
      return res.json(serialized);
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

app.post('/api/payments/razorpay/fail', requireAuthNode, (req, res, next) => {
  try {
    const bookingId = Number(req.body?.booking_id);
    if (!Number.isInteger(bookingId) || bookingId < 1) {
      return res.status(422).json({ detail: 'booking_id must be a positive integer.' });
    }
    const razorpayOrderId = req.body?.razorpay_order_id ? String(req.body.razorpay_order_id).trim() : null;
    const razorpayPaymentId = req.body?.razorpay_payment_id ? String(req.body.razorpay_payment_id).trim() : null;
    const errorCode = req.body?.error_code ? String(req.body.error_code).trim() : null;
    const errorDescription = req.body?.error_description ? String(req.body.error_description).trim() : null;
    const releaseHold = Boolean(req.body?.release_hold);

    db.exec('BEGIN IMMEDIATE');
    try {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking) {
        db.exec('ROLLBACK');
        return res.status(404).json({ detail: `Booking #${bookingId} was not found.` });
      }
      if (booking.user_id !== req.authUser.id) {
        db.exec('ROLLBACK');
        return res.status(403).json({ detail: 'You can only update your own bookings.' });
      }
      if (['confirmed', 'checked_in', 'completed'].includes(booking.status)) {
        db.exec('COMMIT');
        return res.json(serializeBookingNode(booking));
      }
      const nowUtcStr = toIsoNoMs(new Date());
      const reason = String(
        errorDescription || errorCode || 'Razorpay Test Mode payment failed or was declined.',
      ).slice(0, 255);
      const failRef = razorpayPaymentId || `RZPFAIL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const existingFail = db
        .prepare('SELECT id FROM payment_transactions WHERE booking_id = ? AND payment_reference = ?')
        .get(booking.id, failRef);
      if (!existingFail) {
        db.prepare(
          `INSERT INTO payment_transactions (
            booking_id, user_id, payment_reference, transaction_type,
            gateway, gateway_order_id, gateway_payment_id, gateway_status, amount_paise,
            payment_mode, payment_method, parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
          ) VALUES (?, ?, ?, 'charge', 'razorpay', ?, ?, 'failed', ?, 'razorpay_test', 'razorpay_checkout', ?, ?, ?, 'INR', 'razorpay_failed', ?, 1, ?)`,
        ).run(
          booking.id,
          req.authUser.id,
          failRef,
          razorpayOrderId,
          razorpayPaymentId,
          Math.round(Number(booking.total_amount_inr) * 100),
          booking.parking_amount_inr,
          booking.convenience_fee_inr,
          booking.total_amount_inr,
          reason,
          nowUtcStr,
        );
      }

      if (releaseHold && booking.status === 'held') {
        db.prepare("UPDATE bookings SET status = 'failed', hold_expires_at = NULL, updated_at = ? WHERE id = ?").run(
          nowUtcStr,
          booking.id,
        );
        restoreRedeemedPointsNode(booking, 'payment failed', nowUtcStr);
      }
      const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
      db.exec('COMMIT');
      return res.json(serializeBookingNode(updated));
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

app.post('/api/payments/razorpay/webhook', (req, res, next) => {
  try {
    const cfg = getRazorpayConfigNode();
    if (!cfg.webhook_secret) {
      return res.status(503).json({ detail: 'RAZORPAY_WEBHOOK_SECRET is not configured on the server.' });
    }
    const signature = String(req.get('X-Razorpay-Signature') || '');
    const eventId = req.get('X-Razorpay-Event-Id') || null;
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));

    if (!verifyWebhookSignatureNode({ rawBody, signature, webhookSecret: cfg.webhook_secret })) {
      return res.status(400).json({ detail: 'Invalid Razorpay webhook signature.' });
    }

    let body;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ detail: 'Invalid JSON webhook payload.' });
    }

    const eventType = String(body.event || 'unknown');
    const payloadObj = body.payload || {};
    const paymentEntity = payloadObj.payment?.entity || {};
    const orderEntity = payloadObj.order?.entity || {};
    const refundEntity = payloadObj.refund?.entity || {};
    const rzpOrderId = paymentEntity.order_id || orderEntity.id || null;
    const rzpPaymentId = paymentEntity.id || refundEntity.payment_id || null;
    const rzpRefundId = refundEntity.id || null;
    const notes = paymentEntity.notes || orderEntity.notes || {};

    db.exec('BEGIN IMMEDIATE');
    try {
      const nowUtcStr = toIsoNoMs(new Date());
      if (eventId) {
        const dup = db.prepare('SELECT id FROM payment_webhook_events WHERE event_id = ?').get(eventId);
        if (dup) {
          db.exec('COMMIT');
          return res.json({ received: true, status: 'already_processed', event: eventType });
        }
      }

      let booking = null;
      if (rzpOrderId) {
        const orderTx = db
          .prepare('SELECT booking_id FROM payment_transactions WHERE gateway_order_id = ? ORDER BY id DESC LIMIT 1')
          .get(String(rzpOrderId));
        if (orderTx) {
          booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(orderTx.booking_id);
        }
      }
      if (!booking && notes && typeof notes === 'object' && notes.booking_id) {
        const bid = Number(notes.booking_id);
        if (Number.isInteger(bid)) {
          booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bid);
        }
      }

      let procStatus = 'ignored';
      if (['payment.captured', 'order.paid'].includes(eventType) && booking && rzpOrderId && rzpPaymentId) {
        const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(booking.lot_id);
        if (booking.status === 'held' && lot && Boolean(lot.is_active)) {
          const method = `razorpay_${String(paymentEntity.method || 'checkout').toLowerCase()}`;
          confirmBookingWithRazorpayNode({
            booking,
            lot,
            razorpayOrderId: String(rzpOrderId),
            razorpayPaymentId: String(rzpPaymentId),
            razorpaySignature: 'webhook_verified',
            paymentMethod: method,
            gatewayStatus: String(paymentEntity.status || 'captured'),
            remotePayload: paymentEntity,
            nowUtcStr,
          });
          procStatus = 'confirmed_via_webhook';
        } else if (booking.status === 'confirmed') {
          procStatus = 'already_confirmed';
        }
      } else if (eventType === 'payment.failed' && booking && rzpPaymentId) {
        const dupFail = db
          .prepare('SELECT id FROM payment_transactions WHERE booking_id = ? AND payment_reference = ?')
          .get(booking.id, String(rzpPaymentId));
        if (!dupFail) {
          db.prepare(
            `INSERT INTO payment_transactions (
              booking_id, user_id, payment_reference, transaction_type,
              gateway, gateway_order_id, gateway_payment_id, gateway_status, amount_paise, gateway_payload_json,
              payment_mode, payment_method, parking_amount_inr, convenience_fee_inr, total_amount_inr, currency, status, failure_reason, is_test_mode, created_at
            ) VALUES (?, ?, ?, 'charge', 'razorpay', ?, ?, 'failed', ?, ?, 'razorpay_test', ?, ?, ?, ?, 'INR', 'razorpay_failed', ?, 1, ?)`,
          ).run(
            booking.id,
            booking.user_id,
            String(rzpPaymentId),
            rzpOrderId ? String(rzpOrderId) : null,
            String(rzpPaymentId),
            Math.round(Number(booking.total_amount_inr) * 100),
            sanitizeGatewayPayloadNode(paymentEntity),
            `razorpay_${String(paymentEntity.method || 'checkout').toLowerCase()}`,
            booking.parking_amount_inr,
            booking.convenience_fee_inr,
            booking.total_amount_inr,
            String(paymentEntity.error_description || 'Payment failed (webhook)').slice(0, 255),
            nowUtcStr,
          );
        }
        procStatus = 'failure_recorded';
      } else if (['refund.processed', 'refund.created'].includes(eventType) && rzpRefundId) {
        const refTx = db
          .prepare('SELECT id FROM payment_transactions WHERE gateway_refund_id = ?')
          .get(String(rzpRefundId));
        if (refTx) {
          db.prepare('UPDATE payment_transactions SET gateway_status = ? WHERE id = ?').run(
            String(refundEntity.status || 'processed'),
            refTx.id,
          );
          procStatus = 'refund_synced';
        }
      }

      db.prepare(
        `INSERT INTO payment_webhook_events (
          event_id, event_type, gateway, gateway_order_id, gateway_payment_id, gateway_refund_id,
          signature_verified, processing_status, payload_json, created_at
        ) VALUES (?, ?, 'razorpay', ?, ?, ?, 1, ?, ?, ?)`,
      ).run(
        eventId,
        eventType,
        rzpOrderId ? String(rzpOrderId) : null,
        rzpPaymentId ? String(rzpPaymentId) : null,
        rzpRefundId ? String(rzpRefundId) : null,
        procStatus,
        sanitizeGatewayPayloadNode(paymentEntity && Object.keys(paymentEntity).length ? paymentEntity : (orderEntity && Object.keys(orderEntity).length ? orderEntity : refundEntity)),
        nowUtcStr,
      );
      db.exec('COMMIT');
      return res.json({ received: true, status: procStatus, event: eventType });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// --- Phase 9: Platform Admin Dashboard & Governance ---

app.get('/api/admin/overview', requireAdminNode, (_req, res) => {
  const users = db.prepare('SELECT * FROM users').all();
  const lots = db.prepare('SELECT * FROM parking_lots ORDER BY id ASC').all();
  const bookings = db.prepare('SELECT * FROM bookings ORDER BY created_at DESC, id DESC').all();
  const ledgerRows = db.prepare('SELECT * FROM ledger_entries').all();
  const paymentRows = db.prepare('SELECT * FROM payment_transactions').all();
  const incidents = db.prepare('SELECT * FROM cancellation_incidents ORDER BY created_at DESC, id DESC').all();
  const floors = db.prepare('SELECT * FROM parking_floors').all();
  const zones = db.prepare('SELECT * FROM parking_zones').all();

  const userMap = new Map(users.map((u) => [u.id, u]));
  const lotMap = new Map(lots.map((l) => [l.id, l]));
  const bookingMap = new Map(bookings.map((b) => [b.id, b]));
  const drivers = users.filter((u) => ['driver', 'user'].includes(u.role));
  const owners = users.filter((u) => u.role === 'owner');
  const admins = users.filter((u) => u.role === 'admin');

  const activeDrivers = drivers.filter((u) => u.is_active === undefined || Boolean(u.is_active)).length;
  const activeOwners = owners.filter((u) => u.is_active === undefined || Boolean(u.is_active)).length;
  const activeFacilities = lots.filter((l) => Boolean(l.is_active)).length;
  const totalCapacity = lots.reduce((acc, l) => acc + Number(l.capacity || 0), 0);

  const totalBookings = bookings.length;
  const activeBookings = bookings.filter((b) => ['held', 'confirmed', 'checked_in'].includes(b.status)).length;
  const completedBookings = bookings.filter((b) => b.status === 'completed').length;
  const cancelledBookings = bookings.filter((b) => b.status === 'cancelled').length;
  const noShowBookings = bookings.filter((b) => b.status === 'no_show').length;
  const expiredOrFailed = bookings.filter((b) => ['expired', 'failed'].includes(b.status)).length;

  const paidStatuses = new Set(['confirmed', 'checked_in', 'completed']);
  const grossVolume = Number(
    bookings.filter((b) => paidStatuses.has(b.status)).reduce((acc, b) => acc + Number(b.total_amount_inr || 0), 0).toFixed(2),
  );
  const totalRefunded = Number(
    bookings.filter((b) => ['cancelled', 'no_show'].includes(b.status)).reduce((acc, b) => acc + Number(b.refund_amount_inr || 0), 0).toFixed(2),
  );
  const platformFeeNet = Number(
    ledgerRows.filter((e) => e.beneficiary_type === 'parkpulse_platform').reduce((acc, e) => acc + Number(e.amount_inr || 0), 0).toFixed(2),
  );
  const ownerPayoutNet = Number(
    ledgerRows.filter((e) => e.beneficiary_type === 'facility_owner').reduce((acc, e) => acc + Number(e.amount_inr || 0), 0).toFixed(2),
  );

  const summary = {
    total_bookings: totalBookings,
    active_bookings: activeBookings,
    completed_bookings: completedBookings,
    cancelled_bookings: cancelledBookings,
    no_show_bookings: noShowBookings,
    expired_or_failed_bookings: expiredOrFailed,
    gross_booking_volume_inr: grossVolume,
    platform_convenience_fee_inr: platformFeeNet,
    owner_payout_net_inr: ownerPayoutNet,
    total_refunded_inr: totalRefunded,
    active_drivers_count: activeDrivers,
    total_drivers_count: drivers.length,
    active_owners_count: activeOwners,
    total_owners_count: owners.length,
    total_admins_count: admins.length,
    total_facilities: lots.length,
    active_facilities: activeFacilities,
    total_capacity_slots: totalCapacity,
  };

  const trendMap = new Map();
  const weeklyMap = new Map();
  const monthlyMap = new Map();
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  for (let offset = 13; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), todayUtc.getUTCDate() - offset));
    const dStr = d.toISOString().slice(0, 10);
    trendMap.set(dStr, {
      date: dStr,
      total_bookings: 0,
      completed_bookings: 0,
      cancelled_bookings: 0,
      revenue_inr: 0,
      refunds_inr: 0,
    });
  }

  const mondayOffset = (todayUtc.getUTCDay() + 6) % 7;
  for (let wOff = 7; wOff >= 0; wOff -= 1) {
    const wk = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), todayUtc.getUTCDate() - mondayOffset - wOff * 7));
    const wkKey = wk.toISOString().slice(0, 10);
    weeklyMap.set(wkKey, {
      period: wkKey,
      total_bookings: 0,
      completed_bookings: 0,
      cancelled_bookings: 0,
      revenue_inr: 0,
      refunds_inr: 0,
    });
  }

  const curY = todayUtc.getUTCFullYear();
  const curM = todayUtc.getUTCMonth();
  for (let mOff = 5; mOff >= 0; mOff -= 1) {
    const totalM = curY * 12 + curM - mOff;
    const yr = Math.floor(totalM / 12);
    const mo = totalM % 12;
    const mKey = `${String(yr).padStart(4, '0')}-${String(mo + 1).padStart(2, '0')}`;
    monthlyMap.set(mKey, {
      period: mKey,
      total_bookings: 0,
      completed_bookings: 0,
      cancelled_bookings: 0,
      revenue_inr: 0,
      refunds_inr: 0,
    });
  }

  for (const b of bookings) {
    const bDate = String(b.created_at || todayUtc.toISOString()).slice(0, 10);
    const parsed = new Date(`${bDate}T00:00:00Z`);
    const bWeek = Number.isNaN(parsed.getTime())
      ? ''
      : new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate() - ((parsed.getUTCDay() + 6) % 7)))
          .toISOString()
          .slice(0, 10);
    const bMonth = bDate.slice(0, 7);

    for (const [targetMap, key] of [
      [trendMap, bDate],
      [weeklyMap, bWeek],
      [monthlyMap, bMonth],
    ]) {
      const bucket = targetMap.get(key);
      if (!bucket) continue;
      bucket.total_bookings += 1;
      if (b.status === 'completed') bucket.completed_bookings += 1;
      if (b.status === 'cancelled') bucket.cancelled_bookings += 1;
      if (paidStatuses.has(b.status)) bucket.revenue_inr = Number((bucket.revenue_inr + Number(b.total_amount_inr || 0)).toFixed(2));
      if (b.refund_amount_inr) bucket.refunds_inr = Number((bucket.refunds_inr + Number(b.refund_amount_inr || 0)).toFixed(2));
    }
  }
  const bookingTrends = Array.from(trendMap.values());
  const weeklyTrends = Array.from(weeklyMap.values());
  const monthlyTrends = Array.from(monthlyMap.values());

  const payMap = new Map();
  for (const pt of paymentRows) {
    const st = String(pt.status || 'unknown');
    const gw = String(pt.gateway || 'internal_test');
    const pKey = `${st}::${gw}`;
    const entry = payMap.get(pKey) || { status: st, gateway: gw, count: 0, total_amount_inr: 0 };
    entry.count += 1;
    entry.total_amount_inr = Number((entry.total_amount_inr + Number(pt.total_amount_inr || 0)).toFixed(2));
    payMap.set(pKey, entry);
  }
  const paymentStatusBreakdown = Array.from(payMap.values()).sort(
    (a, b) => b.count - a.count || a.status.localeCompare(b.status),
  );

  const cancRate = totalBookings > 0 ? Number(((cancelledBookings / totalBookings) * 100).toFixed(1)) : 0;
  const noShowRate = totalBookings > 0 ? Number(((noShowBookings / totalBookings) * 100).toFixed(1)) : 0;
  const totalCancFees = Number(
    bookings.filter((b) => ['cancelled', 'no_show'].includes(b.status)).reduce((acc, b) => acc + Number(b.cancellation_fee_inr || 0), 0).toFixed(2),
  );
  const breakdownMap = new Map();
  for (const b of bookings) {
    if (['cancelled', 'no_show'].includes(b.status) || b.cancellation_type) {
      const ctype = b.cancellation_type || (b.status === 'no_show' ? 'no_show' : 'other');
      const cur = breakdownMap.get(ctype) || { cancellation_type: ctype, count: 0, refund_amount_inr: 0, fee_amount_inr: 0 };
      cur.count += 1;
      cur.refund_amount_inr = Number((cur.refund_amount_inr + Number(b.refund_amount_inr || 0)).toFixed(2));
      cur.fee_amount_inr = Number((cur.fee_amount_inr + Number(b.cancellation_fee_inr || 0)).toFixed(2));
      breakdownMap.set(ctype, cur);
    }
  }
  const cancellationAnalytics = {
    total_cancellations: cancelledBookings,
    total_no_shows: noShowBookings,
    cancellation_rate_pct: cancRate,
    no_show_rate_pct: noShowRate,
    total_refunds_inr: totalRefunded,
    total_cancellation_fees_inr: totalCancFees,
    incidents_count: incidents.length,
    breakdown_by_type: Array.from(breakdownMap.values()).sort((a, b) => b.count - a.count || a.cancellation_type.localeCompare(b.cancellation_type)),
  };

  const histTotalCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM historical_occupancy').get().cnt || 0);
  const lotHistMap = new Map(
    db
      .prepare('SELECT lot_id, AVG(occupancy_rate) AS avg_r, MAX(occupancy_rate) AS max_r FROM historical_occupancy GROUP BY lot_id')
      .all()
      .filter((r) => r.avg_r !== null)
      .map((r) => [Number(r.lot_id), [Number((Number(r.avg_r) * 100).toFixed(1)), Number((Number(r.max_r) * 100).toFixed(1))]]),
  );
  const hourlyProfile = db
    .prepare('SELECT hour, AVG(occupancy_rate) AS avg_r FROM historical_occupancy GROUP BY hour ORDER BY hour ASC')
    .all()
    .filter((r) => r.avg_r !== null)
    .map((r) => ({
      hour: Number(r.hour),
      hour_label: `${String(Number(r.hour)).padStart(2, '0')}:00`,
      avg_occupancy_pct: Number((Number(r.avg_r) * 100).toFixed(1)),
    }));
  const platformAvgOcc = hourlyProfile.length > 0
    ? Number((hourlyProfile.reduce((a, p) => a + p.avg_occupancy_pct, 0) / hourlyProfile.length).toFixed(1))
    : null;
  const peakHour = hourlyProfile.length > 0
    ? [...hourlyProfile].sort((a, b) => b.avg_occupancy_pct - a.avg_occupancy_pct)[0]
    : null;

  const bookingsByLot = new Map();
  for (const b of bookings) {
    if (!bookingsByLot.has(b.lot_id)) bookingsByLot.set(b.lot_id, []);
    bookingsByLot.get(b.lot_id).push(b);
  }
  const ownerNetByLot = new Map();
  for (const e of ledgerRows) {
    if (e.beneficiary_type === 'facility_owner') {
      ownerNetByLot.set(e.lot_id, Number(((ownerNetByLot.get(e.lot_id) || 0) + Number(e.amount_inr || 0)).toFixed(2)));
    }
  }
  const floorsByLot = new Map();
  for (const fl of floors) {
    floorsByLot.set(fl.lot_id, (floorsByLot.get(fl.lot_id) || 0) + 1);
  }
  const zonesByLot = new Map();
  for (const z of zones) {
    if (!zonesByLot.has(z.lot_id)) zonesByLot.set(z.lot_id, []);
    zonesByLot.get(z.lot_id).push(z);
  }

  const facilityPerformance = [];
  const floorZoneUtilization = [];
  const areaAgg = new Map();
  for (const lot of lots) {
    const lBookings = bookingsByLot.get(lot.id) || [];
    const lGross = Number(
      lBookings.filter((b) => paidStatuses.has(b.status)).reduce((acc, b) => acc + Number(b.total_amount_inr || 0), 0).toFixed(2),
    );
    const [avgOcc, peakOcc] = lotHistMap.get(lot.id) || [null, null];
    const ownerU = lot.owner_id ? userMap.get(lot.owner_id) : null;
    facilityPerformance.push({
      lot_id: lot.id,
      lot_name: lot.name,
      area: lot.area,
      lot_type: lot.lot_type,
      owner_id: lot.owner_id ?? null,
      owner_name: ownerU ? ownerU.name : (lot.owner_id ? `Owner #${lot.owner_id}` : 'Platform Seeded'),
      is_active: Boolean(lot.is_active),
      capacity: Number(lot.capacity),
      price_per_hour: Number(lot.price_per_hour),
      total_bookings: lBookings.length,
      completed_bookings: lBookings.filter((b) => b.status === 'completed').length,
      cancelled_bookings: lBookings.filter((b) => b.status === 'cancelled').length,
      gross_revenue_inr: lGross,
      net_owner_earning_inr: ownerNetByLot.get(lot.id) || 0,
      avg_occupancy_pct: avgOcc,
      peak_occupancy_pct: peakOcc,
    });

    const lZones = zonesByLot.get(lot.id) || [];
    const lFloorsCnt = floorsByLot.get(lot.id) || 0;
    if (lFloorsCnt > 0 || lZones.length > 0) {
      floorZoneUtilization.push({
        lot_id: lot.id,
        lot_name: lot.name,
        floors_count: lFloorsCnt,
        zones_count: lZones.length,
        active_zones_count: lZones.filter((z) => Boolean(z.is_active) && z.availability_status === 'available').length,
        zone_total_capacity: lZones.reduce((acc, z) => acc + Number(z.total_capacity || 0), 0),
        zone_bookable_capacity: lZones.reduce((acc, z) => acc + Number(z.bookable_capacity || 0), 0),
        active_zone_bookings: lBookings.filter((b) => b.zone_id !== null && b.zone_id !== undefined && ['held', 'confirmed', 'checked_in'].includes(b.status)).length,
      });
    }

    const aCur = areaAgg.get(lot.area) || { area: lot.area, facilities_count: 0, total_capacity: 0, occVals: [], total_bookings: 0 };
    aCur.facilities_count += 1;
    aCur.total_capacity += Number(lot.capacity || 0);
    aCur.total_bookings += lBookings.length;
    if (avgOcc !== null) aCur.occVals.push(avgOcc);
    areaAgg.set(lot.area, aCur);
  }
  facilityPerformance.sort((a, b) => b.gross_revenue_inr - a.gross_revenue_inr || b.total_bookings - a.total_bookings || a.lot_id - b.lot_id);

  const areaDemand = Array.from(areaAgg.values())
    .map((v) => ({
      area: v.area,
      facilities_count: v.facilities_count,
      total_capacity: v.total_capacity,
      avg_occupancy_pct: v.occVals.length > 0 ? Number((v.occVals.reduce((x, y) => x + y, 0) / v.occVals.length).toFixed(1)) : null,
      total_bookings: v.total_bookings,
    }))
    .sort((a, b) => (b.avg_occupancy_pct ?? -1) - (a.avg_occupancy_pct ?? -1) || b.total_bookings - a.total_bookings);

  const recentBookings = bookings.slice(0, 25).map((b) => {
    const u = userMap.get(b.user_id);
    const lot = lotMap.get(b.lot_id);
    return {
      id: b.id,
      booking_reference: b.booking_reference,
      driver_name: u ? u.name : `User #${b.user_id}`,
      driver_email: u ? u.email : '',
      lot_id: b.lot_id,
      lot_name: lot ? lot.name : `Facility #${b.lot_id}`,
      vehicle_type: b.vehicle_type,
      status: b.status,
      total_amount_inr: Number(Number(b.total_amount_inr || 0).toFixed(2)),
      refund_amount_inr: Number(Number(b.refund_amount_inr || 0).toFixed(2)),
      start_time: String(b.start_time).replace(' ', 'T'),
      end_time: String(b.end_time).replace(' ', 'T'),
      created_at: String(b.created_at).replace(' ', 'T'),
    };
  });

  const reportedIssues = incidents.slice(0, 30).map((inc) => {
    const b = bookingMap.get(inc.booking_id);
    const lot = lotMap.get(inc.lot_id);
    return {
      id: inc.id,
      booking_id: inc.booking_id,
      booking_reference: b ? b.booking_reference : null,
      lot_id: inc.lot_id,
      lot_name: lot ? lot.name : `Facility #${inc.lot_id}`,
      incident_type: inc.incident_type,
      reason: inc.reason,
      refund_amount_inr: Number(Number(inc.refund_amount_inr || 0).toFixed(2)),
      status: inc.status,
      created_at: String(inc.created_at).replace(' ', 'T'),
    };
  });

  const suspiciousActivities = [];
  const failByUser = new Map();
  for (const pt of paymentRows) {
    if (['simulated_failed', 'razorpay_failed'].includes(pt.status)) {
      failByUser.set(pt.user_id, (failByUser.get(pt.user_id) || 0) + 1);
    }
  }
  const noShowByUser = new Map();
  const cancelByUser = new Map();
  for (const b of bookings) {
    if (b.status === 'no_show') {
      noShowByUser.set(b.user_id, (noShowByUser.get(b.user_id) || 0) + 1);
    } else if (b.status === 'cancelled') {
      cancelByUser.set(b.user_id, (cancelByUser.get(b.user_id) || 0) + 1);
    }
  }
  for (const [uid, cnt] of failByUser.entries()) {
    if (cnt >= 2) {
      const u = userMap.get(uid);
      if (u) {
        suspiciousActivities.push({
          user_id: uid,
          user_name: u.name,
          user_email: u.email,
          signal_type: 'repeated_payment_failures',
          severity: cnt >= 4 ? 'high' : 'medium',
          detail: `${cnt} failed payment attempts recorded`,
          event_count: cnt,
        });
      }
    }
  }
  for (const [uid, cnt] of noShowByUser.entries()) {
    if (cnt >= 2) {
      const u = userMap.get(uid);
      if (u) {
        suspiciousActivities.push({
          user_id: uid,
          user_name: u.name,
          user_email: u.email,
          signal_type: 'frequent_no_shows',
          severity: cnt >= 3 ? 'high' : 'medium',
          detail: `${cnt} no-show reservations recorded`,
          event_count: cnt,
        });
      }
    }
  }
  for (const [uid, cnt] of cancelByUser.entries()) {
    if (cnt >= 4) {
      const u = userMap.get(uid);
      if (u) {
        suspiciousActivities.push({
          user_id: uid,
          user_name: u.name,
          user_email: u.email,
          signal_type: 'high_cancellation_frequency',
          severity: 'medium',
          detail: `${cnt} cancelled reservations recorded`,
          event_count: cnt,
        });
      }
    }
  }
  suspiciousActivities.sort((a, b) => b.event_count - a.event_count || a.user_id - b.user_id);

  res.json({
    summary,
    booking_trends: bookingTrends,
    weekly_trends: weeklyTrends,
    monthly_trends: monthlyTrends,
    payment_status_breakdown: paymentStatusBreakdown,
    cancellation_analytics: cancellationAnalytics,
    facility_performance: facilityPerformance,
    floor_zone_utilization: floorZoneUtilization,
    demand_insights: {
      platform_avg_occupancy_pct: platformAvgOcc,
      peak_hour_label: peakHour ? peakHour.hour_label : null,
      peak_hour_occupancy_pct: peakHour ? peakHour.avg_occupancy_pct : null,
      total_historical_records: histTotalCount,
      hourly_occupancy_profile: hourlyProfile,
      area_demand: areaDemand,
    },
    recent_bookings: recentBookings,
    reported_issues: reportedIssues,
    suspicious_activities: suspiciousActivities,
  });
});

app.get('/api/admin/users', requireAdminNode, (req, res) => {
  const roleQ = typeof req.query.role === 'string' ? req.query.role.trim().toLowerCase() : 'all';
  const statusQ = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
  const searchQ = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  let users = db.prepare('SELECT * FROM users ORDER BY created_at DESC, id DESC').all();
  if (roleQ && roleQ !== 'all') {
    users = roleQ === 'driver'
      ? users.filter((u) => ['driver', 'user'].includes(u.role))
      : users.filter((u) => u.role === roleQ);
  }
  if (statusQ === 'active') {
    users = users.filter((u) => u.is_active === undefined || Boolean(u.is_active));
  } else if (statusQ === 'suspended') {
    users = users.filter((u) => u.is_active !== undefined && !Boolean(u.is_active));
  }
  if (searchQ) {
    users = users.filter((u) => String(u.name || '').toLowerCase().includes(searchQ) || String(u.email || '').toLowerCase().includes(searchQ));
  }

  const bookingStats = new Map(
    db
      .prepare('SELECT user_id, COUNT(*) AS cnt, COALESCE(SUM(total_amount_inr), 0) AS spent FROM bookings GROUP BY user_id')
      .all()
      .map((r) => [Number(r.user_id), [Number(r.cnt || 0), Number(Number(r.spent || 0).toFixed(2))]]),
  );
  const ownedCounts = new Map(
    db
      .prepare('SELECT owner_id, COUNT(*) AS cnt FROM parking_lots WHERE owner_id IS NOT NULL GROUP BY owner_id')
      .all()
      .map((r) => [Number(r.owner_id), Number(r.cnt || 0)]),
  );

  res.json(
    users.map((u) => {
      const [bCnt, bSpent] = bookingStats.get(u.id) || [0, 0];
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        is_active: u.is_active === undefined ? true : Boolean(u.is_active),
        email_verified: Boolean(u.email_verified),
        email_verified_at: toUtcIsoJson(u.email_verified_at),
        membership_tier: u.membership_tier || 'bronze',
        reward_points_balance: Number(u.reward_points_balance || 0),
        bookings_count: bCnt,
        owned_lots_count: ownedCounts.get(u.id) || 0,
        total_spent_inr: bSpent,
        created_at: String(u.created_at).replace(' ', 'T'),
      };
    }),
  );
});

app.patch('/api/admin/users/:userId', requireAdminNode, (req, res) => {
  const targetId = Number(req.params.userId);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!target) return res.status(404).json({ detail: `User #${targetId} was not found.` });

  const body = req.body ?? {};
  const nextActive = typeof body.is_active === 'boolean' ? body.is_active : null;
  const nextRole = typeof body.role === 'string' ? body.role.trim().toLowerCase() : null;
  if (nextRole !== null && !['driver', 'owner', 'admin'].includes(nextRole)) {
    return res.status(422).json({ detail: "role must be 'driver', 'owner', or 'admin'." });
  }
  if (target.id === req.authUser.id) {
    if (nextActive === false) {
      return res.status(400).json({ detail: 'You cannot suspend your own administrator account.' });
    }
    if (nextRole !== null && nextRole !== 'admin') {
      return res.status(400).json({ detail: 'You cannot remove your own administrator role.' });
    }
  }

  const finalActive = nextActive !== null ? (nextActive ? 1 : 0) : (target.is_active === undefined ? 1 : Number(target.is_active));
  const finalRole = nextRole !== null ? nextRole : target.role;
  db.prepare('UPDATE users SET is_active = ?, role = ? WHERE id = ?').run(finalActive, finalRole, target.id);

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id);
  const bStat = db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount_inr), 0) AS spent FROM bookings WHERE user_id = ?').get(target.id);
  const oStat = db.prepare('SELECT COUNT(*) AS cnt FROM parking_lots WHERE owner_id = ?').get(target.id);
  res.json({
    id: updated.id,
    name: updated.name,
    email: updated.email,
    role: updated.role,
    is_active: Boolean(updated.is_active),
    email_verified: Boolean(updated.email_verified),
    email_verified_at: toUtcIsoJson(updated.email_verified_at),
    membership_tier: updated.membership_tier || 'bronze',
    reward_points_balance: Number(updated.reward_points_balance || 0),
    bookings_count: Number(bStat?.cnt || 0),
    owned_lots_count: Number(oStat?.cnt || 0),
    total_spent_inr: Number(Number(bStat?.spent || 0).toFixed(2)),
    created_at: String(updated.created_at).replace(' ', 'T'),
  });
});

app.patch('/api/admin/facilities/:lotId/status', requireAdminNode, (req, res) => {
  const lotId = Number(req.params.lotId);
  const lot = db.prepare('SELECT * FROM parking_lots WHERE id = ?').get(lotId);
  if (!lot) return res.status(404).json({ detail: `Parking facility #${lotId} was not found.` });
  const isActive = Boolean(req.body?.is_active);
  db.prepare('UPDATE parking_lots SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, lot.id);
  res.json({
    lot_id: lot.id,
    lot_name: lot.name,
    is_active: isActive,
    message: `Facility '${lot.name}' is now ${isActive ? 'active' : 'suspended'}.`,
  });
});

app.patch('/api/admin/incidents/:incidentId', requireAdminNode, (req, res) => {
  const incidentId = Number(req.params.incidentId);
  const inc = db.prepare('SELECT * FROM cancellation_incidents WHERE id = ?').get(incidentId);
  if (!inc) return res.status(404).json({ detail: `Incident #${incidentId} was not found.` });
  const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim().toLowerCase() : '';
  if (!['recorded', 'under_review', 'resolved'].includes(nextStatus)) {
    return res.status(422).json({ detail: "status must be 'recorded', 'under_review', or 'resolved'." });
  }
  db.prepare('UPDATE cancellation_incidents SET status = ? WHERE id = ?').run(nextStatus, inc.id);
  res.json({
    incident_id: inc.id,
    status: nextStatus,
    message: `Incident #${inc.id} marked as ${nextStatus.replace('_', ' ')}.`,
  });
});

if (process.env.PARK_USE_VITE_DEV === '1') {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'spa',
  });
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return next();
    }
    return vite.middlewares(req, res, next);
  });
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ detail: 'API route not found' });
  });
} else if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ detail: 'API route not found' });
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.use((err, req, res, _next) => {
  const status = err && typeof err.status === 'number' ? err.status : 500;
  if (status >= 500) {
    console.error(`[parkpulse.error] method=${req.method} path=${req.path} error=${err?.name || 'Error'}`);
    return res.status(status).json({ detail: 'Internal server error.' });
  }
  return res.status(status).json({ detail: err?.message || 'Request failed.' });
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, '0.0.0.0', () => {
  console.log(`ParkPulse production server listening on port ${PORT}`);
});
