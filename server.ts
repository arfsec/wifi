import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import QRCode from 'qrcode';
import { db, findNearestOdp, getAllSettings, initDatabase, normalizePhone } from './src/server/db.ts';
import {
  extractBearerToken,
  getAdminAuthState,
  hashPassword,
  requireAdmin,
  requireCustomer,
  requireWorker,
  signToken,
  verifyEnvPasscode,
  verifyPassword,
  verifyToken,
} from './src/server/auth.ts';
import type { AuthenticatedRequest } from './src/server/auth.ts';

initDatabase();

interface SseClient {
  id: string;
  res: Response;
  role: 'admin' | 'customer' | 'worker';
  customerId?: number;
  workerId?: number;
}

const sseClients = new Set<SseClient>();

function pushSse(
  eventName: string,
  data: Record<string, unknown>,
  filter?: { role?: 'admin' | 'customer' | 'worker'; customerId?: number | null; workerId?: number | null }
): void {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    if (filter?.role && client.role !== filter.role) continue;
    if (
      filter?.customerId !== undefined &&
      filter.customerId !== null &&
      client.role === 'customer' &&
      client.customerId !== filter.customerId
    ) {
      continue;
    }
    if (
      filter?.workerId !== undefined &&
      filter.workerId !== null &&
      client.role === 'worker' &&
      client.workerId !== filter.workerId
    ) {
      continue;
    }
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function buildQrText(invoiceCode: string, amount: number, qrisBase: string, brandName: string): string {
  const trimmed = (qrisBase || '').trim();
  if (trimmed.length >= 20) {
    return `${trimmed}|INV:${invoiceCode}|AMT:${amount}`;
  }
  return `PAY:${brandName}|INV:${invoiceCode}|IDR:${amount}`;
}

function parseCoord(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < -90 || num > 180) return null;
  return Number(num.toFixed(6));
}

function parseSafeImageDataUrl(val: unknown): string | null {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.length > 900_000) return null;
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

const api = express.Router();
api.use(express.json({ limit: '2mb' }));

api.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// Public portal info + service plans + coverage areas + public ODP coordinates
api.get('/public/info', (_req: Request, res: Response) => {
  const settings = getAllSettings();
  const plans = db.prepare(`SELECT * FROM plans ORDER BY price ASC`).all();
  const odpNodes = db
    .prepare(`SELECT code, area, total_ports, used_ports, status, latitude, longitude FROM odp_nodes ORDER BY code ASC`)
    .all() as Array<{ area: string }>;
  const areas = Array.from(new Set(odpNodes.map((n) => n.area)));
  res.json({
    brand_name: settings.brand_name || 'LimoPancer WiFi',
    whatsapp_admin: settings.whatsapp_admin || '',
    hosting_url: settings.hosting_url || 'https://limopancer.com/wifi',
    plans,
    areas,
    odpNodes,
  });
});

// Public nearest ODP lookup by GPS coordinates
api.get('/public/nearest-odp', (req: Request, res: Response) => {
  const lat = parseCoord(req.query.lat);
  const lng = parseCoord(req.query.lng);
  if (lat === null || lng === null) {
    res.status(400).json({ error: 'Koordinat lat/lng tidak valid.' });
    return;
  }
  const nearest = findNearestOdp(lat, lng);
  if (!nearest) {
    res.status(404).json({ error: 'Belum ada data titik ODP yang memiliki koordinat.' });
    return;
  }
  res.json({
    ...nearest,
    estimatedCableMeters: Math.max(10, Math.round(nearest.distanceMeters * 1.15)),
  });
});

// Public New Installation Lead Registration (with GPS & nearest ODP auto-detection)
api.post('/public/register-lead', (req: Request, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
  const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
  const area = typeof req.body?.area === 'string' ? req.body.area.trim().slice(0, 100) : '';
  const address = typeof req.body?.address === 'string' ? req.body.address.trim().slice(0, 240) : '';
  const planName = typeof req.body?.plan_name === 'string' ? req.body.plan_name.trim().slice(0, 80) : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 240) : '';
  const latitude = parseCoord(req.body?.latitude);
  const longitude = parseCoord(req.body?.longitude);
  const gpsAccuracy = req.body?.gps_accuracy ? Math.round(Number(req.body.gps_accuracy)) : null;

  if (!name || !phone || phone.length < 9 || !area || !address || !planName) {
    res.status(400).json({ error: 'Lengkapi nama, nomor WA aktif, area, alamat pasang, dan pilihan paket.' });
    return;
  }

  const nearest = latitude !== null && longitude !== null ? findNearestOdp(latitude, longitude) : null;
  const plan = db.prepare(`SELECT price FROM plans WHERE name = ?`).get(planName) as { price: number } | undefined;
  const monthlyFee = plan ? plan.price : 150000;
  const now = new Date().toISOString();

  const result = db
    .prepare(
      `INSERT INTO registrations (name, phone, area, address, plan_name, monthly_fee, status, notes, latitude, longitude, gps_accuracy, nearest_odp, nearest_odp_distance_m, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name,
      phone,
      nearest?.area || area,
      address,
      planName,
      monthlyFee,
      notes,
      latitude,
      longitude,
      gpsAccuracy,
      nearest?.code || '',
      nearest?.distanceMeters ?? null,
      now
    );

  const distLabel = nearest ? ` · ${nearest.distanceMeters}m dari ${nearest.code}` : '';
  pushSse(
    'admin_alert',
    {
      type: 'new_registration',
      title: 'Pendaftar Pasang Baru',
      message: `${name} (${nearest?.area || area}${distLabel}) mendaftar ${planName}.`,
    },
    { role: 'admin' }
  );

  res.status(201).json({
    id: result.lastInsertRowid,
    ok: true,
    nearestOdp: nearest,
  });
});

// SSE Real-time Stream
api.get('/stream', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Token stream tidak valid' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const client: SseClient = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    res,
    role: payload.role,
    customerId: payload.customerId,
    workerId: payload.workerId,
  };
  sseClients.add(client);

  res.write(`event: connected\ndata: ${JSON.stringify({ role: payload.role })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(`: ping\n\n`);
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(client);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(client);
  });
});

// ===========================
// CUSTOMER AUTH & PORTAL API
// ===========================
api.post('/customer/login', (req: Request, res: Response) => {
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const phone = normalizePhone(rawPhone);
  if (!phone || phone.length < 9 || phone.length > 15) {
    res.status(400).json({ error: 'Masukkan nomor HP yang valid (contoh: 081234567890).' });
    return;
  }

  const customer = db
    .prepare(`SELECT * FROM customers WHERE phone = ?`)
    .get(phone) as Record<string, unknown> | undefined;

  if (!customer) {
    res.status(404).json({
      error: 'Nomor HP belum terdaftar di sistem LimoPancer WiFi. Gunakan menu Daftar Pasang Baru atau hubungi admin.',
    });
    return;
  }

  if (customer.status === 'inactive') {
    res.status(403).json({
      error: 'Akun pelanggan ini sedang nonaktif. Silakan hubungi admin LimoPancer WiFi.',
    });
    return;
  }

  const token = signToken({
    role: 'customer',
    customerId: Number(customer.id),
    phone: String(customer.phone),
  });

  res.json({ token, customer });
});

api.get('/customer/dashboard', requireCustomer, (req: AuthenticatedRequest, res: Response) => {
  const customerId = req.auth!.customerId!;
  const customer = db.prepare(`SELECT * FROM customers WHERE id = ?`).get(customerId) as
    | { id: number; area: string }
    | undefined;
  if (!customer) {
    res.status(404).json({ error: 'Data pelanggan tidak ditemukan.' });
    return;
  }

  const settings = getAllSettings();
  const plans = db.prepare(`SELECT * FROM plans ORDER BY price ASC`).all();
  const odpNodes = db
    .prepare(`SELECT id, code, area, total_ports, used_ports, status, latitude, longitude FROM odp_nodes ORDER BY code ASC`)
    .all();
  const planRequests = db
    .prepare(`SELECT * FROM plan_requests WHERE customer_id = ? ORDER BY id DESC LIMIT 10`)
    .all(customerId);
  const invoices = db
    .prepare(`SELECT * FROM invoices WHERE customer_id = ? ORDER BY id DESC`)
    .all(customerId);
  const announcements = db
    .prepare(`SELECT * FROM announcements ORDER BY pinned DESC, id DESC LIMIT 30`)
    .all();
  const outages = db
    .prepare(
      `SELECT * FROM outages WHERE area = 'Semua Area' OR area = ? ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, id DESC LIMIT 30`
    )
    .all(customer.area);
  const complaints = db
    .prepare(
      `SELECT complaints.*, workers.name AS assigned_worker_name, workers.worker_code AS assigned_worker_code
       FROM complaints
       LEFT JOIN workers ON workers.id = complaints.assigned_worker_id
       WHERE complaints.customer_id = ?
       ORDER BY complaints.id DESC`
    )
    .all(customerId);
  const notifications = db
    .prepare(
      `SELECT * FROM notifications WHERE customer_id = ? OR customer_id IS NULL ORDER BY id DESC LIMIT 40`
    )
    .all(customerId);

  res.json({
    customer,
    settings,
    plans,
    odpNodes,
    planRequests,
    invoices,
    announcements,
    outages,
    complaints,
    notifications,
  });
});

