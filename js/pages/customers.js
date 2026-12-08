import { CONFIG } from '../config.js';
import {
  getCollection, findById, insert, update, remove, money, moneyBase, multiMoney,
  toBase, balancesBase, customerBalances, customerInvoices, customerPayments,
  invoiceTotal, invoicePaid, invoiceDue, invoiceStatus, invoiceStatusLabel,
  invoiceStatusBadge, totalCustomerDueBase, totalCustomerCreditBase, rateOf,
  walletName, walletTypeLabel,
} from '../core/db.js';
import { can } from '../core/auth.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, badge,
  textButton, iconButton, openModal, closeModal, confirmDialog, formValues,
  textInput, numberInput, textareaInput, dateInput, currencySelect, walletSelect,
  toast, setModalError, refreshSoon, setPage, getSelectedDate,
} from '../ui/layout.js';
import { openPaymentForm, openPaymentForInvoice } from '../ui/payment-form.js';
import { openMessageComposer } from '../core/messaging.js';
import { printHeaderHtml, printWatermarkHtml, openPrintDocument } from '../ui/printing.js';
import { exportTableToExcel, exportHtmlAsPdf } from '../ui/exports.js';
import {
  esc, dateText, today, round, formatNumber, sortByDateDesc, matchSearch,
  debounce, uid, sum,
} from '../core/utils.js';

const filters = { search: '' };

function customerRows() {
  return getCollection('customers')
    .filter(c => !filters.search || matchSearch(`${c.name} ${c.phone || ''} ${c.address || ''} ${c.notes || ''}`, filters.search))
    .map(c => ({ customer: c, balances: customerBalances(c.id) }))
    .sort((a, b) => b.balances.netBase - a.balances.netBase || a.customer.name.localeCompare(b.customer.name, 'ar'));
}

function statsHtml(rows) {
  const due = rows.reduce((total, row) => total + row.balances.dueBase, 0);
  const credit = rows.reduce((total, row) => total + row.balances.creditBase, 0);
  return `
    ${statCard('عدد العملاء', formatNumber(rows.length, 0), '◷', '#ee1c27', 'العملاء النشطون')}
    ${statCard('إجمالي المستحق على العملاء', moneyBase(due), '↙', '#b94d41', 'ذمم مدينة غير محصّلة')}
    ${statCard('أرصدة مقدمة للعملاء', moneyBase(credit), '↗', '#417b59', 'دفعات زائدة / أرصدة دائنة')}
    ${statCard('الصافي', moneyBase(due - credit), '⇄', due - credit >= 0 ? '#4e7185' : '#417b59', 'مستحق − أرصدة مقدمة')}`;
}

function rowHtml({ customer, balances }) {
  const actions = [];
  if (can('customers.view')) actions.push(iconButton('customer-statement', 'كشف حساب', '▤', { id: customer.id }));
  if (can('payments.create')) actions.push(iconButton('customer-payment', 'تسجيل تحصيل', '＋', { id: customer.id }));
  actions.push(iconButton('message-customer', 'رسالة SMS / واتساب', '✆', { id: customer.id }));
  if (can('customers.manage')) actions.push(iconButton('edit-customer', 'تعديل', '✎', { id: customer.id }));
  if (can('customers.manage')) actions.push(iconButton('delete-customer', 'أرشفة', '×', { id: customer.id }));
  return `<tr>
    <td><strong>${esc(customer.name)}</strong>${customer.address ? `<span class="cell-sub">${esc(customer.address)}</span>` : ''}</td>
    <td>${esc(customer.phone || '—')}</td>
    <td><strong class="${balances.dueBase > 0 ? 'negative' : 'positive'}">${multiMoney(balances.due)}</strong><span class="cell-sub">${moneyBase(balances.dueBase)}</span></td>
    <td>${multiMoney(balances.credit)}</td>
    <td><strong class="${balances.netBase > 0 ? 'negative' : 'positive'}">${moneyBase(balances.netBase)}</strong></td>
    <td class="table-actions"><div class="row-actions">${actions.join('')}</div></td>
  </tr>`;
}

