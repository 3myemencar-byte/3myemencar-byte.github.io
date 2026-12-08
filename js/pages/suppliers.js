import { CONFIG } from '../config.js';
import {
  getCollection, findById, insert, update, remove, money, moneyBase, multiMoney,
  toBase, balancesBase, supplierBalances, supplierExpenses, supplierPayments,
  expenseDue, expensePaidBySupplierPayments, totalSupplierDueBase, rateOf,
  walletName, openExpensesForSupplier, assertWalletFunds,
} from '../core/db.js';
import { can } from '../core/auth.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, iconButton,
  openModal, closeModal, confirmDialog, formValues, textInput, numberInput,
  textareaInput, dateInput, currencySelect, walletSelect, toast, refreshSoon,
  supplierSelect, comboInput, voucherNoteOptions, voucherTypeOptions,
} from '../ui/layout.js';
import { printHeaderHtml, printWatermarkHtml, openPrintDocument } from '../ui/printing.js';
import { exportTableToExcel, exportHtmlAsPdf } from '../ui/exports.js';
import { openMessageComposer } from '../core/messaging.js';
import { openExpenseForm } from './expenses.js';
import {
  esc, dateText, today, round, formatNumber, matchSearch, debounce, num,
} from '../core/utils.js';

const filters = { search: '' };

function supplierRows() {
  return getCollection('suppliers')
    .filter(s => !filters.search || matchSearch(`${s.name} ${s.phone || ''} ${s.address || ''} ${s.notes || ''}`, filters.search))
    .map(s => ({ supplier: s, balances: supplierBalances(s.id) }))
    .sort((a, b) => b.balances.dueBase - a.balances.dueBase || a.supplier.name.localeCompare(b.supplier.name, 'ar'));
}

function statsHtml(rows) {
  const due = rows.reduce((total, row) => total + row.balances.dueBase, 0);
  const purchases = rows.reduce((total, row) => total + balancesBase(row.balances.purchases), 0);
  const paid = rows.reduce((total, row) => total + balancesBase(row.balances.paid), 0);
  return `
    ${statCard('عدد الموردين', formatNumber(rows.length, 0), '⇄', '#ee1c27', 'الموردون النشطون')}
    ${statCard('إجمالي المشتريات', moneyBase(purchases), '◈', '#4e7185', 'شامل الآجل والمدفوع')}
    ${statCard('المسدّد للموردين', moneyBase(paid), '↙', '#417b59', 'دفعات ومشتريات نقدية')}
    ${statCard('إجمالي المستحق للموردين', moneyBase(due), '↗', '#b94d41', 'ذمم دائنة غير مسددة')}`;
}

function rowHtml({ supplier, balances }) {
  const actions = [];
  if (can('suppliers.view')) actions.push(iconButton('supplier-statement', 'كشف حساب', '▤', { id: supplier.id }));
  if (can('suppliers.manage')) actions.push(iconButton('supplier-payment', 'سداد مورد', '＋', { id: supplier.id }));
  actions.push(iconButton('message-supplier', 'رسالة SMS / واتساب', '✆', { id: supplier.id }));
  if (can('suppliers.manage')) actions.push(iconButton('edit-supplier', 'تعديل', '✎', { id: supplier.id }));
  if (can('suppliers.manage')) actions.push(iconButton('delete-supplier', 'أرشفة', '×', { id: supplier.id }));
  return `<tr>
    <td><strong>${esc(supplier.name)}</strong>${supplier.address ? `<span class="cell-sub">${esc(supplier.address)}</span>` : ''}</td>
    <td>${esc(supplier.phone || '—')}</td>
    <td>${esc(multiMoney(balances.purchases))}</td>
    <td>${esc(multiMoney(balances.paid))}</td>
    <td><strong class="${balances.dueBase > 0 ? 'negative' : 'positive'}">${esc(multiMoney(balances.due))}</strong><span class="cell-sub">${moneyBase(balances.dueBase)}</span></td>
    <td class="table-actions"><div class="row-actions">${actions.join('')}</div></td>
  </tr>`;
}

