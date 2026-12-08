import { CONFIG, ALL_PERMISSIONS, PERMISSIONS, isSupabaseConfigured } from '../config.js';
import {
  getState, getCollection, getSettings, insert, update, remove, save, setSession, clearSession,
  addAudit, findById, sessionUser,
} from './db.js';
import { uid, nowIso, bytesToBase64, base64ToBytes, normalizeText, ensureVendor } from './utils.js';

const PBKDF2_ITERATIONS = 120000;
const DEFAULT_ADMIN = { username: 'admin', password: 'admin123', fullName: 'مدير النظام' };

let supabaseClient = null;
let authListeners = new Set();

export function onAuthChange(fn) {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}
function emitAuth() {
  for (const fn of authListeners) {
    try { fn(getState().session); } catch (err) { console.error(err); }
  }
}

function bufferToBase64(buffer) {
  return bytesToBase64(new Uint8Array(buffer));
}

export async function hashPassword(password, saltBase64 = null, iterations = PBKDF2_ITERATIONS) {
  const encoder = new TextEncoder();
  const salt = saltBase64 ? base64ToBytes(saltBase64) : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return { salt: bytesToBase64(salt), hash: bufferToBase64(bits), iterations };
}

export async function verifyPassword(password, user) {
  if (!user?.passwordHash || !user?.passwordSalt) return false;
  const derived = await hashPassword(password, user.passwordSalt, user.passwordIterations || PBKDF2_ITERATIONS);
  return derived.hash === user.passwordHash;
}

export function allPermissions() { return [...ALL_PERMISSIONS]; }
export function permissionLabel(key) {
  return PERMISSIONS.find(p => p.key === key)?.label || key;
}

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, '');
}

export function usernameToEmail(username) {
  return `${normalizeUsername(username)}@${CONFIG.SUPABASE_AUTH_DOMAIN}`;
}

export function validateUsername(username) {
  const value = normalizeUsername(username);
  if (!value) return 'اسم المستخدم مطلوب.';
  if (!/^[a-z0-9._-]{3,40}$/.test(value)) return 'اسم المستخدم يجب أن يكون 3–40 حرفاً إنجليزياً/رقماً (a-z, 0-9, ., _, -).';
  return '';
}

export function validatePassword(password) {
  const policy = getSettings().security || {};
  const minLength = Math.max(6, Number(policy.minPasswordLength) || 8);
  const value = String(password || '');
  if (value.length < minLength) return `كلمة المرور يجب أن تكون ${minLength} أحرف على الأقل.`;
  if (policy.requireStrong !== false) {
    if (!/[A-Z]/.test(value)) return 'كلمة المرور يجب أن تحتوي على حرف إنجليزي كبير واحد على الأقل.';
    if (!/[a-z]/.test(value)) return 'كلمة المرور يجب أن تحتوي على حرف إنجليزي صغير واحد على الأقل.';
    if (!/[0-9]/.test(value)) return 'كلمة المرور يجب أن تحتوي على رقم واحد على الأقل.';
    if (!/[^A-Za-z0-9]/.test(value)) return 'كلمة المرور يجب أن تحتوي على رمز خاص واحد على الأقل (!@#$…).';
  }
  return '';
}

function lockRemaining(user) {
  const until = Date.parse(user?.lockedUntil || '');
  if (!until || until <= Date.now()) return 0;
  return Math.ceil((until - Date.now()) / 60000);
}

function registerFailedAttempt(user) {
  const policy = getSettings().security || {};
  const maxAttempts = Math.max(1, Number(policy.maxFailedAttempts) || 5);
  const lockMinutes = Math.max(1, Number(policy.lockMinutes) || 15);
  const attempts = Number(user.failedAttempts || 0) + 1;
  const patch = { failedAttempts: attempts };
  if (attempts >= maxAttempts) {
    patch.lockedUntil = new Date(Date.now() + lockMinutes * 60000).toISOString();
    patch.failedAttempts = 0;
  }
  update('users', user.id, patch, { silent: true, auditAction: 'auth.failed' });
  save({ silent: true });
  return patch.lockedUntil ? `تم قفل الحساب مؤقتاً ${lockMinutes} دقيقة بعد ${maxAttempts} محاولات فاشلة.` : '';
}

