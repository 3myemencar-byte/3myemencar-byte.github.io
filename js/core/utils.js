import { CONFIG } from '../config.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function esc(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const nowIso = () => new Date().toISOString();
export const today = (date = new Date()) => {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const currentMonth = (date = new Date()) => today(date).slice(0, 7);

export function dateText(value, opts = {}) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return esc(value);
  return d.toLocaleDateString('ar', {
    year: 'numeric', month: opts.short === false ? 'long' : 'short', day: 'numeric',
  });
}

export function monthText(value) {
  if (!value) return '—';
  const d = new Date(`${String(value).slice(0, 7)}-01T12:00:00`);
  if (Number.isNaN(d.getTime())) return esc(value);
  return d.toLocaleDateString('ar', { year: 'numeric', month: 'long' });
}

export function dateTimeText(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function parseDate(value) {
  if (value == null || value === '') return '';
  if (value instanceof Date) return today(value);
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value).trim())) {
    const serial = Number(value);
    // Excel serial dates (1900 date system).
    if (serial > 20000 && serial < 90000) {
      const ms = Math.round((serial - 25569) * 86400 * 1000);
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) return today(d);
    }
  }
  const s = String(value).trim();
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${String(iso[2]).padStart(2, '0')}-${String(iso[3]).padStart(2, '0')}`;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    return `${year}-${String(dmy[2]).padStart(2, '0')}-${String(dmy[1]).padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? '' : today(parsed);
}

export const num = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
export const round = (value, decimals = 2) => {
  const factor = 10 ** decimals;
  return Math.round((num(value) + Number.EPSILON) * factor) / factor;
};
export const clamp = (value, min, max) => Math.min(max, Math.max(min, num(value)));
export const sum = (items, getter = x => x.amount) => items.reduce((total, item) => total + num(getter(item)), 0);

export function formatNumber(value, decimals = 2) {
  return num(value).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

export function groupBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

export const sortByDateDesc = (items, field = 'date') =>
  [...items].sort((a, b) => String(b[field] || '').localeCompare(String(a[field] || '')));

export function inRange(value, from = '', to = '') {
  const d = String(value || '').slice(0, 10);
  if (!d) return false;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

export function inMonth(value, month) {
  return String(value || '').startsWith(String(month || ''));
}

export function rangeForPeriod(mode, value) {
  const date = value || today();
  if (mode === 'month') {
    const month = date.slice(0, 7);
    const first = `${month}-01`;
    const d = new Date(`${first}T12:00:00`);
    d.setMonth(d.getMonth() + 1);
    d.setDate(0);
    return { from: first, to: today(d), month, label: monthText(month) };
  }
  if (mode === 'year') {
    const year = date.slice(0, 4);
    return { from: `${year}-01-01`, to: `${year}-12-31`, label: year };
  }
  return { from: date, to: date, label: dateText(date) };
}

export function lastMonths(count = 12, end = new Date()) {
  const out = [];
  const d = new Date(end.getFullYear(), end.getMonth(), 1);
  for (let i = 0; i < count; i += 1) {
    out.unshift(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    d.setMonth(d.getMonth() - 1);
  }
  return out;
}

export function safeJsonParse(text, fallback = null) {
  try { return JSON.parse(text); } catch { return fallback; }
}

export function debounce(fn, wait = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadJson(data, filename) {
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }), filename);
}

export async function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('تعذر قراءة الملف'));
    reader.readAsText(file, 'utf-8');
  });
}

export async function readFileDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('تعذر قراءة الملف'));
    reader.readAsDataURL(file);
  });
}

export async function readFileArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('تعذر قراءة الملف'));
    reader.readAsArrayBuffer(file);
  });
}

const scriptCache = new Map();
export function loadScript(src) {
  if (scriptCache.has(src)) return scriptCache.get(src);
  const promise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') return resolve();
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`تعذر تحميل ${src}`)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.src = src;
    script.onload = () => { script.dataset.loaded = '1'; resolve(); };
    script.onerror = () => reject(new Error(`تعذر تحميل ${src}`));
    document.head.appendChild(script);
  });
  scriptCache.set(src, promise);
  return promise;
}

export async function ensureVendor(name) {
  const vendorUrl = file => new URL(`../vendor/${file}`, import.meta.url).href;
  const paths = {
    xlsx: vendorUrl('xlsx.full.min.js'),
    html2canvas: vendorUrl('html2canvas.min.js'),
    jspdf: vendorUrl('jspdf.umd.min.js'),
    supabase: vendorUrl('supabase.js'),
  };
  if (!paths[name]) throw new Error(`مكتبة غير معروفة: ${name}`);
  if (name === 'xlsx' && !window.XLSX) await loadScript(paths.xlsx);
  if (name === 'html2canvas' && !window.html2canvas) await loadScript(paths.html2canvas);
  if (name === 'jspdf' && !(window.jspdf?.jsPDF)) await loadScript(paths.jspdf);
  if (name === 'supabase' && !window.supabase?.createClient) await loadScript(paths.supabase);
  return {
    xlsx: window.XLSX,
    html2canvas: window.html2canvas,
    jspdf: window.jspdf?.jsPDF,
    supabase: window.supabase,
  }[name];
}

export async function compressImage(file, maxSize = 512, quality = 0.88) {
  const dataUrl = await readFileDataUrl(file);
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('ملف الصورة غير صالح'));
    image.src = dataUrl;
  });
  const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png', quality);
}

export function toBase64(value) {
  return btoa(unescape(encodeURIComponent(String(value))));
}

export function fromBase64(value) {
  return decodeURIComponent(escape(atob(String(value))));
}

export function bytesToBase64(bytes) {
  let binary = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary);
}

export function base64ToBytes(value) {
  const binary = atob(String(value));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function safeFilename(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function openPrintWindow(html, title = '') {
  const win = window.open('', '_blank', 'width=980,height=760');
  if (!win) {
    throw new Error('المتصفح منع فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.');
  }
  win.document.open();
  win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title>${html}</head><body></body></html>`);
  win.document.close();
  return win;
}

export function triggerPrint(win, delay = 420) {
  const run = () => {
    try {
      win.focus();
      win.print();
    } catch {
      // The user can still print manually from the opened window.
    }
  };
  if (win.document.readyState === 'complete') setTimeout(run, delay);
  else win.addEventListener('load', () => setTimeout(run, delay), { once: true });
}

export function normalizeText(value) {
  return String(value ?? '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function matchSearch(haystack, needle) {
  const q = normalizeText(needle);
  if (!q) return true;
  return normalizeText(haystack).includes(q);
}

export function getPath(obj, path, fallback) {
  return String(path).split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj) ?? fallback;
}

export function setPath(obj, path, value) {
  const keys = String(path).split('.');
  let target = obj;
  keys.slice(0, -1).forEach(key => {
    if (!target[key] || typeof target[key] !== 'object') target[key] = {};
    target = target[key];
  });
  target[keys[keys.length - 1]] = value;
  return obj;
}

export function deepClone(value) {
  if (globalThis.structuredClone) return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

export function escapeHtml(value) { return esc(value); }

export function currencyDecimals(code) {
  return CONFIG.CURRENCIES[code]?.decimals ?? 2;
}