function renderSuppliers(section) {
  const rows = supplierRows();
  section.innerHTML = `
    ${pageToolbar('الموردون والمشتريات', 'دليل الموردين، الذمم الدائنة، سداد المشتريات الآجلة وكشوف الحساب.', `<div class="flex-row">
      ${can('expenses.manage') ? '<button class="secondary-button" type="button" data-toolbar-purchase>＋ فاتورة شراء</button>' : ''}
      ${can('suppliers.manage') ? '<button class="secondary-button" type="button" data-toolbar-supplier-payment>＋ سند صرف / سداد</button>' : ''}
      <button class="secondary-button" type="button" data-toolbar-receipt>＋ سند قبض</button>
      <button class="secondary-button" type="button" data-export-suppliers>تصدير Excel</button>
      ${can('suppliers.manage') ? '<button class="primary-button" type="button" data-new-supplier>＋ مورد جديد</button>' : ''}
    </div>`)}
    <div class="stats-grid compact" id="suppliers-stats">${statsHtml(rows)}</div>
    <div class="panel table-panel">
      <div class="table-tools">
        <input id="suppliers-search" class="search-input" placeholder="ابحث بالاسم أو الهاتف" value="${esc(filters.search)}">
        <span class="muted">${rows.length} مورد</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>المورد</th><th>الهاتف</th><th>المشتريات</th><th>المسدّد</th><th>المستحق</th><th></th></tr></thead>
          <tbody id="suppliers-body">${rows.length ? rows.map(rowHtml).join('') : emptyRow(6, 'لا يوجد موردون بعد. أضف أول مورد لتسجيل المشتريات الآجلة.')}</tbody>
        </table>
      </div>
    </div>`;
  bindSuppliers(section);
}

function bindSuppliers(section) {
  section.querySelector('[data-new-supplier]')?.addEventListener('click', () => openSupplierForm());
  section.querySelector('[data-toolbar-purchase]')?.addEventListener('click', () => openExpenseForm(null, { purchase: true }));
  section.querySelector('[data-toolbar-supplier-payment]')?.addEventListener('click', () => openSupplierPaymentForm());
  section.querySelector('[data-toolbar-receipt]')?.addEventListener('click', () => {
    toast('سند القبض من المورد (مرتجع/دفعة مقدمة) يُسجل كمصروف سالب أو تسوية من كشف المورد.');
    openSupplierPaymentForm();
  });
  section.querySelector('[data-export-suppliers]')?.addEventListener('click', async () => {
    const rows = supplierRows();
    try {
      await exportTableToExcel({
        filename: 'كشف-الموردين.xlsx', title: 'كشف الموردين والأرصدة', sheetName: 'الموردون',
        headers: ['المورد', 'الهاتف', 'المشتريات', 'المسدّد', 'المستحق', 'المستحق بالريال'],
        rows: rows.map(({ supplier, balances }) => [
          supplier.name, supplier.phone || '', multiMoney(balances.purchases),
          multiMoney(balances.paid), multiMoney(balances.due), moneyBase(balances.dueBase),
        ]),
        totals: [{ label: 'إجمالي المستحق', value: moneyBase(rows.reduce((t, r) => t + r.balances.dueBase, 0)) }],
      });
      toast('تم تصدير كشف الموردين.');
    } catch (err) { toast(err.message, 'error'); }
  });
  section.querySelector('#suppliers-search')?.addEventListener('input', debounce(event => {
    filters.search = event.target.value;
    renderSuppliers(section);
  }, 180));
  section.querySelector('#suppliers-body')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'supplier-statement') openSupplierStatement(id);
    if (btn.dataset.action === 'supplier-payment') openSupplierPaymentForm({ supplierId: id });
    if (btn.dataset.action === 'message-supplier') {
      const supplier = findById('suppliers', id);
      if (supplier) {
        const balances = supplierBalances(id);
        openMessageComposer({
          kind: 'supplierStatement',
          phone: supplier.phone,
          name: supplier.name,
          amount: multiMoney(balances.due),
          balance: multiMoney(balances.due),
          total: multiMoney(balances.purchases),
          paid: multiMoney(balances.paid),
          date: dateText(today()),
          context: { supplierId: id },
        });
      }
    }
    if (btn.dataset.action === 'edit-supplier') openSupplierForm(findById('suppliers', id));
    if (btn.dataset.action === 'delete-supplier') archiveSupplier(id);
  });
}

