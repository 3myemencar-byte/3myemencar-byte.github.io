import { CONFIG, PERMISSIONS } from '../config.js';
import {
  getState, getSettings, getCenter, getCollection, money, moneyBase, multiMoney,
  invoiceStatusBadge, walletTypeLabel, storageInfo,
} from '../core/db.js';
import { currentUser, can, isAdmin, authModeLabel, logout } from '../core/auth.js';
import { getSyncStatus, syncStatusLabel, syncNow } from '../core/sync.js';
import { $, $$, esc, today, dateText, formatNumber, debounce, safeFilename } from '../core/utils.js';
import { enhanceResponsiveTables, bindResponsiveUI } from './responsive.js';

const PAGES = {
  dashboard: { icon: '▦', label: 'الرئيسية', eyebrow: 'نظرة عامة', title: 'حركة المركز اليوم', permission: 'dashboard.view' },
  invoices: { icon: '◇', label: 'الفواتير', eyebrow: 'المبيعات', title: 'الفواتير والخدمات', permission: 'invoices.view' },
  deferred: { icon: '◔', label: 'السيارات الآجلة', short: 'الآجل', eyebrow: 'الآجل', title: 'السيارات الآجلة', permission: 'invoices.view' },
  customers: { icon: '◷', label: 'العملاء', eyebrow: 'الذمم المدينة', title: 'العملاء والتحصيلات', permission: 'customers.view' },
  suppliers: { icon: '⇄', label: 'الموردون', eyebrow: 'الذمم الدائنة', title: 'الموردون والمشتريات', permission: 'suppliers.view' },
  expenses: { icon: '↗', label: 'المصروفات', eyebrow: 'التشغيل', title: 'المصروفات والاستهلاك', permission: 'expenses.view' },
  workers: { icon: '♙', label: 'العمال', eyebrow: 'شؤون العاملين', title: 'العمال والرواتب', permission: 'workers.view' },
  reports: { icon: '▤', label: 'التقارير', eyebrow: 'التحليل', title: 'التقارير والحركة المالية', permission: 'reports.view' },
  migration: { icon: '⇧', label: 'الترحيل', eyebrow: 'البداية', title: 'الأرصدة الافتتاحية والترحيل', permission: 'migration.manage' },
  users: { icon: '♜', label: 'المستخدمون', eyebrow: 'الصلاحيات', title: 'إدارة المستخدمين', permission: 'users.manage' },
  settings: { icon: '⚙', label: 'الإعدادات', eyebrow: 'إدارة النظام', title: 'الإعدادات', permission: 'settings.manage' },
};

const renderers = new Map();
const actions = new Map();
let activePage = CONFIG.DEFAULT_PAGE;
let selectedDate = today();
let modalRoot = null;
let modalResolver = null;
let refreshQueued = false;

export function registerPage(key, renderer) {
  renderers.set(key, renderer);
}

export function registerAction(name, fn) {
  actions.set(name, fn);
}

export function runAction(name, payload) {
  const fn = actions.get(name);
  if (!fn) return false;
  try {
    fn(payload);
  } catch (err) {
    console.error(`Action ${name} failed:`, err);
    toast(err?.message || String(err), 'error');
  }
  return true;
}

export function getActivePage() { return activePage; }
export function getSelectedDate() { return selectedDate; }
export function setSelectedDate(value) {
  selectedDate = value || today();
  const input = $('#global-date');
  if (input) input.value = selectedDate;
}
export function pageConfig(key = activePage) { return PAGES[key] || PAGES.dashboard; }

export function availablePages() {
  return Object.entries(PAGES)
    .filter(([, page]) => can(page.permission))
    .map(([key, page]) => ({ key, ...page }));
}

const MOBILE_PRIMARY_PAGES = new Set(['dashboard', 'invoices', 'deferred', 'customers', 'suppliers']);

function navLabelHtml(page) {
  if (!page.short) return `<span class="nav-label">${esc(page.label)}</span>`;
  return `<span class="nav-label nav-label-full">${esc(page.label)}</span><span class="nav-label nav-label-short">${esc(page.short)}</span>`;
}

