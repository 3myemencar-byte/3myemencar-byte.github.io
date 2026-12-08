import { CONFIG } from '../config.js';
import {
  getCollection, getSettings, money, moneyBase, multiMoney, toBase,
  invoiceTotal, invoicePaid, invoiceDue, invoiceStatus, invoiceStatusLabel,
  totalCustomerDueBase, totalSupplierDueBase, cashMovement, walletBalances,
  walletTypeLabel, totalWalletBalances, activeInvoices, getMeta,
  cashBoxSummary, operationNotifications, invoiceTypeLabel, walletName,
  walletOutflows, balancesBase,
} from '../core/db.js';
import { currentUser, can } from '../core/auth.js';
import { getSyncStatus } from '../core/sync.js';
import {
  registerPage, registerAction, statCard, pageToolbar, emptyRow, toast,
  setPage, getSelectedDate, refresh, textButton, runAction, openModal, closeModal,
} from '../ui/layout.js';
import { esc, dateText, sum, formatNumber, sortByDateDesc, today, dateTimeText, round } from '../core/utils.js';

let activityLimit = 12;

function baseAmount(record, amount) {
  return toBase(amount, record.currency || 'YER', record.exchangeRate);
}

function buildActivity(date) {
  const items = [];
  for (const invoice of getCollection('invoices')) {
    if (invoice.date !== date) continue;
    const status = invoiceStatus(invoice);
    items.push({
      id: invoice.id,
      type: 'invoice',
      icon: '◇',
      date: invoice.date,
      title: `${invoiceTypeLabel(invoice.type)} ${invoice.number} — ${invoice.customerName || 'عميل نقدي'}`,
      sub: `${invoiceStatusLabel(status)} · ${[invoice.vehicle?.make, invoice.vehicle?.color].filter(Boolean).join(' ') || invoice.vehicle?.plate || 'بدون سيارة'}`,
      amount: invoiceTotal(invoice),
      currency: invoice.currency,
      base: baseAmount(invoice, invoiceTotal(invoice)),
      positive: true,
      action: 'view-invoice',
      createdAt: invoice.createdAt || '',
      cancelled: status === 'cancelled',
    });
  }
  for (const payment of getCollection('payments')) {
    if (payment.date !== date) continue;
    items.push({
      id: payment.id, type: 'payment', icon: '↙', date: payment.date,
      title: `تحصيل من ${payment.customerName || 'عميل'}`,
      sub: `${payment.walletName || 'محفظة'}${Number(payment.unallocated) ? ` · رصيد مقدم ${money(payment.unallocated, payment.currency)}` : ''}`,
      amount: payment.amount, currency: payment.currency, base: baseAmount(payment, payment.amount),
      positive: true, action: 'view-customer', actionId: payment.customerId, createdAt: payment.createdAt || '',
    });
  }
  for (const expense of getCollection('expenses')) {
    if (expense.date !== date) continue;
    items.push({
      id: expense.id, type: 'expense', icon: '↗', date: expense.date,
      title: expense.item,
      sub: `${expense.categoryName || 'مصروف'} · ${expense.supplierName || 'بدون مورد'}${expense.paidAmount < expense.amount ? ' · آجل' : ''}`,
      amount: expense.paidAmount, currency: expense.currency, base: baseAmount(expense, expense.paidAmount),
      positive: false, action: 'edit-expense', createdAt: expense.createdAt || '',
    });
  }
  for (const payment of getCollection('supplierPayments')) {
    if (payment.date !== date) continue;
    items.push({
      id: payment.id, type: 'supplier-payment', icon: '⇄', date: payment.date,
      title: `سداد مورد: ${payment.supplierName}`,
      sub: payment.walletName || 'محفظة', amount: payment.amount, currency: payment.currency,
      base: baseAmount(payment, payment.amount), positive: false, action: 'edit-supplier-payment', createdAt: payment.createdAt || '',
    });
  }
  for (const advance of getCollection('advances')) {
    if (advance.date !== date) continue;
    items.push({
      id: advance.id, type: 'advance', icon: '♙', date: advance.date,
      title: `سحبة ${advance.workerName}`,
      sub: advance.reason || advance.note || 'سحبة عامل', amount: advance.amount, currency: advance.currency,
      base: baseAmount(advance, advance.amount), positive: false, action: 'edit-advance', createdAt: advance.createdAt || '',
    });
  }
  for (const salary of getCollection('salaries')) {
    if (salary.date !== date) continue;
    items.push({
      id: salary.id, type: 'salary', icon: '▤', date: salary.date,
      title: `راتب ${salary.workerName}`,
      sub: `شهر ${salary.month || salary.date?.slice(0, 7) || ''}`, amount: salary.amount, currency: salary.currency,
      base: baseAmount(salary, salary.amount), positive: false, action: 'edit-salary', createdAt: salary.createdAt || '',
    });
  }
  for (const transfer of getCollection('transfers')) {
    if (transfer.date !== date) continue;
    items.push({
      id: transfer.id, type: 'transfer', icon: '⇄', date: transfer.date,
      title: `تحويل ${walletName(transfer.fromWalletId)} → ${walletName(transfer.toWalletId)}`,
      sub: `عمولة ${money(transfer.fee || 0, transfer.feeCurrency || transfer.currency)}`, amount: transfer.amount, currency: transfer.currency,
      base: baseAmount(transfer, transfer.amount), positive: false, action: 'edit-transfer', createdAt: transfer.createdAt || '',
    });
  }
  return items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || String(b.date).localeCompare(String(a.date)));
}

