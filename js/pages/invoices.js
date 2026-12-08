import { CONFIG } from '../config.js';
import {
  getCollection, getSettings, findById, money, moneyBase, toBase, rateOf, convert,
  invoiceTotal, invoicePaid, invoiceDue, invoiceStatus, invoiceStatusLabel,
  invoiceStatusBadge, invoiceItemsTotal, invoiceDiscountAmount, nextInvoiceNumber,
  peekInvoiceNumber, insert, update, walletName, openInvoicesForCustomer,
} from '../core/db.js';
import { can, currentUser } from '../core/auth.js';
import { reserveInvoiceNumber } from '../core/sync.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, badge, textButton,
  openModal, closeModal, confirmDialog, formValues, field, textInput, dateInput,
  numberInput, selectInput, currencySelect, walletSelect, textareaInput, toast,
  setModalError, refreshSoon, getSelectedDate, setPage, iconButton, actionButtons,
  customerSelect,
} from '../ui/layout.js';
import {
  buildInvoiceA4Html, chooseInvoicePrint, downloadInvoicePdf, downloadInvoiceImage,
  shareInvoice, printInvoice, autoPrintInvoice,
} from '../ui/printing.js';
import { openPaymentForm, openPaymentForInvoice } from '../ui/payment-form.js';
import { sendAfterOperation } from '../core/messaging.js';
import {
  esc, uid, today, dateText, sum, formatNumber, round, matchSearch, sortByDateDesc,
  debounce, downloadJson, safeFilename,
} from '../core/utils.js';

const filters = { from: '', to: '', status: 'all', search: '' };

function filteredInvoices() {
  return sortByDateDesc(getCollection('invoices')).filter(inv => {
    if (filters.from && inv.date < filters.from) return false;
    if (filters.to && inv.date > filters.to) return false;
    const status = invoiceStatus(inv);
    if (filters.status !== 'all' && status !== filters.status) return false;
    if (filters.search) {
      const haystack = `${inv.number} ${inv.customerName} ${inv.vehicle?.make || ''} ${inv.vehicle?.color || ''} ${inv.vehicle?.notes || ''} ${(inv.items || []).map(i => i.name).join(' ')}`;
      if (!matchSearch(haystack, filters.search)) return false;
    }
    return true;
  });
}

function invoiceStats(invoices) {
  const active = invoices.filter(i => !i.cancelledAt);
  const sales = active.reduce((total, inv) => total + toBase(invoiceTotal(inv), inv.currency, inv.exchangeRate), 0);
  const paid = active.reduce((total, inv) => total + toBase(invoicePaid(inv.id), inv.currency, inv.exchangeRate), 0);
  const due = active.reduce((total, inv) => total + toBase(invoiceDue(inv), inv.currency, inv.exchangeRate), 0);
  const cancelled = invoices.filter(i => i.cancelledAt).length;
  return { count: active.length, sales, paid, due, cancelled };
}

function statsHtml(invoices) {
  const s = invoiceStats(invoices);
  return `
    ${statCard('عدد الفواتير', formatNumber(s.count, 0), '◇', '#ee1c27', `${s.cancelled} ملغاة`)}
    ${statCard('إجمالي المبيعات', moneyBase(s.sales), 'ر', '#417b59', 'بالريال اليمني حسب سعر الصرف التاريخي')}
    ${statCard('المحصّل من الفواتير', moneyBase(s.paid), '↙', '#4e7185', 'دفعات مرتبطة بهذه الفواتير')}
    ${statCard('المتبقي على العملاء', moneyBase(s.due), '◷', '#bd8d3d', 'آجل غير محصّل')}`;
}

