import { CONFIG } from '../config.js';
import {
  getCollection, findById, money, multiMoney, invoiceTotal, invoicePaid, invoiceDue,
  invoiceStatus, invoiceStatusLabel, invoiceStatusBadge, customerBalances,
} from '../core/db.js';
import { can } from '../core/auth.js';
import {
  registerPage, pageToolbar, statCard, emptyRow, iconButton, actionButtons,
  toast, runAction,
} from '../ui/layout.js';
import { openPaymentForInvoice } from '../ui/payment-form.js';
import { chooseInvoicePrint, buildReportDocument, printReportDocument } from '../ui/printing.js';
import { exportTableToExcel, exportHtmlAsPdf } from '../ui/exports.js';
import { openMessageComposer } from '../core/messaging.js';
import {
  esc, dateText, today, formatNumber, matchSearch, sortByDateDesc, debounce,
} from '../core/utils.js';

const filters = { from: '', to: '', currency: 'all', search: '' };

function deferredInvoices() {
  return sortByDateDesc(getCollection('invoices')).filter(invoice => {
    if (invoice.cancelledAt) return false;
    const status = invoiceStatus(invoice);
    if (status !== 'credit' && status !== 'partially_paid') return false;
    if (!(invoiceDue(invoice) > 0.005)) return false;
    if (filters.from && invoice.date < filters.from) return false;
    if (filters.to && invoice.date > filters.to) return false;
    if (filters.currency !== 'all' && (invoice.currency || 'YER') !== filters.currency) return false;
    if (filters.search) {
      const vehicle = invoice.vehicle || {};
      const haystack = [
        invoice.number, invoice.customerName, vehicle.make, vehicle.model, vehicle.color,
        vehicle.notes, (invoice.items || []).map(item => item.name).join(' '),
      ].filter(Boolean).join(' ');
      if (!matchSearch(haystack, filters.search)) return false;
    }
    return true;
  });
}

function deferredSummary(invoices) {
  const totals = { YER: 0, SAR: 0, USD: 0 };
  for (const invoice of invoices) {
    const code = invoice.currency || 'YER';
    totals[code] = (totals[code] || 0) + invoiceDue(invoice);
  }
  return { count: invoices.length, totals };
}

function statsHtml(invoices) {
  const summary = deferredSummary(invoices);
  return `
    ${statCard('عدد السيارات الآجلة', formatNumber(summary.count, 0), '◔', '#ee1c27', 'فواتير آجلة أو مدفوعة جزئياً')}
    ${statCard('المتبقي بالريال اليمني', money(summary.totals.YER, 'YER'), 'ر', '#bd8d3d', 'إجمالي المتبقي YER')}
    ${statCard('المتبقي بالريال السعودي', money(summary.totals.SAR, 'SAR'), 'ر', '#4e7185', 'إجمالي المتبقي SAR')}
    ${statCard('المتبقي بالدولار', money(summary.totals.USD, 'USD'), '$', '#417b59', 'إجمالي المتبقي USD')}`;
}

function servicesText(invoice) {
  const names = (invoice.items || []).map(item => String(item.name || '').trim()).filter(Boolean);
  return names.length ? names.join('، ') : '—';
}

function vehicleText(invoice) {
  const vehicle = invoice.vehicle || {};
  return [vehicle.make, vehicle.color].filter(Boolean).join(' — ') || '—';
}

function rowHtml(invoice) {
  const status = invoiceStatus(invoice);
  const total = invoiceTotal(invoice);
  const paid = invoicePaid(invoice.id);
  const due = invoiceDue(invoice);
  const actions = [];
  if (can('payments.create')) actions.push(iconButton('deferred-pay', 'تسديد جزئي أو كامل', '＋', { id: invoice.id }));
  if (can('customers.view') && invoice.customerId) actions.push(iconButton('deferred-statement', 'كشف حساب العميل', '▤', { id: invoice.customerId }));
  actions.push(iconButton('deferred-remind', 'إرسال مطالبة / تذكير SMS أو واتساب', '✆', { id: invoice.id }));
  if (can('invoices.view')) actions.push(iconButton('deferred-view', 'عرض التفاصيل', '◉', { id: invoice.id }));
  if (can('invoices.print')) actions.push(iconButton('deferred-print', 'طباعة الفاتورة', '⎙', { id: invoice.id }));
  return `<tr>
    <td><strong>${esc(invoice.number)}</strong><br><span class="muted">${esc(dateText(invoice.date))}</span></td>
    <td><strong>${esc(invoice.customerName || 'عميل نقدي')}</strong></td>
    <td>${esc(vehicleText(invoice))}</td>
    <td style="white-space:normal;min-width:180px">${esc(servicesText(invoice))}</td>
    <td>${esc(invoice.currency || 'YER')}</td>
    <td>${esc(money(total, invoice.currency))}</td>
    <td>${esc(money(paid, invoice.currency))}</td>
    <td><strong class="negative">${esc(money(due, invoice.currency))}</strong></td>
    <td>${invoiceStatusBadge(status)}</td>
    <td class="table-actions">${actionButtons(actions)}</td>
  </tr>`;
}