function renderStats(date) {
  const invoices = getCollection('invoices').filter(i => i.date === date && !i.cancelledAt);
  const allInvoices = getCollection('invoices').filter(i => i.date === date);
  const payments = getCollection('payments').filter(p => p.date === date);
  const expenses = getCollection('expenses').filter(e => e.date === date);
  const supplierPayments = getCollection('supplierPayments').filter(p => p.date === date);
  const advances = getCollection('advances').filter(a => a.date === date);
  const salaries = getCollection('salaries').filter(s => s.date === date);
  const movement = cashMovement({ from: date, to: date });

  const salesBase = invoices.reduce((total, inv) => total + baseAmount(inv, invoiceTotal(inv)), 0);
  const creditBase = invoices.reduce((total, inv) => total + baseAmount(inv, invoiceDue(inv)), 0);
  const collectionsBase = payments.reduce((total, p) => total + baseAmount(p, p.amount), 0);
  const expensesBase = expenses.reduce((total, e) => total + baseAmount(e, e.paidAmount), 0);
  const supplierBase = supplierPayments.reduce((total, p) => total + baseAmount(p, p.amount), 0);
  const advancesBase = advances.reduce((total, a) => total + baseAmount(a, a.amount), 0);
  const salariesBase = salaries.reduce((total, s) => total + baseAmount(s, s.amount), 0);
  const outBase = expensesBase + supplierBase + advancesBase + salariesBase;
  const netCash = movement.netBase;
  const cancelled = allInvoices.filter(i => i.cancelledAt).length;
  const totalDueBase = totalCustomerDueBase();

  return `
    <div class="stats-grid" id="today-stats">
      ${statCard('عدد الفواتير', formatNumber(invoices.length, 0), '◇', '#ee1c27', `${cancelled ? `${cancelled} ملغاة · ` : ''}${dateText(date)} — اضغط للتفاصيل`, { detail: 'invoices' })}
      ${statCard('مبيعات الفواتير (استحقاق)', moneyBase(salesBase), 'ر', '#417b59', 'شامل الآجل والمدفوع — اضغط للتفاصيل', { detail: 'sales' })}
      ${statCard('تحصيل نقدي ومحافظ', moneyBase(collectionsBase), '↙', '#4e7185', 'دفعات العملاء المسجلة — اضغط للتفاصيل', { detail: 'collections' })}
      ${statCard('رصيد المحافظ والصندوق', moneyBase(totalWalletBalances().base), '▥', '#4e7185', 'الأرصدة الحالية — اضغط للتفاصيل', { detail: 'wallets' })}
      ${statCard('آجل جديد', moneyBase(creditBase), '◷', '#bd8d3d', 'المتبقي على فواتير اليوم — اضغط للتفاصيل', { detail: 'credit' })}
      ${statCard('إجمالي المستحق على العملاء', moneyBase(totalDueBase), '◷', '#bd8d3d', 'كل الفواتير غير المسددة — اضغط للتفاصيل', { detail: 'due' })}
      ${statCard('صافي حركة النقد', moneyBase(netCash), '⇄', netCash >= 0 ? '#417b59' : '#b94d41', 'داخل − خارج لكل العملات — اضغط للتفاصيل', { detail: 'net' })}
    </div>`;
}

function outflowRowsForDate(date) {
  return walletOutflows({ from: date, to: date });
}

