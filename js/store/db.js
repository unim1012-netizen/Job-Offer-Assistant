// IndexedDB 薄封装（库 joa_db，版本 1，12 个对象仓库）
import { DB_NAME, DB_VERSION, STORE_NAMES } from '../shared/constants.js';
import { AppError } from '../llm/errors.js';

function wrapErr(e) {
  if (e && e.name === 'QuotaExceededError') return new AppError('E_QUOTA');
  if (e && e.code) return e;
  return new AppError('E_STORAGE', `浏览器本地存储出错：${e?.message || e}`);
}

export function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new AppError('E_STORAGE', '当前浏览器不支持本地 IndexedDB 存储。')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(wrapErr(e)); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORE_NAMES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(wrapErr(req.error));
    req.onblocked = () => reject(new AppError('E_STORAGE', '本地数据库被另一个标签页占用，请关闭其它求职助手标签页后重试。'));
  });
}

export function idbBackend(db) {
  return {
    getAll(store) {
      return new Promise((resolve, reject) => {
        const r = db.transaction(store, 'readonly').objectStore(store).getAll();
        r.onsuccess = () => resolve(r.result || []);
        r.onerror = () => reject(wrapErr(r.error));
      });
    },
    get(store, id) {
      return new Promise((resolve, reject) => {
        const r = db.transaction(store, 'readonly').objectStore(store).get(id);
        r.onsuccess = () => resolve(r.result || null);
        r.onerror = () => reject(wrapErr(r.error));
      });
    },
    put(store, obj) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(obj);
        tx.oncomplete = () => resolve(obj);
        tx.onerror = () => reject(wrapErr(tx.error));
        tx.onabort = () => reject(wrapErr(tx.error));
      });
    },
    del(store, id) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(wrapErr(tx.error));
      });
    },
    clear(store) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(wrapErr(tx.error));
      });
    },
  };
}