function clearFailedAttempts(user) {
  if (Number(user.failedAttempts || 0) > 0 || user.lockedUntil) {
    update('users', user.id, { failedAttempts: 0, lockedUntil: null }, { silent: true });
    save({ silent: true });
  }
}

let pendingPinUserId = null;

function localSessionFor(user) {
  const policy = getSettings().security || {};
  const forceDays = Number(policy.forceChangeDays) || 0;
  const changedAt = Date.parse(user.passwordChangedAt || user.createdAt || '');
  const passwordExpired = forceDays > 0 && changedAt > 0 && Date.now() - changedAt > forceDays * 86400000;
  return {
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role === 'admin' ? 'admin' : (user.role || 'staff'),
    permissions: user.role === 'admin' ? allPermissions() : (user.permissions || []),
    email: user.email || '',
    phone: user.phone || '',
    mode: isSupabaseConfigured() ? (navigator.onLine ? 'local-fallback' : 'offline') : 'local',
    loginAt: nowIso(),
    mustChangePassword: Boolean(user.mustChangePassword) || passwordExpired,
    pinRequired: Boolean(policy.requirePin && user.pinHash),
  };
}

export async function verifyPin(pin, user) {
  if (!user?.pinHash || !user?.pinSalt) return false;
  const derived = await hashPassword(String(pin), user.pinSalt, user.pinIterations || PBKDF2_ITERATIONS);
  return derived.hash === user.pinHash;
}

export async function setUserPin(userId, pin) {
  const user = findById('users', userId);
  if (!user) throw new Error('المستخدم غير موجود.');
  const value = String(pin || '').trim();
  if (!/^\d{4,6}$/.test(value)) throw new Error('رمز PIN يجب أن يكون من 4 إلى 6 أرقام.');
  const hashed = await hashPassword(value);
  update('users', userId, {
    pinSalt: hashed.salt,
    pinHash: hashed.hash,
    pinIterations: hashed.iterations,
  }, { auditAction: 'user.pin' });
  return true;
}

export async function clearUserPin(userId) {
  update('users', userId, { pinSalt: null, pinHash: null, pinIterations: null }, { auditAction: 'user.pin.clear' });
  return true;
}

export async function completePinLogin(pin) {
  const user = pendingPinUserId ? findById('users', pendingPinUserId) : null;
  if (!user) throw new Error('انتهت محاولة الدخول. أعد إدخال كلمة المرور.');
  const valid = await verifyPin(pin, user);
  if (!valid) {
    addAudit('login.pin.failed', 'auth', user.id, 'رمز PIN غير صحيح');
    throw new Error('رمز PIN غير صحيح.');
  }
  pendingPinUserId = null;
  const session = localSessionFor(user);
  setSession(session);
  addAudit('login', 'auth', user.id, 'دخول محلي مع PIN');
  emitAuth();
  if (isSupabaseConfigured() && navigator.onLine) {
    try {
      const { startSync } = await import('./sync.js');
      startSync();
    } catch (err) { console.warn('Sync start failed:', err); }
  }
  return session;
}

export function hasPendingPin() {
  return Boolean(pendingPinUserId);
}

export async function ensureAdmin() {
  if (getCollection('users').length) return getCollection('users')[0];
  const hashed = await hashPassword(DEFAULT_ADMIN.password);
  const user = insert('users', {
    fullName: DEFAULT_ADMIN.fullName,
    username: DEFAULT_ADMIN.username,
    role: 'admin',
    permissions: allPermissions(),
    active: true,
    mustChangePassword: true,
    passwordSalt: hashed.salt,
    passwordHash: hashed.hash,
    passwordIterations: hashed.iterations,
    createdAt: nowIso(),
    createdBy: 'system',
    createdByName: 'النظام',
  }, { silent: true, auditAction: 'seed' });
  save({ silent: true });
  return user;
}

export function getSupabaseClient() {
  if (!isSupabaseConfigured()) return null;
  if (supabaseClient) return supabaseClient;
  if (!window.supabase?.createClient) return null;
  supabaseClient = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: '3m-yemen-cloud-auth',
    },
    global: { headers: { 'x-application-name': '3m-yemen-car-care' } },
  });
  return supabaseClient;
}

export async function initSupabase() {
  if (!isSupabaseConfigured()) return null;
  try {
    await ensureVendor('supabase');
    return getSupabaseClient();
  } catch (err) {
    console.warn('Supabase unavailable:', err);
    return null;
  }
}

