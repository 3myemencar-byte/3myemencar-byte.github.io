import { CONFIG, isSupabaseConfigured } from '../config.js';
import {
  getState, getCollection, getSettings, save, nowIso, markDirty, TABLE_MAP,
  exportBackup,
} from './db.js';
import { getSupabaseClient, currentUser } from './auth.js';
import { deepClone } from './utils.js';

const TABLES = [
  'wallets', 'customers', 'suppliers', 'services', 'expense_categories',
  'invoices', 'payments', 'expenses', 'supplier_payments', 'workers',
  'advances', 'salaries', 'worker_attendance', 'worker_deductions',
  'wallet_transfers', 'audit_logs', 'settings',
];

const LOCAL_COLLECTION = {
  wallets: 'wallets',
  customers: 'customers',
  suppliers: 'suppliers',
  services: 'services',
  expense_categories: 'categories',
  invoices: 'invoices',
  payments: 'payments',
  expenses: 'expenses',
  supplier_payments: 'supplierPayments',
  workers: 'workers',
  advances: 'advances',
  salaries: 'salaries',
  worker_attendance: 'attendance',
  worker_deductions: 'deductions',
  wallet_transfers: 'transfers',
  audit_logs: 'audit',
  settings: 'settings',
};

let interval = null;
let running = false;
let realtimeChannel = null;
let status = { state: 'idle', message: 'لم تتم المزامنة بعد', at: null };
let listeners = new Set();
let listenersBound = false;

export function onSyncStatus(fn) {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}
function setStatus(next) {
  status = { ...status, ...next, at: nowIso() };
  for (const fn of listeners) {
    try { fn(status); } catch (err) { console.error(err); }
  }
}
export function getSyncStatus() { return status; }

function commonOut(record) {
  return {
    id: record.id,
    created_at: record.createdAt || nowIso(),
    updated_at: record.updatedAt || nowIso(),
    // The cloud columns are uuid, while seeded and migrated local rows use
    // labels such as "system" / "legacy". Never send those as a uuid.
    created_by: uuidOrNull(record.createdBy),
    created_by_name: record.createdByName || null,
    deleted_at: record.deletedAt || null,
  };
}
function commonIn(row) {
  return {
    id: row.id,
    createdAt: row.created_at || row.createdAt || null,
    updatedAt: row.updated_at || row.updatedAt || null,
    createdBy: row.created_by || row.createdBy || 'cloud',
    createdByName: row.created_by_name || row.createdByName || 'السحابة',
    deletedAt: row.deleted_at || row.deletedAt || null,
  };
}

function uuidOrNull(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''))
    ? value : null;
}

