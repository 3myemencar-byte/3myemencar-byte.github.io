import {
  getCollection, findById, insert, update, remove, money, moneyBase, multiMoney,
  toBase, balancesBase, expenseDue, expensePaidBySupplierPayments, rateOf,
  walletName, supplierExpenses, supplierBalances, assertWalletFunds,
} from '../core/db.js';
import { can } from '../core/auth.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, iconButton,
  openModal, closeModal, confirmDialog, formValues, textInput, numberInput,
  textareaInput, dateInput, currencySelect, walletSelect, selectInput, field,
  toast, refreshSoon, setPage,
} from '../ui/layout.js';
import {
  esc, dateText, today, round, formatNumber, matchSearch, debounce, num,
  sortByDateDesc,
} from '../core/utils.js';
import { exportTableToExcel } from '../ui/exports.js';
import { sendAfterOperation } from '../core/messaging.js';

const filters = { from: '', to: '', category: 'all', supplier: 'all', search: '' };

function filteredExpenses() {
  return sortByDateDesc(getCollection('expenses')).filter(expense => {
    if (filters.from && expense.date < filters.from) return false;
    if (filters.to && expense.date > filters.to) return false;
    if (filters.category !== 'all' && expense.categoryId !== filters.category) return false;
    if (filters.supplier !== 'all' && expense.supplierId !== filters.supplier) return false;
    if (filters.search && !matchSearch(`${expense.item} ${expense.categoryName} ${expense.supplierName} ${expense.notes || ''}`, filters.search)) return false;
    return true;
  });
}

function statsHtml(expenses) {
  const total = expenses.reduce((sum, e) => sum + toBase(e.amount, e.currency, e.exchangeRate), 0);
  const paid = expenses.reduce((sum, e) => sum + toBase(e.paidAmount, e.currency, e.exchangeRate), 0);
  const due = expenses.reduce((sum, e) => sum + toBase(expenseDue(e), e.currency, e.exchangeRate), 0);
  return `
    ${statCard('عدد المصروفات', formatNumber(expenses.length, 0), '↗', '#ee1c27', 'حسب الفلاتر الحالية')}
    ${statCard('إجمالي المصروفات', moneyBase(total), '◈', '#4e7185', 'بالريال حسب سعر الصرف التاريخي')}
    ${statCard('المدفوع نقداً', moneyBase(paid), '↙', '#417b59', 'خارج من المحافظ')}
    ${statCard('المتبقي للموردين', moneyBase(due), '◷', '#b94d41', 'مشتريات آجلة غير مسددة')}`;
}

function rowHtml(expense) {
  const due = expenseDue(expense);
  const actions = [];
  if (can('expenses.manage')) actions.push(iconButton('edit-expense', 'تعديل', '✎', { id: expense.id }));
  if (can('expenses.manage')) actions.push(iconButton('delete-expense', 'حذف', '×', { id: expense.id }));
  return `<tr>
    <td><strong>${esc(expense.item || 'مصروف')}</strong><span class="cell-sub">${esc(expense.categoryName || '—')}</span></td>
    <td>${esc(dateText(expense.date))}</td>
    <td>${esc(expense.supplierName || '—')}</td>
    <td><strong>${esc(money(expense.amount, expense.currency))}</strong><span class="cell-sub">${moneyBase(toBase(expense.amount, expense.currency, expense.exchangeRate))}</span></td>
    <td>${esc(money(expense.paidAmount, expense.currency))}</td>
    <td><strong class="${due > 0 ? 'negative' : 'positive'}">${esc(money(due, expense.currency))}</strong></td>
    <td>${esc(expense.walletName || '—')}</td>
    <td class="table-actions"><div class="row-actions">${actions.join('')}</div></td>
  </tr>`;
}

