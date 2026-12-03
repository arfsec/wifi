import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'limopancer.db');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62')) {
    return '0' + digits.slice(2);
  }
  if (digits.startsWith('8')) {
    return '0' + digits;
  }
  return digits;
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function findNearestOdp(lat: number, lng: number): {
  code: string;
  area: string;
  distanceMeters: number;
  availablePorts: number;
} | null {
  const nodes = db
    .prepare(`SELECT code, area, total_ports, used_ports, latitude, longitude FROM odp_nodes WHERE latitude IS NOT NULL AND longitude IS NOT NULL`)
    .all() as Array<{
    code: string;
    area: string;
    total_ports: number;
    used_ports: number;
    latitude: number;
    longitude: number;
  }>;

  if (nodes.length === 0) return null;
  let best: { code: string; area: string; distanceMeters: number; availablePorts: number } | null = null;
  for (const n of nodes) {
    const dist = haversineMeters(lat, lng, Number(n.latitude), Number(n.longitude));
    if (!best || dist < best.distanceMeters) {
      best = {
        code: n.code,
        area: n.area,
        distanceMeters: dist,
        availablePorts: Math.max(0, Number(n.total_ports) - Number(n.used_ports)),
      };
    }
  }
  return best;
}

function ensureColumn(table: string, colName: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${colName} ${definition}`);
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_auth (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      speed_mbps INTEGER NOT NULL,
      upload_mbps INTEGER NOT NULL,
      price INTEGER NOT NULL,
      sla_label TEXT NOT NULL DEFAULT 'Unlimited FUP Free',
      description TEXT NOT NULL DEFAULT '',
      is_popular INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS odp_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      area TEXT NOT NULL,
      total_ports INTEGER NOT NULL DEFAULT 8,
      used_ports INTEGER NOT NULL DEFAULT 0,
      optical_power TEXT NOT NULL DEFAULT '-18.5 dBm',
      status TEXT NOT NULL DEFAULT 'normal',
      notes TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      area TEXT NOT NULL,
      address TEXT NOT NULL,
      plan_name TEXT NOT NULL,
      monthly_fee INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      notes TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      gps_accuracy INTEGER,
      nearest_odp TEXT NOT NULL DEFAULT '',
      nearest_odp_distance_m INTEGER,
      assigned_worker_id INTEGER,
      survey_status TEXT NOT NULL DEFAULT 'pending',
      survey_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      worker_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role_title TEXT NOT NULL DEFAULT 'Teknisi Lapangan',
      area TEXT NOT NULL DEFAULT 'Semua Area',
      phone TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      area TEXT NOT NULL,
      package_name TEXT NOT NULL,
      monthly_fee INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      address TEXT NOT NULL DEFAULT '',
      odp_code TEXT NOT NULL DEFAULT '',
      pppoe_username TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plan_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      current_plan TEXT NOT NULL,
      requested_plan TEXT NOT NULL,
      requested_fee INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_code TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      amount INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unpaid',
      payment_method TEXT NOT NULL DEFAULT '',
      payment_note TEXT NOT NULL DEFAULT '',
      paid_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'info',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      area TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'major',
      description TEXT NOT NULL,
      estimated_recovery TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      admin_reply TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      gps_accuracy INTEGER,
      odp_code TEXT NOT NULL DEFAULT '',
      photo_data TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      reference_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  // Safe migrations for existing databases
  ensureColumn('customers', 'pppoe_username', `TEXT NOT NULL DEFAULT ''`);
  ensureColumn('customers', 'latitude', `REAL`);
  ensureColumn('customers', 'longitude', `REAL`);

  ensureColumn('odp_nodes', 'latitude', `REAL`);
  ensureColumn('odp_nodes', 'longitude', `REAL`);

  ensureColumn('registrations', 'latitude', `REAL`);
  ensureColumn('registrations', 'longitude', `REAL`);
  ensureColumn('registrations', 'gps_accuracy', `INTEGER`);
  ensureColumn('registrations', 'nearest_odp', `TEXT NOT NULL DEFAULT ''`);
  ensureColumn('registrations', 'nearest_odp_distance_m', `INTEGER`);

  ensureColumn('complaints', 'latitude', `REAL`);
  ensureColumn('complaints', 'longitude', `REAL`);
  ensureColumn('complaints', 'gps_accuracy', `INTEGER`);
  ensureColumn('complaints', 'odp_code', `TEXT NOT NULL DEFAULT ''`);
  ensureColumn('complaints', 'photo_data', `TEXT NOT NULL DEFAULT ''`);
  ensureColumn('complaints', 'assigned_worker_id', `INTEGER`);
  ensureColumn('complaints', 'worker_status', `TEXT NOT NULL DEFAULT ''`);
  ensureColumn('complaints', 'resolution_photo', `TEXT NOT NULL DEFAULT ''`);

  ensureColumn('registrations', 'assigned_worker_id', `INTEGER`);
  ensureColumn('registrations', 'survey_status', `TEXT NOT NULL DEFAULT 'pending'`);
  ensureColumn('registrations', 'survey_notes', `TEXT NOT NULL DEFAULT ''`);

  seedInitialData();
}

function seedInitialData(): void {
  const isoNow = new Date().toISOString();

  const defaultSettings: Record<string, string> = {
    brand_name: 'LimoPancer WiFi',
    qris_payload: '00020101021126570011ID.DANA.WWW01189360091530000000000209LimoPancer0303UMI51440014ID.CO.QRIS.WWW0215ID10200000000010303UMI5204481453033605802ID5915LimoPancer WiFi6007Depok6105165156304A1B2',
    bank_name: 'BCA',
    bank_account: '7150-8892-10',
    bank_holder: 'LimoPancer Net Nusantara',
    ewallet_info: 'DANA / OVO / GoPay: 0812-9900-4455',
    whatsapp_admin: '081299004455',
    hosting_url: 'https://limopancer.com/wifi',
  };

  const upsertSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
  for (const [k, v] of Object.entries(defaultSettings)) {
    upsertSetting.run(k, v);
  }

  const planCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM plans`).get() as { cnt: number }).cnt;
  if (planCount === 0) {
    const insertPlan = db.prepare(`
      INSERT INTO plans (name, speed_mbps, upload_mbps, price, sla_label, description, is_popular, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertPlan.run('Home Fiber 20 Mbps', 20, 10, 150000, 'Unlimited Tanpa FUP', 'Ideal untuk 3-5 perangkat, streaming HD, dan belajar daring.', 0, isoNow);
    insertPlan.run('Family Fiber 35 Mbps', 35, 20, 220000, 'Unlimited · Prioritas', 'Lancar untuk WFH, video call rapat, dan Smart TV 4K.', 1, isoNow);
    insertPlan.run('Usaha Ultra 50 Mbps', 50, 30, 320000, 'SLA 99.5% · IP Dinamis', 'Cocok untuk kafe, kantor kecil, kasir POS, dan CCTV cloud.', 0, isoNow);
    insertPlan.run('Dedicated Pro 100 Mbps', 100, 50, 550000, 'SLA 99.8% · Support VIP', 'Bandwidth simetris tinggi untuk studio kreatif dan bisnis padat trafik.', 0, isoNow);
  }

  const odpCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM odp_nodes`).get() as { cnt: number }).cnt;
  if (odpCount === 0) {
    const insertOdp = db.prepare(`
      INSERT INTO odp_nodes (code, area, total_ports, used_ports, optical_power, status, notes, latitude, longitude, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertOdp.run('ODP-LM01', 'RW 01 - Jl. Limo Raya', 8, 6, '-17.8 dBm', 'normal', 'Tiang PLN depan Musholla Al-Ikhlas', -6.3738, 106.7812, isoNow);
    insertOdp.run('ODP-PC02', 'RW 02 - Blok Pancer', 8, 5, '-18.4 dBm', 'normal', 'Pertigaan Gg. Pancer Indah', -6.3752, 106.7834, isoNow);
    insertOdp.run('ODP-PS01', 'RW 03 - Pasar Limo', 16, 11, '-19.1 dBm', 'normal', 'Ruko Blok B Pasar Limo', -6.3724, 106.7848, isoNow);
    insertOdp.run('ODP-GM04', 'RW 04 - Griya Melati', 8, 3, '-18.0 dBm', 'normal', 'Pos Keamanan Blok C', -6.3766, 106.7805, isoNow);
  } else {
    // Backfill coordinates for pre-existing seeded ODP nodes if null
    const coords: Record<string, [number, number]> = {
      'ODP-LM01': [-6.3738, 106.7812],
      'ODP-PC02': [-6.3752, 106.7834],
      'ODP-PS01': [-6.3724, 106.7848],
      'ODP-GM04': [-6.3766, 106.7805],
    };
    const updateCoord = db.prepare(`UPDATE odp_nodes SET latitude = ?, longitude = ? WHERE code = ? AND latitude IS NULL`);
    for (const [code, [lat, lng]] of Object.entries(coords)) {
      updateCoord.run(lat, lng, code);
    }
  }

  const regCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM registrations`).get() as { cnt: number }).cnt;
  if (regCount === 0) {
    db.prepare(`
      INSERT INTO registrations (name, phone, area, address, plan_name, monthly_fee, status, notes, latitude, longitude, gps_accuracy, nearest_odp, nearest_odp_distance_m, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'Ratna Sari Dewi',
      '082144556677',
      'RW 02 - Blok Pancer',
      'Gg. Pancer Indah No. 21 RT 03/02',
      'Family Fiber 35 Mbps',
      220000,
      'Mohon survey jalur kabel hari Sabtu pagi',
      -6.3756,
      106.7838,
      9,
      'ODP-PC02',
      62,
      isoNow
    );
  } else {
    db.prepare(`UPDATE registrations SET latitude = -6.3756, longitude = 106.7838, gps_accuracy = 9, nearest_odp = 'ODP-PC02', nearest_odp_distance_m = 62 WHERE latitude IS NULL`).run();
  }

  const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM customers`).get() as { cnt: number };
  if (countRow.cnt > 0) {
    // Backfill coordinates for pre-existing seeded customers if null
    db.prepare(`UPDATE customers SET latitude = -6.3741, longitude = 106.7816 WHERE phone = '081234567890' AND latitude IS NULL`).run();
    db.prepare(`UPDATE customers SET latitude = -6.3750, longitude = 106.7831 WHERE phone = '085712345678' AND latitude IS NULL`).run();
    db.prepare(`UPDATE customers SET latitude = -6.3735, longitude = 106.7808 WHERE phone = '081398765432' AND latitude IS NULL`).run();
    db.prepare(`UPDATE customers SET latitude = -6.3728, longitude = 106.7844 WHERE phone = '087811223344' AND latitude IS NULL`).run();
    db.prepare(`UPDATE complaints SET latitude = -6.3741, longitude = 106.7816, gps_accuracy = 8, odp_code = 'ODP-LM01' WHERE latitude IS NULL`).run();
    ensureSeedNotifications();
    ensureSeedOutages();
    ensureSeedWorkers();
    return;
  }

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const periodLabel = now.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  const dueDate = `${y}-${m}-20`;

  const insertCustomer = db.prepare(`
    INSERT INTO customers (name, phone, area, package_name, monthly_fee, status, address, odp_code, pppoe_username, latitude, longitude, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const c1 = insertCustomer.run('Budi Santoso', '081234567890', 'RW 01 - Jl. Limo Raya', 'Home Fiber 20 Mbps', 150000, 'active', 'Jl. Limo Raya No. 14 RT 02/01', 'ODP-LM01', 'lp-budi-01@limopancer', -6.3741, 106.7816, isoNow);
  const c2 = insertCustomer.run('Siti Aminah', '085712345678', 'RW 02 - Blok Pancer', 'Family Fiber 35 Mbps', 220000, 'active', 'Gg. Pancer Indah No. 8 RT 04/02', 'ODP-PC02', 'lp-siti-02@limopancer', -6.3750, 106.7831, isoNow);
  const c3 = insertCustomer.run('Hendra Wijaya', '081398765432', 'RW 01 - Jl. Limo Raya', 'Home Fiber 20 Mbps', 150000, 'active', 'Jl. Limo Raya No. 29 RT 03/01', 'ODP-LM01', 'lp-hendra-03@limopancer', -6.3735, 106.7808, isoNow);
  const c4 = insertCustomer.run('Warung Kopi Mas Rian', '087811223344', 'RW 03 - Pasar Limo', 'Usaha Ultra 50 Mbps', 320000, 'active', 'Kios Pasar Limo Blok B-03', 'ODP-PS01', 'lp-masrian-04@limopancer', -6.3728, 106.7844, isoNow);

  const insertInvoice = db.prepare(`
    INSERT INTO invoices (invoice_code, customer_id, period, amount, due_date, status, payment_method, payment_note, paid_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertInvoice.run(`INV-${y}${m}-001`, c1.lastInsertRowid, periodLabel, 150000, dueDate, 'unpaid', '', '', null, isoNow);
  insertInvoice.run(`INV-${y}${m}-002`, c2.lastInsertRowid, periodLabel, 220000, dueDate, 'paid', 'QRIS', 'Terverifikasi otomatis', isoNow, isoNow);
  insertInvoice.run(`INV-${y}${m}-003`, c3.lastInsertRowid, periodLabel, 150000, dueDate, 'pending_verification', 'Transfer BCA', 'Sudah transfer a.n. Hendra W', null, isoNow);
  insertInvoice.run(`INV-${y}${m}-004`, c4.lastInsertRowid, periodLabel, 320000, dueDate, 'unpaid', '', '', null, isoNow);

  for (let offset = 1; offset <= 3; offset++) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 15);
    const pLabel = dt.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
    const dStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-20`;
    const paidIso = dt.toISOString();
    insertInvoice.run(`INV-${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}-001`, c1.lastInsertRowid, pLabel, 150000, dStr, 'paid', 'QRIS', 'Lunas tepat waktu', paidIso, paidIso);
    insertInvoice.run(`INV-${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}-002`, c2.lastInsertRowid, pLabel, 220000, dStr, 'paid', 'QRIS', 'Lunas tepat waktu', paidIso, paidIso);
    if (offset <= 2) {
      insertInvoice.run(`INV-${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}-004`, c4.lastInsertRowid, pLabel, 320000, dStr, 'paid', 'Transfer BCA', 'Lunas bulanan', paidIso, paidIso);
    }
  }

  const insertAnnouncement = db.prepare(`
    INSERT INTO announcements (title, body, category, pinned, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  insertAnnouncement.run(
    'Pembayaran Kini Mendukung Scan QRIS Otomatis',
    'Pelanggan LimoPancer WiFi sekarang dapat membayar tagihan bulanan dengan memindai QR Barcode langsung dari portal pelanggan tanpa biaya admin tambahan.',
    'info',
    1,
    isoNow
  );
  insertAnnouncement.run(
    'Promo Upgrade Kecepatan +15 Mbps',
    'Nikmati tambahan bandwidth +15 Mbps gratis selama 1 bulan bagi pelanggan yang melunasi tagihan sebelum tanggal 10 setiap bulannya.',
    'promo',
    0,
    isoNow
  );

  const insertOutage = db.prepare(`
    INSERT INTO outages (title, area, severity, description, estimated_recovery, status, created_at, resolved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertOutage.run(
    'Pemeliharaan Splicing Kabel Backbone ODP-PC02',
    'RW 02 - Blok Pancer',
    'maintenance',
    'Perapihan jalur fiber optik utama selesai dilakukan. Seluruh koneksi pelanggan di area RW 02 sudah kembali normal.',
    'Selesai',
    'resolved',
    new Date(now.getTime() - 86400000 * 2).toISOString(),
    new Date(now.getTime() - 86400000 * 2 + 3600000 * 2).toISOString()
  );

  const insertComplaint = db.prepare(`
    INSERT INTO complaints (customer_id, category, subject, description, contact_phone, status, admin_reply, latitude, longitude, gps_accuracy, odp_code, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertComplaint.run(
    c1.lastInsertRowid,
    'Koneksi Lambat',
    'Kecepatan turun saat malam hari',
    'Sekitar jam 20.00 WIB streaming sering buffering di ruang tengah.',
    '081234567890',
    'in_progress',
    'Halo Pak Budi, tim teknisi sedang mengecek redaman optik di ODP-LM01 dan optimasi channel Wi-Fi router.',
    -6.3741,
    106.7816,
    8,
    'ODP-LM01',
    new Date(now.getTime() - 3600000 * 5).toISOString(),
    new Date(now.getTime() - 3600000 * 2).toISOString()
  );

  ensureSeedNotifications();
  ensureSeedOutages();
  ensureSeedWorkers();
}

function ensureSeedNotifications(): void {
  const now = new Date();
  const isoNow = now.toISOString();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const periodLabel = now.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  const dueDate = `${y}-${m}-20`;

  const insertNotif = db.prepare(`
    INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  // Global broadcast notifications (visible to all subscribers)
  const globalCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM notifications WHERE customer_id IS NULL`).get() as { cnt: number }
  ).cnt;
  if (globalCount === 0) {
    insertNotif.run(
      null,
      'announcement',
      'Fitur Scan QRIS & Peta Lokasi ODP Aktif',
      'Sekarang pembayaran tagihan lebih praktis dengan Scan Barcode QRIS serta deteksi titik GPS untuk layanan teknisi lebih cepat.',
      null,
      0,
      new Date(now.getTime() - 3600000 * 12).toISOString()
    );
    insertNotif.run(
      null,
      'outage',
      'Selesai: Pemeliharaan Backbone Jalur Utama',
      'Perapihan jalur fiber optik telah rampung. Seluruh layanan aktif kembali dengan latensi optimal.',
      null,
      1,
      new Date(now.getTime() - 86400000 * 2).toISOString()
    );
  }

  const countForCustomer = (customerId: number): number =>
    (db.prepare(`SELECT COUNT(*) AS cnt FROM notifications WHERE customer_id = ?`).get(customerId) as { cnt: number }).cnt;

  const budi = db.prepare(`SELECT id FROM customers WHERE phone = '081234567890'`).get() as { id: number } | undefined;
  const siti = db.prepare(`SELECT id FROM customers WHERE phone = '085712345678'`).get() as { id: number } | undefined;
  const hendra = db.prepare(`SELECT id FROM customers WHERE phone = '081398765432'`).get() as { id: number } | undefined;
  const rian = db.prepare(`SELECT id FROM customers WHERE phone = '087811223344'`).get() as { id: number } | undefined;

  if (budi) {
    if (countForCustomer(budi.id) === 0) {
      insertNotif.run(
        budi.id,
        'billing',
        `Tagihan ${periodLabel} Terbit`,
        `Tagihan paket Home Fiber 20 Mbps sebesar Rp 150.000 telah tersedia. Jatuh tempo ${dueDate}. Scan QRIS untuk bayar instan.`,
        1,
        0,
        new Date(now.getTime() - 3600000 * 1).toISOString()
      );
    }
    const budiComplaintNotif = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM notifications WHERE customer_id = ? AND type = 'complaint'`).get(budi.id) as { cnt: number }
    ).cnt;
    if (budiComplaintNotif === 0) {
      insertNotif.run(
        budi.id,
        'complaint',
        'Update Teknisi: Kecepatan turun saat malam hari',
        'Tim teknisi sedang memeriksa redaman optik pada ODP-LM01 serta melakukan optimasi channel router Anda.',
        1,
        0,
        new Date(now.getTime() - 3600000 * 2).toISOString()
      );
    }
  }
  if (siti && countForCustomer(siti.id) === 0) {
    insertNotif.run(
      siti.id,
      'payment',
      `Pembayaran ${periodLabel} Lunas Otomatis`,
      `Terima kasih! Pembayaran tagihan INV-${y}${m}-002 sebesar Rp 220.000 via QRIS telah diverifikasi sistem.`,
      2,
      0,
      isoNow
    );
  }
  if (hendra && countForCustomer(hendra.id) === 0) {
    insertNotif.run(
      hendra.id,
      'billing',
      `Konfirmasi Transfer Sedang Diverifikasi`,
      `Bukti pembayaran tagihan INV-${y}${m}-003 sebesar Rp 150.000 sedang dicek oleh admin LimoPancer WiFi.`,
      3,
      0,
      isoNow
    );
  }
  if (rian && countForCustomer(rian.id) === 0) {
    insertNotif.run(
      rian.id,
      'billing',
      `Tagihan ${periodLabel} Terbit`,
      `Tagihan paket Usaha Ultra 50 Mbps sebesar Rp 320.000 siap dibayar melalui Scan Barcode QRIS.`,
      4,
      0,
      isoNow
    );
  }
}

function ensureSeedOutages(): void {
  const allAreaCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM outages WHERE area = 'Semua Area'`).get() as { cnt: number }
  ).cnt;
  if (allAreaCount > 0) return;

  const now = new Date();
  db.prepare(`
    INSERT INTO outages (title, area, severity, description, estimated_recovery, status, created_at, resolved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'Optimasi Routing Upstream & DNS Lokal',
    'Semua Area',
    'maintenance',
    'Peningkatan kapasitas jalur upstream fiber utama dan penyetelan ulang cache DNS lokal selesai dilakukan untuk latensi gaming dan video conference yang lebih rendah.',
    'Selesai',
    'resolved',
    new Date(now.getTime() - 86400000 * 4).toISOString(),
    new Date(now.getTime() - 86400000 * 4 + 3600000).toISOString()
  );
}

function ensureSeedWorkers(): void {
  const workerCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM workers`).get() as { cnt: number }).cnt;
  const isoNow = new Date().toISOString();
  if (workerCount === 0) {
    const insertWorker = db.prepare(`
      INSERT INTO workers (worker_code, name, role_title, area, phone, password_hash, status, created_at)
      VALUES (?, ?, ?, ?, ?, '', 'active', ?)
    `);
    insertWorker.run('TEK-01', 'Rendi Pratama', 'Teknisi Fiber Senior', 'RW 01 - Jl. Limo Raya', '081277001122', isoNow);
    insertWorker.run('TEK-02', 'Dimas Saputra', 'Teknisi ODP & Instalasi', 'RW 02 - Blok Pancer', '081388002233', isoNow);
  }

  const tek1 = db.prepare(`SELECT id FROM workers WHERE worker_code = 'TEK-01'`).get() as { id: number } | undefined;
  const tek2 = db.prepare(`SELECT id FROM workers WHERE worker_code = 'TEK-02'`).get() as { id: number } | undefined;

  if (tek1) {
    db.prepare(
      `UPDATE complaints SET assigned_worker_id = ?, worker_status = CASE WHEN worker_status = '' AND status = 'in_progress' THEN 'working' ELSE worker_status END WHERE id = 1 AND assigned_worker_id IS NULL`
    ).run(tek1.id);
  }
  if (tek2) {
    db.prepare(
      `UPDATE registrations SET assigned_worker_id = ?, survey_status = CASE WHEN survey_status = 'pending' THEN 'scheduled' ELSE survey_status END WHERE status = 'pending' AND assigned_worker_id IS NULL`
    ).run(tek2.id);
  }
}

export function getAllSettings(): Record<string, string> {
  const rows = db.prepare(`SELECT key, value FROM settings`).all() as Array<{ key: string; value: string }>;
  const out: Record<string, string> = {};
  for (const row of rows) {
    out[row.key] = row.value;
  }
  return out;
}
