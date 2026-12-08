import { CONFIG } from '../config.js';
import {
  getCollection, findById, insert, update, save, money, moneyBase, rateOf,
  walletName, openInvoicesForCustomer, openExpensesForSupplier, nextInvoiceNumber,
  migrateLegacyNow, getMeta, walletBalances, customerBalances, supplierBalances,
} from '../core/db.js';
import { can } from '../core/auth.js';
import {
  registerPage, registerAction, pageToolbar, statCard, toast, confirmDialog,
  refreshSoon, emptyRow,
} from '../ui/layout.js';
import { ensureVendor, readFileArrayBuffer, esc, today, dateText, round, num, formatNumber } from '../core/utils.js';

let pendingImport = null;
let lastImportMessage = '';

const ZERO = () => ({ YER: 0, SAR: 0, USD: 0 });

const WALLET_TYPE_LABEL = { cashbox: 'صندوق نقدية', custody: 'عهدة مدير', ewallet: 'محفظة إلكترونية', bank: 'حساب بنكي' };

function openingWalletHtml() {
  const wallets = getCollection('wallets').filter(w => w.active !== false);
  if (!wallets.length) return '<div class="empty-state">لا توجد محافظ.</div>';
  return wallets.map(wallet => {
    const b = { ...ZERO(), ...(wallet.openingBalances || {}) };
    return `<div class="wallet-edit-card">
      <div class="wallet-edit-head"><strong>${esc(wallet.name)}</strong><span class="badge wallet">${esc(WALLET_TYPE_LABEL[wallet.type] || wallet.type)}</span></div>
      <div class="wallet-balances">
        ${CONFIG.CURRENCY_CODES.map(code => `<label class="wallet-balance-box"><span>${code}</span><input type="number" min="0" step="any" data-opening-wallet="${esc(wallet.id)}" data-currency="${code}" value="${esc(b[code] || 0)}"></label>`).join('')}
      </div>
    </div>`;
  }).join('');
}

function walletCoverageHtml() {
  const wallets = getCollection('wallets').filter(w => w.active !== false);
  const cashbox = wallets.filter(w => w.type === 'cashbox').length;
  const custody = wallets.filter(w => w.type === 'custody').length;
  const ewallets = wallets.filter(w => w.type === 'ewallet').length;
  return `<div class="chip-list" style="margin-top:8px">
    <span class="currency-pill">صندوق النقدية: <strong>${cashbox}</strong></span>
    <span class="currency-pill">عهدة المدير: <strong>${custody}</strong></span>
    <span class="currency-pill">المحافظ الإلكترونية: <strong>${ewallets}</strong></span>
    <span class="currency-pill">إجمالي الحسابات: <strong>${wallets.length}</strong></span>
  </div>`;
}