function renderCustomers(section) {
  const rows = customerRows();
  section.innerHTML = `
    ${pageToolbar('العملاء والتحصيلات', 'ملفات العملاء، الذمم المدينة، الدفعات المقدمة وكشوف الحساب.', `<div class="flex-row">
      ${can('payments.create') ? '<button class="secondary-button" type="button" data-toolbar-receipt>＋ سند قبض</button>' : ''}
      ${can('payments.create') ? '<button class="secondary-button" type="button" data-toolbar-payment>＋ تسديد عميل</button>' : ''}
      <button class="secondary-button" type="button" data-toolbar-payout>＋ سند صرف</button>
      <button class="secondary-button" type="button" data-export-customers>تصدير Excel</button>
      ${can('customers.manage') ? '<button class="primary-button" type="button" data-new-customer>＋ عميل جديد</button>' : ''}
    </div>`)}
    <div class="stats-grid compact" id="customers-stats">${statsHtml(rows)}</div>
    <div class="panel table-panel">
      <div class="table-tools">
        <input id="customers-search" class="search-input" placeholder="ابحث بالاسم أو الهاتف أو العنوان" value="${esc(filters.search)}">
        <span class="muted">${rows.length} عميل</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>العميل</th><th>الهاتف</th><th>المستحق</th><th>رصيد مقدم</th><th>الصافي</th><th></th></tr></thead>
          <tbody id="customers-body">${rows.length ? rows.map(rowHtml).join('') : emptyRow(6, 'لا يوجد عملاء بعد. أضف أول عميل لبدء الفواتير.')}</tbody>
        </table>
      </div>
    </div>`;
  bindCustomers(section);
}

function bindCustomers(section) {
  section.querySelector('[data-new-customer]')?.addEventListener('click', () => openCustomerForm());
  section.querySelector('[data-toolbar-payment]')?.addEventListener('click', () => openPaymentForm());
  section.querySelector('[data-toolbar-receipt]')?.addEventListener('click', () => openPaymentForm());
  section.querySelector('[data-toolbar-payout]')?.addEventListener('click', () => {
    toast('سند الصرف للعميل يُسجل كمصروف من صفحة المصروفات (اختر بند «سند صرف عميل»).');
    setPage('expenses');
  });
  section.querySelector('[data-export-customers]')?.addEventListener('click', async () => {
    const rows = customerRows();
    try {
      await exportTableToExcel({
        filename: 'كشف-العملاء.xlsx', title: 'كشف العملاء والأرصدة', sheetName: 'العملاء',
        headers: ['العميل', 'الهاتف', 'العنوان', 'المستحق', 'رصيد مقدم', 'الصافي بالريال'],
        rows: rows.map(({ customer, balances }) => [
          customer.name, customer.phone || '', customer.address || '',
          multiMoney(balances.due), multiMoney(balances.credit), moneyBase(balances.netBase),
        ]),
        totals: [{ label: 'إجمالي المستحق', value: moneyBase(rows.reduce((t, r) => t + r.balances.dueBase, 0)) }],
      });
      toast('تم تصدير كشف العملاء.');
    } catch (err) { toast(err.message, 'error'); }
  });
  section.querySelector('#customers-search')?.addEventListener('input', debounce(event => {
    filters.search = event.target.value;
    renderCustomers(section);
  }, 180));
  section.querySelector('#customers-body')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'customer-statement') openCustomerStatement(id);
    if (btn.dataset.action === 'customer-payment') openPaymentForm({ customerId: id });
    if (btn.dataset.action === 'message-customer') {
      const customer = findById('customers', id);
      if (customer) {
        const balances = customerBalances(id);
        const openInvoices = customerInvoices(id).filter(inv => !inv.cancelledAt && invoiceDue(inv) > 0.005);
        const hasDue = balances.dueBase > 0.005;
        const hasCredit = balances.creditBase > 0.005;
        const kind = !hasDue && hasCredit ? 'customerCredit' : (hasDue ? 'customerDue' : 'welcome');
        const paidTotal = {
          YER: balances.paid.YER + balances.credit.YER,
          SAR: balances.paid.SAR + balances.credit.SAR,
          USD: balances.paid.USD + balances.credit.USD,
        };
        const variants = [];
        if (hasDue) variants.push(['customerDue', 'كشف حساب — عليك']);
        if (hasCredit) variants.push(['customerCredit', 'كشف حساب — لك']);
        openMessageComposer({
          kind,
          phone: customer.phone,
          name: customer.name,
          amount: multiMoney(hasDue ? balances.due : balances.credit),
          balance: multiMoney(hasDue ? balances.due : balances.credit),
          total: multiMoney(balances.sales),
          paid: multiMoney(paidTotal),
          date: dateText(today()),
          openInvoices: openInvoices.length
            ? `${openInvoices.length} (${openInvoices.slice(0, 6).map(inv => inv.number).join('، ')})`
            : 'لا توجد فواتير مفتوحة',
          variants: variants.length > 1 ? variants : null,
          alternates: {
            customerDue: { amount: multiMoney(balances.due), balance: multiMoney(balances.due) },
            customerCredit: { amount: multiMoney(balances.credit), balance: multiMoney(balances.credit) },
          },
          context: { customerId: id },
        });
      }
    }
    if (btn.dataset.action === 'edit-customer') openCustomerForm(findById('customers', id));
    if (btn.dataset.action === 'delete-customer') archiveCustomer(id);
  });
}

