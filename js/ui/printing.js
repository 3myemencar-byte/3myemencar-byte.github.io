import { CONFIG } from '../config.js';
import {
  getCenter, getSettings, money, invoiceTotal, invoicePaid, invoiceDue,
  invoiceStatus, invoiceStatusLabel, findById, getCollection, walletName,
} from '../core/db.js';
import {
  esc, dateText, today, formatNumber, openPrintWindow, triggerPrint, safeFilename,
} from '../core/utils.js';
import { openModal, closeModal, toast } from './layout.js';
import { exportHtmlAsPdf, exportHtmlAsImage, shareHtmlAsImage } from './exports.js';

const PRINT_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap');
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:#fff;color:#282621;font-family:'Cairo',Tahoma,Arial,sans-serif;direction:rtl}
  body{padding:0}
  .print-doc{width:100%;background:#fff;position:relative;isolation:isolate}
  .print-watermark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:0;pointer-events:none;overflow:hidden}
  .print-watermark img{width:58%;max-width:520px;height:auto;opacity:.07}
  .print-doc > :not(.print-watermark){position:relative;z-index:1}
  .print-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #ee1c27;padding-bottom:10px;margin-bottom:12px}
  .print-header-brand{display:flex;gap:10px;align-items:center}
  .print-header-brand img{width:54px;height:54px;border-radius:12px;object-fit:cover;border:1px solid #ffdada}
  .print-header h1{font-size:17px;margin:0;font-weight:800}
  .print-header p{font-size:9px;color:#817b71;margin:2px 0 0;line-height:1.7}
  .print-header-meta{text-align:left;font-size:9px;color:#514b41;line-height:1.8}
  .print-table{width:100%;border-collapse:collapse;white-space:normal}
  .print-table th{background:#fff0f0;color:#b90000;border-bottom:1px solid #ffdada;font-size:9px;padding:7px 8px;text-align:right}
  .print-table td{border-bottom:1px solid #eee7db;font-size:9.5px;padding:7px 8px;text-align:right;vertical-align:top}
  .print-footer{border-top:1px solid #eee7db;margin-top:12px;padding-top:7px;font-size:8px;color:#817b71;display:flex;justify-content:space-between;gap:10px}
  .print-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:9px 0}
  .print-kpi{border:1px solid #eee7db;border-radius:7px;padding:6px 8px}
  .print-kpi span{display:block;font-size:7.5px;color:#817b71}
  .print-kpi strong{font-size:10px}
  .thermal-doc{width:100%;font-size:9px;line-height:1.55;color:#111}
  .thermal-doc .thermal-head{text-align:center;border-bottom:1px dashed #999;padding-bottom:6px;margin-bottom:6px}
  .thermal-doc .thermal-head img{width:40px;height:40px;object-fit:cover;border-radius:9px;margin:0 auto 3px;display:block}
  .thermal-doc .thermal-head strong{display:block;font-size:11px}
  .thermal-doc .thermal-head small{display:block;font-size:7.5px;color:#555}
  .thermal-doc table{width:100%;border-collapse:collapse;white-space:normal}
  .thermal-doc th{font-size:7.5px;border-bottom:1px dashed #999;padding:3px 1px;background:none;color:#111}
  .thermal-doc td{font-size:8px;border-bottom:1px dotted #ccc;padding:3px 1px;color:#111}
  .thermal-doc .thermal-total{border-top:1px dashed #999;margin-top:5px;padding-top:5px;display:flex;justify-content:space-between;font-weight:800;font-size:10px}
  .thermal-doc .thermal-foot{text-align:center;border-top:1px dashed #999;margin-top:7px;padding-top:5px;font-size:7.5px;color:#555}
  .thermal-58{width:54mm;margin:0 auto}
  .thermal-80{width:76mm;margin:0 auto}
  .invoice-doc-meta{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:13px}
  .invoice-doc-meta div{background:#fffafa;border:1px solid #f2ede5;border-radius:7px;padding:7px 9px}
  .invoice-doc-meta span{display:block;font-size:8px;color:#817b71}
  .invoice-doc-meta strong{font-size:10px}
  .invoice-doc-totals{margin-top:10px;display:flex;justify-content:flex-start}
  .invoice-doc-totals table{width:min(300px,100%);border-collapse:collapse}
  .invoice-doc-totals td{border:0;padding:3px 8px;font-size:10px}
  .invoice-doc-totals tr.grand td{border-top:1px solid #eee7db;font-size:12px;font-weight:800;padding-top:7px}
  .invoice-doc-foot{border-top:1px solid #eee7db;margin-top:14px;padding-top:9px;font-size:9px;color:#817b71;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
  .cancelled-stamp{border:2px solid #b94d41;color:#b94d41;font-weight:800;padding:4px 10px;border-radius:6px;transform:rotate(-5deg);display:inline-block;font-size:13px;margin-top:7px}
  .statement-doc{width:100%}
  .statement-summary{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin-bottom:12px}
  .statement-summary div{background:#fffafa;border:1px solid #f2ede5;border-radius:7px;padding:7px 9px}
  .statement-summary span{display:block;font-size:8px;color:#817b71}
  .statement-summary strong{font-size:10px}
  .print-note{font-size:9px;color:#514b41;line-height:1.8;background:#fffafa;border:1px solid #f2ede5;border-radius:7px;padding:7px 9px;margin-top:8px}
  .text-left{text-align:left}
  .text-center{text-align:center}
  .muted{color:#817b71}
  .grand{font-weight:800}
  .copy-block{position:relative}
  .copy-label{text-align:center;font-size:8px;color:#817b71;border-bottom:1px dashed #bbb;margin-bottom:6px;padding-bottom:3px;letter-spacing:.5px}
  .copy-separator{border-top:2px dashed #999;margin:10px 0;text-align:center;font-size:8px;color:#817b71;padding-top:4px}
  @media print{
    body{margin:0;padding:0}
    /* Fixed keeps the faint logo centred on every printed page instead of
       appearing once across a multi-page statement. */
    .print-watermark{position:fixed;inset:0}
    .print-watermark img{opacity:.09;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .print-table tr,.thermal-doc tr{break-inside:avoid;page-break-inside:avoid}
    .print-table th{background:#fff0f0!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .a4-copy-break{page-break-after:always;break-after:page}
    .no-print{display:none!important}
  }
`;

function centerInfo() {
  const center = getCenter();
  const rawLogo = String(center.logo || CONFIG.LOGO_URL).trim();
  const internalLogo = rawLogo.startsWith('/') && !rawLogo.startsWith('//') ? rawLogo.replace(/^\/+/, '') : rawLogo;
  const logo = /^(data:|blob:|https?:)/i.test(internalLogo)
    ? internalLogo
    : new URL(internalLogo, document.baseURI).href;
  return {
    name: center.name || CONFIG.APP_NAME,
    nameAr: center.nameAr || CONFIG.APP_NAME_AR,
    logo,
    address: center.address || '',
    phone: [center.phone, center.phone2].filter(Boolean).join(' / '),
    email: center.email || '',
  };
}

// Faint center logo printed behind invoices, statements and reports. Kept as a
// separate transparent asset so the coloured header logo stays unchanged.
const PRINT_WATERMARK_URL = 'icons/watermark-logo.png?v=2';

function assetHref(path) {
  const value = String(path || '').trim();
  if (/^(data:|blob:|https?:)/i.test(value)) return value;
  return new URL(value.replace(/^\/+/, ''), document.baseURI).href;
}

export function printWatermarkHtml() {
  return `<div class="print-watermark" aria-hidden="true" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:0;pointer-events:none;overflow:hidden"><img src="${esc(assetHref(PRINT_WATERMARK_URL))}" alt="" style="width:58%;max-width:520px;height:auto;opacity:.07"></div>`;
}

/** Adds the watermark to plain A4 print bodies that do not already have one. */
export function withPrintWatermark(bodyHtml, mode = 'a4') {
  if (mode !== 'a4' || String(bodyHtml).includes('print-watermark')) return bodyHtml;
  return `<div class="print-doc">${printWatermarkHtml()}${bodyHtml}</div>`;
}

export function printHeaderHtml({ title = '', subtitle = '', rightMeta = '' } = {}) {
  const c = centerInfo();
  return `
    <div class="print-header">
      <div class="print-header-brand">
        <img src="${esc(c.logo)}" alt="${esc(c.name)}">
        <div>
          <h1>${esc(c.name)}</h1>
          <p>${esc(c.nameAr)}</p>
          <p>${esc(c.address)}${c.phone ? ` — ${esc(c.phone)}` : ''}</p>
        </div>
      </div>
      <div class="print-header-meta">
        ${title ? `<strong>${esc(title)}</strong><br>` : ''}
        ${subtitle ? `${esc(subtitle)}<br>` : ''}
        ${rightMeta || `تاريخ الإصدار: ${esc(dateText(today()))}`}
      </div>
    </div>`;
}

function invoicePayments(invoiceId) {
  return getCollection('payments')
    .filter(p => p.invoiceId === invoiceId || (p.allocations || []).some(a => a.invoiceId === invoiceId))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function invoiceAllocationForPayment(payment, invoiceId) {
  const direct = payment.invoiceId === invoiceId ? Number(payment.amount) : 0;
  const allocated = (payment.allocations || [])
    .filter(a => a.invoiceId === invoiceId)
    .reduce((total, a) => total + Number(a.amount || 0), 0);
  return direct + allocated;
}

export function buildInvoiceA4Html(invoice) {
  if (!invoice) throw new Error('الفاتورة غير موجودة.');
  const c = centerInfo();
  const customer = invoice.customerId ? findById('customers', invoice.customerId) : null;
  const status = invoiceStatus(invoice);
  const total = invoiceTotal(invoice);
  const paid = invoicePaid(invoice.id);
  const due = invoiceDue(invoice);
  const payments = invoicePayments(invoice.id);
  const vehicle = invoice.vehicle || {};
  const currency = invoice.currency || 'YER';
  const items = invoice.items || [];
  return `
    <div class="print-doc">
      ${printWatermarkHtml()}
      ${printHeaderHtml({
        title: 'فاتورة خدمة',
        subtitle: `رقم: ${invoice.number || '—'}`,
        rightMeta: `التاريخ: ${esc(dateText(invoice.date))}<br>الحالة: ${esc(invoiceStatusLabel(status))}<br>العملة: ${esc(currency)}`,
      })}
      <div class="invoice-doc-meta">
        <div><span>العميل</span><strong>${esc(invoice.customerName || customer?.name || 'عميل نقدي')}</strong>${customer?.phone ? `<br><small>${esc(customer.phone)}</small>` : ''}</div>
        <div><span>السيارة</span><strong>${esc(vehicle.make || vehicle.model || vehicle.plate || '—')}</strong>${vehicle.color ? `<br><small>اللون: ${esc(vehicle.color)}</small>` : ''}${vehicle.notes ? `<br><small>${esc(vehicle.notes)}</small>` : ''}</div>
        <div><span>رقم الفاتورة</span><strong>${esc(invoice.number || '—')}</strong><br><small>${esc(dateText(invoice.date))}</small></div>
      </div>
      <table class="print-table">
        <thead><tr><th style="width:34px">#</th><th>الخدمة / البيان</th><th style="width:110px">السعر</th><th style="width:110px">الإجمالي</th></tr></thead>
        <tbody>
          ${items.map((item, index) => `
            <tr>
              <td>${index + 1}</td>
              <td>${esc(item.name || 'خدمة')}</td>
              <td>${esc(money(item.price, currency))}</td>
              <td>${esc(money(Number(item.total ?? item.price ?? 0), currency))}</td>
            </tr>`).join('') || '<tr><td colspan="4" class="text-center muted">لا توجد بنود</td></tr>'}
        </tbody>
      </table>
      <div class="invoice-doc-totals">
        <table>
          <tr><td>المجموع الفرعي</td><td class="text-left">${esc(money(invoice.subtotal, currency))}</td></tr>
          ${Number(invoice.discountAmount) ? `<tr><td>الخصم</td><td class="text-left">− ${esc(money(invoice.discountAmount, currency))}</td></tr>` : ''}
          <tr class="grand"><td>الإجمالي</td><td class="text-left">${esc(money(total, currency))}</td></tr>
          <tr><td>المدفوع</td><td class="text-left">${esc(money(paid, currency))}</td></tr>
          <tr class="grand"><td>المتبقي</td><td class="text-left">${esc(money(due, currency))}</td></tr>
        </table>
      </div>
      ${payments.length ? `
        <div style="margin-top:12px">
          <strong style="font-size:10px">سجل الدفعات</strong>
          <table class="print-table" style="margin-top:4px">
            <thead><tr><th>التاريخ</th><th>طريقة الاستلام</th><th>المبلغ</th><th>ملاحظة</th></tr></thead>
            <tbody>${payments.map(p => `<tr><td>${esc(dateText(p.date))}</td><td>${esc(p.walletName || walletName(p.walletId))}</td><td>${esc(money(invoiceAllocationForPayment(p, invoice.id), currency))}</td><td>${esc(p.note || '—')}</td></tr>`).join('')}</tbody>
          </table>
        </div>` : ''}
      ${invoice.notes ? `<div class="print-note"><strong>ملاحظات:</strong> ${esc(invoice.notes)}</div>` : ''}
      ${status === 'cancelled' ? `<div class="cancelled-stamp">ملغاة</div><div class="print-note"><strong>سبب الإلغاء:</strong> ${esc(invoice.cancellationReason || '—')} — ${esc(dateText(invoice.cancelledAt))}</div>` : ''}
      <div class="invoice-doc-foot">
        <span>${esc(getSettings().invoice?.a4Footer || getSettings().center?.footerNote || '')}</span>
        <span>${esc(c.name)} — ${esc(c.phone)}</span>
      </div>
    </div>`;
}

export function buildInvoiceThermalHtml(invoice, width = 80) {
  if (!invoice) throw new Error('الفاتورة غير موجودة.');
  const c = centerInfo();
  const status = invoiceStatus(invoice);
  const total = invoiceTotal(invoice);
  const paid = invoicePaid(invoice.id);
  const due = invoiceDue(invoice);
  const vehicle = invoice.vehicle || {};
  const currency = invoice.currency || 'YER';
  const items = invoice.items || [];
  const cls = width === 58 ? 'thermal-58' : 'thermal-80';
  return `
    <div class="thermal-doc ${cls}">
      <div class="thermal-head">
        <img src="${esc(c.logo)}" alt="">
        <strong>${esc(c.name)}</strong>
        <small>${esc(c.nameAr)}</small>
        <small>${esc(c.phone)}</small>
        <small>${esc(c.address)}</small>
      </div>
      <div style="font-size:8px;line-height:1.7">
        <div>رقم: <strong>${esc(invoice.number || '—')}</strong></div>
        <div>التاريخ: ${esc(dateText(invoice.date))}</div>
        <div>العميل: ${esc(invoice.customerName || 'عميل نقدي')}</div>
        ${vehicle.make || vehicle.plate ? `<div>السيارة: ${esc([vehicle.make, vehicle.color].filter(Boolean).join(' — ') || vehicle.plate)}</div>` : ''}
        ${vehicle.notes ? `<div>ملاحظة: ${esc(vehicle.notes)}</div>` : ''}
        <div>الحالة: ${esc(invoiceStatusLabel(status))}</div>
      </div>
      <table>
        <thead><tr><th>البيان</th><th style="width:28mm;text-align:left">الإجمالي</th></tr></thead>
        <tbody>${items.map(item => `<tr><td>${esc(item.name || 'خدمة')}</td><td style="text-align:left">${esc(money(Number(item.total ?? item.price ?? 0), currency))}</td></tr>`).join('')}</tbody>
      </table>
      <div style="margin-top:4px;font-size:8px">
        <div style="display:flex;justify-content:space-between"><span>المجموع</span><span>${esc(money(invoice.subtotal, currency))}</span></div>
        ${Number(invoice.discountAmount) ? `<div style="display:flex;justify-content:space-between"><span>الخصم</span><span>− ${esc(money(invoice.discountAmount, currency))}</span></div>` : ''}
      </div>
      <div class="thermal-total"><span>الإجمالي</span><span>${esc(money(total, currency))}</span></div>
      <div style="display:flex;justify-content:space-between;font-size:8px;margin-top:3px"><span>المدفوع</span><span>${esc(money(paid, currency))}</span></div>
      <div style="display:flex;justify-content:space-between;font-size:8px"><span>المتبقي</span><span>${esc(money(due, currency))}</span></div>
      ${status === 'cancelled' ? '<div style="text-align:center;font-weight:800;margin-top:4px">*** ملغاة ***</div>' : ''}
      <div class="thermal-foot">${esc(getSettings().invoice?.thermalFooter || 'شكراً لثقتكم')}<br>${esc(c.name)}</div>
    </div>`;
}

function pageCssForMode(mode) {
  if (mode === 'thermal58') return '@page{size:58mm auto;margin:2mm}html,body{width:58mm}';
  if (mode === 'thermal80') return '@page{size:80mm auto;margin:3mm}html,body{width:80mm}';
  return '@page{size:A4;margin:10mm}html,body{width:auto}';
}

export function openPrintDocument(bodyHtml, { title = 'طباعة', mode = 'a4', autoPrint = true } = {}) {
  const win = window.open('', '_blank', 'width=980,height=760');
  if (!win) throw new Error('المتصفح منع فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.');
  win.document.open();
  win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}${pageCssForMode(mode)}</style></head><body>${withPrintWatermark(bodyHtml, mode)}</body></html>`);
  win.document.close();
  if (autoPrint) triggerPrint(win, 650);
  return win;
}

export function printInvoice(invoice, mode = 'a4') {
  if (mode === 'thermal58') return openPrintDocument(buildInvoiceThermalHtml(invoice, 58), { title: `فاتورة ${invoice.number}`, mode });
  if (mode === 'thermal80') return openPrintDocument(buildInvoiceThermalHtml(invoice, 80), { title: `فاتورة ${invoice.number}`, mode });
  return openPrintDocument(buildInvoiceA4Html(invoice), { title: `فاتورة ${invoice.number}`, mode: 'a4' });
}

/**
 * Two-copy invoice (customer + staff) with a tear/cut separator. Used by the
 * automatic print-after-save flow and by the manual print chooser.
 */
export function buildInvoiceCopiesHtml(invoice, mode = 'thermal80') {
  const label = text => `<div class="copy-label">${esc(text)}</div>`;
  if (mode === 'thermal58' || mode === 'thermal80') {
    const width = mode === 'thermal58' ? 58 : 80;
    return `
      <div class="copy-block">${label('نسخة العميل')}${buildInvoiceThermalHtml(invoice, width)}</div>
      <div class="copy-separator">✂ — — — — — — — — — —</div>
      <div class="copy-block">${label('نسخة الموظف')}${buildInvoiceThermalHtml(invoice, width)}</div>`;
  }
  return `
    <div class="copy-block a4-copy-break">${label('نسخة العميل')}${buildInvoiceA4Html(invoice)}</div>
    <div class="copy-block">${label('نسخة الموظف')}${buildInvoiceA4Html(invoice)}</div>`;
}

export function printInvoiceCopies(invoice, mode = 'thermal80') {
  const modeKey = mode === 'thermal58' || mode === 'thermal80' ? mode : 'a4';
  return openPrintDocument(buildInvoiceCopiesHtml(invoice, modeKey), {
    title: `فاتورة ${invoice.number} — نسختان`, mode: modeKey,
  });
}

/** Auto-print after save when enabled in Settings. Silently skips on popup block. */
export function autoPrintInvoice(invoice) {
  const settings = getSettings().invoice || {};
  if (settings.autoPrint === false) return false;
  const mode = settings.printMode || 'thermal80';
  try {
    if (settings.twoCopyPrint === false) printInvoice(invoice, mode);
    else printInvoiceCopies(invoice, mode);
    return true;
  } catch (err) {
    console.warn('Auto print skipped:', err);
    return false;
  }
}

export function buildReportDocument({
  title = 'تقرير', subtitle = '', meta = [], summary = [], headers = [], rows = [],
  footer = '', orientation = 'portrait', note = '',
}) {
  const c = centerInfo();
  const report = getSettings().report || {};
  const showLogo = report.showLogo !== false;
  const showSummary = report.showSummary !== false;
  const showFooter = report.showFooter !== false;
  const headerNote = String(report.headerNote || '').trim();
  const tableHead = `<tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr>`;
  const tableRows = rows.map(row => `<tr>${row.map(cell => `<td>${cell == null ? '' : esc(cell)}</td>`).join('')}</tr>`).join('');
  return `
    <div class="print-doc">
      ${printWatermarkHtml()}
      ${showLogo ? '' : '<style>.print-header-brand img{display:none}</style>'}
      ${printHeaderHtml({
        title,
        subtitle,
        rightMeta: `تاريخ الإصدار: ${esc(dateText(today()))}<br>${esc(c.name)}<br>${esc(c.phone)}`,
      })}
      ${headerNote ? `<div class="print-note" style="margin:0 0 8px">${esc(headerNote)}</div>` : ''}
      ${meta.length ? `<div class="print-meta" style="font-size:9px;color:#514b41;line-height:1.8;margin-bottom:8px">${meta.map(esc).join(' — ')}</div>` : ''}
      ${showSummary && summary.length ? `<div class="print-kpis">${summary.map(s => `<div class="print-kpi"><span>${esc(s.label)}</span><strong>${esc(s.value)}</strong></div>`).join('')}</div>` : ''}
      <table class="print-table"><thead>${tableHead}</thead><tbody>${tableRows || `<tr><td colspan="${Math.max(1, headers.length)}" class="text-center muted">لا توجد بيانات في هذه الفترة</td></tr>`}</tbody></table>
      ${note ? `<div class="print-note">${esc(note)}</div>` : ''}
      ${showFooter ? `<div class="print-footer">
        <span>${esc(footer || report.footer || c.name)}</span>
        <span>${esc(c.name)} — ${esc(c.address)} — ${esc(c.phone)}</span>
      </div>` : ''}
    </div>`;
}

export function printReportDocument(doc) {
  const mode = doc.orientation === 'landscape' ? 'a4-landscape' : 'a4';
  const pageCss = doc.orientation === 'landscape' ? '@page{size:A4 landscape;margin:8mm}' : '@page{size:A4;margin:10mm}';
  const win = window.open('', '_blank', 'width=1100,height=800');
  if (!win) throw new Error('المتصفح منع فتح نافذة الطباعة.');
  win.document.open();
  win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(doc.title || 'تقرير')}</title><style>${PRINT_CSS}${pageCss}</style></head><body>${withPrintWatermark(doc.html, 'a4')}</body></html>`);
  win.document.close();
  triggerPrint(win, 700);
  return win;
}

export async function downloadInvoicePdf(invoice) {
  const html = buildInvoiceA4Html(invoice);
  await exportHtmlAsPdf(html, {
    filename: `فاتورة-${invoice.number || invoice.id}.pdf`,
    orientation: 'portrait',
    width: 794,
  });
}

export async function downloadInvoiceImage(invoice) {
  const html = buildInvoiceA4Html(invoice);
  await exportHtmlAsImage(html, {
    filename: `فاتورة-${invoice.number || invoice.id}.png`,
    width: 794,
  });
}

export async function shareInvoice(invoice) {
  const html = buildInvoiceA4Html(invoice);
  return shareHtmlAsImage(html, {
    filename: `فاتورة-${invoice.number || invoice.id}.png`,
    title: `فاتورة ${invoice.number}`,
    text: `${centerInfo().name} — فاتورة ${invoice.number}`,
  });
}

export function chooseInvoicePrint(invoiceId) {
  const invoice = findById('invoices', invoiceId);
  if (!invoice) { toast('الفاتورة غير موجودة.', 'error'); return; }
  const { form, root } = openModal({
    title: `طباعة / تصدير الفاتورة ${invoice.number}`,
    body: `
      <div class="wide">
        <div class="modal-note">اختر شكل الطباعة. الفاتورة الحرارية مناسبة لطابعات نقاط البيع 58mm و80mm، وA4 للطباعة الرسمية أو المشاركة.</div>
        <div class="print-choice-grid">
          <button type="button" class="print-choice" data-print-mode="a4">
            <span class="print-choice-icon">▤</span>
            <strong>فاتورة A4 رسمية</strong>
            <small>ورق A4 — تصميم كامل مع الشعار وبيانات المركز</small>
          </button>
          <button type="button" class="print-choice" data-print-mode="thermal80">
            <span class="print-choice-icon">▥</span>
            <strong>إيصال حراري 80mm</strong>
            <small>تخطيط POS مدمج للطابعات الحرارية</small>
          </button>
          <button type="button" class="print-choice" data-print-mode="thermal58">
            <span class="print-choice-icon">▦</span>
            <strong>إيصال حراري 58mm</strong>
            <small>أصغر حجم لإيصالات الجيب</small>
          </button>
          <button type="button" class="print-choice" data-print-mode="copies">
            <span class="print-choice-icon">⎙</span>
            <strong>نسختان (عميل + موظف)</strong>
            <small>طباعة مزدوجة بفاصل قص حسب مقاس الطباعة المحفوظ</small>
          </button>
        </div>
        <div class="print-choice-grid" style="margin-top:8px">
          <button type="button" class="print-choice secondary" data-export="pdf"><span class="print-choice-icon">PDF</span><strong>تنزيل PDF</strong><small>ملف A4 جاهز للمشاركة</small></button>
          <button type="button" class="print-choice secondary" data-export="image"><span class="print-choice-icon">PNG</span><strong>تنزيل صورة</strong><small>صورة عالية الجودة للفاتورة</small></button>
          <button type="button" class="print-choice secondary" data-export="share"><span class="print-choice-icon">↗</span><strong>مشاركة</strong><small>مشاركة الصورة عبر تطبيقات الجهاز</small></button>
        </div>
      </div>`,
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    size: 'wide',
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelectorAll('[data-print-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
          try {
            const mode = btn.dataset.printMode;
            if (mode === 'copies') printInvoiceCopies(invoice, getSettings().invoice?.printMode || 'thermal80');
            else printInvoice(invoice, mode);
            closeModal();
          } catch (err) { toast(err.message, 'error'); }
        });
      });
      modalRoot.querySelectorAll('[data-export]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const original = btn.querySelector('strong')?.textContent;
          btn.disabled = true;
          if (btn.querySelector('strong')) btn.querySelector('strong').textContent = 'جارٍ التحضير...';
          try {
            if (btn.dataset.export === 'pdf') { await downloadInvoicePdf(invoice); toast('تم تنزيل ملف PDF.'); }
            if (btn.dataset.export === 'image') { await downloadInvoiceImage(invoice); toast('تم تنزيل صورة الفاتورة.'); }
            if (btn.dataset.export === 'share') {
              const result = await shareInvoice(invoice);
              toast(result === 'shared' ? 'تم فتح نافذة المشاركة.' : 'تم تنزيل الصورة للمشاركة.');
            }
            closeModal();
          } catch (err) {
            toast(err?.message || 'تعذر التصدير.', 'error');
            btn.disabled = false;
            if (btn.querySelector('strong') && original) btn.querySelector('strong').textContent = original;
          }
        });
      });
    },
  });
  return { form, root };
}