export function openSupplierForm(supplier = null) {
  const isEdit = Boolean(supplier);
  openModal({
    title: isEdit ? `تعديل المورد: ${supplier.name}` : 'مورد جديد',
    size: 'wide',
    submitLabel: isEdit ? 'حفظ التعديل' : 'إضافة المورد',
    note: 'الرصيد الافتتاحي يمثل مبلغاً مستحقاً لهذا المورد قبل بدء استخدام النظام.',
    body: `
      <div class="inline-fields wide">
        ${textInput('name', 'اسم المورد', { value: supplier?.name || '', required: true })}
        ${textInput('phone', 'رقم الهاتف', { value: supplier?.phone || '' })}
        ${textInput('address', 'العنوان', { value: supplier?.address || '' })}
        ${textInput('contactName', 'اسم جهة الاتصال', { value: supplier?.contactName || '' })}
      </div>
      <div class="form-section-title">الرصيد الافتتاحي (مستحق للمورد)</div>
      <div class="inline-fields wide">
        ${numberInput('openingYER', 'ريال يمني', { value: supplier?.openingBalances?.YER || 0, min: '0' })}
        ${numberInput('openingSAR', 'ريال سعودي', { value: supplier?.openingBalances?.SAR || 0, min: '0' })}
        ${numberInput('openingUSD', 'دولار أمريكي', { value: supplier?.openingBalances?.USD || 0, min: '0' })}
      </div>
      ${textareaInput('notes', 'ملاحظات', { value: supplier?.notes || '', rows: 2 })}
      <label class="checkbox-field wide"><input type="checkbox" name="active" ${supplier?.active === false ? '' : 'checked'}> مورد نشط</label>`,
    onSubmit: form => {
      const values = formValues(form);
      const name = String(values.name || '').trim();
      if (!name) throw new Error('اسم المورد مطلوب.');
      const record = {
        name,
        phone: String(values.phone || '').trim(),
        address: String(values.address || '').trim(),
        contactName: String(values.contactName || '').trim(),
        notes: String(values.notes || '').trim(),
        active: Boolean(values.active),
        openingBalances: {
          YER: round(Number(values.openingYER) || 0, 2),
          SAR: round(Number(values.openingSAR) || 0, 2),
          USD: round(Number(values.openingUSD) || 0, 2),
        },
      };
      if (isEdit) {
        update('suppliers', supplier.id, record, { auditAction: 'supplier.update' });
        toast('تم حفظ بيانات المورد.');
      } else {
        insert('suppliers', { ...record, auditDetails: 'إضافة مورد' }, { auditAction: 'supplier.create' });
        toast('تمت إضافة المورد.');
      }
      refreshSoon();
    },
  });
}

function archiveSupplier(supplierId) {
  const supplier = findById('suppliers', supplierId);
  if (!supplier) return;
  const balances = supplierBalances(supplierId);
  confirmDialog({
    title: `أرشفة المورد ${supplier.name}`,
    message: `سيتم إخفاء المورد من القوائم مع الاحتفاظ بمشترياته ودفعاته.${balances.dueBase > 0.005 ? `<br><strong>تنبيه:</strong> ما زال مستحقاً له ${moneyBase(balances.dueBase)}.` : ''}`,
    confirmLabel: 'أرشفة',
    danger: true,
    onConfirm: () => {
      update('suppliers', supplierId, { active: false }, { auditAction: 'supplier.archive' });
      remove('suppliers', supplierId, { auditAction: 'supplier.archive' });
      toast('تمت أرشفة المورد.');
      refreshSoon();
    },
  });
}

/* ─────────────── Supplier payment ─────────────── */

function openAllocationsFor(supplierId, payment = null) {
  const map = new Map();
  for (const entry of openExpensesForSupplier(supplierId)) map.set(entry.expense.id, entry);
  if (payment) {
    for (const allocation of payment.allocations || []) {
      const expense = findById('expenses', allocation.expenseId);
      if (!expense || map.has(expense.id)) continue;
      map.set(expense.id, { expense, due: expenseDue(expense) + Number(allocation.amount || 0) });
    }
  }
  return [...map.values()].sort((a, b) => String(a.expense.date).localeCompare(String(b.expense.date)));
}

