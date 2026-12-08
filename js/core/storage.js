/**
 * IndexedDB persistence layer for 3M Yemen Car Care.
 *
 * The application keeps localStorage as a fast synchronous mirror, while every
 * save is also written to IndexedDB. This gives larger quota, safer storage and
 * a recovery path if the localStorage payload is cleared by the browser.
 */
import { CONFIG } from '../config.js';

const DB_NAME = '3m-yemen-car-care';
const DB_VERSION = 1;
const STORE = 'state';
const KEY = 'main';

let dbPromise = null;
let saveTimer = null;
let pendingPayload = null;

function openDatabase() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB غير متاح')); return; }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذر فتح قاعدة البيانات المحلية'));
  }).catch(err => { console.warn('IndexedDB unavailable:', err); return null; });
  return dbPromise;
}

export async function idbRead() {
  const db = await openDatabase();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

export async function idbWrite(payload) {
  const db = await openDatabase();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(payload, KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch { resolve(false); }
  });
}

export function queueIdbSave(payload) {
  pendingPayload = payload;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const next = pendingPayload;
    pendingPayload = null;
    if (next) idbWrite(next);
  }, 500);
}

export async function idbInfo() {
  const data = await idbRead();
  return data ? { available: true, bytes: new Blob([JSON.stringify(data)]).size } : { available: false, bytes: 0 };
}

/**
 * Hydrate localStorage from IndexedDB before the app state is loaded.
 * Only used when localStorage has no data (fresh browser profile, cleared
 * cache, or storage pressure evicted the synchronous mirror).
 */
export async function hydrateFromIndexedDb() {
  try {
    if (localStorage.getItem(CONFIG.STORAGE_KEY)) return false;
    const data = await idbRead();
    if (!data || typeof data !== 'object') return false;
    localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (err) {
    console.warn('IndexedDB hydration skipped:', err);
    return false;
  }
}