function profileToSession(profile, authUser, mode = 'cloud') {
  const role = profile?.role === 'admin' ? 'admin' : (profile?.role || 'staff');
  const permissions = role === 'admin'
    ? allPermissions()
    : (Array.isArray(profile?.permissions) ? profile.permissions : []);
  return {
    userId: profile?.id || authUser?.id,
    username: profile?.username || authUser?.email?.split('@')[0] || '',
    fullName: profile?.full_name || authUser?.user_metadata?.full_name || profile?.username || '',
    role,
    permissions,
    email: authUser?.email || '',
    mode,
    loginAt: nowIso(),
  };
}

async function mirrorCloudUser(session, password) {
  const existing = getCollection('users').find(u => normalizeUsername(u.username) === normalizeUsername(session.username));
  const hashed = await hashPassword(password);
  let user;
  if (existing) {
    user = update('users', existing.id, {
      fullName: session.fullName,
      role: session.role,
      permissions: session.permissions,
      supabaseUserId: session.userId,
      passwordSalt: hashed.salt,
      passwordHash: hashed.hash,
      passwordIterations: hashed.iterations,
      lastCloudLoginAt: nowIso(),
      active: true,
    }, { silent: true, auditAction: 'cloud.login' });
  } else {
    user = insert('users', {
      fullName: session.fullName || session.username,
      username: session.username,
      role: session.role,
      permissions: session.permissions,
      active: true,
      supabaseUserId: session.userId,
      passwordSalt: hashed.salt,
      passwordHash: hashed.hash,
      passwordIterations: hashed.iterations,
      lastCloudLoginAt: nowIso(),
      createdBy: 'cloud',
      createdByName: 'Supabase',
    }, { silent: true, auditAction: 'cloud.login' });
  }
  save({ silent: true });
  return user;
}

export async function login(username, password) {
  const cleanUsername = normalizeUsername(username);
  if (!cleanUsername) throw new Error('اسم المستخدم مطلوب.');
  if (!password) throw new Error('كلمة المرور مطلوبة.');

  let cloudError = null;
  if (isSupabaseConfigured()) {
    const client = getSupabaseClient();
    if (client && navigator.onLine) {
      try {
        const { data, error } = await client.auth.signInWithPassword({
          email: usernameToEmail(cleanUsername),
          password: String(password),
        });
        if (error) throw error;
        let profile = null;
        const profileResult = await client.from('profiles').select('*').eq('id', data.user.id).maybeSingle();
        if (profileResult.error) console.warn('Profile read failed:', profileResult.error.message);
        profile = profileResult.data;
        if (!profile) {
          throw new Error('تم تسجيل الدخول لكن لا يوجد ملف مستخدم (profile) مرتبط بهذا الحساب. راجع دليل إعداد Supabase.');
        }
        if (profile.active === false) throw new Error('هذا المستخدم موقوف.');
        const session = profileToSession(profile, data.user, 'cloud');
        const localUser = await mirrorCloudUser(session, password);
        // Local records, audit entries and "current user" checks key off the
        // local user id. Keep the Supabase id separately for Edge Function calls.
        if (localUser?.id) {
          session.cloudUserId = profile.id;
          session.userId = localUser.id;
        }
        setSession(session);
        addAudit('login', 'auth', session.userId, 'دخول سحابي');
        emitAuth();
        try {
          const { startSync } = await import('./sync.js');
          startSync();
        } catch (err) { console.warn('Sync start failed:', err); }
        return session;
      } catch (err) {
        cloudError = err;
      }
    }
  }

  const localUser = getCollection('users').find(u => normalizeUsername(u.username) === cleanUsername);
  if (localUser && localUser.active !== false) {
    const remaining = lockRemaining(localUser);
    if (remaining > 0) throw new Error(`الحساب مقفل مؤقتاً. حاول بعد ${remaining} دقيقة.`);
    const valid = await verifyPassword(password, localUser);
    if (valid) {
      clearFailedAttempts(localUser);
      const policy = getSettings().security || {};
      if (policy.requirePin && localUser.pinHash) {
        pendingPinUserId = localUser.id;
        return { requiresPin: true, userId: localUser.id, username: localUser.username, fullName: localUser.fullName };
      }
      const session = localSessionFor(localUser);
      update('users', localUser.id, { lastLoginAt: nowIso() }, { silent: true });
      setSession(session);
      addAudit('login', 'auth', localUser.id, session.mode === 'offline' ? 'دخول دون اتصال' : 'دخول محلي');
      emitAuth();
      if (isSupabaseConfigured() && navigator.onLine) {
        try {
          const { startSync } = await import('./sync.js');
          startSync();
        } catch (err) { console.warn('Sync start failed:', err); }
      }
      return session;
    }
    const lockMessage = registerFailedAttempt(localUser);
    if (lockMessage) throw new Error(lockMessage);
  }

  if (cloudError) {
    const msg = String(cloudError?.message || cloudError);
    if (/invalid login credentials/i.test(msg)) throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة.');
    if (/fetch|network|offline|failed/i.test(msg)) throw new Error('تعذر الاتصال بالسحابة ولا توجد نسخة محلية مطابقة لهذا المستخدم. سجّل الدخول أونلاين مرة واحدة أولاً.');
    throw new Error(msg);
  }
  throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة.');
}