export function renderNav() {
  const nav = $('#main-nav');
  if (!nav) return;
  const pages = availablePages();
  nav.innerHTML = pages.map(page => `
    <button class="nav-item ${page.key === activePage ? 'active' : ''} ${MOBILE_PRIMARY_PAGES.has(page.key) ? 'nav-primary' : 'nav-secondary'}" data-page="${page.key}">
      <span aria-hidden="true">${page.icon}</span>${navLabelHtml(page)}
    </button>`).join('') + `
    <button class="nav-item nav-more" type="button" data-drawer-open aria-label="بقية الأقسام">
      <span aria-hidden="true">☰</span><span class="nav-label">المزيد</span>
    </button>`;
  const drawerNav = $('#drawer-nav');
  if (drawerNav) {
    drawerNav.innerHTML = pages.map(page => `
      <button class="nav-item drawer-nav-item ${page.key === activePage ? 'active' : ''}" data-page="${page.key}">
        <span aria-hidden="true">${page.icon}</span><span class="nav-label">${esc(page.label)}</span>
      </button>`).join('') || '<div class="empty-state" style="padding:18px 8px">لا توجد صفحات مسموحة لهذا المستخدم.</div>';
  }
  // Keep the active item visible when the menu is taller/wider than the viewport.
  const activeItem = nav.querySelector('.nav-item.active');
  if (activeItem) {
    const navRect = nav.getBoundingClientRect();
    const itemRect = activeItem.getBoundingClientRect();
    if (itemRect.top < navRect.top) nav.scrollTop += itemRect.top - navRect.top;
    else if (itemRect.bottom > navRect.bottom) nav.scrollTop += itemRect.bottom - navRect.bottom;
    if (itemRect.left < navRect.left) nav.scrollLeft += itemRect.left - navRect.left;
    else if (itemRect.right > navRect.right) nav.scrollLeft += itemRect.right - navRect.right;
  }
}

export function openNavDrawer() {
  const drawer = $('#nav-drawer');
  if (!drawer) return;
  drawer.hidden = false;
  document.body.classList.add('drawer-open');
  requestAnimationFrame(() => drawer.classList.add('open'));
  $('#nav-drawer-close')?.focus({ preventScroll: true });
}

export function closeNavDrawer() {
  const drawer = $('#nav-drawer');
  if (!drawer) return;
  drawer.classList.remove('open');
  document.body.classList.remove('drawer-open');
  setTimeout(() => {
    if (!drawer.classList.contains('open')) drawer.hidden = true;
  }, 240);
}

