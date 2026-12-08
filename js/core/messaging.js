/**
 * SMS / WhatsApp messaging helpers.
 *
 * Uses the device's native handlers (`sms:` and `https://wa.me/`) so it works
 * offline and needs no paid gateway. A webhook option is available in Settings
 * for future server-side integration.
 */
import { getSettings, getCenter, getCollection, money } from './db.js';
import { openModal, toast } from '../ui/layout.js';
import { esc, today, dateText } from './utils.js';

const KIND_SETTING = {
  invoice: 'sendAfterInvoice',
  payment: 'sendAfterPayment',
  supplierPayment: 'sendAfterSupplierPayment',
  advance: 'sendAfterAdvance',
  salary: 'sendAfterSalary',
  deferred: null,
  welcome: null,
};

export function normalizePhone(phone) {
  let value = String(phone || '').replace(/[^\d+]/g, '');
  if (!value) return '';
  if (value.startsWith('+')) value = value.slice(1);
  if (value.startsWith('00')) value = value.slice(2);
  if (value.startsWith('0')) value = `967${value.slice(1)}`;
  else if (value.length === 9 && value.startsWith('7')) value = `967${value}`;
  return value;
}

export function renderTemplate(template, vars = {}) {
  const center = getCenter();
  const phone = center.phone || center.phone2 || '';
  const walletNames = getCollection('wallets')
    .filter(wallet => wallet.active !== false && wallet.type !== 'custody')
    .map(wallet => wallet.name)
    .filter(Boolean);
  const values = {
    center: center.nameAr || center.name || '',
    phone,
    contact: phone
      ? `للاستفسار والمساعدة: ${phone}`
      : 'يسعدنا تواصلكم معنا في أي وقت لخدمتكم',
    wallets: walletNames.length ? walletNames.join('، ') : 'نقداً أو عبر المحافظ الإلكترونية',
    date: dateText(today()),
    ...vars,
  };
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) => (values[key] == null ? '' : String(values[key])));
}

export function templateFor(kind) {
  const templates = getSettings().messages?.templates || {};
  return templates[kind] || { label: kind, sms: '', whatsapp: '' };
}

export function openSms(phone, text) {
  const target = normalizePhone(phone);
  if (!target) { toast('لا يوجد رقم هاتف صالح لهذا السجل.', 'error'); return false; }
  window.location.href = `sms:${target}?body=${encodeURIComponent(text)}`;
  return true;
}