api.post('/customer/request-upgrade', requireCustomer, (req: AuthenticatedRequest, res: Response) => {
  const customerId = req.auth!.customerId!;
  const requestedPlanName = typeof req.body?.plan_name === 'string' ? req.body.plan_name.trim() : '';
  const customer = db.prepare(`SELECT name, package_name FROM customers WHERE id = ?`).get(customerId) as
    | { name: string; package_name: string }
    | undefined;
  const plan = db.prepare(`SELECT name, price FROM plans WHERE name = ?`).get(requestedPlanName) as
    | { name: string; price: number }
    | undefined;

  if (!customer || !plan) {
    res.status(400).json({ error: 'Paket tujuan tidak ditemukan.' });
    return;
  }
  if (customer.package_name === plan.name) {
    res.status(400).json({ error: 'Anda sudah menggunakan paket ini.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO plan_requests (customer_id, current_plan, requested_plan, requested_fee, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`
  ).run(customerId, customer.package_name, plan.name, plan.price, now);

  pushSse(
    'admin_alert',
    {
      type: 'plan_upgrade',
      title: 'Permintaan Ubah Paket',
      message: `${customer.name} mengajukan ubah paket ke ${plan.name}.`,
    },
    { role: 'admin' }
  );

  res.status(201).json({ ok: true });
});

api.post('/customer/notifications/read-all', requireCustomer, (req: AuthenticatedRequest, res: Response) => {
  const customerId = req.auth!.customerId!;
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE customer_id = ?`).run(customerId);
  res.json({ ok: true });
});

api.get('/customer/invoices/:id/qr', requireCustomer, async (req: AuthenticatedRequest, res: Response) => {
  const invoiceId = Number(req.params.id);
  const customerId = req.auth!.customerId!;
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
    res.status(400).json({ error: 'ID tagihan tidak valid.' });
    return;
  }

  const invoice = db
    .prepare(`SELECT * FROM invoices WHERE id = ? AND customer_id = ?`)
    .get(invoiceId, customerId) as { invoice_code: string; amount: number } | undefined;
  if (!invoice) {
    res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
    return;
  }

  const settings = getAllSettings();
  const qrText = buildQrText(invoice.invoice_code, invoice.amount, settings.qris_payload || '', settings.brand_name || 'LimoPancer WiFi');
  const dataUrl = await QRCode.toDataURL(qrText, {
    width: 320,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  res.json({ dataUrl, qrText });
});

api.post('/customer/invoices/:id/confirm-payment', requireCustomer, (req: AuthenticatedRequest, res: Response) => {
  const invoiceId = Number(req.params.id);
  const customerId = req.auth!.customerId!;
  const method = typeof req.body?.payment_method === 'string' ? req.body.payment_method.trim().slice(0, 60) : 'QRIS';
  const note = typeof req.body?.payment_note === 'string' ? req.body.payment_note.trim().slice(0, 200) : '';

  const invoice = db
    .prepare(`SELECT * FROM invoices WHERE id = ? AND customer_id = ?`)
    .get(invoiceId, customerId) as { id: number; invoice_code: string; status: string; amount: number } | undefined;

  if (!invoice) {
    res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
    return;
  }
  if (invoice.status === 'paid') {
    res.status(400).json({ error: 'Tagihan ini sudah berstatus Lunas.' });
    return;
  }

  db.prepare(
    `UPDATE invoices SET status = 'pending_verification', payment_method = ?, payment_note = ? WHERE id = ?`
  ).run(method || 'QRIS', note || 'Konfirmasi dari aplikasi pelanggan', invoiceId);

  const customer = db.prepare(`SELECT name FROM customers WHERE id = ?`).get(customerId) as { name: string } | undefined;
  pushSse(
    'admin_alert',
    {
      type: 'payment_confirmation',
      title: 'Konfirmasi Pembayaran Masuk',
      message: `${customer?.name || 'Pelanggan'} mengonfirmasi pembayaran ${invoice.invoice_code}.`,
    },
    { role: 'admin' }
  );

  res.json({ ok: true });
});

api.post('/customer/complaints', requireCustomer, (req: AuthenticatedRequest, res: Response) => {
  const customerId = req.auth!.customerId!;
  const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 80) : '';
  const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 140) : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1000) : '';
  const contactRaw = typeof req.body?.contact_phone === 'string' ? req.body.contact_phone.trim() : req.auth!.phone || '';
  const contactPhone = normalizePhone(contactRaw) || req.auth!.phone || '';
  const latitude = parseCoord(req.body?.latitude);
  const longitude = parseCoord(req.body?.longitude);
  const gpsAccuracy = req.body?.gps_accuracy ? Math.round(Number(req.body.gps_accuracy)) : null;
  const photoData = parseSafeImageDataUrl(req.body?.photo_data);

  if (!category || !subject || !description) {
    res.status(400).json({ error: 'Kategori, judul, dan detail keluhan wajib diisi.' });
    return;
  }
  if (photoData === null) {
    res.status(400).json({ error: 'Format foto tidak valid atau melebihi batas ukuran (maks 650 KB).' });
    return;
  }

  const customer = db
    .prepare(`SELECT name, odp_code, latitude, longitude FROM customers WHERE id = ?`)
    .get(customerId) as { name: string; odp_code: string; latitude: number | null; longitude: number | null } | undefined;

  const finalLat = latitude ?? customer?.latitude ?? null;
  const finalLng = longitude ?? customer?.longitude ?? null;
  const nearest = finalLat !== null && finalLng !== null ? findNearestOdp(finalLat, finalLng) : null;
  const finalOdp = customer?.odp_code || nearest?.code || '';

  // Also update customer's stored location if they explicitly sent a fresh GPS pin and didn't have one
  if (latitude !== null && longitude !== null && customer && (customer.latitude === null || customer.longitude === null)) {
    db.prepare(`UPDATE customers SET latitude = ?, longitude = ? WHERE id = ?`).run(latitude, longitude, customerId);
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO complaints (customer_id, category, subject, description, contact_phone, status, admin_reply, latitude, longitude, gps_accuracy, odp_code, photo_data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', '', ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      customerId,
      category,
      subject,
      description,
      contactPhone,
      finalLat,
      finalLng,
      gpsAccuracy,
      finalOdp,
      photoData,
      now,
      now
    );

  pushSse(
    'admin_alert',
    {
      type: 'new_complaint',
      title: 'Komplain Baru Masuk',
      message: `${customer?.name || 'Pelanggan'} (${finalOdp || 'Lokasi terlampir'}${photoData ? ' · Foto terlampir' : ''}): ${subject}`,
      id: result.lastInsertRowid,
    },
    { role: 'admin' }
  );

  res.status(201).json({ id: result.lastInsertRowid, ok: true });
});

// ===========================
// WORKER / FIELD TECHNICIAN API
// ===========================
function normalizeWorkerCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
}

api.get('/worker/auth-state', (_req: Request, res: Response) => {
  const workers = db
    .prepare(
      `SELECT worker_code, name, role_title, area, status, CASE WHEN password_hash != '' THEN 1 ELSE 0 END AS has_password
       FROM workers
       WHERE status = 'active'
       ORDER BY id ASC
       LIMIT 10`
    )
    .all();
  res.json({ workers });
});

api.post('/worker/lookup-id', (req: Request, res: Response) => {
  const workerCode = normalizeWorkerCode(req.body?.worker_code);
  if (!workerCode) {
    res.status(400).json({ error: 'Masukkan ID Pekerja yang valid (contoh: TEK-01).' });
    return;
  }
  const row = db
    .prepare(`SELECT worker_code, name, role_title, area, status, password_hash FROM workers WHERE worker_code = ?`)
    .get(workerCode) as
    | { worker_code: string; name: string; role_title: string; area: string; status: string; password_hash: string }
    | undefined;

  if (!row) {
    res.status(404).json({ error: `ID Pekerja ${workerCode} tidak ditemukan. Hubungi admin untuk pembuatan akun.` });
    return;
  }
  if (row.status !== 'active') {
    res.status(403).json({ error: `Akun pekerja ${workerCode} sedang dinonaktifkan.` });
    return;
  }

  res.json({
    worker_code: row.worker_code,
    name: row.name,
    role_title: row.role_title,
    area: row.area,
    needsPasswordSetup: row.password_hash === '',
  });
});

api.post('/worker/claim', (req: Request, res: Response) => {
  const workerCode = normalizeWorkerCode(req.body?.worker_code);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!workerCode || password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'ID Pekerja dan password minimal 6 karakter wajib diisi.' });
    return;
  }

  const row = db
    .prepare(`SELECT id, worker_code, name, role_title, area, phone, status, password_hash, created_at FROM workers WHERE worker_code = ?`)
    .get(workerCode) as
    | {
        id: number;
        worker_code: string;
        name: string;
        role_title: string;
        area: string;
        phone: string;
        status: string;
        password_hash: string;
        created_at: string;
      }
    | undefined;

  if (!row || row.status !== 'active') {
    res.status(404).json({ error: 'ID Pekerja tidak ditemukan atau sedang nonaktif.' });
    return;
  }
  if (row.password_hash !== '') {
    res.status(409).json({ error: 'Password untuk ID Pekerja ini sudah aktif. Silakan login langsung.' });
    return;
  }

  const hash = hashPassword(password);
  const info = db
    .prepare(`UPDATE workers SET password_hash = ? WHERE id = ? AND password_hash = '' AND status = 'active'`)
    .run(hash, row.id);

  if (info.changes === 0) {
    res.status(409).json({ error: 'Password baru saja diaktivasi. Silakan login dengan password Anda.' });
    return;
  }

  const token = signToken({ role: 'worker', workerId: row.id, workerCode: row.worker_code });
  res.status(201).json({
    token,
    worker: {
      id: row.id,
      worker_code: row.worker_code,
      name: row.name,
      role_title: row.role_title,
      area: row.area,
      phone: row.phone,
      status: row.status,
      created_at: row.created_at,
    },
  });
});

api.post('/worker/login', (req: Request, res: Response) => {
  const workerCode = normalizeWorkerCode(req.body?.worker_code);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!workerCode || !password) {
    res.status(400).json({ error: 'ID Pekerja dan password wajib diisi.' });
    return;
  }

  const row = db
    .prepare(`SELECT id, worker_code, name, role_title, area, phone, status, password_hash, created_at FROM workers WHERE worker_code = ?`)
    .get(workerCode) as
    | {
        id: number;
        worker_code: string;
        name: string;
        role_title: string;
        area: string;
        phone: string;
        status: string;
        password_hash: string;
        created_at: string;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: 'ID Pekerja atau password salah.' });
    return;
  }
  if (row.status !== 'active') {
    res.status(403).json({ error: 'Akun pekerja sedang dinonaktifkan oleh admin.' });
    return;
  }
  if (!row.password_hash) {
    res.status(400).json({
      error: 'ID Pekerja ini belum memiliki password aktif. Klik "Cek ID" untuk membuat password pertama kali.',
      needsPasswordSetup: true,
    });
    return;
  }
  if (!verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: 'ID Pekerja atau password salah.' });
    return;
  }

  const token = signToken({ role: 'worker', workerId: row.id, workerCode: row.worker_code });
  res.json({
    token,
    worker: {
      id: row.id,
      worker_code: row.worker_code,
      name: row.name,
      role_title: row.role_title,
      area: row.area,
      phone: row.phone,
      status: row.status,
      created_at: row.created_at,
    },
  });
});

api.get('/worker/dashboard', requireWorker, (req: AuthenticatedRequest, res: Response) => {
  const workerId = req.auth!.workerId!;
  const worker = db
    .prepare(`SELECT id, worker_code, name, role_title, area, phone, status, created_at FROM workers WHERE id = ?`)
    .get(workerId);
  if (!worker) {
    res.status(404).json({ error: 'Profil pekerja tidak ditemukan.' });
    return;
  }

  const settings = getAllSettings();
  const odpNodes = db.prepare(`SELECT * FROM odp_nodes ORDER BY code ASC`).all();
  const outages = db
    .prepare(`SELECT * FROM outages ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, id DESC LIMIT 20`)
    .all();

  const complaints = db
    .prepare(
      `SELECT complaints.*, customers.name AS customer_name, customers.phone AS customer_phone, customers.area AS customer_area,
              workers.name AS assigned_worker_name, workers.worker_code AS assigned_worker_code
       FROM complaints
       JOIN customers ON customers.id = complaints.customer_id
       LEFT JOIN workers ON workers.id = complaints.assigned_worker_id
       WHERE complaints.assigned_worker_id = ? OR (complaints.assigned_worker_id IS NULL AND complaints.status != 'resolved')
       ORDER BY CASE WHEN complaints.status = 'open' THEN 0 WHEN complaints.status = 'in_progress' THEN 1 ELSE 2 END, complaints.id DESC`
    )
    .all(workerId);

  const registrations = db
    .prepare(
      `SELECT registrations.*, workers.name AS assigned_worker_name, workers.worker_code AS assigned_worker_code
       FROM registrations
       LEFT JOIN workers ON workers.id = registrations.assigned_worker_id
       WHERE registrations.status = 'pending' AND (registrations.assigned_worker_id = ? OR registrations.assigned_worker_id IS NULL)
       ORDER BY registrations.id DESC`
    )
    .all(workerId);

  res.json({
    worker,
    settings,
    odpNodes,
    complaints,
    registrations,
    outages,
  });
});

api.patch('/worker/complaints/:id', requireWorker, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const workerId = req.auth!.workerId!;
  const worker = db
    .prepare(`SELECT id, name, worker_code FROM workers WHERE id = ?`)
    .get(workerId) as { id: number; name: string; worker_code: string } | undefined;

  const complaint = db.prepare(`SELECT * FROM complaints WHERE id = ?`).get(id) as
    | { id: number; customer_id: number; subject: string; status: string; assigned_worker_id: number | null; admin_reply: string; resolution_photo: string }
    | undefined;
  if (!complaint || !worker) {
    res.status(404).json({ error: 'Tiket tugas tidak ditemukan.' });
    return;
  }
  if (complaint.assigned_worker_id !== null && complaint.assigned_worker_id !== workerId) {
    res.status(403).json({ error: 'Tiket ini sedang ditugaskan ke teknisi lain.' });
    return;
  }

  const workerStatus = ['en_route', 'working', 'completed'].includes(req.body?.worker_status)
    ? String(req.body.worker_status)
    : 'working';
  const nextStatus = workerStatus === 'completed' ? 'resolved' : 'in_progress';
  const note =
    typeof req.body?.admin_reply === 'string' && req.body.admin_reply.trim()
      ? req.body.admin_reply.trim().slice(0, 1000)
      : complaint.admin_reply;
  const resPhoto =
    req.body?.resolution_photo !== undefined
      ? parseSafeImageDataUrl(req.body.resolution_photo)
      : complaint.resolution_photo;

  if (resPhoto === null) {
    res.status(400).json({ error: 'Format foto bukti perbaikan tidak valid atau melebihi batas ukuran.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE complaints
     SET assigned_worker_id = ?, worker_status = ?, status = ?, admin_reply = ?, resolution_photo = ?, updated_at = ?
     WHERE id = ?`
  ).run(workerId, workerStatus, nextStatus, note, resPhoto, now, id);

  const progressText =
    workerStatus === 'en_route'
      ? `Teknisi ${worker.name} (${worker.worker_code}) sedang menuju lokasi Anda.`
      : workerStatus === 'completed'
      ? `Teknisi ${worker.name} (${worker.worker_code}) telah menyelesaikan perbaikan.`
      : `Teknisi ${worker.name} (${worker.worker_code}) sedang mengerjakan perbaikan di lapangan.`;

  const notifTitle = `Update Lapangan: ${complaint.subject}`;
  const notifMsg = note ? `${progressText} Catatan: "${note}"` : progressText;

  db.prepare(
    `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
     VALUES (?, 'complaint', ?, ?, ?, 0, ?)`
  ).run(complaint.customer_id, notifTitle, notifMsg, id, now);

  pushSse(
    'customer_notification',
    { type: 'complaint', title: notifTitle, message: notifMsg },
    { role: 'customer', customerId: complaint.customer_id }
  );

  pushSse(
    'admin_alert',
    {
      type: 'worker_update',
      title: `Update ${worker.worker_code}`,
      message: `${worker.name}: ${complaint.subject} -> ${workerStatus}`,
    },
    { role: 'admin' }
  );

  res.json({ ok: true });
});

api.patch('/worker/registrations/:id', requireWorker, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const workerId = req.auth!.workerId!;
  const worker = db
    .prepare(`SELECT id, name, worker_code FROM workers WHERE id = ?`)
    .get(workerId) as { id: number; name: string; worker_code: string } | undefined;
  const lead = db.prepare(`SELECT id, name, assigned_worker_id FROM registrations WHERE id = ?`).get(id) as
    | { id: number; name: string; assigned_worker_id: number | null }
    | undefined;

  if (!lead || !worker) {
    res.status(404).json({ error: 'Tugas survei pasang baru tidak ditemukan.' });
    return;
  }
  if (lead.assigned_worker_id !== null && lead.assigned_worker_id !== workerId) {
    res.status(403).json({ error: 'Survei ini sedang ditugaskan ke teknisi lain.' });
    return;
  }

  const surveyStatus = ['scheduled', 'surveyed', 'done'].includes(req.body?.survey_status)
    ? String(req.body.survey_status)
    : 'surveyed';
  const surveyNotes = typeof req.body?.survey_notes === 'string' ? req.body.survey_notes.trim().slice(0, 600) : '';

  db.prepare(
    `UPDATE registrations SET assigned_worker_id = ?, survey_status = ?, survey_notes = ? WHERE id = ?`
  ).run(workerId, surveyStatus, surveyNotes, id);

  pushSse(
    'admin_alert',
    {
      type: 'worker_survey',
      title: `Survei ${worker.worker_code}`,
      message: `${worker.name} memperbarui survei ${lead.name}: ${surveyStatus}`,
    },
    { role: 'admin' }
  );

  res.json({ ok: true });
});

