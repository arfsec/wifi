export interface AppSettings {
  brand_name: string;
  qris_payload: string;
  bank_name: string;
  bank_account: string;
  bank_holder: string;
  ewallet_info: string;
  whatsapp_admin: string;
  hosting_url: string;
}

export interface ServicePlan {
  id: number;
  name: string;
  speed_mbps: number;
  upload_mbps: number;
  price: number;
  sla_label: string;
  description: string;
  is_popular: number;
  created_at: string;
}

export interface OdpNode {
  id: number;
  code: string;
  area: string;
  total_ports: number;
  used_ports: number;
  optical_power: string;
  status: 'normal' | 'degraded' | 'outage';
  notes: string;
  latitude: number | null;
  longitude: number | null;
  updated_at: string;
}

export interface RegistrationLead {
  id: number;
  name: string;
  phone: string;
  area: string;
  address: string;
  plan_name: string;
  monthly_fee: number;
  status: 'pending' | 'approved' | 'rejected';
  notes: string;
  latitude: number | null;
  longitude: number | null;
  gps_accuracy: number | null;
  nearest_odp: string;
  nearest_odp_distance_m: number | null;
  assigned_worker_id?: number | null;
  assigned_worker_name?: string;
  assigned_worker_code?: string;
  survey_status?: 'pending' | 'scheduled' | 'surveyed' | 'done';
  survey_notes?: string;
  created_at: string;
}

export interface Worker {
  id: number;
  worker_code: string;
  name: string;
  role_title: string;
  area: string;
  phone: string;
  status: 'active' | 'inactive';
  has_password?: number;
  created_at: string;
}

export interface PlanRequest {
  id: number;
  customer_id: number;
  customer_name?: string;
  customer_phone?: string;
  current_plan: string;
  requested_plan: string;
  requested_fee: number;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  area: string;
  package_name: string;
  monthly_fee: number;
  status: 'active' | 'isolated' | 'inactive';
  address: string;
  odp_code: string;
  pppoe_username: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
}

export interface Invoice {
  id: number;
  invoice_code: string;
  customer_id: number;
  customer_name?: string;
  customer_phone?: string;
  customer_area?: string;
  package_name?: string;
  period: string;
  amount: number;
  due_date: string;
  status: 'unpaid' | 'pending_verification' | 'paid';
  payment_method: string;
  payment_note: string;
  paid_at: string | null;
  created_at: string;
}

export interface Announcement {
  id: number;
  title: string;
  body: string;
  category: 'info' | 'promo' | 'maintenance';
  pinned: number;
  created_at: string;
}

export interface Outage {
  id: number;
  title: string;
  area: string;
  severity: 'minor' | 'major' | 'maintenance';
  description: string;
  estimated_recovery: string;
  status: 'active' | 'resolved';
  created_at: string;
  resolved_at: string | null;
}

export interface Complaint {
  id: number;
  customer_id: number;
  customer_name?: string;
  customer_phone?: string;
  customer_area?: string;
  category: string;
  subject: string;
  description: string;
  contact_phone: string;
  status: 'open' | 'in_progress' | 'resolved';
  admin_reply: string;
  latitude: number | null;
  longitude: number | null;
  gps_accuracy: number | null;
  odp_code: string;
  photo_data?: string;
  assigned_worker_id?: number | null;
  assigned_worker_name?: string;
  assigned_worker_code?: string;
  worker_status?: string;
  resolution_photo?: string;
  created_at: string;
  updated_at: string;
}

export interface AppNotification {
  id: number;
  customer_id: number | null;
  type: 'outage' | 'payment' | 'announcement' | 'complaint' | 'billing';
  title: string;
  message: string;
  reference_id: number | null;
  is_read: number;
  created_at: string;
}

export interface PublicPortalInfo {
  brand_name: string;
  whatsapp_admin: string;
  hosting_url: string;
  plans: ServicePlan[];
  areas: string[];
  odpNodes: Array<{
    code: string;
    area: string;
    total_ports: number;
    used_ports: number;
    status: string;
    latitude: number | null;
    longitude: number | null;
  }>;
}

export interface CustomerDashboardData {
  customer: Customer;
  settings: AppSettings;
  plans: ServicePlan[];
  odpNodes: OdpNode[];
  planRequests: PlanRequest[];
  invoices: Invoice[];
  announcements: Announcement[];
  outages: Outage[];
  complaints: Complaint[];
  notifications: AppNotification[];
}

export interface MonthlyRevenuePoint {
  label: string;
  paid: number;
  unpaid: number;
}

export interface AdminOverviewData {
  stats: {
    totalCustomers: number;
    activeCustomers: number;
    isolatedCustomers: number;
    unpaidInvoicesCount: number;
    unpaidInvoicesTotal: number;
    pendingVerificationCount: number;
    paidThisMonthTotal: number;
    collectionRatePercent: number;
    activeOutagesCount: number;
    openComplaintsCount: number;
    pendingRegistrationsCount: number;
    pendingPlanRequestsCount: number;
    activeWorkersCount?: number;
  };
  monthlyRevenue: MonthlyRevenuePoint[];
  settings: AppSettings;
  plans: ServicePlan[];
  odpNodes: OdpNode[];
  registrations: RegistrationLead[];
  planRequests: PlanRequest[];
  customers: Customer[];
  invoices: Invoice[];
  announcements: Announcement[];
  outages: Outage[];
  complaints: Complaint[];
  workers: Worker[];
}

export interface WorkerDashboardData {
  worker: Worker;
  settings: AppSettings;
  odpNodes: OdpNode[];
  complaints: Complaint[];
  registrations: RegistrationLead[];
  outages: Outage[];
}
