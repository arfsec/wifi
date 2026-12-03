import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Download,
  FileText,
  Gauge,
  HeadphonesIcon,
  Home,
  Layers,
  LogOut,
  MapPin,
  Megaphone,
  Navigation,
  Phone,
  Printer,
  QrCode,
  Radio,
  RefreshCw,
  Router,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import heroFiberImg from '../assets/images/hero_fiber_home_1796257406770.jpg';
import LocationPickerMap from './LocationPickerMap.tsx';
import { apiFetch, getApiBase } from '../lib/api.ts';
import {
  buildRouteUrl,
  buildWhatsAppLink,
  findNearestOdpClient,
  formatDateTime,
  formatRupiah,
  formatShortDate,
  playNotificationChime,
} from '../lib/format.ts';
import type {
  Announcement,
  AppNotification,
  Complaint,
  CustomerDashboardData,
  Invoice,
  Outage,
  PublicPortalInfo,
  ServicePlan,
} from '../types.ts';

type UserTab = 'home' | 'billing' | 'plans' | 'info' | 'complaints';
type NotifFilter = 'all' | 'billing' | 'network';
type InfoCategoryFilter = 'all' | 'info' | 'promo' | 'maintenance';

function isSafeImageDataUrl(val?: string | null): val is string {
  return typeof val === 'string' && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
}