// ===========================
// ADMIN AUTH & PANEL API
// ===========================
api.get('/admin/auth-state', (_req: Request, res: Response) => {
  res.json(getAdminAuthState());
});

api.post('/admin/claim', (req: Request, res: Response) => {
  const state = getAdminAuthState();
  if (state.configuredViaEnv || state.hasClaimedPassword) {
    res.status(409).json({ error: 'Password admin sudah terdaftar. Silakan langsung login.' });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password admin minimal 6 karakter.' });
    return;
  }

  const hash = hashPassword(password);
  const now = new Date().toISOString();
  const info = db
    .prepare(`INSERT OR IGNORE INTO admin_auth (id, password_hash, created_at) VALUES (1, ?, ?)`)
    .run(hash, now);

  if (info.changes === 0) {
    res.status(409).json({ error: 'Password admin baru saja diklaim. Silakan login.' });
    return;
  }

  const token = signToken({ role: 'admin' });
  res.status(201).json({ token });
});

api.post('/admin/login', (req: Request, res: Response) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) {
    res.status(400).json({ error: 'Password admin wajib diisi.' });
    return;
  }

  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    if (!verifyEnvPasscode(password, envPass)) {
      res.status(401).json({ error: 'Password admin salah.' });
      return;
    }
    res.json({ token: signToken({ role: 'admin' }) });
    return;
  }

  const row = db.prepare(`SELECT password_hash FROM admin_auth WHERE id = 1`).get() as
    | { password_hash: string }
    | undefined;
  if (!row) {
    res.status(400).json({ error: 'Admin belum diaktivasi. Buat password admin pertama kali.' });
    return;
  }

  if (!verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: 'Password admin salah.' });
    return;
  }

  res.json({ token: signToken({ role: 'admin' }) });
});