function groupOutflowRows(rows) {
  const byId = new Map(getCollection('wallets').map(w => [w.id, w]));
  const groups = { cashbox: { YER: 0, SAR: 0, USD: 0 }, wallets: { YER: 0, SAR: 0, USD: 0 }, custody: { YER: 0, SAR: 0, USD: 0 } };
  for (const row of rows) {
    const wallet = byId.get(row.walletId);
    const key = wallet?.type === 'cashbox' ? 'cashbox' : wallet?.type === 'custody' ? 'custody' : 'wallets';
    groups[key][row.currency] = round((groups[key][row.currency] || 0) + row.amount, 2);
  }
  return groups;
}

function renderOutflowBoxes(date) {
  const groups = groupOutflowRows(outflowRowsForDate(date));
  const total = { YER: 0, SAR: 0, USD: 0 };
  for (const key of Object.keys(groups)) {
    for (const code of CONFIG.CURRENCY_CODES) total[code] = round((total[code] || 0) + groups[key][code], 2);
  }
  const box = (kind, label, balances, icon, accent, hint) => `<div class="cashbox-card" style="--accent:${accent}" data-outflow-detail="${esc(kind)}" role="button" tabindex="0" title="عرض تفاصيل الخارج">
    <div class="cashbox-top"><span>${esc(label)}</span><span class="stat-icon">${icon}</span></div>
    <div class="cashbox-values">
      ${CONFIG.CURRENCY_CODES.map(code => `<div class="balance-line"><span>${code}</span><strong>${money(balances[code], code)}</strong></div>`).join('')}
    </div>
    <div class="cashbox-total"><span>${esc(hint)}</span><strong>${moneyBase(balancesBase(balances))}</strong></div>
  </div>`;
  return `<div class="cashbox-grid" id="outflow-summary">
    ${box('cashbox', 'خارج الصندوق وحده', groups.cashbox, '↗', '#ee1c27', 'مصروفات وسداد وسلف ورواتب من الصندوق')}
    ${box('wallets', 'خارج المحافظ وحدها', groups.wallets, '↗', '#4e7185', 'كل الخارج من المحافظ الإلكترونية')}
    ${box('total', 'إجمالي الخارج الشامل', total, '⇄', '#b94d41', 'الصندوق + المحافظ + العهدة')}
  </div>`;
}

function cashBoxCard(label, balances, icon, accent, hint, detail) {
  return `<div class="cashbox-card" style="--accent:${accent}" data-cashbox-detail="${esc(detail)}" role="button" tabindex="0" title="عرض التفاصيل">
    <div class="cashbox-top"><span>${esc(label)}</span><span class="stat-icon">${icon}</span></div>
    <div class="cashbox-values">
      ${CONFIG.CURRENCY_CODES.map(code => `<div class="balance-line"><span>${code}</span><strong>${money(balances[code], code)}</strong></div>`).join('')}
    </div>
    <div class="cashbox-total"><span>${esc(hint)}</span><strong>${moneyBase(balances.base)}</strong></div>
  </div>`;
}

function renderCashBoxes() {
  const summary = cashBoxSummary();
  return `<div class="cashbox-grid" id="cashbox-summary">
    ${cashBoxCard('الصندوق وحده', summary.cashbox, '▥', '#ee1c27', 'صندوق النقدية (صندوق المركز)', 'cashbox')}
    ${cashBoxCard('المحافظ وحدها', summary.wallets, '◫', '#4e7185', 'المحافظ الإلكترونية الثماني', 'wallets')}
    ${cashBoxCard('الشامل', summary.total, '◈', '#417b59', 'الصندوق + المحافظ + عهدة المدير', 'total')}
  </div>`;
}

const CASHBOX_DETAIL_LABEL = {
  cashbox: 'تفاصيل الصندوق النقدي',
  wallets: 'تفاصيل المحافظ الإلكترونية',
  custody: 'تفاصيل عهدة المدير',
  total: 'التفاصيل الشاملة للنقدية',
};

function cashboxGroupWallets(kind) {
  const wallets = getCollection('wallets').filter(w => w.active !== false);
  if (kind === 'cashbox') return wallets.filter(w => w.type === 'cashbox');
  if (kind === 'wallets') return wallets.filter(w => w.type === 'ewallet');
  if (kind === 'custody') return wallets.filter(w => w.type === 'custody');
  return wallets;
}