function toRemote(table, record) {
  if (table === 'settings') {
    return { id: 'settings', data: record, updated_at: nowIso() };
  }
  const base = commonOut(record);
  switch (table) {
    case 'wallets':
      return { ...base, name: record.name, type: record.type || 'cashbox', provider: record.provider || record.name || '', opening_balances: record.openingBalances || {}, active: record.active !== false, notes: record.notes || '' };
    case 'customers':
      return { ...base, name: record.name, phone: record.phone || '', address: record.address || '', notes: record.notes || '', opening_balances: record.openingBalances || {}, active: record.active !== false };
    case 'suppliers':
      return { ...base, name: record.name, phone: record.phone || '', address: record.address || '', notes: record.notes || '', opening_balances: record.openingBalances || {}, active: record.active !== false };
    case 'services':
      return { ...base, name: record.name, price: Number(record.price) || 0, currency: record.currency || 'YER', active: record.active !== false };
    case 'expense_categories':
      return { ...base, name: record.name, active: record.active !== false };
    case 'invoices':
      return {
        ...base, number: record.number, date: record.date, customer_id: record.customerId || null,
        customer_name: record.customerName || '', vehicle: record.vehicle || {}, items: record.items || [],
        currency: record.currency || 'YER', exchange_rate: Number(record.exchangeRate) || 1,
        subtotal: Number(record.subtotal) || 0, discount_type: record.discountType || 'amount',
        discount_value: Number(record.discountValue) || 0, discount_amount: Number(record.discountAmount) || 0,
        total: Number(record.total) || 0, notes: record.notes || '', status: record.status || 'credit',
        type: record.type || 'service',
        cancelled_at: record.cancelledAt || null, cancelled_by: uuidOrNull(record.cancelledBy),
        cancellation_reason: record.cancellationReason || '',
      };
    case 'payments':
      return {
        ...base, date: record.date, customer_id: record.customerId || null, customer_name: record.customerName || '',
        amount: Number(record.amount) || 0, currency: record.currency || 'YER', exchange_rate: Number(record.exchangeRate) || 1,
        wallet_id: record.walletId || null, wallet_name: record.walletName || '',
        allocations: record.allocations || [], unallocated: Number(record.unallocated) || 0, note: record.note || '',
      };
    case 'expenses':
      return {
        ...base, date: record.date, category_id: record.categoryId || null, category_name: record.categoryName || '',
        item: record.item || '', supplier_id: record.supplierId || null, supplier_name: record.supplierName || '',
        amount: Number(record.amount) || 0, paid_amount: Number(record.paidAmount) || 0,
        currency: record.currency || 'YER', exchange_rate: Number(record.exchangeRate) || 1,
        wallet_id: record.walletId || null, wallet_name: record.walletName || '',
        due_date: record.dueDate || null, notes: record.notes || '',
      };
    case 'supplier_payments':
      return {
        ...base, date: record.date, supplier_id: record.supplierId || null, supplier_name: record.supplierName || '',
        amount: Number(record.amount) || 0, currency: record.currency || 'YER', exchange_rate: Number(record.exchangeRate) || 1,
        wallet_id: record.walletId || null, wallet_name: record.walletName || '',
        allocations: record.allocations || [], unallocated: Number(record.unallocated) || 0, note: record.note || '',
      };
    case 'workers':
      return { ...base, name: record.name, phone: record.phone || '', role: record.role || '', salary: Number(record.salary) || 0, currency: record.currency || 'YER', join_date: record.joinDate || null, active: record.active !== false, notes: record.notes || '' };
    case 'advances':
      return {
        ...base, date: record.date, worker_id: record.workerId || null, worker_name: record.workerName || '',
        amount: Number(record.amount) || 0, currency: record.currency || 'YER', exchange_rate: Number(record.exchangeRate) || 1,
        wallet_id: record.walletId || null, wallet_name: record.walletName || '', reason: record.reason || '', note: record.note || '',
      };
    case 'salaries':
      return {
        ...base, date: record.date, month: record.month || '', worker_id: record.workerId || null, worker_name: record.workerName || '',
        gross: Number(record.gross) || 0, daily_wage: Number(record.dailyWage) || 0, absence_days: Number(record.absenceDays) || 0,
        earned: Number(record.earned) || 0, advances_total: Number(record.advancesTotal) || 0,
        deductions_total: Number(record.deductionsTotal) || 0, net: Number(record.net) || 0,
        amount: Number(record.amount) || 0, currency: record.currency || 'YER', exchange_rate: Number(record.exchangeRate) || 1,
        wallet_id: record.walletId || null, wallet_name: record.walletName || '', note: record.note || '',
      };
    case 'worker_attendance':
      return {
        ...base, date: record.date, worker_id: record.workerId || null, worker_name: record.workerName || '',
        status: record.status || 'present', note: record.note || '',
      };
    case 'worker_deductions':
      return {
        ...base, date: record.date, worker_id: record.workerId || null, worker_name: record.workerName || '',
        amount: Number(record.amount) || 0, currency: record.currency || 'YER', exchange_rate: Number(record.exchangeRate) || 1,
        reason: record.reason || '', note: record.note || '',
      };
    case 'wallet_transfers':
      return {
        ...base, date: record.date, from_wallet_id: record.fromWalletId || null, to_wallet_id: record.toWalletId || null,
        amount: Number(record.amount) || 0, currency: record.currency || 'YER',
        fee: Number(record.fee) || 0, fee_currency: record.feeCurrency || record.currency || 'YER',
        to_currency: record.toCurrency || record.currency || 'YER', to_amount: Number(record.toAmount) || 0,
        note: record.note || '',
      };
    case 'audit_logs':
      return {
        id: record.id,
        at: record.at || record.createdAt || nowIso(),
        action: record.action || '',
        entity: record.entity || '',
        entity_id: record.entityId || null,
        details: record.details || '',
        user_id: uuidOrNull(record.userId),
        user_name: record.fullName || record.username || null,
        created_at: record.createdAt || record.at || nowIso(),
        updated_at: record.updatedAt || record.at || nowIso(),
        deleted_at: record.deletedAt || null,
      };
    default:
      return base;
  }
}