function rowHtml(invoice) {
  const status = invoiceStatus(invoice);
  const total = invoiceTotal(invoice);
  const paid = invoicePaid(invoice.id);
  const due = invoiceDue(invoice);
  const vehicle = invoice.vehicle || {};
  const items = invoice.items || [];
  const actions = [];
  if (can('invoices.view')) actions.push(iconButton('view-invoice', 'عرض التفاصيل', '◉', { id: invoice.id }));
  if (can('invoices.edit') && status !== 'cancelled') actions.push(iconButton('edit-invoice', 'تعديل', '✎', { id: invoice.id }));
  if (can('payments.create') && status !== 'cancelled' && due > 0.005) actions.push(iconButton('pay-invoice', 'تسجيل دفعة', '＋', { id: invoice.id }));
  if (can('invoices.print')) actions.push(iconButton('print-invoice', 'طباعة / تصدير', '⎙', { id: invoice.id }));
  if (can('invoices.create')) actions.push(iconButton('duplicate-invoice', 'نسخ الفاتورة', '⧉', { id: invoice.id }));
  if (can('invoices.cancel') && status !== 'cancelled') actions.push(iconButton('cancel-invoice', 'إلغاء الفاتورة', '×', { id: invoice.id }));
  return `<tr>
    <td><strong>${esc(invoice.number)}</strong><br><span class="muted">${esc(dateText(invoice.date))}</span></td>
    <td><strong>${esc(invoice.customerName || 'عميل نقدي')}</strong><br><span class="muted">${esc([vehicle.make, vehicle.color].filter(Boolean).join(' — ') || '—')}</span></td>
    <td>${esc(vehicle.notes || '—')}<br><span class="muted">${items.length} بند</span></td>
    <td><strong>${esc(money(total, invoice.currency))}</strong><br><span class="muted">${moneyBase(toBase(total, invoice.currency, invoice.exchangeRate))}</span></td>
    <td>${esc(money(paid, invoice.currency))}</td>
    <td><strong class="${due > 0 ? 'negative' : 'positive'}">${esc(money(due, invoice.currency))}</strong></td>
    <td>${invoiceStatusBadge(status)}</td>
    <td class="table-actions"><div class="row-actions">${actions.join('')}</div></td>
  </tr>`;
}

function renderInvoices(section) {
  const invoices = filteredInvoices();
  section.innerHTML = `
    ${pageToolbar('الفواتير والخدمات', 'فواتير رسمية متعددة الخدمات مع تتبع التحصيل والآجل والإلغاء والطباعة.', can('invoices.create') ? '<button class="primary-button" type="button" data-new-invoice>＋ فاتورة جديدة</button>' : '')}
    <div class="stats-grid compact" id="invoices-stats">${statsHtml(invoices)}</div>
    <div class="panel table-panel">
      <div class="table-tools">
        <div class="flex-row">
          <input id="invoices-search" class="search-input" placeholder="ابحث برقم الفاتورة أو العميل أو السيارة" value="${esc(filters.search)}">
          <select id="invoices-status" class="select-input">
            <option value="all" ${filters.status === 'all' ? 'selected' : ''}>كل الحالات</option>
            <option value="paid" ${filters.status === 'paid' ? 'selected' : ''}>مدفوعة</option>
            <option value="partially_paid" ${filters.status === 'partially_paid' ? 'selected' : ''}>مدفوعة جزئياً</option>
            <option value="credit" ${filters.status === 'credit' ? 'selected' : ''}>آجلة</option>
            <option value="cancelled" ${filters.status === 'cancelled' ? 'selected' : ''}>ملغاة</option>
          </select>
        </div>
        <div class="flex-row">
          <label class="date-control">من <input type="date" id="invoices-from" value="${esc(filters.from)}"></label>
          <label class="date-control">إلى <input type="date" id="invoices-to" value="${esc(filters.to)}"></label>
          <button class="secondary-button small-button" type="button" data-reset-filters>مسح</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>الفاتورة</th><th>العميل / السيارة</th><th>ملاحظة السيارة / البنود</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الحالة</th><th></th></tr></thead>
          <tbody id="invoices-body">${invoices.length ? invoices.map(rowHtml).join('') : emptyRow(8, 'لا توجد فواتير مطابقة للفلاتر')}</tbody>
        </table>
      </div>
    </div>`;
  bindInvoices(section);
}