export function openCustomerForm(customer = null) {
  const isEdit = Boolean(customer);
  openModal({
    title: isEdit ? `تعديل العميل: ${customer.name}` : 'عميل جديد',
    size: 'wide',
    submitLabel: isEdit ? 'حفظ التعديل' : 'إضافة العميل',
    note: 'يمكن إدخال رصيد افتتاحي بالعملات الثلاث. الرصيد الافتتاحي يمثل ذمة سابقة على العميل.',
    body: `
      <div class="inline-fields wide">
        ${textInput('name', 'اسم العميل', { value: customer?.name || '', required: true, placeholder: 'الاسم الكامل' })}
        ${textInput('phone', 'رقم الهاتف', { value: customer?.phone || '', placeholder: '7xxxxxxxx' })}
        ${textInput('address', 'العنوان', { value: customer?.address || '' })}
        ${textInput('taxNumber', 'الرقم الضريبي (اختياري)', { value: customer?.taxNumber || '' })}
      </div>
      <div class="form-section-title">الرصيد الافتتاحي (ذمة سابقة على العميل)</div>
      <div class="inline-fields wide">
        ${numberInput('openingYER', 'ريال يمني', { value: customer?.openingBalances?.YER || 0, min: '0' })}
        ${numberInput('openingSAR', 'ريال سعودي', { value: customer?.openingBalances?.SAR || 0, min: '0' })}
        ${numberInput('openingUSD', 'دولار أمريكي', { value: customer?.openingBalances?.USD || 0, min: '0' })}
      </div>
      ${textareaInput('notes', 'ملاحظات', { value: customer?.notes || '', rows: 2 })}
      <label class="checkbox-field wide"><input type="checkbox" name="active" ${customer?.active === false ? '' : 'checked'}> عميل نشط</label>`,
    onSubmit: form => {
      const values = formValues(form);
      const name = String(values.name || '').trim();
      if (!name) throw new Error('اسم العميل مطلوب.');
      const record = {
        name,
        phone: String(values.phone || '').trim(),
        address: String(values.address || '').trim(),
        taxNumber: String(values.taxNumber || '').trim(),
        notes: String(values.notes || '').trim(),
        active: Boolean(values.active),
        openingBalances: {
          YER: round(Number(values.openingYER) || 0, 2),
          SAR: round(Number(values.openingSAR) || 0, 2),
          USD: round(Number(values.openingUSD) || 0, 2),
        },
      };
      if (isEdit) {
        update('customers', customer.id, record, { auditAction: 'customer.update' });
        toast('تم حفظ بيانات العميل.');
      } else {
        insert('customers', { ...record, auditDetails: 'إضافة عميل' }, { auditAction: 'customer.create' });
        toast('تمت إضافة العميل.');
      }
      refreshSoon();
    },
  });
}