function fromRemote(table, row) {
  if (table === 'settings') return { settings: row.data || {} };
  const base = commonIn(row);
  switch (table) {
    case 'wallets':
      return { ...base, name: row.name, type: row.type || 'cashbox', provider: row.provider || row.name || '', openingBalances: row.opening_balances || {}, active: row.active !== false, notes: row.notes || '' };
    case 'customers':
      return { ...base, name: row.name, phone: row.phone || '', address: row.address || '', notes: row.notes || '', openingBalances: row.opening_balances || {}, active: row.active !== false };
    case 'suppliers':
      return { ...base, name: row.name, phone: row.phone || '', address: row.address || '', notes: row.notes || '', openingBalances: row.opening_balances || {}, active: row.active !== false };
    case 'services':
      return { ...base, name: row.name, price: Number(row.price) || 0, currency: row.currency || 'YER', active: row.active !== false };
    case 'expense_categories':
      return { ...base, name: row.name, active: row.active !== false };
    case 'invoices':
      return {
        ...base, number: row.number, date: row.date, customerId: row.customer_id || null,
        customerName: row.customer_name || '', vehicle: row.vehicle || {}, items: row.items || [],
        currency: row.currency || 'YER', exchangeRate: Number(row.exchange_rate) || 1,
        subtotal: Number(row.subtotal) || 0, discountType: row.discount_type || 'amount',
        discountValue: Number(row.discount_value) || 0, discountAmount: Number(row.discount_amount) || 0,
        total: Number(row.total) || 0, notes: row.notes || '', status: row.status || 'credit',
        type: row.type || 'service',
        cancelledAt: row.cancelled_at || null, cancelledBy: row.cancelled_by || null,
        cancellationReason: row.cancellation_reason || '',
      };
    case 'payments':
      return {
        ...base, date: row.date, customerId: row.customer_id || null, customerName: row.customer_name || '',
        amount: Number(row.amount) || 0, currency: row.currency || 'YER', exchangeRate: Number(row.exchange_rate) || 1,
        walletId: row.wallet_id || null, walletName: row.wallet_name || '',
        allocations: row.allocations || [], unallocated: Number(row.unallocated) || 0, note: row.note || '',
      };
    case 'expenses':
      return {
        ...base, date: row.date, categoryId: row.category_id || null, categoryName: row.category_name || '',
        item: row.item || '', supplierId: row.supplier_id || null, supplierName: row.supplier_name || '',
        amount: Number(row.amount) || 0, paidAmount: Number(row.paid_amount) || 0,
        currency: row.currency || 'YER', exchangeRate: Number(row.exchange_rate) || 1,
        walletId: row.wallet_id || null, walletName: row.wallet_name || '',
        dueDate: row.due_date || null, notes: row.notes || '',
      };
    case 'supplier_payments':
      return {
        ...base, date: row.date, supplierId: row.supplier_id || null, supplierName: row.supplier_name || '',
        amount: Number(row.amount) || 0, currency: row.currency || 'YER', exchangeRate: Number(row.exchange_rate) || 1,
        walletId: row.wallet_id || null, walletName: row.wallet_name || '',
        allocations: row.allocations || [], unallocated: Number(row.unallocated) || 0, note: row.note || '',
      };
    case 'workers':
      return { ...base, name: row.name, phone: row.phone || '', role: row.role || '', salary: Number(row.salary) || 0, currency: row.currency || 'YER', joinDate: row.join_date || '', active: row.active !== false, notes: row.notes || '' };
    case 'advances':
      return {
        ...base, date: row.date, workerId: row.worker_id || null, workerName: row.worker_name || '',
        amount: Number(row.amount) || 0, currency: row.currency || 'YER', exchangeRate: Number(row.exchange_rate) || 1,
        walletId: row.wallet_id || null, walletName: row.wallet_name || '', reason: row.reason || '', note: row.note || '',
      };
    case 'salaries':
      return {
        ...base, date: row.date, month: row.month || '', workerId: row.worker_id || null, workerName: row.worker_name || '',
        gross: Number(row.gross) || 0, dailyWage: Number(row.daily_wage) || 0, absenceDays: Number(row.absence_days) || 0,
        earned: Number(row.earned) || 0, advancesTotal: Number(row.advances_total) || 0,
        deductionsTotal: Number(row.deductions_total) || 0, net: Number(row.net) || 0,
        amount: Number(row.amount) || 0, currency: row.currency || 'YER', exchangeRate: Number(row.exchange_rate) || 1,
        walletId: row.wallet_id || null, walletName: row.wallet_name || '', note: row.note || '',
      };
    case 'worker_attendance':
      return {
        ...base, date: row.date, workerId: row.worker_id || null, workerName: row.worker_name || '',
        status: row.status || 'present', note: row.note || '',
      };
    case 'worker_deductions':
      return {
        ...base, date: row.date, workerId: row.worker_id || null, workerName: row.worker_name || '',
        amount: Number(row.amount) || 0, currency: row.currency || 'YER', exchangeRate: Number(row.exchange_rate) || 1,
        reason: row.reason || '', note: row.note || '',
      };
    case 'wallet_transfers':
      return {
        ...base, date: row.date, fromWalletId: row.from_wallet_id || null, toWalletId: row.to_wallet_id || null,
        amount: Number(row.amount) || 0, currency: row.currency || 'YER',
        fee: Number(row.fee) || 0, feeCurrency: row.fee_currency || row.currency || 'YER',
        toCurrency: row.to_currency || row.currency || 'YER', toAmount: Number(row.to_amount) || 0,
        note: row.note || '',
      };
    case 'audit_logs':
      return {
        id: row.id,
        at: row.at || row.created_at || null,
        userId: row.user_id || null,
        username: row.user_name || '',
        fullName: row.user_name || '',
        action: row.action || '',
        entity: row.entity || '',
        entityId: row.entity_id || null,
        details: row.details || '',
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || row.at || row.created_at || null,
        deletedAt: row.deleted_at || null,
      };
    default:
      return base;
  }
}

