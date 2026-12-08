import { CONFIG } from '../config.js';
import {
  getCollection, findById, rateOf, money, moneyBase, invoiceDue, invoiceTotal, invoiceStatus,
  openInvoicesForCustomer, walletName, insert, update, save, customerBalances, toBase,
} from '../core/db.js';
import {
  openModal, formValues, field, dateInput, selectInput, numberInput, currencySelect,
  walletSelect, customerSelect, comboInput, textareaInput, toast, setModalError, refreshSoon,
  voucherTypeSelect, voucherNoteInput, voucherTypeOptions, voucherNoteOptions,
} from './layout.js';
import { sendAfterOperation } from '../core/messaging.js';
import { esc, today, formatNumber, round } from '../core/utils.js';

function allocationForPayment(payment, invoiceId) {
  if (!payment) return 0;
  const direct = payment.invoiceId === invoiceId ? Number(payment.amount) : 0;
  return direct + (payment.allocations || [])
    .filter(a => a.invoiceId === invoiceId)
    .reduce((total, a) => total + Number(a.amount || 0), 0);
}

function syncInvoiceStatuses(ids) {
  let changed = false;
  for (const id of new Set(ids.filter(Boolean))) {
    const invoice = findById('invoices', id);
    if (!invoice) continue;
    const status = invoiceStatus(invoice);
    if (invoice.status !== status) {
      update('invoices', id, { status }, { silent: true });
      changed = true;
    }
  }
  if (changed) save({ silent: true });
}

function openInvoicesFor(customerId, payment = null) {
  const rows = openInvoicesForCustomer(customerId);
  const map = new Map(rows.map(row => [row.invoice.id, row]));
  if (payment) {
    for (const allocation of payment.allocations || []) {
      const invoice = findById('invoices', allocation.invoiceId);
      if (!invoice || invoice.cancelledAt) continue;
      if (!map.has(invoice.id)) {
        map.set(invoice.id, {
          invoice,
          due: invoiceDue(invoice) + allocationForPayment(payment, invoice.id),
          total: invoiceTotal(invoice),
          paid: invoiceTotal(invoice) - invoiceDue(invoice),
        });
      }
    }
  }
  return [...map.values()].sort((a, b) => String(a.invoice.date).localeCompare(String(b.invoice.date)));
}

