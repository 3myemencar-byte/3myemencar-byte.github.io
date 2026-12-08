import { CONFIG } from '../config.js';
import {
  uid, nowIso, today, num, round, sum, deepClone, safeJsonParse, parseDate,
  formatNumber, clamp,
} from './utils.js';
import { queueIdbSave } from './storage.js';

export { nowIso };

const CURRENCIES = CONFIG.CURRENCY_CODES;
// Approved wallets for this business. A fresh installation is seeded with the
// eight e-wallets below, one cash box and one manager custody account. Existing
// installations keep their data and are migrated in place by ensureDefaults().
export const E_WALLET_NAMES = ['الجيب', 'جوالي', 'كاش', 'ون كاش', 'كريمي', 'موبايل موني', 'فلوسك', 'إيزي'];
export const CASHBOX_NAME = 'صندوق النقدية (صندوق المركز)';
export const CUSTODY_NAME = 'عهدة المدير';
const LEGACY_WALLET_RENAMES = {
  'محفظة جيب': 'الجيب',
  'جيب': 'الجيب',
  'محفظة جوالي': 'جوالي',
  'محفظة كريمي': 'كريمي',
  'محفظة ون كاش': 'ون كاش',
  'محفظة موبايل موني': 'موبايل موني',
  'محفظة فلوسك': 'فلوسك',
  'محفظة إيزي': 'إيزي',
  'ايزي': 'إيزي',
};
const DEFAULT_WALLETS = [
  { id: '11111111-1111-4111-8111-111111111111', name: CASHBOX_NAME, type: 'cashbox' },
  { id: '22222222-2222-4222-8222-222222222222', name: CUSTODY_NAME, type: 'custody' },
  ...E_WALLET_NAMES.map((name, index) => ({
    id: `33333333-3333-4333-8333-3333333333${String(index + 1).padStart(2, '0')}`,
    name,
    type: 'ewallet',
    provider: name,
  })),
];
export const DEFAULT_ADVANCE_REASONS = ['سلفة نقدية', 'مصاريف انتقال', 'علاج', 'طعام', 'طارئ عائلي', 'خصم مخالفة', 'أخرى'];

// Ready-made voucher lists. They replace free-hand typing in the receipt
// (customer payment) and supplier payment forms, and can be edited in Settings.
export const DEFAULT_VOUCHER_RECEIPT_TYPES = ['تحصيل نقدي', 'تحصيل بنكي', 'تحصيل محفظة', 'دفعة مقدمة', 'سداد جزئي', 'سداد كامل', 'سند تسوية', 'أخرى'];
export const DEFAULT_VOUCHER_RECEIPT_NOTES = ['دفعة على الحساب', 'سداد فاتورة', 'سلفة عميل', 'تسوية رصيد سابق', 'تحصيل خدمة غسيل', 'تحصيل خدمة صيانة', 'أخرى'];
export const DEFAULT_VOUCHER_SUPPLIER_TYPES = ['سداد نقدي', 'تحويل بنكي', 'سداد محفظة', 'سداد جزئي', 'سداد نهائي', 'سند تسوية', 'أخرى'];
export const DEFAULT_VOUCHER_SUPPLIER_NOTES = ['سداد مشتريات', 'سداد دفعة مقدمة', 'تسوية حساب المورد', 'سداد فاتورة سابقة', 'أخرى'];

const DEFAULT_CATEGORIES = ['مستهلكات', 'صيانة', 'فواتير', 'مياه', 'كهرباء', 'منظفات', 'أخرى'];
const DEFAULT_SERVICES = [
  ['غسيل عادي', 0],
  ['غسيل داخلي وخارجي', 0],
  ['تلميع', 0],
  ['تنظيف محرك', 0],
  ['تغيير زيت', 0],
];

const zero = () => ({ YER: 0, SAR: 0, USD: 0 });
const emptyCollections = () => ({
  wallets: [],
  customers: [],
  suppliers: [],
  services: [],
  categories: [],
  invoices: [],
  payments: [],
  expenses: [],
  supplierPayments: [],
  workers: [],
  advances: [],
  salaries: [],
  attendance: [],
  deductions: [],
  transfers: [],
  users: [],
  audit: [],
});