function pendingKeys() {
  return new Set(getState().meta.outbox.map(x => x.key));
}

async function pushOutbox(client) {
  const state = getState();
  const outbox = [...state.meta.outbox];
  if (!outbox.length) return { pushed: 0 };
  let pushed = 0;
  for (const item of outbox) {
    try {
      if (item.table === 'settings') {
        const payload = toRemote('settings', getSettings());
        const { error } = await client.from('settings').upsert(payload, { onConflict: 'id' });
        if (error) throw error;
      } else {
        const collection = LOCAL_COLLECTION[item.table];
        const record = (state[collection] || []).find(x => x.id === item.id);
        if (!record) continue;
        const payload = toRemote(item.table, record);
        const { error } = await client.from(item.table).upsert(payload, { onConflict: 'id' });
        if (error) throw error;
      }
      state.meta.outbox = state.meta.outbox.filter(x => x.key !== item.key);
      pushed += 1;
    } catch (err) {
      console.warn(`Sync push failed for ${item.key}:`, err?.message || err);
      throw err;
    }
  }
  save({ silent: true });
  return { pushed };
}

async function pullTable(client, table) {
  const state = getState();
  const cursor = state.meta.syncCursors?.[table] || '1970-01-01T00:00:00.000Z';
  let from = 0;
  const pageSize = 1000;
  let maxUpdated = cursor;
  let pulled = 0;
  const pending = pendingKeys();
  while (true) {
    let query = client.from(table).select('*').order('updated_at', { ascending: true }).range(from, from + pageSize - 1);
    if (cursor) query = query.gt('updated_at', cursor);
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) break;
    for (const row of data) {
      const mapped = fromRemote(table, row);
      if (table === 'settings') {
        if (mapped.settings && (!state.meta.syncCursors?.settings || row.updated_at >= (state.meta.syncCursors?.settings || ''))) {
          state.settings = { ...state.settings, ...mapped.settings };
        }
      } else {
        const collection = LOCAL_COLLECTION[table];
        const list = state[collection] || (state[collection] = []);
        const index = list.findIndex(x => x.id === mapped.id);
        const key = `${table}:${mapped.id}`;
        if (pending.has(key)) continue;
        if (index === -1) {
          list.push(mapped);
        } else {
          const localTime = String(list[index].updatedAt || '');
          const remoteTime = String(mapped.updatedAt || '');
          if (remoteTime >= localTime) list[index] = { ...list[index], ...mapped };
        }
      }
      if (row.updated_at && row.updated_at > maxUpdated) maxUpdated = row.updated_at;
      pulled += 1;
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }
  state.meta.syncCursors = { ...(state.meta.syncCursors || {}), [table]: maxUpdated };
  return pulled;
}