function renderExpenses(section) {
  const expenses = filteredExpenses();
  const categories = getCollection('categories');
  const suppliers = getCollection('suppliers');
  section.innerHTML = `
    ${pageToolbar('المصروفات والاستهلاك', 'تسجيل المصروفات النقدية والآجلة وربطها بالموردين والبنود.', `<div class="flex-row">
      ${can('expenses.manage') ? '<button class="secondary-button" type="button" data-new-purchase>＋ مشتريات مورد</button>' : ''}
      <button class="secondary-button" type="button" data-export-expenses>تصدير Excel</button>
      ${can('expenses.manage') ? '<button class="primary-button" type="button" data-new-expense>＋ مصروف جديد</button>' : ''}
    </div>`)}
    <div class="stats-grid compact" id="expenses-stats">${statsHtml(expenses)}</div>
    <div class="panel table-panel">
      <div class="table-tools">
        <div class="flex-row">
          <input id="expenses-search" class="search-input" placeholder="ابحث في الوصف أو المورد" value="${esc(filters.search)}">
          <select id="expenses-category" class="select-input">
            <option value="all">كل البنود</option>
            ${categories.map(c => `<option value="${esc(c.id)}" ${filters.category === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          <select id="expenses-supplier" class="select-input">
            <option value="all">كل الموردين</option>
            ${suppliers.map(s => `<option value="${esc(s.id)}" ${filters.supplier === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="flex-row">
          <label class="date-control">من <input type="date" id="expenses-from" value="${esc(filters.from)}"></label>
          <label class="date-control">إلى <input type="date" id="expenses-to" value="${esc(filters.to)}"></label>
          <button class="secondary-button small-button" type="button" data-reset-filters>مسح</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>البند</th><th>التاريخ</th><th>المورد</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الخزنة</th><th></th></tr></thead>
          <tbody id="expenses-body">${expenses.length ? expenses.map(rowHtml).join('') : emptyRow(8, 'لا توجد مصروفات مطابقة')}</tbody>
        </table>
      </div>
    </div>`;
  bindExpenses(section);
}

function bindExpenses(section) {
  section.querySelector('[data-new-expense]')?.addEventListener('click', () => openExpenseForm());
  section.querySelector('[data-new-purchase]')?.addEventListener('click', () => openExpenseForm(null, { purchase: true }));
  section.querySelector('[data-export-expenses]')?.addEventListener('click', async () => {
    const rows = filteredExpenses();
    try {
      await exportTableToExcel({
        filename: 'كشف-المصروفات.xlsx', title: 'كشف المصروفات والمشتريات', sheetName: 'المصروفات',
        headers: ['البند', 'التاريخ', 'المورد', 'الإجمالي', 'المدفوع', 'المتبقي', 'الخزنة'],
        rows: rows.map(expense => [
          expense.item, expense.date, expense.supplierName || '', money(expense.amount, expense.currency),
          money(expense.paidAmount, expense.currency), money(expenseDue(expense), expense.currency),
          expense.walletName || walletName(expense.walletId),
        ]),
      });
      toast('تم تصدير كشف المصروفات.');
    } catch (err) { toast(err.message, 'error'); }
  });
  section.querySelector('#expenses-search')?.addEventListener('input', debounce(event => {
    filters.search = event.target.value; updateList(section);
  }, 180));
  section.querySelector('#expenses-category')?.addEventListener('change', event => { filters.category = event.target.value; updateList(section); });
  section.querySelector('#expenses-supplier')?.addEventListener('change', event => { filters.supplier = event.target.value; updateList(section); });
  section.querySelector('#expenses-from')?.addEventListener('change', event => { filters.from = event.target.value; updateList(section); });
  section.querySelector('#expenses-to')?.addEventListener('change', event => { filters.to = event.target.value; updateList(section); });
  section.querySelector('[data-reset-filters]')?.addEventListener('click', () => {
    filters.from = ''; filters.to = ''; filters.category = 'all'; filters.supplier = 'all'; filters.search = '';
    renderExpenses(section);
  });
  section.querySelector('#expenses-body')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'edit-expense') openExpenseForm(findById('expenses', btn.dataset.id));
    if (btn.dataset.action === 'delete-expense') deleteExpense(btn.dataset.id);
  });
}

function updateList(section) {
  const expenses = filteredExpenses();
  const stats = section.querySelector('#expenses-stats');
  const body = section.querySelector('#expenses-body');
  if (stats) stats.innerHTML = statsHtml(expenses);
  if (body) body.innerHTML = expenses.length ? expenses.map(rowHtml).join('') : emptyRow(8, 'لا توجد مصروفات مطابقة');
}