export default function CustomerApp() {
  const [publicInfo, setPublicInfo] = useState<PublicPortalInfo | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const [token, setToken] = useState<string | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Public registration modal ("Daftar Pasang Baru")
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [regForm, setRegForm] = useState<{
    name: string;
    phone: string;
    area: string;
    address: string;
    plan_name: string;
    notes: string;
    latitude: number | null;
    longitude: number | null;
    gps_accuracy: number | null;
  }>({
    name: '',
    phone: '',
    area: '',
    address: '',
    plan_name: '',
    notes: '',
    latitude: null,
    longitude: null,
    gps_accuracy: null,
  });
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [regSuccess, setRegSuccess] = useState('');
  const [regError, setRegError] = useState('');

  const [dashboard, setDashboard] = useState<CustomerDashboardData | null>(null);
  const [loadingDash, setLoadingDash] = useState(false);
  const [activeTab, setActiveTab] = useState<UserTab>('home');
  const [notifFilter, setNotifFilter] = useState<NotifFilter>('all');
  const [infoFilter, setInfoFilter] = useState<InfoCategoryFilter>('all');
  const [dismissedReadIds, setDismissedReadIds] = useState<number[]>([]);
  const [soundEnabled, setSoundEnabled] = useState(true);

  // Latency self-test
  const [pingResult, setPingResult] = useState<{ avgMs: number; jitterMs: number; status: string } | null>(null);
  const [pingTesting, setPingTesting] = useState(false);

  // Real-time automatic toast notification
  const [liveToast, setLiveToast] = useState<{ title: string; message: string; type: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Payment QR Modal & Receipt Modal
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [receiptInvoice, setReceiptInvoice] = useState<Invoice | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrLoading, setQrLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('QRIS');
  const [paymentNote, setPaymentNote] = useState('');
  const [confirmingPay, setConfirmingPay] = useState(false);
  const [copiedText, setCopiedText] = useState('');

  // Plan Upgrade State
  const [upgradingPlan, setUpgradingPlan] = useState<string | null>(null);
  const [upgradeFeedback, setUpgradeFeedback] = useState('');

  // Complaint Form
  const [compCategory, setCompCategory] = useState('Koneksi Lambat');
  const [compSubject, setCompSubject] = useState('');
  const [compDesc, setCompDesc] = useState('');
  const [compPhone, setCompPhone] = useState('');
  const [compCoords, setCompCoords] = useState<{
    latitude: number | null;
    longitude: number | null;
    accuracy: number | null;
  }>({ latitude: null, longitude: null, accuracy: null });
  const [compPhotoData, setCompPhotoData] = useState<string>('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [photoLightboxUrl, setPhotoLightboxUrl] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const [submittingComp, setSubmittingComp] = useState(false);
  const [compFeedback, setCompFeedback] = useState('');

  useEffect(() => {
    void apiFetch<PublicPortalInfo>('/public/info')
      .then((info) => {
        setPublicInfo(info);
        setRegForm((prev) => ({
          ...prev,
          area: prev.area || info.areas[0] || 'RW 01 - Jl. Limo Raya',
          plan_name: prev.plan_name || info.plans[1]?.name || info.plans[0]?.name || 'Home Fiber 20 Mbps',
        }));
      })
      .catch(() => null);
  }, []);

  const showToast = useCallback(
    (title: string, message: string, type: string) => {
      setLiveToast({ title, message, type });
      if (soundEnabled) {
        playNotificationChime();
      }
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setLiveToast(null);
      }, 9000);
    },
    [soundEnabled]
  );

  const loadDashboard = useCallback(async (authToken: string) => {
    setLoadingDash(true);
    try {
      const data = await apiFetch<CustomerDashboardData>('/customer/dashboard', {}, authToken);
      setDashboard(data);
      setCompPhone((prev) => prev || data.customer.phone);
      setCompCoords((prev) =>
        prev.latitude !== null
          ? prev
          : {
              latitude: data.customer.latitude,
              longitude: data.customer.longitude,
              accuracy: null,
            }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat portal pelanggan';
      setLoginError(msg);
      setToken(null);
    } finally {
      setLoadingDash(false);
    }
  }, []);

  // Connect SSE for automatic outage & payment notifications
  useEffect(() => {
    if (!token) return;
    const url = `${getApiBase()}/stream?token=${encodeURIComponent(token)}`;
    const es = new EventSource(url);

    es.addEventListener('customer_notification', (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as { title: string; message: string; type: string };
        showToast(data.title, data.message, data.type);
        void loadDashboard(token);
      } catch {
        void loadDashboard(token);
      }
    });

    return () => {
      es.close();
    };
  }, [token, loadDashboard, showToast]);

  const stopCameraStream = useCallback(() => {
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setCameraStream(null);
    setCameraOpen(false);
    setCameraLoading(false);
  }, []);

  const startCameraStream = useCallback(
    async (preferredFacing: 'environment' | 'user' = facingMode) => {
      setCameraError('');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Browser atau perangkat Anda belum mendukung kamera langsung.');
        return;
      }

      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.stop();
        }
        mediaStreamRef.current = null;
      }

      setCameraLoading(true);
      setCameraOpen(true);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        mediaStreamRef.current = stream;
        setCameraStream(stream);
        setFacingMode(preferredFacing);
      } catch (err) {
        setCameraOpen(false);
        setCameraStream(null);
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError('Izin kamera ditolak. Aktifkan izin kamera browser agar dapat memotret langsung.');
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setCameraError('Perangkat kamera tidak ditemukan pada gadget ini.');
        } else {
          setCameraError('Gagal membuka kamera langsung. Pastikan kamera tidak sedang dipakai aplikasi lain.');
        }
      } finally {
        setCameraLoading(false);
      }
    },
    [facingMode]
  );

  const capturePhotoFromCamera = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Kamera belum siap. Tunggu sebentar lalu tekan tombol jepret.');
      return;
    }
    const maxW = 960;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    setCompPhotoData(dataUrl);
    stopCameraStream();
  }, [stopCameraStream]);

  useEffect(() => {
    if (cameraOpen && cameraStream && videoRef.current) {
      videoRef.current.srcObject = cameraStream;
      void videoRef.current.play().catch(() => null);
    }
  }, [cameraOpen, cameraStream]);

  useEffect(() => {
    if (activeTab !== 'complaints') {
      stopCameraStream();
    }
  }, [activeTab, stopCameraStream]);

  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  const handleLogin = async (e?: React.FormEvent, overridePhone?: string) => {
    if (e) e.preventDefault();
    const targetPhone = (overridePhone ?? phoneInput).trim();
    if (!targetPhone) {
      setLoginError('Masukkan nomor HP yang terdaftar.');
      return;
    }

    setLoginLoading(true);
    setLoginError('');
    try {
      const res = await apiFetch<{ token: string }>('/customer/login', {
        method: 'POST',
        body: JSON.stringify({ phone: targetPhone }),
      });
      setToken(res.token);
      await loadDashboard(res.token);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Gagal masuk ke portal pelanggan.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleRegisterLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegSubmitting(true);
    setRegError('');
    setRegSuccess('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        nearestOdp?: { code: string; area: string; distanceMeters: number } | null;
      }>('/public/register-lead', {
        method: 'POST',
        body: JSON.stringify(regForm),
      });
      const odpInfo = res.nearestOdp
        ? ` Titik ODP terdekat terdeteksi: ${res.nearestOdp.code} (${res.nearestOdp.distanceMeters} m).`
        : '';
      setRegSuccess(
        `Pendaftaran pasang baru berhasil dikirim!${odpInfo} Tim survey LimoPancer WiFi akan segera menghubungi nomor WhatsApp Anda.`
      );
      setRegForm((prev) => ({
        ...prev,
        name: '',
        phone: '',
        address: '',
        notes: '',
        latitude: null,
        longitude: null,
        gps_accuracy: null,
      }));
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Gagal mengirim pendaftaran.');
    } finally {
      setRegSubmitting(false);
    }
  };

  const runPingSelfTest = async () => {
    setPingTesting(true);
    const samples: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      try {
        await fetch(`${getApiBase()}/health`, { cache: 'no-store' });
        samples.push(Math.max(1, Math.round(performance.now() - t0)));
      } catch {
        samples.push(999);
      }
    }
    const avg = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
    const maxDiff = Math.max(...samples) - Math.min(...samples);
    const status = avg < 80 ? 'Optimal · Stabil' : avg < 200 ? 'Baik · Normal' : 'Tinggi · Perlu Cek';
    setPingResult({ avgMs: avg, jitterMs: maxDiff, status });
    setPingTesting(false);
  };

  const openPaymentModal = async (invoice: Invoice) => {
    if (!token) return;
    setSelectedInvoice(invoice);
    setQrDataUrl('');
    setQrLoading(true);
    setPaymentMethod('QRIS');
    setPaymentNote('');
    try {
      const res = await apiFetch<{ dataUrl: string }>(`/customer/invoices/${invoice.id}/qr`, {}, token);
      setQrDataUrl(res.dataUrl);
    } catch {
      setQrDataUrl('');
    } finally {
      setQrLoading(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedInvoice) return;
    setConfirmingPay(true);
    try {
      await apiFetch(
        `/customer/invoices/${selectedInvoice.id}/confirm-payment`,
        {
          method: 'POST',
          body: JSON.stringify({ payment_method: paymentMethod, payment_note: paymentNote }),
        },
        token
      );
      showToast(
        'Konfirmasi Terkirim',
        `Konfirmasi pembayaran ${selectedInvoice.invoice_code} sedang diverifikasi admin.`,
        'payment'
      );
      setSelectedInvoice(null);
      await loadDashboard(token);
    } catch (err) {
      showToast('Gagal Konfirmasi', err instanceof Error ? err.message : 'Terjadi kesalahan', 'outage');
    } finally {
      setConfirmingPay(false);
    }
  };

  const handleRequestUpgrade = async (plan: ServicePlan) => {
    if (!token) return;
    setUpgradingPlan(plan.name);
    setUpgradeFeedback('');
    try {
      await apiFetch(
        '/customer/request-upgrade',
        { method: 'POST', body: JSON.stringify({ plan_name: plan.name }) },
        token
      );
      setUpgradeFeedback(`Permintaan ubah paket ke ${plan.name} berhasil dikirim ke admin.`);
      await loadDashboard(token);
    } catch (err) {
      setUpgradeFeedback(err instanceof Error ? err.message : 'Gagal mengajukan perubahan paket.');
    } finally {
      setUpgradingPlan(null);
    }
  };

  const handleMarkNotificationsRead = async () => {
    if (!token || !dashboard) return;
    setDismissedReadIds(dashboard.notifications.map((n) => n.id));
    try {
      await apiFetch('/customer/notifications/read-all', { method: 'POST' }, token);
      await loadDashboard(token);
    } catch {
      // silent
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSubmittingComp(true);
    setCompFeedback('');
    try {
      await apiFetch(
        '/customer/complaints',
        {
          method: 'POST',
          body: JSON.stringify({
            category: compCategory,
            subject: compSubject,
            description: compDesc,
            contact_phone: compPhone,
            latitude: compCoords.latitude,
            longitude: compCoords.longitude,
            gps_accuracy: compCoords.accuracy,
            photo_data: compPhotoData,
          }),
        },
        token
      );
      setCompSubject('');
      setCompDesc('');
      setCompPhotoData('');
      stopCameraStream();
      setCompFeedback('Komplain, foto kamera & titik lokasi GPS berhasil dikirim ke tim teknis LimoPancer WiFi.');
      await loadDashboard(token);
    } catch (err) {
      setCompFeedback(err instanceof Error ? err.message : 'Gagal mengirim komplain.');
    } finally {
      setSubmittingComp(false);
    }
  };

  const copyValue = (text: string, label: string) => {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      setCopiedText(label);
      window.setTimeout(() => setCopiedText(''), 2000);
    }
  };

  const activeOutages = useMemo(
    () => (dashboard?.outages || []).filter((o) => o.status === 'active'),
    [dashboard]
  );
  const unpaidInvoices = useMemo(
    () => (dashboard?.invoices || []).filter((i) => i.status !== 'paid'),
    [dashboard]
  );
  const paidInvoices = useMemo(
    () => (dashboard?.invoices || []).filter((i) => i.status === 'paid'),
    [dashboard]
  );
  const unreadNotifs = useMemo(
    () =>
      (dashboard?.notifications || []).filter(
        (n) => !n.is_read && !dismissedReadIds.includes(n.id)
      ).length,
    [dashboard, dismissedReadIds]
  );
  const filteredNotifications = useMemo(() => {
    const list = dashboard?.notifications || [];
    if (notifFilter === 'billing') {
      return list.filter((n) => n.type === 'billing' || n.type === 'payment');
    }
    if (notifFilter === 'network') {
      return list.filter((n) => n.type === 'outage' || n.type === 'announcement' || n.type === 'complaint');
    }
    return list;
  }, [dashboard, notifFilter]);
  const filteredAnnouncements = useMemo(() => {
    const list = dashboard?.announcements || [];
    if (infoFilter === 'all') return list;
    return list.filter((a) => a.category === infoFilter);
  }, [dashboard, infoFilter]);

  // ===========================
  // PUBLIC LANDING & LOGIN VIEW
  // ===========================
  if (!token || !dashboard) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] text-slate-900 flex flex-col">
        {/* Strict 3-Zone Top Bar Contract */}
        <header className="sticky top-0 z-30 w-full border-b border-slate-200/80 bg-white/90 backdrop-blur-xl">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            <a href="#/user" className="font-display font-bold text-lg tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              {publicInfo?.brand_name || 'LimoPancer WiFi'}
            </a>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
              <a href="#paket-fiber" className="hover:text-teal-700 transition-colors whitespace-nowrap shrink-0">
                Paket Fiber
              </a>
              <button
                type="button"
                onClick={() => setShowRegisterModal(true)}
                className="hover:text-teal-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Pasang Baru
              </button>
              <a href="#keunggulan" className="hover:text-teal-700 transition-colors whitespace-nowrap shrink-0">
                Layanan Portal
              </a>
            </nav>

            <div className="shrink-0 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRegisterModal(true)}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Pasang Baru</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('login-pelanggan');
                  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  setTimeout(() => document.getElementById('customer-phone')?.focus(), 250);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Masuk Portal</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1">
          {/* Editorial Hero Split */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-stretch">
              {/* Left Hero Visual & Value Prop */}
              <div className="lg:col-span-7 flex flex-col justify-between bg-white border border-slate-200/85 rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_32px_-8px_rgba(15,23,42,0.06)]">
                <div className="relative h-60 sm:h-80 bg-slate-950 overflow-hidden">
                  {!heroImgFailed ? (
                    <img
                      src={heroFiberImg}
                      alt="Router Wi-Fi fiber di ruang keluarga modern"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 flex items-center justify-center">
                      <Wifi className="w-16 h-16 text-teal-400" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent" />
                  <div className="absolute bottom-6 left-6 right-6 text-white">
                    <p className="text-xs font-medium text-teal-300 tracking-wide">
                      Jaringan Fiber Komunitas · limopancer.com
                    </p>
                    <h1 className="font-display text-2xl sm:text-4xl font-bold leading-tight mt-1.5 [text-wrap:balance]">
                      Internet Fiber Rumah &amp; Usaha, Kendali Penuh dari Ponsel Anda.
                    </h1>
                  </div>
                </div>

                <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between gap-6">
                  <p className="text-slate-600 text-sm sm:text-base leading-relaxed max-w-2xl">
                    Cek tagihan bulanan dan scan QRIS otomatis tanpa antre, terima pengumuman serta notifikasi
                    gangguan jalur secara real-time, deteksi titik ODP terdekat via GPS, hingga lapor teknisi langsung dalam satu portal pelanggan.
                  </p>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowRegisterModal(true)}
                      className="min-h-[46px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      <span>Daftar Pasang Baru</span>
                      <ArrowUpRight className="w-4 h-4" />
                    </button>
                    <a
                      href="#paket-fiber"
                      className="min-h-[46px] px-5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center"
                    >
                      Lihat Pilihan Paket
                    </a>
                  </div>
                </div>
              </div>

              {/* Right Customer Phone Login Card */}
              <div
                id="login-pelanggan"
                className="lg:col-span-5 bg-white border border-slate-200/85 rounded-3xl p-6 sm:p-8 flex flex-col justify-between shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_32px_-8px_rgba(15,23,42,0.06)]"
              >
                <div>
                  <div className="w-11 h-11 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mb-4">
                    <Phone className="w-5 h-5" />
                  </div>
                  <h2 className="font-display text-2xl font-bold text-slate-900">Masuk Portal Pelanggan</h2>
                  <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
                    Cukup masukkan nomor HP / WhatsApp yang sudah didaftarkan saat instalasi Wi-Fi.
                  </p>

                  <form onSubmit={(e) => void handleLogin(e)} className="mt-6 space-y-4">
                    <div>
                      <label htmlFor="customer-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Nomor HP Terdaftar
                      </label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="customer-phone"
                          type="tel"
                          inputMode="numeric"
                          placeholder="081234567890"
                          value={phoneInput}
                          onChange={(e) => setPhoneInput(e.target.value)}
                          className="w-full min-h-[48px] pl-10 pr-4 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-base focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                        />
                      </div>
                    </div>

                    {loginError && (
                      <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-700 flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{loginError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loginLoading}
                      className="w-full min-h-[48px] rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-medium text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{loginLoading ? 'Memverifikasi Nomor...' : 'Masuk dengan Nomor HP'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                </div>

                <div className="mt-8 pt-5 border-t border-slate-100">
                  <p className="text-xs text-slate-500 mb-2.5">Akun terdaftar siap uji coba:</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneInput('081234567890');
                        void handleLogin(undefined, '081234567890');
                      }}
                      className="min-h-[48px] px-3.5 py-2 text-left rounded-xl border border-slate-200 hover:border-teal-600 hover:bg-teal-50/40 transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900">Budi Santoso</div>
                      <div className="text-[11px] font-mono text-slate-500">081234567890 · Tagihan Aktif</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneInput('085712345678');
                        void handleLogin(undefined, '085712345678');
                      }}
                      className="min-h-[48px] px-3.5 py-2 text-left rounded-xl border border-slate-200 hover:border-teal-600 hover:bg-teal-50/40 transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900">Siti Aminah</div>
                      <div className="text-[11px] font-mono text-slate-500">085712345678 · Lunas</div>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 4-Column Feature Strip Below Hero */}
          <section id="keunggulan" className="max-w-7xl mx-auto px-4 sm:px-6 pb-8">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  icon: QrCode,
                  title: 'Tagihan & Scan QRIS',
                  desc: 'QR barcode unik per tagihan plus kwitansi digital resmi.',
                },
                {
                  icon: WifiOff,
                  title: 'Notif Gangguan Otomatis',
                  desc: 'Peringatan jalur & estimasi selesai langsung muncul per area.',
                },
                {
                  icon: CheckCircle2,
                  title: 'Notif Pembayaran Real-time',
                  desc: 'Bukti lunas masuk otomatis sesaat setelah verifikasi admin.',
                },
                {
                  icon: MapPin,
                  title: 'Deteksi Lokasi & ODP Akurat',
                  desc: 'Pinpoint GPS rumah otomatis mencocokkan ODP terdekat untuk survei & komplain.',
                },
              ].map((feat) => {
                const Icon = feat.icon;
                return (
                  <div
                    key={feat.title}
                    className="bg-white border border-slate-200/85 rounded-2xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                  >
                    <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center mb-3">
                      <Icon className="w-4 h-4" />
                    </div>
                    <h3 className="font-display font-bold text-sm text-slate-900">{feat.title}</h3>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">{feat.desc}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Dynamic Fiber Plans Showcase */}
          {publicInfo && publicInfo.plans.length > 0 && (
            <section id="paket-fiber" className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
                <div>
                  <p className="text-xs font-semibold text-teal-700">Transparan Tanpa Biaya Tersembunyi</p>
                  <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 mt-1">
                    Pilihan Paket Fiber Unlimited
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-slate-500">
                  Cakupan aktif: {publicInfo.areas.join(' · ')}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {publicInfo.plans.map((plan) => (
                  <div
                    key={plan.id}
                    className={`rounded-2xl p-6 flex flex-col justify-between border shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
                      plan.is_popular
                        ? 'bg-[#0B1120] text-white border-slate-800 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.3)]'
                        : 'bg-white text-slate-900 border-slate-200/85'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className={plan.is_popular ? 'text-teal-300 font-semibold' : 'text-teal-700 font-semibold'}>
                          {plan.sla_label}
                        </span>
                        {plan.is_popular === 1 && <span className="text-slate-300">Terlaris</span>}
                      </div>
                      <h3 className="font-display font-bold text-lg mt-2">{plan.name}</h3>
                      <p className="font-display text-3xl font-bold mt-3 tabular-nums">
                        {formatRupiah(plan.price)}
                        <span className={`text-xs font-normal ${plan.is_popular ? 'text-slate-400' : 'text-slate-500'}`}>
                          {' '}
                          / bulan
                        </span>
                      </p>
                      <p className={`text-xs font-mono mt-1.5 ${plan.is_popular ? 'text-slate-300' : 'text-slate-600'}`}>
                        Download {plan.speed_mbps} Mbps · Upload {plan.upload_mbps} Mbps
                      </p>
                      <p className={`text-xs mt-3 leading-relaxed ${plan.is_popular ? 'text-slate-300' : 'text-slate-600'}`}>
                        {plan.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setRegForm((prev) => ({ ...prev, plan_name: plan.name }));
                        setShowRegisterModal(true);
                      }}
                      className={`mt-6 w-full min-h-[44px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        plan.is_popular
                          ? 'bg-teal-600 hover:bg-teal-500 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-900'
                      }`}
                    >
                      Pasang Paket Ini
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>

        <footer className="py-5 px-6 text-center text-xs text-slate-500 border-t border-slate-200 bg-white">
          {publicInfo?.brand_name || 'LimoPancer WiFi'} · Layanan Internet Fiber Komunitas &amp; RT/RW Net · Portal Pelanggan Resmi
        </footer>

        {/* New Installation Lead Modal */}
        {showRegisterModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[92vh] overflow-y-auto">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-20">
                <div>
                  <h3 className="font-display font-bold text-lg text-slate-900">Daftar Pasang Wi-Fi Baru</h3>
                  <p className="text-xs text-slate-500">
                    Deteksi lokasi GPS Anda agar sistem otomatis menemukan titik ODP &amp; estimasi panjang kabel.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRegisterModal(false)}
                  className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={(e) => void handleRegisterLead(e)} className="p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap</label>
                    <input
                      type="text"
                      required
                      value={regForm.name}
                      onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                      placeholder="Contoh: Agus Setiawan"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nomor HP / WhatsApp</label>
                    <input
                      type="tel"
                      required
                      value={regForm.phone}
                      onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                      placeholder="08xxxxxxxxxx"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 font-mono text-sm"
                    />
                  </div>
                </div>

                <LocationPickerMap
                  mode="picker"
                  latitude={regForm.latitude}
                  longitude={regForm.longitude}
                  gpsAccuracy={regForm.gps_accuracy}
                  odpNodes={publicInfo?.odpNodes || []}
                  heightClass="h-52"
                  label="Deteksi Titik Lokasi Rumah & ODP Terdekat"
                  onChange={(coords) => {
                    const nearest = findNearestOdpClient(
                      coords.latitude,
                      coords.longitude,
                      publicInfo?.odpNodes || []
                    );
                    setRegForm((prev) => ({
                      ...prev,
                      latitude: coords.latitude,
                      longitude: coords.longitude,
                      gps_accuracy: coords.accuracy,
                      area: nearest?.area || prev.area,
                    }));
                  }}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Area / Wilayah</label>
                    <select
                      value={regForm.area}
                      onChange={(e) => setRegForm({ ...regForm, area: e.target.value })}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm bg-white"
                    >
                      {(publicInfo?.areas || ['RW 01 - Jl. Limo Raya', 'RW 02 - Blok Pancer']).map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Pilihan Paket</label>
                    <select
                      value={regForm.plan_name}
                      onChange={(e) => setRegForm({ ...regForm, plan_name: e.target.value })}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm bg-white"
                    >
                      {(publicInfo?.plans || []).map((p) => (
                        <option key={p.id} value={p.name}>
                          {p.name} ({formatRupiah(p.price)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Alamat Lengkap Pemasangan</label>
                  <textarea
                    required
                    rows={2}
                    value={regForm.address}
                    onChange={(e) => setRegForm({ ...regForm, address: e.target.value })}
                    placeholder="Jalan, Nomor Rumah, RT/RW, patokan..."
                    className="w-full p-3 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Catatan Tambahan (Opsional)</label>
                  <input
                    type="text"
                    value={regForm.notes}
                    onChange={(e) => setRegForm({ ...regForm, notes: e.target.value })}
                    placeholder="Misal: Bisa disurvei sore hari"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                {regError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">{regError}</div>
                )}
                {regSuccess && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
                    {regSuccess}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={regSubmitting}
                  className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium cursor-pointer"
                >
                  {regSubmitting ? 'Mengirim Pendaftaran...' : 'Kirim Permintaan Pasang Baru'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  const {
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
  } = dashboard;
  const activePlanObj = plans.find((p) => p.name === customer.package_name);
  const assignedOdp = odpNodes.find((n) => n.code === customer.odp_code);
  const downMbps = activePlanObj?.speed_mbps || 20;
  const upMbps = activePlanObj?.upload_mbps || 10;
  const odpPortPct = assignedOdp
    ? Math.min(100, Math.round((assignedOdp.used_ports / Math.max(1, assignedOdp.total_ports)) * 100))
    : 0;

  // ===========================
  // LOGGED-IN CUSTOMER PORTAL
  // ===========================
  return (
    <div className="min-h-screen bg-[#F4F6F9] bg-[radial-gradient(ellipse_at_top,_rgba(13,148,136,0.065),_transparent_52%)] pb-24 lg:pb-12">
      {/* Real-time Automatic Notification Toast */}
      <AnimatePresence>
        {liveToast && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.18 }}
            className="fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-[#0B1120] text-white rounded-2xl p-4 shadow-2xl border border-slate-700/80 flex items-start gap-3 no-print"
          >
            <div
              className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center ${
                liveToast.type === 'payment'
                  ? 'bg-emerald-600'
                  : liveToast.type === 'outage'
                  ? 'bg-red-600'
                  : 'bg-teal-600'
              }`}
            >
              {liveToast.type === 'payment' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : liveToast.type === 'outage' ? (
                <WifiOff className="w-5 h-5" />
              ) : (
                <Bell className="w-5 h-5" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-white">{liveToast.title}</p>
              <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">{liveToast.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setLiveToast(null)}
              className="text-slate-400 hover:text-white p-1 min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
              aria-label="Tutup notifikasi"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Glass Header Bar (<= 56px) */}
      <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-xl border-b border-slate-200/80 h-14 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-teal-600 to-emerald-700 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Wifi className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display font-bold text-base text-slate-900 truncate">
                {settings.brand_name || 'LimoPancer WiFi'}
              </span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="hidden sm:inline text-xs font-medium text-slate-500">Portal Pelanggan</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className="min-h-[40px] min-w-[40px] rounded-xl text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors"
              title={soundEnabled ? 'Suara notif aktif' : 'Suara notif nonaktif'}
              aria-label="Toggle suara notifikasi"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-teal-700" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void loadDashboard(token)}
              className="min-h-[40px] min-w-[40px] rounded-xl text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors"
              title="Muat ulang data"
              aria-label="Muat ulang"
            >
              <RefreshCw className={`w-4 h-4 ${loadingDash ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                setToken(null);
                setDashboard(null);
              }}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 no-print">
        {/* Desktop Sidebar Navigation & Signature Fiber Membership Card */}
        <aside className="hidden lg:block lg:col-span-3 space-y-4">
          <div className="relative overflow-hidden rounded-2xl bg-[#0B1120] bg-[radial-gradient(circle_at_top_right,_rgba(20,184,166,0.25),_transparent_58%)] text-white p-5 border border-slate-800 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.45)] space-y-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-teal-300 font-medium tracking-wide">ID Pelanggan Aktif</span>
              <span className="font-mono text-slate-300">{customer.odp_code || 'ODP'}</span>
            </div>

            <div>
              <h2 className="font-display font-bold text-xl text-white leading-snug tracking-[0.01em]">
                {customer.name}
              </h2>
              <p className="font-mono text-xs text-slate-300 mt-1">{customer.phone}</p>
            </div>

            <div className="pt-3.5 border-t border-slate-800/90 space-y-2 text-xs text-slate-300">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Paket</span>
                <span className="font-medium text-white text-right">{customer.package_name}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Kecepatan</span>
                <span className="font-mono text-teal-300 tabular-nums">
                  {downMbps} / {upMbps} Mbps
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">PPPoE ID</span>
                <span className="font-mono text-slate-200 truncate">{customer.pppoe_username || '-'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Status Jalur</span>
                <span
                  className={`font-semibold inline-flex items-center gap-1 ${
                    customer.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {customer.status === 'active' ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  <span>{customer.status === 'active' ? 'Aktif' : 'Terisolir'}</span>
                </span>
              </div>
              {customer.latitude !== null && customer.longitude !== null && (
                <div className="flex justify-between items-center gap-2 pt-1">
                  <span className="text-slate-400">Koordinat</span>
                  <a
                    href={buildRouteUrl(customer.latitude, customer.longitude)}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[11px] text-teal-300 hover:text-teal-200 hover:underline inline-flex items-center gap-1"
                  >
                    <MapPin className="w-3 h-3" />
                    <span>
                      {customer.latitude.toFixed(4)}, {customer.longitude.toFixed(4)}
                    </span>
                  </a>
                </div>
              )}
            </div>
          </div>

          <nav className="bg-white border border-slate-200/85 rounded-2xl p-2 space-y-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {[
              { id: 'home', label: 'Beranda & Notifikasi', icon: Home, count: unreadNotifs },
              { id: 'billing', label: 'Tagihan & Scan Barcode', icon: QrCode, count: unpaidInvoices.length },
              { id: 'plans', label: 'Paket & Upgrade', icon: Layers, count: 0 },
              { id: 'info', label: 'Pengumuman & Gangguan', icon: Megaphone, count: activeOutages.length },
              { id: 'complaints', label: 'Komplain & Lokasi GPS', icon: HeadphonesIcon, count: 0 },
            ].map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id as UserTab)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center justify-between text-sm font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-100/80'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count > 0 && (
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        active ? 'text-teal-100' : 'text-teal-700 font-semibold'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {settings.whatsapp_admin && (
            <a
              href={buildWhatsAppLink(
                settings.whatsapp_admin,
                `Halo Admin ${settings.brand_name}, saya ${customer.name} (${customer.phone}) ingin bertanya terkait layanan WiFi.`
              )}
              target="_blank"
              rel="noreferrer"
              className="w-full min-h-[44px] px-4 rounded-2xl border border-slate-200/85 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center justify-between shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors"
            >
              <span>Hubungi Admin via WhatsApp</span>
              <ArrowUpRight className="w-4 h-4 text-teal-700" />
            </a>
          )}
        </aside>

        {/* Main Viewport */}
        <main className="lg:col-span-9 space-y-5">
          {/* Mobile Signature Strip */}
          <div className="lg:hidden relative overflow-hidden bg-[#0B1120] bg-[radial-gradient(circle_at_top_right,_rgba(20,184,166,0.22),_transparent_58%)] text-white rounded-2xl p-4 flex items-center justify-between gap-3 border border-slate-800 shadow-lg">
            <div className="min-w-0">
              <div className="font-display font-bold text-base truncate">{customer.name}</div>
              <div className="text-xs text-slate-300 truncate mt-0.5">
                {customer.package_name} · <span className="font-mono">{customer.phone}</span>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div
                className={`text-xs font-semibold inline-flex items-center gap-1 ${
                  customer.status === 'active' ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {customer.status === 'active' ? 'Aktif' : 'Terisolir'}
              </div>
              <div className="text-[11px] font-mono text-teal-300">{customer.odp_code}</div>
            </div>
          </div>

          {/* TAB 1: BERANDA PREMIUM BENTO */}
          {activeTab === 'home' && (
            <motion.div
              key="home"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="space-y-5"
            >
              {/* ROW 1: 12-Col Hero Network Telemetry & Billing Vault Split */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
                {/* Left: Connection Health & Live Latency Card */}
                {activeOutages.length > 0 ? (
                  <section className="xl:col-span-7 bg-red-50/90 border border-red-200 rounded-2xl p-6 flex flex-col justify-between gap-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-2xl bg-red-600 text-white flex items-center justify-center shrink-0">
                        <WifiOff className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-red-700">
                          <span>Gangguan Jaringan Aktif</span>
                          <span aria-hidden="true">·</span>
                          <span>{activeOutages[0].area}</span>
                          <span aria-hidden="true">·</span>
                          <span>Estimasi: {activeOutages[0].estimated_recovery}</span>
                        </div>
                        <h2 className="font-display font-bold text-xl text-red-950 mt-1">
                          {activeOutages[0].title}
                        </h2>
                        <p className="text-sm text-red-900 mt-1.5 leading-relaxed">
                          {activeOutages[0].description}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-red-200/70">
                      <button
                        type="button"
                        onClick={() => setActiveTab('info')}
                        className="min-h-[40px] px-4 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-medium cursor-pointer"
                      >
                        Pantau Progres Pemulihan
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('complaints')}
                        className="min-h-[40px] px-4 rounded-xl border border-red-300 bg-white text-red-800 hover:bg-red-50 text-xs font-medium cursor-pointer"
                      >
                        Lapor Kendala Tambahan
                      </button>
                    </div>
                  </section>
                ) : (
                  <section className="xl:col-span-7 bg-white border border-slate-200/85 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5">
                        <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                          <ShieldCheck className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="font-semibold text-emerald-700">Koneksi Optimal</span>
                            <span aria-hidden="true">·</span>
                            <span>{customer.area}</span>
                          </div>
                          <h2 className="font-display font-bold text-lg sm:text-xl text-slate-900 mt-0.5">
                            {customer.package_name}
                          </h2>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Node{' '}
                            <span className="font-mono font-semibold text-slate-800">
                              {customer.odp_code || 'ODP'}
                            </span>
                            {assignedOdp ? (
                              <>
                                {' '}
                                · Redaman{' '}
                                <span className="font-mono text-slate-800">{assignedOdp.optical_power}</span> ·{' '}
                                {assignedOdp.used_ports}/{assignedOdp.total_ports} port
                              </>
                            ) : null}
                          </p>
                        </div>
                      </div>

                      <div className="text-right">
                        <p className="text-xs text-slate-500">Alokasi Bandwidth</p>
                        <p className="font-mono font-bold text-base text-slate-900 tabular-nums">
                          {downMbps} <span className="text-xs font-normal text-slate-500">Mbps Down</span> · {upMbps}{' '}
                          <span className="text-xs font-normal text-slate-500">Up</span>
                        </p>
                      </div>
                    </div>

                    {/* Clean Bandwidth & Optical Utilization Bar */}
                    <div className="space-y-2.5 pt-3 border-t border-slate-100">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500">
                          Kualitas SLA Paket: <strong className="text-slate-800">{activePlanObj?.sla_label || 'Unlimited'}</strong>
                        </span>
                        {pingResult ? (
                          <span className="font-mono font-semibold text-teal-800 tabular-nums">
                            Ping {pingResult.avgMs} ms · Jitter {pingResult.jitterMs} ms ({pingResult.status})
                          </span>
                        ) : (
                          <span className="text-slate-500">Siap uji latensi ke gateway</span>
                        )}
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full rounded-full bg-gradient-to-r from-teal-600 to-emerald-500 w-[86%]" />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => void runPingSelfTest()}
                        disabled={pingTesting}
                        className="min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <Gauge className={`w-4 h-4 text-teal-300 ${pingTesting ? 'animate-spin' : ''}`} />
                        <span>{pingTesting ? 'Menguji Latensi...' : 'Uji Latensi Live'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('complaints')}
                        className="min-h-[42px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <HeadphonesIcon className="w-4 h-4 text-slate-500" />
                        <span>Lapor Kendala + GPS</span>
                      </button>
                    </div>
                  </section>
                )}

                {/* Right: Priority Billing / Receipt Vault Card */}
                {unpaidInvoices.length > 0 ? (
                  <section className="xl:col-span-5 relative overflow-hidden rounded-2xl bg-[#0B1120] bg-[radial-gradient(circle_at_bottom_right,_rgba(20,184,166,0.22),_transparent_58%)] text-white p-5 sm:p-6 flex flex-col justify-between gap-4 border border-slate-800 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.4)]">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-teal-300 font-medium">Tagihan Aktif · {unpaidInvoices[0].period}</span>
                        <span className="font-mono text-slate-400">{unpaidInvoices[0].invoice_code}</span>
                      </div>
                      <p className="font-display text-3xl sm:text-4xl font-bold tracking-tight tabular-nums pt-1">
                        {formatRupiah(unpaidInvoices[0].amount)}
                      </p>
                      <p className="text-xs text-slate-300">
                        Jatuh tempo <span className="font-medium text-white">{formatShortDate(unpaidInvoices[0].due_date)}</span>
                        <span aria-hidden="true"> · </span>
                        <span
                          className={
                            unpaidInvoices[0].status === 'pending_verification'
                              ? 'text-amber-300 font-medium'
                              : 'text-slate-300'
                          }
                        >
                          {unpaidInvoices[0].status === 'pending_verification'
                            ? 'Menunggu Verifikasi Admin'
                            : 'Siap Dibayar via QRIS'}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row xl:flex-col gap-2.5 pt-2">
                      <button
                        type="button"
                        onClick={() => void openPaymentModal(unpaidInvoices[0])}
                        className="w-full min-h-[46px] px-4 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-medium text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <QrCode className="w-4 h-4" />
                        <span>Bayar via Scan Barcode QRIS</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('billing')}
                        className="w-full min-h-[40px] px-4 rounded-xl border border-slate-700 hover:bg-slate-800/80 text-slate-200 text-xs font-medium cursor-pointer transition-colors"
                      >
                        Lihat Semua Tagihan ({invoices.length})
                      </button>
                    </div>
                  </section>
                ) : (
                  <section className="xl:col-span-5 bg-white border border-slate-200/85 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                    <div className="space-y-2">
                      <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                        <CheckCircle2 className="w-5 h-5" />
                      </div>
                      <h2 className="font-display font-bold text-xl text-slate-900">Semua Tagihan Lunas</h2>
                      <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                        {paidInvoices[0]
                          ? `Pembayaran terakhir periode ${paidInvoices[0].period} sebesar ${formatRupiah(
                              paidInvoices[0].amount
                            )} telah terverifikasi.`
                          : 'Tidak ada tagihan tertunggak bulan ini.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {paidInvoices[0] && (
                        <button
                          type="button"
                          onClick={() => setReceiptInvoice(paidInvoices[0])}
                          className="flex-1 min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                        >
                          <FileText className="w-4 h-4" />
                          <span>Cetak Kwitansi Terakhir</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveTab('billing')}
                        className="min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        Riwayat
                      </button>
                    </div>
                  </section>
                )}
              </div>

              {/* ROW 2: 4-Action Quick Service Dock */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  {
                    label: 'Scan QRIS Tagihan',
                    sub: unpaidInvoices.length > 0 ? `${unpaidInvoices.length} tagihan aktif` : 'Semua lunas',
                    icon: QrCode,
                    onClick: () =>
                      unpaidInvoices[0] ? void openPaymentModal(unpaidInvoices[0]) : setActiveTab('billing'),
                  },
                  {
                    label: 'Uji Kecepatan Ping',
                    sub: pingResult ? `${pingResult.avgMs} ms tercatat` : 'Cek latensi server',
                    icon: Activity,
                    onClick: () => void runPingSelfTest(),
                  },
                  {
                    label: 'Upgrade Paket',
                    sub: `${plans.length} pilihan tersedia`,
                    icon: Layers,
                    onClick: () => setActiveTab('plans'),
                  },
                  {
                    label: 'Kirim Komplain',
                    sub: `${complaints.length} riwayat tiket`,
                    icon: HeadphonesIcon,
                    onClick: () => setActiveTab('complaints'),
                  },
                ].map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.label}
                      type="button"
                      onClick={action.onClick}
                      className="min-h-[68px] p-4 rounded-2xl bg-white border border-slate-200/85 hover:border-teal-600/60 hover:shadow-[0_4px_16px_-4px_rgba(15,23,42,0.08)] transition-all text-left flex items-center justify-between gap-3 cursor-pointer group"
                    >
                      <div className="min-w-0">
                        <div className="font-display font-semibold text-xs sm:text-sm text-slate-900 truncate">
                          {action.label}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">{action.sub}</div>
                      </div>
                      <div className="w-9 h-9 rounded-xl bg-slate-100 group-hover:bg-teal-50 text-slate-700 group-hover:text-teal-700 flex items-center justify-center shrink-0 transition-colors">
                        <Icon className="w-4 h-4" />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* ROW 3: 12-Col Real-Time Notifications Timeline + Announcements & ODP Info */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left 7 Cols: Modern Automatic Notifications Feed */}
                <section className="lg:col-span-7 bg-white border border-slate-200/85 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                  <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="font-display font-bold text-base text-slate-900">Notifikasi Otomatis</h2>
                        {unreadNotifs > 0 && (
                          <span className="font-mono text-xs font-semibold text-teal-700 tabular-nums">
                            · {unreadNotifs} baru
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Info gangguan area, tagihan terbit, balasan komplain, dan bukti lunas real-time.
                      </p>
                    </div>

                    {unreadNotifs > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleMarkNotificationsRead()}
                        className="min-h-[36px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-teal-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Tandai Dibaca</span>
                      </button>
                    )}
                  </div>

                  {/* Segmented Interactive Filter */}
                  <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto">
                    {[
                      { id: 'all', label: `Semua (${notifications.length})` },
                      { id: 'billing', label: 'Tagihan & Bayar' },
                      { id: 'network', label: 'Gangguan & Info' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setNotifFilter(f.id as NotifFilter)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          notifFilter === f.id
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="divide-y divide-slate-100">
                    {filteredNotifications.length === 0 ? (
                      <div className="p-8 text-center space-y-2">
                        <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                          <Bell className="w-5 h-5" />
                        </div>
                        <p className="text-sm font-semibold text-slate-800">Belum ada notifikasi di kategori ini</p>
                        <p className="text-xs text-slate-500">
                          Notifikasi tagihan QRIS, pembayaran lunas, dan info gangguan akan muncul otomatis di sini.
                        </p>
                        {notifFilter !== 'all' && (
                          <button
                            type="button"
                            onClick={() => setNotifFilter('all')}
                            className="mt-2 min-h-[36px] px-4 rounded-xl border border-slate-200 text-xs font-medium text-teal-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Tampilkan Semua Notifikasi
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredNotifications.slice(0, 12).map((n: AppNotification) => {
                        const isUnread = !n.is_read && !dismissedReadIds.includes(n.id);
                        const typeLabel =
                          n.type === 'payment'
                            ? 'Pembayaran Lunas'
                            : n.type === 'outage'
                            ? 'Status Jaringan'
                            : n.type === 'billing'
                            ? 'Info Tagihan'
                            : n.type === 'complaint'
                            ? 'Tiket Teknisi'
                            : 'Pengumuman';
                        return (
                          <div
                            key={n.id}
                            className={`px-5 py-4 flex items-start gap-3.5 transition-colors ${
                              isUnread ? 'bg-teal-50/35' : 'hover:bg-slate-50/70'
                            }`}
                          >
                            <div
                              className={`w-10 h-10 rounded-xl shrink-0 flex items-center justify-center ${
                                n.type === 'payment'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : n.type === 'outage'
                                  ? 'bg-red-50 text-red-700'
                                  : n.type === 'billing'
                                  ? 'bg-amber-50 text-amber-700'
                                  : n.type === 'complaint'
                                  ? 'bg-sky-50 text-sky-700'
                                  : 'bg-teal-50 text-teal-700'
                              }`}
                            >
                              {n.type === 'payment' ? (
                                <CheckCircle2 className="w-4 h-4" />
                              ) : n.type === 'outage' ? (
                                <Radio className="w-4 h-4" />
                              ) : n.type === 'billing' ? (
                                <CreditCard className="w-4 h-4" />
                              ) : n.type === 'complaint' ? (
                                <HeadphonesIcon className="w-4 h-4" />
                              ) : (
                                <Megaphone className="w-4 h-4" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                                <span className="font-medium text-teal-800">{typeLabel}</span>
                                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  {formatDateTime(n.created_at)}
                                </span>
                              </div>
                              <p className="text-sm font-semibold text-slate-900 mt-0.5">{n.title}</p>
                              <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">{n.message}</p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>

                {/* Right 5 Cols: Announcements Editorial Card + ODP Node Telemetry */}
                <div className="lg:col-span-5 space-y-5">
                  <section className="bg-white border border-slate-200/85 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                    <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
                      <h2 className="font-display font-bold text-base text-slate-900">Pengumuman Terbaru</h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab('info')}
                        className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <span>Lihat Semua</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {announcements.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500">Belum ada pengumuman resmi.</div>
                      ) : (
                        announcements.slice(0, 3).map((a: Announcement) => (
                          <article key={a.id} className="p-5 hover:bg-slate-50/70 transition-colors">
                            <div className="flex items-center gap-2 text-xs text-slate-500">
                              <span
                                className={`capitalize font-semibold ${
                                  a.category === 'promo'
                                    ? 'text-teal-700'
                                    : a.category === 'maintenance'
                                    ? 'text-amber-700'
                                    : 'text-slate-700'
                                }`}
                              >
                                {a.category}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] tabular-nums">
                                {formatDateTime(a.created_at)}
                              </span>
                            </div>
                            <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 mt-1">
                              {a.title}
                            </h3>
                            <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">{a.body}</p>
                          </article>
                        ))
                      )}
                    </div>
                  </section>

                  {/* Assigned ODP Node & Registered Location Card */}
                  <section className="bg-white border border-slate-200/85 rounded-2xl p-5 space-y-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Router className="w-4 h-4 text-teal-700" />
                        <h3 className="font-display font-bold text-sm text-slate-900">Titik ODP &amp; Lokasi Anda</h3>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          assignedOdp?.status === 'outage'
                            ? 'text-red-700'
                            : assignedOdp?.status === 'degraded'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {assignedOdp?.status === 'outage'
                          ? 'Gangguan'
                          : assignedOdp?.status === 'degraded'
                          ? 'Melambat'
                          : 'Normal'}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 space-y-1.5">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Kode Node ODP</span>
                        <span className="font-mono font-semibold text-slate-900">{customer.odp_code || '-'}</span>
                      </div>
                      {assignedOdp && (
                        <>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500">Kapasitas Port</span>
                            <span className="font-mono text-slate-900 tabular-nums">
                              {assignedOdp.used_ports}/{assignedOdp.total_ports} terpakai
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden mt-1">
                            <div className="h-full rounded-full bg-teal-600" style={{ width: `${odpPortPct}%` }} />
                          </div>
                        </>
                      )}
                      <div className="pt-1 text-slate-500 leading-relaxed">{customer.address || customer.area}</div>
                    </div>

                    {customer.latitude !== null && customer.longitude !== null && (
                      <a
                        href={buildRouteUrl(customer.latitude, customer.longitude)}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-teal-700 inline-flex items-center justify-center gap-1.5"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>Buka Titik Lokasi Rumah di Peta</span>
                      </a>
                    )}
                  </section>
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 2: TAGIHAN, SCAN BARCODE & KWITANSI */}
          {activeTab === 'billing' && (
            <motion.div
              key="billing"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="space-y-5"
            >
              {/* Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200/85 rounded-2xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <p className="text-xs text-slate-500">Total Tagihan Belum Lunas</p>
                  <p className="font-display font-bold text-2xl text-slate-900 mt-1 tabular-nums">
                    {formatRupiah(unpaidInvoices.reduce((sum, i) => sum + i.amount, 0))}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">{unpaidInvoices.length} tagihan menunggu pembayaran</p>
                </div>
                <div className="bg-white border border-slate-200/85 rounded-2xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <p className="text-xs text-slate-500">Total Sudah Dibayar</p>
                  <p className="font-display font-bold text-2xl text-emerald-700 mt-1 tabular-nums">
                    {formatRupiah(paidInvoices.reduce((sum, i) => sum + i.amount, 0))}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">{paidInvoices.length} kwitansi lunas tersedia</p>
                </div>
                <div className="bg-white border border-slate-200/85 rounded-2xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <p className="text-xs text-slate-500">Tarif Langganan Bulanan</p>
                  <p className="font-display font-bold text-2xl text-slate-900 mt-1 tabular-nums">
                    {formatRupiah(customer.monthly_fee)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 truncate">{customer.package_name}</p>
                </div>
              </div>

              <section className="bg-white border border-slate-200/85 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                <div className="px-5 py-4 border-b border-slate-100">
                  <h2 className="font-display font-bold text-lg text-slate-900">Tagihan, Scan Barcode &amp; Kwitansi</h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Scan QRIS untuk membayar tagihan aktif atau cetak kwitansi resmi untuk tagihan yang telah lunas.
                  </p>
                </div>

                <div className="divide-y divide-slate-100">
                  {invoices.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">Belum ada riwayat tagihan.</div>
                  ) : (
                    invoices.map((inv: Invoice) => (
                      <div
                        key={inv.id}
                        className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
                            <span>{inv.invoice_code}</span>
                            <span aria-hidden="true">·</span>
                            <span>Jatuh tempo {formatShortDate(inv.due_date)}</span>
                          </div>
                          <h3 className="font-display font-bold text-base text-slate-900">{inv.period}</h3>
                          <div className="flex items-center gap-3 text-xs">
                            <span className="font-mono font-semibold text-slate-900 text-sm tabular-nums">
                              {formatRupiah(inv.amount)}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span
                              className={`font-semibold ${
                                inv.status === 'paid'
                                  ? 'text-emerald-700'
                                  : inv.status === 'pending_verification'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                              }`}
                            >
                              {inv.status === 'paid'
                                ? `Lunas (${inv.payment_method || 'QRIS'})`
                                : inv.status === 'pending_verification'
                                ? 'Menunggu Verifikasi Admin'
                                : 'Belum Dibayar'}
                            </span>
                          </div>
                          {inv.paid_at && (
                            <p className="text-xs text-slate-400">Dibayar pada {formatDateTime(inv.paid_at)}</p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {inv.status !== 'paid' ? (
                            <button
                              type="button"
                              onClick={() => void openPaymentModal(inv)}
                              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-medium flex items-center gap-2 cursor-pointer"
                            >
                              <QrCode className="w-4 h-4" />
                              <span>Scan Barcode / Bayar</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setReceiptInvoice(inv)}
                              className="min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
                            >
                              <FileText className="w-4 h-4 text-teal-700" />
                              <span>Kwitansi Resmi</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </motion.div>
          )}

          {/* TAB 3: PAKET & UPGRADE */}
          {activeTab === 'plans' && (
            <motion.div
              key="plans"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="space-y-5"
            >
              <section className="bg-white border border-slate-200/85 rounded-2xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                  <div>
                    <h2 className="font-display font-bold text-lg text-slate-900">Paket Langganan &amp; Upgrade</h2>
                    <p className="text-xs sm:text-sm text-slate-500">
                      Paket aktif Anda saat ini: <strong className="text-slate-900">{customer.package_name}</strong> ({formatRupiah(customer.monthly_fee)}/bln)
                    </p>
                  </div>
                </div>

                {upgradeFeedback && (
                  <div className="mb-4 rounded-xl bg-teal-50 border border-teal-200 px-4 py-3 text-sm text-teal-900">
                    {upgradeFeedback}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {plans.map((plan) => {
                    const isCurrent = plan.name === customer.package_name;
                    return (
                      <div
                        key={plan.id}
                        className={`rounded-2xl p-5 border flex flex-col justify-between transition-all ${
                          isCurrent
                            ? 'border-teal-600 bg-teal-50/35'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-teal-700">{plan.sla_label}</span>
                            {isCurrent && <span className="font-semibold text-slate-900">Paket Aktif Anda</span>}
                          </div>
                          <h3 className="font-display font-bold text-lg text-slate-900 mt-1">{plan.name}</h3>
                          <p className="font-display text-2xl font-bold text-slate-900 mt-2 tabular-nums">
                            {formatRupiah(plan.price)}
                            <span className="text-xs font-normal text-slate-500"> / bulan</span>
                          </p>
                          <p className="font-mono text-xs text-slate-600 mt-1">
                            Download {plan.speed_mbps} Mbps · Upload {plan.upload_mbps} Mbps
                          </p>
                          <p className="text-xs text-slate-600 mt-2.5 leading-relaxed">{plan.description}</p>
                        </div>

                        <button
                          type="button"
                          disabled={isCurrent || upgradingPlan === plan.name}
                          onClick={() => void handleRequestUpgrade(plan)}
                          className={`mt-5 w-full min-h-[44px] rounded-xl text-xs font-semibold transition-colors ${
                            isCurrent
                              ? 'bg-slate-200 text-slate-500 cursor-default'
                              : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                          }`}
                        >
                          {isCurrent
                            ? 'Sedang Digunakan'
                            : upgradingPlan === plan.name
                            ? 'Mengirim Pengajuan...'
                            : 'Ajukan Pindah ke Paket Ini'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>

              {planRequests.length > 0 && (
                <section className="bg-white border border-slate-200/85 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="px-5 py-4 border-b border-slate-100">
                    <h3 className="font-display font-bold text-base text-slate-900">Riwayat Pengajuan Perubahan Paket</h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {planRequests.map((pr) => (
                      <div key={pr.id} className="px-5 py-3.5 flex items-center justify-between gap-3 text-sm">
                        <div>
                          <p className="font-medium text-slate-900">
                            {pr.current_plan} &rarr; {pr.requested_plan}
                          </p>
                          <p className="text-xs text-slate-500">{formatDateTime(pr.created_at)}</p>
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            pr.status === 'approved'
                              ? 'text-emerald-700'
                              : pr.status === 'rejected'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {pr.status === 'approved' ? 'Disetujui' : pr.status === 'rejected' ? 'Ditolak' : 'Menunggu Admin'}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </motion.div>
          )}

          {/* TAB 4: PENGUMUMAN & INFO GANGGUAN */}
          {activeTab === 'info' && (
            <motion.div
              key="info"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="space-y-5"
            >
              {/* ROW 1: Area Network Telemetry Hero + 2x2 Summary Bento */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {activeOutages.length > 0 ? (
                  <section className="lg:col-span-7 rounded-2xl bg-red-50/90 border border-red-200 p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-[0_8px_24px_-6px_rgba(220,38,38,0.12)]">
                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-2xl bg-red-600 text-white flex items-center justify-center shrink-0">
                        <AlertTriangle className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-red-700 font-semibold">
                          <span className="whitespace-nowrap">Gangguan Jaringan Aktif</span>
                          <span aria-hidden="true">·</span>
                          <span className="whitespace-nowrap">{activeOutages[0].area}</span>
                        </div>
                        <h2 className="font-display font-bold text-lg sm:text-xl text-red-950 mt-1">
                          {activeOutages[0].title}
                        </h2>
                        <p className="text-sm text-red-900 mt-1.5 leading-relaxed">{activeOutages[0].description}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-red-200/80">
                      <span className="text-xs text-red-800">
                        Estimasi pemulihan:{' '}
                        <strong className="font-semibold">{activeOutages[0].estimated_recovery || 'Dalam penanganan'}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('complaints')}
                        className="min-h-[40px] px-4 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <HeadphonesIcon className="w-3.5 h-3.5" />
                        <span>Lapor Kendala Rumah</span>
                      </button>
                    </div>
                  </section>
                ) : (
                  <section className="lg:col-span-7 relative overflow-hidden rounded-2xl bg-[#0B1120] bg-[radial-gradient(circle_at_top_right,_rgba(20,184,166,0.22),_transparent_58%)] text-white p-5 sm:p-6 flex flex-col justify-between gap-5 border border-slate-800 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.4)]">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5">
                        <div className="w-11 h-11 rounded-2xl bg-teal-500/15 border border-teal-400/25 text-teal-300 flex items-center justify-center shrink-0">
                          <Radio className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-teal-300 font-medium">
                            <span className="whitespace-nowrap">Pusat Informasi &amp; Status Area</span>
                            <span aria-hidden="true">·</span>
                            <span className="whitespace-nowrap text-emerald-300">Normal Optimal</span>
                          </div>
                          <h2 className="font-display font-bold text-lg sm:text-xl text-white mt-1">
                            Jaringan Area {customer.area} Stabil
                          </h2>
                          <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
                            Tidak ada gangguan massal atau pemeliharaan aktif pada jalur node{' '}
                            <span className="font-mono text-white font-medium">{customer.odp_code || 'ODP'}</span>.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
                      <div className="text-xs text-slate-300 font-mono tabular-nums">
                        {pingResult ? (
                          <span>
                            Ping <strong className="text-teal-300">{pingResult.avgMs} ms</strong> · Jitter {pingResult.jitterMs} ms
                          </span>
                        ) : (
                          <span>
                            Redaman Node:{' '}
                            <strong className="text-white">{assignedOdp?.optical_power || '-18.0 dBm'}</strong>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void runPingSelfTest()}
                          disabled={pingTesting}
                          className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Gauge className={`w-3.5 h-3.5 ${pingTesting ? 'animate-spin' : ''}`} />
                          <span>{pingTesting ? 'Menguji...' : 'Uji Latensi Live'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('complaints')}
                          className="min-h-[40px] px-3.5 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <HeadphonesIcon className="w-3.5 h-3.5" />
                          <span>Lapor Kendala</span>
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {/* Right 5 Cols: 2x2 Summary Bento Grid */}
                <div className="lg:col-span-5 grid grid-cols-2 gap-3.5">
                  <div className="bg-white border border-slate-200/85 rounded-2xl p-4 flex flex-col justify-between shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500">Pengumuman</span>
                      <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
                        <Megaphone className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="font-display font-bold text-2xl text-slate-900 tabular-nums">
                        {announcements.length}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">Info resmi terbaru</p>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200/85 rounded-2xl p-4 flex flex-col justify-between shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500">Promo Aktif</span>
                      <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                        <Sparkles className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="font-display font-bold text-2xl text-slate-900 tabular-nums">
                        {announcements.filter((a) => a.category === 'promo').length}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">Program pelanggan</p>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200/85 rounded-2xl p-4 flex flex-col justify-between shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500">Gangguan Aktif</span>
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                          activeOutages.length > 0 ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {activeOutages.length > 0 ? (
                          <AlertTriangle className="w-4 h-4" />
                        ) : (
                          <ShieldCheck className="w-4 h-4" />
                        )}
                      </div>
                    </div>
                    <div className="mt-3">
                      <p
                        className={`font-display font-bold text-2xl tabular-nums ${
                          activeOutages.length > 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {activeOutages.length}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {activeOutages.length > 0 ? 'Sedang ditangani' : 'Area terpantau aman'}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200/85 rounded-2xl p-4 flex flex-col justify-between shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500">Node Terhubung</span>
                      <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center">
                        <Router className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="font-mono font-bold text-base text-slate-900 truncate">
                        {customer.odp_code || 'ODP'}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {assignedOdp ? `${assignedOdp.used_ports}/${assignedOdp.total_ports} port aktif` : customer.area}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* ROW 2: 12-Col Official Announcements + Network Outage Timeline */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                {/* Left 7 Cols: Pengumuman Resmi with Category Filter */}
                <section className="xl:col-span-7 bg-white border border-slate-200/85 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                  <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display font-bold text-base sm:text-lg text-slate-900">Pengumuman Resmi</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Informasi layanan, jadwal maintenance, dan promo resmi dari pengelola.
                      </p>
                    </div>
                  </div>

                  {/* Interactive Category Switcher */}
                  <div className="px-5 py-3 bg-slate-50/75 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto">
                    {[
                      { id: 'all', label: `Semua (${announcements.length})` },
                      { id: 'info', label: 'Info Layanan' },
                      { id: 'promo', label: 'Promo' },
                      { id: 'maintenance', label: 'Maintenance' },
                    ].map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setInfoFilter(cat.id as InfoCategoryFilter)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          infoFilter === cat.id
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>

                  <div className="p-4 sm:p-5 space-y-3.5">
                    {filteredAnnouncements.length === 0 ? (
                      <div className="py-10 text-center space-y-2">
                        <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                          <Megaphone className="w-5 h-5" />
                        </div>
                        <p className="text-sm font-semibold text-slate-800">Belum ada pengumuman di kategori ini</p>
                        {infoFilter !== 'all' && (
                          <button
                            type="button"
                            onClick={() => setInfoFilter('all')}
                            className="mt-1 min-h-[36px] px-4 rounded-xl border border-slate-200 text-xs font-medium text-teal-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Lihat Semua Pengumuman
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredAnnouncements.map((a: Announcement) => {
                        const isPromo = a.category === 'promo';
                        const isMaint = a.category === 'maintenance';
                        const catLabel = isPromo ? 'Promo Pelanggan' : isMaint ? 'Maintenance' : 'Info Layanan';
                        const isPinned = a.pinned === 1;
                        return (
                          <article
                            key={a.id}
                            className={`rounded-xl p-4 sm:p-5 border transition-colors ${
                              isPinned
                                ? 'bg-gradient-to-br from-teal-50/55 via-white to-white border-teal-200/80'
                                : 'bg-white border-slate-200/80 hover:border-slate-300/90'
                            }`}
                          >
                            <div className="flex items-start gap-3.5">
                              <div
                                className={`w-10 h-10 rounded-xl shrink-0 flex items-center justify-center ${
                                  isPromo
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : isMaint
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-teal-50 text-teal-700'
                                }`}
                              >
                                {isPromo ? (
                                  <Sparkles className="w-4 h-4" />
                                ) : isMaint ? (
                                  <Wrench className="w-4 h-4" />
                                ) : (
                                  <Megaphone className="w-4 h-4" />
                                )}
                              </div>

                              <div className="flex-1 min-w-0">
                                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500">
                                    <span
                                      className={`font-semibold whitespace-nowrap ${
                                        isPromo ? 'text-emerald-700' : isMaint ? 'text-amber-700' : 'text-teal-700'
                                      }`}
                                    >
                                      {catLabel}
                                    </span>
                                    {isPinned && (
                                      <>
                                        <span aria-hidden="true" className="text-slate-300">
                                          ·
                                        </span>
                                        <span className="font-semibold text-slate-800 whitespace-nowrap">
                                          Prioritas Utama
                                        </span>
                                      </>
                                    )}
                                  </div>
                                  <span className="font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                                    {formatDateTime(a.created_at)}
                                  </span>
                                </div>

                                <h3 className="font-display font-bold text-base text-slate-900 mt-1.5 leading-snug">
                                  {a.title}
                                </h3>
                                <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-line mt-1.5">
                                  {a.body}
                                </p>
                              </div>
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>

                {/* Right 5 Cols: Area Outage Timeline + Official Help Hub */}
                <div className="xl:col-span-5 space-y-5">
                  <section className="bg-white border border-slate-200/85 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                    <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display font-bold text-base text-slate-900">
                          Riwayat &amp; Status Gangguan
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Cakupan {customer.area} &amp; Backbone Pusat
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap ${
                          activeOutages.length > 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {activeOutages.length > 0 ? `${activeOutages.length} Aktif` : 'Semua Normal'}
                      </span>
                    </div>

                    <div className="p-4 sm:p-5 space-y-3.5">
                      {activeOutages.length === 0 && (
                        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3.5 flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                            <ShieldCheck className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-emerald-950">Tidak Ada Gangguan Aktif</p>
                            <p className="text-[11px] text-emerald-800 mt-0.5">
                              Seluruh jalur distribusi {customer.area} beroperasi normal.
                            </p>
                          </div>
                        </div>
                      )}

                      {outages.length === 0 ? (
                        <div className="py-6 text-center space-y-2.5">
                          <p className="text-xs text-slate-500 leading-relaxed">
                            Belum ada catatan insiden atau pemeliharaan di area Anda. Jika Wi-Fi di rumah terasa lambat,
                            lakukan uji latensi atau kirim laporan ke teknisi.
                          </p>
                          <button
                            type="button"
                            onClick={() => setActiveTab('complaints')}
                            className="min-h-[38px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-teal-700 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <HeadphonesIcon className="w-3.5 h-3.5" />
                            <span>Kirim Komplain Teknisi</span>
                          </button>
                        </div>
                      ) : (
                        outages.map((o: Outage) => {
                          const isActive = o.status === 'active';
                          return (
                            <div
                              key={o.id}
                              className={`rounded-xl p-4 border ${
                                isActive
                                  ? 'bg-red-50/55 border-red-200'
                                  : 'bg-slate-50/60 border-slate-200/80'
                              }`}
                            >
                              <div className="flex items-start gap-3">
                                <div
                                  className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center ${
                                    isActive ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                                  }`}
                                >
                                  {isActive ? (
                                    <AlertTriangle className="w-4 h-4" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4" />
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                                    <div className="flex flex-wrap items-center gap-x-1.5 text-slate-500">
                                      <span
                                        className={`font-semibold whitespace-nowrap ${
                                          isActive ? 'text-red-700' : 'text-emerald-700'
                                        }`}
                                      >
                                        {isActive ? 'Gangguan Aktif' : 'Sudah Normal'}
                                      </span>
                                      <span aria-hidden="true" className="text-slate-300">
                                        ·
                                      </span>
                                      <span className="whitespace-nowrap">{o.area}</span>
                                    </div>
                                    <span className="font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                                      {formatDateTime(o.created_at)}
                                    </span>
                                  </div>

                                  <h3 className="font-display font-bold text-sm text-slate-900 mt-1">{o.title}</h3>
                                  <p className="text-xs text-slate-600 leading-relaxed mt-1">{o.description}</p>

                                  <div className="mt-2.5 pt-2 border-t border-slate-200/70 flex items-center gap-1.5 text-[11px] text-slate-500">
                                    <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <span>
                                      {isActive ? 'Estimasi pemulihan:' : 'Status penyelesaian:'}{' '}
                                      <strong className="text-slate-700 font-medium">
                                        {o.estimated_recovery || (isActive ? 'Sedang ditangani' : 'Selesai')}
                                      </strong>
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </section>

                  {/* Support & Official Channel Card */}
                  <section className="bg-white border border-slate-200/85 rounded-2xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                        <Phone className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="font-display font-bold text-sm text-slate-900">Layanan Bantuan Langsung</h3>
                        <p className="text-xs text-slate-500">Butuh respon cepat untuk kendala rumah Anda?</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <a
                        href={buildWhatsAppLink(
                          settings.whatsapp_admin || '081299004455',
                          `Halo Admin ${settings.brand_name || 'LimoPancer WiFi'}, saya ${customer.name} (${customer.phone}, Node ${customer.odp_code}) ingin menanyakan status jaringan.`
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Chat Admin WhatsApp</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => setActiveTab('complaints')}
                        className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <MapPin className="w-3.5 h-3.5 text-teal-700" />
                        <span>Kirim Tiket + Lokasi</span>
                      </button>
                    </div>
                  </section>
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 5: KOMPLAIN & BANTUAN */}
          {activeTab === 'complaints' && (
            <motion.div
              key="complaints"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start"
            >
              <section className="xl:col-span-7 bg-white border border-slate-200/85 rounded-2xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                <h2 className="font-display font-bold text-lg text-slate-900">Kirim Komplain / Lapor Gangguan</h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Lampirkan titik lokasi akurat &amp; titik ODP agar teknisi langsung meluncur ke lokasi tanpa tersasar.
                </p>

                <form onSubmit={(e) => void handleSubmitComplaint(e)} className="mt-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Kategori Kendala</label>
                      <select
                        value={compCategory}
                        onChange={(e) => setCompCategory(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        <option value="Koneksi Lambat">Koneksi Lambat / Putus-putus</option>
                        <option value="Lampu Merah / LOS">Modem Lampu Merah (LOS)</option>
                        <option value="Tidak Bisa Konek WiFi">Tidak Bisa Terhubung ke WiFi</option>
                        <option value="Tagihan & Pembayaran">Kendala Tagihan / Pembayaran</option>
                        <option value="Ganti Password WiFi">Permintaan Ganti Nama/Password WiFi</option>
                        <option value="Lainnya">Lainnya</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Nomor WA Aktif</label>
                      <input
                        type="tel"
                        value={compPhone}
                        onChange={(e) => setCompPhone(e.target.value)}
                        placeholder="08xxxxxxxxxx"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Judul Keluhan</label>
                    <input
                      type="text"
                      required
                      value={compSubject}
                      onChange={(e) => setCompSubject(e.target.value)}
                      placeholder="Contoh: Lampu LOS berkedip merah sejak pagi"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Detail Kondisi</label>
                    <textarea
                      required
                      rows={3}
                      value={compDesc}
                      onChange={(e) => setCompDesc(e.target.value)}
                      placeholder="Jelaskan kondisi modem/router atau kendala yang dialami..."
                      className="w-full p-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <LocationPickerMap
                    mode="picker"
                    latitude={compCoords.latitude}
                    longitude={compCoords.longitude}
                    gpsAccuracy={compCoords.accuracy}
                    odpNodes={dashboard.odpNodes}
                    heightClass="h-48"
                    label={`Lokasi GPS Keluhan (ODP Terdaftar: ${customer.odp_code || '-'})`}
                    onChange={(coords) => setCompCoords(coords)}
                  />

                  {/* Direct Live Camera Capture (No Gallery / No File Explorer) */}
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                          <Camera className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-slate-900">Foto Kondisi Modem / Kabel (Kamera Langsung)</p>
                          <p className="text-[11px] text-slate-500">
                            Ambil foto langsung lewat kamera tanpa membuka galeri agar bukti akurat.
                          </p>
                        </div>
                      </div>

                      {!cameraOpen && !compPhotoData && (
                        <button
                          type="button"
                          onClick={() => void startCameraStream(facingMode)}
                          className="min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Camera className="w-4 h-4 text-teal-300" />
                          <span>Buka Kamera Langsung</span>
                        </button>
                      )}
                    </div>

                    {cameraError && (
                      <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800">
                        {cameraError}
                      </div>
                    )}

                    {cameraOpen && (
                      <div className="relative overflow-hidden rounded-2xl bg-[#0B1120] border border-slate-800">
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          className="w-full max-h-[320px] object-cover bg-slate-950"
                        />

                        {cameraLoading && (
                          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75 text-xs text-slate-200">
                            Mengaktifkan kamera langsung...
                          </div>
                        )}

                        <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                          <span className="px-2.5 py-1 rounded-lg bg-slate-950/75 backdrop-blur text-[11px] font-medium text-teal-300">
                            Kamera Langsung · {facingMode === 'environment' ? 'Belakang' : 'Depan'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void startCameraStream(facingMode === 'environment' ? 'user' : 'environment')
                              }
                              className="min-h-[36px] px-2.5 rounded-lg bg-slate-950/75 hover:bg-slate-900 text-white text-xs inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Balik</span>
                            </button>
                            <button
                              type="button"
                              onClick={stopCameraStream}
                              className="min-h-[36px] px-2.5 rounded-lg bg-slate-950/75 hover:bg-slate-900 text-slate-200 text-xs inline-flex items-center gap-1 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Tutup</span>
                            </button>
                          </div>
                        </div>

                        <div className="p-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-center">
                          <button
                            type="button"
                            onClick={capturePhotoFromCamera}
                            disabled={cameraLoading}
                            className="min-h-[46px] px-6 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
                          >
                            <Camera className="w-4 h-4" />
                            <span>Jepret Foto Sekarang</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {compPhotoData && !cameraOpen && (
                      <div className="rounded-xl bg-white border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center gap-3.5">
                        <img
                          src={compPhotoData}
                          alt="Hasil foto kamera komplain"
                          className="w-full sm:w-36 h-32 sm:h-24 object-cover rounded-lg border border-slate-200 cursor-pointer"
                          onClick={() => setPhotoLightboxUrl(compPhotoData)}
                        />
                        <div className="flex-1 min-w-0 space-y-2">
                          <div>
                            <p className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Foto berhasil diambil langsung dari kamera</span>
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Siap dilampirkan ke laporan teknis bersama koordinat GPS Anda.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void startCameraStream(facingMode)}
                              className="min-h-[38px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Camera className="w-3.5 h-3.5 text-teal-700" />
                              <span>Foto Ulang</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setCompPhotoData('')}
                              className="min-h-[38px] px-3 rounded-lg border border-red-200 hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Hapus</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {compFeedback && (
                    <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-3 text-sm text-teal-900">
                      {compFeedback}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submittingComp}
                    className="min-h-[46px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>{submittingComp ? 'Mengirim...' : 'Kirim Komplain & Lokasi'}</span>
                  </button>
                </form>
              </section>

              <section className="xl:col-span-5 bg-white border border-slate-200/85 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-6px_rgba(15,23,42,0.05)]">
                <div className="px-5 py-4 border-b border-slate-100">
                  <h3 className="font-display font-bold text-base text-slate-900">Riwayat Tiket Komplain Anda</h3>
                </div>
                <div className="divide-y divide-slate-100">
                  {complaints.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">Anda belum pernah mengirim komplain.</div>
                  ) : (
                    complaints.map((c: Complaint) => (
                      <div key={c.id} className="p-5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs text-slate-500">
                            <span className="font-medium text-slate-700">{c.category}</span>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono text-[11px]">{formatDateTime(c.created_at)}</span>
                            {c.odp_code && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span className="font-mono text-teal-700">{c.odp_code}</span>
                              </>
                            )}
                          </div>
                          <span
                            className={`text-xs font-semibold ${
                              c.status === 'resolved'
                                ? 'text-emerald-700'
                                : c.status === 'in_progress'
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }`}
                          >
                            {c.status === 'resolved'
                              ? 'Selesai'
                              : c.status === 'in_progress'
                              ? 'Diproses Teknisi'
                              : 'Menunggu Respon'}
                          </span>
                        </div>
                        <h4 className="font-display font-semibold text-base text-slate-900">{c.subject}</h4>
                        <p className="text-sm text-slate-600">{c.description}</p>
                        {c.latitude !== null && c.longitude !== null && (
                          <div className="text-xs text-slate-500 flex items-center gap-2">
                            <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                            <span className="font-mono">
                              {c.latitude.toFixed(6)}, {c.longitude.toFixed(6)}
                              {c.gps_accuracy ? ` (±${c.gps_accuracy}m)` : ''}
                            </span>
                            <a
                              href={buildRouteUrl(c.latitude, c.longitude)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-teal-700 hover:underline font-medium"
                            >
                              Lihat Rute
                            </a>
                          </div>
                        )}
                        {isSafeImageDataUrl(c.photo_data) && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => setPhotoLightboxUrl(c.photo_data!)}
                              className="group relative inline-block rounded-xl overflow-hidden border border-slate-200 cursor-pointer"
                            >
                              <img
                                src={c.photo_data}
                                alt={`Lampiran foto komplain ${c.subject}`}
                                className="w-40 h-28 object-cover group-hover:scale-[1.02] transition-transform"
                              />
                              <span className="block bg-slate-900/80 text-white text-[10px] font-medium px-2 py-1 text-center">
                                Ketuk untuk perbesar foto kamera
                              </span>
                            </button>
                          </div>
                        )}
                        {c.assigned_worker_name && (
                          <p className="text-xs text-teal-800">
                            Teknisi bertugas:{' '}
                            <strong className="font-semibold">
                              {c.assigned_worker_name} ({c.assigned_worker_code})
                            </strong>
                            {c.worker_status === 'en_route'
                              ? ' · Sedang menuju lokasi'
                              : c.worker_status === 'working'
                              ? ' · Sedang dikerjakan'
                              : c.worker_status === 'completed'
                              ? ' · Perbaikan selesai'
                              : ''}
                          </p>
                        )}
                        {isSafeImageDataUrl(c.resolution_photo) && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => setPhotoLightboxUrl(c.resolution_photo!)}
                              className="group relative inline-block rounded-xl overflow-hidden border border-emerald-200 cursor-pointer"
                            >
                              <img
                                src={c.resolution_photo}
                                alt={`Bukti perbaikan ${c.subject}`}
                                className="w-40 h-28 object-cover group-hover:scale-[1.02] transition-transform"
                              />
                              <span className="block bg-emerald-800 text-white text-[10px] font-medium px-2 py-1 text-center">
                                Foto Bukti Perbaikan Teknisi
                              </span>
                            </button>
                          </div>
                        )}
                        {c.admin_reply && (
                          <div className="mt-2 rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-sm text-slate-800">
                            <p className="text-xs font-semibold text-teal-700 mb-1">Balasan Admin / Teknisi</p>
                            <p>{c.admin_reply}</p>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </section>
            </motion.div>
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-xl border-t border-slate-200 no-print">
        <div className="grid grid-cols-5 h-16">
          {[
            { id: 'home', label: 'Beranda', icon: Home, badge: unreadNotifs },
            { id: 'billing', label: 'Tagihan', icon: QrCode, badge: unpaidInvoices.length },
            { id: 'plans', label: 'Paket', icon: Layers, badge: 0 },
            { id: 'info', label: 'Info', icon: Megaphone, badge: activeOutages.length },
            { id: 'complaints', label: 'Komplain', icon: HeadphonesIcon, badge: 0 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as UserTab)}
                className={`relative flex flex-col items-center justify-center min-h-[44px] cursor-pointer ${
                  active ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {tab.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono flex items-center justify-center">
                      {tab.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium mt-1">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Payment & Scan Barcode Modal / Sheet */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto my-3" />
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <p className="text-xs font-mono text-slate-500">{selectedInvoice.invoice_code}</p>
                <h3 className="font-display font-bold text-lg text-slate-900">
                  Pembayaran {selectedInvoice.period}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedInvoice(null)}
                className="min-h-[44px] min-w-[44px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-500">Total Tagihan</p>
                  <p className="font-display font-bold text-2xl text-slate-900 tabular-nums">
                    {formatRupiah(selectedInvoice.amount)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">Status</p>
                  <p
                    className={`text-sm font-semibold ${
                      selectedInvoice.status === 'paid'
                        ? 'text-emerald-700'
                        : selectedInvoice.status === 'pending_verification'
                        ? 'text-amber-700'
                        : 'text-red-700'
                    }`}
                  >
                    {selectedInvoice.status === 'paid'
                      ? 'Lunas'
                      : selectedInvoice.status === 'pending_verification'
                      ? 'Menunggu Verifikasi'
                      : 'Belum Dibayar'}
                  </p>
                </div>
              </div>

              {selectedInvoice.status !== 'paid' && (
                <>
                  <div className="flex flex-col items-center text-center border border-slate-200 rounded-2xl p-5 bg-white">
                    <p className="text-xs font-semibold text-slate-700 mb-3">
                      Scan QR Barcode (QRIS {settings.brand_name})
                    </p>
                    {qrLoading ? (
                      <div className="w-56 h-56 rounded-xl bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                        Membuat QR Barcode...
                      </div>
                    ) : qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={`QR Pembayaran ${selectedInvoice.invoice_code}`}
                        className="w-56 h-56 rounded-xl border border-slate-200"
                      />
                    ) : (
                      <div className="w-56 h-56 rounded-xl bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                        QR tidak tersedia
                      </div>
                    )}
                    {qrDataUrl && (
                      <a
                        href={qrDataUrl}
                        download={`QR-${selectedInvoice.invoice_code}.png`}
                        className="mt-3 min-h-[40px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
                      >
                        <Download className="w-4 h-4" />
                        <span>Simpan Gambar QR</span>
                      </a>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-xl p-4 space-y-2.5 text-sm">
                    <p className="text-xs font-semibold text-slate-700">Atau Transfer Manual</p>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">{settings.bank_name}: </span>
                        <span className="font-mono text-slate-800">{settings.bank_account}</span>
                        <p className="text-xs text-slate-500">a.n. {settings.bank_holder}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyValue(settings.bank_account, 'rek')}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedText === 'rek' ? 'Tersalin' : 'Salin'}</span>
                      </button>
                    </div>
                    {settings.ewallet_info && (
                      <p className="text-xs text-slate-600 pt-1 border-t border-slate-100">{settings.ewallet_info}</p>
                    )}
                  </div>

                  <form onSubmit={(e) => void handleConfirmPayment(e)} className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Metode Bayar</label>
                        <select
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value)}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm bg-white"
                        >
                          <option value="QRIS">QRIS Scan Barcode</option>
                          <option value={`Transfer ${settings.bank_name}`}>Transfer {settings.bank_name}</option>
                          <option value="DANA / OVO / GoPay">DANA / OVO / GoPay</option>
                          <option value="Tunai ke Teknisi">Tunai ke Teknisi / Admin</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Catatan / Pengirim</label>
                        <input
                          type="text"
                          value={paymentNote}
                          onChange={(e) => setPaymentNote(e.target.value)}
                          placeholder="Nama pengirim / jam transfer"
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={confirmingPay}
                      className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-sm cursor-pointer"
                    >
                      {confirmingPay ? 'Mengirim Konfirmasi...' : 'Saya Sudah Bayar (Kirim Konfirmasi)'}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Printable Official Receipt Modal */}
      {receiptInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-6 space-y-5 print-only-area">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <p className="font-display font-bold text-lg text-slate-900">{settings.brand_name}</p>
                <p className="text-xs text-slate-500">Kwitansi Pembayaran Internet Resmi</p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptInvoice(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer no-print"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">No. Kwitansi</span>
                <span className="font-mono font-semibold text-slate-900">{receiptInvoice.invoice_code}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pelanggan</span>
                <span className="font-semibold text-slate-900">{customer.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Nomor HP</span>
                <span className="font-mono text-slate-800">{customer.phone}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Paket</span>
                <span className="text-slate-900">{customer.package_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Periode Tagihan</span>
                <span className="text-slate-900">{receiptInvoice.period}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Metode Bayar</span>
                <span className="text-slate-900">{receiptInvoice.payment_method || 'QRIS'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Waktu Lunas</span>
                <span className="text-slate-900">{formatDateTime(receiptInvoice.paid_at)}</span>
              </div>
            </div>

            <div className="border-t border-b border-dashed border-slate-300 py-3 flex items-center justify-between">
              <span className="font-semibold text-slate-700">Total Dibayar</span>
              <span className="font-display font-bold text-xl text-emerald-700 tabular-nums">
                {formatRupiah(receiptInvoice.amount)}
              </span>
            </div>

            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>LUNAS TERVERIFIKASI</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                <span>{customer.area}</span>
              </span>
            </div>

            <button
              type="button"
              onClick={() => window.print()}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer no-print"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak / Simpan PDF Kwitansi</span>
            </button>
          </div>
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {photoLightboxUrl && isSafeImageDataUrl(photoLightboxUrl) && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 no-print"
          onClick={() => setPhotoLightboxUrl(null)}
        >
          <div
            className="relative max-w-2xl w-full bg-white rounded-2xl overflow-hidden border border-slate-200 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Lampiran Foto Kamera Pelanggan</span>
              <button
                type="button"
                onClick={() => setPhotoLightboxUrl(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
                aria-label="Tutup foto"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center p-2">
              <img src={photoLightboxUrl} alt="Foto keluhan pelanggan" className="max-h-[75vh] w-auto object-contain rounded-lg" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
