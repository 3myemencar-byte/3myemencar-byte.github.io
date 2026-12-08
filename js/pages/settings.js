import { CONFIG, isSupabaseConfigured, supabaseProjectRef } from '../config.js';
import {
  getSettings, getCenter, getCollection, findById, insert, update, remove,
  updateSettings, save, exportBackup, validateBackup, restoreBackup, resetAllData,
  storageInfo, getLastSaveError, walletBalances, walletName, walletTypeLabel,
  totalWalletBalances, money, moneyBase, rateOf, getMeta, getState, assertWalletFunds,
} from '../core/db.js';
import { can, currentUser, authModeLabel } from '../core/auth.js';
import { getSyncStatus, syncNow, syncStatusLabel, backupToCloud } from '../core/sync.js';
import { idbInfo } from '../core/storage.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, iconButton,
  openModal, closeModal, confirmDialog, formValues, textInput, numberInput,
  textareaInput, selectInput, currencySelect, field, toast, refreshSoon, setPage,
} from '../ui/layout.js';
import {
  esc, dateText, dateTimeText, today, round, formatNumber, num, downloadJson,
  readFileText, compressImage, safeFilename, debounce,
} from '../core/utils.js';

const TABS = [
  { key: 'center', label: 'بيانات المركز', icon: '◈' },
  { key: 'rates', label: 'أسعار الصرف', icon: '⇄' },
  { key: 'services', label: 'الخدمات والأسعار', icon: '◇' },
  { key: 'categories', label: 'بنود المصروفات', icon: '▤' },
  { key: 'wallets', label: 'المحافظ والبنوك', icon: '▥' },
  { key: 'print', label: 'الفاتورة والطباعة', icon: '⎙' },
  { key: 'workers', label: 'إعدادات العمال', icon: '♙' },
  { key: 'lists', label: 'القوائم الجاهزة', icon: '☰' },
  { key: 'messages', label: 'الرسائل SMS / واتساب', icon: '✆' },
  { key: 'security', label: 'الأمان', icon: '⚿' },
  { key: 'backup', label: 'النسخ والاستعادة', icon: '⛁' },
  { key: 'audit', label: 'سجل النشاط', icon: '☰' },
  { key: 'cloud', label: 'السحابة والمزامنة', icon: '☁' },
];

let activeTab = 'center';

function renderSettings(section) {
  section.innerHTML = `
    ${pageToolbar('الإعدادات', 'بيانات المركز، الأسعار، الخدمات، المحافظ، النسخ الاحتياطي والمزامنة.', '')}
    <div class="settings-tabs">
      ${TABS.map(tab => `<button type="button" class="settings-tab ${tab.key === activeTab ? 'active' : ''}" data-settings-tab="${tab.key}">${tab.icon} ${esc(tab.label)}</button>`).join('')}
    </div>
    <div id="settings-content">${renderTab()}</div>`;
  bindSettings(section);
}

function renderTab() {
  switch (activeTab) {
    case 'rates': return ratesTab();
    case 'services': return servicesTab();
    case 'categories': return categoriesTab();
    case 'wallets': return walletsTab();
    case 'print': return printTab();
    case 'workers': return workersSettingsTab();
    case 'lists': return listsTab();
    case 'messages': return messagesTab();
    case 'security': return securityTab();
    case 'backup': return backupTab();
    case 'audit': return auditTab();
    case 'cloud': return cloudTab();
    default: return centerTab();
  }
}

function bindSettings(section) {
  section.querySelectorAll('[data-settings-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.settingsTab;
      section.querySelectorAll('[data-settings-tab]').forEach(b => b.classList.toggle('active', b.dataset.settingsTab === activeTab));
      const content = section.querySelector('#settings-content');
      if (content) content.innerHTML = renderTab();
      bindTab(section);
    });
  });
  bindTab(section);
}

function bindTab(section) {
  const content = section.querySelector('#settings-content');
  if (!content) return;
  bindCenter(content);
  bindRates(content);
  bindServices(content);
  bindCategories(content);
  bindWallets(content);
  bindPrint(content);
  bindWorkersSettings(content);
  bindLists(content);
  bindMessages(content);
  bindSecurity(content);
  bindBackup(content);
  bindCloud(content);
}

/* ─────────────────────────── Center ─────────────────────────── */

function centerTab() {
  const center = getCenter();
  const invoice = getSettings().invoice || {};
  return `
    <div class="settings-grid two">
      <article class="settings-section">
        <h2>هوية المركز</h2>
        <p>تظهر هذه البيانات في الشاشة وفي كل فاتورة وتقرير مطبوع أو مُصدَّر.</p>
        <form id="center-form">
          <div class="inline-fields">
            ${textInput('name', 'الاسم بالإنجليزية', { value: center.name || '' })}
            ${textInput('nameAr', 'الاسم بالعربية', { value: center.nameAr || '' })}
            ${textInput('phone', 'الهاتف', { value: center.phone || '' })}
            ${textInput('phone2', 'هاتف إضافي', { value: center.phone2 || '' })}
            ${textInput('email', 'البريد الإلكتروني', { value: center.email || '', type: 'email' })}
            ${textInput('taxNumber', 'الرقم الضريبي', { value: center.taxNumber || '' })}
          </div>
          ${textInput('address', 'العنوان', { value: center.address || '', cls: 'wide' })}
          ${textareaInput('footerNote', 'تذييل الفاتورة الافتراضي', { value: center.footerNote || '', rows: 2 })}
          <div class="button-row"><button class="primary-button small-button" type="submit">حفظ بيانات المركز</button></div>
        </form>
      </article>
      <article class="settings-section">
        <h2>الشعار</h2>
        <p>يُستخدم في الشاشة، تسجيل الدخول، وأعلى كل فاتورة وتقرير. يُفضّل صورة مربعة.</p>
        <div class="logo-preview">
          <img id="logo-preview-img" src="${esc(center.logo || CONFIG.LOGO_URL)}" alt="شعار المركز">
          <div class="logo-actions">
            <label class="secondary-button small-button file-button">تغيير الشعار<input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp"></label>
            <button type="button" class="secondary-button small-button" id="logo-reset">استعادة الشعار الأصلي</button>
          </div>
        </div>
        <hr class="divider">
        <h2>نصوص الفواتير والتقارير</h2>
        <form id="invoice-text-form">
          ${textInput('prefix', 'بادئة رقم الفاتورة', { value: invoice.prefix || 'INV-' })}
          ${textInput('thermalFooter', 'تذييل الإيصال الحراري', { value: invoice.thermalFooter || '', cls: 'wide' })}
          ${textInput('a4Footer', 'تذييل فاتورة A4', { value: invoice.a4Footer || '', cls: 'wide' })}
          ${textInput('reportFooter', 'تذييل التقارير', { value: getSettings().report?.footer || '', cls: 'wide' })}
          <div class="button-row"><button class="primary-button small-button" type="submit">حفظ النصوص</button></div>
        </form>
      </article>
    </div>`;
}