export function renderShell() {
  const settings = getSettings();
  const center = getCenter();
  const user = currentUser();
  const logo = center.logo || CONFIG.LOGO_URL;
  $$('.js-center-logo').forEach(img => { img.src = logo; });
  $$('.js-center-name').forEach(el => { el.textContent = center.name || CONFIG.APP_NAME; });
  $$('.js-center-name-ar').forEach(el => { el.textContent = center.nameAr || CONFIG.APP_NAME_AR; });
  document.title = `${center.name || CONFIG.APP_NAME} | ${pageConfig().title}`;

  const sidebarDate = $('#sidebar-date');
  const dateLabel = new Date().toLocaleDateString('ar', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  if (sidebarDate) sidebarDate.textContent = dateLabel;
  const drawerDate = $('.js-drawer-date');
  if (drawerDate) drawerDate.textContent = dateLabel;
  const userChip = $('#topbar-user');
  if (userChip) {
    userChip.innerHTML = `
      <span class="user-chip-avatar">${esc((user?.fullName || 'م').slice(0, 1))}</span>
      <span class="user-chip-text"><strong>${esc(user?.fullName || '')}</strong><small>${user?.role === 'admin' ? 'مدير النظام' : 'مستخدم'} · ${esc(authModeLabel())}</small></span>`;
  }
  const modeBadge = $('#mode-badge');
  if (modeBadge) {
    const cloud = authModeLabel() === 'سحابي';
    modeBadge.textContent = cloud ? 'سحابي' : authModeLabel();
    modeBadge.className = `mode-badge ${cloud ? 'cloud' : 'local'}`;
  }
  const dateInput = $('#global-date');
  if (dateInput && !dateInput.value) dateInput.value = selectedDate;
  const quick = $('#quick-invoice');
  if (quick) quick.hidden = !can('invoices.create') || !['dashboard', 'invoices'].includes(activePage);
  const topQuick = $('#top-quick-invoice');
  if (topQuick) topQuick.hidden = !can('invoices.create') || !['dashboard', 'invoices'].includes(activePage);
  renderNav();
  renderSyncIndicator();
  renderPasswordBanner();
}

export function renderSyncIndicator() {
  const el = $('#sync-indicator');
  if (!el) return;
  const status = getSyncStatus();
  el.className = `sync-indicator ${status.state}`;
  el.innerHTML = `<span class="sync-dot"></span><span>${esc(syncStatusLabel(status))}</span>`;
  el.title = status.message || '';
}

export function renderPasswordBanner() {
  const banner = $('#password-banner');
  if (!banner) return;
  const user = currentUser();
  if (!user?.mustChangePassword) { banner.hidden = true; return; }
  banner.hidden = false;
  banner.innerHTML = `
    <div><strong>تنبيه أمني:</strong> أنت تستخدم كلمة المرور الافتراضية. غيّرها الآن من إدارة المستخدمين.</div>
    <button class="secondary-button" type="button" data-action="change-own-password">تغيير كلمة المرور</button>`;
}

export function setPage(key, { force = false } = {}) {
  if (!PAGES[key]) key = 'dashboard';
  if (!force && !can(PAGES[key].permission)) {
    const fallback = availablePages()[0]?.key;
    if (fallback && fallback !== key) return setPage(fallback, { force: true });
    toast('ليست لديك صلاحية للوصول إلى هذه الصفحة.', 'error');
    return;
  }
  activePage = key;
  $$('.page').forEach(el => el.classList.toggle('active', el.id === `page-${key}`));
  $$('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.page === key));
  const page = PAGES[key];
  const eyebrow = $('#page-eyebrow');
  const title = $('#page-title');
  if (eyebrow) eyebrow.textContent = page.eyebrow;
  if (title) title.textContent = page.title;
  renderShell();
  refresh();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function refresh() {
  const page = pageConfig();
  const section = $(`#page-${activePage}`);
  if (!section) return;
  const renderer = renderers.get(activePage);
  if (!renderer) {
    section.innerHTML = `<div class="panel"><div class="empty-state">هذه الصفحة غير متاحة.</div></div>`;
    return;
  }
  try {
    renderer(section);
  } catch (err) {
    console.error(`Render failed for ${activePage}:`, err);
    section.innerHTML = `
      <div class="panel">
        <div class="panel-heading"><div><h2>تعذر عرض الصفحة</h2><p>${esc(err?.message || err)}</p></div></div>
        <button class="secondary-button" type="button" data-action="reload-app">إعادة تحميل التطبيق</button>
      </div>`;
  }
  watchResponsiveTables(section);
}

/* Tables are often re-rendered inside a page without a full refresh (search,
   filters, report tabs). Keep labels and the mobile action trigger in sync. */
let tablesObserver = null;
function watchResponsiveTables(section) {
  try {
    enhanceResponsiveTables(section);
  } catch (err) {
    console.error('Responsive table enhancement failed:', err);
  }
  if (typeof MutationObserver === 'undefined') return;
  if (!tablesObserver) {
    tablesObserver = new MutationObserver(() => {
      const active = document.querySelector('.page.active');
      if (!active) return;
      requestAnimationFrame(() => {
        try { enhanceResponsiveTables(active); } catch (err) { console.error(err); }
      });
    });
  }
  tablesObserver.disconnect();
  tablesObserver.observe(section, { childList: true, subtree: true });
}

export function refreshSoon() {
  if (refreshQueued) return;
  refreshQueued = true;
  setTimeout(() => {
    refreshQueued = false;
    renderShell();
    refresh();
  }, 30);
}

export function afterChange(message, { keepPage = true } = {}) {
  if (message) toast(message, 'success');
  renderShell();
  if (keepPage) refresh();
}

export function pageToolbar(title, description, actions = '') {
  return `
    <div class="page-toolbar">
      <div><h2>${esc(title)}</h2><p>${description}</p></div>
      <div>${actions}</div>
    </div>`;
}

export function statCard(label, value, icon, accent = 'var(--copper)', foot = '', opts = {}) {
  const attrs = [];
  if (opts.goto) attrs.push(`data-stat-goto="${esc(opts.goto)}"`);
  if (opts.action) attrs.push(`data-stat-action="${esc(opts.action)}"`);
  if (opts.detail) attrs.push(`data-stat-detail="${esc(opts.detail)}"`);
  if (opts.id) attrs.push(`data-stat-id="${esc(opts.id)}"`);
  const clickable = opts.goto || opts.action || opts.detail;
  return `<div class="stat-card ${clickable ? 'stat-clickable' : ''}" style="--accent:${accent}" ${attrs.join(' ')} role="${clickable ? 'button' : ''}" ${clickable ? 'tabindex="0"' : ''}>
    <div class="stat-top"><span>${esc(label)}</span><span class="stat-icon">${icon}</span></div>
    <div class="stat-value">${value}</div>
    <div class="stat-foot">${foot}</div>
  </div>`;
}

export function emptyRow(colspan, message) {
  return `<tr><td colspan="${colspan}"><div class="empty-state">${esc(message)}</div></td></tr>`;
}

export function badge(text, cls = '') {
  return `<span class="badge ${cls}">${esc(text)}</span>`;
}

export function statusBadge(status) {
  return invoiceStatusBadge(status);
}

export function iconButton(action, title, icon = '×', dataset = {}) {
  const attrs = Object.entries(dataset).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  return `<button class="icon-button" type="button" title="${esc(title)}" data-action="${esc(action)}" ${attrs}>${icon}</button>`;
}

export function actionButtons(buttons) {
  return `<div class="row-actions">${buttons.join('')}</div>`;
}

export function textButton(action, label, dataset = {}, cls = 'text-button') {
  const attrs = Object.entries(dataset).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  return `<button class="${cls}" type="button" data-action="${esc(action)}" ${attrs}>${esc(label)}</button>`;
}

export function moneyCell(amount, currency = 'YER', base = null) {
  const main = money(amount, currency);
  if (currency !== 'YER' && base != null) {
    return `<strong>${main}</strong><br><span class="muted">${moneyBase(base)}</span>`;
  }
  return `<strong>${main}</strong>`;
}

export function walletBadge(name) {
  return `<span class="badge wallet">${esc(name || '—')}</span>`;
}

export function walletTypeBadge(type) {
  return `<span class="badge wallet">${esc(walletTypeLabel(type))}</span>`;
}

export function currencyBadge(code) {
  return `<span class="badge wallet">${esc(code || 'YER')}</span>`;
}

/* ───────────────────────────── MODALS ───────────────────────────── */

function ensureModalRoot() {
  modalRoot = $('#modal-root');
  return modalRoot;
}

export function closeModal() {
  const root = ensureModalRoot();
  if (root) root.innerHTML = '';
  modalResolver = null;
  document.body.classList.remove('modal-open');
}

export function openModal({
  title, body, submitLabel = 'حفظ', cancelLabel = 'إلغاء', onSubmit = null,
  size = '', onMount = null, extraActions = '', hideSubmit = false, hideCancel = false,
  submitClass = 'primary-button', note = '',
}) {
  const root = ensureModalRoot();
  if (!root) return;
  const sizeClass = size === 'wide' ? 'modal-wide' : size === 'xwide' ? 'modal-xwide' : size === 'small' ? 'modal-small' : '';
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card ${sizeClass}">
        <div class="modal-head"><h2>${esc(title)}</h2><button class="modal-close" type="button" data-modal-close>×</button></div>
        <form class="modal-form" novalidate>
          ${note ? `<div class="modal-note wide">${note}</div>` : ''}
          ${body}
          <div class="modal-error wide" hidden></div>
          <div class="modal-actions">
            ${hideSubmit ? '' : `<button class="${submitClass}" type="submit">${esc(submitLabel)}</button>`}
            ${extraActions}
            ${hideCancel ? '' : `<button class="secondary-button" type="button" data-modal-close>${esc(cancelLabel)}</button>`}
          </div>
        </form>
      </div>
    </div>`;
  document.body.classList.add('modal-open');
  const backdrop = $('.modal-backdrop', root);
  const form = $('.modal-form', root);
  root.querySelectorAll('[data-modal-close]').forEach(btn => { btn.onclick = closeModal; });
  backdrop.addEventListener('mousedown', event => {
    if (event.target === backdrop) closeModal();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const errorBox = $('.modal-error', form);
    errorBox.hidden = true;
    if (submit) { submit.disabled = true; submit.dataset.originalText = submit.textContent; submit.textContent = 'جارٍ الحفظ...'; }
    try {
      if (onSubmit) {
        const result = await onSubmit(form, event);
        if (result === false) {
          if (submit) { submit.disabled = false; submit.textContent = submit.dataset.originalText || submitLabel; }
          return;
        }
      }
      closeModal();
    } catch (err) {
      console.error(err);
      errorBox.hidden = false;
      errorBox.textContent = err?.message || String(err);
      if (submit) { submit.disabled = false; submit.textContent = submit.dataset.originalText || submitLabel; }
    }
  });
  const firstInput = form.querySelector('input:not([type="hidden"]), select, textarea');
  setTimeout(() => firstInput?.focus(), 60);
  if (onMount) {
    try { onMount(form, root); } catch (err) { console.error(err); }
  }
  return { root, form };
}

export function confirmDialog({ title = 'تأكيد', message = '', confirmLabel = 'تأكيد', danger = false, onConfirm = null }) {
  return new Promise(resolve => {
    const { form } = openModal({
      title,
      body: `<div class="confirm-body wide">${message}</div>`,
      submitLabel: confirmLabel,
      submitClass: danger ? 'primary-button danger-button' : 'primary-button',
      onSubmit: async () => {
        if (onConfirm) await onConfirm();
        resolve(true);
      },
      onMount: (formEl, root) => {
        root.querySelectorAll('[data-modal-close]').forEach(btn => {
          btn.addEventListener('click', () => resolve(false), { once: true });
        });
        formEl.addEventListener('cancel', () => resolve(false));
      },
    });
    if (!form) resolve(false);
  });
}

export function promptDialog({ title, label, value = '', placeholder = '', type = 'text', required = true }) {
  return new Promise(resolve => {
    let submitted = false;
    openModal({
      title,
      body: field(label, `<input name="value" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''}>`),
      submitLabel: 'تأكيد',
      onSubmit: form => {
        submitted = true;
        const val = String(new FormData(form).get('value') || '').trim();
        if (required && !val) throw new Error('هذا الحقل مطلوب.');
        resolve(val);
      },
      onMount: (formEl, root) => {
        root.querySelectorAll('[data-modal-close]').forEach(btn => {
          btn.addEventListener('click', () => { if (!submitted) resolve(null); }, { once: true });
        });
        formEl.addEventListener('cancel', () => { if (!submitted) resolve(null); });
      },
    });
  });
}

export function setModalError(message) {
  const errorBox = $('.modal-error');
  if (!errorBox) return;
  errorBox.hidden = false;
  errorBox.textContent = message;
}

export function toast(message, type = 'success') {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.className = `show ${type}`;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { el.className = ''; }, CONFIG.TOAST_MS);
}

/* ───────────────────────────── FORM HELPERS ───────────────────────────── */

export function field(label, inputHtml, hint = '', cls = '') {
  return `<label class="field ${cls}">${esc(label)}${inputHtml}${hint ? `<small class="field-hint">${esc(hint)}</small>` : ''}</label>`;
}

export function textInput(name, label, { value = '', type = 'text', required = false, placeholder = '', hint = '', cls = '', attrs = '' } = {}) {
  return field(label, `<input name="${esc(name)}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} ${attrs}>`, hint, cls);
}
export function numberInput(name, label, { value = '', required = false, min = '0', step = 'any', hint = '', cls = '', placeholder = '' } = {}) {
  return field(label, `<input name="${esc(name)}" type="number" inputmode="decimal" value="${esc(value)}" min="${esc(min)}" step="${esc(step)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''}>`, hint, cls);
}
export function dateInput(name, label, { value = today(), required = true, hint = '', cls = '' } = {}) {
  return field(label, `<input name="${esc(name)}" type="date" value="${esc(value)}" ${required ? 'required' : ''}>`, hint, cls);
}
export function textareaInput(name, label, { value = '', rows = 3, placeholder = '', cls = 'wide', hint = '' } = {}) {
  return field(label, `<textarea name="${esc(name)}" rows="${rows}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`, hint, cls);
}
export function selectInput(name, label, options, { value = '', required = false, hint = '', cls = '', attrs = '' } = {}) {
  const opts = options.map(opt => {
    const val = Array.isArray(opt) ? opt[0] : opt.value;
    const text = Array.isArray(opt) ? opt[1] : opt.label;
    return `<option value="${esc(val)}" ${String(val) === String(value) ? 'selected' : ''}>${esc(text)}</option>`;
  }).join('');
  return field(label, `<select name="${esc(name)}" ${required ? 'required' : ''} ${attrs}>${opts}</select>`, hint, cls);
}
/**
 * Searchable quick-select input. Renders a text input with a datalist and a
 * hidden input that carries the real record id to the form.
 */
export function comboInput(name, label, options = [], { value = '', required = false, placeholder = '', cls = '', hint = '', attrs = '' } = {}) {
  const listId = `combo-${name}-${Math.random().toString(36).slice(2, 8)}`;
  const current = options.find(([id]) => String(id) === String(value));
  const display = current ? current[1] : '';
  return field(label, `
    <input type="text" data-combo="${esc(name)}" list="${listId}" value="${esc(display)}" placeholder="${esc(placeholder)}" autocomplete="off" ${required ? 'required' : ''} ${attrs}>
    <input type="hidden" name="${esc(name)}" value="${esc(value)}">
    <datalist id="${listId}">${options.map(([id, text]) => `<option data-value="${esc(id)}" value="${esc(text)}"></option>`).join('')}</datalist>`,
  hint, cls);
}
export function currencySelect(name = 'currency', label = 'العملة', { value = 'YER', cls = '', required = true } = {}) {
  return selectInput(name, label, CONFIG.CURRENCY_CODES.map(code => [code, `${CONFIG.CURRENCIES[code].name} (${code})`]), { value, cls, required });
}
export function walletOptions({ includeEmpty = false, onlyActive = true } = {}) {
  const wallets = getCollection('wallets').filter(w => !onlyActive || w.active !== false);
  const opts = wallets.map(w => [w.id, `${w.name} — ${walletTypeLabel(w.type)}`]);
  if (includeEmpty) opts.unshift(['', '— بدون محفظة / آجل —']);
  return opts;
}
export function walletSelect(name = 'walletId', label = 'الخزنة / المحفظة', { value = '', includeEmpty = false, required = true, cls = '' } = {}) {
  return selectInput(name, label, walletOptions({ includeEmpty }), { value, required, cls });
}
/** Ready-made voucher types (from Settings → القوائم الجاهزة). */
export function voucherTypeOptions(kind = 'receipt') {
  const vouchers = getSettings().vouchers || {};
  const list = kind === 'supplier' ? vouchers.supplierTypes : vouchers.receiptTypes;
  return (Array.isArray(list) && list.length ? list : [kind === 'supplier' ? 'سداد نقدي' : 'تحصيل نقدي', 'أخرى']).map(v => [v, v]);
}
export function voucherTypeSelect(name = 'voucherType', label = 'نوع السند', { kind = 'receipt', value = '', required = false, cls = '' } = {}) {
  return selectInput(name, label, voucherTypeOptions(kind), { value, required, cls });
}
export function voucherNoteOptions(kind = 'receipt') {
  const vouchers = getSettings().vouchers || {};
  const list = kind === 'supplier' ? vouchers.supplierNotes : vouchers.receiptNotes;
  return (Array.isArray(list) && list.length ? list : ['دفعة على الحساب', 'أخرى']).map(v => [v, v]);
}
export function voucherNoteInput(name = 'note', label = 'البيان الجاهز', { kind = 'receipt', value = '', required = false, cls = '', placeholder = 'ابحث أو اكتب البيان' } = {}) {
  return comboInput(name, label, voucherNoteOptions(kind), { value, required, cls, placeholder });
}
export function customerOptions({ includeEmpty = true } = {}) {
  const opts = getCollection('customers').sort((a, b) => a.name.localeCompare(b.name, 'ar')).map(c => [c.id, c.name]);
  if (includeEmpty) opts.unshift(['', '— اختر العميل —']);
  return opts;
}
export function customerSelect(name = 'customerId', label = 'العميل', { value = '', required = true, cls = '' } = {}) {
  return selectInput(name, label, customerOptions(), { value, required, cls });
}
export function supplierOptions({ includeEmpty = true } = {}) {
  const opts = getCollection('suppliers').sort((a, b) => a.name.localeCompare(b.name, 'ar')).map(s => [s.id, s.name]);
  if (includeEmpty) opts.unshift(['', '— اختر المورد —']);
  return opts;
}
export function supplierSelect(name = 'supplierId', label = 'المورد', { value = '', required = false, cls = '' } = {}) {
  return selectInput(name, label, supplierOptions(), { value, required, cls });
}
export function categoryOptions({ includeEmpty = true } = {}) {
  const opts = getCollection('categories').sort((a, b) => a.name.localeCompare(b.name, 'ar')).map(c => [c.id, c.name]);
  if (includeEmpty) opts.unshift(['', '— اختر البند —']);
  return opts;
}
export function categorySelect(name = 'categoryId', label = 'بند المصروف', { value = '', required = true, cls = '' } = {}) {
  return selectInput(name, label, categoryOptions(), { value, required, cls });
}
export function workerOptions({ includeEmpty = true } = {}) {
  const opts = getCollection('workers').filter(w => w.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'ar')).map(w => [w.id, w.name]);
  if (includeEmpty) opts.unshift(['', '— اختر العامل —']);
  return opts;
}
export function workerSelect(name = 'workerId', label = 'العامل', { value = '', required = true, cls = '' } = {}) {
  return selectInput(name, label, workerOptions(), { value, required, cls });
}
export function serviceOptions({ includeEmpty = true } = {}) {
  const opts = getCollection('services').filter(s => s.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'ar')).map(s => [s.id, s.name]);
  if (includeEmpty) opts.unshift(['', '— خدمة مخصصة —']);
  return opts;
}
export function serviceSelect(name = 'serviceId', label = 'الخدمة', { value = '', cls = '' } = {}) {
  return selectInput(name, label, serviceOptions(), { value, required: false, cls });
}
export function formValues(form) {
  const data = new FormData(form);
  const values = {};
  for (const [key, value] of data.entries()) {
    if (key.endsWith('[]')) {
      const clean = key.slice(0, -2);
      values[clean] = values[clean] || [];
      values[clean].push(String(value));
    } else {
      values[key] = typeof value === 'string' ? value : value;
    }
  }
  form.querySelectorAll('input[type="checkbox"][name]').forEach(input => {
    values[input.name] = input.checked;
  });
  return values;
}
export function requireFields(values, fields) {
  for (const [key, label] of Object.entries(fields)) {
    if (values[key] == null || String(values[key]).trim() === '') throw new Error(`الحقل "${label}" مطلوب.`);
  }
}
export function requirePositive(values, fields) {
  for (const [key, label] of Object.entries(fields)) {
    if (!(Number(values[key]) > 0)) throw new Error(`الحقل "${label}" يجب أن يكون أكبر من صفر.`);
  }
}
export function validateDateValue(value, label = 'التاريخ') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) throw new Error(`${label} غير صالح.`);
  const d = new Date(`${value}T12:00:00`);
  if (Number.isNaN(d.getTime())) throw new Error(`${label} غير صالح.`);
}
export function setBusy(button, busy, text = 'جارٍ التنفيذ...') {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    button.textContent = text;
  } else {
    button.disabled = false;
    button.textContent = button.dataset.originalText || button.textContent;
  }
}