export async function restoreSession() {
  const session = getState().session;
  if (!session) return null;
  const sessionMinutes = Number(getSettings().security?.sessionMinutes) || 0;
  const loginAt = Date.parse(session.loginAt || '');
  if (sessionMinutes > 0 && loginAt && Date.now() - loginAt > sessionMinutes * 60000) {
    clearSession();
    return null;
  }
  const user = findById('users', session.userId)
    || getCollection('users').find(u => u.supabaseUserId && u.supabaseUserId === session.userId && !u.deletedAt);
  if (!user || user.active === false) {
    clearSession();
    return null;
  }
  const role = user.role === 'admin' ? 'admin' : (user.role || 'staff');
  const fresh = {
    ...session,
    userId: user.id,
    cloudUserId: session.cloudUserId || user.supabaseUserId || null,
    username: user.username,
    fullName: user.fullName,
    role,
    permissions: role === 'admin' ? allPermissions() : (user.permissions || []),
  };
  setSession(fresh);
  if (fresh.mode === 'cloud' && isSupabaseConfigured()) {
    try {
      const client = getSupabaseClient();
      const { data } = await client.auth.getSession();
      if (!data.session) {
        // Cloud token expired: keep local session for offline-first continuity.
        fresh.mode = 'offline';
        setSession(fresh);
      }
    } catch { /* keep local session */ }
  }
  return fresh;
}

export async function logout() {
  try {
    const { stopSync } = await import('./sync.js');
    stopSync();
  } catch { /* ignore */ }
  if (isSupabaseConfigured()) {
    try {
      const client = getSupabaseClient();
      if (client) await client.auth.signOut({ scope: 'local' });
    } catch { /* ignore */ }
  }
  const user = sessionUser();
  if (user) addAudit('logout', 'auth', user.userId, '');
  clearSession();
  emitAuth();
}

export function currentUser() {
  return getState().session || null;
}

export function isAdmin() {
  return currentUser()?.role === 'admin';
}

