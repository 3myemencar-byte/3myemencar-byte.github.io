/**
 * 3M Yemen Car Care — public runtime configuration.
 *
 * IMPORTANT SECURITY NOTE
 * -----------------------
 * Only PUBLIC Supabase values belong in this file:
 *   - SUPABASE_URL
 *   - SUPABASE_ANON_KEY
 *
 * NEVER put the service_role key in this file, in any other frontend file,
 * in Netlify/Vercel environment variables that are exposed to the browser,
 * or in the repository. The service_role key is used exclusively by the
 * Supabase Edge Function (supabase/functions/create-user) on the server.
 *
 * Leave the placeholders below to run the application in fully local/offline
 * mode. The app will never show a blank screen when these values are missing.
 *
 * HOW TO CONNECT (see SUPABASE_SETUP.md for the full walkthrough):
 *   1. Create a Supabase project.
 *   2. Run supabase/schema.sql in the SQL editor.
 *   3. Deploy the create-user Edge Function:
 *        supabase functions deploy create-user
 *   4. Replace the two placeholders below with the Project URL and anon key.
 *
 * DEPLOYMENT OVERRIDE
 * -------------------
 * Hosts that inject configuration at runtime can define, before this module
 * loads, a global object (for example in a small inline script):
 *
 *   window.__3M_CONFIG__ = {
 *     SUPABASE_URL: 'https://xxxx.supabase.co',
 *     SUPABASE_ANON_KEY: 'eyJhbGciOi...',
 *   };
 *
 * Values from that object win over the defaults below, so the same build can
 * be deployed to staging and production without editing this file.
 */
const RUNTIME_CONFIG = (typeof window !== 'undefined' && window.__3M_CONFIG__) || {};
const runtimeValue = (key, fallback) => {
  const value = RUNTIME_CONFIG[key];
  return String(value === undefined || value === null ? fallback : value).trim();
};

export const CONFIG = {
  APP_NAME: '3M Yemen Car Care',
  APP_NAME_AR: '3M اليمن لخدمة السيارات',
  APP_TAGLINE: 'إدارة الحسابات وخدمة السيارات',

  // ── Public Supabase settings (safe to ship in the browser) ──────────────
  // Replace these two values only. Never place the service_role key here.
  SUPABASE_URL: runtimeValue('SUPABASE_URL', 'https://YOUR-PROJECT.supabase.co'),
  SUPABASE_ANON_KEY: runtimeValue('SUPABASE_ANON_KEY', 'YOUR_SUPABASE_ANON_KEY'),
  SUPABASE_AUTH_DOMAIN: runtimeValue('SUPABASE_AUTH_DOMAIN', '3myemen.local'),
  SUPABASE_EDGE_FUNCTION: runtimeValue('SUPABASE_EDGE_FUNCTION', 'create-user'),

  // ── Local storage ────────────────────────────────────────────────────────
  STORAGE_KEY: '3m-yemen-car-care-v2',
  LEGACY_STORAGE_KEY: 'wash-ledger-v1',
  SCHEMA_VERSION: 2,
  SESSION_STORAGE_KEY: '3m-yemen-car-care-session',

  // ── Money ────────────────────────────────────────────────────────────────
  BASE_CURRENCY: 'YER',
  CURRENCIES: {
    YER: { code: 'YER', name: 'ريال يمني', short: 'ر.ي', symbol: 'YER', decimals: 0 },
    SAR: { code: 'SAR', name: 'ريال سعودي', short: 'ر.س', symbol: 'SAR', decimals: 2 },
    USD: { code: 'USD', name: 'دولار أمريكي', short: '$', symbol: 'USD', decimals: 2 },
  },
  CURRENCY_CODES: ['YER', 'SAR', 'USD'],

  // Initial rates are editable in Settings. Historical rates are always
  // stored on each transaction, so changing these never rewrites history.
  DEFAULT_RATES: { YER: 1, SAR: 150, USD: 560 },

  // Invoice numbering is five digits with leading zeros (INV-00001).
  // A brand-new ledger starts at INV-04515, while existing ledgers continue
  // from their own stored nextNumber so historical data is never rewritten.
  INVOICE_START_NUMBER: 4515,

  // ── UI ───────────────────────────────────────────────────────────────────
  LOGO_URL: 'icons/icon-512.png',
  DEFAULT_PAGE: 'dashboard',
  TOAST_MS: 3200,
  SYNC_INTERVAL_MS: 60000,
  MAX_LOGO_BYTES: 260000,
  MAX_BACKUP_BYTES: 8 * 1024 * 1024,
};

export const PERMISSIONS = [
  { key: 'dashboard.view', label: 'عرض لوحة التحكم' },
  { key: 'invoices.view', label: 'عرض الفواتير' },
  { key: 'invoices.create', label: 'إنشاء فواتير' },
  { key: 'invoices.edit', label: 'تعديل الفواتير' },
  { key: 'invoices.cancel', label: 'إلغاء الفواتير' },
  { key: 'invoices.print', label: 'طباعة وتصدير الفواتير' },
  { key: 'payments.create', label: 'تسجيل تحصيلات العملاء' },
  { key: 'payments.edit', label: 'تعديل التحصيلات' },
  { key: 'customers.view', label: 'عرض العملاء وكشوفاتهم' },
  { key: 'customers.manage', label: 'إدارة العملاء' },
  { key: 'suppliers.view', label: 'عرض الموردين وكشوفاتهم' },
  { key: 'suppliers.manage', label: 'إدارة الموردين' },
  { key: 'expenses.view', label: 'عرض المصروفات' },
  { key: 'expenses.manage', label: 'إدارة المصروفات' },
  { key: 'workers.view', label: 'عرض العمال' },
  { key: 'workers.manage', label: 'إدارة العمال والسحوبات' },
  { key: 'salaries.pay', label: 'صرف الرواتب' },
  { key: 'reports.view', label: 'عرض التقارير والأرباح' },
  { key: 'reports.export', label: 'تصدير التقارير PDF وExcel' },
  { key: 'migration.manage', label: 'الأرصدة الافتتاحية والترحيل' },
  { key: 'settings.manage', label: 'إدارة الإعدادات' },
  { key: 'backup.manage', label: 'النسخ الاحتياطي والاستعادة' },
  { key: 'users.manage', label: 'إدارة المستخدمين والصلاحيات' },
  { key: 'audit.view', label: 'عرض سجل النشاط' },
];

export const ALL_PERMISSIONS = PERMISSIONS.map(p => p.key);

export function isSupabaseConfigured() {
  const url = String(CONFIG.SUPABASE_URL || '').trim();
  const key = String(CONFIG.SUPABASE_ANON_KEY || '').trim();
  return Boolean(
    url &&
    key &&
    !/YOUR-PROJECT|YOUR_SUPABASE|example\.com/i.test(url) &&
    !/YOUR_SUPABASE|YOUR-ANON|placeholder/i.test(key) &&
    /^https?:\/\//i.test(url) &&
    key.length > 40
  );
}

export function supabaseProjectRef() {
  if (!isSupabaseConfigured()) return '';
  try {
    const host = new URL(CONFIG.SUPABASE_URL).hostname;
    return host.split('.')[0] || '';
  } catch {
    return '';
  }
}