/* ───────────────────────────── GLOBAL BINDINGS ───────────────────────────── */

// Fields that participate in Enter-to-next navigation. Buttons, checkboxes,
// radios and hidden inputs are deliberately excluded: pressing Enter on them
// must keep its native meaning. Textareas are excluded so Enter can add a
// new line instead of jumping away.
const ENTER_FIELD_SELECTOR = 'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([disabled]), select:not([disabled]), textarea:not([disabled])';

function isTypingField(el) {
  if (!el || typeof el.matches !== 'function') return false;
  if (el.tagName === 'TEXTAREA') return false;
  return el.matches(ENTER_FIELD_SELECTOR);
}

function visibleFields(scope) {
  return [...scope.querySelectorAll(ENTER_FIELD_SELECTOR)].filter(el => {
    if (el.disabled) return false;
    if (el.type === 'text' && el.readOnly && el.tabIndex < 0) return false;
    return el.getClientRects().length > 0;
  });
}

/**
 * Pressing Enter inside a form field moves to the next field instead of
 * submitting the form. Saving stays an explicit action: when the last field
 * is reached, focus moves to the save button, and a second Enter saves.
 */
function handleEnterNavigation(event) {
  if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !isTypingField(target)) return;

  const form = target.closest('form');
  // The login form keeps Enter = submit, because there is nothing to fill next.
  if (form?.id === 'login-form') return;
  // Forms save explicitly; migration opening-balance cards save with their own
  // buttons while not being wrapped in a <form>.
  const scope = form || target.closest('.migration-card, .settings-section, .report-filter-bar');
  if (!scope) return;

  const fields = visibleFields(scope);
  const index = fields.indexOf(target);
  if (index < 0) return;

  // Stop the browser's implicit form submission, which used to save the
  // invoice/customer/operation as soon as Enter was pressed.
  event.preventDefault();

  const next = fields[index + 1];
  if (next) {
    next.focus({ preventScroll: false });
    if (next.tagName === 'INPUT' && next.select && /^(text|number|search|tel|url|email|password)$/i.test(next.type)) {
      next.select();
    }
    return;
  }

  const submit = scope.querySelector('button[type="submit"], [data-save-openings]');
  if (submit) submit.focus();
}