export function can(permission) {
  const user = currentUser();
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (permission === 'dashboard.view') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

export function canAny(permissions = []) {
  return permissions.some(p => can(p));
}

export function requirePermission(permission) {
  if (!can(permission)) throw new Error('ليست لديك صلاحية لتنفيذ هذا الإجراء.');
}

export async function createUser({ fullName, username, password, role = 'staff', permissions = [], phone = '', email = '', mustChangePassword = false }) {
  const cleanUsername = normalizeUsername(username);
  const usernameError = validateUsername(cleanUsername);
  if (usernameError) throw new Error(usernameError);
  const passwordError = validatePassword(password);
  if (passwordError) throw new Error(passwordError);
  if (!String(fullName || '').trim()) throw new Error('الاسم الكامل مطلوب.');
  if (getCollection('users').some(u => normalizeUsername(u.username) === cleanUsername)) {
    throw new Error('اسم المستخدم مستخدم بالفعل.');
  }
  const cleanPermissions = role === 'admin' ? allPermissions() : [...new Set(permissions.filter(p => ALL_PERMISSIONS.includes(p)))];
  const cleanPhone = String(phone || '').trim();
  const cleanEmail = String(email || '').trim();

  if (isSupabaseConfigured()) {
    const client = getSupabaseClient();
    if (!client) throw new Error('عميل Supabase غير متاح. تعذر إنشاء المستخدم سحابياً.');
    const { data: sessionData } = await client.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) throw new Error('انتهت جلسة المدير. سجّل الدخول مجدداً.');
    const response = await fetch(`${CONFIG.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/${CONFIG.SUPABASE_EDGE_FUNCTION}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: CONFIG.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'create',
        fullName: String(fullName).trim(),
        username: cleanUsername,
        password,
        role: role === 'admin' ? 'admin' : 'staff',
        permissions: cleanPermissions,
        phone: cleanPhone,
        email: cleanEmail,
        mustChangePassword: Boolean(mustChangePassword),
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error || `فشل إنشاء المستخدم السحابي (${response.status}).`);
    const hashed = await hashPassword(password);
    const user = insert('users', {
      fullName: String(fullName).trim(),
      username: cleanUsername,
      role: role === 'admin' ? 'admin' : 'staff',
      permissions: cleanPermissions,
      active: true,
      phone: cleanPhone,
      email: cleanEmail,
      mustChangePassword: Boolean(mustChangePassword),
      passwordChangedAt: nowIso(),
      supabaseUserId: payload.user?.id || null,
      passwordSalt: hashed.salt,
      passwordHash: hashed.hash,
      passwordIterations: hashed.iterations,
      createdBy: currentUser()?.username || 'admin',
      createdByName: currentUser()?.fullName || 'مدير',
    }, { auditAction: 'user.create' });
    return user;
  }

  const hashed = await hashPassword(password);
  const user = insert('users', {
    fullName: String(fullName).trim(),
    username: cleanUsername,
    role: role === 'admin' ? 'admin' : 'staff',
    permissions: cleanPermissions,
    active: true,
    phone: cleanPhone,
    email: cleanEmail,
    mustChangePassword: Boolean(mustChangePassword),
    passwordChangedAt: nowIso(),
    passwordSalt: hashed.salt,
    passwordHash: hashed.hash,
    passwordIterations: hashed.iterations,
    createdBy: currentUser()?.username || 'system',
    createdByName: currentUser()?.fullName || 'النظام',
  }, { auditAction: 'user.create' });
  return user;
}

export async function updateUser(id, patch) {
  const user = findById('users', id);
  if (!user) throw new Error('المستخدم غير موجود.');
  if (getCollection('users').filter(u => u.role === 'admin' && u.active !== false).length === 1 && user.role === 'admin' && patch.role && patch.role !== 'admin') {
    throw new Error('لا يمكن إزالة صلاحية المدير عن آخر مدير في النظام.');
  }
  const updates = {};
  if (patch.fullName != null) updates.fullName = String(patch.fullName).trim();
  if (patch.role != null) updates.role = patch.role === 'admin' ? 'admin' : 'staff';
  if (patch.permissions != null) updates.permissions = patch.role === 'admin' ? allPermissions() : [...new Set(patch.permissions.filter(p => ALL_PERMISSIONS.includes(p)))];
  if (patch.active != null) updates.active = Boolean(patch.active);
  if (patch.phone != null) updates.phone = String(patch.phone).trim();
  if (patch.email != null) updates.email = String(patch.email).trim();
  if (patch.mustChangePassword != null) updates.mustChangePassword = Boolean(patch.mustChangePassword);
  if (patch.password) {
    const passwordError = validatePassword(patch.password);
    if (passwordError) throw new Error(passwordError);
    const hashed = await hashPassword(patch.password);
    updates.passwordSalt = hashed.salt;
    updates.passwordHash = hashed.hash;
    updates.passwordIterations = hashed.iterations;
    updates.mustChangePassword = false;
    updates.passwordChangedAt = nowIso();
  }
  if (patch.username && normalizeUsername(patch.username) !== user.username) {
    const clean = normalizeUsername(patch.username);
    const usernameError = validateUsername(clean);
    if (usernameError) throw new Error(usernameError);
    if (getCollection('users').some(u => u.id !== id && normalizeUsername(u.username) === clean)) {
      throw new Error('اسم المستخدم مستخدم بالفعل.');
    }
    updates.username = clean;
  }
  if (isSupabaseConfigured() && user.supabaseUserId) {
    const client = getSupabaseClient();
    const { data: sessionData } = client ? await client.auth.getSession() : { data: null };
    const token = sessionData?.session?.access_token;
    if (token) {
      const response = await fetch(`${CONFIG.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/${CONFIG.SUPABASE_EDGE_FUNCTION}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: CONFIG.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'update',
          userId: user.supabaseUserId,
          fullName: updates.fullName,
          role: updates.role,
          permissions: updates.permissions,
          active: updates.active,
          phone: updates.phone,
          email: updates.email,
          mustChangePassword: updates.mustChangePassword,
          password: patch.password || undefined,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'فشل تحديث المستخدم السحابي.');
    }
  }
  const updated = update('users', id, updates, { auditAction: 'user.update' });
  if (currentUser()?.userId === id) {
    setSession({
      ...currentUser(),
      fullName: updated.fullName,
      role: updated.role,
      permissions: updated.role === 'admin' ? allPermissions() : updated.permissions,
      username: updated.username,
      mustChangePassword: updated.mustChangePassword,
    });
  }
  return updated;
}

