import { CONFIG, isSupabaseConfigured } from './config.js';
import { hydrateFromIndexedDb } from './core/storage.js';
import { load } from './core/db.js';
import { initSupabase } from './core/auth.js';
import { initAuthGate } from './ui/login.js';
import { setPage, runAction } from './ui/layout.js';

// Register every page module. Import order defines nav-independent rendering.
import './pages/dashboard.js';
import './pages/invoices.js';
import './pages/deferred.js';
import './pages/customers.js';
import './pages/suppliers.js';
import './pages/expenses.js';
import './pages/workers.js';
import './pages/reports.js';
import './pages/migration.js';
import './pages/users.js';
import './pages/settings.js';

function showFatalError(error) {
  console.error(error);
  const message = error?.message || String(error || 'خطأ غير معروف');
  const host = document.getElementById('auth-screen');
  if (!host) return;
  host.hidden = false;
  host.innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <div class="login-head">
          <h1>تعذر تشغيل النظام</h1>
          <p>حدث خطأ أثناء تهيئة التطبيق. حاول إعادة التحميل، وإن استمر الخطأ راجع وحدة التحكم.</p>
        </div>
        <div class="login-error" style="display:block">${String(message).replace(/[<>&]/g, '')}</div>
        <div class="button-row" style="margin-top:12px">
          <button class="primary-button" type="button" onclick="location.reload()">إعادة التحميل</button>
        </div>
      </div>
      <div class="login-copy">${CONFIG.APP_NAME} · ${CONFIG.APP_NAME_AR}</div>
    </div>`;
}

async function boot() {
  await hydrateFromIndexedDb();
  load();
  if (isSupabaseConfigured()) {
    try { await initSupabase(); } catch (err) { console.warn('Supabase init skipped:', err); }
  }
  await initAuthGate();
  applyLaunchParams();
}

function applyLaunchParams() {
  const params = new URLSearchParams(location.search);
  const page = params.get('page');
  const action = params.get('action');
  if (page) {
    try { setPage(page, { force: true }); } catch { /* unknown page */ }
  }
  if (action) {
    setTimeout(() => {
      try { runAction(action); } catch (err) { console.warn('Launch action failed:', err); }
    }, 350);
  }
  if (page || action) {
    params.delete('page');
    params.delete('action');
    const qs = params.toString();
    history.replaceState({}, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  }
}

window.addEventListener('error', event => {
  // Ignore benign resource errors (e.g. blocked fonts offline).
  if (event?.target && event.target !== window) return;
  console.error('Uncaught error:', event?.error || event?.message);
});
window.addEventListener('unhandledrejection', event => {
  console.error('Unhandled rejection:', event?.reason);
});

document.addEventListener('DOMContentLoaded', () => {
  boot().catch(showFatalError);
});
