import { PERMISSIONS, isSupabaseConfigured } from '../config.js';
import {
  currentUser, can, createUser, updateUser, changePassword, setUserActive, deleteUser,
  isAdmin, permissionLabel, DEFAULT_ADMIN, isDefaultAdminPassword,
  setUserPin, clearUserPin,
} from '../core/auth.js';
import { getCollection, findById } from '../core/db.js';
import {
  registerPage, registerAction, pageToolbar, statCard, emptyRow, iconButton,
  openModal, closeModal, confirmDialog, formValues, textInput, selectInput,
  toast, refreshSoon, setPage,
} from '../ui/layout.js';
import { esc, dateText, dateTimeText, formatNumber, matchSearch, debounce } from '../core/utils.js';
import { exportTableToExcel } from '../ui/exports.js';

let search = '';

function userRows() {
  return getCollection('users')
    .filter(u => !search || matchSearch(`${u.fullName} ${u.username} ${u.role}`, search))
    .sort((a, b) => (a.role === 'admin' ? -1 : 1) - (b.role === 'admin' ? -1 : 1) || String(a.fullName).localeCompare(String(b.fullName), 'ar'));
}

function permissionSummary(user) {
  if (user.role === 'admin') return 'كل الصلاحيات';
  const count = Array.isArray(user.permissions) ? user.permissions.length : 0;
  return `${count} صلاحية`;
}

function rowHtml(user) {
  const self = currentUser()?.userId === user.id;
  const actions = [];
  actions.push(iconButton('edit-user', 'تعديل المستخدم', '✎', { id: user.id }));
  actions.push(iconButton('reset-user-password', 'تغيير كلمة المرور', '⚿', { id: user.id }));
  actions.push(iconButton('set-user-pin', 'رمز PIN', '⌘', { id: user.id }));
  if (!self) actions.push(iconButton(user.active === false ? 'enable-user' : 'disable-user', user.active === false ? 'تفعيل' : 'إيقاف', user.active === false ? '◌' : '⊘', { id: user.id }));
  if (!self) actions.push(iconButton('delete-user', 'حذف المستخدم', '🗑', { id: user.id, danger: true }));
  return `<tr>
    <td>
      <div class="user-card-main" style="gap:8px">
        <span class="user-avatar">${esc((user.fullName || user.username || 'م').slice(0, 1))}</span>
        <div>
          <strong>${esc(user.fullName || user.username)}${self ? ' <span class="badge wallet">أنت</span>' : ''}</strong>
          <span class="cell-sub">@${esc(user.username)}</span>
        </div>
      </div>
    </td>
    <td>${user.role === 'admin' ? '<span class="badge credit">مدير النظام</span>' : '<span class="badge wallet">مستخدم</span>'}</td>
    <td>${esc(permissionSummary(user))}</td>
    <td>${user.active === false ? '<span class="badge unpaid">موقوف</span>' : '<span class="badge paid">نشط</span>'}</td>
    <td>${user.mustChangePassword ? '<span class="badge partial">يجب تغيير كلمة المرور</span>' : esc(dateText(String(user.createdAt || '').slice(0, 10)))}</td>
    <td class="table-actions"><div class="row-actions">${actions.join('')}</div></td>
  </tr>`;
}

