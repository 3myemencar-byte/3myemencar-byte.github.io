import { CONFIG, isSupabaseConfigured } from '../config.js';
import { ensureAdmin, login, restoreSession, DEFAULT_ADMIN, completePinLogin } from '../core/auth.js';
import { getCollection, getCenter, getState } from '../core/db.js';
import { $, esc, today } from '../core/utils.js';
import { bindLayout, renderShell, setPage, toast, openModal, field, textInput } from './layout.js';

let bound = false;

export function renderLoginScreen() {
  const host = $('#auth-screen');
  if (!host) return;
  const center = getCenter();
  const hasDefaultAdmin = getCollection('users').some(u => u.username === DEFAULT_ADMIN.username && u.mustChangePassword);
  host.innerHTML = `
    <div class="login-wrap">
      <div class="login-brand">
        <img class="login-wordmark" src="icons/brand-wordmark.png" alt="3M Yemen Car Care">
        <div class="login-title">
          <strong class="js-center-name-ar">${esc(center.nameAr || CONFIG.APP_NAME_AR)}</strong>
          <span>${esc(CONFIG.APP_TAGLINE)}</span>
        </div>
      </div>
      <div class="login-card">
        <div class="login-head">
          <h1>تسجيل الدخول</h1>
          <p>أدخل اسم المستخدم وكلمة المرور للوصول إلى نظام الحسابات.</p>
          <span class="mode-badge ${isSupabaseConfigured() ? 'cloud' : 'local'}">${isSupabaseConfigured() ? 'سحابي + محلي' : 'وضع محلي'}</span>
        </div>
        <form id="login-form" class="login-form" autocomplete="on">
          <label class="field">اسم المستخدم
            <input name="username" id="login-username" autocomplete="username" required placeholder="اسم المستخدم">
          </label>
          <label class="field">كلمة المرور
            <span class="password-wrap">
              <input name="password" id="login-password" type="password" autocomplete="current-password" required placeholder="••••••••">
              <button type="button" class="password-toggle" id="toggle-password" title="إظهار كلمة المرور">◉</button>
            </span>
          </label>
          <div class="login-error" id="login-error" hidden></div>
          <button class="primary-button login-submit" type="submit">دخول النظام</button>
        </form>
        ${hasDefaultAdmin ? '<div class="login-hint">هذا الحساب ما زال يستخدم كلمة المرور الافتراضية. غيّرها فور الدخول من إدارة المستخدمين.</div>' : ''}
        <div class="login-foot">
          <span>${isSupabaseConfigured() ? 'يعمل دون اتصال ويزامن تلقائياً عند عودة الشبكة.' : 'البيانات محفوظة على هذا الجهاز. نزّل نسخة احتياطية بانتظام.'}</span>
          <span class="muted">${esc(center.phone || '')} · <a href="privacy.html" target="_blank" rel="noopener">سياسة الخصوصية</a></span>
        </div>
      </div>
      <div class="login-copy">${esc(center.name || CONFIG.APP_NAME)} · ${esc(center.address || '')}</div>
    </div>`;
  bindLogin();
}

function bindLogin() {
  const form = $('#login-form');
  if (!form) return;
  $('#toggle-password')?.addEventListener('click', () => {
    const input = $('#login-password');
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
    $('#toggle-password').textContent = input.type === 'password' ? '◉' : '◌';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const errorBox = $('#login-error');
    const submit = form.querySelector('button[type="submit"]');
    errorBox.hidden = true;
    submit.disabled = true;
    const original = submit.textContent;
    submit.textContent = 'جارٍ التحقق...';
    try {
      const data = new FormData(form);
      const result = await login(data.get('username'), data.get('password'));
      if (result?.requiresPin) {
        openModal({
          title: 'رمز PIN الإضافي',
          size: 'small',
          submitLabel: 'تأكيد الدخول',
          note: 'هذا الحساب محمي برمز PIN إضافي حسب سياسة الأمان.',
          body: field('رمز PIN', '<input name="pin" type="password" inputmode="numeric" pattern="[0-9]*" minlength="4" maxlength="6" required autocomplete="off">'),
          onSubmit: async pinForm => {
            const pinData = new FormData(pinForm);
            await completePinLogin(pinData.get('pin'));
            showApp();
            toast('مرحباً بك في نظام 3M Yemen Car Care.');
          },
        });
        return;
      }
      showApp();
      toast('مرحباً بك في نظام 3M Yemen Car Care.');
    } catch (err) {
      errorBox.hidden = false;
      errorBox.textContent = err?.message || 'تعذر تسجيل الدخول.';
    } finally {
      submit.disabled = false;
      submit.textContent = original;
    }
  });
}

export function showLogin() {
  const auth = $('#auth-screen');
  const shell = $('.app-shell');
  if (auth) auth.hidden = false;
  if (shell) shell.hidden = true;
  renderLoginScreen();
}

export function showApp() {
  const auth = $('#auth-screen');
  const shell = $('.app-shell');
  if (auth) auth.hidden = true;
  if (shell) shell.hidden = false;
  bindLayout();
  renderShell();
  const page = new URLSearchParams(window.location.search).get('page');
  setPage(page && document.getElementById(`page-${page}`) ? page : CONFIG.DEFAULT_PAGE, { force: true });
  bindPasswordEvents();
}

function bindPasswordEvents() {
  if (bound) return;
  bound = true;
  document.addEventListener('3m:change-password', () => {
    openModal({
      title: 'تغيير كلمة المرور',
      body: `${field('كلمة المرور الحالية', '<input name="current" type="password" required autocomplete="current-password">')}
             ${field('كلمة المرور الجديدة', '<input name="next" type="password" required minlength="8" autocomplete="new-password">')}
             ${field('تأكيد كلمة المرور الجديدة', '<input name="confirm" type="password" required minlength="8" autocomplete="new-password">')}`,
      submitLabel: 'تحديث كلمة المرور',
      onSubmit: async form => {
        const data = new FormData(form);
        if (data.get('next') !== data.get('confirm')) throw new Error('كلمتا المرور الجديدتان غير متطابقتين.');
        const { changePassword, currentUser } = await import('../core/auth.js');
        await changePassword(currentUser().userId, data.get('current'), data.get('next'));
        const { renderPasswordBanner } = await import('./layout.js');
        renderPasswordBanner();
        toast('تم تغيير كلمة المرور بنجاح.');
      },
    });
  });
}

export async function initAuthGate() {
  await ensureAdmin();
  const session = await restoreSession();
  if (session) {
    showApp();
    try {
      const { startSync } = await import('../core/sync.js');
      startSync();
    } catch { /* local mode */ }
  } else {
    showLogin();
  }
}