export function openWhatsApp(phone, text) {
  const target = normalizePhone(phone);
  if (!target) { toast('لا يوجد رقم هاتف صالح لهذا السجل.', 'error'); return false; }
  window.open(`https://wa.me/${target}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  return true;
}

async function postWebhook(kind, context, text) {
  const settings = getSettings().messages || {};
  if (settings.provider !== 'webhook' || !settings.webhookUrl) return false;
  try {
    await fetch(settings.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, text, context, at: new Date().toISOString() }),
    });
    return true;
  } catch (err) {
    console.warn('Message webhook failed:', err);
    return false;
  }
}

export function openMessageComposer({
  kind, phone, name, amount = 0, number = '', balance = '', currency = 'YER',
  total = '', paid = '', status = '', date = '', openInvoices = '',
  context = {}, variants = null, alternates = {},
}) {
  const template = templateFor(kind);
  const vars = {
    ...context,
    name: name || 'العميل',
    amount: typeof amount === 'string' ? amount : money(amount, currency),
    number: number || '',
    balance: typeof balance === 'string' ? balance : money(balance, currency),
    total: total === '' ? '' : (typeof total === 'string' ? total : money(total, currency)),
    paid: paid === '' ? '' : (typeof paid === 'string' ? paid : money(paid, currency)),
    status: status || '',
    date: date || context.date || dateText(today()),
    openInvoices: openInvoices || context.openInvoices || '',
    vehicle: context.vehicle || '',
    services: context.services || '',
  };
  const smsText = renderTemplate(template.sms, vars);
  const waText = renderTemplate(template.whatsapp || template.sms, vars);
  const variantVars = candidate => ({ ...vars, ...(alternates[candidate] || {}) });
  const variantOptions = Array.isArray(variants) && variants.length ? variants : null;
  const switchBlock = variantOptions ? `
    <label class="field wide">نوع الرسالة
      <select name="messageKind">
        ${variantOptions.map(([value, label]) => `<option value="${value}" ${value === kind ? 'selected' : ''}>${esc(label)}</option>`).join('')}
      </select>
    </label>
    <div class="modal-note wide">«عليك» مطالبة بمبلغ مستحق على العميل، و«لك» إشعار برصيد دائن أو دفعة مقدمة له. اختر النوع المناسب ثم عدّل النص إن رغبت.</div>` : '';
  openModal({
    title: `إشعار ${template.label || 'العميل'} — SMS / واتساب`,
    size: 'wide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `
      <div class="wide">
        <div class="modal-note">الرسالة تُرسل من تطبيق الرسائل أو واتساب على هذا الجهاز. يمكنك تعديل النص قبل الإرسال.</div>
        ${switchBlock}
        <label class="field wide">رقم الهاتف
          <input name="phone" value="${esc(phone || '')}" placeholder="7xxxxxxxx" inputmode="tel">
        </label>
        <label class="field wide">نص الرسالة (SMS)
          <textarea name="sms" rows="6">${esc(smsText)}</textarea>
        </label>
        <label class="field wide">نص واتساب
          <textarea name="wa" rows="9">${esc(waText)}</textarea>
        </label>
        <div class="button-row wide">
          <button type="button" class="primary-button small-button" data-msg="sms">إرسال SMS</button>
          <button type="button" class="primary-button small-button" data-msg="whatsapp">إرسال واتساب</button>
          <button type="button" class="secondary-button small-button" data-msg="webhook">إرسال عبر Webhook</button>
        </div>
      </div>`,
    onMount: (formEl, root) => {
      const kindSelect = formEl.elements.messageKind;
      kindSelect?.addEventListener('change', () => {
        const next = templateFor(kindSelect.value);
        const nextVars = variantVars(kindSelect.value);
        formEl.elements.sms.value = renderTemplate(next.sms, nextVars);
        formEl.elements.wa.value = renderTemplate(next.whatsapp || next.sms, nextVars);
        const heading = root?.querySelector('.modal-title, .modal h2, h2');
        if (heading) heading.textContent = `إشعار ${next.label || 'العميل'} — SMS / واتساب`;
      });
      root.querySelectorAll('[data-msg]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const target = formEl.elements.phone.value;
          const mode = btn.dataset.msg;
          if (mode === 'sms') openSms(target, formEl.elements.sms.value);
          if (mode === 'whatsapp') openWhatsApp(target, formEl.elements.wa.value);
          if (mode === 'webhook') {
            const ok = await postWebhook(kindSelect?.value || kind, { ...context, phone: target }, formEl.elements.sms.value);
            toast(ok ? 'تم إرسال الرسالة إلى Webhook.' : 'لم يتم ضبط Webhook في الإعدادات.', ok ? 'success' : 'error');
          }
        });
      });
    },
  });
}

export function sendAfterOperation(kind, context = {}) {
  const settings = getSettings().messages || {};
  if (settings.enabled === false) return false;
  const flag = KIND_SETTING[kind];
  if (flag && settings[flag] === false) return false;
  const phone = context.phone;
  if (!phone) return false;
  setTimeout(() => openMessageComposer({ kind, ...context }), 260);
  return true;
}

export function whatsappLink(phone, text = '') {
  const target = normalizePhone(phone);
  return target ? `https://wa.me/${target}${text ? `?text=${encodeURIComponent(text)}` : ''}` : '';
}

export function smsLink(phone, text = '') {
  const target = normalizePhone(phone);
  return target ? `sms:${target}?body=${encodeURIComponent(text)}` : '';
}