api.post('/admin/change-password', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  if (process.env.ADMIN_PASSCODE?.trim()) {
    res.status(400).json({ error: 'Password dikelola melalui environment ADMIN_PASSCODE.' });
    return;
  }
  const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
  if (newPassword.length < 6 || newPassword.length > 128) {
    res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    return;
  }
  const hash = hashPassword(newPassword);
  db.prepare(`INSERT OR REPLACE INTO admin_auth (id, password_hash, created_at) VALUES (1, ?, ?)`).run(
    hash,
    new Date().toISOString()
  );
  res.json({ ok: true });
});

api.get('/admin/overview', requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
  const settings = getAllSettings();
  const plans = db.prepare(`SELECT * FROM plans ORDER BY price ASC`).all();
  const odpNodes = db.prepare(`SELECT * FROM odp_nodes ORDER BY code ASC`).all();
  const registrations = db
    .prepare(
      `SELECT registrations.*, workers.name AS assigned_worker_name, workers.worker_code AS assigned_worker_code
       FROM registrations
       LEFT JOIN workers ON workers.id = registrations.assigned_worker_id
       ORDER BY CASE WHEN registrations.status = 'pending' THEN 0 ELSE 1 END, registrations.id DESC`
    )
    .all() as Array<{ status: string }>;
  const planRequests = db
    .prepare(
      `SELECT plan_requests.*, customers.name AS customer_name, customers.phone AS customer_phone
       FROM plan_requests
       JOIN customers ON customers.id = plan_requests.customer_id
       ORDER BY CASE WHEN plan_requests.status = 'pending' THEN 0 ELSE 1 END, plan_requests.id DESC`
    )
    .all() as Array<{ status: string }>;

  const customers = db.prepare(`SELECT * FROM customers ORDER BY id DESC`).all() as Array<{ status: string }>;
  const invoices = db
    .prepare(
      `SELECT invoices.*, customers.name AS customer_name, customers.phone AS customer_phone, customers.area AS customer_area, customers.package_name AS package_name
       FROM invoices
       JOIN customers ON customers.id = invoices.customer_id
       ORDER BY invoices.id DESC`
    )
    .all() as Array<{ status: string; amount: number; paid_at: string | null; created_at: string; period: string }>;
  const announcements = db.prepare(`SELECT * FROM announcements ORDER BY pinned DESC, id DESC`).all();
  const outages = db.prepare(`SELECT * FROM outages ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, id DESC`).all() as Array<{ status: string }>;
  const complaints = db
    .prepare(
      `SELECT complaints.*, customers.name AS customer_name, customers.phone AS customer_phone, customers.area AS customer_area,
              workers.name AS assigned_worker_name, workers.worker_code AS assigned_worker_code
       FROM complaints
       JOIN customers ON customers.id = complaints.customer_id
       LEFT JOIN workers ON workers.id = complaints.assigned_worker_id
       ORDER BY CASE WHEN complaints.status = 'open' THEN 0 WHEN complaints.status = 'in_progress' THEN 1 ELSE 2 END, complaints.id DESC`
    )
    .all() as Array<{ status: string }>;
  const workers = db
    .prepare(
      `SELECT id, worker_code, name, role_title, area, phone, status, CASE WHEN password_hash != '' THEN 1 ELSE 0 END AS has_password, created_at
       FROM workers
       ORDER BY id ASC`
    )
    .all() as Array<{ status: string }>;

  const currentMonthPrefix = new Date().toISOString().slice(0, 7);
  const unpaidInvoices = invoices.filter((i) => i.status !== 'paid');
  const pendingVerification = invoices.filter((i) => i.status === 'pending_verification');
  const paidThisMonth = invoices.filter((i) => i.status === 'paid' && (i.paid_at || '').startsWith(currentMonthPrefix));
  const thisMonthAll = invoices.filter((i) => (i.created_at || '').startsWith(currentMonthPrefix) || (i.paid_at || '').startsWith(currentMonthPrefix));
  const totalThisMonthAll = thisMonthAll.reduce((s, i) => s + Number(i.amount || 0), 0);
  const paidThisMonthTotal = paidThisMonth.reduce((s, i) => s + Number(i.amount || 0), 0);
  const collectionRatePercent = totalThisMonthAll > 0 ? Math.round((paidThisMonthTotal / totalThisMonthAll) * 100) : 100;

  const now = new Date();
  const monthlyRevenue: Array<{ label: string; paid: number; unpaid: number }> = [];
  for (let offset = 3; offset >= 0; offset--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const prefix = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const shortLabel = dt.toLocaleDateString('id-ID', { month: 'short' });
    const paidSum = invoices
      .filter((i) => i.status === 'paid' && (i.paid_at || i.created_at).startsWith(prefix))
      .reduce((s, i) => s + Number(i.amount || 0), 0);
    const unpaidSum = invoices
      .filter((i) => i.status !== 'paid' && (i.created_at || '').startsWith(prefix))
      .reduce((s, i) => s + Number(i.amount || 0), 0);
    monthlyRevenue.push({ label: shortLabel, paid: paidSum, unpaid: unpaidSum });
  }

  res.json({
    stats: {
      totalCustomers: customers.length,
      activeCustomers: customers.filter((c) => c.status === 'active').length,
      isolatedCustomers: customers.filter((c) => c.status === 'isolated').length,
      unpaidInvoicesCount: unpaidInvoices.length,
      unpaidInvoicesTotal: unpaidInvoices.reduce((sum, i) => sum + Number(i.amount || 0), 0),
      pendingVerificationCount: pendingVerification.length,
      paidThisMonthTotal,
      collectionRatePercent,
      activeOutagesCount: outages.filter((o) => o.status === 'active').length,
      openComplaintsCount: complaints.filter((c) => c.status !== 'resolved').length,
      pendingRegistrationsCount: registrations.filter((r) => r.status === 'pending').length,
      pendingPlanRequestsCount: planRequests.filter((p) => p.status === 'pending').length,
      activeWorkersCount: workers.filter((w) => w.status === 'active').length,
    },
    monthlyRevenue,
    settings,
    plans,
    odpNodes,
    registrations,
    planRequests,
    customers,
    invoices,
    announcements,
    outages,
    complaints,
    workers,
  });
});