export async function changePassword(userId, currentPassword, newPassword) {
  const user = findById('users', userId);
  if (!user) throw new Error('المستخدم غير موجود.');
  const isSelf = currentUser()?.userId === userId;
  if (isSelf) {
    const valid = await verifyPassword(currentPassword, user);
    if (!valid) throw new Error('كلمة المرور الحالية غير صحيحة.');
  } else if (!isAdmin()) {
    throw new Error('ليس لديك صلاحية تغيير كلمة مرور مستخدم آخر.');
  }
  const passwordError = validatePassword(newPassword);
  if (passwordError) throw new Error(passwordError);
  if (isSupabaseConfigured() && user.supabaseUserId) {
    const client = getSupabaseClient();
    const { data: sessionData } = client ? await client.auth.getSession() : { data: null };
    const token = sessionData?.session?.access_token;
    if (token) {
      await fetch(`${CONFIG.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/${CONFIG.SUPABASE_EDGE_FUNCTION}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: CONFIG.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'password', userId: user.supabaseUserId, password: newPassword }),
      }).catch(() => null);
    }
  }
  const hashed = await hashPassword(newPassword);
  update('users', userId, {
    passwordSalt: hashed.salt,
    passwordHash: hashed.hash,
    passwordIterations: hashed.iterations,
    mustChangePassword: false,
    passwordChangedAt: nowIso(),
  }, { auditAction: 'user.password' });
  if (isSelf) setSession({ ...currentUser(), mustChangePassword: false });
  return true;
}

export async function setUserActive(id, active) {
  if (currentUser()?.userId === id && !active) throw new Error('لا يمكنك إيقاف حسابك الحالي.');
  return updateUser(id, { active });
}

export async function deleteUser(id) {
  const user = findById('users', id);
  if (!user) throw new Error('المستخدم غير موجود.');
  if (currentUser()?.userId === id) throw new Error('لا يمكنك حذف حسابك الحالي.');
  const admins = getCollection('users').filter(u => u.role === 'admin' && u.active !== false && u.id !== id);
  if (user.role === 'admin' && admins.length === 0) {
    throw new Error('لا يمكن حذف آخر مدير في النظام.');
  }
  if (isSupabaseConfigured() && user.supabaseUserId) {
    const client = getSupabaseClient();
    const { data: sessionData } = client ? await client.auth.getSession() : { data: null };
    const token = sessionData?.session?.access_token;
    if (token) {
      const response = await fetch(`${CONFIG.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/${CONFIG.SUPABASE_EDGE_FUNCTION}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: CONFIG.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'delete', userId: user.supabaseUserId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'فشل حذف المستخدم السحابي.');
    }
  }
  remove('users', id, { hard: true, auditAction: 'user.delete' });
  return true;
}

export function isDefaultAdminPassword(user) {
  return user?.username === DEFAULT_ADMIN.username && user?.mustChangePassword;
}

export function authModeLabel() {
  if (!isSupabaseConfigured()) return 'محلي';
  const mode = currentUser()?.mode;
  if (mode === 'cloud') return 'سحابي';
  if (mode === 'offline') return 'دون اتصال';
  return 'محلي';
}

export function searchUsers(query) {
  const q = normalizeText(query);
  if (!q) return getCollection('users');
  return getCollection('users').filter(u => normalizeText(`${u.fullName} ${u.username} ${u.role}`).includes(q));
}

export { DEFAULT_ADMIN };
