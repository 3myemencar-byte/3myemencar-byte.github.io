import { CONFIG } from '../config.js';
import {
  getCollection, getSettings, money, moneyBase, toBase, balancesBase, convert,
  invoiceTotal, invoicePaid, invoiceDue, invoiceStatus, invoiceStatusLabel,
  activeInvoices, customerBalances, supplierBalances, totalCustomerDueBase,
  totalSupplierDueBase, totalWalletBalances, walletBalances, walletTypeLabel,
  workerPayroll, cashMovement, rateOf, walletOutflows, walletName,
  customerInvoices, customerPayments, supplierExpenses, supplierPayments,
  walletStatement, walletStatementTotals,
} from '../core/db.js';
import { can } from '../core/auth.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, toast,
  getSelectedDate,
} from '../ui/layout.js';
import { buildReportDocument, printReportDocument } from '../ui/printing.js';
import { exportTableToExcel, exportHtmlAsPdf } from '../ui/exports.js';
import {
  esc, dateText, today, currentMonth, monthText, round, formatNumber, num, inRange,
  groupBy, sortByDateDesc,
} from '../core/utils.js';

const TABS = [
  { key: 'summary', label: 'ملخص عام', icon: '▤' },
  { key: 'sales', label: 'المبيعات', icon: '◇' },
  { key: 'expenses', label: 'المصروفات', icon: '↗' },
  { key: 'customers', label: 'العملاء', icon: '◷' },
  { key: 'suppliers', label: 'الموردون', icon: '⇄' },
  { key: 'workers', label: 'العمال', icon: '♙' },
  { key: 'wallets', label: 'المحافظ', icon: '▥' },
  { key: 'statement', label: 'كشف حساب مفصل', icon: '▤' },
  { key: 'comprehensive', label: 'كشف شامل', icon: '◈' },
  { key: 'outflows', label: 'خروج النقدية', icon: '↗' },
  { key: 'profit', label: 'الأرباح', icon: '◈' },
  { key: 'daily', label: 'الحركة اليومية', icon: '▦' },
];

function firstOfMonth() {
  const d = new Date();
  d.setDate(1);
  return today(d);
}

let activeReport = 'summary';
let filters = { from: firstOfMonth(), to: today() };
let statementType = 'customer';
let statementId = '';
let outflowWallet = 'all';
let outflowCurrency = 'all';

function inPeriod(date) {
  return inRange(date, filters.from, filters.to);
}

function baseSum(items, getter) {
  return round(items.reduce((total, item) => total + getter(item), 0), 2);
}

/* ─────────────────────────── Report builders ─────────────────────────── */

function summaryReport() {
  const invoices = activeInvoices().filter(inv => inPeriod(inv.date));
  const expenses = getCollection('expenses').filter(e => inPeriod(e.date));
  const cash = cashMovement(filters);
  const salesBase = baseSum(invoices, inv => toBase(invoiceTotal(inv), inv.currency, inv.exchangeRate));
  const paidBase = baseSum(invoices, inv => toBase(invoicePaid(inv.id), inv.currency, inv.exchangeRate));
  const dueBase = baseSum(invoices, inv => toBase(invoiceDue(inv), inv.currency, inv.exchangeRate));
  const expenseAccrual = baseSum(expenses, e => toBase(e.amount, e.currency, e.exchangeRate));
  const profitAccrual = round(salesBase - expenseAccrual, 2);
  const receivables = totalCustomerDueBase();
  const payables = totalSupplierDueBase();
  const wallets = totalWalletBalances();

  return {
    key: 'summary',
    title: 'التقرير المالي العام',
    subtitle: `من ${dateText(filters.from)} إلى ${dateText(filters.to)}`,
    meta: [`عدد الفواتير: ${formatNumber(invoices.length, 0)}`, 'الأساس النقدي يستثني الآجل حتى التحصيل'],
    summary: [
      { label: 'المبيعات (استحقاق)', value: moneyBase(salesBase), icon: '◇', accent: '#417b59' },
      { label: 'التحصيل النقدي', value: moneyBase(cash.inflowBase), icon: '↙', accent: '#4e7185' },
      { label: 'ذمم العملاء الحالية', value: moneyBase(receivables), icon: '◷', accent: '#b94d41' },
      { label: 'ذمم الموردين الحالية', value: moneyBase(payables), icon: '⇄', accent: '#bd8d3d' },
    ],
    headers: ['البند', 'أساس الاستحقاق', 'الأساس النقدي'],
    rows: [
      ['المبيعات والإيرادات', moneyBase(salesBase), moneyBase(cash.inflowBase)],
      ['المصروفات والمدفوعات', moneyBase(expenseAccrual), moneyBase(cash.outflowBase)],
      ['الصافي', moneyBase(profitAccrual), moneyBase(cash.netBase)],
      ['رصيد المحافظ الحالي', '—', moneyBase(wallets.base)],
    ],
    totalRow: null,
    note: 'أساس الاستحقاق يحتسب الفواتير والمصروفات بتاريخها أياً كان التحصيل. الأساس النقدي يحتسب ما دخل وخرج من المحافظ فعلياً فقط.',
    orientation: 'portrait',
    excelRows: [
      ['المبيعات والإيرادات', salesBase, cash.inflowBase],
      ['المصروفات والمدفوعات', expenseAccrual, cash.outflowBase],
      ['الصافي', profitAccrual, cash.netBase],
      ['رصيد المحافظ الحالي', '', wallets.base],
    ],
  };
}

