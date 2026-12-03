import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Crosshair,
  ExternalLink,
  LocateFixed,
  MapPin,
  Router,
} from 'lucide-react';
import {
  buildOsmUrl,
  buildRouteUrl,
  findNearestOdpClient,
  type SimpleOdpCoord,
} from '../lib/format.ts';
import type { Complaint, Customer, OdpNode, RegistrationLead } from '../types.ts';

const DEFAULT_CENTER: [number, number] = [-6.3738, 106.7812];

function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseCoordinatePair(input: string): { lat: number; lng: number } | null {
  const parts = input
    .trim()
    .split(/[\s,;]+/)
    .map((s) => Number(s));
  if (parts.length !== 2) return null;
  const [lat, lng] = parts;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

interface PickerProps {
  mode: 'picker';
  latitude: number | null;
  longitude: number | null;
  gpsAccuracy?: number | null;
  odpNodes?: SimpleOdpCoord[];
  onChange: (coords: { latitude: number; longitude: number; accuracy: number | null }) => void;
  heightClass?: string;
  label?: string;
  showNearestOdp?: boolean;
}

interface NocProps {
  mode: 'noc';
  odpNodes: OdpNode[];
  customers: Customer[];
  registrations: RegistrationLead[];
  complaints: Complaint[];
  heightClass?: string;
}

type LocationPickerMapProps = PickerProps | NocProps;

type NocLayerFilter = 'all' | 'odp' | 'leads' | 'complaints' | 'customers';

export default function LocationPickerMap(props: LocationPickerMapProps) {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  // Picker states
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [manualCoordInput, setManualCoordInput] = useState('');

  // NOC states
  const [nocLayer, setNocLayer] = useState<NocLayerFilter>('all');

  const pickerLat = props.mode === 'picker' ? props.latitude : null;
  const pickerLng = props.mode === 'picker' ? props.longitude : null;
  const pickerAccuracy = props.mode === 'picker' ? props.gpsAccuracy ?? null : null;
  const pickerOdpNodes = useMemo(
    () => (props.mode === 'picker' ? props.odpNodes || [] : props.odpNodes),
    [props]
  );

  const nearestOdp = useMemo(() => {
    if (props.mode !== 'picker' || pickerLat === null || pickerLng === null) return null;
    return findNearestOdpClient(pickerLat, pickerLng, pickerOdpNodes);
  }, [props.mode, pickerLat, pickerLng, pickerOdpNodes]);

  // Sync manual input text with current coordinates
  useEffect(() => {
    if (props.mode === 'picker' && pickerLat !== null && pickerLng !== null) {
      setManualCoordInput(`${pickerLat.toFixed(6)}, ${pickerLng.toFixed(6)}`);
    }
  }, [props.mode, pickerLat, pickerLng]);

  // Initialize Leaflet Map once
  useEffect(() => {
    const container = mapElRef.current;
    if (!container || mapRef.current) return;

    const firstOdpWithCoords = pickerOdpNodes.find(
      (n) => n.latitude !== null && n.longitude !== null
    );
    const initialCenter: [number, number] =
      pickerLat !== null && pickerLng !== null
        ? [pickerLat, pickerLng]
        : firstOdpWithCoords && firstOdpWithCoords.latitude !== null && firstOdpWithCoords.longitude !== null
        ? [firstOdpWithCoords.latitude, firstOdpWithCoords.longitude]
        : DEFAULT_CENTER;

    const map = L.map(container, {
      center: initialCenter,
      zoom: 16,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const invalidateTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 180);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize();
          })
        : null;
    if (ro) ro.observe(container);

    return () => {
      window.clearTimeout(invalidateTimer);
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Attach map click handler in picker mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || props.mode !== 'picker') return;

    const onMapClick = (ev: L.LeafletMouseEvent) => {
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lng = Number(ev.latlng.lng.toFixed(6));
      setGpsError('');
      props.onChange({ latitude: lat, longitude: lng, accuracy: null });
    };

    map.on('click', onMapClick);
    return () => {
      map.off('click', onMapClick);
    };
  }, [props]);

  // Render Picker Mode Markers & Nearest ODP Connector
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group || props.mode !== 'picker') return;

    group.clearLayers();

    // Render all ODP nodes as reference markers
    for (const node of pickerOdpNodes) {
      if (node.latitude === null || node.longitude === null) continue;
      const isNearest = nearestOdp?.code === node.code;
      const color =
        node.status === 'outage'
          ? '#DC2626'
          : node.status === 'degraded'
          ? '#D97706'
          : '#0F766E';
      const avail = Math.max(0, node.total_ports - node.used_ports);

      const icon = L.divIcon({
        className: 'limopancer-odp-icon',
        html: `<div style="display:flex;align-items:center;gap:4px;background:${color};color:#fff;padding:3px 7px;border-radius:8px;font-size:10px;font-weight:700;font-family:monospace;border:2px solid ${
          isNearest ? '#FDE047' : '#fff'
        };box-shadow:0 2px 6px rgba(15,23,42,0.28);white-space:nowrap;">${escapeHtml(node.code)}</div>`,
        iconSize: [74, 24],
        iconAnchor: [37, 12],
      });

      const marker = L.marker([node.latitude, node.longitude], { icon });
      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.45;">
          <strong>${escapeHtml(node.code)}</strong><br/>
          <span>${escapeHtml(node.area)}</span><br/>
          <span>Sisa port: <b>${avail}/${node.total_ports}</b></span>
        </div>`
      );
      marker.addTo(group);
    }

    // Render target draggable pin
    if (pickerLat !== null && pickerLng !== null) {
      if (pickerAccuracy && pickerAccuracy > 0 && pickerAccuracy < 1500) {
        L.circle([pickerLat, pickerLng], {
          radius: pickerAccuracy,
          color: '#0D9488',
          fillColor: '#14B8A6',
          fillOpacity: 0.14,
          weight: 1.5,
        }).addTo(group);
      }

      const pinIcon = L.divIcon({
        className: 'limopancer-pin-icon',
        html: `<div style="width:28px;height:28px;border-radius:9999px;background:#0F172A;border:3px solid #14B8A6;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:700;">●</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const targetMarker = L.marker([pickerLat, pickerLng], {
        icon: pinIcon,
        draggable: true,
      });

      targetMarker.on('dragend', () => {
        const pos = targetMarker.getLatLng();
        props.onChange({
          latitude: Number(pos.lat.toFixed(6)),
          longitude: Number(pos.lng.toFixed(6)),
          accuracy: null,
        });
      });

      targetMarker.bindPopup(
        `<div style="font-size:12px;">
          <b>Titik Lokasi Dipilih</b><br/>
          <span style="font-family:monospace;">${pickerLat.toFixed(6)}, ${pickerLng.toFixed(6)}</span><br/>
          <span style="color:#64748B;">Geser pin jika perlu penyesuaian tepat di atap/rumah.</span>
        </div>`
      );
      targetMarker.addTo(group);

      if (nearestOdp && props.showNearestOdp !== false) {
        L.polyline(
          [
            [pickerLat, pickerLng],
            [nearestOdp.latitude, nearestOdp.longitude],
          ],
          {
            color: '#0F766E',
            weight: 2.5,
            dashArray: '6, 6',
            opacity: 0.85,
          }
        ).addTo(group);
      }

      map.setView([pickerLat, pickerLng], Math.max(map.getZoom(), 16), { animate: true });
    }
  }, [props, pickerLat, pickerLng, pickerAccuracy, pickerOdpNodes, nearestOdp]);

  // Render NOC Overview Markers
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group || props.mode !== 'noc') return;

    group.clearLayers();
    const boundsPoints: Array<[number, number]> = [];

    // 1. ODP Nodes
    if (nocLayer === 'all' || nocLayer === 'odp') {
      for (const node of props.odpNodes) {
        if (node.latitude === null || node.longitude === null) continue;
        boundsPoints.push([node.latitude, node.longitude]);
        const bg =
          node.status === 'outage'
            ? '#DC2626'
            : node.status === 'degraded'
            ? '#D97706'
            : '#0F766E';
        const icon = L.divIcon({
          className: 'limopancer-noc-odp',
          html: `<div style="background:${bg};color:#fff;padding:3px 8px;border-radius:8px;font-size:10px;font-weight:700;font-family:monospace;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.3);white-space:nowrap;">${escapeHtml(node.code)} (${node.used_ports}/${node.total_ports})</div>`,
          iconSize: [110, 24],
          iconAnchor: [55, 12],
        });
        const m = L.marker([node.latitude, node.longitude], { icon });
        m.bindPopup(
          `<div style="font-size:12px;line-height:1.5;min-width:180px;">
            <div style="font-weight:700;color:#0F172A;">${escapeHtml(node.code)}</div>
            <div style="color:#475569;">${escapeHtml(node.area)}</div>
            <div>Port: <b>${node.used_ports}/${node.total_ports}</b> · Optik: <b>${escapeHtml(node.optical_power)}</b></div>
            <div style="margin-top:6px;">
              <a href="${buildRouteUrl(node.latitude, node.longitude)}" target="_blank" rel="noreferrer" style="color:#0F766E;font-weight:600;text-decoration:underline;">Buka Rute Teknisi &rarr;</a>
            </div>
          </div>`
        );
        m.addTo(group);
      }
    }

    // 2. Active Customers
    if (nocLayer === 'all' || nocLayer === 'customers') {
      for (const c of props.customers) {
        if (c.latitude === null || c.longitude === null) continue;
        boundsPoints.push([c.latitude, c.longitude]);
        const dotColor = c.status === 'active' ? '#10B981' : '#F59E0B';
        const icon = L.divIcon({
          className: 'limopancer-noc-cust',
          html: `<div style="width:14px;height:14px;border-radius:9999px;background:${dotColor};border:2px solid #0F172A;box-shadow:0 1px 4px rgba(0,0,0,0.3);"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        const m = L.marker([c.latitude, c.longitude], { icon });
        m.bindPopup(
          `<div style="font-size:12px;line-height:1.5;min-width:180px;">
            <div style="font-weight:700;color:#0F172A;">${escapeHtml(c.name)}</div>
            <div style="font-family:monospace;color:#475569;">${escapeHtml(c.phone)} · ${escapeHtml(c.odp_code)}</div>
            <div style="color:#475569;">${escapeHtml(c.package_name)}</div>
            <div style="margin-top:6px;">
              <a href="${buildRouteUrl(c.latitude, c.longitude)}" target="_blank" rel="noreferrer" style="color:#0F766E;font-weight:600;text-decoration:underline;">Navigasi ke Rumah &rarr;</a>
            </div>
          </div>`
        );
        m.addTo(group);
      }
    }

    // 3. Pending New Installation Leads
    if (nocLayer === 'all' || nocLayer === 'leads') {
      for (const lead of props.registrations) {
        if (lead.status !== 'pending' || lead.latitude === null || lead.longitude === null) continue;
        boundsPoints.push([lead.latitude, lead.longitude]);
        const icon = L.divIcon({
          className: 'limopancer-noc-lead',
          html: `<div style="background:#EA580C;color:#fff;padding:3px 7px;border-radius:9999px;font-size:10px;font-weight:700;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.3);white-space:nowrap;">+ Pasang: ${escapeHtml(lead.name.split(' ')[0])}</div>`,
          iconSize: [96, 22],
          iconAnchor: [48, 11],
        });
        const m = L.marker([lead.latitude, lead.longitude], { icon });
        m.bindPopup(
          `<div style="font-size:12px;line-height:1.5;min-width:190px;">
            <div style="font-weight:700;color:#C2410C;">Calon Pasang Baru</div>
            <div><b>${escapeHtml(lead.name)}</b> (${escapeHtml(lead.phone)})</div>
            <div style="color:#475569;">${escapeHtml(lead.address)}</div>
            ${
              lead.nearest_odp
                ? `<div>ODP Terdekat: <b>${escapeHtml(lead.nearest_odp)}</b> (${lead.nearest_odp_distance_m ?? '-'} m)</div>`
                : ''
            }
            <div style="margin-top:6px;">
              <a href="${buildRouteUrl(lead.latitude, lead.longitude)}" target="_blank" rel="noreferrer" style="color:#0F766E;font-weight:600;text-decoration:underline;">Rute Survey Lokasi &rarr;</a>
            </div>
          </div>`
        );
        m.addTo(group);
      }
    }

    // 4. Open / In-Progress Complaints
    if (nocLayer === 'all' || nocLayer === 'complaints') {
      for (const comp of props.complaints) {
        if (comp.status === 'resolved' || comp.latitude === null || comp.longitude === null) continue;
        boundsPoints.push([comp.latitude, comp.longitude]);
        const icon = L.divIcon({
          className: 'limopancer-noc-comp',
          html: `<div style="background:#B91C1C;color:#fff;padding:3px 7px;border-radius:9999px;font-size:10px;font-weight:700;border:2px solid #FEF08A;box-shadow:0 2px 6px rgba(15,23,42,0.35);white-space:nowrap;">! Tiket #${comp.id}</div>`,
          iconSize: [74, 22],
          iconAnchor: [37, 11],
        });
        const m = L.marker([comp.latitude, comp.longitude], { icon });
        m.bindPopup(
          `<div style="font-size:12px;line-height:1.5;min-width:190px;">
            <div style="font-weight:700;color:#B91C1C;">Komplain Aktif (${escapeHtml(comp.category)})</div>
            <div><b>${escapeHtml(comp.customer_name || 'Pelanggan')}</b> · ${escapeHtml(comp.odp_code || '-')}</div>
            <div style="color:#475569;">${escapeHtml(comp.subject)}</div>
            <div style="margin-top:6px;">
              <a href="${buildRouteUrl(comp.latitude, comp.longitude)}" target="_blank" rel="noreferrer" style="color:#B91C1C;font-weight:600;text-decoration:underline;">Navigasi Teknisi &rarr;</a>
            </div>
          </div>`
        );
        m.addTo(group);
      }
    }

    if (boundsPoints.length > 0) {
      map.fitBounds(boundsPoints, { padding: [36, 36], maxZoom: 17 });
    }
  }, [props, nocLayer]);

  const handleDetectGps = () => {
    if (props.mode !== 'picker') return;
    if (!('geolocation' in navigator)) {
      setGpsError('Browser ini tidak mendukung deteksi GPS otomatis. Silakan klik peta secara manual.');
      return;
    }

    setGpsLoading(true);
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const acc = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null;
        props.onChange({ latitude: lat, longitude: lng, accuracy: acc });
        setGpsLoading(false);
      },
      (err) => {
        setGpsLoading(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('Izin lokasi ditolak browser. Aktifkan GPS atau tap langsung titik rumah Anda pada peta.');
        } else if (err.code === err.TIMEOUT) {
          setGpsError('Waktu deteksi GPS habis. Coba lagi di dekat jendela atau tap langsung pada peta.');
        } else {
          setGpsError('GPS belum terbaca. Anda dapat mengetuk peta atau menempel koordinat manual.');
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  const handleApplyManualCoord = () => {
    if (props.mode !== 'picker') return;
    const parsed = parseCoordinatePair(manualCoordInput);
    if (!parsed) {
      setGpsError('Format koordinat tidak valid. Contoh benar: -6.374120, 106.781640');
      return;
    }
    setGpsError('');
    props.onChange({ latitude: parsed.lat, longitude: parsed.lng, accuracy: null });
  };

  const handleRecenterNoc = () => {
    const map = mapRef.current;
    if (!map || props.mode !== 'noc') return;
    const pts: Array<[number, number]> = [];
    for (const n of props.odpNodes) {
      if (n.latitude !== null && n.longitude !== null) pts.push([n.latitude, n.longitude]);
    }
    if (pts.length > 0) {
      map.fitBounds(pts, { padding: [36, 36], maxZoom: 17 });
    } else {
      map.setView(DEFAULT_CENTER, 16);
    }
  };

  if (props.mode === 'noc') {
    const counts = {
      odp: props.odpNodes.filter((n) => n.latitude !== null && n.longitude !== null).length,
      leads: props.registrations.filter((r) => r.status === 'pending' && r.latitude !== null && r.longitude !== null).length,
      complaints: props.complaints.filter((c) => c.status !== 'resolved' && c.latitude !== null && c.longitude !== null).length,
      customers: props.customers.filter((c) => c.latitude !== null && c.longitude !== null).length,
    };

    return (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-bold text-base text-slate-900">
              Peta Lokasi Jaringan, Titik ODP &amp; Keluhan
            </h2>
            <p className="text-xs text-slate-500">
              Klik pin pada peta untuk melihat detail pelanggan, sisa port ODP, dan link navigasi rute teknisi.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: 'Semua' },
              { id: 'odp', label: `ODP (${counts.odp})` },
              { id: 'leads', label: `Pasang Baru (${counts.leads})` },
              { id: 'complaints', label: `Komplain (${counts.complaints})` },
              { id: 'customers', label: `Pelanggan (${counts.customers})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setNocLayer(item.id as NocLayerFilter)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  nocLayer === item.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={handleRecenterNoc}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
              title="Pusatkan peta ke seluruh ODP"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Pusatkan</span>
            </button>
          </div>
        </div>

        <div ref={mapElRef} className={`w-full bg-slate-100 ${props.heightClass || 'h-[360px]'}`} />

        <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded bg-teal-700" />
            <span>ODP Normal</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-orange-600" />
            <span>Pendaftar Pasang Baru</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-700" />
            <span>Komplain Aktif</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-slate-900" />
            <span>Rumah Pelanggan</span>
          </span>
        </div>
      </div>
    );
  }

  // PICKER MODE UI
  return (
    <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/70">
      <div className="p-3.5 bg-white border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-teal-700" />
            <span>{props.label || 'Pinpoint Lokasi GPS Rumah & Deteksi ODP Terdekat'}</span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Tekan tombol GPS akurat atau ketuk/geser pin hitam langsung di atap lokasi Anda.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDetectGps}
          disabled={gpsLoading}
          className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
        >
          <LocateFixed className={`w-3.5 h-3.5 ${gpsLoading ? 'animate-spin' : ''}`} />
          <span>{gpsLoading ? 'Mencari GPS...' : 'Deteksi GPS Akurat'}</span>
        </button>
      </div>

      {gpsError && (
        <div className="px-3.5 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
          {gpsError}
        </div>
      )}

      <div ref={mapElRef} className={`w-full bg-slate-100 ${props.heightClass || 'h-56'}`} />

      <div className="p-3.5 space-y-2.5 bg-white border-t border-slate-200">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={manualCoordInput}
            onChange={(e) => setManualCoordInput(e.target.value)}
            placeholder="Tempel koordinat: -6.374120, 106.781640"
            className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono text-xs text-slate-800"
          />
          <button
            type="button"
            onClick={handleApplyManualCoord}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap cursor-pointer"
          >
            Terapkan Koordinat
          </button>
          {pickerLat !== null && pickerLng !== null && (
            <a
              href={buildOsmUrl(pickerLat, pickerLng)}
              target="_blank"
              rel="noreferrer"
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-teal-700 inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Cek Peta</span>
            </a>
          )}
        </div>

        {pickerLat !== null && pickerLng !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
            <div className="font-mono text-slate-700">
              <span>
                {pickerLat.toFixed(6)}, {pickerLng.toFixed(6)}
              </span>
              {pickerAccuracy !== null && (
                <span className="text-slate-500"> · akurasi ±{pickerAccuracy} m</span>
              )}
            </div>

            {nearestOdp && props.showNearestOdp !== false && (
              <div className="inline-flex items-center gap-1.5 text-teal-800 font-medium">
                <Router className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>
                  ODP Terdekat: <strong className="font-mono">{nearestOdp.code}</strong> ({nearestOdp.distanceMeters} m · est. kabel ~
                  {nearestOdp.estimatedCableMeters} m · sisa {nearestOdp.availablePorts} port)
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