export async function syncNow({ pushAll = false, silent = false } = {}) {
  if (!isSupabaseConfigured()) {
    setStatus({ state: 'local', message: 'وضع محلي — أضف مفاتيح Supabase للمزامنة' });
    return { ok: false, reason: 'not-configured' };
  }
  if (!navigator.onLine) {
    setStatus({ state: 'offline', message: 'دون اتصال — سيتم المزامنة عند عودة الشبكة' });
    return { ok: false, reason: 'offline' };
  }
  if (running) return { ok: false, reason: 'busy' };
  const user = currentUser();
  if (!user) return { ok: false, reason: 'not-authenticated' };
  const client = getSupabaseClient();
  if (!client) {
    setStatus({ state: 'error', message: 'عميل Supabase غير متاح' });
    return { ok: false, reason: 'no-client' };
  }
  running = true;
  setStatus({ state: 'syncing', message: 'جارٍ المزامنة...' });
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session) {
      setStatus({ state: 'offline', message: 'جلسة السحابة غير متاحة — وضع محلي' });
      return { ok: false, reason: 'no-session' };
    }
    if (pushAll) {
      const state = getState();
      for (const table of TABLES) {
        if (table === 'settings') {
          markDirty('settings', 'settings', 'upsert');
          continue;
        }
        const collection = LOCAL_COLLECTION[table];
        for (const record of state[collection] || []) markDirty(collection, record.id, 'upsert');
      }
      save({ silent: true });
    }
    let pushed = 0;
    let pulled = 0;
    const errors = [];
    try {
      const result = await pushOutbox(client);
      pushed = result.pushed;
    } catch (err) {
      errors.push(`رفع: ${err?.message || err}`);
    }
    for (const table of TABLES) {
      try {
        pulled += await pullTable(client, table);
      } catch (err) {
        errors.push(`${table}: ${err?.message || err}`);
      }
    }
    getState().meta.lastSyncAt = nowIso();
    getState().meta.syncMode = errors.length ? 'partial' : 'cloud';
    save({ silent: true });
    if (errors.length) {
      setStatus({ state: 'error', message: `تمت المزامنة جزئياً: ${errors[0]}` });
      return { ok: false, errors, pushed, pulled };
    }
    setStatus({ state: 'synced', message: `تمت المزامنة (${pushed} رفع، ${pulled} تحديث)` });
    if (!silent) {
      // Pages subscribe to store changes; trigger a lightweight re-render.
      document.dispatchEvent(new CustomEvent('3m:sync-complete'));
    }
    return { ok: true, pushed, pulled };
  } catch (err) {
    setStatus({ state: 'error', message: err?.message || 'فشلت المزامنة' });
    return { ok: false, reason: 'error', error: err };
  } finally {
    running = false;
  }
}

function bindListeners() {
  if (listenersBound) return;
  listenersBound = true;
  window.addEventListener('online', () => {
    setStatus({ state: 'syncing', message: 'عاد الاتصال — جارٍ المزامنة...' });
    syncNow({ silent: true });
  });
  window.addEventListener('offline', () => {
    setStatus({ state: 'offline', message: 'دون اتصال — البيانات محفوظة محلياً' });
  });
}