function renderUsers(section) {
  const rows = userRows();
  const admins = rows.filter(u => u.role === 'admin' && u.active !== false).length;
  const active = rows.filter(u => u.active !== false).length;
  section.innerHTML = `
    ${pageToolbar('إدارة المستخدمين والصلاحيات', 'إنشاء حسابات، تحديد الصلاحيات بدقة، وإيقاف أو تفعيل المستخدمين.', `<div class="flex-row">
      <button class="secondary-button" type="button" data-export-users>تصدير Excel</button>
      <button class="secondary-button" type="button" data-permissions-help>إدارة الصلاحيات</button>
      <button class="secondary-button" type="button" data-audit-log>سجل التدقيق / النشاط</button>
      <button class="secondary-button" type="button" data-security-settings>سياسة الأمان</button>
      <button class="primary-button" type="button" data-new-user>＋ مستخدم جديد</button>
    </div>`)}
    <div class="stats-grid compact">
      ${statCard('عدد المستخدمين', formatNumber(rows.length, 0), '♜', '#ee1c27', 'كل الحسابات')}
      ${statCard('الحسابات النشطة', formatNumber(active, 0), '◉', '#417b59', 'يمكنها الدخول')}
      ${statCard('مديرو النظام', formatNumber(admins, 0), '⚿', '#4e7185', 'صلاحيات كاملة')}
      ${statCard('وضع المصادقة', isSupabaseConfigured() ? 'سحابي' : 'محلي', '☁', isSupabaseConfigured() ? '#417b59' : '#bd8d3d', isSupabaseConfigured() ? 'Supabase Auth' : 'حسابات محلية مشفرة')}
    </div>
    <div class="panel table-panel">
      <div class="table-tools">
        <input id="users-search" class="search-input" placeholder="ابحث بالاسم أو اسم المستخدم" value="${esc(search)}">
        <span class="muted">${rows.length} مستخدم</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>المستخدم</th><th>الدور</th><th>الصلاحيات</th><th>الحالة</th><th>أُنشئ / تنبيه</th><th></th></tr></thead>
          <tbody id="users-body">${rows.length ? rows.map(rowHtml).join('') : emptyRow(6, 'لا يوجد مستخدمون.')}</tbody>
        </table>
      </div>
    </div>
    <div class="notice" style="margin-top:14px">
      <strong>ملاحظة أمنية:</strong> يجب تغيير كلمة المرور الافتراضية فور أول دخول. لا تُعرض بيانات الدخول داخل التطبيق.
      ${isSupabaseConfigured() ? ' في الوضع السحابي يتم إنشاء المستخدمين عبر Edge Function آمنة ولا يُستخدم مفتاح service_role في المتصفح.' : ' في الوضع المحلي تُخزّن كلمات المرور مشفرة باستخدام PBKDF2 داخل المتصفح.'}
    </div>`;
  bindUsers(section);
}

function bindUsers(section) {
  section.querySelector('[data-new-user]')?.addEventListener('click', () => openUserForm());
  section.querySelector('[data-security-settings]')?.addEventListener('click', () => setPage('settings'));
  section.querySelector('[data-audit-log]')?.addEventListener('click', () => openAuditLog());
  section.querySelector('[data-permissions-help]')?.addEventListener('click', () => {
    toast('افتح «تعديل» على أي مستخدم لتحديد الصلاحيات بدقة. المدير يملك كل الصلاحيات تلقائياً.');
    const first = userRows().find(u => u.role !== 'admin');
    if (first) openUserForm(first);
  });
  section.querySelector('[data-export-users]')?.addEventListener('click', async () => {
    const rows = userRows();
    try {
      await exportTableToExcel({
        filename: 'المستخدمون.xlsx', title: 'قائمة المستخدمين والصلاحيات', sheetName: 'المستخدمون',
        headers: ['الاسم', 'اسم المستخدم', 'الدور', 'الصلاحيات', 'الحالة'],
        rows: rows.map(user => [
          user.fullName || '', user.username || '', user.role === 'admin' ? 'مدير النظام' : 'مستخدم',
          user.role === 'admin' ? 'كل الصلاحيات' : `${(user.permissions || []).length} صلاحية`,
          user.active === false ? 'موقوف' : 'نشط',
        ]),
      });
      toast('تم تصدير قائمة المستخدمين.');
    } catch (err) { toast(err.message, 'error'); }
  });
  section.querySelector('#users-search')?.addEventListener('input', debounce(event => {
    search = event.target.value; renderUsers(section);
  }, 180));
  section.querySelector('#users-body')?.addEventListener('click', async event => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const user = findById('users', id);
    if (!user) return;
    if (btn.dataset.action === 'edit-user') openUserForm(user);
    if (btn.dataset.action === 'reset-user-password') openResetPassword(user);
    if (btn.dataset.action === 'set-user-pin') openPinForm(user);
    if (btn.dataset.action === 'delete-user') {
      confirmDialog({
        title: 'حذف المستخدم',
        message: `سيتم حذف حساب ${esc(user.fullName || user.username)} نهائياً. لا يمكن التراجع.`,
        confirmLabel: 'حذف',
        danger: true,
        onConfirm: async () => {
          try {
            await deleteUser(id);
            toast('تم حذف المستخدم.');
            refreshSoon();
          } catch (err) { toast(err.message, 'error'); }
        },
      });
    }
    if (btn.dataset.action === 'disable-user' || btn.dataset.action === 'enable-user') {
      const enable = btn.dataset.action === 'enable-user';
      confirmDialog({
        title: enable ? 'تفعيل المستخدم' : 'إيقاف المستخدم',
        message: enable ? `سيتم السماح لـ ${esc(user.fullName)} بالدخول مرة أخرى.` : `سيتم منع ${esc(user.fullName)} من الدخول. بياناته تبقى محفوظة.`,
        confirmLabel: enable ? 'تفعيل' : 'إيقاف',
        danger: !enable,
        onConfirm: async () => {
          try {
            await setUserActive(id, enable);
            toast(enable ? 'تم تفعيل المستخدم.' : 'تم إيقاف المستخدم.');
            refreshSoon();
          } catch (err) { toast(err.message, 'error'); }
        },
      });
    }
  });
}