function exportButtons() {
  if (!can('reports.export')) return '';
  return `
    <button class="secondary-button small-button" type="button" data-deferred-export="print">⎙ طباعة الكشف</button>
    <button class="secondary-button small-button" type="button" data-deferred-export="pdf">PDF</button>
    <button class="primary-button small-button" type="button" data-deferred-export="excel">Excel</button>`;
}

function renderDeferred(section) {
  const invoices = deferredInvoices();
  section.innerHTML = `
    ${pageToolbar(
      'السيارات الآجلة',
      'متابعة فواتير السيارات الآجلة والمدفوعة جزئياً، مع التحصيل والتذكير والطباعة والتصدير.',
      exportButtons(),
    )}
    <div class="stats-grid" id="deferred-stats">${statsHtml(invoices)}</div>
    <div class="panel table-panel">
      <div class="table-tools">
        <div class="flex-row">
          <input id="deferred-search" class="search-input" placeholder="ابحث بالعميل أو السيارة أو رقم الفاتورة" value="${esc(filters.search)}">
          <select id="deferred-currency" class="select-input">
            <option value="all" ${filters.currency === 'all' ? 'selected' : ''}>كل العملات</option>
            ${CONFIG.CURRENCY_CODES.map(code => `<option value="${code}" ${filters.currency === code ? 'selected' : ''}>${code}</option>`).join('')}
          </select>
        </div>
        <div class="flex-row">
          <label class="date-control">من <input type="date" id="deferred-from" value="${esc(filters.from)}"></label>
          <label class="date-control">إلى <input type="date" id="deferred-to" value="${esc(filters.to)}"></label>
          <button class="secondary-button small-button" type="button" data-deferred-reset>مسح</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>الفاتورة</th><th>العميل</th><th>السيارة</th><th>الخدمات</th><th>العملة</th>
            <th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الحالة</th><th></th>
          </tr></thead>
          <tbody id="deferred-body">${invoices.length ? invoices.map(rowHtml).join('') : emptyRow(10, 'لا توجد سيارات آجلة مطابقة للفلاتر')}</tbody>
        </table>
      </div>
    </div>`;
  bindDeferred(section);
}

function updateList(section) {
  const invoices = deferredInvoices();
  const stats = section.querySelector('#deferred-stats');
  const body = section.querySelector('#deferred-body');
  if (stats) stats.innerHTML = statsHtml(invoices);
  if (body) body.innerHTML = invoices.length ? invoices.map(rowHtml).join('') : emptyRow(10, 'لا توجد سيارات آجلة مطابقة للفلاتر');
}

function openReminder(invoiceId) {
  const invoice = findById('invoices', invoiceId);
  if (!invoice) { toast('الفاتورة غير موجودة.', 'error'); return; }
  const customer = findById('customers', invoice.customerId);
  const vehicle = invoice.vehicle || {};
  const car = [vehicle.make, vehicle.color].filter(Boolean).join(' — ') || 'غير محددة';
  const due = invoiceDue(invoice);
  const currency = invoice.currency || 'YER';
  const balances = invoice.customerId ? customerBalances(invoice.customerId) : null;
  const variants = [['deferred', 'مطالبة بمبلغ مستحق — عليك']];
  if (balances && balances.creditBase > 0.005) variants.push(['deferredCredit', 'إشعار رصيد دائن — لك']);
  const openInvoices = invoice.customerId
    ? getCollection('invoices').filter(item => item.customerId === invoice.customerId && !item.cancelledAt && invoiceDue(item) > 0.005)
    : [];
  openMessageComposer({
    kind: 'deferred',
    phone: customer?.phone || '',
    name: customer?.name || invoice.customerName || 'العميل',
    amount: due,
    number: invoice.number,
    balance: due,
    currency,
    total: invoiceTotal(invoice),
    paid: invoicePaid(invoice.id),
    status: invoiceStatusLabel(invoiceStatus(invoice)),
    date: dateText(invoice.date),
    openInvoices: openInvoices.length
      ? `${formatNumber(openInvoices.length, 0)} (${openInvoices.map(item => item.number).join('، ')})`
      : 'لا توجد فواتير مفتوحة',
    variants: variants.length > 1 ? variants : null,
    alternates: {
      deferredCredit: {
        amount: balances ? multiMoney(balances.credit) : '',
        balance: balances ? multiMoney(balances.credit) : '',
        total: balances ? multiMoney(balances.sales) : '',
        paid: balances ? multiMoney(balances.paid) : '',
      },
    },
    context: {
      vehicle: car,
      services: servicesText(invoice),
    },
  });
}