// Service Plans CRUD
api.post('/admin/plans', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
  const speed = Number(req.body?.speed_mbps);
  const upload = Number(req.body?.upload_mbps) || Math.round(speed / 2);
  const price = Number(req.body?.price);
  const slaLabel = typeof req.body?.sla_label === 'string' ? req.body.sla_label.trim().slice(0, 60) : 'Unlimited FUP Free';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 200) : '';
  const isPopular = req.body?.is_popular ? 1 : 0;

  if (!name || !Number.isFinite(speed) || speed <= 0 || !Number.isFinite(price) || price <= 0) {
    res.status(400).json({ error: 'Nama paket, kecepatan, dan harga wajib diisi.' });
    return;
  }

  try {
    const r = db
      .prepare(
        `INSERT INTO plans (name, speed_mbps, upload_mbps, price, sla_label, description, is_popular, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(name, Math.round(speed), Math.round(upload), Math.round(price), slaLabel, description, isPopular, new Date().toISOString());
    res.status(201).json({ id: r.lastInsertRowid });
  } catch {
    res.status(409).json({ error: 'Nama paket sudah ada.' });
  }
});

api.delete('/admin/plans/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  db.prepare(`DELETE FROM plans WHERE id = ?`).run(Number(req.params.id));
  res.json({ ok: true });
});

// ODP Nodes Management (with GPS coordinates)
api.post('/admin/odp', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase().slice(0, 30) : '';
  const area = typeof req.body?.area === 'string' ? req.body.area.trim().slice(0, 100) : '';
  const totalPorts = Number(req.body?.total_ports) || 8;
  const usedPorts = Number(req.body?.used_ports) || 0;
  const opticalPower = typeof req.body?.optical_power === 'string' ? req.body.optical_power.trim().slice(0, 30) : '-18.0 dBm';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 160) : '';
  const latitude = parseCoord(req.body?.latitude);
  const longitude = parseCoord(req.body?.longitude);

  if (!code || !area) {
    res.status(400).json({ error: 'Kode ODP dan area wajib diisi.' });
    return;
  }

  try {
    const r = db
      .prepare(
        `INSERT INTO odp_nodes (code, area, total_ports, used_ports, optical_power, status, notes, latitude, longitude, updated_at)
         VALUES (?, ?, ?, ?, ?, 'normal', ?, ?, ?, ?)`
      )
      .run(code, area, totalPorts, usedPorts, opticalPower, notes, latitude, longitude, new Date().toISOString());
    res.status(201).json({ id: r.lastInsertRowid });
  } catch {
    res.status(409).json({ error: `Kode ODP ${code} sudah ada.` });
  }
});

api.patch('/admin/odp/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM odp_nodes WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Node ODP tidak ditemukan.' });
    return;
  }
  const status = ['normal', 'degraded', 'outage'].includes(req.body?.status) ? req.body.status : String(existing.status);
  const usedPorts = req.body?.used_ports !== undefined ? Number(req.body.used_ports) : Number(existing.used_ports);
  const opticalPower = typeof req.body?.optical_power === 'string' ? req.body.optical_power.trim().slice(0, 30) : String(existing.optical_power);
  const latitude = req.body?.latitude !== undefined ? parseCoord(req.body.latitude) : (existing.latitude as number | null);
  const longitude = req.body?.longitude !== undefined ? parseCoord(req.body.longitude) : (existing.longitude as number | null);

  db.prepare(`UPDATE odp_nodes SET status = ?, used_ports = ?, optical_power = ?, latitude = ?, longitude = ?, updated_at = ? WHERE id = ?`).run(
    status,
    usedPorts,
    opticalPower,
    latitude,
    longitude,
    new Date().toISOString(),
    id
  );
  res.json({ ok: true });
});

// Registrations (Pasang Baru) Approve / Reject
api.post('/admin/registrations/:id/approve', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const lead = db.prepare(`SELECT * FROM registrations WHERE id = ?`).get(id) as
    | {
        id: number;
        name: string;
        phone: string;
        area: string;
        address: string;
        plan_name: string;
        monthly_fee: number;
        nearest_odp: string;
        latitude: number | null;
        longitude: number | null;
      }
    | undefined;
  if (!lead) {
    res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
    return;
  }

  const now = new Date();
  const isoNow = now.toISOString();
  const odpCode =
    typeof req.body?.odp_code === 'string' && req.body.odp_code.trim()
      ? req.body.odp_code.trim()
      : lead.nearest_odp || 'ODP-LM01';
  const pppoe = `lp-${lead.phone.slice(-4)}@limopancer`;

  try {
    const tx = db.transaction(() => {
      const custRes = db
        .prepare(
          `INSERT INTO customers (name, phone, area, package_name, monthly_fee, status, address, odp_code, pppoe_username, latitude, longitude, created_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          lead.name,
          lead.phone,
          lead.area,
          lead.plan_name,
          lead.monthly_fee,
          lead.address,
          odpCode,
          pppoe,
          lead.latitude,
          lead.longitude,
          isoNow
        );

      db.prepare(`UPDATE odp_nodes SET used_ports = MIN(total_ports, used_ports + 1) WHERE code = ?`).run(odpCode);

      const periodLabel = now.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
      const dueDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-20`;
      const code = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${String(custRes.lastInsertRowid).padStart(3, '0')}`;
      const invRes = db
        .prepare(
          `INSERT INTO invoices (invoice_code, customer_id, period, amount, due_date, status, created_at)
           VALUES (?, ?, ?, ?, ?, 'unpaid', ?)`
        )
        .run(code, custRes.lastInsertRowid, periodLabel, lead.monthly_fee, dueDate, isoNow);

      db.prepare(
        `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
         VALUES (?, 'billing', ?, ?, ?, 0, ?)`
      ).run(
        custRes.lastInsertRowid,
        'Selamat Datang di LimoPancer WiFi',
        `Pemasangan paket ${lead.plan_name} aktif di ${odpCode}. Tagihan perdana ${code} siap dibayar via Scan Barcode.`,
        invRes.lastInsertRowid,
        isoNow
      );

      db.prepare(`UPDATE registrations SET status = 'approved' WHERE id = ?`).run(id);
    });
    tx();
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: `Nomor HP ${lead.phone} sudah terdaftar sebagai pelanggan aktif.` });
      return;
    }
    res.status(500).json({ error: 'Gagal menyetujui pendaftar baru.' });
  }
});

api.patch('/admin/registrations/:id/reject', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  db.prepare(`UPDATE registrations SET status = 'rejected' WHERE id = ?`).run(Number(req.params.id));
  res.json({ ok: true });
});

api.patch('/admin/registrations/:id/assign', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const workerIdRaw = req.body?.assigned_worker_id;
  const workerId = workerIdRaw === null || workerIdRaw === '' || workerIdRaw === undefined ? null : Number(workerIdRaw);
  if (workerId !== null) {
    const exists = db.prepare(`SELECT id FROM workers WHERE id = ?`).get(workerId);
    if (!exists) {
      res.status(400).json({ error: 'Pekerja tidak ditemukan.' });
      return;
    }
  }
  db.prepare(
    `UPDATE registrations SET assigned_worker_id = ?, survey_status = CASE WHEN ? IS NOT NULL AND survey_status = 'pending' THEN 'scheduled' ELSE survey_status END WHERE id = ?`
  ).run(workerId, workerId, id);

  if (workerId !== null) {
    pushSse(
      'worker_alert',
      { type: 'survey_assigned', title: 'Tugas Survei Baru', message: 'Admin menugaskan survei pasang baru untuk Anda.' },
      { role: 'worker', workerId }
    );
  }
  res.json({ ok: true });
});

// Plan Upgrade Requests
api.patch('/admin/plan-requests/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const action = req.body?.status === 'approved' ? 'approved' : 'rejected';
  const reqRow = db.prepare(`SELECT * FROM plan_requests WHERE id = ?`).get(id) as
    | { id: number; customer_id: number; requested_plan: string; requested_fee: number }
    | undefined;
  if (!reqRow) {
    res.status(404).json({ error: 'Permintaan tidak ditemukan.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE plan_requests SET status = ? WHERE id = ?`).run(action, id);

  if (action === 'approved') {
    db.prepare(`UPDATE customers SET package_name = ?, monthly_fee = ? WHERE id = ?`).run(
      reqRow.requested_plan,
      reqRow.requested_fee,
      reqRow.customer_id
    );
    const title = `Upgrade Paket Disetujui: ${reqRow.requested_plan}`;
    const message = `Paket internet Anda telah diperbarui ke ${reqRow.requested_plan} (Rp ${reqRow.requested_fee.toLocaleString('id-ID')}/bln).`;
    db.prepare(
      `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
       VALUES (?, 'announcement', ?, ?, ?, 0, ?)`
    ).run(reqRow.customer_id, title, message, id, now);
    pushSse('customer_notification', { type: 'announcement', title, message }, { role: 'customer', customerId: reqRow.customer_id });
  }

  res.json({ ok: true });
});

// Customers CRUD (with coordinates)
api.post('/admin/customers', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
  const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
  const area = typeof req.body?.area === 'string' ? req.body.area.trim().slice(0, 100) : 'RW 01 - Jl. Limo Raya';
  const packageName = typeof req.body?.package_name === 'string' ? req.body.package_name.trim().slice(0, 80) : 'Home Fiber 20 Mbps';
  const monthlyFee = Number(req.body?.monthly_fee);
  const address = typeof req.body?.address === 'string' ? req.body.address.trim().slice(0, 200) : '';
  const latitude = parseCoord(req.body?.latitude);
  const longitude = parseCoord(req.body?.longitude);
  const nearest = latitude !== null && longitude !== null ? findNearestOdp(latitude, longitude) : null;
  const odpCode =
    typeof req.body?.odp_code === 'string' && req.body.odp_code.trim()
      ? req.body.odp_code.trim().slice(0, 40)
      : nearest?.code || '';
  const pppoeUsername = typeof req.body?.pppoe_username === 'string' && req.body.pppoe_username.trim()
    ? req.body.pppoe_username.trim().slice(0, 60)
    : `lp-${phone.slice(-4)}@limopancer`;

  if (!name || !phone || phone.length < 9 || !Number.isFinite(monthlyFee) || monthlyFee <= 0) {
    res.status(400).json({ error: 'Nama, nomor HP valid, dan tarif bulanan wajib diisi.' });
    return;
  }

  try {
    const now = new Date().toISOString();
    const result = db
      .prepare(
        `INSERT INTO customers (name, phone, area, package_name, monthly_fee, status, address, odp_code, pppoe_username, latitude, longitude, created_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`
      )
      .run(name, phone, area, packageName, Math.round(monthlyFee), address, odpCode, pppoeUsername, latitude, longitude, now);

    res.status(201).json({ id: result.lastInsertRowid, phone });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: `Nomor HP ${phone} sudah terdaftar.` });
      return;
    }
    res.status(500).json({ error: 'Gagal menyimpan pelanggan baru.' });
  }
});