function bindInvoices(section) {
  section.querySelector('[data-new-invoice]')?.addEventListener('click', () => openInvoiceForm());
  section.querySelector('#invoices-search')?.addEventListener('input', debounce(event => {
    filters.search = event.target.value;
    updateList(section);
  }, 180));
  section.querySelector('#invoices-status')?.addEventListener('change', event => {
    filters.status = event.target.value;
    updateList(section);
  });
  section.querySelector('#invoices-from')?.addEventListener('change', event => {
    filters.from = event.target.value;
    updateList(section);
  });
  section.querySelector('#invoices-to')?.addEventListener('change', event => {
    filters.to = event.target.value;
    updateList(section);
  });
  section.querySelector('[data-reset-filters]')?.addEventListener('click', () => {
    filters.from = ''; filters.to = ''; filters.status = 'all'; filters.search = '';
    renderInvoices(section);
  });
  section.querySelector('#invoices-body')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'view-invoice') viewInvoice(id);
    if (btn.dataset.action === 'edit-invoice') openInvoiceForm({ invoice: findById('invoices', id) });
    if (btn.dataset.action === 'pay-invoice') openPaymentForInvoice(id);
    if (btn.dataset.action === 'print-invoice') chooseInvoicePrint(id);
    if (btn.dataset.action === 'duplicate-invoice') duplicateInvoice(id);
    if (btn.dataset.action === 'cancel-invoice') cancelInvoice(id);
  });
}

function updateList(section) {
  const invoices = filteredInvoices();
  const stats = section.querySelector('#invoices-stats');
  const body = section.querySelector('#invoices-body');
  if (stats) stats.innerHTML = statsHtml(invoices);
  if (body) body.innerHTML = invoices.length ? invoices.map(rowHtml).join('') : emptyRow(8, 'لا توجد فواتير مطابقة للفلاتر');
}