export function openUserForm(user = null) {
  const isEdit = Boolean(user);
  const isSelf = isEdit && currentUser()?.userId === user.id;
  openModal({
    title: isEdit ? `تعديل المستخدم: ${user.fullName || user.username}` : 'مستخدم جديد',
    size: 'wide',
    submitLabel: isEdit ? 'حفظ التعديل' : 'إنشاء المستخدم',
    note: 'المدير يملك كل الصلاحيات تلقائياً. للمستخدم العادي حدّد الصلاحيات المطلوبة بدقة.',
    body: `
      <div class="inline-fields wide">
        ${textInput('fullName', 'الاسم الكامل', { value: user?.fullName || '', required: true })}
        ${textInput('username', 'اسم المستخدم (إنجليزي)', { value: user?.username || '', required: true, placeholder: 'example.user', attrs: isEdit ? 'readonly' : '' })}
        ${textInput('phone', 'رقم الهاتف', { value: user?.phone || '', placeholder: '7xxxxxxxx' })}
        ${textInput('email', 'البريد الإلكتروني (اختياري)', { value: user?.email || '', placeholder: 'name@example.com' })}
        ${selectInput('role', 'الدور', [['staff', 'مستخدم'], ['admin', 'مدير النظام']], { value: user?.role || 'staff', required: true })}
        <label class="field">كلمة المرور ${isEdit ? '(اتركها فارغة للإبقاء عليها)' : ''}
          <input name="password" type="password" autocomplete="new-password" minlength="8" ${isEdit ? '' : 'required'} placeholder="8 أحرف مع حرف كبير ورقم ورمز">
        </label>
      </div>
      <label class="checkbox-field wide"><input type="checkbox" name="active" ${user?.active === false ? '' : 'checked'}> حساب نشط</label>
      <label class="checkbox-field wide"><input type="checkbox" name="mustChangePassword" ${user?.mustChangePassword ? 'checked' : ''}> إلزام المستخدم بتغيير كلمة المرور عند أول دخول</label>
      <div class="modal-subsection wide" id="permissions-section">
        <h3>الصلاحيات</h3>
        <div class="permission-grid">
          ${PERMISSIONS.map(p => `<label class="checkbox-field"><input type="checkbox" name="perm_${p.key}" value="${p.key}" ${user?.role === 'admin' || (user?.permissions || []).includes(p.key) ? 'checked' : ''} ${user?.role === 'admin' ? 'disabled' : ''}> ${esc(p.label)}</label>`).join('')}
        </div>
      </div>`,
    onMount: (formEl, modalRoot) => {
      const roleSelect = formEl.elements.role;
      const permissionsSection = formEl.querySelector('#permissions-section');
      const togglePermissions = () => {
        const isAdminRole = roleSelect.value === 'admin';
        permissionsSection.querySelectorAll('input[type="checkbox"]').forEach(input => {
          input.disabled = isAdminRole;
          if (isAdminRole) input.checked = true;
        });
        permissionsSection.style.opacity = isAdminRole ? '.6' : '1';
      };
      roleSelect?.addEventListener('change', togglePermissions);
      togglePermissions();
    },
    onSubmit: async form => {
      const values = formValues(form);
      const fullName = String(values.fullName || '').trim();
      if (!fullName) throw new Error('الاسم الكامل مطلوب.');
      const permissions = PERMISSIONS.map(p => p.key).filter(key => values[`perm_${key}`]);
      try {
        if (isEdit) {
          await updateUser(user.id, {
            fullName,
            role: values.role,
            active: Boolean(values.active),
            phone: values.phone,
            email: values.email,
            mustChangePassword: Boolean(values.mustChangePassword),
            permissions,
            password: values.password ? String(values.password) : undefined,
          });
          toast('تم حفظ بيانات المستخدم.');
        } else {
          await createUser({
            fullName,
            username: values.username,
            password: values.password,
            role: values.role,
            permissions,
            phone: values.phone,
            email: values.email,
            mustChangePassword: Boolean(values.mustChangePassword),
          });
          toast('تم إنشاء المستخدم.');
        }
        refreshSoon();
      } catch (err) {
        throw new Error(err.message || 'تعذر حفظ المستخدم.');
      }
    },
  });
}