function buildDeferredReport() {
  const invoices = deferredInvoices();
  const summary = deferredSummary(invoices);
  const headers = [
    'رقم الفاتورة', 'التاريخ', 'العميل', 'السيارة', 'الخدمات', 'العملة',
    'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة',
  ];
  const rows = invoices.map(invoice => [
    invoice.number,
    dateText(invoice.date),
    invoice.customerName || 'عميل نقدي',
    vehicleText(invoice),
    servicesText(invoice),
    invoice.currency || 'YER',
    money(invoiceTotal(invoice), invoice.currency),
    money(invoicePaid(invoice.id), invoice.currency),
    money(invoiceDue(invoice), invoice.currency),
    invoiceStatusLabel(invoiceStatus(invoice)),
  ]);
  const excelRows = invoices.map(invoice => [
    invoice.number,
    invoice.date,
    invoice.customerName || 'عميل نقدي',
    vehicleText(invoice),
    servicesText(invoice),
    invoice.currency || 'YER',
    invoiceTotal(invoice),
    invoicePaid(invoice.id),
    invoiceDue(invoice),
    invoiceStatusLabel(invoiceStatus(invoice)),
  ]);
  const meta = [
    `الفترة: ${filters.from || 'البداية'} — ${filters.to || dateText(today())}`,
    `العملة: ${filters.currency === 'all' ? 'كل العملات' : filters.currency}`,
    `عدد السيارات الآجلة: ${formatNumber(summary.count, 0)}`,
    `متبقي YER: ${money(summary.totals.YER, 'YER')}`,
    `متبقي SAR: ${money(summary.totals.SAR, 'SAR')}`,
    `متبقي USD: ${money(summary.totals.USD, 'USD')}`,
  ];
  const summaryCards = [
    { label: 'عدد السيارات الآجلة', value: formatNumber(summary.count, 0) },
    { label: 'المتبقي YER', value: money(summary.totals.YER, 'YER') },
    { label: 'المتبقي SAR', value: money(summary.totals.SAR, 'SAR') },
    { label: 'المتبقي USD', value: money(summary.totals.USD, 'USD') },
  ];
  return {
    title: 'كشف السيارات الآجلة',
    subtitle: 'الفواتير الآجلة والمدفوعة جزئياً غير المسددة بالكامل',
    meta,
    summary: summaryCards,
    headers,
    rows,
    excelRows,
    orientation: 'landscape',
  };
}

function reportDocument(report) {
  return buildReportDocument({
    title: report.title,
    subtitle: report.subtitle,
    meta: report.meta,
    summary: report.summary,
    headers: report.headers,
    rows: report.rows,
    orientation: report.orientation,
  });
}

async function exportDeferred(mode) {
  const report = buildDeferredReport();
  const stamp = today();
  if (mode === 'print') {
    printReportDocument({ html: reportDocument(report), title: report.title, orientation: report.orientation });
    return;
  }
  if (mode === 'pdf') {
    await exportHtmlAsPdf(reportDocument(report), {
      filename: `كشف-السيارات-الآجلة-${stamp}.pdf`,
      orientation: report.orientation,
      width: 1123,
    });
    return;
  }
  await exportTableToExcel({
    filename: `كشف-السيارات-الآجلة-${stamp}.xlsx`,
    title: report.title,
    subtitle: report.subtitle,
    headers: report.headers,
    rows: report.excelRows,
    sheetName: 'السيارات الآجلة',
    columnWidths: [16, 13, 22, 20, 34, 9, 14, 14, 14, 14],
  });
}

function bindDeferred(section) {
  section.querySelector('#deferred-search')?.addEventListener('input', debounce(event => {
    filters.search = event.target.value;
    updateList(section);
  }, 180));
  section.querySelector('#deferred-currency')?.addEventListener('change', event => {
    filters.currency = event.target.value;
    updateList(section);
  });
  section.querySelector('#deferred-from')?.addEventListener('change', event => {
    filters.from = event.target.value;
    updateList(section);
  });
  section.querySelector('#deferred-to')?.addEventListener('change', event => {
    filters.to = event.target.value;
    updateList(section);
  });
  section.querySelector('[data-deferred-reset]')?.addEventListener('click', () => {
    filters.from = ''; filters.to = ''; filters.currency = 'all'; filters.search = '';
    renderDeferred(section);
  });
  section.querySelector('#deferred-body')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'deferred-pay') openPaymentForInvoice(id);
    if (btn.dataset.action === 'deferred-statement') runAction('customer-statement', id);
    if (btn.dataset.action === 'deferred-remind') openReminder(id);
    if (btn.dataset.action === 'deferred-view') runAction('view-invoice', id);
    if (btn.dataset.action === 'deferred-print') chooseInvoicePrint(id);
  });
  section.querySelectorAll('[data-deferred-export]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const mode = btn.dataset.deferredExport;
      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'جارٍ التحضير...';
      try {
        await exportDeferred(mode);
        if (mode !== 'print') toast(mode === 'pdf' ? 'تم تنزيل كشف PDF.' : 'تم تنزيل كشف Excel.');
      } catch (err) {
        toast(err?.message || 'تعذر تصدير الكشف.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  });
}

registerPage('deferred', renderDeferred);