function archiveCustomer(customerId) {
  const customer = findById('customers', customerId);
  if (!customer) return;
  const balances = customerBalances(customerId);
  const hasOpen = balances.dueBase > 0.005;
  confirmDialog({
    title: `أرشفة العميل ${customer.name}`,
    message: `سيتم إخفاء العميل من القوائم مع الاحتفاظ بكل فواتيره ودفعاته.${hasOpen ? `<br><strong>تنبيه:</strong> لا يزال عليه مستحق بقيمة ${moneyBase(balances.dueBase)}.` : ''}`,
    confirmLabel: 'أرشفة',
    danger: true,
    onConfirm: () => {
      update('customers', customerId, { active: false }, { auditAction: 'customer.archive' });
      remove('customers', customerId, { auditAction: 'customer.archive' });
      toast('تمت أرشفة العميل.');
      refreshSoon();
    },
  });
}

function statementRows(customerId) {
  const invoices = customerInvoices(customerId).map(inv => ({
    date: inv.date,
    type: 'فاتورة',
    ref: inv.number,
    desc: `${inv.customerName || ''} — ${(inv.items || []).map(i => i.name).join('، ') || 'خدمة'}`,
    debit: invoiceTotal(inv),
    credit: 0,
    currency: inv.currency || 'YER',
    status: invoiceStatusLabel(invoiceStatus(inv)),
    cancelled: Boolean(inv.cancelledAt),
    id: inv.id,
    kind: 'invoice',
  }));
  const payments = customerPayments(customerId).map(p => ({
    date: p.date,
    type: 'تحصيل',
    ref: p.walletName || walletName(p.walletId),
    desc: p.note || 'دفعة عميل',
    debit: 0,
    credit: Number(p.amount) || 0,
    currency: p.currency || 'YER',
    status: Number(p.unallocated) ? `مقدم ${money(p.unallocated, p.currency)}` : 'موزعة',
    cancelled: false,
    id: p.id,
    kind: 'payment',
  }));
  return [...invoices, ...payments].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

export function buildCustomerStatementHtml(customerId, { forPrint = false } = {}) {
  const customer = findById('customers', customerId);
  if (!customer) throw new Error('العميل غير موجود.');
  const balances = customerBalances(customerId);
  const rows = statementRows(customerId);
  const center = CONFIG;
  const showActions = !forPrint && can('payments.edit');
  return `
    <div class="print-doc">
      ${forPrint ? printWatermarkHtml() : ''}
      ${forPrint ? printHeaderHtml({ title: 'كشف حساب عميل', subtitle: customer.name }) : ''}
      <div class="statement-summary">
        <div><span>الرصيد الافتتاحي</span><strong>${esc(multiMoney(balances.opening))}</strong></div>
        <div><span>إجمالي المبيعات</span><strong>${esc(multiMoney(balances.sales))}</strong></div>
        <div><span>إجمالي المحصّل</span><strong>${esc(multiMoney(balances.paid))}</strong></div>
        <div><span>المستحق الحالي</span><strong>${esc(multiMoney(balances.due))}</strong></div>
      </div>
      <table class="print-table">
        <thead><tr><th>التاريخ</th><th>النوع</th><th>المرجع</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الحالة</th>${showActions ? '<th>إجراءات</th>' : ''}</tr></thead>
        <tbody>
          ${rows.length ? rows.map(row => `
            <tr>
              <td>${esc(dateText(row.date))}</td>
              <td>${esc(row.type)}</td>
              <td>${esc(row.ref || '—')}</td>
              <td>${esc(row.desc || '—')}</td>
              <td>${row.debit ? esc(money(row.debit, row.currency)) : '—'}</td>
              <td>${row.credit ? esc(money(row.credit, row.currency)) : '—'}</td>
              <td>${esc(row.status || '')}</td>
              ${showActions ? `<td>${row.kind === 'payment' ? `<button type="button" class="icon-button" title="تعديل التحصيل" data-edit-payment="${esc(row.id)}">✎</button>` : '—'}</td>` : ''}
            </tr>`).join('') : `<tr><td colspan="${showActions ? 8 : 7}" class="text-center muted">لا توجد حركات مسجلة</td></tr>`}
        </tbody>
      </table>
      <div class="print-footer">
        <span>${esc(center.APP_NAME)} — ${esc(customer.name)}${customer.phone ? ` — ${esc(customer.phone)}` : ''}</span>
        <span>تاريخ الإصدار: ${esc(dateText(today()))}</span>
      </div>
    </div>`;
}

export function openCustomerStatement(customerId) {
  const customer = findById('customers', customerId);
  if (!customer) { toast('العميل غير موجود.', 'error'); return; }
  const balances = customerBalances(customerId);
  const html = buildCustomerStatementHtml(customerId, { forPrint: false });
  openModal({
    title: `كشف حساب: ${customer.name}`,
    size: 'xwide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `
      <div class="wide">
        <div class="flex-row" style="margin-bottom:10px">
          ${can('payments.create') ? '<button type="button" class="secondary-button small-button" data-stmt="pay">تسجيل تحصيل</button>' : ''}
          <button type="button" class="secondary-button small-button" data-stmt="print">طباعة</button>
          <button type="button" class="secondary-button small-button" data-stmt="pdf">PDF</button>
          <button type="button" class="secondary-button small-button" data-stmt="excel">Excel</button>
          ${can('customers.manage') ? '<button type="button" class="secondary-button small-button" data-stmt="edit">تعديل البيانات</button>' : ''}
        </div>
        <div class="statement-doc">${html}</div>
      </div>`,
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelectorAll('[data-edit-payment]').forEach(btn => {
        btn.addEventListener('click', () => {
          const payment = findById('payments', btn.dataset.editPayment);
          if (!payment) return;
          closeModal();
          openPaymentForm({ payment });
        });
      });
      modalRoot.querySelectorAll('[data-stmt]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const action = btn.dataset.stmt;
          try {
            if (action === 'pay') { closeModal(); openPaymentForm({ customerId }); return; }
            if (action === 'edit') { closeModal(); openCustomerForm(customer); return; }
            if (action === 'print') {
              openPrintDocument(buildCustomerStatementHtml(customerId, { forPrint: true }), { title: `كشف حساب ${customer.name}` });
              return;
            }
            if (action === 'pdf') {
              btn.disabled = true;
              await exportHtmlAsPdf(buildCustomerStatementHtml(customerId, { forPrint: true }), { filename: `كشف-حساب-${customer.name}.pdf` });
              toast('تم تنزيل كشف الحساب PDF.');
              btn.disabled = false;
              return;
            }
            if (action === 'excel') {
              const rows = statementRows(customerId).map(row => [
                row.date, row.type, row.ref || '', row.desc || '', row.debit || 0, row.credit || 0, row.currency, row.status || '',
              ]);
              await exportTableToExcel({
                filename: `كشف-حساب-${customer.name}.xlsx`,
                title: 'كشف حساب عميل',
                subtitle: `العميل: ${customer.name}${customer.phone ? ` — ${customer.phone}` : ''}`,
                headers: ['التاريخ', 'النوع', 'المرجع', 'البيان', 'مدين', 'دائن', 'العملة', 'الحالة'],
                rows,
                totals: [
                  { label: 'إجمالي المستحق', value: balances.dueBase },
                  { label: 'رصيد مقدم', value: balances.creditBase },
                ],
                sheetName: 'كشف الحساب',
              });
              toast('تم تنزيل كشف الحساب Excel.');
            }
          } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
        });
      });
    },
  });
}

registerPage('customers', renderCustomers);
registerAction('new-customer', () => openCustomerForm());
registerAction('edit-customer', id => openCustomerForm(findById('customers', id)));
registerAction('view-customer', id => openCustomerStatement(id));
registerAction('customer-statement', id => openCustomerStatement(id));
registerAction('customer-payment', id => openPaymentForm({ customerId: id }));
registerAction('edit-payment', id => openPaymentForm({ payment: findById('payments', id) }));