export function openInvoiceForm({ invoice = null, duplicateOf = null, type = null } = {}) {
  if (invoice?.cancelledAt) { toast('لا يمكن تعديل فاتورة ملغاة.', 'error'); return; }
  const source = duplicateOf || invoice;
  const isEdit = Boolean(invoice);
  const customers = getCollection('customers');
  if (!customers.length) {
    toast('أضف عميلاً أولاً من صفحة العملاء قبل إنشاء فاتورة.', 'error');
    return;
  }
  const initialCustomer = source?.customerId || customers[0].id;
  const currency = source?.currency || getSettings().invoice?.defaultCurrency || 'YER';
  const rate = source?.exchangeRate || rateOf(currency);
  const items = source?.items?.length ? source.items.map(item => ({ ...item, id: item.id || uid() })) : [{ id: uid(), serviceId: null, name: '', qty: 1, price: 0 }];
  const paidAlready = invoice ? invoicePaid(invoice.id) : 0;
  const services = getCollection('services').filter(s => s.active !== false);
  const number = isEdit ? invoice.number : peekInvoiceNumber();

  const { form, root } = openModal({
    title: isEdit ? `تعديل الفاتورة ${invoice.number}` : duplicateOf ? `نسخ الفاتورة ${duplicateOf.number}` : 'فاتورة جديدة',
    size: 'xwide',
    submitLabel: isEdit ? 'حفظ التعديل' : 'حفظ الفاتورة',
    note: `رقم الفاتورة: <strong>${esc(number)}</strong> — يتم توليد الأرقام تسلسلياً. سعر الصرف يُحفظ تاريخياً مع الفاتورة.`,
    body: `
      <div class="form-section-title">بيانات الفاتورة والعميل</div>
      <div class="inline-fields wide">
        ${dateInput('date', 'تاريخ الفاتورة', { value: source?.date || today() })}
        ${selectInput('customerId', 'العميل', [...customers.map(c => [c.id, c.name]), ['__new', '＋ عميل جديد']], { value: initialCustomer, required: true })}
        ${currencySelect('currency', 'عملة الفاتورة', { value: currency })}
        ${numberInput('exchangeRate', 'سعر الصرف مقابل الريال اليمني', { value: rate, required: true, min: '0.0001', hint: 'مثال: 1 USD = 560 YER. يُحفظ مع الفاتورة.' })}
        ${field('عميل جديد (اختياري)', '<input name="newCustomerName" id="new-customer-name" placeholder="اسم العميل الجديد" hidden>', 'يُستخدم فقط عند اختيار «عميل جديد».', 'wide')}
      </div>
      <div class="form-section-title">بيانات السيارة</div>
      <div class="vehicle-grid">
        ${textInput('vehicle_make', 'اسم السيارة / الماركة', { value: source?.vehicle?.make || '', required: false, placeholder: 'مثال: تويوتا كامري' })}
        ${textInput('vehicle_color', 'اللون', { value: source?.vehicle?.color || '', required: false, placeholder: 'أبيض' })}
        ${textInput('vehicle_notes', 'ملاحظة السيارة', { value: source?.vehicle?.notes || '', required: false, placeholder: 'ملاحظة قصيرة (اختياري)' })}
      </div>
      <div class="form-section-title">بنود الخدمات</div>
      <div class="invoice-editor">
        <div class="invoice-items-head"><span>الخدمة / البيان</span><span>السعر</span><span>الإجمالي</span><span></span></div>
        <div id="invoice-items">
          ${items.map(item => itemRowHtml(item, currency)).join('')}
        </div>
        <div class="invoice-items-footer">
          <button type="button" class="secondary-button small-button" id="add-invoice-item">＋ إضافة خدمة</button>
          <span class="muted">يمكنك كتابة خدمة مخصصة أو اختيار خدمة محفوظة من القائمة.</span>
        </div>
        <datalist id="service-datalist">${services.map(s => `<option value="${esc(s.name)}" data-price="${esc(s.price)}" data-currency="${esc(s.currency)}"></option>`).join('')}</datalist>
      </div>
      <div class="form-section-title">الخصم والإجمالي</div>
      <div class="inline-fields wide">
        ${selectInput('discountType', 'نوع الخصم', [['amount', 'مبلغ ثابت'], ['percent', 'نسبة مئوية %']], { value: source?.discountType || 'amount' })}
        ${numberInput('discountValue', 'قيمة الخصم', { value: source?.discountValue || 0, min: '0' })}
      </div>
      <div class="invoice-totals">
        <div class="invoice-totals-box" id="invoice-totals"></div>
      </div>
      ${isEdit ? '' : `
        <div class="form-section-title">دفعة مقدمة (اختياري)</div>
        <div class="inline-fields wide">
          ${numberInput('initialPayment', 'المبلغ المدفوع الآن', { value: 0, min: '0', hint: 'اتركه صفراً لحفظ الفاتورة كآجلة.' })}
          ${walletSelect('initialWalletId', 'الخزنة المستلمة للدفعة', { value: getCollection('wallets').find(w => w.type === 'cashbox')?.id || '', required: false })}
        </div>
        <div class="credit-box wide">إذا تجاوزت الدفعة إجمالي الفاتورة، يُسجل الفرق تلقائياً كرصيد مقدم للعميل.</div>`}
      ${textareaInput('notes', 'ملاحظات الفاتورة', { value: source?.notes || '', rows: 2 })}
    `,
    onMount: (formEl, modalRoot) => {
      const itemsHost = formEl.querySelector('#invoice-items');
      const totalsHost = formEl.querySelector('#invoice-totals');
      const recalc = () => {
        const rows = [...itemsHost.querySelectorAll('.invoice-item-row')];
        let subtotal = 0;
        rows.forEach(row => {
          const price = Number(row.querySelector('[data-item-price]')?.value || 0);
          subtotal += price;
          const totalEl = row.querySelector('.item-total');
          if (totalEl) totalEl.textContent = money(price, formEl.elements.currency.value);
        });
        const discountType = formEl.elements.discountType.value;
        const discountValue = Number(formEl.elements.discountValue.value || 0);
        const discount = discountType === 'percent'
          ? round(subtotal * Math.min(100, Math.max(0, discountValue)) / 100, 2)
          : round(Math.min(subtotal, Math.max(0, discountValue)), 2);
        const total = round(Math.max(0, subtotal - discount), 2);
        const cur = formEl.elements.currency.value;
        const exchangeRate = Number(formEl.elements.exchangeRate.value || rateOf(cur));
        totalsHost.innerHTML = `
          <div class="invoice-totals-line"><span>المجموع الفرعي</span><strong>${esc(money(subtotal, cur))}</strong></div>
          <div class="invoice-totals-line discount"><span>الخصم</span><strong>− ${esc(money(discount, cur))}</strong></div>
          <div class="invoice-totals-line grand"><span>الإجمالي</span><strong>${esc(money(total, cur))}</strong></div>
          <div class="invoice-totals-line"><span>القيمة بالريال اليمني</span><strong>${esc(moneyBase(toBase(total, cur, exchangeRate)))}</strong></div>
          ${isEdit && paidAlready > 0 ? `<div class="invoice-totals-line"><span>المدفوع مسبقاً</span><strong>${esc(money(paidAlready, invoice.currency))}</strong></div>` : ''}`;
      };
      const bindRow = row => {
        row.querySelector('[data-item-name]')?.addEventListener('input', event => {
          const name = event.target.value;
          const service = services.find(s => s.name === name);
          const priceInput = row.querySelector('[data-item-price]');
          if (service && priceInput && (!Number(priceInput.value) || priceInput.dataset.auto === '1')) {
            const converted = service.currency === formEl.elements.currency.value
              ? Number(service.price)
              : convert(service.price, service.currency, formEl.elements.currency.value);
            priceInput.value = round(converted, 2);
            priceInput.dataset.auto = '1';
            event.target.dataset.serviceId = service.id;
          }
          recalc();
        });
        row.querySelector('[data-item-price]')?.addEventListener('input', event => {
          event.target.dataset.auto = '0';
          recalc();
        });
        row.querySelector('[data-remove-item]')?.addEventListener('click', () => {
          if (itemsHost.querySelectorAll('.invoice-item-row').length <= 1) {
            toast('يجب أن تحتوي الفاتورة على بند واحد على الأقل.', 'error');
            return;
          }
          row.remove();
          recalc();
        });
      };
      itemsHost.querySelectorAll('.invoice-item-row').forEach(bindRow);
      formEl.querySelector('#add-invoice-item')?.addEventListener('click', () => {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = itemRowHtml({ id: uid(), name: '', qty: 1, price: 0 }, formEl.elements.currency.value);
        const row = wrapper.firstElementChild;
        itemsHost.appendChild(row);
        bindRow(row);
        recalc();
        row.querySelector('[data-item-name]')?.focus();
      });
      formEl.elements.customerId?.addEventListener('change', event => {
        const input = formEl.querySelector('#new-customer-name');
        if (!input) return;
        input.hidden = event.target.value !== '__new';
        if (!input.hidden) input.focus();
      });
      formEl.elements.currency?.addEventListener('change', () => {
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
        recalc();
      });
      formEl.elements.exchangeRate?.addEventListener('input', recalc);
      formEl.elements.discountType?.addEventListener('change', recalc);
      formEl.elements.discountValue?.addEventListener('input', recalc);
      recalc();
    },
    onSubmit: async (formEl) => {
      const values = formValues(formEl);
      let customerId = values.customerId;
      let customer = findById('customers', customerId);
      if (customerId === '__new') {
        const name = String(values.newCustomerName || '').trim();
        if (!name) throw new Error('اكتب اسم العميل الجديد.');
        customer = insert('customers', {
          name, phone: '', address: '', notes: 'أُضيف من شاشة الفاتورة',
          openingBalances: { YER: 0, SAR: 0, USD: 0 }, active: true,
        }, { auditAction: 'customer.create' });
        customerId = customer.id;
      }
      if (!customer) throw new Error('اختر عميلاً صالحاً.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new Error('تاريخ الفاتورة غير صالح.');
      const rate = Number(values.exchangeRate);
      if (!(rate > 0)) throw new Error('سعر الصرف يجب أن يكون أكبر من صفر.');
      const currency = values.currency || 'YER';
      const rows = [...formEl.querySelectorAll('.invoice-item-row')];
      const invoiceItems = rows.map(row => {
        const name = String(row.querySelector('[data-item-name]')?.value || '').trim();
        const price = Number(row.querySelector('[data-item-price]')?.value || 0);
        return {
          id: row.dataset.itemId || uid(),
          serviceId: row.querySelector('[data-item-name]')?.dataset.serviceId || null,
          name, qty: 1, price, total: round(price, 2),
        };
      }).filter(item => item.name || item.price > 0);
      if (!invoiceItems.length) throw new Error('أضف بند خدمة واحداً على الأقل.');
      if (invoiceItems.some(item => !item.name)) throw new Error('كل بند يجب أن يحتوي على اسم خدمة أو بيان.');
      const subtotal = round(invoiceItems.reduce((total, item) => total + item.total, 0), 2);
      const discountType = values.discountType || 'amount';
      const discountValue = Number(values.discountValue || 0);
      const discountAmount = discountType === 'percent'
        ? round(subtotal * Math.min(100, Math.max(0, discountValue)) / 100, 2)
        : round(Math.min(subtotal, Math.max(0, discountValue)), 2);
      const total = round(Math.max(0, subtotal - discountAmount), 2);
      if (!(total > 0)) throw new Error('إجمالي الفاتورة يجب أن يكون أكبر من صفر.');
      if (isEdit && total < paidAlready - 0.005) {
        throw new Error(`لا يمكن تقليل الإجمالي إلى أقل من المدفوع مسبقاً (${money(paidAlready, invoice.currency)}).`);
      }
      const record = {
        number: isEdit ? invoice.number : await reserveInvoiceNumber(nextInvoiceNumber()),
        date: values.date,
        customerId,
        customerName: customer.name,
        vehicle: {
          make: values.vehicle_make || '',
          color: values.vehicle_color || '',
          notes: values.vehicle_notes || '',
        },
        type: source?.type || type || 'service',
        items: invoiceItems,
        currency,
        exchangeRate: rate,
        subtotal,
        discountType,
        discountValue,
        discountAmount,
        total,
        notes: values.notes || '',
        status: 'credit',
      };
      if (isEdit) {
        const status = invoiceStatus({ ...invoice, ...record });
        update('invoices', invoice.id, { ...record, status }, { auditAction: 'invoice.update' });
        toast('تم حفظ تعديل الفاتورة.');
      } else {
        const created = insert('invoices', record, { auditAction: 'invoice.create' });
        const initialPayment = Number(values.initialPayment || 0);
        if (initialPayment > 0) {
          if (!values.initialWalletId) throw new Error('اختر الخزنة المستلمة للدفعة المقدمة.');
          const allocated = Math.min(initialPayment, total);
          const excess = round(Math.max(0, initialPayment - total), 2);
          insert('payments', {
            date: values.date,
            customerId,
            customerName: customer.name,
            amount: round(initialPayment, 2),
            currency,
            exchangeRate: rate,
            walletId: values.initialWalletId,
            walletName: walletName(values.initialWalletId),
            allocations: [{
              invoiceId: created.id,
              invoiceNumber: created.number,
              invoiceCurrency: currency,
              exchangeRate: rate,
              amount: round(allocated, 2),
            }],
            unallocated: excess,
            note: 'دفعة مسجلة مع إنشاء الفاتورة',
          }, { auditAction: 'payment.create' });
          update('invoices', created.id, { status: invoiceStatus(created) }, { silent: true });
        }
        toast(`تم إنشاء الفاتورة ${created.number} بنجاح.`);
        setTimeout(() => autoPrintInvoice(created), 300);
        const phone = customer.phone || '';
        if (phone) {
          const vehicleLabel = [created.vehicle?.make, created.vehicle?.color].filter(Boolean).join(' — ');
          sendAfterOperation('invoice', {
            phone, name: customer.name, amount: total, number: created.number,
            balance: money(invoiceDue(created), currency), currency,
            total: money(total, currency),
            paid: money(invoicePaid(created.id), currency),
            status: invoiceStatusLabel(invoiceStatus(created)),
            date: dateText(created.date),
            context: {
              vehicle: vehicleLabel || 'غير محددة',
              services: (created.items || []).map(item => item.name).filter(Boolean).join('، ') || 'خدمات المركز',
            },
          });
        }
      }
      refreshSoon();
    },
  });
  return { form, root };
}

function itemRowHtml(item, currency) {
  const price = Number(item.price || item.total || 0);
  return `<div class="invoice-item-row" data-item-id="${esc(item.id || uid())}">
    <label class="field">الخدمة / البيان<input data-item-name list="service-datalist" value="${esc(item.name || '')}" placeholder="اكتب الخدمة" required></label>
    <label class="field">السعر<input data-item-price type="number" min="0" step="any" value="${esc(price)}" required></label>
    <div class="item-total">${esc(money(price, currency))}</div>
    <button type="button" class="icon-button" data-remove-item title="حذف البند">×</button>
  </div>`;
}

export function viewInvoice(invoiceId) {
  const invoice = findById('invoices', invoiceId);
  if (!invoice) { toast('الفاتورة غير موجودة.', 'error'); return; }
  const status = invoiceStatus(invoice);
  const { root } = openModal({
    title: `الفاتورة ${invoice.number}`,
    size: 'xwide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `
      <div class="wide">
        <div class="flex-row" style="margin-bottom:10px">
          ${can('invoices.edit') && status !== 'cancelled' ? '<button type="button" class="secondary-button small-button" data-doc-action="edit">تعديل</button>' : ''}
          ${can('payments.create') && status !== 'cancelled' && invoiceDue(invoice) > 0.005 ? '<button type="button" class="secondary-button small-button" data-doc-action="pay">تسجيل دفعة</button>' : ''}
          ${can('invoices.print') ? '<button type="button" class="secondary-button small-button" data-doc-action="print">طباعة</button>' : ''}
          ${can('invoices.print') ? '<button type="button" class="secondary-button small-button" data-doc-action="pdf">PDF</button>' : ''}
          ${can('invoices.print') ? '<button type="button" class="secondary-button small-button" data-doc-action="image">صورة</button>' : ''}
          ${can('invoices.print') ? '<button type="button" class="secondary-button small-button" data-doc-action="share">مشاركة</button>' : ''}
          ${can('invoices.create') ? '<button type="button" class="secondary-button small-button" data-doc-action="duplicate">نسخ</button>' : ''}
          ${can('invoices.cancel') && status !== 'cancelled' ? '<button type="button" class="secondary-button small-button danger-text" data-doc-action="cancel">إلغاء الفاتورة</button>' : ''}
        </div>
        ${buildInvoiceA4Html(invoice)}
      </div>`,
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelectorAll('[data-doc-action]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const action = btn.dataset.docAction;
          if (action === 'edit') { closeModal(); openInvoiceForm({ invoice }); }
          if (action === 'pay') { closeModal(); openPaymentForInvoice(invoice.id); }
          if (action === 'print') chooseInvoicePrint(invoice.id);
          if (action === 'pdf') {
            btn.disabled = true; btn.textContent = 'جارٍ التصدير...';
            try { await downloadInvoicePdf(invoice); toast('تم تنزيل PDF.'); } catch (err) { toast(err.message, 'error'); }
            btn.disabled = false; btn.textContent = 'PDF';
          }
          if (action === 'image') {
            btn.disabled = true; btn.textContent = 'جارٍ التصدير...';
            try { await downloadInvoiceImage(invoice); toast('تم تنزيل الصورة.'); } catch (err) { toast(err.message, 'error'); }
            btn.disabled = false; btn.textContent = 'صورة';
          }
          if (action === 'share') {
            btn.disabled = true;
            try {
              const result = await shareInvoice(invoice);
              toast(result === 'shared' ? 'تم فتح المشاركة.' : 'تم تنزيل الصورة للمشاركة.');
            } catch (err) { toast(err.message, 'error'); }
            btn.disabled = false;
          }
          if (action === 'duplicate') { closeModal(); duplicateInvoice(invoice.id); }
          if (action === 'cancel') { closeModal(); cancelInvoice(invoice.id); }
        });
      });
    },
  });
  return root;
}

export function duplicateInvoice(invoiceId) {
  const invoice = findById('invoices', invoiceId);
  if (!invoice) { toast('الفاتورة غير موجودة.', 'error'); return; }
  openInvoiceForm({ duplicateOf: { ...invoice, date: today(), id: null } });
}

export function cancelInvoice(invoiceId) {
  const invoice = findById('invoices', invoiceId);
  if (!invoice) { toast('الفاتورة غير موجودة.', 'error'); return; }
  const paid = invoicePaid(invoice.id);
  openModal({
    title: `إلغاء الفاتورة ${invoice.number}`,
    size: 'small',
    submitLabel: 'تأكيد الإلغاء',
    submitClass: 'primary-button danger-button',
    note: paid > 0
      ? `هذه الفاتورة تحتوي على دفعات بقيمة ${money(paid, invoice.currency)}. سيتم تحويل المدفوع إلى رصيد مقدم للعميل، ولن تُحذف حركة النقد.`
      : 'سيتم الاحتفاظ بالفاتورة في السجل مع حالة «ملغاة» وسبب الإلغاء، ولن تُحذف نهائياً.',
    body: `${textareaInput('reason', 'سبب الإلغاء (مطلوب)', { rows: 3, placeholder: 'مثال: خطأ في التسعير / طلب العميل الإلغاء' })}`,
    onSubmit: form => {
      const values = formValues(form);
      const reason = String(values.reason || '').trim();
      if (!reason) throw new Error('سبب الإلغاء مطلوب.');
      update('invoices', invoice.id, {
        cancelledAt: new Date().toISOString(),
        cancelledBy: currentUser()?.username || 'unknown',
        cancellationReason: reason,
        status: 'cancelled',
      }, { auditAction: 'invoice.cancel' });
      toast('تم إلغاء الفاتورة وتسجيل السبب.');
      refreshSoon();
    },
  });
}

registerPage('invoices', renderInvoices);
registerAction('new-invoice', payload => openInvoiceForm(payload || {}));
registerAction('view-invoice', id => viewInvoice(id));
registerAction('edit-invoice', id => openInvoiceForm({ invoice: findById('invoices', id) }));
registerAction('duplicate-invoice', id => duplicateInvoice(id));
registerAction('cancel-invoice', id => cancelInvoice(id));
registerAction('print-invoice', id => chooseInvoicePrint(id));
registerAction('new-payment', () => openPaymentForm());
registerAction('record-payment', payload => {
  if (payload?.invoiceId) openPaymentForInvoice(payload.invoiceId);
  else openPaymentForm({ customerId: payload?.customerId || '' });
});
