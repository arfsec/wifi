export function formatRupiah(amount: number): string {
  return `Rp ${Math.round(amount || 0).toLocaleString('id-ID')}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function normalizePhoneClient(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62')) return '0' + digits.slice(2);
  if (digits.startsWith('8')) return '0' + digits;
  return digits;
}

export function toWaPhone(raw: string): string {
  const norm = normalizePhoneClient(raw);
  if (!norm) return '';
  return norm.startsWith('0') ? '62' + norm.slice(1) : norm;
}

export function buildWhatsAppLink(phone: string, text: string): string {
  const wa = toWaPhone(phone);
  return `https://wa.me/${wa}?text=${encodeURIComponent(text)}`;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escapeCell = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function playNotificationChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.32);
  } catch {
    // ignore audio autoplay restrictions
  }
}

export function haversineMetersClient(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export interface SimpleOdpCoord {
  code: string;
  area: string;
  total_ports: number;
  used_ports: number;
  status: string;
  latitude: number | null;
  longitude: number | null;
}

export function findNearestOdpClient(
  lat: number,
  lng: number,
  nodes: SimpleOdpCoord[]
): {
  code: string;
  area: string;
  distanceMeters: number;
  estimatedCableMeters: number;
  availablePorts: number;
  latitude: number;
  longitude: number;
} | null {
  let best: ReturnType<typeof findNearestOdpClient> = null;
  for (const n of nodes) {
    if (n.latitude === null || n.longitude === null || !Number.isFinite(n.latitude) || !Number.isFinite(n.longitude)) {
      continue;
    }
    const dist = haversineMetersClient(lat, lng, n.latitude, n.longitude);
    if (!best || dist < best.distanceMeters) {
      best = {
        code: n.code,
        area: n.area,
        distanceMeters: dist,
        estimatedCableMeters: Math.max(10, Math.round(dist * 1.15)),
        availablePorts: Math.max(0, n.total_ports - n.used_ports),
        latitude: n.latitude,
        longitude: n.longitude,
      };
    }
  }
  return best;
}

export function buildRouteUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

export function buildOsmUrl(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;
}

