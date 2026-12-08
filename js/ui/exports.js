import { CONFIG } from '../config.js';
import { getCenter, getSettings } from '../core/db.js';
import {
  ensureVendor, esc, safeFilename, downloadBlob, today, dateText, nowIso,
} from '../core/utils.js';

function metaLines() {
  const center = getCenter();
  return {
    name: center.name || CONFIG.APP_NAME,
    nameAr: center.nameAr || CONFIG.APP_NAME_AR,
    address: center.address || '',
    phone: [center.phone, center.phone2].filter(Boolean).join(' / '),
    email: center.email || '',
    logo: center.logo || CONFIG.LOGO_URL,
  };
}

export async function exportTableToExcel({
  filename = 'report.xlsx',
  title = 'تقرير',
  subtitle = '',
  headers = [],
  rows = [],
  totals = null,
  sheetName = 'التقرير',
  columnWidths = null,
}) {
  const XLSX = await ensureVendor('xlsx');
  if (!XLSX) throw new Error('تعذر تحميل مكتبة Excel. تحقق من الاتصال أو أعد تحميل التطبيق.');
  const center = metaLines();
  const colCount = Math.max(headers.length, 1);
  const aoa = [];
  aoa.push([center.name]);
  if (center.address || center.phone) aoa.push([[center.address, center.phone].filter(Boolean).join(' — ')]);
  aoa.push([title]);
  if (subtitle) aoa.push([subtitle]);
  aoa.push([`تاريخ الإصدار: ${today()} — ${new Date().toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })}`]);
  aoa.push([]);
  aoa.push(headers);
  for (const row of rows) aoa.push(row);
  if (totals) {
    aoa.push([]);
    for (const total of totals) {
      const line = new Array(colCount).fill('');
      line[0] = total.label;
      line[Math.max(1, colCount - 1)] = total.value;
      aoa.push(line);
    }
  }
  aoa.push([]);
  aoa.push([getSettings().report?.footer || center.name]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = columnWidths || headers.map((h, i) => ({ wch: i === 0 ? 24 : Math.max(13, String(h).length + 4) }));
  const merges = [];
  for (let r = 0; r < 5; r += 1) {
    merges.push({ s: { r, c: 0 }, e: { r, c: Math.max(0, colCount - 1) } });
  }
  const footerStart = aoa.length - 1;
  merges.push({ s: { r: footerStart, c: 0 }, e: { r: footerStart, c: Math.max(0, colCount - 1) } });
  ws['!merges'] = merges;
  ws['!views'] = [{ RTL: true }];
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 6, c: 0 }, e: { r: 6 + rows.length, c: Math.max(0, colCount - 1) } }) };
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, String(sheetName).slice(0, 31));
  XLSX.writeFile(wb, safeFilename(filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`));
  return true;
}

export async function exportCsv({ filename = 'report.csv', headers = [], rows = [] }) {
  const escapeCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const content = '\ufeff' + [headers, ...rows].map(row => row.map(escapeCell).join(',')).join('\r\n');
  downloadBlob(new Blob([content], { type: 'text/csv;charset=utf-8' }), safeFilename(filename));
}

async function waitForImages(root) {
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(images.map(img => {
    if (img.complete) return Promise.resolve();
    return new Promise(resolve => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
      setTimeout(resolve, 2500);
    });
  }));
}

function createCaptureHost(html, widthPx) {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-12000px;top:0;width:${widthPx}px;background:#ffffff;z-index:-1;direction:rtl;`;
  host.innerHTML = `<div class="print-doc" style="background:#fff;color:#282621;padding:26px;font-family:'Cairo',Tahoma,Arial,sans-serif;direction:rtl;width:100%;box-sizing:border-box">${html}</div>`;
  document.body.appendChild(host);
  return host;
}

export async function htmlToCanvas(html, { width = 1123 } = {}) {
  const html2canvas = await ensureVendor('html2canvas');
  if (!html2canvas) throw new Error('تعذر تحميل محرك التصدير. أعد تحميل التطبيق.');
  const host = createCaptureHost(html, width);
  try {
    await waitForImages(host);
    await new Promise(resolve => setTimeout(resolve, 80));
    const target = host.firstElementChild;
    const canvas = await html2canvas(target, {
      scale: 2,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      logging: false,
      windowWidth: width,
    });
    return canvas;
  } finally {
    host.remove();
  }
}

export async function exportHtmlAsPdf(html, {
  filename = 'document.pdf',
  orientation = 'portrait',
  width = null,
  marginMm = 8,
} = {}) {
  const jsPDF = await ensureVendor('jspdf');
  if (!jsPDF) throw new Error('تعذر تحميل مكتبة PDF. أعد تحميل التطبيق.');
  const canvasWidth = width || (orientation === 'landscape' ? 1123 : 794);
  const canvas = await htmlToCanvas(html, { width: canvasWidth });
  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const imgWidth = pageWidth - marginMm * 2;
  const imgHeight = (canvas.height * imgWidth) / canvas.width;
  const pageContentHeight = pageHeight - marginMm * 2;
  const imageData = canvas.toDataURL('image/jpeg', 0.94);
  let heightLeft = imgHeight;
  let position = marginMm;
  pdf.addImage(imageData, 'JPEG', marginMm, position, imgWidth, imgHeight, undefined, 'FAST');
  heightLeft -= pageContentHeight;
  while (heightLeft > 0) {
    position = marginMm - (imgHeight - heightLeft);
    pdf.addPage();
    pdf.addImage(imageData, 'JPEG', marginMm, position, imgWidth, imgHeight, undefined, 'FAST');
    heightLeft -= pageContentHeight;
  }
  const pageCount = pdf.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i += 1) {
    pdf.setPage(i);
    pdf.setFontSize(7);
    pdf.setTextColor(130, 121, 109);
    pdf.text(`${metaLines().name} — ${today()} — ${i}/${pageCount}`, pageWidth - marginMm, pageHeight - 3, { align: 'right' });
  }
  pdf.save(safeFilename(filename.endsWith('.pdf') ? filename : `${filename}.pdf`));
  return true;
}