function renderAllocations(form, payment = null) {
  const host = form.querySelector('#supplier-allocations');
  if (!host) return;
  const supplierId = form.elements.supplierId?.value;
  const open = openAllocationsFor(supplierId, payment);
  if (!open.length) {
    host.innerHTML = '<div class="empty-state">لا توجد مشتريات آجلة مفتوحة لهذا المورد. يمكن تسجيل دفعة مقدمة أو سداد عام.</div>';
    return;
  }
  host.innerHTML = `
    <table>
      <thead><tr><th>المصروف / الفاتورة</th><th>التاريخ</th><th>المتبقي</th><th>مبلغ السداد</th></tr></thead>
      <tbody>
        ${open.map(entry => `
          <tr>
            <td><strong>${esc(entry.expense.item || 'مصروف')}</strong><span class="cell-sub">${esc(entry.expense.categoryName || '')}</span></td>
            <td>${esc(dateText(entry.expense.date))}</td>
            <td>${esc(money(entry.due, entry.expense.currency))}</td>
            <td><input type="number" min="0" step="any" data-supplier-allocation="${esc(entry.expense.id)}" value="0" aria-label="سداد ${esc(entry.expense.item || '')}"></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  host.querySelectorAll('[data-supplier-allocation]').forEach(input => input.addEventListener('input', () => recalc(form)));
}

function recalc(form) {
  const amount = Number(form.elements.amount?.value || 0);
  const currency = form.elements.currency?.value || 'YER';
  const rate = Number(form.elements.exchangeRate?.value || rateOf(currency));
  let allocated = 0;
  form.querySelectorAll('[data-supplier-allocation]').forEach(input => {
    const expense = findById('expenses', input.dataset.supplierAllocation);
    const expenseRate = Number(expense?.exchangeRate) || rateOf(expense?.currency || 'YER');
    allocated += Number(input.value || 0) * expenseRate / (rate || 1);
  });
  const box = form.querySelector('#supplier-payment-summary');
  if (!box) return;
  box.innerHTML = `
    <div class="flex-between"><span>مبلغ السداد</span><strong>${esc(money(amount, currency))}</strong></div>
    <div class="flex-between"><span>الموزع على المشتريات</span><strong>${esc(money(allocated, currency))}</strong></div>
    <div class="flex-between"><span>غير الموزع</span><strong>${esc(money(Math.max(0, amount - allocated), currency))}</strong></div>
    ${allocated > amount + 0.01 ? '<div style="color:#ad5548;margin-top:3px">التوزيع يتجاوز مبلغ السداد.</div>' : ''}`;
}

function autoAllocate(form, payment = null) {
  const supplierId = form.elements.supplierId?.value;
  const open = openAllocationsFor(supplierId, payment);
  const amount = Number(form.elements.amount?.value || 0);
  const currency = form.elements.currency?.value || 'YER';
  const rate = Number(form.elements.exchangeRate?.value || rateOf(currency));
  let remaining = amount;
  for (const entry of open) {
    const input = form.querySelector(`[data-supplier-allocation="${entry.expense.id}"]`);
    if (!input) continue;
    const expenseRate = Number(entry.expense.exchangeRate) || rateOf(entry.expense.currency || 'YER');
    const maxInPayment = remaining * rate / expenseRate;
    const value = round(Math.min(entry.due, maxInPayment), 2);
    input.value = value > 0 ? value : '';
    remaining = round(remaining - value * expenseRate / rate, 4);
  }
  recalc(form);
}