let bound = false;
export function bindLayout() {
  if (bound) return;
  bound = true;
  bindResponsiveUI();
  $('#nav-drawer-open')?.addEventListener('click', openNavDrawer);
  $$('[data-drawer-close]').forEach(el => el.addEventListener('click', closeNavDrawer));
  $('#drawer-nav')?.addEventListener('click', event => {
    if (event.target.closest('[data-page]')) closeNavDrawer();
  });
  document.addEventListener('click', event => {
    const opener = event.target.closest('[data-drawer-open]');
    if (opener) {
      event.preventDefault();
      openNavDrawer();
    }
  });
  const nav = $('#main-nav');
  nav?.addEventListener('click', event => {
    const btn = event.target.closest('[data-page]');
    if (btn) setPage(btn.dataset.page);
  });
  // Wheel/touchpad scrolling anywhere over the menu column scrolls the menu,
  // even when the pointer is over the brand or the footer. At either edge the
  // event falls through so the page itself can continue scrolling normally.
  const sidebar = nav?.closest('.sidebar') || nav;
  sidebar?.addEventListener('wheel', event => {
    if (!nav) return;
    const horizontal = nav.scrollWidth > nav.clientWidth + 1;
    const vertical = nav.scrollHeight > nav.clientHeight + 1;
    if (!horizontal && !vertical) return;
    if (horizontal) {
      const before = nav.scrollLeft;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const rtl = getComputedStyle(nav).direction === 'rtl';
      nav.scrollLeft = before + (rtl ? -delta : delta);
      if (nav.scrollLeft !== before) event.preventDefault();
    } else {
      const before = nav.scrollTop;
      nav.scrollTop = before + event.deltaY;
      if (nav.scrollTop !== before) event.preventDefault();
    }
  }, { passive: false });
  // Arrow keys move between menu entries while the menu has focus.
  nav?.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    const items = [...nav.querySelectorAll('.nav-item')];
    if (!items.length) return;
    const current = items.indexOf(document.activeElement);
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
    const next = current < 0 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length;
    items[next]?.focus();
    event.preventDefault();
  });
  document.addEventListener('click', event => {
    const stat = event.target.closest('[data-stat-goto],[data-stat-action]');
    if (stat) {
      if (stat.dataset.statGoto) setPage(stat.dataset.statGoto);
      else if (stat.dataset.statAction) runAction(stat.dataset.statAction, stat.dataset.statId);
      return;
    }
    const action = event.target.closest('[data-action]');
    if (action) {
      const name = action.dataset.action;
      if (name === 'logout') {
        confirmDialog({ title: 'تسجيل الخروج', message: 'هل تريد تسجيل الخروج من النظام؟', confirmLabel: 'خروج', danger: true })
          .then(async ok => {
            if (!ok) return;
            await logout();
            window.location.reload();
          });
        return;
      }
      if (name === 'reload-app') { window.location.reload(); return; }
      if (name === 'sync-now') {
        syncNow().then(result => {
          if (result?.ok) toast('تمت المزامنة بنجاح.');
          else toast(getSyncStatus().message || 'تعذرت المزامنة.', 'error');
        });
        return;
      }
      if (name === 'change-own-password') {
        document.dispatchEvent(new CustomEvent('3m:change-password'));
        return;
      }
      // Page sections bind their own action listeners. Only handle actions
      // that live outside a page section (topbar, banners) so we never run
      // the same action twice.
      if (!action.closest('.page')) {
        runAction(name, action.dataset.id);
      }
    }
    const page = event.target.closest('[data-page]');
    if (page && !page.closest('#main-nav')) setPage(page.dataset.page);
  });
  $('#global-date')?.addEventListener('change', event => {
    selectedDate = event.target.value || today();
    refresh();
  });
  $('#sync-indicator')?.addEventListener('click', () => {
    syncNow().then(result => {
      if (!result?.ok) toast(getSyncStatus().message || 'تعذرت المزامنة.', 'error');
      else toast('تمت المزامنة.');
    });
  });
  const syncCombo = event => {
    const input = event.target.closest?.('[data-combo]');
    if (!input) return;
    const name = input.dataset.combo;
    const hidden = input.parentElement.querySelector(`input[type="hidden"][name="${name}"]`);
    const list = document.getElementById(input.getAttribute('list'));
    const option = [...(list?.options || [])].find(opt => opt.value === input.value);
    if (hidden) hidden.value = option?.dataset.value || '';
  };
  document.addEventListener('input', syncCombo);
  document.addEventListener('change', syncCombo);
  document.addEventListener('keydown', handleEnterNavigation);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeModal();
      closeNavDrawer();
    }
  });
  window.addEventListener('online', renderSyncIndicator);
  window.addEventListener('offline', renderSyncIndicator);
  document.addEventListener('3m:sync-complete', refreshSoon);
  document.addEventListener('3m:refresh', refreshSoon);
}

export { PAGES };