export function startSync() {
  if (!isSupabaseConfigured()) {
    setStatus({ state: 'local', message: 'وضع محلي — البيانات محفوظة على هذا الجهاز' });
    return;
  }
  bindListeners();
  if (interval) clearInterval(interval);
  interval = setInterval(() => {
    syncNow({ silent: true });
    maybePeriodicCloudBackup();
  }, CONFIG.SYNC_INTERVAL_MS);
  const client = getSupabaseClient();
  if (client && !realtimeChannel) {
    try {
      let channel = client.channel('3m-yemen-realtime');
      for (const table of TABLES) {
        channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
          syncNow({ silent: true });
        });
      }
      realtimeChannel = channel.subscribe();
    } catch (err) { console.warn('Realtime subscription failed:', err); }
  }
  syncNow({ silent: true });
  maybePeriodicCloudBackup();
}

/**
 * Ask the cloud for a central invoice number so two devices never collide.
 * Falls back to the local sequence when offline or not configured.
 */
export async function reserveInvoiceNumber(fallback) {
  if (!isSupabaseConfigured() || !navigator.onLine) return fallback;
  try {
    const client = getSupabaseClient();
    if (!client) return fallback;
    const { data, error } = await client.rpc('next_invoice_number');
    if (error || !data) return fallback;
    return String(data);
  } catch (err) {
    console.warn('Central invoice number unavailable:', err);
    return fallback;
  }
}

/**
 * Upload a full JSON snapshot to Supabase Storage (bucket: backups).
 * Called manually from Settings and automatically on the configured interval.
 * The bucket must exist in the Supabase project; see SUPABASE_SETUP.md.
 */
export async function backupToCloud() {
  if (!isSupabaseConfigured()) {
    return { ok: false, reason: 'not-configured', message: 'Supabase غير مهيأ.' };
  }
  if (!navigator.onLine) return { ok: false, reason: 'offline', message: 'لا يوجد اتصال بالإنترنت.' };
  const client = getSupabaseClient();
  if (!client) return { ok: false, reason: 'no-client', message: 'عميل Supabase غير متاح.' };
  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session) {
      return { ok: false, reason: 'no-session', message: 'سجّل الدخول السحابي أولاً لرفع النسخة.' };
    }
    const snapshot = exportBackup();
    const blob = new Blob([JSON.stringify(snapshot)], { type: 'application/json' });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = `3m-backup-${stamp}.json`;
    const { error } = await client.storage.from('backups').upload(path, blob, { contentType: 'application/json', upsert: false });
    if (error) throw error;
    getState().meta.lastCloudBackupAt = nowIso();
    save({ silent: true });
    return { ok: true, path, at: nowIso() };
  } catch (err) {
    return { ok: false, reason: 'error', message: err?.message || 'تعذر رفع النسخة السحابية.' };
  }
}

function maybePeriodicCloudBackup() {
  const backup = getSettings().backup || {};
  if (backup.cloudEnabled === false) return;
  const hours = Math.max(1, Number(backup.cloudIntervalHours) || 24);
  const last = Date.parse(getState().meta.lastCloudBackupAt || '');
  if (last && Date.now() - last < hours * 3600000) return;
  backupToCloud().catch(() => {});
}

export function stopSync() {
  if (interval) clearInterval(interval);
  interval = null;
  if (realtimeChannel) {
    try {
      const client = getSupabaseClient();
      if (client) client.removeChannel(realtimeChannel);
    } catch { /* ignore */ }
    realtimeChannel = null;
  }
  setStatus({ state: 'idle', message: 'المزامنة متوقفة' });
}

export function syncStatusLabel(statusValue = status) {
  return {
    idle: 'غير متصل',
    local: 'محلي',
    syncing: 'جارٍ المزامنة',
    synced: 'متزامن',
    offline: 'دون اتصال',
    error: 'خطأ مزامنة',
  }[statusValue.state] || statusValue.state;
}
