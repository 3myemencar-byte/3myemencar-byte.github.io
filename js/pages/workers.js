import {
  getCollection, getSettings, findById, insert, update, remove, money, moneyBase, multiMoney,
  toBase, rateOf, convert, walletName, workerAdvancesForMonth, workerSalariesForMonth,
  workerPayroll, workerAttendanceForMonth, workerDeductionsForMonth, daysInMonth,
  assertWalletFunds,
} from '../core/db.js';
import { can } from '../core/auth.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, iconButton,
  openModal, closeModal, confirmDialog, formValues, textInput, numberInput,
  textareaInput, dateInput, currencySelect, walletSelect, selectInput, field,
  comboInput, toast, refreshSoon, getSelectedDate,
} from '../ui/layout.js';
import { printHeaderHtml, openPrintDocument } from '../ui/printing.js';
import { exportTableToExcel, exportHtmlAsPdf } from '../ui/exports.js';
import { sendAfterOperation } from '../core/messaging.js';
import {
  esc, dateText, monthText, today, currentMonth, round, formatNumber, num,
  sortByDateDesc, debounce, matchSearch,
} from '../core/utils.js';

let selectedMonth = currentMonth();
const filters = { search: '' };

function payrollRows() {
  return getCollection('workers')
    .filter(w => w.active !== false)
    .filter(w => !filters.search || matchSearch(`${w.name} ${w.phone || ''} ${w.role || ''} ${w.notes || ''}`, filters.search))
    .map(worker => ({ worker, payroll: workerPayroll(worker.id, selectedMonth) }))
    .sort((a, b) => a.worker.name.localeCompare(b.worker.name, 'ar'));
}

function statsHtml(rows) {
  const gross = rows.reduce((total, row) => total + toBase(row.payroll.gross, row.payroll.currency), 0);
  const earned = rows.reduce((total, row) => total + toBase(row.payroll.earned, row.payroll.currency), 0);
  const advances = rows.reduce((total, row) => total + toBase(row.payroll.advances, row.payroll.currency), 0);
  const deductions = rows.reduce((total, row) => total + toBase(row.payroll.deductions, row.payroll.currency), 0);
  const paid = rows.reduce((total, row) => total + toBase(row.payroll.paid, row.payroll.currency), 0);
  const remaining = rows.reduce((total, row) => total + toBase(row.payroll.remaining, row.payroll.currency), 0);
  return `
    ${statCard('عدد العمال', formatNumber(rows.length, 0), '♙', '#ee1c27', 'العمال النشطون')}
    ${statCard('المستحق بعد الغياب', moneyBase(earned), '▤', '#4e7185', monthText(selectedMonth))}
    ${statCard('السحوبات والخصومات', moneyBase(advances + deductions), '↙', '#bd8d3d', `سحوبات ${moneyBase(advances)} · خصومات ${moneyBase(deductions)}`)}
    ${statCard('المتبقي للصرف', moneyBase(remaining), '⇄', remaining > 0 ? '#b94d41' : '#417b59', `المصروف: ${moneyBase(paid)}`)}`;
}

function rowHtml({ worker, payroll }) {
  const actions = [];
  if (can('salaries.pay') && payroll.remaining > 0.005) actions.push(iconButton('pay-salary', 'صرف راتب', '▤', { id: worker.id }));
  if (can('workers.manage')) actions.push(iconButton('new-advance', 'سحبة', '＋', { id: worker.id }));
  if (can('workers.manage')) actions.push(iconButton('worker-attendance', 'حضور / غياب', '☰', { id: worker.id }));
  if (can('workers.manage')) actions.push(iconButton('worker-deduction', 'خصم', '−', { id: worker.id }));
  if (can('workers.view')) actions.push(iconButton('worker-statement', 'كشف العامل', '◉', { id: worker.id }));
  if (can('workers.manage')) actions.push(iconButton('edit-worker', 'تعديل', '✎', { id: worker.id }));
  if (can('workers.manage')) actions.push(iconButton('delete-worker', 'أرشفة', '×', { id: worker.id }));
  return `<tr>
    <td><strong>${esc(worker.name)}</strong><span class="cell-sub">${esc(worker.phone || worker.role || '')}</span></td>
    <td>${formatNumber(payroll.workedDays, 1)} / ${formatNumber(payroll.days, 0)}<span class="cell-sub">غياب ${formatNumber(payroll.absenceDays, 1)}</span></td>
    <td>${esc(money(payroll.dailyWage, payroll.currency))}</td>
    <td>${esc(money(payroll.earned, payroll.currency))}</td>
    <td>${esc(money(payroll.advances, payroll.currency))}</td>
    <td>${esc(money(payroll.deductions, payroll.currency))}</td>
    <td><strong>${esc(money(payroll.net, payroll.currency))}</strong></td>
    <td>${esc(money(payroll.paid, payroll.currency))}</td>
    <td><strong class="${payroll.remaining > 0 ? 'negative' : 'positive'}">${esc(money(payroll.remaining, payroll.currency))}</strong></td>
    <td class="table-actions"><div class="row-actions">${actions.join('')}</div></td>
  </tr>`;
}