export async function exportHtmlAsImage(html, { filename = 'document.png', width = 1123 } = {}) {
  const canvas = await htmlToCanvas(html, { width });
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png', 1));
  if (!blob) throw new Error('تعذر إنشاء الصورة.');
  downloadBlob(blob, safeFilename(filename.endsWith('.png') ? filename : `${filename}.png`));
  return true;
}

export async function shareHtmlAsImage(html, { filename = 'invoice.png', title = 'فاتورة', text = '' } = {}) {
  const canvas = await htmlToCanvas(html, { width: 794 });
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png', 1));
  if (!blob) throw new Error('تعذر إنشاء الصورة.');
  const file = new File([blob], safeFilename(filename), { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] }) && navigator.share) {
    await navigator.share({ files: [file], title, text });
    return 'shared';
  }
  downloadBlob(blob, safeFilename(filename));
  return 'downloaded';
}

export async function exportElementAsPdf(element, { filename = 'document.pdf', orientation = 'portrait' } = {}) {
  const jsPDF = await ensureVendor('jspdf');
  const html2canvas = await ensureVendor('html2canvas');
  if (!jsPDF || !html2canvas) throw new Error('تعذر تحميل محرك PDF.');
  const canvas = await html2canvas(element, { scale: 2, useCORS: true, backgroundColor: '#fff', logging: false });
  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const imgWidth = pageWidth - 16;
  const imgHeight = (canvas.height * imgWidth) / canvas.width;
  let heightLeft = imgHeight;
  let position = 8;
  const imageData = canvas.toDataURL('image/jpeg', 0.94);
  pdf.addImage(imageData, 'JPEG', 8, position, imgWidth, imgHeight, undefined, 'FAST');
  heightLeft -= (pageHeight - 16);
  while (heightLeft > 0) {
    position = 8 - (imgHeight - heightLeft);
    pdf.addPage();
    pdf.addImage(imageData, 'JPEG', 8, position, imgWidth, imgHeight, undefined, 'FAST');
    heightLeft -= (pageHeight - 16);
  }
  pdf.save(safeFilename(filename.endsWith('.pdf') ? filename : `${filename}.pdf`));
  return true;
}

export function exportCenterMeta() { return metaLines(); }