api.patch('/admin/customers/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID pelanggan tidak valid.' });
    return;
  }

  const existing = db.prepare(`SELECT * FROM customers WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Pelanggan tidak ditemukan.' });
    return;
  }

  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : String(existing.name);
  const phone = typeof req.body?.phone === 'string' ? normalizePhone(req.body.phone) : String(existing.phone);
  const area = typeof req.body?.area === 'string' ? req.body.area.trim().slice(0, 100) : String(existing.area);
  const packageName = typeof req.body?.package_name === 'string' ? req.body.package_name.trim().slice(0, 80) : String(existing.package_name);
  const monthlyFee = req.body?.monthly_fee !== undefined ? Number(req.body.monthly_fee) : Number(existing.monthly_fee);
  const status = ['active', 'isolated', 'inactive'].includes(req.body?.status) ? req.body.status : String(existing.status);
  const address = typeof req.body?.address === 'string' ? req.body.address.trim().slice(0, 200) : String(existing.address);
  const odpCode = typeof req.body?.odp_code === 'string' ? req.body.odp_code.trim().slice(0, 40) : String(existing.odp_code);
  const pppoeUsername = typeof req.body?.pppoe_username === 'string' ? req.body.pppoe_username.trim().slice(0, 60) : String(existing.pppoe_username || '');
  const latitude = req.body?.latitude !== undefined ? parseCoord(req.body.latitude) : (existing.latitude as number | null);
  const longitude = req.body?.longitude !== undefined ? parseCoord(req.body.longitude) : (existing.longitude as number | null);

  try {
    db.prepare(
      `UPDATE customers SET name = ?, phone = ?, area = ?, package_name = ?, monthly_fee = ?, status = ?, address = ?, odp_code = ?, pppoe_username = ?, latitude = ?, longitude = ? WHERE id = ?`
    ).run(name, phone, area, packageName, Math.round(monthlyFee), status, address, odpCode, pppoeUsername, latitude, longitude, id);
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'Nomor HP tersebut sudah dipakai pelanggan lain.' });
      return;
    }
    res.status(500).json({ error: 'Gagal memperbarui pelanggan.' });
  }
});

api.delete('/admin/customers/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  db.prepare(`DELETE FROM customers WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// Invoices & QR Barcode & Auto Payment Notification
api.get('/admin/invoices/:id/qr', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  const invoiceId = Number(req.params.id);
  const invoice = db.prepare(`SELECT * FROM invoices WHERE id = ?`).get(invoiceId) as
    | { invoice_code: string; amount: number }
    | undefined;
  if (!invoice) {
    res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
    return;
  }
  const settings = getAllSettings();
  const qrText = buildQrText(invoice.invoice_code, invoice.amount, settings.qris_payload || '', settings.brand_name || 'LimoPancer WiFi');
  const dataUrl = await QRCode.toDataURL(qrText, {
    width: 320,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  res.json({ dataUrl, qrText });
});

api.post('/admin/invoices', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const customerId = Number(req.body?.customer_id);
  const period = typeof req.body?.period === 'string' ? req.body.period.trim().slice(0, 60) : '';
  const amount = Number(req.body?.amount);
  const dueDate = typeof req.body?.due_date === 'string' ? req.body.due_date.trim().slice(0, 20) : '';

  const customer = db.prepare(`SELECT id, name, package_name FROM customers WHERE id = ?`).get(customerId) as
    | { id: number; name: string; package_name: string }
    | undefined;
  if (!customer || !period || !Number.isFinite(amount) || amount <= 0 || !dueDate) {
    res.status(400).json({ error: 'Data tagihan tidak lengkap.' });
    return;
  }

  const now = new Date();
  const isoNow = now.toISOString();
  const rand = Math.floor(100 + Math.random() * 900);
  const code = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${customerId}${rand}`;

  const result = db
    .prepare(
      `INSERT INTO invoices (invoice_code, customer_id, period, amount, due_date, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'unpaid', ?)`
    )
    .run(code, customerId, period, Math.round(amount), dueDate, isoNow);

  const formattedAmt = `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
  db.prepare(
    `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
     VALUES (?, 'billing', ?, ?, ?, 0, ?)`
  ).run(
    customerId,
    `Tagihan ${period} Terbit`,
    `Tagihan ${code} (${customer.package_name}) sebesar ${formattedAmt} jatuh tempo ${dueDate}. Scan QR barcode untuk membayar.`,
    result.lastInsertRowid,
    isoNow
  );

  pushSse(
    'customer_notification',
    {
      type: 'billing',
      title: `Tagihan ${period} Terbit`,
      message: `Tagihan ${code} sebesar ${formattedAmt} siap dibayar via QR Barcode.`,
    },
    { role: 'customer', customerId }
  );

  res.status(201).json({ id: result.lastInsertRowid, invoice_code: code });
});

api.post('/admin/invoices/bulk', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const period = typeof req.body?.period === 'string' ? req.body.period.trim().slice(0, 60) : '';
  const dueDate = typeof req.body?.due_date === 'string' ? req.body.due_date.trim().slice(0, 20) : '';
  if (!period || !dueDate) {
    res.status(400).json({ error: 'Periode dan tanggal jatuh tempo wajib diisi.' });
    return;
  }

  const activeCustomers = db
    .prepare(`SELECT id, name, package_name, monthly_fee FROM customers WHERE status = 'active'`)
    .all() as Array<{ id: number; name: string; package_name: string; monthly_fee: number }>;

  const now = new Date();
  const isoNow = now.toISOString();
  let createdCount = 0;

  const insertTx = db.transaction(() => {
    const checkExisting = db.prepare(`SELECT id FROM invoices WHERE customer_id = ? AND period = ?`);
    const insertInv = db.prepare(
      `INSERT INTO invoices (invoice_code, customer_id, period, amount, due_date, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'unpaid', ?)`
    );
    const insertNotif = db.prepare(
      `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
       VALUES (?, 'billing', ?, ?, ?, 0, ?)`
    );

    for (const c of activeCustomers) {
      const exists = checkExisting.get(c.id, period);
      if (exists) continue;

      const code = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${String(c.id).padStart(3, '0')}`;
      const r = insertInv.run(code, c.id, period, c.monthly_fee, dueDate, isoNow);
      const formattedAmt = `Rp ${c.monthly_fee.toLocaleString('id-ID')}`;
      insertNotif.run(
        c.id,
        `Tagihan ${period} Tersedia`,
        `Tagihan ${code} (${c.package_name}) sebesar ${formattedAmt} jatuh tempo ${dueDate}.`,
        r.lastInsertRowid,
        isoNow
      );
      createdCount++;
      pushSse(
        'customer_notification',
        {
          type: 'billing',
          title: `Tagihan ${period} Tersedia`,
          message: `Tagihan ${code} sebesar ${formattedAmt} sudah terbit.`,
        },
        { role: 'customer', customerId: c.id }
      );
    }
  });

  insertTx();
  res.json({ createdCount });
});

api.patch('/admin/invoices/:id/mark-paid', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const method = typeof req.body?.payment_method === 'string' && req.body.payment_method.trim()
    ? req.body.payment_method.trim().slice(0, 60)
    : 'QRIS / Transfer';

  const invoice = db
    .prepare(
      `SELECT invoices.*, customers.name AS customer_name
       FROM invoices JOIN customers ON customers.id = invoices.customer_id
       WHERE invoices.id = ?`
    )
    .get(id) as { id: number; customer_id: number; invoice_code: string; period: string; amount: number; customer_name: string } | undefined;

  if (!invoice) {
    res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE invoices SET status = 'paid', payment_method = ?, paid_at = ?, payment_note = 'Dikonfirmasi lunas oleh admin' WHERE id = ?`
  ).run(method, now, id);

  db.prepare(`UPDATE customers SET status = 'active' WHERE id = ? AND status = 'isolated'`).run(invoice.customer_id);

  const formattedAmt = `Rp ${Number(invoice.amount).toLocaleString('id-ID')}`;
  const title = `Pembayaran Lunas: ${invoice.invoice_code}`;
  const message = `Terima kasih ${invoice.customer_name}! Pembayaran tagihan ${invoice.period} sebesar ${formattedAmt} via ${method} telah diterima dan diverifikasi.`;

  db.prepare(
    `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
     VALUES (?, 'payment', ?, ?, ?, 0, ?)`
  ).run(invoice.customer_id, title, message, id, now);

  pushSse(
    'customer_notification',
    { type: 'payment', title, message, invoiceId: id },
    { role: 'customer', customerId: invoice.customer_id }
  );

  res.json({ ok: true });
});

// Outages
api.post('/admin/outages', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 140) : '';
  const area = typeof req.body?.area === 'string' ? req.body.area.trim().slice(0, 100) : 'Semua Area';
  const severity = ['minor', 'major', 'maintenance'].includes(req.body?.severity) ? req.body.severity : 'major';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1000) : '';
  const estimatedRecovery = typeof req.body?.estimated_recovery === 'string' ? req.body.estimated_recovery.trim().slice(0, 80) : 'Sedang ditangani teknisi';

  if (!title || !description) {
    res.status(400).json({ error: 'Judul dan deskripsi gangguan wajib diisi.' });
    return;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO outages (title, area, severity, description, estimated_recovery, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`
    )
    .run(title, area, severity, description, estimatedRecovery, now);

  const odpNextStatus = severity === 'major' ? 'outage' : 'degraded';
  if (area === 'Semua Area') {
    db.prepare(`UPDATE odp_nodes SET status = ?, updated_at = ?`).run(odpNextStatus, now);
  } else {
    db.prepare(`UPDATE odp_nodes SET status = ?, updated_at = ? WHERE area = ?`).run(odpNextStatus, now, area);
  }

  const affectedCustomers =
    area === 'Semua Area'
      ? (db.prepare(`SELECT id FROM customers WHERE status != 'inactive'`).all() as Array<{ id: number }>)
      : (db.prepare(`SELECT id FROM customers WHERE area = ? AND status != 'inactive'`).all(area) as Array<{ id: number }>);

  const notifTitle = `Info Gangguan (${area}): ${title}`;
  const notifMsg = `${description} Estimasi selesai: ${estimatedRecovery}.`;
  const insertNotif = db.prepare(
    `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
     VALUES (?, 'outage', ?, ?, ?, 0, ?)`
  );

  for (const c of affectedCustomers) {
    insertNotif.run(c.id, notifTitle, notifMsg, result.lastInsertRowid, now);
    pushSse(
      'customer_notification',
      { type: 'outage', title: notifTitle, message: notifMsg, area },
      { role: 'customer', customerId: c.id }
    );
  }

  res.status(201).json({ id: result.lastInsertRowid, notifiedCount: affectedCustomers.length });
});

api.patch('/admin/outages/:id/resolve', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const outage = db.prepare(`SELECT * FROM outages WHERE id = ?`).get(id) as
    | { id: number; title: string; area: string; status: string }
    | undefined;
  if (!outage) {
    res.status(404).json({ error: 'Data gangguan tidak ditemukan.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE outages SET status = 'resolved', resolved_at = ? WHERE id = ?`).run(now, id);

  if (outage.area === 'Semua Area') {
    db.prepare(`UPDATE odp_nodes SET status = 'normal', updated_at = ?`).run(now);
  } else {
    db.prepare(`UPDATE odp_nodes SET status = 'normal', updated_at = ? WHERE area = ?`).run(now, outage.area);
  }

  const affectedCustomers =
    outage.area === 'Semua Area'
      ? (db.prepare(`SELECT id FROM customers WHERE status != 'inactive'`).all() as Array<{ id: number }>)
      : (db.prepare(`SELECT id FROM customers WHERE area = ? AND status != 'inactive'`).all(outage.area) as Array<{ id: number }>);

  const notifTitle = `Jaringan Normal Kembali (${outage.area})`;
  const notifMsg = `Gangguan "${outage.title}" telah selesai ditangani. Silakan restart router jika koneksi belum tersambung.`;
  const insertNotif = db.prepare(
    `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
     VALUES (?, 'outage', ?, ?, ?, 0, ?)`
  );

  for (const c of affectedCustomers) {
    insertNotif.run(c.id, notifTitle, notifMsg, id, now);
    pushSse(
      'customer_notification',
      { type: 'outage_resolved', title: notifTitle, message: notifMsg },
      { role: 'customer', customerId: c.id }
    );
  }

  res.json({ ok: true });
});