function renderWorkers(section) {
  const rows = payrollRows();
  section.innerHTML = `
    ${pageToolbar('العمال والرواتب', 'إدارة العمال، الحضور والغياب، السحوبات، الخصومات والرواتب الشهرية. الراتب اليومي = الراتب الشهري ÷ 30.', `
      <div class="flex-row">
        ${can('workers.manage') ? '<button class="secondary-button" type="button" data-new-advance>＋ سحبة</button>' : ''}
        ${can('workers.manage') ? '<button class="secondary-button" type="button" data-new-attendance>＋ حضور</button>' : ''}
        ${can('workers.manage') ? '<button class="secondary-button" type="button" data-new-absence>＋ غياب</button>' : ''}
        ${can('workers.manage') ? '<button class="secondary-button" type="button" data-new-deduction>＋ خصم</button>' : ''}
        ${can('salaries.pay') ? '<button class="secondary-button" type="button" data-pay-salary>▤ صرف راتب</button>' : ''}
        ${can('workers.view') ? '<button class="secondary-button" type="button" data-midmonth>◷ استعلام منتصف الشهر</button>' : ''}
        ${can('workers.manage') ? '<button class="primary-button" type="button" data-new-worker>＋ عامل جديد</button>' : ''}
      </div>`)}
    <div class="report-filter-bar">
      <label class="field">الشهر
        <input type="month" id="workers-month" value="${esc(selectedMonth)}">
      </label>
      <label class="field">بحث
        <input id="workers-search" placeholder="اسم العامل أو الهاتف" value="${esc(filters.search)}">
      </label>
      <span class="muted">${monthText(selectedMonth)} · ${formatNumber(daysInMonth(selectedMonth), 0)} يوم</span>
    </div>
    <div class="stats-grid compact" id="workers-stats">${statsHtml(rows)}</div>
    <div class="panel table-panel">
      <div class="table-wrap">
        <table>
          <thead><tr><th>العامل</th><th>أيام العمل</th><th>اليومي</th><th>المستحق</th><th>السحوبات</th><th>الخصومات</th><th>الصافي</th><th>المصروف</th><th>المتبقي</th><th></th></tr></thead>
          <tbody id="workers-body">${rows.length ? rows.map(rowHtml).join('') : emptyRow(10, 'لا يوجد عمال بعد. أضف أول عامل.')}</tbody>
        </table>
      </div>
    </div>`;
  bindWorkers(section);
}

function bindWorkers(section) {
  section.querySelector('[data-new-worker]')?.addEventListener('click', () => openWorkerForm());
  section.querySelector('[data-new-advance]')?.addEventListener('click', () => openAdvanceForm());
  section.querySelector('[data-new-attendance]')?.addEventListener('click', () => openAttendanceForm());
  section.querySelector('[data-new-absence]')?.addEventListener('click', () => openAttendanceForm({ status: 'absent' }));
  section.querySelector('[data-new-deduction]')?.addEventListener('click', () => openDeductionForm());
  section.querySelector('[data-pay-salary]')?.addEventListener('click', () => openSalaryForm({ month: selectedMonth }));
  section.querySelector('[data-midmonth]')?.addEventListener('click', () => openMidMonthInquiry(selectedMonth));
  section.querySelector('#workers-month')?.addEventListener('change', event => {
    selectedMonth = event.target.value || currentMonth();
    renderWorkers(section);
  });
  section.querySelector('#workers-search')?.addEventListener('input', debounce(event => {
    filters.search = event.target.value; renderWorkers(section);
  }, 180));
  section.querySelector('#workers-body')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'pay-salary') openSalaryForm({ workerId: id, month: selectedMonth });
    if (btn.dataset.action === 'new-advance') openAdvanceForm({ workerId: id });
    if (btn.dataset.action === 'worker-attendance') openAttendanceForm({ workerId: id });
    if (btn.dataset.action === 'worker-deduction') openDeductionForm({ workerId: id });
    if (btn.dataset.action === 'worker-statement') openWorkerStatement(id);
    if (btn.dataset.action === 'edit-worker') openWorkerForm(findById('workers', id));
    if (btn.dataset.action === 'delete-worker') archiveWorker(id);
  });
}

export function openWorkerForm(worker = null) {
  const isEdit = Boolean(worker);
  openModal({
    title: isEdit ? `تعديل العامل: ${worker.name}` : 'عامل جديد',
    size: 'wide',
    submitLabel: isEdit ? 'حفظ التعديل' : 'إضافة العامل',
    body: `
      <div class="inline-fields wide">
        ${textInput('name', 'اسم العامل', { value: worker?.name || '', required: true })}
        ${textInput('phone', 'الهاتف (لإرسال SMS / واتساب)', { value: worker?.phone || '', placeholder: '7xxxxxxxx', inputmode: 'tel' })}
        ${textInput('role', 'المسمى الوظيفي', { value: worker?.role || '', placeholder: 'مثال: غسّال' })}
        ${dateInput('joinDate', 'تاريخ الالتحاق', { value: worker?.joinDate || today(), required: false })}
        ${numberInput('salary', 'الراتب الشهري', { value: worker?.salary || '', required: true, min: '0' })}
        ${currencySelect('currency', 'عملة الراتب', { value: worker?.currency || 'YER' })}
      </div>
      ${textareaInput('notes', 'ملاحظات', { value: worker?.notes || '', rows: 2 })}
      <label class="checkbox-field wide"><input type="checkbox" name="active" ${worker?.active === false ? '' : 'checked'}> عامل نشط</label>`,
    onSubmit: form => {
      const values = formValues(form);
      if (!String(values.name || '').trim()) throw new Error('اسم العامل مطلوب.');
      if (!(Number(values.salary) >= 0)) throw new Error('الراتب غير صالح.');
      const record = {
        name: String(values.name).trim(),
        phone: String(values.phone || '').trim(),
        role: String(values.role || '').trim(),
        joinDate: values.joinDate || '',
        salary: round(Number(values.salary) || 0, 2),
        currency: values.currency || 'YER',
        notes: String(values.notes || '').trim(),
        active: Boolean(values.active),
      };
      if (isEdit) {
        update('workers', worker.id, record, { auditAction: 'worker.update' });
        toast('تم حفظ بيانات العامل.');
      } else {
        insert('workers', record, { auditAction: 'worker.create' });
        toast('تمت إضافة العامل.');
      }
      refreshSoon();
    },
  });
}