function salesReport() {
  const invoices = sortByDateDesc(activeInvoices().filter(inv => inPeriod(inv.date)));
  const salesBase = baseSum(invoices, inv => toBase(invoiceTotal(inv), inv.currency, inv.exchangeRate));
  const paidBase = baseSum(invoices, inv => toBase(invoicePaid(inv.id), inv.currency, inv.exchangeRate));
  const dueBase = baseSum(invoices, inv => toBase(invoiceDue(inv), inv.currency, inv.exchangeRate));
  const rows = invoices.map(inv => {
    const vehicle = inv.vehicle || {};
    return [
      inv.number,
      dateText(inv.date),
      inv.customerName || 'عميل نقدي',
      [vehicle.make, vehicle.model, vehicle.plate].filter(Boolean).join(' ') || '—',
      money(invoiceTotal(inv), inv.currency),
      money(invoicePaid(inv.id), inv.currency),
      money(invoiceDue(inv), inv.currency),
      invoiceStatusLabel(invoiceStatus(inv)),
    ];
  });
  return {
    key: 'sales',
    title: 'تقرير المبيعات والفواتير',
    subtitle: `من ${dateText(filters.from)} إلى ${dateText(filters.to)}`,
    meta: [`عدد الفواتير: ${formatNumber(invoices.length, 0)}`],
    summary: [
      { label: 'إجمالي المبيعات', value: moneyBase(salesBase), icon: '◇', accent: '#417b59' },
      { label: 'المحصّل', value: moneyBase(paidBase), icon: '↙', accent: '#4e7185' },
      { label: 'المتبقي', value: moneyBase(dueBase), icon: '◷', accent: '#b94d41' },
      { label: 'متوسط الفاتورة', value: moneyBase(invoices.length ? salesBase / invoices.length : 0), icon: '◈', accent: '#ee1c27' },
    ],
    headers: ['رقم الفاتورة', 'التاريخ', 'العميل', 'السيارة', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
    rows,
    totalRow: ['الإجمالي', '', '', '', moneyBase(salesBase), moneyBase(paidBase), moneyBase(dueBase), ''],
    note: 'الفواتير الملغاة غير مشمولة في هذا التقرير.',
    orientation: 'landscape',
    excelRows: invoices.map(inv => [
      inv.number, inv.date, inv.customerName || 'عميل نقدي',
      [inv.vehicle?.make, inv.vehicle?.model, inv.vehicle?.plate].filter(Boolean).join(' ') || '',
      invoiceTotal(inv), invoicePaid(inv.id), invoiceDue(inv), invoiceStatusLabel(invoiceStatus(inv)), inv.currency,
    ]),
  };
}

function expensesReport() {
  const expenses = sortByDateDesc(getCollection('expenses').filter(e => inPeriod(e.date)));
  const total = baseSum(expenses, e => toBase(e.amount, e.currency, e.exchangeRate));
  const paid = baseSum(expenses, e => toBase(e.paidAmount, e.currency, e.exchangeRate));
  const due = round(total - paid, 2);
  const rows = expenses.map(e => [
    dateText(e.date), e.categoryName || '—', e.item || '—', e.supplierName || '—',
    money(e.amount, e.currency), money(e.paidAmount, e.currency),
    money(Math.max(0, num(e.amount) - num(e.paidAmount)), e.currency), e.walletName || '—',
  ]);
  return {
    key: 'expenses',
    title: 'تقرير المصروفات',
    subtitle: `من ${dateText(filters.from)} إلى ${dateText(filters.to)}`,
    meta: [`عدد المصروفات: ${formatNumber(expenses.length, 0)}`],
    summary: [
      { label: 'إجمالي المصروفات', value: moneyBase(total), icon: '↗', accent: '#b94d41' },
      { label: 'المدفوع نقداً', value: moneyBase(paid), icon: '↙', accent: '#4e7185' },
      { label: 'الآجل للموردين', value: moneyBase(due), icon: '◷', accent: '#bd8d3d' },
      { label: 'عدد البنود', value: formatNumber(expenses.length, 0), icon: '▤', accent: '#ee1c27' },
    ],
    headers: ['التاريخ', 'البند', 'الوصف', 'المورد', 'الإجمالي', 'المدفوع', 'المتبقي', 'الخزنة'],
    rows,
    totalRow: ['الإجمالي', '', '', '', moneyBase(total), moneyBase(paid), moneyBase(due), ''],
    note: 'المتبقي هنا يمثل الجزء الآجل قبل احتساب دفعات سداد الموردين اللاحقة.',
    orientation: 'landscape',
    excelRows: expenses.map(e => [
      e.date, e.categoryName || '', e.item || '', e.supplierName || '',
      num(e.amount), num(e.paidAmount), Math.max(0, num(e.amount) - num(e.paidAmount)), e.walletName || '', e.currency,
    ]),
  };
}

function customersReport() {
  const prefs = getSettings().report || {};
  const showPhones = prefs.showPhones !== false;
  const showOpening = prefs.showOpening !== false;
  const rowsData = getCollection('customers').map(c => ({ c, b: customerBalances(c.id) }))
    .sort((a, b) => b.b.dueBase - a.b.dueBase);
  const due = round(rowsData.reduce((t, r) => t + r.b.dueBase, 0), 2);
  const credit = round(rowsData.reduce((t, r) => t + r.b.creditBase, 0), 2);
  const sales = round(rowsData.reduce((t, r) => t + balancesBase(r.b.sales), 0), 2);
  const paid = round(rowsData.reduce((t, r) => t + balancesBase(r.b.paid), 0), 2);
  const headers = ['العميل'];
  if (showPhones) headers.push('الهاتف');
  if (showOpening) headers.push('الرصيد الافتتاحي');
  headers.push('المبيعات', 'المحصّل', 'رصيد مقدم', 'المستحق');
  const rows = rowsData.map(({ c, b }) => {
    const row = [c.name];
    if (showPhones) row.push(c.phone || '—');
    if (showOpening) row.push(moneyBase(balancesBase(b.opening)));
    row.push(moneyBase(balancesBase(b.sales)), moneyBase(balancesBase(b.paid)), moneyBase(b.creditBase), moneyBase(b.dueBase));
    return row;
  });
  const totalRow = ['الإجمالي'];
  if (showPhones) totalRow.push('');
  if (showOpening) totalRow.push('');
  totalRow.push(moneyBase(sales), moneyBase(paid), moneyBase(credit), moneyBase(due));
  return {
    key: 'customers',
    title: 'تقرير أرصدة العملاء',
    subtitle: `كما في ${dateText(today())}`,
    meta: ['الأرصدة الحالية وليست مقيدة بفترة'],
    summary: [
      { label: 'إجمالي المبيعات', value: moneyBase(sales), icon: '◇', accent: '#417b59' },
      { label: 'إجمالي المحصّل', value: moneyBase(paid), icon: '↙', accent: '#4e7185' },
      { label: 'المستحق', value: moneyBase(due), icon: '◷', accent: '#b94d41' },
      { label: 'أرصدة مقدمة', value: moneyBase(credit), icon: '↗', accent: '#417b59' },
    ],
    headers,
    rows,
    totalRow,
    note: 'الرصيد الافتتاحي يمثل ذمماً سابقة تم ترحيلها عند بدء استخدام النظام.',
    orientation: 'landscape',
    excelRows: rowsData.map(({ c, b }) => {
      const row = [c.name];
      if (showPhones) row.push(c.phone || '');
      if (showOpening) row.push(balancesBase(b.opening));
      row.push(balancesBase(b.sales), balancesBase(b.paid), b.creditBase, b.dueBase);
      return row;
    }),
  };
}

function suppliersReport() {
  const prefs = getSettings().report || {};
  const showPhones = prefs.showPhones !== false;
  const showOpening = prefs.showOpening !== false;
  const rowsData = getCollection('suppliers').map(s => ({ s, b: supplierBalances(s.id) }))
    .sort((a, b) => b.b.dueBase - a.b.dueBase);
  const due = round(rowsData.reduce((t, r) => t + r.b.dueBase, 0), 2);
  const purchases = round(rowsData.reduce((t, r) => t + balancesBase(r.b.purchases), 0), 2);
  const paid = round(rowsData.reduce((t, r) => t + balancesBase(r.b.paid), 0), 2);
  const headers = ['المورد'];
  if (showPhones) headers.push('الهاتف');
  if (showOpening) headers.push('الرصيد الافتتاحي');
  headers.push('المشتريات', 'المسدّد', 'المستحق');
  const rows = rowsData.map(({ s, b }) => {
    const row = [s.name];
    if (showPhones) row.push(s.phone || '—');
    if (showOpening) row.push(moneyBase(balancesBase(b.opening)));
    row.push(moneyBase(balancesBase(b.purchases)), moneyBase(balancesBase(b.paid)), moneyBase(b.dueBase));
    return row;
  });
  const totalRow = ['الإجمالي'];
  if (showPhones) totalRow.push('');
  if (showOpening) totalRow.push('');
  totalRow.push(moneyBase(purchases), moneyBase(paid), moneyBase(due));
  return {
    key: 'suppliers',
    title: 'تقرير أرصدة الموردين',
    subtitle: `كما في ${dateText(today())}`,
    meta: ['الأرصدة الحالية وليست مقيدة بفترة'],
    summary: [
      { label: 'إجمالي المشتريات', value: moneyBase(purchases), icon: '◈', accent: '#4e7185' },
      { label: 'إجمالي المسدّد', value: moneyBase(paid), icon: '↙', accent: '#417b59' },
      { label: 'المستحق للموردين', value: moneyBase(due), icon: '↗', accent: '#b94d41' },
      { label: 'عدد الموردين', value: formatNumber(rowsData.length, 0), icon: '⇄', accent: '#ee1c27' },
    ],
    headers,
    rows,
    totalRow,
    note: 'المشتريات تشمل المصروفات النقدية والآجلة المرتبطة بالموردين.',
    orientation: 'landscape',
    excelRows: rowsData.map(({ s, b }) => {
      const row = [s.name];
      if (showPhones) row.push(s.phone || '');
      if (showOpening) row.push(balancesBase(b.opening));
      row.push(balancesBase(b.purchases), balancesBase(b.paid), b.dueBase);
      return row;
    }),
  };
}

function workersReport() {
  const month = (filters.from || currentMonth()).slice(0, 7);
  const rowsData = getCollection('workers').map(w => ({ w, p: workerPayroll(w.id, month) }));
  const gross = round(rowsData.reduce((t, r) => t + toBase(r.p.gross, r.p.currency), 0), 2);
  const advances = round(rowsData.reduce((t, r) => t + toBase(r.p.advances, r.p.currency), 0), 2);
  const paid = round(rowsData.reduce((t, r) => t + toBase(r.p.paid, r.p.currency), 0), 2);
  const remaining = round(rowsData.reduce((t, r) => t + toBase(r.p.remaining, r.p.currency), 0), 2);
  return {
    key: 'workers',
    title: 'تقرير رواتب العمال',
    subtitle: `شهر ${month}`,
    meta: ['السحوبات تُخصم تلقائياً من الراتب الشهري'],
    summary: [
      { label: 'إجمالي الرواتب', value: moneyBase(gross), icon: '▤', accent: '#4e7185' },
      { label: 'السحوبات', value: moneyBase(advances), icon: '↙', accent: '#bd8d3d' },
      { label: 'المصروف', value: moneyBase(paid), icon: '⇄', accent: '#417b59' },
      { label: 'المتبقي', value: moneyBase(remaining), icon: '◷', accent: '#b94d41' },
    ],
    headers: ['العامل', 'الراتب', 'السحوبات', 'الصافي', 'المصروف', 'المتبقي'],
    rows: rowsData.map(({ w, p }) => [
      w.name, money(p.gross, p.currency), money(p.advances, p.currency), money(p.net, p.currency),
      money(p.paid, p.currency), money(p.remaining, p.currency),
    ]),
    totalRow: ['الإجمالي (بالريال)', moneyBase(gross), moneyBase(advances), '', moneyBase(paid), moneyBase(remaining)],
    note: `التقرير يعرض شهر ${month}. غيّر تاريخ البداية لاختيار شهر آخر.`,
    orientation: 'portrait',
    excelRows: rowsData.map(({ w, p }) => [w.name, p.gross, p.advances, p.net, p.paid, p.remaining, p.currency]),
  };
}

function walletsReport() {
  const wallets = getCollection('wallets');
  const rowsData = wallets.map(w => ({ w, b: walletBalances(w.id) }));
  const total = totalWalletBalances();
  return {
    key: 'wallets',
    title: 'تقرير أرصدة المحافظ والبنوك',
    subtitle: `كما في ${dateText(today())}`,
    meta: ['كل محفظة تحمل ثلاثة أرصدة: YER / SAR / USD'],
    summary: [
      { label: 'إجمالي الريال', value: moneyBase(total.YER), icon: '▥', accent: '#4e7185' },
      { label: 'إجمالي السعودي', value: money(total.SAR, 'SAR'), icon: '▥', accent: '#417b59' },
      { label: 'إجمالي الدولار', value: money(total.USD, 'USD'), icon: '▥', accent: '#ee1c27' },
      { label: 'القيمة بالريال', value: moneyBase(total.base), icon: '◈', accent: '#b94d41' },
    ],
    headers: ['المحفظة', 'النوع', 'YER', 'SAR', 'USD', 'القيمة بالريال'],
    rows: rowsData.map(({ w, b }) => [
      w.name, walletTypeLabel(w.type), money(b.YER, 'YER'), money(b.SAR, 'SAR'), money(b.USD, 'USD'), moneyBase(b.base),
    ]),
    totalRow: ['الإجمالي', '', money(total.YER, 'YER'), money(total.SAR, 'SAR'), money(total.USD, 'USD'), moneyBase(total.base)],
    note: 'الأرصدة محسوبة من الرصيد الافتتاحي مضافاً إليها كل الحركات النقدية.',
    orientation: 'portrait',
    excelRows: rowsData.map(({ w, b }) => [w.name, walletTypeLabel(w.type), b.YER, b.SAR, b.USD, b.base]),
  };
}

function profitReport() {
  const invoices = activeInvoices().filter(inv => inPeriod(inv.date));
  const expenses = getCollection('expenses').filter(e => inPeriod(e.date));
  const salesBase = baseSum(invoices, inv => toBase(invoiceTotal(inv), inv.currency, inv.exchangeRate));
  const cash = cashMovement(filters);
  const byCategory = groupBy(expenses, e => e.categoryName || 'أخرى');
  const rows = [];
  rows.push(['الإيرادات / المبيعات', moneyBase(salesBase), moneyBase(cash.inflowBase)]);
  let accrualTotal = 0;
  let cashTotal = 0;
  for (const [category, list] of byCategory) {
    const accrual = baseSum(list, e => toBase(e.amount, e.currency, e.exchangeRate));
    const cashPart = baseSum(list, e => toBase(e.paidAmount, e.currency, e.exchangeRate));
    accrualTotal = round(accrualTotal + accrual, 2);
    cashTotal = round(cashTotal + cashPart, 2);
    rows.push([`مصروف: ${category}`, `− ${moneyBase(accrual)}`, `− ${moneyBase(cashPart)}`]);
  }
  const otherCash = round(cash.outflowBase - cashTotal, 2);
  if (otherCash > 0.005) rows.push(['مدفوعات أخرى (موردون/عمال)', '—', `− ${moneyBase(otherCash)}`]);
  const profitAccrual = round(salesBase - accrualTotal, 2);
  const profitCash = round(cash.inflowBase - cash.outflowBase, 2);
  rows.push(['صافي الربح / التدفق', moneyBase(profitAccrual), moneyBase(profitCash)]);
  return {
    key: 'profit',
    title: 'تقرير الأرباح والتدفق النقدي',
    subtitle: `من ${dateText(filters.from)} إلى ${dateText(filters.to)}`,
    meta: ['مقارنة أساس الاستحقاق بالأساس النقدي'],
    summary: [
      { label: 'ربح الاستحقاق', value: moneyBase(profitAccrual), icon: '◈', accent: profitAccrual >= 0 ? '#417b59' : '#b94d41' },
      { label: 'التدفق النقدي', value: moneyBase(profitCash), icon: '⇄', accent: profitCash >= 0 ? '#417b59' : '#b94d41' },
      { label: 'إجمالي المبيعات', value: moneyBase(salesBase), icon: '◇', accent: '#4e7185' },
      { label: 'إجمالي المصروفات', value: moneyBase(accrualTotal), icon: '↗', accent: '#b94d41' },
    ],
    headers: ['البند', 'أساس الاستحقاق', 'الأساس النقدي'],
    rows,
    totalRow: null,
    note: 'ربح الاستحقاق = المبيعات − المصروفات بتاريخها. التدفق النقدي = ما دخل المحافظ − ما خرج منها فعلياً.',
    orientation: 'portrait',
    excelRows: rows.map(r => [r[0], r[1], r[2]]),
  };
}

function dailyReport() {
  const days = [];
  if (filters.from && filters.to) {
    const cursor = new Date(`${filters.from}T12:00:00`);
    const end = new Date(`${filters.to}T12:00:00`);
    let guard = 0;
    while (cursor <= end && guard < 400) {
      days.push(today(cursor));
      cursor.setDate(cursor.getDate() + 1);
      guard += 1;
    }
  }
  const rows = [];
  let tInvoices = 0; let tSales = 0; let tIn = 0; let tExpenses = 0; let tSuppliers = 0; let tAdvances = 0; let tSalaries = 0; let tNet = 0;
  for (const day of days) {
    const invoices = activeInvoices().filter(inv => inv.date === day);
    const sales = baseSum(invoices, inv => toBase(invoiceTotal(inv), inv.currency, inv.exchangeRate));
    const cash = cashMovement({ from: day, to: day });
    const expenses = baseSum(getCollection('expenses').filter(e => e.date === day), e => toBase(e.paidAmount, e.currency, e.exchangeRate));
    const suppliers = baseSum(getCollection('supplierPayments').filter(p => p.date === day), p => toBase(p.amount, p.currency, p.exchangeRate));
    const advances = baseSum(getCollection('advances').filter(a => a.date === day), a => toBase(a.amount, a.currency, a.exchangeRate));
    const salaries = baseSum(getCollection('salaries').filter(s => s.date === day), s => toBase(s.amount, s.currency, s.exchangeRate));
    tInvoices += invoices.length; tSales += sales; tIn += cash.inflowBase;
    tExpenses += expenses; tSuppliers += suppliers; tAdvances += advances; tSalaries += salaries; tNet += cash.netBase;
    if (!invoices.length && !cash.inflowBase && !cash.outflowBase) continue;
    rows.push([
      dateText(day), formatNumber(invoices.length, 0), moneyBase(sales), moneyBase(cash.inflowBase),
      moneyBase(expenses), moneyBase(suppliers), moneyBase(advances), moneyBase(salaries), moneyBase(cash.netBase),
    ]);
  }
  return {
    key: 'daily',
    title: 'تقرير الحركة اليومية',
    subtitle: `من ${dateText(filters.from)} إلى ${dateText(filters.to)}`,
    meta: ['يعرض الأيام التي فيها حركة فقط'],
    summary: [
      { label: 'عدد الفواتير', value: formatNumber(tInvoices, 0), icon: '◇', accent: '#ee1c27' },
      { label: 'المبيعات', value: moneyBase(tSales), icon: '◈', accent: '#417b59' },
      { label: 'التحصيل النقدي', value: moneyBase(tIn), icon: '↙', accent: '#4e7185' },
      { label: 'صافي النقد', value: moneyBase(tNet), icon: '⇄', accent: tNet >= 0 ? '#417b59' : '#b94d41' },
    ],
    headers: ['التاريخ', 'فواتير', 'المبيعات', 'التحصيل', 'مصروفات', 'موردون', 'سحوبات', 'رواتب', 'صافي النقد'],
    rows,
    totalRow: ['الإجمالي', formatNumber(tInvoices, 0), moneyBase(tSales), moneyBase(tIn), moneyBase(tExpenses), moneyBase(tSuppliers), moneyBase(tAdvances), moneyBase(tSalaries), moneyBase(tNet)],
    note: 'الحركة النقدية لا تشمل مبيعات الآجل حتى تحصيلها.',
    orientation: 'landscape',
    excelRows: rows.map(r => r),
  };
}

function statementEntities() {
  if (statementType === 'supplier') return getCollection('suppliers').map(s => ({ id: s.id, name: s.name, phone: s.phone }));
  if (statementType === 'worker') return getCollection('workers').filter(w => w.active !== false).map(w => ({ id: w.id, name: w.name, phone: w.phone }));
  if (statementType === 'wallet') return getCollection('wallets').filter(w => w.active !== false).map(w => ({ id: w.id, name: w.name, phone: '' }));
  return getCollection('customers').map(c => ({ id: c.id, name: c.name, phone: c.phone }));
}

function statementReport() {
  const entities = statementEntities();
  if (!entities.some(e => e.id === statementId)) statementId = entities[0]?.id || '';
  const entity = entities.find(e => e.id === statementId);
  const rows = [];
  let debitBase = 0;
  let creditBase = 0;
  let balance = 0;
  let summary = [];
  let headers = ['التاريخ', 'المستند', 'البيان', 'مدين', 'دائن', 'العملة'];
  if (!entity) {
    return {
      key: 'statement', title: 'كشف حساب مفصل', subtitle: 'لا توجد جهة محددة',
      meta: ['اختر جهة لعرض كشفها'], summary: [], headers: ['التاريخ', 'المستند', 'البيان', 'مدين', 'دائن', 'العملة'],
      rows: [], totalRow: null, note: '', orientation: 'landscape', excelRows: [],
    };
  }
  if (statementType === 'customer') {
    const balances = customerBalances(entity.id);
    for (const inv of customerInvoices(entity.id).filter(i => !i.cancelledAt && inPeriod(i.date))) {
      rows.push([dateText(inv.date), inv.number, `فاتورة — ${inv.customerName || ''}`, money(invoiceTotal(inv), inv.currency), '', inv.currency]);
      debitBase += toBase(invoiceTotal(inv), inv.currency, inv.exchangeRate);
    }
    for (const payment of customerPayments(entity.id).filter(p => inPeriod(p.date))) {
      rows.push([dateText(payment.date), 'تحصيل', payment.walletName || walletName(payment.walletId), '', money(payment.amount, payment.currency), payment.currency]);
      creditBase += toBase(payment.amount, payment.currency, payment.exchangeRate);
    }
    balance = round(debitBase - creditBase, 2);
    summary = [
      { label: 'إجمالي المدين', value: moneyBase(debitBase), icon: '↙', accent: '#b94d41' },
      { label: 'إجمالي الدائن', value: moneyBase(creditBase), icon: '↗', accent: '#417b59' },
      { label: 'الرصيد المستحق', value: moneyBase(balances.netBase), icon: '◷', accent: '#bd8d3d' },
      { label: 'رصيد مقدم', value: moneyBase(balances.creditBase), icon: '◈', accent: '#4e7185' },
    ];
  } else if (statementType === 'supplier') {
    const balances = supplierBalances(entity.id);
    for (const expense of supplierExpenses(entity.id).filter(e => inPeriod(e.date))) {
      rows.push([dateText(expense.date), expense.item || 'مشترى', expense.categoryName || '', money(expense.amount, expense.currency), '', expense.currency]);
      debitBase += toBase(expense.amount, expense.currency, expense.exchangeRate);
    }
    for (const payment of supplierPayments(entity.id).filter(p => inPeriod(p.date))) {
      rows.push([dateText(payment.date), 'سداد', payment.walletName || walletName(payment.walletId), '', money(payment.amount, payment.currency), payment.currency]);
      creditBase += toBase(payment.amount, payment.currency, payment.exchangeRate);
    }
    balance = round(debitBase - creditBase, 2);
    summary = [
      { label: 'إجمالي المشتريات', value: moneyBase(debitBase), icon: '◈', accent: '#4e7185' },
      { label: 'إجمالي المسدّد', value: moneyBase(creditBase), icon: '↙', accent: '#417b59' },
      { label: 'المستحق للمورد', value: moneyBase(balances.dueBase), icon: '↗', accent: '#b94d41' },
      { label: 'عدد الحركات', value: formatNumber(rows.length, 0), icon: '▤', accent: '#ee1c27' },
    ];
  } else if (statementType === 'worker') {
    const month = (filters.from || currentMonth()).slice(0, 7);
    const payroll = workerPayroll(entity.id, month);
    for (const advance of getCollection('advances').filter(a => a.workerId === entity.id && inPeriod(a.date))) {
      rows.push([dateText(advance.date), 'سحبة', advance.reason || advance.note || '', money(advance.amount, advance.currency), '', advance.currency]);
      debitBase += toBase(advance.amount, advance.currency, advance.exchangeRate);
    }
    for (const deduction of getCollection('deductions').filter(d => d.workerId === entity.id && inPeriod(d.date))) {
      rows.push([dateText(deduction.date), 'خصم', deduction.reason || '', money(deduction.amount, deduction.currency), '', deduction.currency]);
      debitBase += toBase(deduction.amount, deduction.currency, deduction.exchangeRate);
    }
    for (const salary of getCollection('salaries').filter(s => s.workerId === entity.id && inPeriod(s.date))) {
      rows.push([dateText(salary.date), 'راتب', monthText(salary.month), '', money(salary.amount, salary.currency), salary.currency]);
      creditBase += toBase(salary.amount, salary.currency, salary.exchangeRate);
    }
    balance = round(creditBase - debitBase, 2);
    summary = [
      { label: 'المستحق بعد الغياب', value: money(payroll.earned, payroll.currency), icon: '▤', accent: '#4e7185' },
      { label: 'السحوبات', value: money(payroll.advances, payroll.currency), icon: '↙', accent: '#bd8d3d' },
      { label: 'الخصومات', value: money(payroll.deductions, payroll.currency), icon: '−', accent: '#b94d41' },
      { label: 'المتبقي الصافي', value: money(payroll.remaining, payroll.currency), icon: '◷', accent: '#417b59' },
    ];
  } else {
    const stmtRows = walletStatement(entity.id, filters);
    const totals = walletStatementTotals(stmtRows);
    headers = ['التاريخ', 'النوع', 'البيان', 'داخل', 'خارج', 'العملة'];
    for (const row of stmtRows) {
      rows.push([
        row.date ? dateText(row.date) : '—', row.type, row.note || row.label,
        row.debit ? money(row.debit, row.currency) : '',
        row.credit ? money(row.credit, row.currency) : '',
        row.currency,
      ]);
      debitBase += toBase(row.debit, row.currency);
      creditBase += toBase(row.credit, row.currency);
    }
    balance = round(debitBase - creditBase, 2);
    summary = [
      { label: 'إجمالي الداخل', value: moneyBase(totals.debit.base), icon: '↙', accent: '#417b59' },
      { label: 'إجمالي الخارج', value: moneyBase(totals.credit.base), icon: '↗', accent: '#b94d41' },
      { label: 'الصافي بالريال', value: moneyBase(balance), icon: '⇄', accent: balance >= 0 ? '#4e7185' : '#bd8d3d' },
      { label: 'عدد الحركات', value: formatNumber(rows.length, 0), icon: '▤', accent: '#ee1c27' },
    ];
  }
  return {
    key: 'statement',
    title: `كشف حساب مفصل — ${entity.name}`,
    subtitle: `من ${dateText(filters.from)} إلى ${dateText(filters.to)}`,
    meta: [
      statementType === 'customer' ? 'عميل' : statementType === 'supplier' ? 'مورد' : statementType === 'worker' ? 'عامل' : `محفظة — ${walletName(entity.id)}`,
      entity.phone || '',
    ],
    summary,
    headers,
    rows,
    totalRow: ['الإجمالي', '', '', moneyBase(debitBase), moneyBase(creditBase), ''],
    note: 'الكشف يعرض حركات الفترة المحددة. الأرصدة الحالية قد تشمل حركات خارج الفترة.',
    orientation: 'landscape',
    excelRows: rows.map(row => row),
  };
}

function comprehensiveReport() {
  const rows = [];
  let debit = 0;
  let credit = 0;
  for (const customer of getCollection('customers')) {
    const balances = customerBalances(customer.id);
    if (balances.netBase > 0.005) {
      rows.push([customer.name, 'عميل — مستحق', moneyBase(balances.dueBase), '', moneyBase(balances.netBase)]);
      debit += balances.dueBase;
    } else if (balances.netBase < -0.005) {
      rows.push([customer.name, 'عميل — رصيد مقدم', '', moneyBase(-balances.netBase), moneyBase(balances.netBase)]);
      credit += -balances.netBase;
    }
  }
  for (const supplier of getCollection('suppliers')) {
    const balances = supplierBalances(supplier.id);
    if (balances.dueBase > 0.005) {
      rows.push([supplier.name, 'مورد — مستحق', '', moneyBase(balances.dueBase), moneyBase(-balances.dueBase)]);
      credit += balances.dueBase;
    }
  }
  for (const worker of getCollection('workers').filter(w => w.active !== false)) {
    const payroll = workerPayroll(worker.id, (filters.from || currentMonth()).slice(0, 7));
    if (payroll.remaining > 0.005) {
      rows.push([worker.name, 'عامل — راتب متبقٍ', '', moneyBase(toBase(payroll.remaining, payroll.currency)), moneyBase(-toBase(payroll.remaining, payroll.currency))]);
      credit += toBase(payroll.remaining, payroll.currency);
    }
  }
  for (const wallet of getCollection('wallets')) {
    const balances = walletBalances(wallet.id);
    if (Math.abs(balances.base) > 0.005) {
      rows.push([wallet.name, `محفظة — ${walletTypeLabel(wallet.type)}`, moneyBase(Math.max(0, balances.base)), moneyBase(Math.max(0, -balances.base)), moneyBase(balances.base)]);
    }
  }
  const net = round(debit - credit, 2);
  return {
    key: 'comprehensive',
    title: 'الكشف الشامل للأرصدة والذمم',
    subtitle: `كما في ${dateText(filters.to || today())}`,
    meta: ['يشمل العملاء والموردين والعمال والمحافظ'],
    summary: [
      { label: 'إجمالي المدين', value: moneyBase(debit), icon: '↙', accent: '#b94d41' },
      { label: 'إجمالي الدائن', value: moneyBase(credit), icon: '↗', accent: '#417b59' },
      { label: 'الصافي', value: moneyBase(net), icon: '⇄', accent: net >= 0 ? '#4e7185' : '#bd8d3d' },
      { label: 'عدد الحسابات', value: formatNumber(rows.length, 0), icon: '▤', accent: '#ee1c27' },
    ],
    headers: ['الحساب', 'النوع', 'مدين', 'دائن', 'الرصيد بالريال'],
    rows,
    totalRow: ['الإجمالي', '', moneyBase(debit), moneyBase(credit), moneyBase(net)],
    note: 'هذا الكشف يجمع كل الأرصدة المفتوحة في تاريخ النهاية المحدد.',
    orientation: 'landscape',
    excelRows: rows,
  };
}

function outflowsReport() {
  const rowsData = walletOutflows({
    from: filters.from, to: filters.to,
    walletId: outflowWallet === 'all' ? '' : outflowWallet,
    currency: outflowCurrency === 'all' ? '' : outflowCurrency,
  });
  const totals = { YER: 0, SAR: 0, USD: 0 };
  for (const row of rowsData) totals[row.currency] = round((totals[row.currency] || 0) + row.amount, 2);
  const baseTotal = balancesBase(totals);
  const rows = rowsData.map(row => [
    dateText(row.date), row.type, row.label, row.walletName, row.currency, money(row.amount, row.currency),
  ]);
  return {
    key: 'outflows',
    title: 'تقرير خروج النقدية من المحافظ والصندوق',
    subtitle: `من ${dateText(filters.from)} إلى ${dateText(filters.to)}`,
    meta: [
      outflowWallet === 'all' ? 'كل المحافظ' : walletName(outflowWallet),
      outflowCurrency === 'all' ? 'كل العملات' : outflowCurrency,
    ],
    summary: [
      { label: 'خروج بالريال', value: money(totals.YER, 'YER'), icon: '↗', accent: '#b94d41' },
      { label: 'خروج بالسعودي', value: money(totals.SAR, 'SAR'), icon: '↗', accent: '#bd8d3d' },
      { label: 'خروج بالدولار', value: money(totals.USD, 'USD'), icon: '↗', accent: '#4e7185' },
      { label: 'القيمة بالريال', value: moneyBase(baseTotal), icon: '◈', accent: '#ee1c27' },
    ],
    headers: ['التاريخ', 'النوع', 'البيان', 'المحفظة', 'العملة', 'المبلغ'],
    rows,
    totalRow: ['الإجمالي', '', '', '', '', moneyBase(baseTotal)],
    note: 'يشمل المصروفات، سداد الموردين، سحوبات العمال، الرواتب، وعمولات التحويل. لا يشمل التحصيلات.',
    orientation: 'landscape',
    excelRows: rowsData.map(row => [row.date, row.type, row.label, row.walletName, row.currency, row.amount]),
  };
}

function buildCurrentReport() {
  switch (activeReport) {
    case 'sales': return salesReport();
    case 'expenses': return expensesReport();
    case 'customers': return customersReport();
    case 'suppliers': return suppliersReport();
    case 'workers': return workersReport();
    case 'wallets': return walletsReport();
    case 'statement': return statementReport();
    case 'comprehensive': return comprehensiveReport();
    case 'outflows': return outflowsReport();
    case 'profit': return profitReport();
    case 'daily': return dailyReport();
    default: return summaryReport();
  }
}

function reportDocHtml(report) {
  const rows = [...report.rows];
  if (report.totalRow) rows.push(report.totalRow);
  return buildReportDocument({
    title: report.title,
    subtitle: report.subtitle,
    meta: report.meta,
    summary: report.summary,
    headers: report.headers,
    rows,
    note: report.note,
    orientation: report.orientation,
    footer: getSettings().report?.footer || '',
  });
}

function reportPageHtml(report) {
  const rows = [...report.rows];
  if (report.totalRow) rows.push(report.totalRow);
  return `
    <div class="report-kpis">
      ${report.summary.map(s => statCard(s.label, s.value, s.icon || '◈', s.accent || 'var(--copper)')).join('')}
    </div>
    <div class="report-table-wrap">
      <table>
        <thead><tr>${report.headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>
          ${rows.length ? rows.map((row, index) => `<tr class="${report.totalRow && index === rows.length - 1 ? 'report-total' : ''}">${row.map(cell => `<td>${esc(cell == null ? '' : cell)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${report.headers.length}"><div class="report-empty">لا توجد بيانات في هذه الفترة</div></td></tr>`}
        </tbody>
      </table>
    </div>
    ${report.note ? `<div class="report-note">${esc(report.note)}</div>` : ''}`;
}

function renderReports(section) {
  const report = buildCurrentReport();
  section.innerHTML = `
    ${pageToolbar('التقارير والحركة المالية', 'تقارير محاسبية تفصل أساس الاستحقاق عن الأساس النقدي، مع تصدير PDF وExcel.', '')}
    <div class="report-filter-bar">
      <label class="field">من تاريخ<input type="date" id="report-from" value="${esc(filters.from)}"></label>
      <label class="field">إلى تاريخ<input type="date" id="report-to" value="${esc(filters.to)}"></label>
      <button class="secondary-button small-button" type="button" data-report-range="month">هذا الشهر</button>
      <button class="secondary-button small-button" type="button" data-report-range="today">اليوم</button>
      <button class="secondary-button small-button" type="button" data-report-range="year">هذه السنة</button>
      ${activeReport === 'statement' ? `
        <label class="field">نوع الحساب
          <select id="report-statement-type">
            <option value="customer" ${statementType === 'customer' ? 'selected' : ''}>عميل</option>
            <option value="supplier" ${statementType === 'supplier' ? 'selected' : ''}>مورد</option>
            <option value="worker" ${statementType === 'worker' ? 'selected' : ''}>عامل</option>
            <option value="wallet" ${statementType === 'wallet' ? 'selected' : ''}>محفظة / صندوق</option>
          </select>
        </label>
        <label class="field">الجهة
          <select id="report-statement-id">
            ${statementEntities().map(e => `<option value="${esc(e.id)}" ${e.id === statementId ? 'selected' : ''}>${esc(e.name)}</option>`).join('') || '<option value="">— لا توجد جهات —</option>'}
          </select>
        </label>` : ''}
      ${activeReport === 'outflows' ? `
        <label class="field">المحفظة
          <select id="report-outflow-wallet">
            <option value="all">كل المحافظ</option>
            ${getCollection('wallets').map(w => `<option value="${esc(w.id)}" ${outflowWallet === w.id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}
          </select>
        </label>
        <label class="field">العملة
          <select id="report-outflow-currency">
            ${['all', 'YER', 'SAR', 'USD'].map(code => `<option value="${code}" ${outflowCurrency === code ? 'selected' : ''}>${code === 'all' ? 'كل العملات' : code}</option>`).join('')}
          </select>
        </label>` : ''}
      <div class="report-actions" style="margin-right:auto">
        ${can('reports.export') ? '<button class="secondary-button small-button" type="button" data-report-export="print">طباعة</button>' : ''}
        ${can('reports.export') ? '<button class="secondary-button small-button" type="button" data-report-export="pdf">PDF</button>' : ''}
        ${can('reports.export') ? '<button class="primary-button small-button" type="button" data-report-export="excel">Excel</button>' : ''}
      </div>
    </div>
    <div class="report-tabs">
      ${TABS.map(tab => `<button type="button" class="report-tab ${tab.key === activeReport ? 'active' : ''}" data-report-tab="${tab.key}">${tab.icon} ${esc(tab.label)}</button>`).join('')}
    </div>
    <div class="report-meta-line"><span>${esc(report.title)} — ${esc(report.subtitle)}</span><span>تاريخ الإصدار: ${esc(dateText(today()))}</span></div>
    <div id="report-content">${reportPageHtml(report)}</div>`;
  bindReports(section);
}

function bindReports(section) {
  section.querySelectorAll('[data-report-tab]').forEach(btn => {
    btn.addEventListener('click', () => { activeReport = btn.dataset.reportTab; renderReports(section); });
  });
  section.querySelector('#report-from')?.addEventListener('change', event => {
    filters.from = event.target.value || firstOfMonth(); renderReports(section);
  });
  section.querySelector('#report-to')?.addEventListener('change', event => {
    filters.to = event.target.value || today(); renderReports(section);
  });
  section.querySelector('#report-statement-type')?.addEventListener('change', event => {
    statementType = event.target.value; statementId = ''; renderReports(section);
  });
  section.querySelector('#report-statement-id')?.addEventListener('change', event => {
    statementId = event.target.value; renderReports(section);
  });
  section.querySelector('#report-outflow-wallet')?.addEventListener('change', event => {
    outflowWallet = event.target.value; renderReports(section);
  });
  section.querySelector('#report-outflow-currency')?.addEventListener('change', event => {
    outflowCurrency = event.target.value; renderReports(section);
  });
  section.querySelectorAll('[data-report-range]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.reportRange;
      if (mode === 'today') { filters.from = today(); filters.to = today(); }
      if (mode === 'month') { filters.from = firstOfMonth(); filters.to = today(); }
      if (mode === 'year') { filters.from = `${today().slice(0, 4)}-01-01`; filters.to = today(); }
      renderReports(section);
    });
  });
  section.querySelectorAll('[data-report-export]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const report = buildCurrentReport();
      const mode = btn.dataset.reportExport;
      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'جارٍ التحضير...';
      try {
        if (mode === 'print') {
          printReportDocument({ html: reportDocHtml(report), title: report.title, orientation: report.orientation });
        } else if (mode === 'pdf') {
          await exportHtmlAsPdf(reportDocHtml(report), {
            filename: `${report.title}-${filters.from}_${filters.to}.pdf`,
            orientation: report.orientation,
            width: report.orientation === 'landscape' ? 1123 : 794,
          });
          toast('تم تنزيل التقرير PDF.');
        } else if (mode === 'excel') {
          await exportTableToExcel({
            filename: `${report.title}-${filters.from}_${filters.to}.xlsx`,
            title: report.title,
            subtitle: report.subtitle,
            headers: report.headers,
            rows: report.excelRows,
            sheetName: report.title.slice(0, 31),
          });
          toast('تم تنزيل التقرير Excel.');
        }
      } catch (err) {
        toast(err?.message || 'تعذر تصدير التقرير.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  });
}

registerPage('reports', renderReports);
registerAction('open-report', key => {
  if (TABS.some(t => t.key === key)) activeReport = key;
});