// Announcements
api.post('/admin/announcements', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 140) : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
  const category = ['info', 'promo', 'maintenance'].includes(req.body?.category) ? req.body.category : 'info';
  const pinned = req.body?.pinned ? 1 : 0;

  if (!title || !body) {
    res.status(400).json({ error: 'Judul dan isi pengumuman wajib diisi.' });
    return;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO announcements (title, body, category, pinned, created_at) VALUES (?, ?, ?, ?, ?)`
    )
    .run(title, body, category, pinned, now);

  db.prepare(
    `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
     VALUES (NULL, 'announcement', ?, ?, ?, 0, ?)`
  ).run(`Pengumuman: ${title}`, body.slice(0, 180), result.lastInsertRowid, now);

  pushSse(
    'customer_notification',
    { type: 'announcement', title: `Pengumuman: ${title}`, message: body.slice(0, 180) },
    { role: 'customer' }
  );

  res.status(201).json({ id: result.lastInsertRowid });
});

api.delete('/admin/announcements/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  db.prepare(`DELETE FROM announcements WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// Complaints Reply, Status & Worker Assignment
api.patch('/admin/complaints/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const status = ['open', 'in_progress', 'resolved'].includes(req.body?.status) ? req.body.status : undefined;
  const adminReply = typeof req.body?.admin_reply === 'string' ? req.body.admin_reply.trim().slice(0, 1000) : '';
  const hasWorkerField = req.body && Object.prototype.hasOwnProperty.call(req.body, 'assigned_worker_id');
  const assignedWorkerId =
    req.body?.assigned_worker_id === null || req.body?.assigned_worker_id === '' || req.body?.assigned_worker_id === undefined
      ? null
      : Number(req.body.assigned_worker_id);

  const complaint = db.prepare(`SELECT * FROM complaints WHERE id = ?`).get(id) as
    | { id: number; customer_id: number; subject: string; status: string; assigned_worker_id: number | null }
    | undefined;
  if (!complaint) {
    res.status(404).json({ error: 'Tiket komplain tidak ditemukan.' });
    return;
  }

  if (hasWorkerField && assignedWorkerId !== null) {
    const workerRow = db.prepare(`SELECT id FROM workers WHERE id = ?`).get(assignedWorkerId);
    if (!workerRow) {
      res.status(400).json({ error: 'Pekerja tujuan tidak ditemukan.' });
      return;
    }
  }

  const now = new Date().toISOString();
  const nextStatus = status || complaint.status;
  const nextWorkerId = hasWorkerField ? assignedWorkerId : complaint.assigned_worker_id;

  db.prepare(`UPDATE complaints SET status = ?, admin_reply = ?, assigned_worker_id = ?, updated_at = ? WHERE id = ?`).run(
    nextStatus,
    adminReply,
    nextWorkerId,
    now,
    id
  );

  if (hasWorkerField && nextWorkerId !== null && nextWorkerId !== complaint.assigned_worker_id) {
    pushSse(
      'worker_alert',
      {
        type: 'complaint_assigned',
        title: 'Tugas Lapangan Baru',
        message: `Admin menugaskan komplain: ${complaint.subject}`,
      },
      { role: 'worker', workerId: nextWorkerId }
    );
  }

  const statusLabel = nextStatus === 'resolved' ? 'Selesai' : nextStatus === 'in_progress' ? 'Diproses Teknisi' : 'Menunggu';
  const notifTitle = `Update Komplain: ${complaint.subject}`;
  const notifMsg = adminReply
    ? `Status: ${statusLabel} — Balasan Admin: "${adminReply}"`
    : `Status komplain Anda diperbarui menjadi ${statusLabel}.`;

  db.prepare(
    `INSERT INTO notifications (customer_id, type, title, message, reference_id, is_read, created_at)
     VALUES (?, 'complaint', ?, ?, ?, 0, ?)`
  ).run(complaint.customer_id, notifTitle, notifMsg, id, now);

  pushSse(
    'customer_notification',
    { type: 'complaint', title: notifTitle, message: notifMsg },
    { role: 'customer', customerId: complaint.customer_id }
  );

  res.json({ ok: true });
});

// Admin Workers CRUD
api.post('/admin/workers', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const workerCode = normalizeWorkerCode(req.body?.worker_code);
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
  const roleTitle = typeof req.body?.role_title === 'string' ? req.body.role_title.trim().slice(0, 80) : 'Teknisi Lapangan';
  const area = typeof req.body?.area === 'string' ? req.body.area.trim().slice(0, 100) : 'Semua Area';
  const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!workerCode || !name) {
    res.status(400).json({ error: 'ID Pekerja dan nama lengkap wajib diisi.' });
    return;
  }
  if (password && (password.length < 6 || password.length > 128)) {
    res.status(400).json({ error: 'Password pekerja minimal 6 karakter (atau kosongkan agar pekerja aktivasi mandiri).' });
    return;
  }

  const hash = password ? hashPassword(password) : '';
  const now = new Date().toISOString();
  try {
    const r = db
      .prepare(
        `INSERT INTO workers (worker_code, name, role_title, area, phone, password_hash, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
      )
      .run(workerCode, name, roleTitle || 'Teknisi Lapangan', area || 'Semua Area', phone, hash, now);
    res.status(201).json({ id: r.lastInsertRowid });
  } catch {
    res.status(409).json({ error: `ID Pekerja ${workerCode} sudah terdaftar.` });
  }
});

api.patch('/admin/workers/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM workers WHERE id = ?`).get(id) as
    | { id: number; name: string; role_title: string; area: string; phone: string; status: string; password_hash: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Data pekerja tidak ditemukan.' });
    return;
  }

  const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 100) : existing.name;
  const roleTitle =
    typeof req.body?.role_title === 'string' && req.body.role_title.trim()
      ? req.body.role_title.trim().slice(0, 80)
      : existing.role_title;
  const area = typeof req.body?.area === 'string' && req.body.area.trim() ? req.body.area.trim().slice(0, 100) : existing.area;
  const phone = typeof req.body?.phone === 'string' ? normalizePhone(req.body.phone) : existing.phone;
  const status = ['active', 'inactive'].includes(req.body?.status) ? String(req.body.status) : existing.status;

  let nextHash = existing.password_hash;
  if (typeof req.body?.new_password === 'string' && req.body.new_password.length > 0) {
    if (req.body.new_password.length < 6 || req.body.new_password.length > 128) {
      res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
      return;
    }
    nextHash = hashPassword(req.body.new_password);
  }

  db.prepare(`UPDATE workers SET name = ?, role_title = ?, area = ?, phone = ?, status = ?, password_hash = ? WHERE id = ?`).run(
    name,
    roleTitle,
    area,
    phone,
    status,
    nextHash,
    id
  );
  res.json({ ok: true });
});