function archiveWorker(workerId) {
  const worker = findById('workers', workerId);
  if (!worker) return;
  confirmDialog({
    title: `أرشفة العامل ${worker.name}`,
    message: 'سيتم إخفاء العامل من القوائم مع الاحتفاظ بسحوباته ورواتبه.',
    confirmLabel: 'أرشفة',
    danger: true,
    onConfirm: () => {
      update('workers', workerId, { active: false }, { auditAction: 'worker.archive' });
      remove('workers', workerId, { auditAction: 'worker.archive' });
      toast('تمت أرشفة العامل.');
      refreshSoon();
    },
  });
}

function advanceReasonOptions() {
  const reasons = getSettings().worker?.advanceReasons || [];
  return reasons.map((reason, index) => [reason, reason]);
}

export function openAdvanceForm({ workerId = '', advance = null } = {}) {
  const workers = getCollection('workers').filter(w => w.active !== false);
  if (!workers.length) { toast('أضف عاملاً أولاً.', 'error'); return; }
  const initialWorker = advance?.workerId || workerId || workers[0].id;
  const initialCurrency = advance?.currency || workers.find(w => w.id === initialWorker)?.currency || 'YER';
  const initialWallet = advance?.walletId || getCollection('wallets').find(w => w.type === 'cashbox')?.id || '';
  const reasons = advanceReasonOptions();
  const reasonValue = advance?.reason || reasons[0]?.[0] || '';
  openModal({
    title: advance ? 'تعديل السحبة' : 'سحبة عامل',
    size: 'wide',
    submitLabel: advance ? 'حفظ التعديل' : 'حفظ السحبة',
    note: 'تُخصم السحبة تلقائياً من صافي راتب العامل في الشهر المحدد. اختر السبب من القائمة أو اكتب سبباً جديداً.',
    body: `
      <div class="inline-fields wide">
        ${dateInput('date', 'التاريخ', { value: advance?.date || today() })}
        ${selectInput('workerId', 'العامل', workers.map(w => [w.id, w.name]), { value: initialWorker, required: true })}
        ${numberInput('amount', 'مبلغ السحبة', { value: advance?.amount || '', required: true, min: '0.01' })}
        ${currencySelect('currency', 'العملة', { value: initialCurrency })}
        ${numberInput('exchangeRate', 'سعر الصرف مقابل الريال', { value: advance?.exchangeRate || rateOf(initialCurrency), required: true, min: '0.0001' })}
        ${walletSelect('walletId', 'الخزنة / المحفظة', { value: initialWallet, required: true })}
        ${comboInput('reason', 'سبب السحبة', reasons, { value: reasonValue, required: true, placeholder: 'ابحث أو اكتب السبب' })}
      </div>
      ${textareaInput('note', 'ملاحظة', { value: advance?.note || '', rows: 2 })}`,
    onMount: formEl => {
      formEl.elements.workerId?.addEventListener('change', () => {
        const worker = findById('workers', formEl.elements.workerId.value);
        if (worker) formEl.elements.currency.value = worker.currency || 'YER';
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
      });
      formEl.elements.currency?.addEventListener('change', () => {
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
      });
    },
    onSubmit: form => {
      const values = formValues(form);
      const worker = findById('workers', values.workerId);
      if (!worker) throw new Error('اختر عاملاً صالحاً.');
      const amount = Number(values.amount);
      if (!(amount > 0)) throw new Error('مبلغ السحبة يجب أن يكون أكبر من صفر.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new Error('التاريخ غير صالح.');
      if (!values.walletId) throw new Error('اختر الخزنة أو المحفظة.');
      const rate = Number(values.exchangeRate);
      if (!(rate > 0)) throw new Error('سعر الصرف غير صالح.');
      const currency = values.currency || 'YER';
      const addBack = advance && advance.walletId === values.walletId
        && (advance.currency || 'YER') === currency ? num(advance.amount) : 0;
      assertWalletFunds(values.walletId, currency, amount, { addBack });
      const record = {
        date: values.date,
        workerId: worker.id,
        workerName: worker.name,
        amount: round(amount, 2),
        currency,
        exchangeRate: rate,
        walletId: values.walletId,
        walletName: walletName(values.walletId),
        reason: String(values.reason || '').trim(),
        note: String(values.note || '').trim(),
      };
      if (advance) {
        update('advances', advance.id, record, { auditAction: 'advance.update' });
        toast('تم تعديل السحبة.');
      } else {
        insert('advances', record, { auditAction: 'advance.create' });
        toast('تم حفظ السحبة.');
        const month = String(record.date || today()).slice(0, 7);
        const payrollAfter = workerPayroll(worker.id, month);
        sendAfterOperation('advance', {
          phone: worker.phone || '', name: worker.name, amount: record.amount,
          balance: money(payrollAfter.remaining, payrollAfter.currency), currency: record.currency,
        });
      }
      refreshSoon();
    },
  });
}

export function openAttendanceForm({ workerId = '', month = null, status = 'present' } = {}) {
  const workers = getCollection('workers').filter(w => w.active !== false);
  if (!workers.length) { toast('أضف عاملاً أولاً.', 'error'); return; }
  const initialWorker = workerId || workers[0].id;
  const initialMonth = month || selectedMonth || currentMonth();
  openModal({
    title: 'تسجيل حضور / غياب',
    size: 'wide',
    submitLabel: 'حفظ الحضور',
    note: 'الغياب الكامل يخصم يوماً كاملاً، ونصف اليوم يخصم نصف يوم من الراتب اليومي (الراتب ÷ 30).',
    body: `
      <div class="inline-fields wide">
        ${dateInput('date', 'التاريخ', { value: `${initialMonth}-01` })}
        ${selectInput('workerId', 'العامل', workers.map(w => [w.id, w.name]), { value: initialWorker, required: true })}
        ${selectInput('status', 'الحالة', [['present', 'حاضر'], ['absent', 'غائب'], ['half', 'نصف يوم']], { value: status, required: true })}
      </div>
      ${textareaInput('note', 'ملاحظة', { rows: 2 })}`,
    onSubmit: form => {
      const values = formValues(form);
      const worker = findById('workers', values.workerId);
      if (!worker) throw new Error('اختر عاملاً صالحاً.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new Error('التاريخ غير صالح.');
      const existing = getCollection('attendance').find(a => a.workerId === worker.id && a.date === values.date);
      const record = {
        date: values.date,
        workerId: worker.id,
        workerName: worker.name,
        status: values.status || 'present',
        note: String(values.note || '').trim(),
      };
      if (existing) update('attendance', existing.id, record, { auditAction: 'attendance.update' });
      else insert('attendance', record, { auditAction: 'attendance.create' });
      toast('تم حفظ سجل الحضور.');
      refreshSoon();
    },
  });
}

export function openDeductionForm({ workerId = '', deduction = null } = {}) {
  const workers = getCollection('workers').filter(w => w.active !== false);
  if (!workers.length) { toast('أضف عاملاً أولاً.', 'error'); return; }
  const initialWorker = deduction?.workerId || workerId || workers[0].id;
  const worker = findById('workers', initialWorker);
  const initialCurrency = deduction?.currency || worker?.currency || 'YER';
  openModal({
    title: deduction ? 'تعديل الخصم' : 'خصم على العامل',
    size: 'wide',
    submitLabel: deduction ? 'حفظ التعديل' : 'حفظ الخصم',
    note: 'الخصومات تُطرح من المستحق الشهري بعد خصم الغياب والسحوبات.',
    body: `
      <div class="inline-fields wide">
        ${dateInput('date', 'التاريخ', { value: deduction?.date || today() })}
        ${selectInput('workerId', 'العامل', workers.map(w => [w.id, w.name]), { value: initialWorker, required: true })}
        ${numberInput('amount', 'مبلغ الخصم', { value: deduction?.amount || '', required: true, min: '0.01' })}
        ${currencySelect('currency', 'العملة', { value: initialCurrency })}
        ${numberInput('exchangeRate', 'سعر الصرف مقابل الريال', { value: deduction?.exchangeRate || rateOf(initialCurrency), required: true, min: '0.0001' })}
        ${textInput('reason', 'سبب الخصم', { value: deduction?.reason || '', placeholder: 'مثال: مخالفة / تلف أدوات', required: true })}
      </div>
      ${textareaInput('note', 'ملاحظة', { value: deduction?.note || '', rows: 2 })}`,
    onMount: formEl => {
      formEl.elements.currency?.addEventListener('change', () => {
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
      });
    },
    onSubmit: form => {
      const values = formValues(form);
      const w = findById('workers', values.workerId);
      if (!w) throw new Error('اختر عاملاً صالحاً.');
      const amount = Number(values.amount);
      if (!(amount > 0)) throw new Error('مبلغ الخصم يجب أن يكون أكبر من صفر.');
      if (!values.reason) throw new Error('سبب الخصم مطلوب.');
      const record = {
        date: values.date,
        workerId: w.id,
        workerName: w.name,
        amount: round(amount, 2),
        currency: values.currency || 'YER',
        exchangeRate: Number(values.exchangeRate) || rateOf(values.currency),
        reason: String(values.reason || '').trim(),
        note: String(values.note || '').trim(),
      };
      if (deduction) {
        update('deductions', deduction.id, record, { auditAction: 'deduction.update' });
        toast('تم تعديل الخصم.');
      } else {
        insert('deductions', record, { auditAction: 'deduction.create' });
        toast('تم حفظ الخصم.');
      }
      refreshSoon();
    },
  });
}

export function openSalaryForm({ workerId = '', month = null, salary = null } = {}) {
  const workers = getCollection('workers').filter(w => w.active !== false);
  if (!workers.length) { toast('أضف عاملاً أولاً.', 'error'); return; }
  const initialWorker = salary?.workerId || workerId || workers[0].id;
  const initialMonth = salary?.month || month || selectedMonth || currentMonth();
  const worker = findById('workers', initialWorker);
  const initialCurrency = salary?.currency || worker?.currency || 'YER';
  const initialWallet = salary?.walletId || getCollection('wallets').find(w => w.type === 'cashbox')?.id || '';
  const payroll = workerPayroll(initialWorker, initialMonth);
  const paidExcluding = salary
    ? round(payroll.paid - convert(salary.amount, salary.currency || 'YER', payroll.currency, salary.exchangeRate), 2)
    : payroll.paid;
  const maxPay = round(Math.max(0, payroll.net - paidExcluding), 2);
  const initialAmount = salary ? salary.amount : maxPay;

  openModal({
    title: salary ? 'تعديل صرف الراتب' : `صرف راتب: ${worker?.name || ''}`,
    size: 'wide',
    submitLabel: salary ? 'حفظ التعديل' : 'صرف الراتب',
    note: 'الصافي = المستحق بعد الغياب − السحوبات − الخصومات. لا يمكن صرف أكثر من المتبقي.',
    body: `
      <div class="credit-box wide" id="salary-summary"></div>
      <div class="inline-fields wide">
        ${dateInput('date', 'تاريخ الصرف', { value: salary?.date || today() })}
        ${selectInput('workerId', 'العامل', workers.map(w => [w.id, w.name]), { value: initialWorker, required: true })}
        ${textInput('month', 'شهر الراتب', { type: 'month', value: initialMonth, required: true })}
        ${numberInput('amount', 'المبلغ المصروف', { value: initialAmount, required: true, min: '0' })}
        ${currencySelect('currency', 'العملة', { value: initialCurrency })}
        ${numberInput('exchangeRate', 'سعر الصرف مقابل الريال', { value: salary?.exchangeRate || rateOf(initialCurrency), required: true, min: '0.0001' })}
        ${walletSelect('walletId', 'الخزنة / المحفظة', { value: initialWallet, required: true })}
      </div>
      ${textareaInput('note', 'ملاحظة', { value: salary?.note || '', rows: 2 })}`,
    onMount: formEl => {
      const renderSummary = () => {
        const p = workerPayroll(formEl.elements.workerId.value, formEl.elements.month.value || currentMonth());
        const paidEx = salary
          ? round(p.paid - convert(salary.amount, salary.currency || 'YER', p.currency, salary.exchangeRate), 2)
          : p.paid;
        const max = round(Math.max(0, p.net - paidEx), 2);
        const box = formEl.querySelector('#salary-summary');
        if (box) {
          box.innerHTML = `
            <div class="flex-between"><span>الراتب الشهري</span><strong>${esc(money(p.gross, p.currency))}</strong></div>
            <div class="flex-between"><span>الراتب اليومي (÷ ${formatNumber(getSettings().worker?.dailyWageBasis || 30, 0)})</span><strong>${esc(money(p.dailyWage, p.currency))}</strong></div>
            <div class="flex-between"><span>أيام العمل / الغياب</span><strong>${formatNumber(p.workedDays, 1)} / ${formatNumber(p.absenceDays, 1)}</strong></div>
            <div class="flex-between"><span>المستحق بعد الغياب</span><strong>${esc(money(p.earned, p.currency))}</strong></div>
            <div class="flex-between"><span>السحوبات</span><strong>− ${esc(money(p.advances, p.currency))}</strong></div>
            <div class="flex-between"><span>الخصومات</span><strong>− ${esc(money(p.deductions, p.currency))}</strong></div>
            <div class="flex-between"><span>الصافي المستحق</span><strong>${esc(money(p.net, p.currency))}</strong></div>
            <div class="flex-between"><span>المصروف سابقاً</span><strong>${esc(money(paidEx, p.currency))}</strong></div>
            <div class="flex-between"><span>المتبقي القابل للصرف</span><strong>${esc(money(max, p.currency))}</strong></div>`;
        }
        return max;
      };
      renderSummary();
      formEl.elements.workerId?.addEventListener('change', () => {
        const w = findById('workers', formEl.elements.workerId.value);
        if (w) formEl.elements.currency.value = w.currency || 'YER';
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
        formEl.elements.amount.value = renderSummary();
      });
      formEl.elements.month?.addEventListener('change', () => { formEl.elements.amount.value = renderSummary(); });
      formEl.elements.currency?.addEventListener('change', () => {
        formEl.elements.exchangeRate.value = rateOf(formEl.elements.currency.value);
      });
    },
    onSubmit: formEl => {
      const values = formValues(formEl);
      const w = findById('workers', values.workerId);
      if (!w) throw new Error('اختر عاملاً صالحاً.');
      if (!/^\d{4}-\d{2}$/.test(values.month || '')) throw new Error('شهر الراتب غير صالح.');
      const amount = Number(values.amount);
      if (!(amount >= 0)) throw new Error('المبلغ غير صالح.');
      if (!values.walletId) throw new Error('اختر الخزنة أو المحفظة.');
      const rate = Number(values.exchangeRate);
      if (!(rate > 0)) throw new Error('سعر الصرف غير صالح.');
      const currency = values.currency || 'YER';
      const addBack = salary && salary.walletId === values.walletId
        && (salary.currency || 'YER') === currency ? num(salary.amount) : 0;
      assertWalletFunds(values.walletId, currency, amount, { addBack });
      const p = workerPayroll(w.id, values.month);
      const paidEx = salary
        ? round(p.paid - convert(salary.amount, salary.currency || 'YER', p.currency, salary.exchangeRate), 2)
        : p.paid;
      const maxPay = round(Math.max(0, p.net - paidEx), 2);
      const amountInWorkerCurrency = convert(amount, currency, p.currency, rate);
      if (amountInWorkerCurrency > maxPay + 0.01) {
        throw new Error(`المبلغ يتجاوز المتبقي القابل للصرف (${money(maxPay, p.currency)}).`);
      }
      const record = {
        date: values.date,
        month: values.month,
        workerId: w.id,
        workerName: w.name,
        gross: p.gross,
        dailyWage: p.dailyWage,
        absenceDays: p.absenceDays,
        earned: p.earned,
        advancesTotal: p.advances,
        deductionsTotal: p.deductions,
        net: p.net,
        amount: round(amount, 2),
        currency,
        exchangeRate: rate,
        walletId: values.walletId,
        walletName: walletName(values.walletId),
        note: String(values.note || '').trim(),
      };
      if (salary) {
        update('salaries', salary.id, record, { auditAction: 'salary.update' });
        toast('تم تعديل صرف الراتب.');
      } else {
        insert('salaries', record, { auditAction: 'salary.pay' });
        toast('تم صرف الراتب.');
        const payrollAfter = workerPayroll(w.id, values.month);
        sendAfterOperation('salary', {
          phone: w.phone || '', name: w.name, amount: record.amount,
          balance: money(payrollAfter.remaining, payrollAfter.currency), currency, number: monthText(values.month),
        });
      }
      refreshSoon();
    },
  });
}

function workerHistory(workerId, month = '') {
  const inMonth = row => !month || String(row.date || '').startsWith(month);
  const advances = getCollection('advances')
    .filter(a => a.workerId === workerId && inMonth(a))
    .map(a => ({ date: a.date, type: 'سحبة', amount: a.amount, currency: a.currency, wallet: a.walletName || walletName(a.walletId), note: a.reason || a.note || '' }));
  const salaries = getCollection('salaries')
    .filter(s => s.workerId === workerId && inMonth(s))
    .map(s => ({ date: s.date, type: 'راتب', amount: s.amount, currency: s.currency, wallet: s.walletName || walletName(s.walletId), note: `${monthText(s.month)}${s.note ? ` — ${s.note}` : ''}` }));
  const deductions = getCollection('deductions')
    .filter(d => d.workerId === workerId && inMonth(d))
    .map(d => ({ date: d.date, type: 'خصم', amount: d.amount, currency: d.currency, wallet: '—', note: d.reason || d.note || '' }));
  return [...advances, ...salaries, ...deductions].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function attendanceHtml(workerId, month) {
  const rows = workerAttendanceForMonth(workerId, month);
  if (!rows.length) return '<div class="empty-state">لا توجد سجلات حضور لهذا الشهر. سجّل الحضور والغياب لحساب الراتب بدقة.</div>';
  const label = { present: 'حاضر', absent: 'غائب', half: 'نصف يوم' };
  return rows.map(row => `<div class="alert-row"><span class="alert-label"><i class="alert-dot ${row.status === 'present' ? 'green' : 'red'}"></i>${esc(dateText(row.date))} — ${esc(label[row.status] || row.status)}</span><strong>${esc(row.note || '')}</strong></div>`).join('');
}

export function openMidMonthInquiry(month = selectedMonth) {
  const workers = getCollection('workers').filter(w => w.active !== false);
  const rows = workers.map(worker => ({ worker, payroll: workerPayroll(worker.id, month) }))
    .sort((a, b) => a.worker.name.localeCompare(b.worker.name, 'ar'));
  const totals = rows.reduce((acc, row) => {
    const p = row.payroll;
    acc.earned += toBase(p.earned, p.currency);
    acc.advances += toBase(p.advances, p.currency);
    acc.deductions += toBase(p.deductions, p.currency);
    acc.paid += toBase(p.paid, p.currency);
    acc.remaining += toBase(p.remaining, p.currency);
    acc.absence += p.absenceDays;
    return acc;
  }, { earned: 0, advances: 0, deductions: 0, paid: 0, remaining: 0, absence: 0 });
  const bodyHtml = `
    <div class="statement-summary">
      <div><span>الشهر</span><strong>${esc(monthText(month))}</strong></div>
      <div><span>المستحق بعد الغياب</span><strong>${esc(moneyBase(totals.earned))}</strong></div>
      <div><span>السحوبات والخصومات</span><strong>${esc(moneyBase(totals.advances + totals.deductions))}</strong></div>
      <div><span>صافي المتبقي</span><strong>${esc(moneyBase(totals.remaining))}</strong></div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>العامل</th><th>أيام الدوام</th><th>الغياب</th><th>الراتب اليومي</th><th>الراتب المستحق</th><th>السحوبات</th><th>الخصومات</th><th>الصافي</th><th>المصروف</th><th>المتبقي</th></tr></thead>
        <tbody>${rows.length ? rows.map(({ worker, payroll }) => `<tr>
          <td><strong>${esc(worker.name)}</strong></td>
          <td>${formatNumber(payroll.workedDays, 1)} / ${formatNumber(payroll.days, 0)}</td>
          <td>${formatNumber(payroll.absenceDays, 1)}</td>
          <td>${esc(money(payroll.dailyWage, payroll.currency))}</td>
          <td>${esc(money(payroll.earned, payroll.currency))}</td>
          <td>${esc(money(payroll.advances, payroll.currency))}</td>
          <td>${esc(money(payroll.deductions, payroll.currency))}</td>
          <td><strong>${esc(money(payroll.net, payroll.currency))}</strong></td>
          <td>${esc(money(payroll.paid, payroll.currency))}</td>
          <td><strong class="${payroll.remaining > 0 ? 'negative' : 'positive'}">${esc(money(payroll.remaining, payroll.currency))}</strong></td>
        </tr>`).join('') : `<tr><td colspan="10"><div class="empty-state">لا يوجد عمال نشطون.</div></td></tr>`}</tbody>
      </table>
    </div>
    <div class="muted-block" style="margin-top:8px">الراتب اليومي = الراتب الشهري ÷ ${formatNumber(getSettings().worker?.dailyWageBasis || 30, 0)}. يُحسب المستحق تلقائياً من سجل الحضور والغياب، وتُخصم السحوبات والخصومات.</div>`;
  openModal({
    title: `استعلام منتصف الشهر — ${monthText(month)}`,
    size: 'xwide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `<div class="wide">
      <div class="flex-row" style="margin-bottom:10px">
        <button type="button" class="secondary-button small-button" data-midmonth-action="print">طباعة</button>
        <button type="button" class="secondary-button small-button" data-midmonth-action="excel">Excel</button>
      </div>
      ${bodyHtml}
    </div>`,
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelector('[data-midmonth-action="print"]')?.addEventListener('click', () => {
        try {
          const html = `${printHeaderHtml({ title: 'استعلام منتصف الشهر', subtitle: monthText(month) })}
            <table class="print-table"><thead><tr><th>العامل</th><th>أيام الدوام</th><th>الغياب</th><th>المستحق</th><th>السحوبات</th><th>الخصومات</th><th>الصافي</th><th>المتبقي</th></tr></thead>
            <tbody>${rows.map(({ worker, payroll }) => `<tr><td>${esc(worker.name)}</td><td>${formatNumber(payroll.workedDays, 1)}</td><td>${formatNumber(payroll.absenceDays, 1)}</td><td>${esc(money(payroll.earned, payroll.currency))}</td><td>${esc(money(payroll.advances, payroll.currency))}</td><td>${esc(money(payroll.deductions, payroll.currency))}</td><td>${esc(money(payroll.net, payroll.currency))}</td><td>${esc(money(payroll.remaining, payroll.currency))}</td></tr>`).join('')}</tbody></table>`;
          openPrintDocument(html, { title: 'استعلام منتصف الشهر', mode: 'a4' });
        } catch (err) { toast(err.message, 'error'); }
      });
      modalRoot.querySelector('[data-midmonth-action="excel"]')?.addEventListener('click', async () => {
        try {
          await exportTableToExcel({
            filename: `استعلام-منتصف-الشهر-${month}.xlsx`, title: 'استعلام منتصف الشهر', sheetName: 'منتصف الشهر',
            headers: ['العامل', 'أيام الدوام', 'الغياب', 'الراتب اليومي', 'الراتب المستحق', 'السحوبات', 'الخصومات', 'الصافي', 'المصروف', 'المتبقي'],
            rows: rows.map(({ worker, payroll }) => [
              worker.name, payroll.workedDays, payroll.absenceDays, payroll.dailyWage, payroll.earned,
              payroll.advances, payroll.deductions, payroll.net, payroll.paid, payroll.remaining,
            ]),
            totals: [{ label: 'إجمالي المتبقي', value: moneyBase(totals.remaining) }],
          });
          toast('تم تصدير استعلام منتصف الشهر.');
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  });
}

export function openWorkerStatement(workerId, month = selectedMonth) {
  const worker = findById('workers', workerId);
  if (!worker) { toast('العامل غير موجود.', 'error'); return; }
  const payroll = workerPayroll(workerId, month);
  const rows = workerHistory(workerId, month);
  openModal({
    title: `كشف العامل: ${worker.name} — ${monthText(month)}`,
    size: 'xwide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `
      <div class="wide">
        <div class="statement-summary">
          <div><span>الراتب الشهري</span><strong>${esc(money(payroll.gross, payroll.currency))}</strong></div>
          <div><span>الراتب اليومي</span><strong>${esc(money(payroll.dailyWage, payroll.currency))}</strong></div>
          <div><span>أيام العمل</span><strong>${formatNumber(payroll.workedDays, 1)} / ${formatNumber(payroll.days, 0)}</strong></div>
          <div><span>أيام الغياب</span><strong>${formatNumber(payroll.absenceDays, 1)}</strong></div>
          <div><span>المستحق بعد الغياب</span><strong>${esc(money(payroll.earned, payroll.currency))}</strong></div>
          <div><span>إجمالي السحوبات</span><strong>${esc(money(payroll.advances, payroll.currency))}</strong></div>
          <div><span>إجمالي الخصومات</span><strong>${esc(money(payroll.deductions, payroll.currency))}</strong></div>
          <div><span>المتبقي الصافي</span><strong>${esc(money(payroll.remaining, payroll.currency))}</strong></div>
        </div>
        <div class="flex-row" style="margin:8px 0">
          ${can('salaries.pay') ? '<button type="button" class="secondary-button small-button" data-worker-action="salary">صرف راتب</button>' : ''}
          ${can('workers.manage') ? '<button type="button" class="secondary-button small-button" data-worker-action="advance">سحبة</button>' : ''}
          ${can('workers.manage') ? '<button type="button" class="secondary-button small-button" data-worker-action="attendance">حضور / غياب</button>' : ''}
          ${can('workers.manage') ? '<button type="button" class="secondary-button small-button" data-worker-action="deduction">خصم</button>' : ''}
          <button type="button" class="secondary-button small-button" data-worker-action="print">طباعة الكشف</button>
          ${can('workers.manage') ? '<button type="button" class="secondary-button small-button" data-worker-action="edit">تعديل</button>' : ''}
        </div>
        <div class="form-section-title">سجل الحضور والغياب</div>
        ${attendanceHtml(workerId, month)}
        <div class="form-section-title">حركات الشهر</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>الخزنة</th><th>ملاحظة</th></tr></thead>
            <tbody>${rows.length ? rows.map(r => `<tr><td>${esc(dateText(r.date))}</td><td>${esc(r.type)}</td><td>${esc(money(r.amount, r.currency))}</td><td>${esc(r.wallet || '—')}</td><td>${esc(r.note || '—')}</td></tr>`).join('') : `<tr><td colspan="5"><div class="empty-state">لا توجد حركات</div></td></tr>`}</tbody>
          </table>
        </div>
      </div>`,
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelectorAll('[data-worker-action]').forEach(btn => {
        btn.addEventListener('click', () => {
          const action = btn.dataset.workerAction;
          if (action === 'print') { printWorkerStatement(worker, month); return; }
          closeModal();
          if (action === 'salary') openSalaryForm({ workerId, month });
          if (action === 'advance') openAdvanceForm({ workerId });
          if (action === 'attendance') openAttendanceForm({ workerId, month });
          if (action === 'deduction') openDeductionForm({ workerId });
          if (action === 'edit') openWorkerForm(worker);
        });
      });
    },
  });
}

function printWorkerStatement(worker, month) {
  const payroll = workerPayroll(worker.id, month);
  const rows = workerHistory(worker.id, month);
  const body = `
    ${printHeaderHtml({ title: 'كشف حساب عامل', subtitle: `${worker.name} — ${monthText(month)}` })}
    <div class="print-kpis">
      <div class="print-kpi"><span>الراتب الشهري</span><strong>${esc(money(payroll.gross, payroll.currency))}</strong></div>
      <div class="print-kpi"><span>الراتب اليومي</span><strong>${esc(money(payroll.dailyWage, payroll.currency))}</strong></div>
      <div class="print-kpi"><span>أيام العمل</span><strong>${formatNumber(payroll.workedDays, 1)} / ${formatNumber(payroll.days, 0)}</strong></div>
      <div class="print-kpi"><span>الغياب</span><strong>${formatNumber(payroll.absenceDays, 1)} يوم</strong></div>
      <div class="print-kpi"><span>المستحق بعد الغياب</span><strong>${esc(money(payroll.earned, payroll.currency))}</strong></div>
      <div class="print-kpi"><span>السحوبات</span><strong>${esc(money(payroll.advances, payroll.currency))}</strong></div>
      <div class="print-kpi"><span>الخصومات</span><strong>${esc(money(payroll.deductions, payroll.currency))}</strong></div>
      <div class="print-kpi"><span>المتبقي الصافي</span><strong>${esc(money(payroll.remaining, payroll.currency))}</strong></div>
    </div>
    <table class="print-table">
      <thead><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>الخزنة</th><th>ملاحظة</th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr><td>${esc(dateText(r.date))}</td><td>${esc(r.type)}</td><td>${esc(money(r.amount, r.currency))}</td><td>${esc(r.wallet || '—')}</td><td>${esc(r.note || '—')}</td></tr>`).join('') : '<tr><td colspan="5" class="text-center muted">لا توجد حركات</td></tr>'}</tbody>
    </table>
    <div class="print-footer"><span>${esc(getSettings().report?.footer || '')}</span><span>${esc(dateText(today()))}</span></div>`;
  try { openPrintDocument(body, { title: `كشف ${worker.name}`, mode: 'a4' }); }
  catch (err) { toast(err.message, 'error'); }
}

registerPage('workers', renderWorkers);
registerAction('new-worker', () => openWorkerForm());
registerAction('new-advance', payload => openAdvanceForm({ workerId: payload?.workerId || (typeof payload === 'string' ? payload : '') }));
registerAction('pay-salary', payload => openSalaryForm({ workerId: payload?.workerId || (typeof payload === 'string' ? payload : ''), month: payload?.month || selectedMonth }));
registerAction('edit-worker', id => openWorkerForm(findById('workers', id)));
registerAction('edit-advance', id => openAdvanceForm({ advance: findById('advances', id) }));
registerAction('edit-salary', id => openSalaryForm({ salary: findById('salaries', id) }));
registerAction('worker-statement', id => openWorkerStatement(id));
registerAction('mid-month-inquiry', () => openMidMonthInquiry(selectedMonth));
registerAction('worker-attendance', payload => openAttendanceForm({ workerId: payload?.workerId || (typeof payload === 'string' ? payload : '') }));
registerAction('worker-deduction', payload => openDeductionForm({ workerId: payload?.workerId || (typeof payload === 'string' ? payload : '') }));