export const DEFAULT_MESSAGE_TEMPLATES = {
  invoice: {
    label: 'فاتورة جديدة',
    sms: 'عزيزنا {name}،\nصدرت لكم فاتورة من {center}\nرقم الفاتورة: {number} — {date}\nالسيارة: {vehicle}\nالخدمات: {services}\nالإجمالي: {amount}\nالمتبقي: {balance}\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
صدرت لكم فاتورة جديدة من *{center}*

• رقم الفاتورة: *{number}*
• التاريخ: {date}
• السيارة: {vehicle}
• الخدمات: {services}
• الإجمالي: *{amount}*
• المتبقي: *{balance}*

{contact}
شكراً لثقتكم — *{center}*`,
  },
  payment: {
    label: 'تحصيل دفعة',
    sms: 'عزيزنا {name}،\nتم استلام دفعتكم في {center}\nالمبلغ: {amount}\nالتاريخ: {date}\nالمتبقي عليكم: {balance}\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
تم استلام دفعتكم بنجاح — *{center}*

• المبلغ المستلم: *{amount}*
• تاريخ الاستلام: {date}
• *المتبقي عليكم: {balance}*

{contact}
شكراً لثقتكم — *{center}*`,
  },
  supplierPayment: {
    label: 'سداد مورد',
    sms: 'تم سداد مبلغ {amount} للمورد {name} بتاريخ {date}.\nالمتبقي لكم: {balance}\n{contact} — {center}',
    whatsapp: `سداد مورد — *{center}*

• المورد: *{name}*
• المبلغ المسدد: *{amount}*
• التاريخ: {date}
• *المتبقي لكم: {balance}*

{contact}
— *{center}*`,
  },
  supplierStatement: {
    label: 'كشف حساب مورد',
    sms: 'عزيزنا {name}،\nكشف حساب من {center}\nإجمالي المشتريات: {total}\nالمسدد: {paid}\nالمستحق لكم: {amount}\nالتاريخ: {date}\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
كشف حساب مورد — *{center}*

• إجمالي المشتريات: {total}
• إجمالي المسدد: {paid}
• *المستحق لكم: {amount}*
• تاريخ الكشف: {date}

نشكركم على تعاونكم، ونرجو مراجعة الكشف وإبلاغنا بأي ملاحظة.
{contact}
— *{center}*`,
  },
  expense: {
    label: 'مصروف / مشترى',
    sms: 'تم تسجيل مصروف {number} بقيمة {amount} بتاريخ {date}. — {center}',
    whatsapp: 'تم تسجيل مصروف *{number}* بقيمة *{amount}*.\n— {center}',
  },
  advance: {
    label: 'سحبة عامل',
    sms: 'تم تسجيل سحبة للعامل {name} بقيمة {amount} بتاريخ {date}. — {center}',
    whatsapp: 'تم تسجيل سحبة للعامل *{name}* بقيمة *{amount}*.\n— {center}',
  },
  salary: {
    label: 'صرف راتب',
    sms: 'تم صرف راتب {name} بقيمة {amount} عن شهر {date}. — {center}',
    whatsapp: 'تم صرف راتب *{name}* بقيمة *{amount}*.\n— {center}',
  },
  // ── حساب العميل: نوعان واضحان ─────────────────────────────────────────
  // «عليك» = مبلغ مستحق على العميل، و«لك» = رصيد دائن للعميل.
  // كلاهما يستخدم {amount} مع بقية المتغيرات المشتركة.
  deferred: {
    label: 'مطالبة بمستحق — عليك',
    sms: 'عزيزنا {name}،\nإشعار حساب من {center}\nالمبلغ المتبقي عليكم: {amount}\nالفاتورة: {number} — {date}\nالسيارة: {vehicle}\nالخدمات: {services}\nالمدفوع: {paid} من {total}\nحالة السداد: {status}\nطرق السداد: {wallets}\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
إشعار حساب من *{center}*

*تفاصيل المبلغ المستحق عليكم*
• رقم الفاتورة: *{number}*
• تاريخ الفاتورة: {date}
• السيارة: {vehicle}
• الخدمات: {services}
• إجمالي الفاتورة: {total}
• المدفوع: {paid}
• *المتبقي عليكم: {amount}*
• حالة السداد: {status}

*طرق السداد*
{wallets}

نرجو التكرم بالسداد في أقرب وقت، ولأي استفسار أو ترتيب تقسيط تواصلوا معنا.
{contact}

شكراً لثقتكم — *{center}*`,
  },
  deferredCredit: {
    label: 'إشعار رصيد دائن — لك',
    sms: 'عزيزنا {name}،\nإشعار رصيد من {center}\nلديكم رصيد دائن لكم: {amount}\nتاريخ الإشعار: {date}\nالفواتير المفتوحة: {openInvoices}\nيمكن خصمه من فواتيركم القادمة أو استرداده.\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
إشعار رصيد من *{center}*

*رصيد دائن لكم*
• *المبلغ المتاح لكم: {amount}*
• تاريخ الإشعار: {date}
• الفواتير المفتوحة: {openInvoices}
• إجمالي المشتريات: {total}
• إجمالي المدفوع: {paid}

يمكنكم استخدام الرصيد لسداد فواتيركم القادمة أو طلب استرداده نقداً أو عبر المحافظ.

{contact}
شكراً لثقتكم — *{center}*`,
  },
  customerDue: {
    label: 'كشف حساب عميل — عليك',
    sms: 'عزيزنا {name}،\nكشف حساب من {center} — {date}\nإجمالي المشتريات: {total}\nإجمالي المدفوع: {paid}\nالمبلغ المستحق عليكم: {amount}\nالفواتير المفتوحة: {openInvoices}\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
كشف حساب من *{center}*

• تاريخ الكشف: {date}
• إجمالي المشتريات: {total}
• إجمالي المدفوع: {paid}
• *المبلغ المستحق عليكم: {amount}*
• الفواتير المفتوحة: {openInvoices}

نرجو التكرم بمراجعة الحساب والسداد في أقرب وقت، ولأي استفسار أو ترتيب تقسيط تواصلوا معنا.
{contact}
شكراً لثقتكم — *{center}*`,
  },
  customerCredit: {
    label: 'كشف حساب عميل — لك',
    sms: 'عزيزنا {name}،\nكشف حساب من {center} — {date}\nإجمالي المشتريات: {total}\nإجمالي المدفوع: {paid}\nرصيدكم الدائن: {amount}\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
كشف حساب من *{center}*

• تاريخ الكشف: {date}
• إجمالي المشتريات: {total}
• إجمالي المدفوع: {paid}
• *رصيدكم الدائن: {amount}*

يمكنكم استخدام الرصيد لسداد فواتيركم القادمة أو طلب استرداده نقداً أو عبر المحافظ.
{contact}
شكراً لثقتكم — *{center}*`,
  },
  welcome: {
    label: 'ترحيب بعميل',
    sms: 'مرحباً {name}،\nتم إنشاء حسابكم في {center} بنجاح.\nيمكنكم متابعة فواتيركم وأرصدتكم وخدماتكم معنا.\n{contact}',
    whatsapp: `مرحباً *{name}* 👋
أهلاً بكم في *{center}*

تم إنشاء حسابكم بنجاح، ويمكنكم من خلاله متابعة:
• فواتيركم وخدمات سياراتكم
• أرصدتكم والمدفوعات
• طلبات الحجز والاستفسار

{contact}
شكراً لثقتكم — *{center}*`,
  },
};

// Version of the default copy above. When it changes, installations that never
// edited a template are upgraded to the new professional wording, while any
// template the user has customised is preserved as-is.
const MESSAGE_TEMPLATE_VERSION = 2;
const LEGACY_MESSAGE_TEMPLATES = {
  invoice: {
    label: 'فاتورة جديدة',
    sms: 'عزيزنا {name}، تم إصدار فاتورة رقم {number} بقيمة {amount} بتاريخ {date}. شكراً لثقتكم — {center}',
    whatsapp: 'مرحباً {name} 👋\nتم إصدار فاتورة رقم *{number}* بقيمة *{amount}*.\nالمتبقي: {balance}\nشكراً لثقتكم — {center}',
  },
  payment: {
    label: 'تحصيل دفعة',
    sms: 'تم استلام دفعة من {name} بقيمة {amount} بتاريخ {date}. شكراً — {center}',
    whatsapp: 'تم استلام دفعة من *{name}* بقيمة *{amount}*.\nالمتبقي: {balance}\nشكراً — {center}',
  },
  supplierPayment: {
    label: 'سداد مورد',
    sms: 'تم سداد مبلغ {amount} للمورد {name} بتاريخ {date}. — {center}',
    whatsapp: 'تم سداد مبلغ *{amount}* للمورد *{name}*.\nالمتبقي: {balance}\n— {center}',
  },
  expense: {
    label: 'مصروف / مشترى',
    sms: 'تم تسجيل مصروف {number} بقيمة {amount} بتاريخ {date}. — {center}',
    whatsapp: 'تم تسجيل مصروف *{number}* بقيمة *{amount}*.\n— {center}',
  },
  advance: {
    label: 'سحبة عامل',
    sms: 'تم تسجيل سحبة للعامل {name} بقيمة {amount} بتاريخ {date}. — {center}',
    whatsapp: 'تم تسجيل سحبة للعامل *{name}* بقيمة *{amount}*.\n— {center}',
  },
  salary: {
    label: 'صرف راتب',
    sms: 'تم صرف راتب {name} بقيمة {amount} عن شهر {date}. — {center}',
    whatsapp: 'تم صرف راتب *{name}* بقيمة *{amount}*.\n— {center}',
  },
  deferred: {
    label: 'تذكير سيارة آجلة',
    sms: 'عزيزنا {name}، نود تذكيركم بفاتورة السيارة {vehicle} رقم {number} بمبلغ متبقٍ {amount}. يرجى التواصل معنا. {center} — {phone}',
    whatsapp: 'مرحباً {name} 👋\nتذكير ودّي بفاتورة السيارة *{vehicle}* رقم *{number}*.\nالمبلغ المتبقي: *{amount}*\nالخدمات: {services}\nشكراً لتعاونكم — {center}',
  },
  welcome: {
    label: 'ترحيب بعميل',
    sms: 'مرحباً {name}، تم إنشاء حسابك في {center}. تواصل معنا على {phone}.',
    whatsapp: 'مرحباً *{name}* 👋\nتم إنشاء حسابك في *{center}*.\nتواصل معنا: {phone}',
  },
};

function defaultSettings() {
  return {
    center: {
      name: '3M Yemen Car Care',
      nameAr: '3M اليمن لخدمة السيارات',
      logo: CONFIG.LOGO_URL,
      address: '',
      phone: '',
      phone2: '',
      email: '',
      taxNumber: '',
      footerNote: 'شكراً لثقتكم بنا — 3M Yemen Car Care',
    },
    baseCurrency: 'YER',
    exchangeRates: { ...CONFIG.DEFAULT_RATES },
    exchangeRateHistory: [],
    invoice: {
      prefix: 'INV-',
      nextNumber: CONFIG.INVOICE_START_NUMBER,
      defaultCurrency: 'YER',
      thermalFooter: 'شكراً لثقتكم — 3M Yemen Car Care',
      a4Footer: 'هذه الفاتورة صادرة إلكترونياً من نظام 3M Yemen Car Care.',
      paymentTerms: 'يرجى الاحتفاظ بالفاتورة للمراجعة.',
      twoCopyPrint: true,
      printMode: 'thermal80',
      autoPrint: true,
    },
    report: {
      footer: 'تقرير صادر من نظام 3M Yemen Car Care',
      headerNote: '',
      showLogo: true,
      showSummary: true,
      showFooter: true,
    },
    worker: {
      dailyWageBasis: 30,
      absenceDeduction: 'daily',
      advanceReasons: [...DEFAULT_ADVANCE_REASONS],
      workDaysPerMonth: 30,
    },
    vouchers: {
      receiptTypes: [...DEFAULT_VOUCHER_RECEIPT_TYPES],
      receiptNotes: [...DEFAULT_VOUCHER_RECEIPT_NOTES],
      supplierTypes: [...DEFAULT_VOUCHER_SUPPLIER_TYPES],
      supplierNotes: [...DEFAULT_VOUCHER_SUPPLIER_NOTES],
    },
    messages: {
      enabled: true,
      provider: 'device',
      webhookUrl: '',
      sendAfterInvoice: true,
      sendAfterPayment: true,
      sendAfterSupplierPayment: true,
      sendAfterAdvance: true,
      sendAfterSalary: true,
      templates: deepClone(DEFAULT_MESSAGE_TEMPLATES),
    },
    security: {
      minPasswordLength: 8,
      requireStrong: true,
      maxFailedAttempts: 5,
      lockMinutes: 15,
      sessionMinutes: 720,
      requirePin: false,
      forceChangeDays: 90,
    },
    ui: {
      lowBalanceAlert: 0,
      activityPageSize: 12,
    },
  };
}

function defaultMeta() {
  return {
    createdAt: nowIso(),
    updatedAt: nowIso(),
    deviceId: uid(),
    lastSyncAt: null,
    syncCursors: {},
    outbox: [],
    legacyMigrated: false,
    invoiceCounter: 1,
    syncMode: 'local',
  };
}

export function createDefaultState() {
  const state = {
    schemaVersion: CONFIG.SCHEMA_VERSION,
    settings: defaultSettings(),
    session: null,
    meta: defaultMeta(),
    ...emptyCollections(),
  };
  state.wallets = DEFAULT_WALLETS.map(w => makeWallet(w.name, w.type, w.id));
  state.categories = DEFAULT_CATEGORIES.map(name => makeCategory(name));
  state.services = DEFAULT_SERVICES.map(([name, price]) => makeService(name, price));
  return state;
}

function makeWallet(name, type = 'cashbox', id = uid()) {
  const at = nowIso();
  return {
    id, name, type,
    openingBalances: zero(),
    active: true,
    notes: '',
    createdAt: at, updatedAt: at, createdBy: 'system', createdByName: 'النظام',
    deletedAt: null,
  };
}
function makeCategory(name, id = uid()) {
  const at = nowIso();
  return { id, name, active: true, createdAt: at, updatedAt: at, createdBy: 'system', createdByName: 'النظام', deletedAt: null };
}
function makeService(name, price = 0, currency = 'YER', id = uid()) {
  const at = nowIso();
  return { id, name, price: num(price), currency, active: true, createdAt: at, updatedAt: at, createdBy: 'system', createdByName: 'النظام', deletedAt: null };
}

function mergeDeep(base, incoming) {
  if (Array.isArray(base)) return Array.isArray(incoming) ? incoming : base;
  if (base && typeof base === 'object') {
    const out = { ...base };
    if (incoming && typeof incoming === 'object') {
      for (const key of Object.keys(incoming)) {
        out[key] = key in base ? mergeDeep(base[key], incoming[key]) : incoming[key];
      }
    }
    return out;
  }
  return incoming === undefined ? base : incoming;
}

let state = createDefaultState();
let listeners = new Set();
let lastSaveError = null;
let actorProvider = () => state.session;

function normalizeState(raw) {
  const base = createDefaultState();
  const merged = mergeDeep(base, raw || {});
  merged.schemaVersion = CONFIG.SCHEMA_VERSION;
  merged.settings = mergeDeep(defaultSettings(), merged.settings);
  merged.meta = mergeDeep(defaultMeta(), merged.meta);
  for (const key of Object.keys(emptyCollections())) {
    if (!Array.isArray(merged[key])) merged[key] = [];
  }
  merged.wallets = merged.wallets.map(w => ({
    ...w,
    openingBalances: { ...zero(), ...(w.openingBalances || {}) },
    type: w.type || 'cashbox',
    active: w.active !== false,
    deletedAt: w.deletedAt || null,
  }));
  merged.customers = merged.customers.map(c => ({
    ...c,
    openingBalances: { ...zero(), ...(c.openingBalances || {}) },
    deletedAt: c.deletedAt || null,
  }));
  merged.suppliers = merged.suppliers.map(s => ({
    ...s,
    openingBalances: { ...zero(), ...(s.openingBalances || {}) },
    deletedAt: s.deletedAt || null,
  }));
  merged.workers = merged.workers.map(w => ({
    ...w,
    openingDue: round(num(w.openingDue), 2),
    openingBalance: round(num(w.openingBalance), 2),
    deletedAt: w.deletedAt || null,
  }));
  merged.users = merged.users.map(u => ({ ...u, permissions: Array.isArray(u.permissions) ? u.permissions : [] }));
  merged.audit = merged.audit.slice(-2500);
  merged.meta.outbox = Array.isArray(merged.meta.outbox) ? merged.meta.outbox : [];
  return merged;
}

function readStorage() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
    if (!raw) return null;
    return safeJsonParse(raw, null);
  } catch {
    return null;
  }
}

export function load() {
  const stored = readStorage();
  if (stored) {
    state = normalizeState(stored);
    ensureDefaults();
    return state;
  }
  state = createDefaultState();
  const legacy = migrateLegacyData(state);
  if (!legacy) ensureDefaults();
  save({ silent: true });
  return state;
}

export function ensureDefaults() {
  let changed = false;
  if (!state.wallets.length) {
    state.wallets = DEFAULT_WALLETS.map(w => makeWallet(w.name, w.type, w.id));
    changed = true;
  }
  const legacyCashNames = [
    'كاش', 'الصندوق النقدي', 'صندوق النقدية', 'صندوق النقدية (صندوق المركز)',
    'النقدية', 'cash', 'الصندوق', 'الصندوق النقدي الرئيسي', 'المركز',
  ];
  if (!state.wallets.some(w => !w.deletedAt && w.type === 'cashbox' && w.name === CASHBOX_NAME)) {
    const cashbox = state.wallets.find(w => !w.deletedAt && w.type === 'cashbox');
    if (cashbox && legacyCashNames.includes(String(cashbox.name || '').trim())) {
      cashbox.name = CASHBOX_NAME;
      changed = true;
    }
  }
  if (!state.wallets.some(w => !w.deletedAt && w.type === 'cashbox')) {
    state.wallets.unshift(makeWallet(CASHBOX_NAME, 'cashbox'));
    changed = true;
  }
  // A single manager custody account is always available for advances and
  // personal settlements, even on installations created before this update.
  if (!state.wallets.some(w => !w.deletedAt && w.type === 'custody')) {
    state.wallets.push(makeWallet(CUSTODY_NAME, 'custody'));
    changed = true;
  }
  // Rename legacy e-wallet names in place (same id) so balances, payments and
  // transfer history stay linked to the approved wallet names.
  for (const [legacyName, approvedName] of Object.entries(LEGACY_WALLET_RENAMES)) {
    const legacy = state.wallets.find(w => !w.deletedAt && (w.name === legacyName || w.provider === legacyName));
    if (!legacy) continue;
    const alreadyExists = state.wallets.some(w => !w.deletedAt && w.name === approvedName && w.id !== legacy.id);
    if (alreadyExists) continue;
    legacy.name = approvedName;
    legacy.provider = approvedName;
    legacy.type = 'ewallet';
    changed = true;
  }
  for (const name of E_WALLET_NAMES) {
    const existing = state.wallets.find(w => !w.deletedAt && (w.name === name || w.provider === name));
    if (!existing) {
      state.wallets.push(makeWallet(name, 'ewallet'));
      changed = true;
    } else if (existing.type !== 'ewallet' && existing.type !== 'cashbox' && existing.type !== 'custody') {
      existing.type = 'ewallet';
      changed = true;
    }
  }
  // Fresh ledgers begin at INV-04515. Ledgers that already contain invoices
  // keep their own sequence untouched.
  const invoiceStart = num(CONFIG.INVOICE_START_NUMBER) || 4515;
  if (!state.invoices.length && num(state.settings.invoice?.nextNumber) < invoiceStart) {
    state.settings.invoice = { ...(state.settings.invoice || {}), nextNumber: invoiceStart };
    changed = true;
  }
  if (!Array.isArray(state.settings.worker?.advanceReasons) || !state.settings.worker.advanceReasons.length) {
    state.settings.worker = { ...(state.settings.worker || {}), advanceReasons: [...DEFAULT_ADVANCE_REASONS] };
    changed = true;
  }
  const vouchers = state.settings.vouchers || {};
  const voucherDefaults = {
    receiptTypes: DEFAULT_VOUCHER_RECEIPT_TYPES,
    receiptNotes: DEFAULT_VOUCHER_RECEIPT_NOTES,
    supplierTypes: DEFAULT_VOUCHER_SUPPLIER_TYPES,
    supplierNotes: DEFAULT_VOUCHER_SUPPLIER_NOTES,
  };
  let vouchersChanged = false;
  const mergedVouchers = { ...vouchers };
  for (const [key, list] of Object.entries(voucherDefaults)) {
    if (!Array.isArray(mergedVouchers[key]) || !mergedVouchers[key].length) {
      mergedVouchers[key] = [...list];
      vouchersChanged = true;
    }
  }
  if (vouchersChanged) {
    state.settings.vouchers = mergedVouchers;
    changed = true;
  }
  const existingTemplates = state.settings.messages?.templates || {};
  const templatesVersion = Number(state.settings.messages?.templatesVersion) || 1;
  const mergedTemplates = { ...deepClone(DEFAULT_MESSAGE_TEMPLATES), ...existingTemplates };
  let templatesChanged = Object.keys(mergedTemplates).length !== Object.keys(existingTemplates).length;
  if (templatesVersion < MESSAGE_TEMPLATE_VERSION) {
    for (const [kind, template] of Object.entries(DEFAULT_MESSAGE_TEMPLATES)) {
      const current = existingTemplates[kind];
      const legacy = LEGACY_MESSAGE_TEMPLATES[kind];
      const untouched = current && legacy
        && String(current.sms || '') === String(legacy.sms || '')
        && String(current.whatsapp || '') === String(legacy.whatsapp || '');
      if (!current || untouched) {
        mergedTemplates[kind] = deepClone(template);
        templatesChanged = true;
      } else if (legacy && current.label === legacy.label && template.label !== legacy.label) {
        mergedTemplates[kind] = { ...current, label: template.label };
        templatesChanged = true;
      }
    }
  }
  if (templatesChanged || templatesVersion < MESSAGE_TEMPLATE_VERSION) {
    state.settings.messages = {
      ...(state.settings.messages || {}),
      templates: mergedTemplates,
      templatesVersion: MESSAGE_TEMPLATE_VERSION,
    };
    changed = true;
  }
  if (!state.categories.length) {
    state.categories = DEFAULT_CATEGORIES.map(name => makeCategory(name));
    changed = true;
  }
  if (!state.services.length) {
    state.services = DEFAULT_SERVICES.map(([name, price]) => makeService(name, price));
    changed = true;
  }
  for (const code of CURRENCIES) {
    if (state.settings.exchangeRates[code] == null) {
      state.settings.exchangeRates[code] = CONFIG.DEFAULT_RATES[code] || 1;
      changed = true;
    }
  }
  if (!state.settings.exchangeRates.YER) state.settings.exchangeRates.YER = 1;
  if (changed) save({ silent: true });
}

export function getState() { return state; }
export function getSettings() { return state.settings; }
function normalizeLogoSrc(value) {
  const logo = String(value || '').trim() || CONFIG.LOGO_URL;
  // Stored legacy defaults used a site-root path ("/icons/..."), which breaks
  // deployments under a sub-path (e.g. GitHub Pages). Keep external/data URLs
  // untouched but make internal asset paths relative.
  if (logo.startsWith('/') && !logo.startsWith('//')) return logo.replace(/^\/+/, '');
  return logo;
}
export function getCenter() {
  const center = state.settings.center;
  const logo = normalizeLogoSrc(center.logo);
  return logo === center.logo ? center : { ...center, logo };
}
export function getMeta() { return state.meta; }
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of listeners) {
    try { fn(state); } catch (err) { console.error(err); }
  }
}

export function setActorProvider(fn) { actorProvider = fn; }
export function currentActor() {
  const session = actorProvider?.() || state.session;
  if (!session) return { id: 'system', username: 'system', fullName: 'النظام' };
  return {
    id: session.userId || session.id || 'unknown',
    username: session.username || 'unknown',
    fullName: session.fullName || session.username || 'مستخدم',
  };
}

export function save({ silent = false } = {}) {
  state.meta.updatedAt = nowIso();
  let storageError = null;
  try {
    localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    storageError = err;
  }
  // Always mirror to IndexedDB, even if the small localStorage mirror failed.
  queueIdbSave(state);
  if (!storageError) {
    lastSaveError = null;
    if (!silent) emit();
    return { ok: true };
  }
  lastSaveError = storageError;
  const isQuota = storageError?.name === 'QuotaExceededError' || storageError?.code === 22 || /quota/i.test(String(storageError?.message || ''));
  const message = isQuota
    ? 'مساحة التخزين في المتصفح ممتلئة. تم الحفظ في IndexedDB، وصدّر نسخة احتياطية ثم احذف بيانات قديمة أو قلّل حجم الشعار.'
    : `تعذر حفظ البيانات: ${storageError?.message || storageError}`;
  if (!silent) emit();
  return { ok: false, error: message, quota: isQuota };
}

export function getLastSaveError() { return lastSaveError; }

export function commit(mutator, options = {}) {
  const result = mutator(state);
  const saved = save(options);
  return { result, ...saved };
}

export function getCollection(name, { includeDeleted = false } = {}) {
  const list = Array.isArray(state[name]) ? state[name] : [];
  return includeDeleted ? list : list.filter(x => !x.deletedAt);
}

export function findById(collection, id) {
  return (state[collection] || []).find(x => x.id === id && !x.deletedAt) || null;
}

export function findAnyById(collection, id) {
  return (state[collection] || []).find(x => x.id === id) || null;
}

export function byIdMap(collection) {
  return new Map(getCollection(collection).map(x => [x.id, x]));
}

export function markDirty(collection, id, op = 'upsert') {
  const table = TABLE_MAP[collection] || collection;
  const key = `${table}:${id || 'settings'}`;
  const existing = state.meta.outbox.find(x => x.key === key);
  const at = nowIso();
  if (existing) {
    existing.op = op;
    existing.updatedAt = at;
  } else {
    state.meta.outbox.push({ key, table, id: id || null, op, updatedAt: at });
  }
  if (state.meta.outbox.length > 4000) state.meta.outbox = state.meta.outbox.slice(-3000);
}

export const TABLE_MAP = {
  wallets: 'wallets',
  customers: 'customers',
  suppliers: 'suppliers',
  services: 'services',
  categories: 'expense_categories',
  invoices: 'invoices',
  payments: 'payments',
  expenses: 'expenses',
  supplierPayments: 'supplier_payments',
  workers: 'workers',
  advances: 'advances',
  salaries: 'salaries',
  attendance: 'worker_attendance',
  deductions: 'worker_deductions',
  transfers: 'wallet_transfers',
  audit: 'audit_logs',
  settings: 'settings',
};

export function insert(collection, record, { auditAction = 'create', silent = false } = {}) {
  const actor = currentActor();
  const at = nowIso();
  const row = {
    ...record,
    id: record.id || uid(),
    createdAt: record.createdAt || at,
    updatedAt: at,
    createdBy: record.createdBy || actor.id,
    createdByName: record.createdByName || actor.fullName,
    updatedBy: actor.id,
    updatedByName: actor.fullName,
    deletedAt: null,
  };
  state[collection].push(row);
  markDirty(collection, row.id, 'upsert');
  addAudit(auditAction, collection, row.id, record.auditDetails || '');
  if (!silent) save();
  return row;
}

export function update(collection, id, patch, { auditAction = 'update', silent = false } = {}) {
  const row = (state[collection] || []).find(x => x.id === id);
  if (!row) throw new Error('السجل غير موجود');
  const actor = currentActor();
  Object.assign(row, patch, {
    updatedAt: nowIso(),
    updatedBy: actor.id,
    updatedByName: actor.fullName,
  });
  markDirty(collection, id, 'upsert');
  addAudit(auditAction, collection, id, patch.auditDetails || '');
  if (!silent) save();
  return row;
}

export function remove(collection, id, { hard = false, auditAction = 'delete' } = {}) {
  const row = (state[collection] || []).find(x => x.id === id);
  if (!row) return false;
  if (hard) {
    state[collection] = state[collection].filter(x => x.id !== id);
  } else {
    row.deletedAt = nowIso();
    row.updatedAt = row.deletedAt;
    row.updatedBy = currentActor().id;
  }
  markDirty(collection, id, 'delete');
  addAudit(auditAction, collection, id, '');
  save();
  return true;
}

export function addAudit(action, entity, entityId, details = '') {
  const actor = currentActor();
  const entry = {
    id: uid(),
    at: nowIso(),
    userId: actor.id,
    username: actor.username,
    fullName: actor.fullName,
    action,
    entity,
    entityId: entityId || null,
    details: String(details || '').slice(0, 500),
  };
  state.audit.push(entry);
  if (state.audit.length > 2500) state.audit = state.audit.slice(-2500);
  // Queue the entry so it reaches Supabase along with the business data.
  markDirty('audit', entry.id, 'upsert');
}

export function markSettingsDirty() {
  markDirty('settings', 'settings', 'upsert');
}

export function updateSettings(patch, { audit = 'settings.update', silent = false } = {}) {
  state.settings = mergeDeep(state.settings, patch);
  state.settings.baseCurrency = 'YER';
  markSettingsDirty();
  addAudit(audit, 'settings', 'settings', '');
  if (!silent) save();
  return state.settings;
}

export function setSession(session) {
  state.session = session;
  save({ silent: true });
}
export function clearSession() {
  state.session = null;
  save({ silent: true });
}

export function sessionUser() {
  return state.session || null;
}

/* ───────────────────────────── MONEY ───────────────────────────── */

export function rateOf(currency) {
  if (currency === 'YER') return 1;
  const rate = num(state.settings.exchangeRates?.[currency]);
  return rate > 0 ? rate : 1;
}

export function convert(amount, fromCurrency, toCurrency, rateSnapshot = null) {
  if (fromCurrency === toCurrency) return num(amount);
  const fromRate = rateSnapshot != null ? num(rateSnapshot) : rateOf(fromCurrency);
  const toRate = rateOf(toCurrency);
  if (!fromRate || !toRate) return num(amount);
  return num(amount) * (fromRate / toRate);
}

export function toBase(amount, currency = 'YER', rateSnapshot = null) {
  return num(amount) * (rateSnapshot != null && num(rateSnapshot) > 0 ? num(rateSnapshot) : rateOf(currency));
}

export function fromBase(amountBase, currency = 'YER') {
  return num(amountBase) / rateOf(currency);
}

export function money(amount, currency = 'YER', { code = false, decimals = null } = {}) {
  const cur = CONFIG.CURRENCIES[currency] || CONFIG.CURRENCIES.YER;
  const d = decimals == null ? cur.decimals : decimals;
  const value = formatNumber(round(amount, Math.max(d, 2)), d);
  return `${value} ${code ? cur.code : cur.short}`;
}

export function moneyBase(amountBase) {
  return money(amountBase, 'YER', { decimals: 0 });
}

export function multiMoney(balances, { code = false, zeroText = '0' } = {}) {
  const parts = CURRENCIES
    .map(codeName => {
      const value = num(balances?.[codeName]);
      if (!value) return '';
      return money(value, codeName, { code });
    })
    .filter(Boolean);
  return parts.length ? parts.join(' · ') : zeroText;
}

export function balancesBase(balances) {
  return CURRENCIES.reduce((total, codeName) => total + toBase(balances?.[codeName], codeName), 0);
}

export function addBalance(target, currency, amount) {
  target[currency] = round(num(target[currency]) + num(amount), 4);
  return target;
}

/* ───────────────────────────── INVOICES ───────────────────────────── */

export function invoiceItemsTotal(items = []) {
  return round(items.reduce((total, item) => total + num(item.qty || 1) * num(item.price), 0), 2);
}

export function invoiceDiscountAmount(invoice) {
  const subtotal = num(invoice.subtotal != null ? invoice.subtotal : invoiceItemsTotal(invoice.items));
  const value = num(invoice.discountValue);
  if (invoice.discountType === 'percent') return round(subtotal * clamp(value, 0, 100) / 100, 2);
  return round(Math.min(subtotal, Math.max(0, value)), 2);
}

export function invoiceTotal(invoice) {
  if (!invoice) return 0;
  if (invoice.total != null && invoice.total !== '') return round(invoice.total, 2);
  return round(Math.max(0, invoiceItemsTotal(invoice.items) - invoiceDiscountAmount(invoice)), 2);
}

export function invoicePaid(invoiceId) {
  let paid = 0;
  for (const payment of getCollection('payments')) {
    if (payment.invoiceId === invoiceId) paid += num(payment.amount);
    for (const allocation of payment.allocations || []) {
      if (allocation.invoiceId === invoiceId) paid += num(allocation.amount);
    }
  }
  return round(paid, 2);
}

export function invoiceDue(invoice) {
  if (!invoice) return 0;
  return round(Math.max(0, invoiceTotal(invoice) - invoicePaid(invoice.id)), 2);
}

export function invoiceStatus(invoice) {
  if (invoice.cancelledAt || invoice.status === 'cancelled') return 'cancelled';
  const total = invoiceTotal(invoice);
  const paid = invoicePaid(invoice.id);
  if (paid >= total - 0.005 && total > 0) return 'paid';
  if (paid > 0) return 'partially_paid';
  return 'credit';
}

export function invoiceStatusLabel(status) {
  return {
    paid: 'مدفوعة', credit: 'آجلة', partially_paid: 'مدفوعة جزئياً', cancelled: 'ملغاة',
  }[status] || status;
}

export function invoiceStatusBadge(status) {
  const cls = status === 'paid' ? 'paid' : status === 'partially_paid' ? 'partial' : status === 'cancelled' ? 'unpaid' : 'credit';
  return `<span class="badge ${cls}">${invoiceStatusLabel(status)}</span>`;
}

export function activeInvoices() {
  return getCollection('invoices').filter(inv => !inv.cancelledAt);
}

export function openInvoicesForCustomer(customerId) {
  return activeInvoices()
    .filter(inv => inv.customerId === customerId)
    .map(inv => ({ invoice: inv, due: invoiceDue(inv), total: invoiceTotal(inv), paid: invoicePaid(inv.id) }))
    .filter(x => x.due > 0.005)
    .sort((a, b) => String(a.invoice.date).localeCompare(String(b.invoice.date)));
}

export function nextInvoiceNumber() {
  const prefix = state.settings.invoice?.prefix || 'INV-';
  const existing = new Set(getCollection('invoices', { includeDeleted: true }).map(i => String(i.number)));
  // A ledger without invoices starts at the configured first real number
  // (INV-04515); existing ledgers simply continue their own sequence.
  const floor = existing.size ? 1 : (num(CONFIG.INVOICE_START_NUMBER) || 4515);
  let n = Math.max(floor, num(state.settings.invoice?.nextNumber) || 1);
  while (existing.has(`${prefix}${String(n).padStart(5, '0')}`)) n += 1;
  state.settings.invoice.nextNumber = n + 1;
  markSettingsDirty();
  return `${prefix}${String(n).padStart(5, '0')}`;
}

export function peekInvoiceNumber() {
  const prefix = state.settings.invoice?.prefix || 'INV-';
  const hasInvoices = getCollection('invoices', { includeDeleted: true }).length > 0;
  const floor = hasInvoices ? 1 : (num(CONFIG.INVOICE_START_NUMBER) || 4515);
  const n = Math.max(floor, num(state.settings.invoice?.nextNumber) || 1);
  return `${prefix}${String(n).padStart(5, '0')}`;
}

/* ───────────────────────────── CUSTOMERS ───────────────────────────── */

export function customerInvoices(customerId, { includeCancelled = true } = {}) {
  return getCollection('invoices')
    .filter(inv => inv.customerId === customerId && (includeCancelled || !inv.cancelledAt))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export function customerPayments(customerId) {
  return getCollection('payments')
    .filter(p => p.customerId === customerId)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export function customerBalances(customerId) {
  const customer = findById('customers', customerId);
  const result = {
    opening: zero(), sales: zero(), paid: zero(), credit: zero(), due: zero(),
  };
  if (!customer) return result;
  result.opening = { ...zero(), ...(customer.openingBalances || {}) };
  for (const code of CURRENCIES) result.sales[code] = num(result.opening[code]);
  for (const inv of customerInvoices(customerId)) {
    if (inv.cancelledAt) continue;
    const code = inv.currency || 'YER';
    result.sales[code] = round(num(result.sales[code]) + invoiceTotal(inv), 2);
    result.paid[code] = round(num(result.paid[code]) + invoicePaid(inv.id), 2);
  }
  for (const payment of customerPayments(customerId)) {
    const code = payment.currency || 'YER';
    const unallocated = num(payment.unallocated);
    if (unallocated > 0.005) result.credit[code] = round(num(result.credit[code]) + unallocated, 2);
    // If an invoice is cancelled after being paid, the amount allocated to it
    // becomes a customer credit/advance instead of disappearing.
    for (const allocation of payment.allocations || []) {
      const invoice = (state.invoices || []).find(i => i.id === allocation.invoiceId);
      if (!invoice || !invoice.cancelledAt) continue;
      const invoiceRate = num(allocation.exchangeRate) || num(invoice.exchangeRate) || rateOf(allocation.invoiceCurrency || invoice.currency || 'YER');
      const paymentRate = num(payment.exchangeRate) || rateOf(code);
      const creditInPaymentCurrency = paymentRate > 0 ? num(allocation.amount) * invoiceRate / paymentRate : num(allocation.amount);
      result.credit[code] = round(num(result.credit[code]) + creditInPaymentCurrency, 2);
    }
  }
  for (const code of CURRENCIES) {
    result.due[code] = round(Math.max(0, num(result.sales[code]) - num(result.paid[code])), 2);
  }
  result.dueBase = balancesBase(result.due);
  result.creditBase = balancesBase(result.credit);
  result.netBase = round(result.dueBase - result.creditBase, 2);
  return result;
}

export function customerDueBase(customerId) {
  return customerBalances(customerId).dueBase;
}

export function totalCustomerDueBase() {
  return round(getCollection('customers').reduce((total, c) => total + customerBalances(c.id).dueBase, 0), 2);
}

export function totalCustomerCreditBase() {
  return round(getCollection('customers').reduce((total, c) => total + customerBalances(c.id).creditBase, 0), 2);
}

/* ───────────────────────────── SUPPLIERS ───────────────────────────── */

export function supplierExpenses(supplierId) {
  return getCollection('expenses')
    .filter(e => e.supplierId === supplierId)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export function supplierPayments(supplierId) {
  return getCollection('supplierPayments')
    .filter(p => p.supplierId === supplierId)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export function expensePaidBySupplierPayments(expenseId) {
  let paid = 0;
  for (const payment of getCollection('supplierPayments')) {
    for (const allocation of payment.allocations || []) {
      if (allocation.expenseId === expenseId) paid += num(allocation.amount);
    }
  }
  return round(paid, 2);
}

export function expenseDue(expense) {
  const already = num(expense.paidAmount) + expensePaidBySupplierPayments(expense.id);
  return round(Math.max(0, num(expense.amount) - already), 2);
}

export function supplierBalances(supplierId) {
  const supplier = findById('suppliers', supplierId);
  const result = { opening: zero(), purchases: zero(), paid: zero(), due: zero() };
  if (!supplier) return result;
  result.opening = { ...zero(), ...(supplier.openingBalances || {}) };
  for (const code of CURRENCIES) result.purchases[code] = num(result.opening[code]);
  for (const expense of supplierExpenses(supplierId)) {
    const code = expense.currency || 'YER';
    result.purchases[code] = round(num(result.purchases[code]) + num(expense.amount), 2);
    result.paid[code] = round(num(result.paid[code]) + num(expense.paidAmount) + expensePaidBySupplierPayments(expense.id), 2);
  }
  for (const code of CURRENCIES) {
    result.due[code] = round(Math.max(0, num(result.purchases[code]) - num(result.paid[code])), 2);
  }
  result.dueBase = balancesBase(result.due);
  return result;
}

export function totalSupplierDueBase() {
  return round(getCollection('suppliers').reduce((total, s) => total + supplierBalances(s.id).dueBase, 0), 2);
}

export function openExpensesForSupplier(supplierId) {
  return supplierExpenses(supplierId)
    .map(expense => ({ expense, due: expenseDue(expense) }))
    .filter(x => x.due > 0.005)
    .sort((a, b) => String(a.expense.date).localeCompare(String(b.expense.date)));
}

/* ───────────────────────────── WALLETS ───────────────────────────── */

export function walletBalances(walletId) {
  const wallet = findAnyById('wallets', walletId);
  const result = wallet ? { ...zero(), ...(wallet.openingBalances || {}) } : zero();
  if (!wallet) return result;
  for (const code of CURRENCIES) result[code] = num(result[code]);

  for (const payment of getCollection('payments')) {
    if (payment.walletId === walletId) addBalance(result, payment.currency || 'YER', payment.amount);
  }
  for (const expense of getCollection('expenses')) {
    if (expense.walletId === walletId) addBalance(result, expense.currency || 'YER', -num(expense.paidAmount));
  }
  for (const payment of getCollection('supplierPayments')) {
    if (payment.walletId === walletId) addBalance(result, payment.currency || 'YER', -num(payment.amount));
  }
  for (const advance of getCollection('advances')) {
    if (advance.walletId === walletId) addBalance(result, advance.currency || 'YER', -num(advance.amount));
  }
  for (const salary of getCollection('salaries')) {
    if (salary.walletId === walletId) addBalance(result, salary.currency || 'YER', -num(salary.amount));
  }
  for (const transfer of getCollection('transfers')) {
    if (transfer.fromWalletId === walletId) {
      addBalance(result, transfer.currency || 'YER', -num(transfer.amount));
      addBalance(result, transfer.feeCurrency || transfer.currency || 'YER', -num(transfer.fee));
    }
    if (transfer.toWalletId === walletId) addBalance(result, transfer.toCurrency || transfer.currency || 'YER', transfer.toAmount);
  }
  for (const code of CURRENCIES) result[code] = round(result[code], 4);
  result.base = balancesBase(result);
  return result;
}

export function walletBalance(walletId, currency = CONFIG.BASE_CURRENCY) {
  const code = currency || CONFIG.BASE_CURRENCY;
  return round(num(walletBalances(walletId)[code]), 4);
}

/**
 * Prevent overdrafts on cash boxes / wallets.
 * `addBack` lets an edit replace the record's previous outflow without
 * double-counting it (pass the old amount when editing the same wallet).
 */
export function assertWalletFunds(walletId, currency, amount, { addBack = 0 } = {}) {
  const needed = round(num(amount), 2);
  if (!walletId || needed <= 0) return;
  const code = currency || CONFIG.BASE_CURRENCY;
  const available = round(walletBalance(walletId, code) + num(addBack), 4);
  if (needed > available + 0.005) {
    throw new Error(
      `رصيد «${walletName(walletId)}» غير كافٍ بعملة ${code}. ` +
      `المتاح ${money(available, code)} والمطلوب ${money(needed, code)}.`
    );
  }
}

export function walletName(walletId, fallback = '') {
  const wallet = findAnyById('wallets', walletId);
  return wallet?.name || fallback || 'محفظة محذوفة';
}

export function walletTypeLabel(type) {
  return {
    cashbox: 'صندوق نقدي', bank: 'حساب بنكي', ewallet: 'محفظة إلكترونية', custody: 'عهدة مدير',
  }[type] || 'محفظة';
}

export function walletProvider(wallet) {
  return wallet?.provider || wallet?.name || '';
}

export function walletGroupLabel(type) {
  return { cashbox: 'الصندوق', custody: 'العهدة', ewallet: 'المحافظ الإلكترونية', bank: 'البنوك' }[type] || 'أخرى';
}

export function totalWalletBalances() {
  const total = zero();
  for (const wallet of getCollection('wallets')) {
    const balances = walletBalances(wallet.id);
    for (const code of CURRENCIES) total[code] = round(total[code] + balances[code], 4);
  }
  total.base = balancesBase(total);
  return total;
}

export function walletGroupBalances(type) {
  const total = zero();
  for (const wallet of getCollection('wallets').filter(w => w.type === type)) {
    const balances = walletBalances(wallet.id);
    for (const code of CURRENCIES) total[code] = round(total[code] + balances[code], 4);
  }
  total.base = balancesBase(total);
  return total;
}

export function cashBoxSummary() {
  const cashbox = walletGroupBalances('cashbox');
  const wallets = walletGroupBalances('ewallet');
  const custody = walletGroupBalances('custody');
  const total = totalWalletBalances();
  return { cashbox, wallets, custody, total };
}

export function invoiceTypeLabel(type) {
  const invoice = state.settings?.invoice || {};
  const labels = {
    wash: invoice.typeWash || 'فاتورة غسيل',
    purchase: invoice.typePurchase || 'فاتورة شراء من مورد',
    other: invoice.typeOther || 'فاتورة أخرى',
    service: 'فاتورة خدمة',
  };
  return labels[type] || 'فاتورة';
}

export function walletOutflows({ from = '', to = '', walletId = '', currency = '' } = {}) {
  const rows = [];
  const inRange = d => (!from || d >= from) && (!to || d <= to);
  const matches = (record) => (!walletId || record.walletId === walletId)
    && (!currency || (record.currency || 'YER') === currency);
  const push = (record, type, label, amount, extra = {}) => {
    if (!inRange(record.date) || !matches(record) || !(num(amount) > 0)) return;
    rows.push({
      date: record.date,
      type,
      label,
      amount: num(amount),
      currency: record.currency || 'YER',
      walletId: record.walletId,
      walletName: record.walletName || walletName(record.walletId),
      note: record.note || '',
      ...extra,
    });
  };
  for (const expense of getCollection('expenses')) {
    push(expense, 'مصروف', expense.item || expense.categoryName || 'مصروف', expense.paidAmount, { id: expense.id, ref: expense.categoryName || '' });
  }
  for (const payment of getCollection('supplierPayments')) {
    push(payment, 'سداد مورد', payment.supplierName || 'مورد', payment.amount, { id: payment.id, ref: payment.supplierName || '' });
  }
  for (const advance of getCollection('advances')) {
    push(advance, 'سحبة عامل', advance.workerName || 'عامل', advance.amount, { id: advance.id, ref: advance.reason || '' });
  }
  for (const salary of getCollection('salaries')) {
    push(salary, 'راتب', salary.workerName || 'عامل', salary.amount, { id: salary.id, ref: salary.month || '' });
  }
  for (const transfer of getCollection('transfers')) {
    if (!inRange(transfer.date)) continue;
    if (num(transfer.fee) > 0) {
      const feeCurrency = transfer.feeCurrency || transfer.currency || 'YER';
      if ((!walletId || transfer.fromWalletId === walletId) && (!currency || feeCurrency === currency)) {
        rows.push({
          date: transfer.date, type: 'رسوم تحويل', label: `تحويل إلى ${walletName(transfer.toWalletId)}`,
          amount: num(transfer.fee), currency: feeCurrency, walletId: transfer.fromWalletId,
          walletName: walletName(transfer.fromWalletId), note: transfer.note || '', id: transfer.id, ref: 'عمولة تحويل',
        });
      }
    }
  }
  return rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/**
 * Full account statement for one wallet / cash box / custody account.
 * Returns every money movement touching the wallet in the requested period so
 * transfers, collections and payouts all appear as evidence on both sides.
 */
export function walletStatement(walletId, { from = '', to = '' } = {}) {
  const wallet = findAnyById('wallets', walletId);
  const rows = [];
  const inRange = d => (!from || d >= from) && (!to || d <= to);
  const push = (record, type, label, debit, credit, extra = {}) => {
    if (!inRange(record.date)) return;
    const d = num(debit);
    const c = num(credit);
    if (d <= 0 && c <= 0) return;
    rows.push({
      date: record.date,
      type,
      label,
      debit: round(d, 2),
      credit: round(c, 2),
      currency: record.currency || extra.currency || 'YER',
      note: record.note || '',
      ...extra,
    });
  };
  const opening = { ...zero(), ...(wallet?.openingBalances || {}) };
  for (const code of CURRENCIES) {
    if (num(opening[code])) {
      rows.push({
        date: '', type: 'رصيد افتتاحي', label: wallet?.name || '', debit: round(num(opening[code]), 2),
        credit: 0, currency: code, note: 'رصيد ما قبل التشغيل', opening: true,
      });
    }
  }
  for (const payment of getCollection('payments')) {
    if (payment.walletId !== walletId) continue;
    push(payment, 'تحصيل عميل', `تحصيل من ${payment.customerName || 'عميل'}`, 0, payment.amount, { currency: payment.currency });
  }
  for (const expense of getCollection('expenses')) {
    if (expense.walletId !== walletId) continue;
    push(expense, 'مصروف', expense.item || expense.categoryName || 'مصروف', expense.paidAmount, 0, { currency: expense.currency });
  }
  for (const payment of getCollection('supplierPayments')) {
    if (payment.walletId !== walletId) continue;
    push(payment, 'سداد مورد', payment.supplierName || 'مورد', payment.amount, 0, { currency: payment.currency });
  }
  for (const advance of getCollection('advances')) {
    if (advance.walletId !== walletId) continue;
    push(advance, 'سحبة عامل', advance.workerName || 'عامل', advance.amount, 0, { currency: advance.currency });
  }
  for (const salary of getCollection('salaries')) {
    if (salary.walletId !== walletId) continue;
    push(salary, 'راتب', salary.workerName || 'عامل', salary.amount, 0, { currency: salary.currency });
  }
  for (const transfer of getCollection('transfers')) {
    if (transfer.fromWalletId === walletId) {
      push(transfer, 'تحويل صادر', `تحويل إلى ${walletName(transfer.toWalletId)}`, num(transfer.amount) + num(transfer.fee), 0, {
        currency: transfer.currency,
        note: transfer.fee ? `${transfer.note || ''} — عمولة ${money(transfer.fee, transfer.feeCurrency || transfer.currency)}`.trim() : transfer.note,
      });
    }
    if (transfer.toWalletId === walletId) {
      push(transfer, 'تحويل وارد', `تحويل من ${walletName(transfer.fromWalletId)}`, 0, transfer.toAmount, {
        currency: transfer.toCurrency || transfer.currency,
        note: transfer.note || '',
      });
    }
  }
  return rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

export function walletStatementTotals(rows) {
  const totals = { debit: zero(), credit: zero(), net: zero(), base: 0 };
  for (const row of rows) {
    addBalance(totals.debit, row.currency, row.debit);
    addBalance(totals.credit, row.currency, row.credit);
    addBalance(totals.net, row.currency, num(row.debit) - num(row.credit));
  }
  totals.base = balancesBase(totals.net);
  return totals;
}

export function operationNotifications(date = today(), limit = 8) {
  const out = [];
  const push = (record, type, icon, title, amount, currency) => {
    if (String(record.date || '').slice(0, 10) !== String(date).slice(0, 10)) return;
    out.push({
      id: record.id, type, icon, title, amount, currency: currency || record.currency || 'YER',
      at: record.createdAt || `${record.date}T12:00:00`,
      by: record.createdByName || record.createdBy || 'النظام',
    });
  };
  for (const row of getCollection('invoices')) push(row, 'فاتورة', '◇', `${invoiceTypeLabel(row.type)} ${row.number} — ${row.customerName || 'عميل'}`, invoiceTotal(row), row.currency);
  for (const row of getCollection('payments')) push(row, 'تحصيل', '↙', `تحصيل من ${row.customerName || 'عميل'}`, row.amount, row.currency);
  for (const row of getCollection('expenses')) push(row, 'مصروف', '↗', row.item || 'مصروف', row.paidAmount, row.currency);
  for (const row of getCollection('supplierPayments')) push(row, 'سداد مورد', '⇄', `سداد ${row.supplierName || 'مورد'}`, row.amount, row.currency);
  for (const row of getCollection('advances')) push(row, 'سحبة', '♙', `سحبة ${row.workerName || 'عامل'}`, row.amount, row.currency);
  for (const row of getCollection('salaries')) push(row, 'راتب', '▤', `راتب ${row.workerName || 'عامل'}`, row.amount, row.currency);
  for (const row of getCollection('transfers')) push(row, 'تحويل', '⇄', `تحويل ${walletName(row.fromWalletId)} → ${walletName(row.toWalletId)}`, row.amount, row.currency);
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
}

/* ───────────────────────────── WORKERS ───────────────────────────── */

export function workerAdvancesForMonth(workerId, month) {
  return getCollection('advances').filter(a => a.workerId === workerId && String(a.date || '').startsWith(month));
}

export function workerSalariesForMonth(workerId, month) {
  return getCollection('salaries').filter(s => s.workerId === workerId && String(s.month || s.date || '').startsWith(month));
}

export function daysInMonth(month) {
  const [year, mon] = String(month || '').split('-').map(Number);
  if (!year || !mon) return 30;
  return new Date(year, mon, 0).getDate();
}

export function workerAttendanceForMonth(workerId, month) {
  return getCollection('attendance')
    .filter(a => a.workerId === workerId && String(a.date || '').startsWith(String(month || '')))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

export function workerDeductionsForMonth(workerId, month) {
  return getCollection('deductions')
    .filter(d => d.workerId === workerId && String(d.date || '').startsWith(String(month || '')))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

export function workerPayroll(workerId, month) {
  const worker = findById('workers', workerId);
  if (!worker) {
    return {
      gross: 0, dailyWage: 0, days: 0, absenceDays: 0, workedDays: 0, earned: 0,
      advances: 0, deductions: 0, paid: 0, net: 0, remaining: 0, currency: 'YER',
    };
  }
  const currency = worker.currency || 'YER';
  const gross = num(worker.salary);
  const basis = num(state.settings.worker?.dailyWageBasis) || 30;
  const dailyWage = round(gross / basis, 2);
  const days = daysInMonth(month);
  const attendance = workerAttendanceForMonth(workerId, month);
  const absenceUnits = attendance.reduce((total, row) => {
    if (row.status === 'absent') return total + 1;
    if (row.status === 'half') return total + 0.5;
    return total;
  }, 0);
  const absenceDays = round(absenceUnits, 2);
  const workedDays = round(Math.max(0, days - absenceDays), 2);
  const absenceDeduction = round(absenceDays * dailyWage, 2);
  const earned = round(Math.max(0, gross - absenceDeduction), 2);
  const advances = round(workerAdvancesForMonth(workerId, month)
    .reduce((total, a) => total + convert(a.amount, a.currency || 'YER', currency, a.exchangeRate), 0), 2);
  const deductions = round(workerDeductionsForMonth(workerId, month)
    .reduce((total, d) => total + convert(d.amount, d.currency || 'YER', currency, d.exchangeRate), 0), 2);
  const paid = round(workerSalariesForMonth(workerId, month)
    .reduce((total, s) => total + convert(s.amount, s.currency || 'YER', currency, s.exchangeRate), 0), 2);
  const openingDue = round(num(worker.openingDue), 2);
  const net = round(Math.max(0, earned + openingDue - advances - deductions), 2);
  return {
    gross, dailyWage, days, absenceDays, workedDays, earned, absenceDeduction,
    openingDue,
    advances, deductions, paid, net, remaining: round(Math.max(0, net - paid), 2), currency,
  };
}

/* ───────────────────────────── CASH FLOW ───────────────────────────── */

export function cashMovement({ from = '', to = '' } = {}) {
  const result = {
    inflow: zero(), outflow: zero(), net: zero(), byWallet: new Map(),
    invoiceCollections: zero(), advances: zero(), otherIn: zero(),
    expenses: zero(), supplierPayments: zero(), workerAdvances: zero(), salaries: zero(),
    transfers: zero(),
  };
  const inRange = d => (!from || d >= from) && (!to || d <= to);
  const add = (target, currency, amount) => addBalance(target, currency || 'YER', amount);

  for (const payment of getCollection('payments')) {
    if (!inRange(payment.date)) continue;
    add(result.inflow, payment.currency, payment.amount);
    add(result.invoiceCollections, payment.currency, payment.amount);
    if (payment.walletId) {
      if (!result.byWallet.has(payment.walletId)) result.byWallet.set(payment.walletId, { in: zero(), out: zero() });
      add(result.byWallet.get(payment.walletId).in, payment.currency, payment.amount);
    }
  }
  for (const expense of getCollection('expenses')) {
    if (!inRange(expense.date)) continue;
    add(result.outflow, expense.currency, expense.paidAmount);
    add(result.expenses, expense.currency, expense.paidAmount);
    if (expense.walletId && num(expense.paidAmount)) {
      if (!result.byWallet.has(expense.walletId)) result.byWallet.set(expense.walletId, { in: zero(), out: zero() });
      add(result.byWallet.get(expense.walletId).out, expense.currency, expense.paidAmount);
    }
  }
  for (const payment of getCollection('supplierPayments')) {
    if (!inRange(payment.date)) continue;
    add(result.outflow, payment.currency, payment.amount);
    add(result.supplierPayments, payment.currency, payment.amount);
    if (payment.walletId) {
      if (!result.byWallet.has(payment.walletId)) result.byWallet.set(payment.walletId, { in: zero(), out: zero() });
      add(result.byWallet.get(payment.walletId).out, payment.currency, payment.amount);
    }
  }
  for (const advance of getCollection('advances')) {
    if (!inRange(advance.date)) continue;
    add(result.outflow, advance.currency, advance.amount);
    add(result.workerAdvances, advance.currency, advance.amount);
    if (advance.walletId) {
      if (!result.byWallet.has(advance.walletId)) result.byWallet.set(advance.walletId, { in: zero(), out: zero() });
      add(result.byWallet.get(advance.walletId).out, advance.currency, advance.amount);
    }
  }
  for (const salary of getCollection('salaries')) {
    if (!inRange(salary.date)) continue;
    add(result.outflow, salary.currency, salary.amount);
    add(result.salaries, salary.currency, salary.amount);
    if (salary.walletId) {
      if (!result.byWallet.has(salary.walletId)) result.byWallet.set(salary.walletId, { in: zero(), out: zero() });
      add(result.byWallet.get(salary.walletId).out, salary.currency, salary.amount);
    }
  }
  for (const transfer of getCollection('transfers')) {
    if (!inRange(transfer.date)) continue;
    if (transfer.fromWalletId) {
      if (!result.byWallet.has(transfer.fromWalletId)) result.byWallet.set(transfer.fromWalletId, { in: zero(), out: zero() });
      add(result.byWallet.get(transfer.fromWalletId).out, transfer.currency, num(transfer.amount) + num(transfer.fee));
      if (num(transfer.fee) > 0) {
        add(result.outflow, transfer.feeCurrency || transfer.currency, transfer.fee);
        add(result.transfers, transfer.feeCurrency || transfer.currency, transfer.fee);
      }
    }
    if (transfer.toWalletId) {
      if (!result.byWallet.has(transfer.toWalletId)) result.byWallet.set(transfer.toWalletId, { in: zero(), out: zero() });
      add(result.byWallet.get(transfer.toWalletId).in, transfer.toCurrency || transfer.currency, transfer.toAmount);
    }
  }
  for (const code of CURRENCIES) {
    result.net[code] = round(result.inflow[code] - result.outflow[code], 4);
  }
  result.inflowBase = balancesBase(result.inflow);
  result.outflowBase = balancesBase(result.outflow);
  result.netBase = round(result.inflowBase - result.outflowBase, 2);
  return result;
}

/* ───────────────────────────── LEGACY MIGRATION ───────────────────────────── */

function legacyWalletMap() {
  const map = new Map();
  map.set('نقدًا', 'cash');
  map.set('نقدا', 'cash');
  map.set('كاش', 'cash');
  map.set('آجل', 'credit');
  map.set('اجل', 'credit');
  for (const wallet of state.wallets) map.set(wallet.name, wallet.id);
  return map;
}

function ensureCustomerByName(name) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  let customer = getCollection('customers').find(c => c.name === clean);
  if (!customer) {
    customer = insert('customers', {
      name: clean, phone: '', address: '', notes: 'تم إنشاؤه تلقائياً من الدفتر القديم',
      openingBalances: zero(), active: true, auditDetails: 'ترحيل قديم',
    }, { silent: true, auditAction: 'migrate' });
  }
  return customer;
}

function ensureSupplierByName(name) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  let supplier = getCollection('suppliers').find(s => s.name === clean);
  if (!supplier) {
    supplier = insert('suppliers', {
      name: clean, phone: '', address: '', notes: 'تم إنشاؤه تلقائياً من الدفتر القديم',
      openingBalances: zero(), active: true, auditDetails: 'ترحيل قديم',
    }, { silent: true, auditAction: 'migrate' });
  }
  return supplier;
}

function ensureWorkerByName(name, salary = 0) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  let worker = getCollection('workers').find(w => w.name === clean);
  if (!worker) {
    worker = insert('workers', {
      name: clean, phone: '', salary: num(salary), currency: 'YER', joinDate: '', active: true,
      notes: 'تم إنشاؤه تلقائياً من الدفتر القديم', auditDetails: 'ترحيل قديم',
    }, { silent: true, auditAction: 'migrate' });
  }
  return worker;
}

function resolveLegacyWallet(method) {
  const m = String(method || '').trim();
  if (!m) return { walletId: 'cash', credit: false };
  if (m === 'آجل' || m === 'اجل') return { walletId: null, credit: true };
  const found = state.wallets.find(w => w.name === m && !w.deletedAt);
  if (found) return { walletId: found.id, credit: false };
  const cashbox = state.wallets.find(w => w.type === 'cashbox' && !w.deletedAt);
  return { walletId: cashbox?.id || state.wallets[0]?.id, credit: false };
}

function allocateLegacyPayment(payment) {
  let remaining = num(payment.amount);
  const open = openInvoicesForCustomer(payment.customerId);
  const allocations = [];
  for (const entry of open) {
    if (remaining <= 0.005) break;
    const amount = Math.min(remaining, entry.due);
    if (amount <= 0) continue;
    allocations.push({
      invoiceId: entry.invoice.id,
      invoiceNumber: entry.invoice.number,
      invoiceCurrency: entry.invoice.currency || 'YER',
      amount: round(amount, 2),
    });
    remaining = round(remaining - amount, 2);
  }
  payment.allocations = allocations;
  payment.unallocated = round(Math.max(0, remaining), 2);
  return payment;
}

function allocateLegacySupplierPayment(payment) {
  let remaining = num(payment.amount);
  const open = openExpensesForSupplier(payment.supplierId);
  const allocations = [];
  for (const entry of open) {
    if (remaining <= 0.005) break;
    const amount = Math.min(remaining, entry.due);
    if (amount <= 0) continue;
    allocations.push({
      expenseId: entry.expense.id,
      amount: round(amount, 2),
      expenseCurrency: entry.expense.currency || 'YER',
    });
    remaining = round(remaining - amount, 2);
  }
  payment.allocations = allocations;
  payment.unallocated = round(Math.max(0, remaining), 2);
  return payment;
}

function migrateLegacyData(targetState) {
  let legacy = null;
  try {
    const raw = localStorage.getItem(CONFIG.LEGACY_STORAGE_KEY);
    if (raw) legacy = safeJsonParse(raw, null);
  } catch { legacy = null; }
  if (!legacy || typeof legacy !== 'object') return false;
  if (targetState.meta?.legacyMigrated) return false;

  state = targetState;
  const legacyWallets = Array.isArray(legacy.wallets) ? legacy.wallets : [];
  const cashbox = state.wallets.find(w => w.type === 'cashbox');
  for (const name of legacyWallets) {
    const clean = String(name || '').trim();
    if (!clean) continue;
    if (['كاش', 'نقدًا', 'نقدا', 'cash'].includes(clean)) {
      if (cashbox) cashbox.name = clean;
      continue;
    }
    if (!state.wallets.some(w => w.name === clean)) {
      state.wallets.push(makeWallet(clean, 'ewallet'));
    }
  }
  if (Array.isArray(legacy.customers)) {
    legacy.customers.forEach(name => ensureCustomerByName(name));
  }
  if (Array.isArray(legacy.categories)) {
    for (const name of legacy.categories) {
      const clean = String(name || '').trim();
      if (clean && !state.categories.some(c => c.name === clean)) state.categories.push(makeCategory(clean));
    }
  }
  if (Array.isArray(legacy.workers)) {
    for (const worker of legacy.workers) {
      const name = typeof worker === 'string' ? worker : worker?.name;
      const salary = typeof worker === 'object' ? worker?.salary : 0;
      ensureWorkerByName(name, salary);
    }
  }

  const methodMap = legacyWalletMap();
  const legacyWalletId = method => {
    if (!method) return cashbox?.id;
    const m = String(method).trim();
    if (m === 'آجل' || m === 'اجل') return null;
    if (methodMap.has(m)) {
      const mapped = methodMap.get(m);
      if (mapped === 'cash') return cashbox?.id;
      if (mapped === 'credit') return null;
      return mapped;
    }
    return cashbox?.id;
  };

  const cars = Array.isArray(legacy.cars) ? legacy.cars : [];
  const sortedCars = [...cars].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  for (const car of sortedCars) {
    const customer = ensureCustomerByName(car.customer);
    const currency = 'YER';
    const amount = num(car.amount);
    const isCredit = car.method === 'آجل' || car.method === 'اجل' || !car.method;
    const walletId = isCredit ? null : legacyWalletId(car.method);
    const number = `${state.settings.invoice.prefix}${String(num(state.settings.invoice.nextNumber) || 1).padStart(5, '0')}`;
    state.settings.invoice.nextNumber = (num(state.settings.invoice.nextNumber) || 1) + 1;
    const invoice = insert('invoices', {
      number,
      date: parseDate(car.date) || today(),
      customerId: customer?.id || null,
      customerName: customer?.name || car.customer || 'عميل نقدي',
      vehicle: { plate: car.car || '', make: '', model: '', color: '', vin: '' },
      items: [{ id: uid(), serviceId: null, name: car.service || 'خدمة سيارة', qty: 1, price: amount, total: amount }],
      currency,
      exchangeRate: 1,
      subtotal: amount,
      discountType: 'amount',
      discountValue: 0,
      discountAmount: 0,
      total: amount,
      notes: 'تم ترحيلها من الدفتر القديم',
      status: isCredit ? 'credit' : 'paid',
      createdBy: 'legacy',
      createdByName: 'الدفتر القديم',
      auditDetails: 'ترحيل قديم',
    }, { silent: true, auditAction: 'migrate' });
    if (!isCredit && amount > 0) {
      insert('payments', {
        date: invoice.date,
        customerId: customer?.id || null,
        customerName: customer?.name || invoice.customerName,
        amount,
        currency,
        exchangeRate: 1,
        walletId: walletId || cashbox?.id,
        walletName: walletName(walletId || cashbox?.id, car.method),
        allocations: [{ invoiceId: invoice.id, invoiceNumber: invoice.number, invoiceCurrency: currency, amount }],
        unallocated: 0,
        note: 'تحصيل مرحّل من الدفتر القديم',
        createdBy: 'legacy',
        createdByName: 'الدفتر القديم',
        auditDetails: 'ترحيل قديم',
      }, { silent: true, auditAction: 'migrate' });
    }
  }

  const collections = Array.isArray(legacy.collections) ? legacy.collections : [];
  for (const collection of [...collections].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))) {
    const customer = ensureCustomerByName(collection.customer);
    if (!customer) continue;
    const walletId = legacyWalletId(collection.method) || cashbox?.id;
    const payment = {
      date: parseDate(collection.date) || today(),
      customerId: customer.id,
      customerName: customer.name,
      amount: num(collection.amount),
      currency: 'YER',
      exchangeRate: 1,
      walletId,
      walletName: walletName(walletId, collection.method),
      allocations: [],
      unallocated: 0,
      note: collection.note || 'تسديد مرحّل من الدفتر القديم',
      createdBy: 'legacy',
      createdByName: 'الدفتر القديم',
      auditDetails: 'ترحيل قديم',
    };
    allocateLegacyPayment(payment);
    insert('payments', payment, { silent: true, auditAction: 'migrate' });
  }

  const expenses = Array.isArray(legacy.expenses) ? legacy.expenses : [];
  for (const expense of expenses) {
    const supplier = ensureSupplierByName(expense.vendor);
    const walletId = legacyWalletId(expense.method) || cashbox?.id;
    const total = num(expense.amount);
    const isCredit = expense.method === 'آجل' || expense.method === 'اجل';
    const paid = isCredit ? clamp(num(expense.paidAmount), 0, total) : total;
    insert('expenses', {
      date: parseDate(expense.date) || today(),
      categoryId: null,
      categoryName: expense.category || 'أخرى',
      item: expense.item || 'مصروف',
      supplierId: supplier?.id || null,
      supplierName: supplier?.name || expense.vendor || '',
      amount: total,
      paidAmount: paid,
      currency: 'YER',
      exchangeRate: 1,
      walletId: paid > 0 ? walletId : null,
      walletName: paid > 0 ? walletName(walletId, expense.method) : '',
      notes: 'تم ترحيله من الدفتر القديم',
      createdBy: 'legacy',
      createdByName: 'الدفتر القديم',
      auditDetails: 'ترحيل قديم',
    }, { silent: true, auditAction: 'migrate' });
  }

  const supplierPayments = Array.isArray(legacy.supplierPayments) ? legacy.supplierPayments : [];
  for (const payment of [...supplierPayments].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))) {
    const supplier = ensureSupplierByName(payment.vendor);
    if (!supplier) continue;
    const walletId = legacyWalletId(payment.method) || cashbox?.id;
    const row = {
      date: parseDate(payment.date) || today(),
      supplierId: supplier.id,
      supplierName: supplier.name,
      amount: num(payment.amount),
      currency: 'YER',
      exchangeRate: 1,
      walletId,
      walletName: walletName(walletId, payment.method),
      allocations: [],
      unallocated: 0,
      note: payment.note || 'سداد مرحّل من الدفتر القديم',
      createdBy: 'legacy',
      createdByName: 'الدفتر القديم',
      auditDetails: 'ترحيل قديم',
    };
    allocateLegacySupplierPayment(row);
    insert('supplierPayments', row, { silent: true, auditAction: 'migrate' });
  }

  const draws = Array.isArray(legacy.draws) ? legacy.draws : [];
  for (const draw of draws) {
    const worker = ensureWorkerByName(draw.worker);
    if (!worker) continue;
    const walletId = legacyWalletId(draw.method) || cashbox?.id;
    insert('advances', {
      date: parseDate(draw.date) || today(),
      workerId: worker.id,
      workerName: worker.name,
      amount: num(draw.amount),
      currency: 'YER',
      exchangeRate: 1,
      walletId,
      walletName: walletName(walletId, draw.method),
      note: draw.note || 'سحبة مرحّلة من الدفتر القديم',
      createdBy: 'legacy',
      createdByName: 'الدفتر القديم',
      auditDetails: 'ترحيل قديم',
    }, { silent: true, auditAction: 'migrate' });
  }

  const salaries = Array.isArray(legacy.salaries) ? legacy.salaries : [];
  for (const salary of salaries) {
    const worker = ensureWorkerByName(salary.worker);
    if (!worker) continue;
    const walletId = legacyWalletId(salary.method) || cashbox?.id;
    const date = parseDate(salary.date) || today();
    insert('salaries', {
      date,
      month: date.slice(0, 7),
      workerId: worker.id,
      workerName: worker.name,
      gross: num(worker.salary),
      advancesTotal: 0,
      net: num(worker.salary),
      amount: num(salary.amount),
      currency: 'YER',
      exchangeRate: 1,
      walletId,
      walletName: walletName(walletId, salary.method),
      note: salary.note || 'راتب مرحّل من الدفتر القديم',
      createdBy: 'legacy',
      createdByName: 'الدفتر القديم',
      auditDetails: 'ترحيل قديم',
    }, { silent: true, auditAction: 'migrate' });
  }

  state.meta.legacyMigrated = true;
  state.meta.legacyMigratedAt = nowIso();
  addAudit('migrate', 'legacy', 'wash-ledger-v1', 'تم ترحيل بيانات الدفتر القديم');
  return true;
}

/* ───────────────────────────── BACKUP ───────────────────────────── */

export function exportBackup() {
  const clone = deepClone(state);
  delete clone.session;
  clone.exportedAt = nowIso();
  clone.exportedBy = currentActor().username;
  clone.app = CONFIG.APP_NAME;
  clone.backupVersion = 1;
  return clone;
}

export function validateBackup(data) {
  const errors = [];
  if (!data || typeof data !== 'object') return { ok: false, errors: ['الملف لا يحتوي على كائن JSON صالح.'] };
  if (!data.schemaVersion && !data.settings) errors.push('الملف لا يبدو نسخة احتياطية من هذا النظام (schemaVersion/settings مفقود).');
  if (data.schemaVersion && num(data.schemaVersion) > CONFIG.SCHEMA_VERSION) {
    errors.push(`إصدار النسخة (${data.schemaVersion}) أحدث من إصدار التطبيق (${CONFIG.SCHEMA_VERSION}).`);
  }
  const requiredArrays = ['wallets', 'customers', 'suppliers', 'services', 'categories', 'invoices', 'payments', 'expenses', 'supplierPayments', 'workers', 'advances', 'salaries', 'attendance', 'deductions'];
  for (const key of requiredArrays) {
    if (!Array.isArray(data[key])) errors.push(`الحقل "${key}" يجب أن يكون قائمة (array).`);
  }
  if (!data.settings || typeof data.settings !== 'object') errors.push('إعدادات النظام (settings) مفقودة أو غير صالحة.');
  if (data.settings?.center && typeof data.settings.center !== 'object') errors.push('بيانات المركز (settings.center) غير صالحة.');
  if (data.settings?.exchangeRates) {
    for (const code of CURRENCIES) {
      if (data.settings.exchangeRates[code] != null && num(data.settings.exchangeRates[code]) <= 0) {
        errors.push(`سعر الصرف للعملة ${code} يجب أن يكون أكبر من صفر.`);
      }
    }
  }
  if (Array.isArray(data.invoices)) {
    const seen = new Set();
    for (const inv of data.invoices) {
      if (!inv || typeof inv !== 'object') { errors.push('توجد فاتورة غير صالحة في الملف.'); break; }
      if (inv.id && seen.has(inv.id)) { errors.push(`معرّف فاتورة مكرر: ${inv.id}`); break; }
      if (inv.id) seen.add(inv.id);
      if (!Array.isArray(inv.items)) { errors.push(`الفاتورة ${inv.number || inv.id || ''} لا تحتوي على بنود صالحة.`); break; }
    }
  }
  if (Array.isArray(data.wallets)) {
    for (const wallet of data.wallets) {
      if (!wallet.id || !wallet.name) { errors.push('توجد محفظة بدون معرّف أو اسم.'); break; }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function restoreBackup(data) {
  const check = validateBackup(data);
  if (!check.ok) return { ok: false, errors: check.errors };
  const previousUsers = state.users;
  const previousSession = state.session;
  const restored = normalizeState(data);
  restored.session = previousSession;
  if (!restored.users.length && previousUsers.length) restored.users = previousUsers;
  if (!restored.users.some(u => u.role === 'admin' && !u.deletedAt)) {
    const admin = previousUsers.find(u => u.role === 'admin' && !u.deletedAt);
    if (admin) restored.users.push(admin);
  }
  state = restored;
  ensureDefaults();
  addAudit('restore', 'backup', 'json', 'تمت استعادة نسخة احتياطية');
  const result = save();
  return { ok: result.ok, error: result.error, errors: result.ok ? [] : [result.error] };
}

export function resetAllData({ keepUsers = true } = {}) {
  const users = keepUsers ? state.users : [];
  const session = state.session;
  state = createDefaultState();
  state.users = users;
  state.session = session;
  ensureDefaults();
  save();
}

export function migrateLegacyNow() {
  const ok = migrateLegacyData(state);
  if (ok) save();
  return ok;
}

export function storageInfo() {
  let bytes = 0;
  try { bytes = new Blob([localStorage.getItem(CONFIG.STORAGE_KEY) || '']).size; } catch { bytes = 0; }
  return { bytes, kb: Math.round(bytes / 1024), mb: round(bytes / 1024 / 1024, 2), lastError: lastSaveError?.message || null };
}