export function openExpenseForm(expense = null, { purchase = false } = {}) {
  const isEdit = Boolean(expense);
  const categories = getCollection('categories');
  const suppliers = getCollection('suppliers');
  const wallets = getCollection('wallets').filter(w => w.active !== false);
  const initialCurrency = expense?.currency || 'YER';
  const initialSupplier = expense?.supplierId || (purchase ? suppliers[0]?.id || '' : '');
  const categoryOptions = [...categories.map(c => [c.id, c.name]), ['__new', '＋ بند مصروف جديد']];
  openModal({
    title: isEdit ? 'تعديل المصروف' : purchase ? 'مشتريات من مورد' : 'مصروف جديد',
    size: 'wide',
    submitLabel: isEdit ? 'حفظ التعديل' : 'حفظ المصروف',
    note: 'إذا كان المبلغ المدفوع أقل من الإجمالي، يُسجل الباقي كذمة للمورد (شراء آجل).',
    body: `
      <div class="inline-fields wide">
        ${dateInput('date', 'التاريخ', { value: expense?.date || today() })}
        ${selectInput('categoryId', 'بند المصروف', categoryOptions, { value: expense?.categoryId || (categories[0]?.id || '__new'), required: true })}
        ${field('بند جديد', '<input name="newCategory" id="new-category" placeholder="اسم البند الجديد" hidden>', 'يُضاف إلى قائمة البنود ويظهر في الفلتر مباشرة.', 'wide')}
        ${textInput('item', 'الوصف / المادة', { value: expense?.item || '', required: true, placeholder: 'مثال: شراء منظفات' })}
        ${selectInput('supplierId', 'المورد (اختياري)', [['', '— بدون مورد —'], ...suppliers.map(s => [s.id, s.name])], { value: initialSupplier })}
        ${numberInput('amount', 'القيمة الإجمالية', { value: expense?.amount || '', required: true, min: '0.01' })}
        ${numberInput('paidAmount', 'المدفوع نقداً', { value: expense?.paidAmount ?? expense?.amount ?? '', required: true, min: '0', hint: 'اتركه مساوياً للإجمالي إن كان نقدياً.' })}
        ${currencySelect('currency', 'العملة', { value: initialCurrency })}
        ${numberInput('exchangeRate', 'سعر الصرف مقابل الريال', { value: expense?.exchangeRate || rateOf(initialCurrency), required: true, min: '0.0001' })}
        ${selectInput('walletId', 'الخزنة / المحفظة', [['', '— بدون محفظة —'], ...wallets.map(w => [w.id, w.name])], { value: expense?.walletId || wallets.find(w => w.type === 'cashbox')?.id || '' })}
      </div>
      ${textareaInput('notes', 'ملاحظات', { value: expense?.notes || '', rows: 2 })}`,
    onMount: formEl => {
      const categorySelect = formEl.elements.categoryId;
      const newInput = formEl.querySelector('#new-category');
      const toggleNew = () => {
        if (!newInput) return;
        newInput.hidden = categorySelect.value !== '__new';
        if (!newInput.hidden) newInput.focus();
      };
      categorySelect?.addEventListener('change', toggleNew);
      toggleNew();
      formEl.elements.amount?.addEventListener('input', () => {
        const amount = Number(formEl.elements.amount.value || 0);
        const paid = formEl.elements.paidAmount;
        if (paid && paid.dataset.auto !== '0') paid.value = amount || '';
      });
      formEl.elements.paidAmount?.addEventListener('input', event => { event.target.dataset.auto = '0'; });
      formEl.elements.currency?.addEventListener('change', () => {
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
      });
    },
    onSubmit: formEl => {
      const values = formValues(formEl);
      const amount = Number(values.amount);
      const paidAmount = Number(values.paidAmount || 0);
      if (!(amount > 0)) throw new Error('القيمة الإجمالية يجب أن تكون أكبر من صفر.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new Error('التاريخ غير صالح.');
      if (paidAmount < 0) throw new Error('المبلغ المدفوع لا يمكن أن يكون سالباً.');
      if (paidAmount > amount + 0.01) throw new Error('المبلغ المدفوع لا يمكن أن يتجاوز القيمة الإجمالية.');
      const rate = Number(values.exchangeRate);
      if (!(rate > 0)) throw new Error('سعر الصرف غير صالح.');
      const currency = values.currency || 'YER';

      let category = findById('categories', values.categoryId);
      if (values.categoryId === '__new') {
        const name = String(values.newCategory || '').trim();
        if (!name) throw new Error('اكتب اسم بند المصروف الجديد.');
        const existing = getCollection('categories').find(c => c.name === name);
        category = existing || insert('categories', { name, active: true, auditDetails: 'إضافة بند مصروف' }, { auditAction: 'category.create' });
      }
      if (!category) throw new Error('اختر بند مصروف صالحاً.');

      const supplier = values.supplierId ? findById('suppliers', values.supplierId) : null;
      if (!supplier && paidAmount < amount - 0.005) {
        throw new Error('المشتريات الآجلة تتطلب اختيار مورد لتسجيل الذمة.');
      }
      if (paidAmount > 0 && !values.walletId) {
        throw new Error('اختر الخزنة أو المحفظة التي خرج منها المبلغ المدفوع.');
      }
      if (paidAmount > 0) {
        const addBack = isEdit && expense?.walletId === values.walletId
          && (expense.currency || 'YER') === currency ? num(expense.paidAmount) : 0;
        assertWalletFunds(values.walletId, currency, paidAmount, { addBack });
      }
      if (isEdit) {
        const alreadyPaidByPayments = expensePaidBySupplierPayments(expense.id);
        if (paidAmount + alreadyPaidByPayments > amount + 0.01) {
          throw new Error(`لا يمكن تقليل الإجمالي إلى أقل من المدفوع (${money(paidAmount + alreadyPaidByPayments, currency)}).`);
        }
      }
      const record = {
        date: values.date,
        categoryId: category.id,
        categoryName: category.name,
        item: String(values.item || '').trim(),
        supplierId: supplier?.id || null,
        supplierName: supplier?.name || '',
        amount: round(amount, 2),
        paidAmount: round(paidAmount, 2),
        currency,
        exchangeRate: rate,
        walletId: paidAmount > 0 ? values.walletId : null,
        walletName: paidAmount > 0 ? walletName(values.walletId) : '',
        notes: String(values.notes || '').trim(),
      };
      if (isEdit) {
        update('expenses', expense.id, record, { auditAction: 'expense.update' });
        toast('تم حفظ تعديل المصروف.');
      } else {
        insert('expenses', record, { auditAction: 'expense.create' });
        toast('تم حفظ المصروف.');
        if (supplier?.phone) {
          sendAfterOperation('expense', {
            phone: supplier.phone, name: supplier.name, amount, number: record.item,
            balance: expenseDue({ ...record, id: '' }), currency,
          });
        }
      }
      refreshSoon();
    },
  });
}

function deleteExpense(expenseId) {
  const expense = findById('expenses', expenseId);
  if (!expense) return;
  const linked = expensePaidBySupplierPayments(expenseId);
  if (linked > 0.005) {
    toast(`لا يمكن حذف المصروف لوجود سداد مرتبط به بقيمة ${money(linked, expense.currency)}.`, 'error');
    return;
  }
  confirmDialog({
    title: 'حذف المصروف',
    message: `سيتم حذف «${esc(expense.item || '')}» بقيمة ${money(expense.amount, expense.currency)}. لا يمكن التراجع.`,
    confirmLabel: 'حذف',
    danger: true,
    onConfirm: () => {
      remove('expenses', expenseId, { auditAction: 'expense.delete' });
      toast('تم حذف المصروف.');
      refreshSoon();
    },
  });
}

registerPage('expenses', renderExpenses);
registerAction('new-expense', payload => openExpenseForm(null, { purchase: Boolean(payload?.purchase) }));
registerAction('edit-expense', id => openExpenseForm(findById('expenses', id)));