export function openSupplierPaymentForm({ supplierId = '', payment = null, onSaved = null } = {}) {
  const suppliers = getCollection('suppliers');
  if (!suppliers.length) { toast('أضف مورداً أولاً.', 'error'); return; }
  const initialSupplier = payment?.supplierId || supplierId || suppliers[0].id;
  const initialCurrency = payment?.currency || 'YER';
  const initialWallet = payment?.walletId || getCollection('wallets').find(w => w.type === 'cashbox')?.id || '';
  const noteOptions = voucherNoteOptions('supplier');
  const existingNote = String(payment?.note || '').trim();
  if (existingNote && !noteOptions.some(([value]) => value === existingNote)) noteOptions.push([existingNote, existingNote]);
  const typeList = voucherTypeOptions('supplier');
  const initialType = payment?.voucherType || typeList[0]?.[0] || 'سداد نقدي';
  const { form } = openModal({
    title: payment ? 'تعديل سداد المورد' : 'سداد مورد',
    size: 'wide',
    submitLabel: payment ? 'حفظ التعديل' : 'حفظ السداد',
    note: 'يتم ربط السداد بالمشتريات الآجلة المفتوحة. لا يمكن سداد أكثر من إجمالي المستحق للمورد.',
    body: `
      <div class="inline-fields wide">
        ${dateInput('date', 'التاريخ', { value: payment?.date || today() })}
        ${comboInput('supplierId', 'المورد', suppliers.map(s => [s.id, `${s.name}${s.phone ? ` — ${s.phone}` : ''}`]), { value: initialSupplier, required: true, placeholder: 'ابحث بالاسم أو الهاتف' })}
        ${selectInput('voucherType', 'نوع السند', typeList, { value: initialType, required: true })}
        ${numberInput('amount', 'المبلغ المسدّد', { value: payment?.amount || '', required: true, min: '0.01' })}
        ${currencySelect('currency', 'العملة', { value: initialCurrency })}
        ${numberInput('exchangeRate', 'سعر الصرف مقابل الريال', { value: payment?.exchangeRate || rateOf(initialCurrency), required: true, min: '0.0001' })}
        ${walletSelect('walletId', 'الخزنة / المحفظة', { value: initialWallet, required: true })}
        ${comboInput('note', 'البيان الجاهز', noteOptions, { value: existingNote, placeholder: 'ابحث أو اكتب البيان' })}
      </div>
      <div class="wide">
        <label class="checkbox-field"><input type="checkbox" name="autoAllocate" checked> توزيع تلقائي على أقدم المشتريات المفتوحة</label>
        <div class="payment-allocation-table" id="supplier-allocations"></div>
        <div class="credit-box" id="supplier-payment-summary"></div>
      </div>`,
    onMount: formEl => {
      const rerender = () => renderAllocations(formEl, payment);
      formEl.elements.supplierId?.addEventListener('change', () => { rerender(); autoAllocate(formEl, payment); });
      formEl.elements.amount?.addEventListener('input', () => {
        if (formEl.elements.autoAllocate?.checked) autoAllocate(formEl, payment);
        else recalc(formEl);
      });
      formEl.elements.currency?.addEventListener('change', () => {
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
        rerender();
        autoAllocate(formEl, payment);
      });
      formEl.elements.exchangeRate?.addEventListener('input', () => recalc(formEl));
      formEl.elements.autoAllocate?.addEventListener('change', () => {
        if (formEl.elements.autoAllocate.checked) autoAllocate(formEl, payment);
      });
      rerender();
      if (payment?.amount) autoAllocate(formEl, payment);
      else recalc(formEl);
    },
    onSubmit: formEl => {
      const values = formValues(formEl);
      const supplier = findById('suppliers', values.supplierId);
      if (!supplier) throw new Error('اختر مورداً صالحاً.');
      const amount = Number(values.amount);
      if (!(amount > 0)) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new Error('التاريخ غير صالح.');
      if (!values.walletId) throw new Error('اختر الخزنة أو المحفظة.');
      const rate = Number(values.exchangeRate);
      if (!(rate > 0)) throw new Error('سعر الصرف غير صالح.');
      const currency = values.currency || 'YER';
      const addBack = payment && payment.walletId === values.walletId
        && (payment.currency || 'YER') === currency ? num(payment.amount) : 0;
      assertWalletFunds(values.walletId, currency, amount, { addBack });
      const open = openAllocationsFor(supplier.id, payment);
      const allocations = [];
      let allocatedInPayment = 0;
      for (const entry of open) {
        const input = formEl.querySelector(`[data-supplier-allocation="${entry.expense.id}"]`);
        const value = Number(input?.value || 0);
        if (!(value > 0)) continue;
        if (value > entry.due + 0.01) {
          throw new Error(`مبلغ السداد للمصروف «${entry.expense.item || ''}» يتجاوز المتبقي (${money(entry.due, entry.expense.currency)}).`);
        }
        const expenseRate = Number(entry.expense.exchangeRate) || rateOf(entry.expense.currency || 'YER');
        allocations.push({
          expenseId: entry.expense.id,
          expenseCurrency: entry.expense.currency || 'YER',
          exchangeRate: expenseRate,
          amount: round(value, 2),
        });
        allocatedInPayment += value * expenseRate / rate;
      }
      if (allocatedInPayment > amount + 0.01) throw new Error('مجموع التوزيعات يتجاوز مبلغ السداد.');
      const totalOpenDue = open.reduce((total, entry) => {
        const expenseRate = Number(entry.expense.exchangeRate) || rateOf(entry.expense.currency || 'YER');
        return total + entry.due * expenseRate / rate;
      }, 0);
      if (amount > totalOpenDue + 0.01) {
        throw new Error(`المبلغ (${money(amount, currency)}) يتجاوز إجمالي المستحق للمورد (${money(totalOpenDue, currency)}). عدّل المبلغ.`);
      }
      const record = {
        date: values.date,
        supplierId: supplier.id,
        supplierName: supplier.name,
        voucherType: String(values.voucherType || '').trim() || 'سداد نقدي',
        amount: round(amount, 2),
        currency,
        exchangeRate: rate,
        walletId: values.walletId,
        walletName: walletName(values.walletId),
        allocations,
        unallocated: round(Math.max(0, amount - allocatedInPayment), 2),
        note: values.note || '',
      };
      if (payment) {
        update('supplierPayments', payment.id, record, { auditAction: 'supplier_payment.update' });
        toast('تم تعديل سداد المورد.');
      } else {
        insert('supplierPayments', record, { auditAction: 'supplier_payment.create' });
        toast('تم حفظ سداد المورد.');
        if (supplier.phone) {
          sendAfterOperation('supplierPayment', {
            phone: supplier.phone, name: supplier.name, amount: record.amount,
            balance: moneyBase(supplierBalances(supplier.id).dueBase), currency,
          });
        }
      }
      refreshSoon();
      if (onSaved) onSaved(record);
    },
  });
  return { form };
}