function bindCenter(content) {
  const centerForm = content.querySelector('#center-form');
  centerForm?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(centerForm);
    try {
      updateSettings({
        center: {
          name: String(values.name || '').trim() || CONFIG.APP_NAME,
          nameAr: String(values.nameAr || '').trim() || CONFIG.APP_NAME_AR,
          phone: String(values.phone || '').trim(),
          phone2: String(values.phone2 || '').trim(),
          email: String(values.email || '').trim(),
          taxNumber: String(values.taxNumber || '').trim(),
          address: String(values.address || '').trim(),
          footerNote: String(values.footerNote || '').trim(),
        },
      }, { audit: 'settings.center' });
      checkSave();
      toast('تم حفظ بيانات المركز.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });

  const invoiceForm = content.querySelector('#invoice-text-form');
  invoiceForm?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(invoiceForm);
    try {
      updateSettings({
        invoice: {
          prefix: String(values.prefix || 'INV-').trim() || 'INV-',
          thermalFooter: String(values.thermalFooter || '').trim(),
          a4Footer: String(values.a4Footer || '').trim(),
        },
        report: { footer: String(values.reportFooter || '').trim() },
      }, { audit: 'settings.invoice_text' });
      checkSave();
      toast('تم حفظ نصوص الفواتير.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });

  content.querySelector('#logo-file')?.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > CONFIG.MAX_LOGO_BYTES) throw new Error(`حجم الشعار أكبر من ${formatNumber(CONFIG.MAX_LOGO_BYTES / 1024, 0)} كيلوبايت.`);
      const dataUrl = await compressImage(file, 320, 0.9);
      updateSettings({ center: { logo: dataUrl } }, { audit: 'settings.logo' });
      checkSave();
      const img = content.querySelector('#logo-preview-img');
      if (img) img.src = dataUrl;
      toast('تم تحديث الشعار.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
  content.querySelector('#logo-reset')?.addEventListener('click', () => {
    updateSettings({ center: { logo: CONFIG.LOGO_URL } }, { audit: 'settings.logo_reset' });
    checkSave();
    toast('تمت استعادة الشعار الأصلي.');
    refreshSoon();
  });
}

function checkSave() {
  const err = getLastSaveError();
  if (err) toast(err.message || 'تعذر الحفظ.', 'error');
}

/* ─────────────────────────── Rates ─────────────────────────── */

function ratesTab() {
  const rates = getSettings().exchangeRates || {};
  return `
    <div class="settings-grid two">
      <article class="settings-section">
        <h2>أسعار الصرف الحالية</h2>
        <p>تُستخدم الأسعار الجديدة للمعاملات المستقبلية فقط. كل فاتورة/دفعة تحتفظ بسعر الصرف التاريخي وقت إنشائها.</p>
        <form id="rates-form">
          <div class="rates-grid">
            ${CONFIG.CURRENCY_CODES.map(code => `
              <div class="rate-card">
                <span class="rate-code">${code}${code === 'YER' ? ' — العملة الأساسية' : ''}</span>
                <input type="number" min="0.0001" step="any" name="rate_${code}" value="${esc(code === 'YER' ? 1 : rates[code] || CONFIG.DEFAULT_RATES[code])}" ${code === 'YER' ? 'readonly' : ''} aria-label="سعر ${code}">
              </div>`).join('')}
          </div>
          <div class="muted-block" style="margin-top:8px">مثال: إذا كان 1 دولار = 560 ريالاً يمنياً، أدخل 560 بجانب USD.</div>
          <div class="button-row"><button class="primary-button small-button" type="submit">حفظ أسعار الصرف</button></div>
        </form>
      </article>
      <article class="settings-section">
        <h2>سجل تغييرات الأسعار</h2>
        <p>آخر التغييرات المحفوظة على أسعار الصرف.</p>
        <div class="audit-list">
          ${(getSettings().exchangeRateHistory || []).slice(-12).reverse().map(entry => `
            <div class="audit-row"><span>${esc(entry.note || 'تحديث أسعار')}</span><small>${esc(dateTimeText(entry.at))}</small></div>`).join('') || '<div class="empty-state">لا يوجد سجل تغييرات بعد.</div>'}
        </div>
      </article>
    </div>`;
}

function bindRates(content) {
  const form = content.querySelector('#rates-form');
  form?.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const rates = { YER: 1 };
      for (const code of CONFIG.CURRENCY_CODES) {
        if (code === 'YER') continue;
        const value = Number(form.elements[`rate_${code}`]?.value);
        if (!(value > 0)) throw new Error(`سعر الصرف للعملة ${code} يجب أن يكون أكبر من صفر.`);
        rates[code] = round(value, 4);
      }
      const history = [...(getSettings().exchangeRateHistory || []), {
        at: new Date().toISOString(),
        rates: { ...rates },
        note: `USD=${rates.USD} · SAR=${rates.SAR}`,
        by: currentUser()?.username || 'system',
      }].slice(-100);
      updateSettings({ exchangeRates: rates, exchangeRateHistory: history }, { audit: 'settings.rates' });
      checkSave();
      toast('تم حفظ أسعار الصرف.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ─────────────────────────── Services ─────────────────────────── */

function servicesTab() {
  const services = getCollection('services');
  return `
    <article class="settings-section">
      <div class="flex-between">
        <div><h2>الخدمات والأسعار</h2><p>تُستخدم كقائمة اقتراحات عند إنشاء الفواتير. يمكن دائماً كتابة خدمة مخصصة.</p></div>
        <button class="primary-button small-button" type="button" data-add-service>＋ خدمة جديدة</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>الخدمة</th><th>السعر</th><th>العملة</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${services.length ? services.map(s => `<tr>
            <td><strong>${esc(s.name)}</strong></td>
            <td>${esc(money(s.price, s.currency || 'YER'))}</td>
            <td>${esc(s.currency || 'YER')}</td>
            <td>${s.active === false ? '<span class="badge unpaid">موقوفة</span>' : '<span class="badge paid">نشطة</span>'}</td>
            <td class="table-actions"><div class="row-actions">
              ${iconButton('edit-service', 'تعديل', '✎', { id: s.id })}
              ${iconButton('delete-service', 'حذف', '×', { id: s.id })}
            </div></td>
          </tr>`).join('') : emptyRow(5, 'لا توجد خدمات.')}</tbody>
        </table>
      </div>
    </article>`;
}

function bindServices(content) {
  content.querySelector('[data-add-service]')?.addEventListener('click', () => openServiceForm());
  content.querySelectorAll('[data-action="edit-service"]').forEach(btn => btn.addEventListener('click', () => openServiceForm(findById('services', btn.dataset.id))));
  content.querySelectorAll('[data-action="delete-service"]').forEach(btn => btn.addEventListener('click', () => {
    const service = findById('services', btn.dataset.id);
    if (!service) return;
    confirmDialog({
      title: 'حذف الخدمة', message: `سيتم حذف «${esc(service.name)}» من قائمة الاقتراحات. الفواتير السابقة لا تتأثر.`, confirmLabel: 'حذف', danger: true,
      onConfirm: () => { remove('services', service.id, { auditAction: 'service.delete' }); toast('تم حذف الخدمة.'); refreshSoon(); },
    });
  }));
}

function openServiceForm(service = null) {
  openModal({
    title: service ? 'تعديل الخدمة' : 'خدمة جديدة',
    size: 'small',
    submitLabel: 'حفظ',
    body: `
      ${textInput('name', 'اسم الخدمة', { value: service?.name || '', required: true, cls: 'wide' })}
      ${numberInput('price', 'السعر', { value: service?.price || 0, required: true, min: '0' })}
      ${currencySelect('currency', 'العملة', { value: service?.currency || 'YER' })}
      <label class="checkbox-field wide"><input type="checkbox" name="active" ${service?.active === false ? '' : 'checked'}> خدمة نشطة</label>`,
    onSubmit: form => {
      const values = formValues(form);
      if (!String(values.name || '').trim()) throw new Error('اسم الخدمة مطلوب.');
      const record = {
        name: String(values.name).trim(),
        price: round(Number(values.price) || 0, 2),
        currency: values.currency || 'YER',
        active: Boolean(values.active),
      };
      if (service) update('services', service.id, record, { auditAction: 'service.update' });
      else insert('services', record, { auditAction: 'service.create' });
      toast('تم حفظ الخدمة.');
      refreshSoon();
    },
  });
}

/* ─────────────────────────── Categories ─────────────────────────── */

function categoriesTab() {
  const categories = getCollection('categories');
  const usage = new Map();
  for (const expense of getCollection('expenses')) {
    usage.set(expense.categoryId, (usage.get(expense.categoryId) || 0) + 1);
  }
  return `
    <article class="settings-section">
      <div class="flex-between">
        <div><h2>بنود المصروفات</h2><p>تُستخدم لتصنيف المصروفات. إضافة بند جديد تظهر فوراً في شاشة المصروفات والفلتر.</p></div>
        <button class="primary-button small-button" type="button" data-add-category>＋ بند جديد</button>
      </div>
      <div class="chip-list">
        ${categories.map(c => `<span class="currency-pill">${esc(c.name)} <span class="muted">(${usage.get(c.id) || 0})</span> <button type="button" class="link-button" data-delete-category="${esc(c.id)}" title="حذف">×</button></span>`).join('') || '<span class="muted">لا توجد بنود.</span>'}
      </div>
    </article>`;
}

function bindCategories(content) {
  content.querySelector('[data-add-category]')?.addEventListener('click', () => {
    openModal({
      title: 'بند مصروف جديد', size: 'small', submitLabel: 'إضافة',
      body: `${textInput('name', 'اسم البند', { required: true, cls: 'wide' })}`,
      onSubmit: form => {
        const name = String(formValues(form).name || '').trim();
        if (!name) throw new Error('اسم البند مطلوب.');
        if (getCollection('categories').some(c => c.name === name)) throw new Error('هذا البند موجود بالفعل.');
        insert('categories', { name, active: true }, { auditAction: 'category.create' });
        toast('تمت إضافة البند.');
        refreshSoon();
      },
    });
  });
  content.querySelectorAll('[data-delete-category]').forEach(btn => {
    btn.addEventListener('click', () => {
      const category = findById('categories', btn.dataset.deleteCategory);
      if (!category) return;
      const used = getCollection('expenses').some(e => e.categoryId === category.id);
      if (used) { toast('لا يمكن حذف بند مستخدم في مصروفات. يمكنك إبقاؤه.', 'error'); return; }
      confirmDialog({
        title: 'حذف البند', message: `سيتم حذف «${esc(category.name)}».`, confirmLabel: 'حذف', danger: true,
        onConfirm: () => { remove('categories', category.id, { auditAction: 'category.delete' }); toast('تم حذف البند.'); refreshSoon(); },
      });
    });
  });
}

/* ─────────────────────────── Wallets ─────────────────────────── */

function walletsTab() {
  const wallets = getCollection('wallets');
  const total = totalWalletBalances();
  const transfers = [...getCollection('transfers')]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 15);
  return `
    <article class="settings-section">
      <div class="flex-between">
        <div><h2>المحافظ والبنوك</h2><p>كل محفظة تحمل ثلاثة أرصدة مستقلة: YER / SAR / USD. المعرّفات دائمة ولا تتغير.</p></div>
        <div class="flex-row">
          <button class="secondary-button small-button" type="button" data-wallet-transfer>⇄ تحويل بين المحافظ</button>
          <button class="primary-button small-button" type="button" data-add-wallet>＋ محفظة جديدة</button>
        </div>
      </div>
      <div class="wallet-edit-grid">
        ${wallets.length ? wallets.map(wallet => {
          const b = walletBalances(wallet.id);
          return `<div class="wallet-edit-card">
            <div class="wallet-edit-head">
              <div><strong>${esc(wallet.name)}</strong> <span class="badge wallet">${esc(walletTypeLabel(wallet.type))}</span>${wallet.active === false ? ' <span class="badge unpaid">موقوفة</span>' : ''}</div>
              <div class="row-actions">
                ${iconButton('edit-wallet', 'تعديل', '✎', { id: wallet.id })}
                ${iconButton('delete-wallet', 'حذف', '×', { id: wallet.id })}
              </div>
            </div>
            <div class="wallet-balances">
              ${CONFIG.CURRENCY_CODES.map(code => `<div class="wallet-balance-box"><span>${code}</span><strong>${esc(money(b[code], code))}</strong></div>`).join('')}
            </div>
            <div class="balance-line total" style="margin-top:6px"><span>القيمة بالريال</span><strong>${moneyBase(b.base)}</strong></div>
          </div>`;
        }).join('') : '<div class="empty-state">لا توجد محافظ.</div>'}
      </div>
      <div class="balance-line total" style="margin-top:10px"><span>إجمالي أرصدة المحافظ</span><strong>${moneyBase(total.base)}</strong></div>
    </article>
    <article class="settings-section" style="margin-top:12px">
      <h2>آخر التحويلات بين المحافظ</h2>
      <p>يمكن تعديل أو حذف أي تحويل، وسيُعاد حساب أرصدة المحافظ تلقائياً.</p>
      ${transfers.length ? `<div class="table-wrap"><table class="data-table">
        <thead><tr><th>التاريخ</th><th>من</th><th>إلى</th><th>المبلغ</th><th>وصل</th><th>ملاحظة</th><th></th></tr></thead>
        <tbody>${transfers.map(t => `
          <tr>
            <td>${esc(dateText(t.date))}</td>
            <td>${esc(walletName(t.fromWalletId))}</td>
            <td>${esc(walletName(t.toWalletId))}</td>
            <td>${esc(money(t.amount, t.currency))}</td>
            <td>${esc(money(t.toAmount, t.toCurrency || t.currency))}</td>
            <td>${esc(t.note || '—')}</td>
            <td class="row-actions">
              ${iconButton('edit-transfer', 'تعديل التحويل', '✎', { id: t.id })}
              ${iconButton('delete-transfer', 'حذف التحويل', '×', { id: t.id })}
            </td>
          </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty-state">لا توجد تحويلات مسجلة.</div>'}
    </article>`;
}

function bindWallets(content) {
  content.querySelector('[data-add-wallet]')?.addEventListener('click', () => openWalletForm());
  content.querySelector('[data-wallet-transfer]')?.addEventListener('click', () => openTransferForm());
  content.querySelectorAll('[data-action="edit-wallet"]').forEach(btn => btn.addEventListener('click', () => openWalletForm(findById('wallets', btn.dataset.id))));
  content.querySelectorAll('[data-action="edit-transfer"]').forEach(btn => btn.addEventListener('click', () => openTransferForm(findById('transfers', btn.dataset.id))));
  content.querySelectorAll('[data-action="delete-transfer"]').forEach(btn => btn.addEventListener('click', () => {
    const transfer = findById('transfers', btn.dataset.id);
    if (!transfer) return;
    confirmDialog({
      title: 'حذف التحويل', message: 'سيتم حذف حركة التحويل وإرجاع تأثيرها على أرصدة المحافظ.', confirmLabel: 'حذف', danger: true,
      onConfirm: () => { remove('transfers', transfer.id, { auditAction: 'wallet.transfer.delete' }); toast('تم حذف التحويل.'); refreshSoon(); },
    });
  }));
  content.querySelectorAll('[data-action="delete-wallet"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const wallet = findById('wallets', btn.dataset.id);
      if (!wallet) return;
      const used = ['payments', 'expenses', 'supplierPayments', 'advances', 'salaries', 'transfers'].some(collection =>
        getCollection(collection).some(row => row.walletId === wallet.id || row.fromWalletId === wallet.id || row.toWalletId === wallet.id)
      );
      if (used) { toast('لا يمكن حذف محفظة لها حركات. يمكنك إيقافها من زر التعديل.', 'error'); return; }
      confirmDialog({
        title: 'حذف المحفظة', message: `سيتم حذف «${esc(wallet.name)}».`, confirmLabel: 'حذف', danger: true,
        onConfirm: () => { remove('wallets', wallet.id, { auditAction: 'wallet.delete' }); toast('تم حذف المحفظة.'); refreshSoon(); },
      });
    });
  });
}

function openWalletForm(wallet = null) {
  openModal({
    title: wallet ? 'تعديل المحفظة' : 'محفظة جديدة',
    size: 'small',
    submitLabel: 'حفظ',
    body: `
      ${textInput('name', 'اسم المحفظة', { value: wallet?.name || '', required: true, cls: 'wide' })}
      ${selectInput('type', 'النوع', [['cashbox', 'صندوق نقدي'], ['custody', 'عهدة مدير'], ['bank', 'حساب بنكي'], ['ewallet', 'محفظة إلكترونية']], { value: wallet?.type || 'cashbox', cls: 'wide' })}
      ${textareaInput('notes', 'ملاحظات', { value: wallet?.notes || '', rows: 2 })}
      <label class="checkbox-field wide"><input type="checkbox" name="active" ${wallet?.active === false ? '' : 'checked'}> محفظة نشطة</label>`,
    onSubmit: form => {
      const values = formValues(form);
      if (!String(values.name || '').trim()) throw new Error('اسم المحفظة مطلوب.');
      const record = {
        name: String(values.name).trim(),
        type: values.type || 'cashbox',
        notes: String(values.notes || '').trim(),
        active: Boolean(values.active),
      };
      if (wallet) update('wallets', wallet.id, record, { auditAction: 'wallet.update' });
      else insert('wallets', { ...record, openingBalances: { YER: 0, SAR: 0, USD: 0 } }, { auditAction: 'wallet.create' });
      toast('تم حفظ المحفظة.');
      refreshSoon();
    },
  });
}

function openTransferForm(transfer = null) {
  const wallets = getCollection('wallets').filter(w => w.active !== false || (transfer && [transfer.fromWalletId, transfer.toWalletId].includes(w.id)));
  if (wallets.length < 2) { toast('تحتاج محفظتين على الأقل للتحويل.', 'error'); return; }
  openModal({
    title: transfer ? 'تعديل التحويل بين المحافظ' : 'تحويل بين المحافظ',
    size: 'wide',
    submitLabel: transfer ? 'حفظ التعديل' : 'تنفيذ التحويل',
    note: 'يدعم التحويل بين عملتين مختلفتين باستخدام سعر الصرف المُدخل. يُحفظ سعر الصرف مع الحركة.',
    body: `
      <div class="inline-fields wide">
        ${textInput('date', 'التاريخ', { value: transfer?.date || today(), type: 'date', required: true })}
        ${selectInput('fromWalletId', 'من محفظة', wallets.map(w => [w.id, w.name]), { value: transfer?.fromWalletId || '', required: true })}
        ${selectInput('toWalletId', 'إلى محفظة', wallets.map(w => [w.id, w.name]), { value: transfer?.toWalletId || '', required: true })}
        ${numberInput('amount', 'المبلغ المحوّل', { value: transfer?.amount ?? '', required: true, min: '0.01' })}
        ${currencySelect('currency', 'عملة المصدر', { value: transfer?.currency || 'YER' })}
        ${currencySelect('toCurrency', 'عملة الهدف', { value: transfer?.toCurrency || transfer?.currency || 'YER' })}
        ${numberInput('exchangeRate', 'سعر الصرف (مصدر → هدف)', { value: transfer?.exchangeRate ?? 1, required: true, min: '0.0001' })}
        ${numberInput('fee', 'عمولة التحويل (بعملة المصدر)', { value: transfer?.fee || 0, min: '0', hint: 'تُخصم من رصيد المحفظة المصدر مع المبلغ.' })}
      </div>
      ${textareaInput('note', 'ملاحظة', { value: transfer?.note || '', rows: 2 })}`,
    onMount: formEl => {
      const syncRate = () => {
        const from = formEl.elements.currency.value;
        const to = formEl.elements.toCurrency.value;
        formEl.elements.exchangeRate.value = round(rateOf(from) / rateOf(to), 6);
      };
      formEl.elements.currency?.addEventListener('change', syncRate);
      formEl.elements.toCurrency?.addEventListener('change', syncRate);
      if (!transfer) syncRate();
    },
    onSubmit: formEl => {
      const values = formValues(formEl);
      if (values.fromWalletId === values.toWalletId) throw new Error('اختر محفظتين مختلفتين.');
      const amount = Number(values.amount);
      if (!(amount > 0)) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
      const rate = Number(values.exchangeRate);
      if (!(rate > 0)) throw new Error('سعر الصرف غير صالح.');
      const fee = round(Math.max(0, Number(values.fee) || 0), 2);
      const currency = values.currency || 'YER';
      const addBack = transfer && transfer.fromWalletId === values.fromWalletId
        && (transfer.currency || 'YER') === currency
        ? num(transfer.amount) + num(transfer.fee) : 0;
      assertWalletFunds(values.fromWalletId, currency, amount + fee, { addBack });
      const record = {
        date: values.date,
        fromWalletId: values.fromWalletId,
        toWalletId: values.toWalletId,
        currency,
        amount: round(amount, 2),
        fee,
        feeCurrency: currency,
        toCurrency: values.toCurrency || 'YER',
        exchangeRate: rate,
        toAmount: round(amount * rate, 2),
        note: String(values.note || '').trim(),
      };
      if (transfer) {
        update('transfers', transfer.id, record, { auditAction: 'wallet.transfer.update' });
        toast('تم حفظ تعديل التحويل.');
      } else {
        insert('transfers', record, { auditAction: 'wallet.transfer' });
        toast('تم تنفيذ التحويل.');
      }
      refreshSoon();
    },
  });
}

/* ─────────────────────────── Print & Report ─────────────────────────── */

function printTab() {
  const invoice = getSettings().invoice || {};
  const report = getSettings().report || {};
  return `
    <div class="settings-grid two">
      <article class="settings-section">
        <h2>طباعة الفواتير</h2>
        <p>يتم توليد نسختين عند حفظ الفاتورة: نسخة العميل ونسخة الموظف مع فاصل قص. تعمل على الطابعات الحرارية 58/80mm وورق A4.</p>
        <form id="print-form">
          ${selectInput('printMode', 'مقاس الطباعة الافتراضي', [['thermal80', 'حراري 80mm'], ['thermal58', 'حراري 58mm'], ['a4', 'ورق A4']], { value: invoice.printMode || 'thermal80', cls: 'wide' })}
          <label class="checkbox-field wide"><input type="checkbox" name="twoCopyPrint" ${invoice.twoCopyPrint !== false ? 'checked' : ''}> طباعة نسختين تلقائياً (عميل + موظف)</label>
          <label class="checkbox-field wide"><input type="checkbox" name="autoPrint" ${invoice.autoPrint !== false ? 'checked' : ''}> فتح نافذة الطباعة فور حفظ الفاتورة</label>
          <div class="button-row"><button class="primary-button small-button" type="submit">حفظ إعدادات الطباعة</button></div>
        </form>
      </article>
      <article class="settings-section">
        <h2>تنسيق التقارير</h2>
        <p>تحكم في ترويسة وتذييل التقارير المطبوعة والمصدّرة إلى PDF وExcel.</p>
        <form id="report-format-form">
          ${textInput('headerNote', 'ملاحظة أعلى التقرير', { value: report.headerNote || '', cls: 'wide' })}
          ${textInput('footer', 'تذييل التقرير', { value: report.footer || '', cls: 'wide' })}
          <label class="checkbox-field wide"><input type="checkbox" name="showLogo" ${report.showLogo !== false ? 'checked' : ''}> إظهار شعار المركز في الترويسة</label>
          <label class="checkbox-field wide"><input type="checkbox" name="showSummary" ${report.showSummary !== false ? 'checked' : ''}> إظهار ملخص الأرقام أعلى التقرير</label>
          <label class="checkbox-field wide"><input type="checkbox" name="showFooter" ${report.showFooter !== false ? 'checked' : ''}> إظهار تذييل التقرير</label>
          <label class="checkbox-field wide"><input type="checkbox" name="showPhones" ${report.showPhones !== false ? 'checked' : ''}> إظهار عمود الهاتف في كشوف العملاء والموردين</label>
          <label class="checkbox-field wide"><input type="checkbox" name="showOpening" ${report.showOpening !== false ? 'checked' : ''}> إظهار عمود الرصيد الافتتاحي في الكشوف</label>
          <div class="button-row"><button class="primary-button small-button" type="submit">حفظ تنسيق التقارير</button></div>
        </form>
      </article>
    </div>`;
}

function bindPrint(content) {
  content.querySelector('#print-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      updateSettings({
        invoice: {
          printMode: values.printMode || 'thermal80',
          twoCopyPrint: Boolean(values.twoCopyPrint),
          autoPrint: Boolean(values.autoPrint),
        },
      }, { audit: 'settings.print' });
      checkSave();
      toast('تم حفظ إعدادات الطباعة.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
  content.querySelector('#report-format-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      updateSettings({
        report: {
          headerNote: String(values.headerNote || '').trim(),
          footer: String(values.footer || '').trim(),
          showLogo: Boolean(values.showLogo),
          showSummary: Boolean(values.showSummary),
          showFooter: Boolean(values.showFooter),
          showPhones: Boolean(values.showPhones),
          showOpening: Boolean(values.showOpening),
        },
      }, { audit: 'settings.report' });
      checkSave();
      toast('تم حفظ تنسيق التقارير.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ─────────────────────────── Worker settings ─────────────────────────── */

function workersSettingsTab() {
  const worker = getSettings().worker || {};
  return `
    <article class="settings-section">
      <h2>إعدادات رواتب العمال</h2>
      <p>الراتب اليومي = الراتب الشهري ÷ عدد أيام الشهر المعتمد. تُخصم أيام الغياب والسحوبات والخصومات تلقائياً من المستحق.</p>
      <form id="worker-settings-form">
        <div class="inline-fields wide">
          ${numberInput('dailyWageBasis', 'أساس احتساب الراتب اليومي', { value: worker.dailyWageBasis || 30, min: '1', required: true, hint: 'الافتراضي 30 يوماً.' })}
          ${numberInput('workDaysPerMonth', 'أيام العمل الشهرية', { value: worker.workDaysPerMonth || 30, min: '1', required: true })}
        </div>
        ${textareaInput('advanceReasons', 'أسباب السحوبات (سبب في كل سطر)', { value: (worker.advanceReasons || []).join('\\n'), rows: 7, hint: 'تظهر كقائمة قابلة للبحث في نموذج السحبة.' })}
        <div class="button-row"><button class="primary-button small-button" type="submit">حفظ إعدادات العمال</button></div>
      </form>
    </article>`;
}

function bindWorkersSettings(content) {
  content.querySelector('#worker-settings-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      const reasons = String(values.advanceReasons || '')
        .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      updateSettings({
        worker: {
          dailyWageBasis: Math.max(1, Number(values.dailyWageBasis) || 30),
          workDaysPerMonth: Math.max(1, Number(values.workDaysPerMonth) || 30),
          advanceReasons: reasons.length ? reasons : getSettings().worker?.advanceReasons || [],
        },
      }, { audit: 'settings.worker' });
      checkSave();
      toast('تم حفظ إعدادات العمال.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ─────────────────────────── Ready-made lists ─────────────────────────── */

function listsTab() {
  const vouchers = getSettings().vouchers || {};
  const invoice = getSettings().invoice || {};
  return `
    <article class="settings-section">
      <h2>القوائم الجاهزة للسندات والبيانات</h2>
      <p>تظهر هذه القوائم كخيارات قابلة للبحث داخل نماذج السندات والسحوبات، بدلاً من الكتابة اليدوية. اكتب كل خيار في سطر مستقل.</p>
      <form id="lists-form">
        <div class="settings-grid two">
          <div>
            <h3>سندات تحصيل العملاء</h3>
            ${textareaInput('receiptTypes', 'أنواع السندات', { value: (vouchers.receiptTypes || []).join('\\n'), rows: 5 })}
            ${textareaInput('receiptNotes', 'البيانات الجاهزة', { value: (vouchers.receiptNotes || []).join('\\n'), rows: 5 })}
          </div>
          <div>
            <h3>سندات سداد الموردين</h3>
            ${textareaInput('supplierTypes', 'أنواع السندات', { value: (vouchers.supplierTypes || []).join('\\n'), rows: 5 })}
            ${textareaInput('supplierNotes', 'البيانات الجاهزة', { value: (vouchers.supplierNotes || []).join('\\n'), rows: 5 })}
          </div>
        </div>
        <hr class="divider">
        <h3>أنواع الفواتير الظاهرة في زر «فاتورة جديدة»</h3>
        <div class="inline-fields wide">
          ${textInput('typeWash', 'فاتورة غسيل', { value: invoice.typeWash || 'فاتورة غسيل' })}
          ${textInput('typePurchase', 'فاتورة شراء من مورد', { value: invoice.typePurchase || 'فاتورة شراء من مورد' })}
          ${textInput('typeOther', 'فاتورة أخرى', { value: invoice.typeOther || 'فاتورة أخرى' })}
        </div>
        <div class="button-row"><button class="primary-button small-button" type="submit">حفظ القوائم الجاهزة</button></div>
      </form>
    </article>`;
}

function parseLines(value) {
  return String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function bindLists(content) {
  content.querySelector('#lists-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      const current = getSettings().vouchers || {};
      updateSettings({
        vouchers: {
          receiptTypes: parseLines(values.receiptTypes).length ? parseLines(values.receiptTypes) : current.receiptTypes,
          receiptNotes: parseLines(values.receiptNotes).length ? parseLines(values.receiptNotes) : current.receiptNotes,
          supplierTypes: parseLines(values.supplierTypes).length ? parseLines(values.supplierTypes) : current.supplierTypes,
          supplierNotes: parseLines(values.supplierNotes).length ? parseLines(values.supplierNotes) : current.supplierNotes,
        },
        invoice: {
          typeWash: String(values.typeWash || '').trim() || 'فاتورة غسيل',
          typePurchase: String(values.typePurchase || '').trim() || 'فاتورة شراء من مورد',
          typeOther: String(values.typeOther || '').trim() || 'فاتورة أخرى',
        },
      }, { audit: 'settings.lists' });
      checkSave();
      toast('تم حفظ القوائم الجاهزة.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ─────────────────────────── Messages ─────────────────────────── */

function messagesTab() {
  const messages = getSettings().messages || {};
  const templates = messages.templates || {};
  return `
    <article class="settings-section">
      <h2>الرسائل النصية وواتساب</h2>
      <p>تُرسل الرسائل من تطبيق الرسائل أو واتساب على الجهاز بعد كل عملية. يمكن تعديل القوالب واستخدام المتغيرات: {name} {amount} {total} {paid} {balance} {number} {date} {center} {phone} {contact} {wallets} {vehicle} {services} {status} {openInvoices}.</p>
      <p class="muted">القوالب المسمّاة «عليك» هي مطالبة بمبلغ مستحق على العميل، و«لك» إشعار برصيد دائن أو دفعة مقدمة له. تظهران كخيارين داخل نافذة الرسالة.</p>
      <form id="messages-form">
        <div class="inline-fields wide">
          ${selectInput('provider', 'طريقة الإرسال', [['device', 'جهاز المستخدم (SMS / واتساب)'], ['webhook', 'Webhook / API خارجي']], { value: messages.provider || 'device' })}
          ${textInput('webhookUrl', 'رابط Webhook (اختياري)', { value: messages.webhookUrl || '', placeholder: 'https://example.com/send', cls: 'wide' })}
        </div>
        <div class="flex-row" style="flex-wrap:wrap;gap:14px;margin:8px 0">
          <label class="checkbox-field"><input type="checkbox" name="enabled" ${messages.enabled !== false ? 'checked' : ''}> تفعيل الرسائل</label>
          <label class="checkbox-field"><input type="checkbox" name="sendAfterInvoice" ${messages.sendAfterInvoice !== false ? 'checked' : ''}> بعد الفاتورة</label>
          <label class="checkbox-field"><input type="checkbox" name="sendAfterPayment" ${messages.sendAfterPayment !== false ? 'checked' : ''}> بعد التحصيل</label>
          <label class="checkbox-field"><input type="checkbox" name="sendAfterSupplierPayment" ${messages.sendAfterSupplierPayment !== false ? 'checked' : ''}> بعد سداد المورد</label>
          <label class="checkbox-field"><input type="checkbox" name="sendAfterAdvance" ${messages.sendAfterAdvance !== false ? 'checked' : ''}> بعد السحبة</label>
          <label class="checkbox-field"><input type="checkbox" name="sendAfterSalary" ${messages.sendAfterSalary !== false ? 'checked' : ''}> بعد الراتب</label>
        </div>
        <div class="settings-grid two">
          ${Object.entries(templates).map(([kind, template]) => `
            <div class="message-template-card">
              <h3>${esc(template.label || kind)}</h3>
              ${textareaInput(`sms_${kind}`, 'نص SMS', { value: template.sms || '', rows: 3 })}
              ${textareaInput(`wa_${kind}`, 'نص واتساب', { value: template.whatsapp || '', rows: 3 })}
            </div>`).join('')}
        </div>
        <div class="button-row"><button class="primary-button small-button" type="submit">حفظ قوالب الرسائل</button></div>
      </form>
    </article>`;
}

function bindMessages(content) {
  content.querySelector('#messages-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      const templates = { ...(getSettings().messages?.templates || {}) };
      for (const [kind, template] of Object.entries(templates)) {
        templates[kind] = {
          ...template,
          sms: String(values[`sms_${kind}`] || '').trim(),
          whatsapp: String(values[`wa_${kind}`] || '').trim(),
        };
      }
      updateSettings({
        messages: {
          provider: values.provider || 'device',
          webhookUrl: String(values.webhookUrl || '').trim(),
          enabled: Boolean(values.enabled),
          sendAfterInvoice: Boolean(values.sendAfterInvoice),
          sendAfterPayment: Boolean(values.sendAfterPayment),
          sendAfterSupplierPayment: Boolean(values.sendAfterSupplierPayment),
          sendAfterAdvance: Boolean(values.sendAfterAdvance),
          sendAfterSalary: Boolean(values.sendAfterSalary),
          templates,
        },
      }, { audit: 'settings.messages' });
      checkSave();
      toast('تم حفظ إعدادات الرسائل.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ─────────────────────────── Security ─────────────────────────── */

function securityTab() {
  const security = getSettings().security || {};
  return `
    <div class="settings-grid two">
      <article class="settings-section">
        <h2>سياسة كلمات المرور والجلسات</h2>
        <p>تُطبق على إنشاء المستخدمين وتغيير كلمات المرور. كلمات المرور المحلية مشفرة بـ PBKDF2.</p>
        <form id="security-form">
          <div class="inline-fields wide">
            ${numberInput('minPasswordLength', 'أقل طول لكلمة المرور', { value: security.minPasswordLength || 8, min: '6', required: true })}
            ${numberInput('maxFailedAttempts', 'أقصى محاولات دخول فاشلة', { value: security.maxFailedAttempts || 5, min: '1', required: true })}
            ${numberInput('lockMinutes', 'مدة قفل الحساب (دقيقة)', { value: security.lockMinutes || 15, min: '1', required: true })}
            ${numberInput('sessionMinutes', 'انتهاء الجلسة (دقيقة)', { value: security.sessionMinutes || 720, min: '0', required: true, hint: '0 = بلا انتهاء تلقائي.' })}
            ${numberInput('forceChangeDays', 'إلزام تغيير كلمة المرور كل (يوم)', { value: security.forceChangeDays || 90, min: '0', required: true })}
          </div>
          <label class="checkbox-field wide"><input type="checkbox" name="requireStrong" ${security.requireStrong !== false ? 'checked' : ''}> إلزام كلمة مرور قوية (حرف كبير + صغير + رقم + رمز)</label>
          <label class="checkbox-field wide"><input type="checkbox" name="requirePin" ${security.requirePin ? 'checked' : ''}> تفعيل رمز PIN إضافي للجلسات الحساسة</label>
          <div class="button-row"><button class="primary-button small-button" type="submit">حفظ سياسة الأمان</button></div>
        </form>
      </article>
      <article class="settings-section">
        <h2>ملاحظات أمنية</h2>
        <div class="muted-block" style="line-height:2">
          • الحساب الافتراضي يجب تغيير كلمة مروره فور أول دخول.<br>
          • بعد عدد المحاولات المحدد يُقفل الحساب مؤقتاً.<br>
          • الجلسات تنتهي تلقائياً بعد المدة المحددة.<br>
          • كل عملية تُسجل في سجل النشاط مع المستخدم والوقت.<br>
          • في الوضع السحابي تُدار الحسابات عبر Supabase Auth وEdge Function.
        </div>
      </article>
    </div>`;
}

function bindSecurity(content) {
  content.querySelector('#security-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      updateSettings({
        security: {
          minPasswordLength: Math.max(6, Number(values.minPasswordLength) || 8),
          maxFailedAttempts: Math.max(1, Number(values.maxFailedAttempts) || 5),
          lockMinutes: Math.max(1, Number(values.lockMinutes) || 15),
          sessionMinutes: Math.max(0, Number(values.sessionMinutes) || 0),
          forceChangeDays: Math.max(0, Number(values.forceChangeDays) || 90),
          requireStrong: Boolean(values.requireStrong),
          requirePin: Boolean(values.requirePin),
        },
      }, { audit: 'settings.security' });
      checkSave();
      toast('تم حفظ سياسة الأمان.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ─────────────────────────── Backup ─────────────────────────── */

function backupTab() {
  const info = storageInfo();
  const quota = 5 * 1024 * 1024;
  const percent = Math.min(100, Math.round((info.bytes / quota) * 100));
  const backup = getSettings().backup || {};
  const reminderDays = Number(backup.reminderDays) || 7;
  const lastAt = backup.lastBackupAt ? String(backup.lastBackupAt).slice(0, 10) : '';
  const daysSince = lastAt ? Math.floor((Date.now() - Date.parse(lastAt)) / 86400000) : null;
  return `
    <div class="settings-grid two">
      <article class="settings-section">
        <h2>النسخ الاحتياطي</h2>
        <p>نزّل نسخة JSON كاملة من كل البيانات. يُنصح بالنسخ اليومي والاحتفاظ بنسخة خارج الجهاز.</p>
        <div class="button-row">
          <button class="primary-button small-button" type="button" data-export-backup>تنزيل نسخة احتياطية</button>
        </div>
        <div class="notice" style="margin-top:10px">
          <strong>آخر نسخة:</strong> ${lastAt ? esc(dateText(lastAt)) : 'لم تُنزَّل بعد'}${daysSince != null ? ` — منذ ${formatNumber(daysSince, 0)} يوم` : ''}
          ${daysSince != null && daysSince >= reminderDays ? '<br><strong style="color:#ad5548">حان وقت أخذ نسخة احتياطية جديدة.</strong>' : ''}
        </div>
        <form id="backup-settings-form" style="margin-top:12px">
          ${numberInput('reminderDays', 'تذكير كل (يوم)', { value: reminderDays, min: '1', required: true, hint: 'يظهر تنبيه في لوحة التحكم عند تجاوز المدة.' })}
          <label class="checkbox-field wide"><input type="checkbox" name="enabled" ${backup.enabled !== false ? 'checked' : ''}> تفعيل تذكير النسخ الاحتياطي الدوري</label>
          <div class="button-row"><button class="secondary-button small-button" type="submit">حفظ إعدادات النسخ</button></div>
        </form>
        <hr class="divider">
        <h2>استعادة نسخة</h2>
        <p>يتم التحقق من بنية الملف قبل الاستعادة. الاستعادة تستبدل البيانات الحالية.</p>
        <label class="secondary-button small-button file-button">اختر ملف النسخة<input type="file" id="backup-file" accept="application/json,.json" hidden></label>
        <div id="backup-result"></div>
        <hr class="divider">
        <h2>مساحة التخزين</h2>
        <div class="storage-meter"><span style="width:${percent}%"></span></div>
        <div class="muted-block">${formatNumber(info.kb, 0)} كيلوبايت مستخدمة من أصل ~5 ميجابايت (${percent}%).${info.lastError ? `<br><strong style="color:#ad5548">آخر خطأ: ${esc(info.lastError)}</strong>` : ''}</div>
        <div class="audit-row" id="idb-info"><span>IndexedDB</span><small>جارٍ الفحص…</small></div>
      </article>
      <article class="settings-section">
        <h2>تصفير البيانات</h2>
        <p>يحذف كل الفواتير والعملاء والموردين والمصروفات والعمال، ويُبقي المستخدمين والإعدادات الأساسية. استخدمه فقط عند بدء تشغيل جديد.</p>
        <div class="notice" style="margin-top:0"><strong>تحذير:</strong> لا يمكن التراجع. نزّل نسخة احتياطية أولاً.</div>
        <div class="button-row">
          <button class="secondary-button small-button danger-text" type="button" data-reset-data>تصفير كل البيانات التشغيلية</button>
        </div>
        <hr class="divider">
        <h2>معلومات النظام</h2>
        <div class="audit-list">
          <div class="audit-row"><span>إصدار قاعدة البيانات</span><small>${esc(CONFIG.SCHEMA_VERSION)}</small></div>
          <div class="audit-row"><span>معرّف الجهاز</span><small style="direction:ltr">${esc(String(getMeta().deviceId || '').slice(0, 8))}</small></div>
          <div class="audit-row"><span>آخر حفظ</span><small>${esc(dateTimeText(getMeta().updatedAt))}</small></div>
          <div class="audit-row"><span>وضع التشغيل</span><small>${esc(authModeLabel())}</small></div>
        </div>
      </article>
    </div>`;
}

function bindBackup(content) {
  idbInfo().then(info => {
    const row = content.querySelector('#idb-info small');
    if (row) row.textContent = info.available ? `مفعّل — ${formatNumber(info.bytes / 1024, 0)} كيلوبايت` : 'غير متاح على هذا المتصفح';
  }).catch(() => {});
  content.querySelector('#backup-settings-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      updateSettings({
        backup: {
          reminderDays: Math.max(1, Number(values.reminderDays) || 7),
          enabled: Boolean(values.enabled),
        },
      }, { audit: 'settings.backup' });
      checkSave();
      toast('تم حفظ إعدادات النسخ الاحتياطي.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
  content.querySelector('[data-export-backup]')?.addEventListener('click', () => {
    const data = exportBackup();
    downloadJson(data, safeFilename(`3m-backup-${today()}.json`));
    try {
      updateSettings({ backup: { lastBackupAt: new Date().toISOString() } }, { audit: 'backup.export' });
      checkSave();
    } catch { /* backup already downloaded */ }
    toast('تم تنزيل النسخة الاحتياطية.');
  });
  content.querySelector('#backup-file')?.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const resultBox = content.querySelector('#backup-result');
    try {
      if (file.size > CONFIG.MAX_BACKUP_BYTES) throw new Error('حجم ملف النسخة أكبر من الحد المسموح.');
      const text = await readFileText(file);
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('الملف ليس JSON صالحاً.'); }
      const check = validateBackup(data);
      if (!check.ok) {
        if (resultBox) resultBox.innerHTML = `<div class="import-result error"><strong>ملف غير صالح:</strong><br>${check.errors.map(esc).join('<br>')}</div>`;
        return;
      }
      confirmDialog({
        title: 'استعادة النسخة الاحتياطية',
        message: `تم التحقق من الملف. سيتم استبدال البيانات الحالية بالنسخة المؤرخة ${esc(data.exportedAt || 'غير معروف')}. هل تريد المتابعة؟`,
        confirmLabel: 'استعادة',
        danger: true,
        onConfirm: () => {
          const result = restoreBackup(data);
          if (!result.ok) {
            toast((result.errors || ['تعذرت الاستعادة.']).join(' '), 'error');
            return;
          }
          toast('تمت استعادة النسخة. سيُعاد تحميل التطبيق.');
          setTimeout(() => window.location.reload(), 700);
        },
      });
    } catch (err) {
      if (resultBox) resultBox.innerHTML = `<div class="import-result error">${esc(err.message)}</div>`;
    } finally {
      event.target.value = '';
    }
  });
  content.querySelector('[data-reset-data]')?.addEventListener('click', () => {
    confirmDialog({
      title: 'تصفير البيانات',
      message: 'سيتم حذف كل الفواتير والعملاء والموردين والمصروفات والعمال. المستخدمون والإعدادات يبقون. لا يمكن التراجع.',
      confirmLabel: 'تصفير',
      danger: true,
      onConfirm: () => {
        resetAllData({ keepUsers: true });
        toast('تم تصفير البيانات.');
        setTimeout(() => window.location.reload(), 600);
      },
    });
  });
}

/* ─────────────────────────── Audit ─────────────────────────── */

function auditTab() {
  const audit = [...(getState().audit || [])].slice(-120).reverse();
  return `
    <article class="settings-section">
      <h2>سجل النشاط</h2>
      <p>آخر العمليات المسجلة في النظام مع المستخدم والوقت.</p>
      <div class="audit-list">
        ${audit.length ? audit.map(entry => `<div class="audit-row">
          <span><strong>${esc(entry.fullName || entry.username || '')}</strong> — ${esc(entry.action || '')}${entry.details ? ` — ${esc(entry.details)}` : ''}</span>
          <small>${esc(dateTimeText(entry.at))}</small>
        </div>`).join('') : '<div class="empty-state">لا يوجد نشاط مسجل.</div>'}
      </div>
    </article>`;
}

/* ─────────────────────────── Cloud ─────────────────────────── */

function cloudTab() {
  const status = getSyncStatus();
  const backup = getSettings().backup || {};
  const lastCloud = getState().meta?.lastCloudBackupAt;
  return `
    <div class="settings-grid two">
      <article class="settings-section">
        <h2>حالة السحابة</h2>
        <p>يعمل النظام محلياً أولاً، ويزامن مع Supabase تلقائياً عند توفر الاتصال.</p>
        <div class="audit-list">
          <div class="audit-row"><span>إعداد Supabase</span><small>${isSupabaseConfigured() ? 'مفعّل' : 'غير مفعّل (وضع محلي)'}</small></div>
          <div class="audit-row"><span>المشروع</span><small style="direction:ltr">${esc(supabaseProjectRef() || '—')}</small></div>
          <div class="audit-row"><span>حالة المزامنة</span><small>${esc(syncStatusLabel(status))}</small></div>
          <div class="audit-row"><span>آخر مزامنة</span><small>${esc(status.at ? dateTimeText(status.at) : '—')}</small></div>
          <div class="audit-row"><span>وضع الجلسة</span><small>${esc(authModeLabel())}</small></div>
        </div>
        <div class="button-row">
          <button class="primary-button small-button" type="button" data-cloud-sync>مزامنة الآن</button>
          ${isSupabaseConfigured() ? '<button class="secondary-button small-button" type="button" data-cloud-push-all>رفع كل البيانات الحالية</button>' : ''}
        </div>
        ${isSupabaseConfigured() ? `<div class="notice" style="margin-top:12px">عند ربط المشروع لأول مرة استخدم <b>رفع كل البيانات الحالية</b> لنسخ بيانات هذا الجهاز إلى السحابة قبل إدخال بيانات من أجهزة أخرى.</div>` : ''}
        ${!isSupabaseConfigured() ? `<div class="notice" style="margin-top:12px">لتشغيل المزامنة، ضع <b>SUPABASE_URL</b> و<b>SUPABASE_ANON_KEY</b> في <b>js/config.js</b> واتبع <b>SUPABASE_SETUP.md</b>. لا تضع مفتاح service_role في الواجهة أبداً.</div>` : ''}
      </article>
      <article class="settings-section">
        <h2>النسخ السحابي الدوري</h2>
        <p>يرفع النظام نسخة JSON كاملة إلى حاوية <b>backups</b> في Supabase Storage على الفاصل المحدد. يتطلب تسجيل دخول سحابي.</p>
        <div class="audit-list">
          <div class="audit-row"><span>آخر نسخة سحابية</span><small>${lastCloud ? esc(dateTimeText(lastCloud)) : 'لم تُرفع بعد'}</small></div>
        </div>
        <form id="cloud-backup-form">
          <label class="checkbox-field wide"><input type="checkbox" name="cloudEnabled" ${backup.cloudEnabled !== false ? 'checked' : ''}> تفعيل النسخ السحابي الدوري</label>
          <div class="inline-fields">
            ${numberInput('cloudIntervalHours', 'الفاصل بالساعات', { value: backup.cloudIntervalHours || 24, min: '1', step: '1' })}
          </div>
          <div class="button-row">
            <button class="secondary-button small-button" type="submit">حفظ إعدادات النسخ السحابي</button>
            <button class="primary-button small-button" type="button" data-cloud-backup>رفع نسخة الآن</button>
          </div>
        </form>
        <div id="cloud-backup-result"></div>
      </article>
      <article class="settings-section">
        <h2>الأمان</h2>
        <p>مبادئ أساسية مطبقة في النظام:</p>
        <div class="muted-block" style="line-height:2">
          • كلمات المرور المحلية مشفرة بـ PBKDF2 (120,000 دورة).<br>
          • في السحابة تُدار الحسابات عبر Supabase Auth وEdge Function.<br>
          • لا يُستخدم مفتاح service_role في المتصفح إطلاقاً.<br>
          • كل حركة تحمل <b>created_by</b> ووقت الإنشاء.<br>
          • الصلاحيات تُفحص قبل عرض الصفحات وتنفيذ الإجراءات.
        </div>
      </article>
    </div>`;
}

function bindCloud(content) {
  content.querySelector('[data-cloud-sync]')?.addEventListener('click', async () => {
    const result = await syncNow();
    toast(result?.ok ? 'تمت المزامنة.' : (getSyncStatus().message || 'تعذرت المزامنة.'), result?.ok ? 'success' : 'error');
    refreshSoon();
  });
  content.querySelector('[data-cloud-push-all]')?.addEventListener('click', () => {
    confirmDialog({
      title: 'رفع كل البيانات الحالية',
      message: 'سيتم رفع بيانات هذا الجهاز كاملة (العملاء، الفواتير، التحصيلات، المحافظ، العمال والإعدادات) إلى Supabase. استخدم هذه الخطوة مرة واحدة عند أول ربط وقبل إدخال بيانات من أجهزة أخرى.',
      confirmLabel: 'رفع الكل',
      onConfirm: async () => {
        const result = await syncNow({ pushAll: true });
        toast(
          result?.ok ? `تم رفع البيانات (${formatNumber(result.pushed || 0, 0)} سجل).` : (getSyncStatus().message || 'تعذر رفع البيانات.'),
          result?.ok ? 'success' : 'error',
        );
        refreshSoon();
      },
    });
  });
  content.querySelector('#cloud-backup-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const values = formValues(event.target);
    try {
      updateSettings({
        backup: {
          cloudEnabled: Boolean(values.cloudEnabled),
          cloudIntervalHours: Math.max(1, Number(values.cloudIntervalHours) || 24),
        },
      }, { audit: 'settings.cloudBackup' });
      checkSave();
      toast('تم حفظ إعدادات النسخ السحابي.');
      refreshSoon();
    } catch (err) { toast(err.message, 'error'); }
  });
  content.querySelector('[data-cloud-backup]')?.addEventListener('click', async () => {
    const button = content.querySelector('[data-cloud-backup]');
    const resultBox = content.querySelector('#cloud-backup-result');
    if (button) { button.disabled = true; button.textContent = 'جارٍ الرفع...'; }
    try {
      const result = await backupToCloud();
      if (result.ok) {
        toast('تم رفع النسخة السحابية.');
        if (resultBox) resultBox.innerHTML = `<div class="notice" style="margin-top:12px">تم الرفع: <b style="direction:ltr">${esc(result.path)}</b></div>`;
        refreshSoon();
      } else {
        toast(result.message || 'تعذر رفع النسخة السحابية.', 'error');
        if (resultBox) resultBox.innerHTML = `<div class="notice" style="margin-top:12px">${esc(result.message || '')}</div>`;
      }
    } finally {
      if (button) { button.disabled = false; button.textContent = 'رفع نسخة الآن'; }
    }
  });
}

registerPage('settings', renderSettings);
registerAction('open-settings', tab => {
  if (TABS.some(t => t.key === tab)) activeTab = tab;
});