api.delete('/admin/workers/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  db.prepare(`UPDATE complaints SET assigned_worker_id = NULL WHERE assigned_worker_id = ?`).run(id);
  db.prepare(`UPDATE registrations SET assigned_worker_id = NULL WHERE assigned_worker_id = ?`).run(id);
  db.prepare(`DELETE FROM workers WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// Settings
api.put('/admin/settings', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const allowedKeys = [
    'brand_name',
    'qris_payload',
    'bank_name',
    'bank_account',
    'bank_holder',
    'ewallet_info',
    'whatsapp_admin',
    'hosting_url',
  ];
  const upsert = db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`);
  const tx = db.transaction(() => {
    for (const key of allowedKeys) {
      if (typeof req.body?.[key] === 'string') {
        upsert.run(key, req.body[key].trim().slice(0, 1000));
      }
    }
  });
  tx();
  res.json({ ok: true, settings: getAllSettings() });
});

type ExportPanelMode = 'user' | 'admin' | 'worker' | 'all';

function injectPanelMeta(html: string, panel: ExportPanelMode): string {
  const titleMap: Record<ExportPanelMode, string> = {
    user: 'LimoPancer WiFi — Portal Pelanggan',
    admin: 'LimoPancer WiFi — Panel Admin',
    worker: 'LimoPancer WiFi — Portal Karyawan',
    all: 'LimoPancer WiFi — Portal Layanan',
  };
  const metaTag =
    panel === 'all'
      ? '<meta name="limopancer-clean" content="true" />'
      : `<meta name="limopancer-panel" content="${panel}" /><meta name="limopancer-clean" content="true" />`;

  let out = html.replace(/<title>.*?<\/title>/i, `<title>${titleMap[panel]}</title>`);
  if (out.includes('</head>')) {
    out = out.replace('</head>', `    ${metaTag}\n  </head>`);
  }
  return out;
}

function buildSinglePanelAppTsx(panel: 'user' | 'admin' | 'worker'): string {
  if (panel === 'admin') {
    return `import AdminPanel from './components/AdminPanel.tsx';\n\nexport default function App() {\n  return <AdminPanel />;\n}\n`;
  }
  if (panel === 'worker') {
    return `import WorkerPanel from './components/WorkerPanel.tsx';\n\nexport default function App() {\n  return <WorkerPanel />;\n}\n`;
  }
  return `import CustomerApp from './components/CustomerApp.tsx';\n\nexport default function App() {\n  return <CustomerApp />;\n}\n`;
}

function buildProjectZipBuffer(rootDir: string, panel: ExportPanelMode): Buffer {
  const baseDir = path.resolve(rootDir);
  const basePrefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  const allowFiles = [
    'app.js',
    'server.ts',
    'package.json',
    'bun.lock',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    'metadata.json',
    '.env.example',
    '.gitignore',
  ];
  const allowDirs = ['src', 'dist', '.github'];
  const excludedComponents = new Set<string>();
  if (panel === 'user') {
    excludedComponents.add('src/components/AdminPanel.tsx');
    excludedComponents.add('src/components/WorkerPanel.tsx');
  } else if (panel === 'admin') {
    excludedComponents.add('src/components/CustomerApp.tsx');
    excludedComponents.add('src/components/WorkerPanel.tsx');
  } else if (panel === 'worker') {
    excludedComponents.add('src/components/CustomerApp.tsx');
    excludedComponents.add('src/components/AdminPanel.tsx');
  }

  const collected: { relPath: string; data: Buffer }[] = [];

  const pushFile = (absPath: string, relPath: string) => {
    const normalizedRel = relPath.replace(/\\/g, '/');
    if (excludedComponents.has(normalizedRel)) return;
    const resolved = path.resolve(absPath);
    if (!resolved.startsWith(basePrefix)) return;
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink() || !stat.isFile()) return;

    if (normalizedRel === 'src/App.tsx' && panel !== 'all') {
      collected.push({
        relPath: normalizedRel,
        data: Buffer.from(buildSinglePanelAppTsx(panel), 'utf8'),
      });
      return;
    }

    if (normalizedRel === 'index.html' || normalizedRel === 'dist/index.html') {
      const html = fs.readFileSync(resolved, 'utf8');
      collected.push({
        relPath: normalizedRel,
        data: Buffer.from(injectPanelMeta(html, panel), 'utf8'),
      });
      return;
    }

    collected.push({
      relPath: normalizedRel,
      data: fs.readFileSync(resolved),
    });
  };

  for (const name of allowFiles) {
    const target = path.join(baseDir, name);
    if (fs.existsSync(target)) {
      pushFile(target, name);
    }
  }

  if (panel === 'user' || panel === 'worker') {
    const capConfig = {
      appId: panel === 'worker' ? 'com.limopancer.karyawan' : 'com.limopancer.wifi',
      appName: panel === 'worker' ? 'LimoPancer Karyawan' : 'LimoPancer WiFi',
      webDir: 'dist',
      server: {
        androidScheme: 'https',
      },
    };
    collected.push({
      relPath: 'capacitor.config.json',
      data: Buffer.from(JSON.stringify(capConfig, null, 2), 'utf8'),
    });
  }

  const walkDir = (dirAbs: string, dirRel: string) => {
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name.startsWith('.env') || entry.name === 'node_modules' || entry.name === 'data') {
        continue;
      }
      const nextAbs = path.join(dirAbs, entry.name);
      const nextRel = `${dirRel}/${entry.name}`;
      if (entry.isDirectory()) {
        walkDir(nextAbs, nextRel);
      } else if (entry.isFile()) {
        pushFile(nextAbs, nextRel);
      }
    }
  };

  for (const dirName of allowDirs) {
    const dirAbs = path.join(baseDir, dirName);
    if (fs.existsSync(dirAbs) && fs.lstatSync(dirAbs).isDirectory()) {
      walkDir(dirAbs, dirName);
    }
  }

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const item of collected) {
    const nameBuf = Buffer.from(item.relPath, 'utf8');
    const crc = zlib.crc32(item.data) >>> 0;
    const compressed = zlib.deflateRawSync(item.data, { level: 6 });

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(item.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(item.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(collected.length, 8);
  eocd.writeUInt16LE(collected.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

api.get('/admin/export-zip', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const rawPanel = typeof req.query.panel === 'string' ? req.query.panel.trim().toLowerCase() : 'all';
  const panel: ExportPanelMode =
    rawPanel === 'user' || rawPanel === 'admin' || rawPanel === 'worker' ? rawPanel : 'all';

  const fileNameMap: Record<ExportPanelMode, string> = {
    user: 'limopancer-panel-user.zip',
    admin: 'limopancer-panel-admin.zip',
    worker: 'limopancer-panel-karyawan.zip',
    all: 'limopancer-semua-panel-3in1.zip',
  };

  try {
    const zipBuffer = buildProjectZipBuffer(process.cwd(), panel);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileNameMap[panel]}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch {
    res.status(500).json({ error: 'Gagal menyiapkan arsip ZIP proyek.' });
  }
});

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set<string>([
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'ionic://localhost',
    'https://limopancer.com',
    'https://www.limopancer.com',
  ]);
  const envAppUrl = (process.env.APP_URL || '').trim();
  if (envAppUrl.startsWith('http://') || envAppUrl.startsWith('https://')) {
    try {
      allowedOrigins.add(new URL(envAppUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }

  app.use((req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', api);
  app.use('/wifi/api', api);
  app.use('/karyawan/api', api);

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const isDevMode =
    process.env.npm_lifecycle_event === 'dev' || process.env.NODE_ENV === 'development';
  const useViteDev = isDevMode || !fs.existsSync(distIndex);

  if (useViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use('/wifi', express.static(distDir));
    app.use('/karyawan', express.static(distDir));
    app.use('/', express.static(distDir));
    app.get('/wifi/*', (_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
    app.get('/karyawan/*', (_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
  }

  const rawPort = process.env.PORT?.trim();
  if (rawPort && Number.isNaN(Number(rawPort))) {
    app.listen(rawPort, () => {
      console.log(`LimoPancer WiFi server listening on socket ${rawPort}`);
    });
  } else {
    const port = Number(rawPort) || 3000;
    app.listen(port, '0.0.0.0', () => {
      console.log(`LimoPancer WiFi server running on http://0.0.0.0:${port}`);
    });
  }
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