function openingCustomerHtml() {
  const customers = getCollection('customers');
  if (!customers.length) return '<div class="empty-state">لا يوجد عملاء. أضفهم من صفحة العملاء أولاً.</div>';
  return `<div class="table-wrap"><table class="migration-table">
    <thead><tr><th>العميل</th><th>YER</th><th>SAR</th><th>USD</th></tr></thead>
    <tbody>${customers.map(c => `<tr>
      <td><strong>${esc(c.name)}</strong></td>
      ${CONFIG.CURRENCY_CODES.map(code => `<td><input type="number" min="0" step="any" data-opening-customer="${esc(c.id)}" data-currency="${code}" value="${esc(c.openingBalances?.[code] || 0)}"></td>`).join('')}
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function openingSupplierHtml() {
  const suppliers = getCollection('suppliers');
  if (!suppliers.length) return '<div class="empty-state">لا يوجد موردون. أضفهم من صفحة الموردين أولاً.</div>';
  return `<div class="table-wrap"><table class="migration-table">
    <thead><tr><th>المورد</th><th>YER</th><th>SAR</th><th>USD</th></tr></thead>
    <tbody>${suppliers.map(s => `<tr>
      <td><strong>${esc(s.name)}</strong></td>
      ${CONFIG.CURRENCY_CODES.map(code => `<td><input type="number" min="0" step="any" data-opening-supplier="${esc(s.id)}" data-currency="${code}" value="${esc(s.openingBalances?.[code] || 0)}"></td>`).join('')}
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function openingWorkerHtml() {
  const workers = getCollection('workers').filter(w => w.deletedAt == null);
  if (!workers.length) return '<div class="empty-state">لا يوجد عمال. أضفهم من صفحة العمال أولاً.</div>';
  return `<div class="table-wrap"><table class="migration-table">
    <thead><tr><th>العامل</th><th>الراتب الشهري</th><th>مستحق سابق (له)</th><th>سلف سابقة (عليه)</th></tr></thead>
    <tbody>${workers.map(w => `<tr>
      <td><strong>${esc(w.name)}</strong></td>
      <td>${esc(money(w.salary, w.currency || 'YER'))}</td>
      <td><input type="number" min="0" step="any" data-opening-worker-due="${esc(w.id)}" value="${esc(w.openingDue || 0)}"></td>
      <td><input type="number" min="0" step="any" data-opening-worker-balance="${esc(w.id)}" value="${esc(w.openingBalance || 0)}"></td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function openingFlowHtml() {
  const opening = getMeta().openingTotals || {};
  const expenses = { ...ZERO(), ...(opening.expenses || {}) };
  const revenues = { ...ZERO(), ...(opening.revenues || {}) };
  const row = (key, label, values) => `<tr>
    <td><strong>${esc(label)}</strong></td>
    ${CONFIG.CURRENCY_CODES.map(code => `<td><input type="number" min="0" step="any" data-opening-flow="${key}" data-currency="${code}" value="${esc(values[code] || 0)}"></td>`).join('')}
  </tr>`;
  return `<div class="table-wrap"><table class="migration-table">
    <thead><tr><th>البند</th><th>YER</th><th>SAR</th><th>USD</th></tr></thead>
    <tbody>
      ${row('expenses', 'إجمالي المصروفات السابقة', expenses)}
      ${row('revenues', 'إجمالي الإيرادات السابقة', revenues)}
    </tbody>
  </table></div>`;
}

function renderMigration(section) {
  const meta = getMeta();
  section.innerHTML = `
    ${pageToolbar('الأرصدة الافتتاحية والترحيل', 'أدخل أرصدة المحافظ وذمم العملاء والموردين قبل بدء التشغيل، أو استورد دفترك القديم من Excel.', '')}
    <div class="settings-grid two">
      <article class="settings-section">
        <h2>الأرصدة الافتتاحية للمحافظ والصناديق</h2>
        <p>رصيد كل حساب (صندوق النقدية، عهدة المدير، المحافظ الثمانية) في العملات الثلاث قبل أول حركة في النظام.</p>
        ${walletCoverageHtml()}
        <div class="wallet-edit-grid">${openingWalletHtml()}</div>
        <div class="button-row"><button class="primary-button small-button" type="button" data-save-openings="wallet">حفظ أرصدة المحافظ</button></div>
      </article>
      <article class="settings-section">
        <h2>ذمم العملاء الافتتاحية</h2>
        <p>المبالغ المستحقة على العملاء قبل بدء استخدام النظام.</p>
        ${openingCustomerHtml()}
        <div class="button-row"><button class="primary-button small-button" type="button" data-save-openings="customer">حفظ ذمم العملاء</button></div>
      </article>
      <article class="settings-section">
        <h2>مستحقات الموردين الافتتاحية</h2>
        <p>المبالغ المستحقة للموردين قبل بدء استخدام النظام.</p>
        ${openingSupplierHtml()}
        <div class="button-row"><button class="primary-button small-button" type="button" data-save-openings="supplier">حفظ مستحقات الموردين</button></div>
      </article>
      <article class="settings-section">
        <h2>أرصدة العمال الافتتاحية</h2>
        <p>المستحقات السابقة لكل عامل (مبالغ له) والسلف السابقة (مبالغ عليه) قبل بدء التشغيل. تُضاف تلقائياً إلى كشف راتبه.</p>
        ${openingWorkerHtml()}
        <div class="button-row"><button class="primary-button small-button" type="button" data-save-openings="worker">حفظ أرصدة العمال</button></div>
      </article>
      <article class="settings-section">
        <h2>أرصدة المصروفات والإيرادات الافتتاحية</h2>
        <p>إجماليات المصروفات والإيرادات المُرحّلة من الدفتر القديم قبل بدء التشغيل، بالعملات الثلاث. تُحفظ للمرجعية في التقارير والترحيل.</p>
        ${openingFlowHtml()}
        <div class="button-row"><button class="primary-button small-button" type="button" data-save-openings="flow">حفظ أرصدة المصروفات والإيرادات</button></div>
      </article>
      <article class="settings-section">
        <h2>ترحيل الدفتر القديم</h2>
        <p>إذا كان لديك دفتر الحسابات القديم محفوظاً في هذا المتصفح (wash-ledger-v1)، يمكنك ترحيله تلقائياً.</p>
        <div class="notice" style="margin-top:0">
          <strong>حالة الترحيل:</strong> ${meta.legacyMigrated ? `تم الترحيل في ${esc(dateText(String(meta.legacyMigratedAt || '').slice(0, 10)))}` : 'لم يتم الترحيل بعد'}
        </div>
        <div class="button-row">
          <button class="secondary-button small-button" type="button" data-migrate-legacy ${meta.legacyMigrated ? 'disabled' : ''}>ترحيل بيانات الدفتر القديم</button>
        </div>
      </article>
    </div>

    <article class="settings-section" style="margin-top:14px">
      <h2>استيراد من Excel</h2>
      <p>يدعم ملف الدفتر القديم بأوراقه: السيارات، تسديد العملاء، المصروفات، سداد الموردين، العمال، والإعدادات. تتم قراءة البيانات فقط ولا يُعدّل الملف الأصلي.</p>
      <div class="import-drop" id="import-drop">
        <strong>اختر ملف Excel (.xlsx / .xls)</strong>
        اسحب الملف هنا أو اضغط للاختيار. الحد الأقصى ${formatNumber(CONFIG.MAX_BACKUP_BYTES / 1024 / 1024, 0)} ميجابايت.
        <input type="file" id="import-file" accept=".xlsx,.xls" hidden>
      </div>
      <div id="import-preview">${lastImportMessage ? `<div class="import-result">${lastImportMessage}</div>` : ''}</div>
      <div class="button-row">
        <button class="primary-button small-button" type="button" data-run-import disabled>تنفيذ الاستيراد</button>
        <button class="secondary-button small-button" type="button" data-clear-import hidden>إلغاء</button>
      </div>
    </article>`;
  bindMigration(section);
}

function bindMigration(section) {
  section.querySelectorAll('[data-save-openings]').forEach(btn => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.saveOpenings;
      try {
        if (kind === 'wallet') {
          const wallets = getCollection('wallets');
          for (const wallet of wallets) {
            const balances = { ...ZERO() };
            for (const code of CONFIG.CURRENCY_CODES) {
              const input = section.querySelector(`[data-opening-wallet="${wallet.id}"][data-currency="${code}"]`);
              balances[code] = round(Number(input?.value || 0), 2);
            }
            update('wallets', wallet.id, { openingBalances: balances }, { silent: true, auditAction: 'wallet.opening' });
          }
        }
        if (kind === 'customer') {
          for (const customer of getCollection('customers')) {
            const balances = { ...ZERO() };
            for (const code of CONFIG.CURRENCY_CODES) {
              const input = section.querySelector(`[data-opening-customer="${customer.id}"][data-currency="${code}"]`);
              balances[code] = round(Number(input?.value || 0), 2);
            }
            update('customers', customer.id, { openingBalances: balances }, { silent: true, auditAction: 'customer.opening' });
          }
        }
        if (kind === 'supplier') {
          for (const supplier of getCollection('suppliers')) {
            const balances = { ...ZERO() };
            for (const code of CONFIG.CURRENCY_CODES) {
              const input = section.querySelector(`[data-opening-supplier="${supplier.id}"][data-currency="${code}"]`);
              balances[code] = round(Number(input?.value || 0), 2);
            }
            update('suppliers', supplier.id, { openingBalances: balances }, { silent: true, auditAction: 'supplier.opening' });
          }
        }
        if (kind === 'worker') {
          for (const worker of getCollection('workers')) {
            if (worker.deletedAt != null) continue;
            const dueInput = section.querySelector(`[data-opening-worker-due="${worker.id}"]`);
            const balInput = section.querySelector(`[data-opening-worker-balance="${worker.id}"]`);
            update('workers', worker.id, {
              openingDue: round(Number(dueInput?.value || 0), 2),
              openingBalance: round(Number(balInput?.value || 0), 2),
            }, { silent: true, auditAction: 'worker.opening' });
          }
        }
        if (kind === 'flow') {
          const totals = { expenses: { ...ZERO() }, revenues: { ...ZERO() } };
          for (const flowKey of Object.keys(totals)) {
            for (const code of CONFIG.CURRENCY_CODES) {
              const input = section.querySelector(`[data-opening-flow="${flowKey}"][data-currency="${code}"]`);
              totals[flowKey][code] = round(Number(input?.value || 0), 2);
            }
          }
          getMeta().openingTotals = totals;
          getMeta().openingTotalsAt = new Date().toISOString();
        }
        save();
        toast('تم حفظ الأرصدة الافتتاحية.');
        refreshSoon();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  section.querySelector('[data-migrate-legacy]')?.addEventListener('click', () => {
    confirmDialog({
      title: 'ترحيل الدفتر القديم',
      message: 'سيتم إنشاء فواتير ومصروفات ودفعات من بيانات الدفتر القديم. لا يمكن التراجع بسهولة، لذا ننصح بأخذ نسخة احتياطية أولاً.',
      confirmLabel: 'ترحيل',
      onConfirm: () => {
        const ok = migrateLegacyNow();
        toast(ok ? 'تم ترحيل بيانات الدفتر القديم.' : 'لا توجد بيانات قديمة قابلة للترحيل.', ok ? 'success' : 'error');
        refreshSoon();
      },
    });
  });

  const drop = section.querySelector('#import-drop');
  const fileInput = section.querySelector('#import-file');
  const runBtn = section.querySelector('[data-run-import]');
  const clearBtn = section.querySelector('[data-clear-import]');
  const preview = section.querySelector('#import-preview');

  drop?.addEventListener('click', () => fileInput?.click());
  drop?.addEventListener('dragover', event => { event.preventDefault(); drop.style.borderColor = 'var(--copper)'; });
  drop?.addEventListener('dragleave', () => { drop.style.borderColor = ''; });
  drop?.addEventListener('drop', event => {
    event.preventDefault();
    drop.style.borderColor = '';
    const file = event.dataTransfer?.files?.[0];
    if (file) handleImportFile(file, preview, runBtn, clearBtn, section);
  });
  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handleImportFile(file, preview, runBtn, clearBtn, section);
  });
  clearBtn?.addEventListener('click', () => {
    pendingImport = null;
    lastImportMessage = '';
    if (preview) preview.innerHTML = '';
    if (runBtn) runBtn.disabled = true;
    if (clearBtn) clearBtn.hidden = true;
    if (fileInput) fileInput.value = '';
  });
  runBtn?.addEventListener('click', async () => {
    if (!pendingImport) return;
    runBtn.disabled = true;
    runBtn.textContent = 'جارٍ الاستيراد...';
    try {
      const result = await importWorkbook(pendingImport);
      lastImportMessage = `تم الاستيراد بنجاح: ${result.counts.customers} عميل، ${result.counts.invoices} فاتورة، ${result.counts.payments} تحصيل، ${result.counts.expenses} مصروف، ${result.counts.supplierPayments} سداد مورد، ${result.counts.advances} سحبة، ${result.counts.salaries} راتب.${result.errors.length ? `<br><strong>تنبيهات:</strong> ${result.errors.slice(0, 5).map(esc).join(' — ')}` : ''}`;
      preview.innerHTML = `<div class="import-result">${lastImportMessage}</div>`;
      pendingImport = null;
      if (clearBtn) clearBtn.hidden = true;
      toast('تم استيراد بيانات Excel.');
      refreshSoon();
    } catch (err) {
      preview.innerHTML = `<div class="import-result error">${esc(err.message)}</div>`;
      runBtn.disabled = false;
    } finally {
      runBtn.textContent = 'تنفيذ الاستيراد';
    }
  });
}

async function handleImportFile(file, preview, runBtn, clearBtn, section) {
  try {
    lastImportMessage = '';
    if (file.size > CONFIG.MAX_BACKUP_BYTES) throw new Error('حجم الملف أكبر من الحد المسموح.');
    if (!/\.(xlsx|xls)$/i.test(file.name)) throw new Error('يرجى اختيار ملف Excel بصيغة xlsx أو xls.');
    const buffer = await readFileArrayBuffer(file);
    pendingImport = buffer;
    const XLSX = await ensureVendor('xlsx');
    if (!XLSX) throw new Error('تعذر تحميل مكتبة Excel.');
    const wb = XLSX.read(buffer, { type: 'array' });
    const sheets = wb.SheetNames.map(name => {
      const ws = wb.Sheets[name];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
      return { name, rows: rows.length };
    });
    preview.innerHTML = `
      <div class="import-result">
        <strong>${esc(file.name)}</strong> — ${formatNumber(file.size / 1024, 0)} كيلوبايت
        <div class="chip-list">${sheets.map(s => `<span class="currency-pill">${esc(s.name)}: <strong>${formatNumber(s.rows, 0)}</strong> صف</span>`).join('')}</div>
      </div>`;
    if (runBtn) runBtn.disabled = false;
    if (clearBtn) clearBtn.hidden = false;
  } catch (err) {
    pendingImport = null;
    preview.innerHTML = `<div class="import-result error">${esc(err.message)}</div>`;
    if (runBtn) runBtn.disabled = true;
    if (clearBtn) clearBtn.hidden = true;
  }
}

/* ─────────────────────────── Excel importer ─────────────────────────── */

function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const cleaned = String(value ?? '').replace(/[^\d.\-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function excelDate(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'number' && value > 1000 && value < 80000) {
    const ms = Math.round((value - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '' : today(d);
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const m = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    const d = new Date(year, Number(m[2]) - 1, Number(m[1]));
    return Number.isNaN(d.getTime()) ? '' : today(d);
  }
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? '' : today(d);
}

function headerIndex(rows, keywords) {
  for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
    const row = (rows[i] || []).map(v => String(v || '').trim());
    if (keywords.some(k => row.includes(k))) return i;
  }
  return -1;
}

function col(row, names) {
  const normalized = (row || []).map(v => String(v || '').trim());
  for (const name of names) {
    const idx = normalized.indexOf(name);
    if (idx >= 0) return idx;
  }
  return -1;
}

function makeWalletResolver() {
  const wallets = getCollection('wallets');
  const cashbox = wallets.find(w => w.type === 'cashbox') || wallets[0];
  return method => {
    const m = String(method || '').trim();
    if (/آجل|اجل/.test(m)) return { walletId: null, credit: true };
    const found = wallets.find(w => w.name === m);
    if (found) return { walletId: found.id, credit: false };
    return { walletId: cashbox?.id || null, credit: false };
  };
}

function ensureByName(collection, name, extra = {}) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  let row = getCollection(collection).find(x => x.name === clean);
  if (!row) {
    row = insert(collection, {
      name: clean, phone: '', address: '', notes: 'تم استيراده من Excel',
      openingBalances: ZERO(), active: true, auditDetails: 'استيراد Excel', ...extra,
    }, { silent: true, auditAction: 'import' });
  }
  return row;
}

function allocateInvoices(customerId, amount, currency = 'YER', rate = 1) {
  let remaining = num(amount);
  const allocations = [];
  for (const entry of openInvoicesForCustomer(customerId)) {
    if (remaining <= 0.005) break;
    const invoiceRate = num(entry.invoice.exchangeRate) || rateOf(entry.invoice.currency || 'YER');
    const maxInPayment = remaining * rate / invoiceRate;
    const value = round(Math.min(entry.due, maxInPayment), 2);
    if (value <= 0) continue;
    allocations.push({
      invoiceId: entry.invoice.id, invoiceNumber: entry.invoice.number,
      invoiceCurrency: entry.invoice.currency || 'YER', exchangeRate: invoiceRate, amount: value,
    });
    remaining = round(remaining - value * invoiceRate / rate, 4);
  }
  return { allocations, unallocated: round(Math.max(0, remaining), 2) };
}

function allocateExpenses(supplierId, amount, currency = 'YER', rate = 1) {
  let remaining = num(amount);
  const allocations = [];
  for (const entry of openExpensesForSupplier(supplierId)) {
    if (remaining <= 0.005) break;
    const expenseRate = num(entry.expense.exchangeRate) || rateOf(entry.expense.currency || 'YER');
    const maxInPayment = remaining * rate / expenseRate;
    const value = round(Math.min(entry.due, maxInPayment), 2);
    if (value <= 0) continue;
    allocations.push({ expenseId: entry.expense.id, expenseCurrency: entry.expense.currency || 'YER', exchangeRate: expenseRate, amount: value });
    remaining = round(remaining - value * expenseRate / rate, 4);
  }
  return { allocations, unallocated: round(Math.max(0, remaining), 2) };
}

async function importWorkbook(buffer) {
  const XLSX = await ensureVendor('xlsx');
  if (!XLSX) throw new Error('تعذر تحميل مكتبة Excel.');
  const wb = XLSX.read(buffer, { type: 'array' });
  const counts = { customers: 0, suppliers: 0, workers: 0, invoices: 0, payments: 0, expenses: 0, supplierPayments: 0, advances: 0, salaries: 0 };
  const errors = [];
  const resolveWallet = makeWalletResolver();
  const beforeCustomers = getCollection('customers').length;
  const beforeSuppliers = getCollection('suppliers').length;
  const beforeWorkers = getCollection('workers').length;

  const sheetRows = name => {
    const ws = wb.Sheets[name];
    if (!ws) return [];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  };

  // Settings sheet: wallets, categories, customers, workers.
  const settingsRows = sheetRows('الإعدادات');
  const settingsHeader = headerIndex(settingsRows, ['المحافظ الخمس', 'بنود المصروفات', 'العملاء', 'اسم العامل']);
  if (settingsHeader >= 0) {
    const h = settingsRows[settingsHeader];
    const walletCol = col(h, ['المحافظ الخمس']);
    const catCol = col(h, ['بنود المصروفات']);
    const customerCol = col(h, ['العملاء']);
    const workerCol = col(h, ['اسم العامل']);
    const salaryCol = col(h, ['الراتب الشهري']);
    for (let r = settingsHeader + 1; r < settingsRows.length; r += 1) {
      const row = settingsRows[r];
      if (!row) continue;
      const walletNameValue = walletCol >= 0 ? String(row[walletCol] || '').trim() : '';
      if (walletNameValue && !getCollection('wallets').some(w => w.name === walletNameValue) && !/^(نقدًا|نقدا|كاش|آجل|اجل)$/.test(walletNameValue)) {
        insert('wallets', { name: walletNameValue, type: 'ewallet', openingBalances: ZERO(), active: true }, { silent: true, auditAction: 'import' });
      }
      const categoryName = catCol >= 0 ? String(row[catCol] || '').trim() : '';
      if (categoryName && !getCollection('categories').some(c => c.name === categoryName)) {
        insert('categories', { name: categoryName, active: true }, { silent: true, auditAction: 'import' });
      }
      const customerName = customerCol >= 0 ? String(row[customerCol] || '').trim() : '';
      if (customerName) ensureByName('customers', customerName);
      const workerName = workerCol >= 0 ? String(row[workerCol] || '').trim() : '';
      if (workerName) {
        const salary = salaryCol >= 0 ? toNumber(row[salaryCol]) : 0;
        ensureByName('workers', workerName, { salary, currency: 'YER', joinDate: '', role: '' });
      }
    }
  }

  // Cars / invoices.
  const carRows = sheetRows('السيارات');
  const carHeader = headerIndex(carRows, ['اسم السيارة', 'اسم العميل', 'نوع الخدمة', 'قيمة الخدمة']);
  if (carHeader >= 0) {
    const h = carRows[carHeader];
    const dateC = col(h, ['التاريخ']);
    const carC = col(h, ['اسم السيارة']);
    const customerC = col(h, ['اسم العميل']);
    const serviceC = col(h, ['نوع الخدمة']);
    const methodC = col(h, ['طريقة التحصيل']);
    const amountC = col(h, ['قيمة الخدمة']);
    const collectedC = col(h, ['المحصل فعليًا', 'المحصل فعليا']);
    for (let r = carHeader + 1; r < carRows.length; r += 1) {
      const row = carRows[r];
      if (!row) continue;
      const date = excelDate(row[dateC]) || today();
      const customerName = customerC >= 0 ? String(row[customerC] || '').trim() : '';
      const amount = amountC >= 0 ? toNumber(row[amountC]) : 0;
      if (!customerName && !amount) continue;
      const customer = ensureByName('customers', customerName || 'عميل نقدي');
      const method = methodC >= 0 ? row[methodC] : '';
      const { walletId, credit } = resolveWallet(method);
      const collected = collectedC >= 0 ? toNumber(row[collectedC]) : (credit ? 0 : amount);
      const number = nextInvoiceNumber();
      const invoice = insert('invoices', {
        number, date,
        customerId: customer?.id || null, customerName: customer?.name || customerName || 'عميل نقدي',
        vehicle: { plate: carC >= 0 ? String(row[carC] || '') : '', make: '', model: '', color: '', vin: '' },
        items: [{ id: `${Date.now()}-${r}`, serviceId: null, name: serviceC >= 0 ? String(row[serviceC] || 'خدمة سيارة') : 'خدمة سيارة', qty: 1, price: amount, total: amount }],
        currency: 'YER', exchangeRate: 1, subtotal: amount, discountType: 'amount', discountValue: 0, discountAmount: 0, total: amount,
        notes: 'مستورد من Excel', status: 'credit',
      }, { silent: true, auditAction: 'import' });
      counts.invoices += 1;
      if (collected > 0) {
        insert('payments', {
          date, customerId: customer?.id || null, customerName: customer?.name || invoice.customerName,
          amount: collected, currency: 'YER', exchangeRate: 1,
          walletId: walletId || resolveWallet('').walletId, walletName: walletName(walletId || resolveWallet('').walletId),
          allocations: [{ invoiceId: invoice.id, invoiceNumber: invoice.number, invoiceCurrency: 'YER', exchangeRate: 1, amount: collected }],
          unallocated: 0, note: 'تحصيل مستورد من Excel',
        }, { silent: true, auditAction: 'import' });
        counts.payments += 1;
      }
    }
  }

  // Customer payments.
  const paymentRows = sheetRows('تسديد العملاء');
  const paymentHeader = headerIndex(paymentRows, ['اسم العميل', 'المبلغ المسدد']);
  if (paymentHeader >= 0) {
    const h = paymentRows[paymentHeader];
    const dateC = col(h, ['التاريخ']);
    const customerC = col(h, ['اسم العميل']);
    const methodC = col(h, ['طريقة الاستلام']);
    const amountC = col(h, ['المبلغ المسدد']);
    const noteC = col(h, ['ملاحظة']);
    for (let r = paymentHeader + 1; r < paymentRows.length; r += 1) {
      const row = paymentRows[r];
      if (!row) continue;
      const customer = ensureByName('customers', customerC >= 0 ? row[customerC] : '');
      const amount = amountC >= 0 ? toNumber(row[amountC]) : 0;
      if (!customer || amount <= 0) continue;
      const { walletId } = resolveWallet(methodC >= 0 ? row[methodC] : '');
      const allocation = allocateInvoices(customer.id, amount, 'YER', 1);
      insert('payments', {
        date: excelDate(row[dateC]) || today(), customerId: customer.id, customerName: customer.name,
        amount, currency: 'YER', exchangeRate: 1, walletId: walletId || resolveWallet('').walletId,
        walletName: walletName(walletId || resolveWallet('').walletId),
        allocations: allocation.allocations, unallocated: allocation.unallocated,
        note: (noteC >= 0 ? String(row[noteC] || '') : '') || 'تحصيل مستورد من Excel',
      }, { silent: true, auditAction: 'import' });
      counts.payments += 1;
    }
  }

  // Expenses.
  const expenseRows = sheetRows('المصروفات');
  const expenseHeader = headerIndex(expenseRows, ['بند المصروف', 'القيمة الإجمالية', 'المدفوع فعليًا']);
  if (expenseHeader >= 0) {
    const h = expenseRows[expenseHeader];
    const dateC = col(h, ['التاريخ']);
    const categoryC = col(h, ['بند المصروف']);
    const itemC = col(h, ['الوصف / المادة', 'الوصف']);
    const supplierC = col(h, ['المورد']);
    const methodC = col(h, ['طريقة الدفع']);
    const amountC = col(h, ['القيمة الإجمالية']);
    const paidC = col(h, ['المدفوع فعليًا', 'المدفوع فعليا']);
    for (let r = expenseHeader + 1; r < expenseRows.length; r += 1) {
      const row = expenseRows[r];
      if (!row) continue;
      const amount = amountC >= 0 ? toNumber(row[amountC]) : 0;
      const item = itemC >= 0 ? String(row[itemC] || '').trim() : '';
      if (!item && amount <= 0) continue;
      const supplier = ensureByName('suppliers', supplierC >= 0 ? row[supplierC] : '');
      const { walletId } = resolveWallet(methodC >= 0 ? row[methodC] : '');
      const paid = paidC >= 0 ? toNumber(row[paidC]) : amount;
      const categoryName = categoryC >= 0 ? String(row[categoryC] || '').trim() : 'أخرى';
      let category = getCollection('categories').find(c => c.name === categoryName);
      if (!category) category = insert('categories', { name: categoryName || 'أخرى', active: true }, { silent: true, auditAction: 'import' });
      insert('expenses', {
        date: excelDate(row[dateC]) || today(), categoryId: category.id, categoryName: category.name,
        item: item || 'مصروف', supplierId: supplier?.id || null, supplierName: supplier?.name || '',
        amount, paidAmount: Math.min(amount, Math.max(0, paid)), currency: 'YER', exchangeRate: 1,
        walletId: paid > 0 ? (walletId || resolveWallet('').walletId) : null,
        walletName: paid > 0 ? walletName(walletId || resolveWallet('').walletId) : '',
        notes: 'مستورد من Excel',
      }, { silent: true, auditAction: 'import' });
      counts.expenses += 1;
    }
  }

  // Supplier payments.
  const supplierPaymentRows = sheetRows('سداد الموردين');
  const spHeader = headerIndex(supplierPaymentRows, ['اسم المورد', 'المبلغ المسدد']);
  if (spHeader >= 0) {
    const h = supplierPaymentRows[spHeader];
    const dateC = col(h, ['التاريخ']);
    const supplierC = col(h, ['اسم المورد']);
    const methodC = col(h, ['طريقة الدفع']);
    const amountC = col(h, ['المبلغ المسدد']);
    const noteC = col(h, ['ملاحظة']);
    for (let r = spHeader + 1; r < supplierPaymentRows.length; r += 1) {
      const row = supplierPaymentRows[r];
      if (!row) continue;
      const supplier = ensureByName('suppliers', supplierC >= 0 ? row[supplierC] : '');
      const amount = amountC >= 0 ? toNumber(row[amountC]) : 0;
      if (!supplier || amount <= 0) continue;
      const { walletId } = resolveWallet(methodC >= 0 ? row[methodC] : '');
      const allocation = allocateExpenses(supplier.id, amount, 'YER', 1);
      insert('supplierPayments', {
        date: excelDate(row[dateC]) || today(), supplierId: supplier.id, supplierName: supplier.name,
        amount, currency: 'YER', exchangeRate: 1, walletId: walletId || resolveWallet('').walletId,
        walletName: walletName(walletId || resolveWallet('').walletId),
        allocations: allocation.allocations, unallocated: allocation.unallocated,
        note: (noteC >= 0 ? String(row[noteC] || '') : '') || 'سداد مستورد من Excel',
      }, { silent: true, auditAction: 'import' });
      counts.supplierPayments += 1;
    }
  }

  // Workers advances and salaries.
  const workerRows = sheetRows('العمال');
  const workerHeader = headerIndex(workerRows, ['اسم العامل', 'نوع الحركة', 'المبلغ']);
  if (workerHeader >= 0) {
    const h = workerRows[workerHeader];
    const dateC = col(h, ['التاريخ']);
    const workerC = col(h, ['اسم العامل']);
    const typeC = col(h, ['نوع الحركة']);
    const amountC = col(h, ['المبلغ']);
    const methodC = col(h, ['طريقة الصرف']);
    const noteC = col(h, ['ملاحظة']);
    for (let r = workerHeader + 1; r < workerRows.length; r += 1) {
      const row = workerRows[r];
      if (!row) continue;
      const worker = ensureByName('workers', workerC >= 0 ? row[workerC] : '', { salary: 0, currency: 'YER' });
      const amount = amountC >= 0 ? toNumber(row[amountC]) : 0;
      if (!worker || amount <= 0) continue;
      const type = typeC >= 0 ? String(row[typeC] || '').trim() : '';
      const date = excelDate(row[dateC]) || today();
      const { walletId } = resolveWallet(methodC >= 0 ? row[methodC] : '');
      const note = (noteC >= 0 ? String(row[noteC] || '') : '') || 'مستورد من Excel';
      if (/راتب/.test(type)) {
        insert('salaries', {
          date, month: date.slice(0, 7), workerId: worker.id, workerName: worker.name,
          gross: num(worker.salary), advancesTotal: 0, net: num(worker.salary), amount,
          currency: 'YER', exchangeRate: 1, walletId: walletId || resolveWallet('').walletId,
          walletName: walletName(walletId || resolveWallet('').walletId), note,
        }, { silent: true, auditAction: 'import' });
        counts.salaries += 1;
      } else {
        insert('advances', {
          date, workerId: worker.id, workerName: worker.name, amount, currency: 'YER', exchangeRate: 1,
          walletId: walletId || resolveWallet('').walletId, walletName: walletName(walletId || resolveWallet('').walletId), note,
        }, { silent: true, auditAction: 'import' });
        counts.advances += 1;
      }
    }
  }

  counts.customers = getCollection('customers').length - beforeCustomers;
  counts.suppliers = getCollection('suppliers').length - beforeSuppliers;
  counts.workers = getCollection('workers').length - beforeWorkers;
  save();
  return { counts, errors };
}

registerPage('migration', renderMigration);
registerAction('open-migration', () => {});