/* ─────────────── Statement ─────────────── */

function statementRows(supplierId) {
  const purchases = supplierExpenses(supplierId).map(expense => ({
    date: expense.date, type: 'مشترى / مصروف', ref: expense.categoryName || '',
    desc: expense.item || '', debit: num(expense.amount), credit: 0,
    currency: expense.currency || 'YER',
    status: expenseDue(expense) > 0.005 ? `متبقي ${money(expenseDue(expense), expense.currency)}` : 'مسدد',
    id: expense.id,
    kind: 'expense',
  }));
  const payments = supplierPayments(supplierId).map(payment => ({
    date: payment.date, type: 'سداد', ref: payment.walletName || walletName(payment.walletId),
    desc: payment.note || 'سداد مورد', debit: 0, credit: num(payment.amount),
    currency: payment.currency || 'YER', status: 'مسدد',
    id: payment.id,
    kind: 'payment',
  }));
  return [...purchases, ...payments].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

export function buildSupplierStatementHtml(supplierId, { forPrint = false } = {}) {
  const supplier = findById('suppliers', supplierId);
  if (!supplier) throw new Error('المورد غير موجود.');
  const balances = supplierBalances(supplierId);
  const rows = statementRows(supplierId);
  const showActions = !forPrint && can('suppliers.manage');
  return `
    <div class="print-doc">
      ${forPrint ? printWatermarkHtml() : ''}
      ${forPrint ? printHeaderHtml({ title: 'كشف حساب مورد', subtitle: supplier.name }) : ''}
      <div class="statement-summary">
        <div><span>الرصيد الافتتاحي</span><strong>${esc(multiMoney(balances.opening))}</strong></div>
        <div><span>إجمالي المشتريات</span><strong>${esc(multiMoney(balances.purchases))}</strong></div>
        <div><span>إجمالي المسدّد</span><strong>${esc(multiMoney(balances.paid))}</strong></div>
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
              ${showActions ? `<td>${row.kind === 'payment'
                ? `<button type="button" class="icon-button" title="تعديل السداد" data-edit-supplier-payment="${esc(row.id)}">✎</button>`
                : `<button type="button" class="icon-button" title="تعديل المصروف" data-edit-supplier-expense="${esc(row.id)}">✎</button>`}</td>` : ''}
            </tr>`).join('') : `<tr><td colspan="${showActions ? 8 : 7}" class="text-center muted">لا توجد حركات مسجلة</td></tr>`}
        </tbody>
      </table>
      <div class="print-footer">
        <span>${esc(CONFIG.APP_NAME)} — ${esc(supplier.name)}${supplier.phone ? ` — ${esc(supplier.phone)}` : ''}</span>
        <span>تاريخ الإصدار: ${esc(dateText(today()))}</span>
      </div>
    </div>`;
}

export function openSupplierStatement(supplierId) {
  const supplier = findById('suppliers', supplierId);
  if (!supplier) { toast('المورد غير موجود.', 'error'); return; }
  const balances = supplierBalances(supplierId);
  const html = buildSupplierStatementHtml(supplierId);
  openModal({
    title: `كشف حساب: ${supplier.name}`,
    size: 'xwide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `
      <div class="wide">
        <div class="flex-row" style="margin-bottom:10px">
          ${can('suppliers.manage') ? '<button type="button" class="secondary-button small-button" data-stmt="pay">سداد</button>' : ''}
          <button type="button" class="secondary-button small-button" data-stmt="print">طباعة</button>
          <button type="button" class="secondary-button small-button" data-stmt="pdf">PDF</button>
          <button type="button" class="secondary-button small-button" data-stmt="excel">Excel</button>
          ${can('suppliers.manage') ? '<button type="button" class="secondary-button small-button" data-stmt="edit">تعديل البيانات</button>' : ''}
        </div>
        <div class="statement-doc">${html}</div>
      </div>`,
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelectorAll('[data-edit-supplier-payment]').forEach(btn => {
        btn.addEventListener('click', () => {
          const payment = findById('supplierPayments', btn.dataset.editSupplierPayment);
          if (!payment) return;
          closeModal();
          openSupplierPaymentForm({ payment });
        });
      });
      modalRoot.querySelectorAll('[data-edit-supplier-expense]').forEach(btn => {
        btn.addEventListener('click', () => {
          const expense = findById('expenses', btn.dataset.editSupplierExpense);
          if (!expense) return;
          closeModal();
          openExpenseForm(expense);
        });
      });
      modalRoot.querySelectorAll('[data-stmt]').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            if (btn.dataset.stmt === 'pay') { closeModal(); openSupplierPaymentForm({ supplierId }); return; }
            if (btn.dataset.stmt === 'edit') { closeModal(); openSupplierForm(supplier); return; }
            if (btn.dataset.stmt === 'print') { openPrintDocument(buildSupplierStatementHtml(supplierId, { forPrint: true }), { title: `كشف حساب ${supplier.name}` }); return; }
            if (btn.dataset.stmt === 'pdf') {
              btn.disabled = true;
              await exportHtmlAsPdf(buildSupplierStatementHtml(supplierId, { forPrint: true }), { filename: `كشف-مورد-${supplier.name}.pdf` });
              toast('تم تنزيل كشف المورد PDF.');
              btn.disabled = false;
              return;
            }
            if (btn.dataset.stmt === 'excel') {
              const rows = statementRows(supplierId).map(row => [row.date, row.type, row.ref, row.desc, row.debit || 0, row.credit || 0, row.currency, row.status]);
              await exportTableToExcel({
                filename: `كشف-مورد-${supplier.name}.xlsx`,
                title: 'كشف حساب مورد',
                subtitle: `المورد: ${supplier.name}`,
                headers: ['التاريخ', 'النوع', 'المرجع', 'البيان', 'مدين', 'دائن', 'العملة', 'الحالة'],
                rows,
                totals: [{ label: 'إجمالي المستحق', value: balances.dueBase }],
                sheetName: 'كشف المورد',
              });
              toast('تم تنزيل كشف المورد Excel.');
            }
          } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
        });
      });
    },
  });
}

registerPage('suppliers', renderSuppliers);
registerAction('new-supplier', () => openSupplierForm());
registerAction('edit-supplier', id => openSupplierForm(findById('suppliers', id)));
registerAction('supplier-statement', id => openSupplierStatement(id));
registerAction('supplier-payment', id => openSupplierPaymentForm({ supplierId: id }));
registerAction('edit-supplier-payment', id => openSupplierPaymentForm({ payment: findById('supplierPayments', id) }));