export function openPaymentForm({ customerId = '', invoiceId = '', payment = null, onSaved = null } = {}) {
  const customers = getCollection('customers');
  if (!customers.length) {
    toast('أضف عميلاً أولاً من صفحة العملاء.', 'error');
    return;
  }
  const presetInvoice = invoiceId ? findById('invoices', invoiceId) : null;
  if (presetInvoice?.cancelledAt) {
    toast('لا يمكن تسجيل دفعة على فاتورة ملغاة.', 'error');
    return;
  }
  const initialCustomer = payment?.customerId || customerId || presetInvoice?.customerId || customers[0].id;
  const initialCurrency = payment?.currency || presetInvoice?.currency || 'YER';
  const initialRate = payment?.exchangeRate || rateOf(initialCurrency);
  const initialAmount = payment
    ? payment.amount
    : presetInvoice
      ? invoiceDue(presetInvoice)
      : '';
  const initialWallet = payment?.walletId || getCollection('wallets').find(w => w.type === 'cashbox')?.id || '';
  const noteOptions = voucherNoteOptions('receipt');
  const existingNote = String(payment?.note || '').trim();
  if (existingNote && !noteOptions.some(([value]) => value === existingNote)) noteOptions.push([existingNote, existingNote]);
  const voucherTypeList = voucherTypeOptions('receipt');
  const initialVoucherType = payment?.voucherType || voucherTypeList[0]?.[0] || 'تحصيل نقدي';

  const { form, root } = openModal({
    title: payment ? 'تعديل التحصيل' : 'تسجيل تحصيل عميل',
    size: 'wide',
    submitLabel: payment ? 'حفظ التعديل' : 'حفظ التحصيل',
    note: 'يمكن توزيع الدفعة على فاتورة واحدة أو عدة فواتير. أي مبلغ زائد يُسجل تلقائياً كرصيد مقدم / دفعة مقدمة للعميل.',
    body: `
      <div class="inline-fields wide">
        ${dateInput('date', 'التاريخ', { value: payment?.date || today() })}
        ${comboInput('customerId', 'العميل', customers.map(c => [c.id, `${c.name}${c.phone ? ` — ${c.phone}` : ''}`]), { value: initialCustomer, required: true, placeholder: 'ابحث بالاسم أو الهاتف' })}
        ${selectInput('voucherType', 'نوع السند', voucherTypeList, { value: initialVoucherType, required: true })}
        ${numberInput('amount', 'المبلغ المستلم', { value: initialAmount, required: true, min: '0.01' })}
        ${currencySelect('currency', 'عملة الدفعة', { value: initialCurrency })}
        ${numberInput('exchangeRate', 'سعر الصرف مقابل الريال اليمني', { value: initialRate, required: true, min: '0.0001', hint: 'يُحفظ هذا السعر تاريخياً مع الدفعة.' })}
        ${walletSelect('walletId', 'الخزنة / المحفظة المستلمة', { value: initialWallet, required: true })}
        ${comboInput('note', 'البيان الجاهز', noteOptions, { value: existingNote, placeholder: 'ابحث أو اكتب البيان' })}
      </div>
      <div class="wide">
        <label class="checkbox-field"><input type="checkbox" name="autoAllocate" checked> توزيع تلقائي على أقدم الفواتير المفتوحة</label>
        <div class="payment-allocation-table" id="payment-allocations"></div>
        <div class="credit-box" id="payment-credit-box">سيتم حساب المبلغ غير الموزع كرصيد مقدم تلقائياً.</div>
      </div>`,
    onMount: (formEl) => {
      const render = () => renderAllocations(formEl, { payment, presetInvoiceId: invoiceId });
      formEl.elements.customerId?.addEventListener('change', () => {
        render();
        autoAllocate(formEl, payment, invoiceId);
      });
      formEl.elements.amount?.addEventListener('input', () => {
        if (formEl.elements.autoAllocate?.checked) autoAllocate(formEl, payment, invoiceId);
        else recalc(formEl);
      });
      formEl.elements.currency?.addEventListener('change', () => {
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
        render();
        autoAllocate(formEl, payment, invoiceId);
      });
      formEl.elements.exchangeRate?.addEventListener('input', () => recalc(formEl));
      formEl.elements.autoAllocate?.addEventListener('change', () => {
        if (formEl.elements.autoAllocate.checked) autoAllocate(formEl, payment, invoiceId);
      });
      render();
      if (initialAmount) autoAllocate(formEl, payment, invoiceId);
      else recalc(formEl);
    },
    onSubmit: (formEl) => {
      const values = formValues(formEl);
      const customer = findById('customers', values.customerId);
      if (!customer) throw new Error('اختر عميلاً صالحاً.');
      if (!(Number(values.amount) > 0)) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new Error('التاريخ غير صالح.');
      if (!values.walletId) throw new Error('اختر الخزنة أو المحفظة.');
      const rate = Number(values.exchangeRate);
      if (!(rate > 0)) throw new Error('سعر الصرف يجب أن يكون أكبر من صفر.');
      const currency = values.currency || 'YER';
      const open = openInvoicesFor(customer.id, payment);
      const allocations = [];
      let allocatedInPaymentCurrency = 0;
      for (const entry of open) {
        const input = formEl.querySelector(`[data-allocation-input="${entry.invoice.id}"]`);
        const amount = Number(input?.value || 0);
        if (!(amount > 0)) continue;
        const invoiceCurrency = entry.invoice.currency || 'YER';
        const invoiceRate = Number(entry.invoice.exchangeRate) || rateOf(invoiceCurrency);
        if (amount > entry.due + 0.01) {
          throw new Error(`مبلغ التوزيع على الفاتورة ${entry.invoice.number} يتجاوز المتبقي (${money(entry.due, invoiceCurrency)}).`);
        }
        allocations.push({
          invoiceId: entry.invoice.id,
          invoiceNumber: entry.invoice.number,
          invoiceCurrency,
          exchangeRate: invoiceRate,
          amount: round(amount, 2),
        });
        allocatedInPaymentCurrency += amount * invoiceRate / rate;
      }
      if (allocatedInPaymentCurrency > Number(values.amount) + 0.01) {
        throw new Error('مجموع التوزيعات يتجاوز مبلغ الدفعة. عدّل المبالغ أو ألغِ التوزيع الزائد.');
      }
      const unallocated = round(Math.max(0, Number(values.amount) - allocatedInPaymentCurrency), 2);
      const record = {
        date: values.date,
        customerId: customer.id,
        customerName: customer.name,
        voucherType: String(values.voucherType || '').trim() || 'تحصيل نقدي',
        amount: round(Number(values.amount), 2),
        currency,
        exchangeRate: rate,
        walletId: values.walletId,
        walletName: walletName(values.walletId),
        allocations,
        unallocated,
        note: values.note || '',
      };
      if (payment) {
        update('payments', payment.id, record, { auditAction: 'payment.update' });
        toast('تم تعديل التحصيل بنجاح.');
      } else {
        insert('payments', record, { auditAction: 'payment.create' });
        toast(unallocated > 0 ? `تم حفظ التحصيل. رصيد مقدم للعميل: ${money(unallocated, currency)}` : 'تم حفظ التحصيل وتوزيعه على الفواتير.');
        if (customer.phone) {
          sendAfterOperation('payment', {
            phone: customer.phone, name: customer.name, amount: record.amount,
            balance: moneyBase(customerBalances(customer.id).netBase), currency,
          });
        }
      }
      syncInvoiceStatuses([
        payment?.invoiceId,
        ...((payment?.allocations) || []).map(allocation => allocation.invoiceId),
        record.invoiceId,
        ...(record.allocations || []).map(allocation => allocation.invoiceId),
      ]);
      refreshSoon();
      if (onSaved) onSaved(record);
    },
  });
  return { form, root };
}