export function openCashBoxDetails(kind = 'total') {
  const wallets = cashboxGroupWallets(kind);
  const rows = wallets.map(wallet => ({ wallet, balances: walletBalances(wallet.id) }));
  const totals = rows.reduce((acc, row) => {
    for (const code of CONFIG.CURRENCY_CODES) acc[code] += Number(row.balances[code]) || 0;
    acc.base += Number(row.balances.base) || 0;
    return acc;
  }, { YER: 0, SAR: 0, USD: 0, base: 0 });
  const date = getSelectedDate();
  const movement = cashMovement({ from: date, to: date });
  const title = CASHBOX_DETAIL_LABEL[kind] || CASHBOX_DETAIL_LABEL.total;
  openModal({
    title,
    size: 'xwide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `<div class="wide">
      <div class="modal-note">أرصدة كل حساب بالعملات الثلاث كما هي الآن. التاريخ المحدد في الأعلى: ${esc(dateText(date))}.</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>الحساب</th><th>النوع</th><th>YER</th><th>SAR</th><th>USD</th><th>القيمة بالريال</th><th>داخل اليوم</th><th>خارج اليوم</th></tr></thead>
          <tbody>${rows.length ? rows.map(({ wallet, balances }) => {
            const entry = movement.byWallet.get(wallet.id) || { in: { YER: 0, SAR: 0, USD: 0 }, out: { YER: 0, SAR: 0, USD: 0 } };
            return `<tr>
              <td><strong>${esc(wallet.name)}</strong></td>
              <td>${esc(walletTypeLabel(wallet.type))}</td>
              <td>${esc(money(balances.YER, 'YER'))}</td>
              <td>${esc(money(balances.SAR, 'SAR'))}</td>
              <td>${esc(money(balances.USD, 'USD'))}</td>
              <td><strong>${esc(moneyBase(balances.base))}</strong></td>
              <td class="positive">${esc(multiMoney(entry.in))}</td>
              <td class="negative">${esc(multiMoney(entry.out))}</td>
            </tr>`;
          }).join('') : `<tr><td colspan="8"><div class="empty-state">لا توجد حسابات في هذه المجموعة.</div></td></tr>`}</tbody>
        </table>
      </div>
      <div class="wallet-total" style="margin-top:10px">
        <span>إجمالي المجموعة (${CONFIG.CURRENCY_CODES.join(' / ')})</span>
        <strong>${moneyBase(totals.base)}</strong>
      </div>
      <div class="statement-summary" style="margin-top:10px">
        ${CONFIG.CURRENCY_CODES.map(code => `<div><span>${code}</span><strong>${esc(money(totals[code], code))}</strong></div>`).join('')}
      </div>
    </div>`,
  });
}

function invoiceDetailRows(invoices) {
  return invoices.map(inv => [
    esc(inv.number),
    esc(inv.customerName || '—'),
    esc(invoiceTypeLabel(inv.type)),
    esc(money(invoiceTotal(inv), inv.currency)),
    esc(money(invoicePaid(inv.id), inv.currency)),
    esc(money(invoiceDue(inv), inv.currency)),
    esc(invoiceStatusLabel(invoiceStatus(inv))),
  ]);
}

function detailTable(headers, rows) {
  return `<div class="table-wrap"><table>
    <thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.length ? rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${headers.length}"><div class="empty-state">لا توجد بيانات.</div></td></tr>`}</tbody>
  </table></div>`;
}

export function openStatDetails(kind, date = getSelectedDate()) {
  const invoices = getCollection('invoices').filter(i => i.date === date);
  const active = invoices.filter(i => !i.cancelledAt);
  const payments = getCollection('payments').filter(p => p.date === date);
  let title = 'تفاصيل';
  let body = '';
  if (kind === 'invoices') {
    title = `تفاصيل فواتير ${dateText(date)}`;
    body = detailTable(['الرقم', 'العميل', 'النوع', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'], invoiceDetailRows(invoices));
  } else if (kind === 'sales') {
    const total = active.reduce((t, inv) => t + invoiceTotal(inv), 0);
    const paid = active.reduce((t, inv) => t + invoicePaid(inv.id), 0);
    title = `تفاصيل المبيعات ${dateText(date)}`;
    body = `<div class="statement-summary">
        <div><span>إجمالي المبيعات</span><strong>${esc(moneyBase(active.reduce((t, inv) => t + baseAmount(inv, invoiceTotal(inv)), 0)))}</strong></div>
        <div><span>المحصّل</span><strong>${esc(moneyBase(paid))}</strong></div>
        <div><span>المتبقي آجل</span><strong>${esc(moneyBase(active.reduce((t, inv) => t + baseAmount(inv, invoiceDue(inv)), 0)))}</strong></div>
      </div>${detailTable(['الرقم', 'العميل', 'النوع', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'], invoiceDetailRows(active))}`;
  } else if (kind === 'collections') {
    title = `تفاصيل التحصيل ${dateText(date)}`;
    body = detailTable(['العميل', 'المبلغ', 'العملة', 'الخزنة/المحفظة', 'نوع السند', 'ملاحظة'], payments.map(p => [
      esc(p.customerName || '—'), esc(money(p.amount, p.currency)), p.currency, esc(p.walletName || walletName(p.walletId)), esc(p.voucherType || '—'), esc(p.note || '—'),
    ]));
  } else if (kind === 'wallets') {
    openCashBoxDetails('total');
    return;
  } else if (kind === 'credit' || kind === 'due') {
    const list = kind === 'credit'
      ? active.filter(inv => invoiceDue(inv) > 0.005)
      : getCollection('invoices').filter(inv => !inv.cancelledAt && invoiceDue(inv) > 0.005);
    title = kind === 'credit' ? `الآجل الجديد ${dateText(date)}` : 'إجمالي المستحق على العملاء';
    body = detailTable(['الرقم', 'التاريخ', 'العميل', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'], list.map(inv => [
      inv.number, esc(dateText(inv.date)), esc(inv.customerName || '—'), esc(money(invoiceTotal(inv), inv.currency)),
      esc(money(invoicePaid(inv.id), inv.currency)), esc(money(invoiceDue(inv), inv.currency)), invoiceStatusLabel(invoiceStatus(inv)),
    ]));
  } else if (kind === 'net') {
    const movement = cashMovement({ from: date, to: date });
    title = `صافي حركة النقد ${dateText(date)}`;
    body = `<div class="statement-summary">
        <div><span>الداخل</span><strong class="positive">${esc(multiMoney(movement.inflow))}</strong></div>
        <div><span>الخارج</span><strong class="negative">${esc(multiMoney(movement.outflow))}</strong></div>
        <div><span>الصافي بالريال</span><strong>${esc(moneyBase(movement.netBase))}</strong></div>
      </div>${detailTable(['بند', 'القيمة بالريال'], [
        ['تحصيل الفواتير', esc(moneyBase(movement.invoiceCollections.base))],
        ['المصروفات', esc(moneyBase(movement.expenses.base))],
        ['سداد الموردين', esc(moneyBase(movement.supplierPayments.base))],
        ['سحوبات العمال', esc(moneyBase(movement.workerAdvances.base))],
        ['الرواتب', esc(moneyBase(movement.salaries.base))],
        ['التحويلات', esc(moneyBase(movement.transfers.base))],
      ])}`;
  } else if (kind.startsWith('outflow') || kind === 'cashbox' || kind === 'walletsOut' || kind === 'totalOut') {
    const groups = kind.replace('outflow-', '');
    const all = outflowRowsForDate(date);
    const byId = new Map(getCollection('wallets').map(w => [w.id, w]));
    const filtered = all.filter(row => {
      if (groups === 'total') return true;
      const wallet = byId.get(row.walletId);
      if (groups === 'cashbox') return wallet?.type === 'cashbox';
      if (groups === 'wallets') return wallet?.type === 'ewallet';
      return true;
    });
    const totals = { YER: 0, SAR: 0, USD: 0 };
    for (const row of filtered) totals[row.currency] = round((totals[row.currency] || 0) + row.amount, 2);
    title = groups === 'cashbox' ? 'خارج الصندوق' : groups === 'wallets' ? 'خارج المحافظ' : 'إجمالي الخارج الشامل';
    body = `<div class="statement-summary">
        ${CONFIG.CURRENCY_CODES.map(code => `<div><span>${code}</span><strong>${esc(money(totals[code], code))}</strong></div>`).join('')}
      </div>${detailTable(['النوع', 'البيان', 'الخزنة/المحفظة', 'المبلغ', 'العملة'], filtered.map(row => [
        esc(row.type), esc(row.label), esc(row.walletName), esc(money(row.amount, row.currency)), row.currency,
      ]))}`;
  }
  openModal({ title, size: 'xwide', hideSubmit: true, cancelLabel: 'إغلاق', body: `<div class="wide">${body}</div>` });
}

function renderNotifications(date) {
  const rows = operationNotifications(date, 10);  if (!rows.length) return '<div class="live-strip-empty">لا توجد عمليات مسجلة اليوم بعد.</div>';
  return rows.map(row => `<div class="live-chip">
    <span class="live-chip-icon">${row.icon}</span>
    <div class="live-chip-body">
      <strong>${esc(row.title)}</strong>
      <small>${esc(row.by)} · ${esc(dateTimeText(row.at))} · ${esc(row.type)}</small>
    </div>
    <span class="live-chip-amount">${esc(money(row.amount, row.currency))}</span>
  </div>`).join('');
}

function renderPaymentBreakdown(date) {
  const movement = cashMovement({ from: date, to: date });
  const wallets = getCollection('wallets').filter(w => w.active !== false);
  const rows = wallets.map(wallet => {
    const entry = movement.byWallet.get(wallet.id) || { in: { YER: 0, SAR: 0, USD: 0 }, out: { YER: 0, SAR: 0, USD: 0 } };
    return `
      <div class="payment-row">
        <span class="payment-name"><i class="dot" style="--dot:#ee1c27"></i>${esc(wallet.name)}<small class="mini-label">${esc(walletTypeLabel(wallet.type))}</small></span>
        <span class="payment-flow"><span class="positive">+ ${multiMoney(entry.in)}</span><span class="negative">− ${multiMoney(entry.out)}</span></span>
      </div>`;
  }).join('');
  const creditInvoices = activeInvoices().filter(i => i.date === date);
  const creditTotal = creditInvoices.reduce((total, inv) => total + invoiceDue(inv), 0);
  return `
    ${rows || '<div class="empty-state">لا توجد محافظ مضافة</div>'}
    <div class="payment-row">
      <span class="payment-name"><i class="dot" style="--dot:#bd8d3d"></i>آجل على العملاء</span>
      <strong>${money(creditTotal, 'YER')}</strong>
    </div>
    <div class="wallet-total"><span>صافي حركة النقد اليوم (كل العملات)</span><strong class="${movement.netBase >= 0 ? 'positive' : 'negative'}">${moneyBase(movement.netBase)}</strong></div>
    <div class="muted-block" style="margin-top:8px">يشمل التحصيل، المصروفات، سداد الموردين، السحوبات، الرواتب، والتحويلات بين المحافظ مع العمولة. يتحدّث الملخص فوراً بعد أي تحويل.</div>`;
}

function renderWalletCards() {
  const wallets = getCollection('wallets').filter(w => w.active !== false);
  if (!wallets.length) return '<div class="empty-state">لا توجد محافظ. أضفها من الإعدادات.</div>';
  return wallets.map(wallet => {
    const balances = walletBalances(wallet.id);
    return `
      <div class="wallet-mini" data-wallet-card="${esc(wallet.id)}" title="فتح إعدادات المحافظ">
        <span>${esc(wallet.name)}</span>
        <span class="wallet-type">${esc(walletTypeLabel(wallet.type))}</span>
        <div class="balance-list">
          ${CONFIG.CURRENCY_CODES.map(code => `<div class="balance-line"><span>${code}</span><strong>${money(balances[code], code)}</strong></div>`).join('')}
          <div class="balance-line total"><span>القيمة بالريال</span><strong>${moneyBase(balances.base)}</strong></div>
        </div>
      </div>`;
  }).join('');
}

function renderAlerts() {
  const dueCustomers = totalCustomerDueBase();
  const dueSuppliers = totalSupplierDueBase();
  const unpaid = activeInvoices().filter(i => invoiceDue(i) > 0.005);
  const cancelled = getCollection('invoices').filter(i => i.cancelledAt);
  const totalWallets = totalWalletBalances();
  const sync = getSyncStatus();
  const alerts = [];
  if (dueCustomers > 0) alerts.push({ label: 'مستحقات العملاء', value: moneyBase(dueCustomers), dot: 'red', action: 'customers' });
  if (dueSuppliers > 0) alerts.push({ label: 'مستحقات الموردين', value: moneyBase(dueSuppliers), dot: 'red', action: 'suppliers' });
  if (unpaid.length) alerts.push({ label: 'فواتير غير مسددة', value: `${unpaid.length} فاتورة`, dot: '', action: 'deferred' });
  if (cancelled.length) alerts.push({ label: 'فواتير ملغاة', value: `${cancelled.length} فاتورة`, dot: '', action: 'reports' });
  if (totalWallets.base < 0) alerts.push({ label: 'رصيد المحافظ سالب', value: moneyBase(totalWallets.base), dot: 'red', action: 'settings' });
  if (sync.state === 'error') alerts.push({ label: 'مزامنة السحابة', value: sync.message || 'خطأ', dot: 'red', action: 'settings' });
  if (!alerts.length) alerts.push({ label: 'كل الأمور منتظمة', value: 'لا توجد ذمم مفتوحة', dot: 'green', action: '' });
  return `
    ${alerts.map(a => `<div class="alert-row" ${a.action ? `data-goto="${a.action}" style="cursor:pointer"` : ''}><span class="alert-label"><i class="alert-dot ${a.dot}"></i>${esc(a.label)}</span><strong>${esc(a.value)}</strong></div>`).join('')}
    <div class="quick-actions">
      ${can('invoices.create') ? '<button type="button" data-quick="new-invoice">＋ فاتورة جديدة</button>' : ''}
      ${can('payments.create') ? '<button type="button" data-quick="new-payment">＋ تحصيل</button>' : ''}
      ${can('suppliers.manage') ? '<button type="button" data-quick="supplier-payment">＋ سداد مورد</button>' : ''}
      ${can('workers.manage') ? '<button type="button" data-quick="new-advance">＋ سحبة موظف</button>' : ''}
      ${can('expenses.manage') ? '<button type="button" data-quick="new-expense">＋ مصروف</button>' : ''}
      ${can('salaries.pay') ? '<button type="button" data-quick="pay-salary">＋ راتب</button>' : ''}
    </div>`;
}

function renderActivity(date) {
  const all = buildActivity(date);
  const visible = all.slice(0, activityLimit);
  const more = all.length > visible.length;
  return `
    ${visible.length ? visible.map(item => `
      <div class="activity-item" data-activity-id="${esc(item.id)}">
        <div class="activity-type">${item.icon}</div>
        <div>
          <div class="activity-title">${esc(item.title)}</div>
          <div class="activity-sub">${esc(item.sub)}</div>
        </div>
        <div class="activity-amount">
          <strong class="${item.cancelled ? 'muted' : item.positive ? 'positive' : 'negative'}">${item.cancelled ? '' : item.positive ? '+' : '−'}${money(item.amount, item.currency)}</strong>
          <small>${moneyBase(item.base)}</small>
        </div>
      </div>`).join('') : '<div class="empty-state">لا توجد حركة مسجلة لهذا التاريخ. ابدأ بإنشاء أول فاتورة.</div>'}
    ${more ? `<div class="load-more-row"><button type="button" class="secondary-button small-button" data-load-more>قراءة المزيد (${all.length - visible.length})</button></div>` : ''}`;
}

function renderDashboard(section) {
  const date = getSelectedDate();
  const user = currentUser();
  section.innerHTML = `
    <div class="live-strip">
      <div class="live-strip-head"><span class="live-dot">مباشر</span><strong>آخر عمليات الموظفين اليوم</strong></div>
      <div class="live-strip-body" id="live-notifications">${renderNotifications(date)}</div>
    </div>
    ${renderStats(date)}
    ${renderCashBoxes()}
    ${renderOutflowBoxes(date)}
    <div class="dashboard-grid">
      <article class="panel">
        <div class="panel-heading">
          <div><h2>آخر حركة اليوم</h2><p>كل الحركات: الفواتير، التحصيل، المصروفات، الموردون، السحوبات، الرواتب والتحويلات</p></div>
          <button class="text-button" type="button" data-goto="reports">عرض التقرير ←</button>
        </div>
        <div id="recent-activity">${renderActivity(date)}</div>
      </article>
      <article class="panel balance-panel">
        <div class="panel-heading"><div><h2>ملخص التحصيل</h2><p>داخل وخارج كل محفظة حسب العملة</p></div><span class="live-dot">مباشر</span></div>
        ${renderPaymentBreakdown(date)}
      </article>
    </div>
    <div class="bottom-grid">
      <article class="panel">
        <div class="panel-heading"><div><h2>المحافظ والبنوك</h2><p>كل محفظة تحمل ثلاثة أرصدة: YER / SAR / USD</p></div><button class="text-button" type="button" data-goto="settings">إدارة المحافظ ←</button></div>
        <div id="wallet-cards" class="wallet-cards">${renderWalletCards()}</div>
      </article>
      <article class="panel">
        <div class="panel-heading"><div><h2>تنبيه المتابعة</h2><p>أمور تستحق المراجعة</p></div><button class="text-button" type="button" data-goto="reports">التقارير ←</button></div>
        <div id="alerts">${renderAlerts()}</div>
      </article>
    </div>
    <div class="muted-block" style="margin-top:12px">مرحباً ${esc(user?.fullName || '')} — ${esc(getSettings().center?.name || CONFIG.APP_NAME)}. تُحفظ الحركات محلياً فوراً في IndexedDB، وتُزامن مع السحابة تلقائياً عند تفعيل Supabase.</div>
  `;
  bindDashboard(section);
}

function openNewInvoiceMenu() {
  const invoice = getSettings().invoice || {};
  const typeLabels = {
    wash: invoice.typeWash || 'فاتورة غسيل',
    purchase: invoice.typePurchase || 'فاتورة شراء من مورد',
    other: invoice.typeOther || 'فاتورة أخرى',
  };
  const { form, root } = openModal({
    title: 'فاتورة جديدة — اختر النوع',
    size: 'wide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `
      <div class="wide">
        <div class="modal-note">اختر نوع الفاتورة المناسب. فاتورة الشراء من مورد تُسجَّل كمصروف/مشتريات، وباقي الأنواع كفاتورة خدمة.</div>
        <div class="print-choice-grid">
          <button type="button" class="print-choice" data-invoice-kind="wash">
            <span class="print-choice-icon">◇</span><strong>${esc(typeLabels.wash)}</strong><small>خدمات الغسيل والتلميع والصيانة السريعة</small>
          </button>
          <button type="button" class="print-choice" data-invoice-kind="purchase">
            <span class="print-choice-icon">⇄</span><strong>${esc(typeLabels.purchase)}</strong><small>تسجيل مشتريات ومصروفات على حساب مورد</small>
          </button>
          <button type="button" class="print-choice" data-invoice-kind="other">
            <span class="print-choice-icon">▤</span><strong>${esc(typeLabels.other)}</strong><small>خدمة مخصصة أو بيع متنوع</small>
          </button>
        </div>
      </div>`,
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelectorAll('[data-invoice-kind]').forEach(btn => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.invoiceKind;
          closeModal();
          if (kind === 'purchase') runAction('new-expense', { purchase: true });
          else runAction('new-invoice', { type: kind });
        });
      });
    },
  });
  return { form, root };
}

function bindDashboard(section) {
  section.querySelectorAll('[data-goto]').forEach(btn => {
    btn.addEventListener('click', () => setPage(btn.dataset.goto));
  });
  section.querySelectorAll('[data-stat-goto]').forEach(card => {
    card.style.cursor = 'pointer';
    card.addEventListener('click', () => setPage(card.dataset.statGoto));
  });
  section.querySelectorAll('[data-quick]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.quick === 'new-invoice') { openNewInvoiceMenu(); return; }
      const map = {
        'new-payment': 'new-payment',
        'supplier-payment': 'supplier-payment',
        'new-expense': 'new-expense',
        'new-advance': 'new-advance',
        'pay-salary': 'pay-salary',
      };
      if (!runAction(map[btn.dataset.quick])) toast('هذه العملية غير متاحة حالياً.', 'error');
    });
  });
  section.querySelectorAll('[data-cashbox-detail]').forEach(card => {
    card.addEventListener('click', () => openCashBoxDetails(card.dataset.cashboxDetail));
    card.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openCashBoxDetails(card.dataset.cashboxDetail);
      }
    });
  });
  section.querySelectorAll('[data-outflow-detail]').forEach(card => {
    card.addEventListener('click', () => openStatDetails(`outflow-${card.dataset.outflowDetail}`));
    card.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openStatDetails(`outflow-${card.dataset.outflowDetail}`);
      }
    });
  });
  section.querySelectorAll('[data-stat-detail]').forEach(card => {
    const open = () => openStatDetails(card.dataset.statDetail);
    card.addEventListener('click', open);
    card.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
    });
  });
  section.querySelectorAll('[data-wallet-card]').forEach(card => {
    card.addEventListener('click', () => setPage('settings'));
  });
  section.querySelector('[data-load-more]')?.addEventListener('click', () => {
    activityLimit += 12;
    renderDashboard(section);
  });
  section.querySelector('#recent-activity')?.addEventListener('click', event => {
    const row = event.target.closest('[data-activity-id]');
    if (!row) return;
    const activity = buildActivity(getSelectedDate()).find(item => item.id === row.dataset.activityId);
    if (!activity) return;
    if (activity.action === 'view-invoice') runAction('view-invoice', activity.id);
    else if (activity.action === 'view-customer' && activity.actionId) runAction('view-customer', activity.actionId);
    else if (activity.action === 'edit-expense') runAction('edit-expense', activity.id);
    else if (activity.action === 'edit-supplier-payment') runAction('edit-supplier-payment', activity.id);
    else if (activity.action === 'edit-advance') runAction('edit-advance', activity.id);
    else if (activity.action === 'edit-salary') runAction('edit-salary', activity.id);
    else if (activity.action === 'edit-transfer') runAction('edit-transfer', activity.id);
  });
}

registerPage('dashboard', renderDashboard);
registerAction('new-invoice-menu', () => openNewInvoiceMenu());