function openResetPassword(user) {
  openModal({
    title: `تغيير كلمة مرور ${user.fullName || user.username}`,
    size: 'small',
    submitLabel: 'تحديث كلمة المرور',
    body: `
      <label class="field wide">كلمة المرور الجديدة
        <input name="password" type="password" minlength="8" required autocomplete="new-password">
      </label>
      <label class="field wide">تأكيد كلمة المرور
        <input name="confirm" type="password" minlength="8" required autocomplete="new-password">
      </label>`,
    onSubmit: async form => {
      const data = new FormData(form);
      const password = String(data.get('password') || '');
      if (password !== String(data.get('confirm') || '')) throw new Error('كلمتا المرور غير متطابقتين.');
      await changePassword(user.id, '', password);
      toast('تم تحديث كلمة المرور.');
      refreshSoon();
    },
  });
}

function openPinForm(user) {
  const hasPin = Boolean(user.pinHash);
  openModal({
    title: `رمز PIN — ${user.fullName || user.username}`,
    size: 'small',
    submitLabel: hasPin ? 'تحديث الرمز' : 'تعيين الرمز',
    note: 'رمز من 4 إلى 6 أرقام يُطلب بعد كلمة المرور عند تفعيل سياسة PIN في الإعدادات.',
    body: `
      <label class="field wide">رمز PIN
        <input name="pin" type="password" inputmode="numeric" pattern="[0-9]*" minlength="4" maxlength="6" required autocomplete="off">
      </label>
      <label class="field wide">تأكيد الرمز
        <input name="confirm" type="password" inputmode="numeric" pattern="[0-9]*" minlength="4" maxlength="6" required autocomplete="off">
      </label>
      ${hasPin ? '<label class="checkbox-field wide"><input type="checkbox" name="removePin"> إزالة رمز PIN الحالي</label>' : ''}`,
    onSubmit: async form => {
      const data = new FormData(form);
      if (data.get('removePin')) {
        await clearUserPin(user.id);
        toast('تمت إزالة رمز PIN.');
        refreshSoon();
        return;
      }
      const pin = String(data.get('pin') || '');
      if (pin !== String(data.get('confirm') || '')) throw new Error('الرمزان غير متطابقين.');
      await setUserPin(user.id, pin);
      toast('تم حفظ رمز PIN.');
      refreshSoon();
    },
  });
}

function openAuditLog() {
  const entries = (getCollection('audit') || [])
    .slice()
    .sort((a, b) => String(b.at || b.createdAt || '').localeCompare(String(a.at || a.createdAt || '')))
    .slice(0, 300);
  const rows = entries.map(entry => `
    <tr>
      <td>${esc(dateTimeText(entry.at || entry.createdAt || ''))}</td>
      <td>${esc(entry.byName || entry.by || entry.actorName || '—')}</td>
      <td>${esc(entry.action || entry.type || '—')}</td>
      <td>${esc(entry.entity || entry.table || entry.collection || '—')}</td>
      <td>${esc(entry.details || entry.note || entry.summary || '—')}</td>
    </tr>`).join('');
  openModal({
    title: 'سجل التدقيق والنشاط',
    size: 'xwide',
    hideSubmit: true,
    cancelLabel: 'إغلاق',
    body: `<div class="wide">
      <div class="modal-note">آخر ${formatNumber(entries.length, 0)} عملية مسجلة. يشمل السجل إنشاء وتعديل وحذف السجلات وتسجيل الدخول وتغيير كلمات المرور.</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>الجهة</th><th>التفاصيل</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5"><div class="empty-state">لا توجد سجلات بعد.</div></td></tr>'}</tbody>
        </table>
      </div>
      <div class="button-row" style="margin-top:10px">
        <button class="secondary-button small-button" type="button" data-export-audit>تصدير Excel</button>
      </div>
    </div>`,
    onMount: (formEl, modalRoot) => {
      modalRoot.querySelector('[data-export-audit]')?.addEventListener('click', async () => {
        try {
          await exportTableToExcel({
            filename: `سجل-التدقيق-${dateText(new Date().toISOString().slice(0, 10))}.xlsx`,
            title: 'سجل التدقيق والنشاط', sheetName: 'سجل التدقيق',
            headers: ['الوقت', 'المستخدم', 'العملية', 'الجهة', 'التفاصيل'],
            rows: entries.map(entry => [
              dateTimeText(entry.at || entry.createdAt || ''), entry.byName || entry.by || '',
              entry.action || entry.type || '', entry.entity || entry.table || entry.collection || '',
              entry.details || entry.note || entry.summary || '',
            ]),
          });
          toast('تم تصدير سجل التدقيق.');
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  });
}

registerPage('users', renderUsers);
registerAction('new-user', () => openUserForm());
registerAction('edit-user', id => openUserForm(findById('users', id)));