function renderAllocations(form, { payment = null, presetInvoiceId = '' } = {}) {
  const host = form.querySelector('#payment-allocations');
  if (!host) return;
  const customerId = form.elements.customerId?.value;
  const open = openInvoicesFor(customerId, payment);
  if (!open.length) {
    host.innerHTML = '<div class="empty-state">لا توجد فواتير مفتوحة لهذا العميل. سيُسجل المبلغ كرصيد مقدم.</div>';
    return;
  }
  host.innerHTML = `
    <table>
      <thead><tr><th>الفاتورة</th><th>التاريخ</th><th>المتبقي</th><th>مبلغ التوزيع</th></tr></thead>
      <tbody>
        ${open.map(entry => `
          <tr>
            <td><strong>${esc(entry.invoice.number)}</strong>${presetInvoiceId === entry.invoice.id ? '<br><span class="muted">الفاتورة المحددة</span>' : ''}</td>
            <td>${esc(entry.invoice.date)}</td>
            <td>${esc(money(entry.due, entry.invoice.currency))}</td>
            <td><input type="number" min="0" step="any" data-allocation-input="${esc(entry.invoice.id)}" value="0" aria-label="توزيع ${esc(entry.invoice.number)}"></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  host.querySelectorAll('[data-allocation-input]').forEach(input => {
    input.addEventListener('input', () => recalc(form));
  });
}

function autoAllocate(form, payment = null, presetInvoiceId = '') {
  const customerId = form.elements.customerId?.value;
  const open = openInvoicesFor(customerId, payment);
  const amount = Number(form.elements.amount?.value || 0);
  const currency = form.elements.currency?.value || 'YER';
  const rate = Number(form.elements.exchangeRate?.value || rateOf(currency));
  if (!(amount > 0) || !(rate > 0)) { recalc(form); return; }
  const ordered = [...open].sort((a, b) => {
    if (presetInvoiceId) {
      if (a.invoice.id === presetInvoiceId) return -1;
      if (b.invoice.id === presetInvoiceId) return 1;
    }
    return String(a.invoice.date).localeCompare(String(b.invoice.date));
  });
  let remaining = amount;
  for (const entry of ordered) {
    const input = form.querySelector(`[data-allocation-input="${entry.invoice.id}"]`);
    if (!input) continue;
    const invoiceRate = Number(entry.invoice.exchangeRate) || rateOf(entry.invoice.currency || 'YER');
    const maxInPayment = remaining * rate / invoiceRate;
    const allocated = round(Math.min(entry.due, maxInPayment), 2);
    input.value = allocated > 0 ? allocated : '';
    remaining = round(remaining - allocated * invoiceRate / rate, 4);
  }
  recalc(form);
}

function recalc(form) {
  const amount = Number(form.elements.amount?.value || 0);
  const currency = form.elements.currency?.value || 'YER';
  const rate = Number(form.elements.exchangeRate?.value || rateOf(currency));
  let allocatedPayment = 0;
  form.querySelectorAll('[data-allocation-input]').forEach(input => {
    const invoiceId = input.dataset.allocationInput;
    const invoice = findById('invoices', invoiceId);
    const invoiceRate = Number(invoice?.exchangeRate) || rateOf(invoice?.currency || 'YER');
    allocatedPayment += Number(input.value || 0) * invoiceRate / (rate || 1);
  });
  const credit = round(Math.max(0, amount - allocatedPayment), 2);
  const box = form.querySelector('#payment-credit-box');
  if (!box) return;
  box.innerHTML = `
    <div class="flex-between"><span>مبلغ الدفعة</span><strong>${esc(money(amount, currency))}</strong></div>
    <div class="flex-between"><span>الموزع على الفواتير</span><strong>${esc(money(allocatedPayment, currency))}</strong></div>
    <div class="flex-between"><span>الرصيد المقدم / الدفعة الزائدة</span><strong>${esc(money(credit, currency))}</strong></div>
    ${allocatedPayment > amount + 0.01 ? '<div style="color:#ad5548;margin-top:3px">التوزيع يتجاوز مبلغ الدفعة. صحّح المبالغ.</div>' : ''}`;
}

export function openPaymentForInvoice(invoiceId) {
  const invoice = findById('invoices', invoiceId);
  if (!invoice) { toast('الفاتورة غير موجودة.', 'error'); return; }
  openPaymentForm({ customerId: invoice.customerId, invoiceId: invoice.id });
}
