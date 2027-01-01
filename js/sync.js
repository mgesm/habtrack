'use strict';

// =============================================================================
// habtrack — Sincronización Multi-Dispositivo, Caché Cifrada AES-GCM,
// Cola Offline con navigator.locks, Dead-Letter Queue y Realtime (Fase 4)
// =============================================================================

var SYNC_REMOTE_TIMEOUT_MS = 15000;
var REALTIME_TABLES = ['habit_groups', 'habits', 'habit_logs'];
var SYNC_TABLE_LABELS = {
  habit_groups: 'Grupos',
  habits: 'Hábitos',
  habit_logs: 'Registros diarios'
};
var SYNC_OP_LABELS = {
  upsert: 'Guardar',
  update: 'Actualizar',
  delete: 'Eliminar'
};

var _secureDbPromise = null;
var _secureKeyPromise = null;
var _ephemeralSessionKey = null;
var _saveCacheDebounceTimer = null;

var _syncLoadInFlight = false;
var _syncLoadPromise = null;
var _syncLoadGeneration = 0;
var _lastRemoteSyncTs = 0;

var _isProcessingQueue = false;
var _offlineQueuePromise = null;
var _queueRetryCount = 0;
var _queueRetryTimer = null;
var _queueWriteGen = 0;
var _syncIssuesCache = [];

var _htRealtimeChannel = null;
var _htRealtimeTableTimer = null;
var _htRealtimeUiTimer = null;
var _rtPendingTables = Object.create(null);

var _cloudBackupStatus = null; // { latest: { created_at, status, path } | null, checkedAt: number, unavailable?: boolean }

// -----------------------------------------------------------------------------
// 1. Utilidades de estado, tiempo de espera y bloqueo multi-pestaña
// -----------------------------------------------------------------------------

function setSyncStatus(nextState) {
  syncState = nextState;
  if (typeof updateUserChrome === 'function') updateUserChrome();
  updateSyncStatusDom();
}

function withSyncTimeout(promise, ms, label) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () {
      reject(new Error(label || 'Tiempo de espera agotado'));
    }, ms || SYNC_REMOTE_TIMEOUT_MS);
    promise.then(
      function (val) { clearTimeout(t); resolve(val); },
      function (err) { clearTimeout(t); reject(err); }
    );
  });
}

function withOfflineSyncLock(uid, fn) {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    return navigator.locks.request('habtrack_sync_' + (uid || 'anon'), fn);
  }
  return fn();
}

function isActiveSyncLoad(uid, gen) {
  return !!(currentUser && currentUser.id === uid && _syncLoadGeneration === gen);
}

function queueStorageKey(uid) {
  var id = uid || (currentUser ? currentUser.id : 'anon');
  return 'ht_queue_' + id;
}

function syncIssuesStorageKey(uid) {
  var id = uid || (currentUser ? currentUser.id : 'anon');
  return 'ht_sync_issues_' + id;
}

function secureCacheFallbackKey(uid) {
  return 'ht_cache_secure_' + uid;
}

// -----------------------------------------------------------------------------
// 2. Cifrado local AES-GCM 256 bits (Web Crypto API + IndexedDB)
// -----------------------------------------------------------------------------

function bytesToBase64(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

function base64ToBytes(b64) {
  var bin = atob(b64);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function openSecureCacheDb() {
  if (_secureDbPromise) return _secureDbPromise;
  _secureDbPromise = new Promise(function (resolve, reject) {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB no disponible'));
    }
    var req = window.indexedDB.open('habtrack-secure-cache', 1);
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains('keys')) db.createObjectStore('keys');
      if (!db.objectStoreNames.contains('payloads')) db.createObjectStore('payloads');
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () {
      _secureDbPromise = null;
      reject(req.error || new Error('No se pudo abrir IndexedDB'));
    };
  });
  return _secureDbPromise;
}

function getSecureDeviceKey() {
  if (_secureKeyPromise) return _secureKeyPromise;
  _secureKeyPromise = (async function () {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      _secureKeyPromise = null;
      throw new Error('Web Crypto no disponible');
    }
    try {
      var db = await openSecureCacheDb();
      var existing = await new Promise(function (resolve, reject) {
        var r = db.transaction('keys', 'readonly').objectStore('keys').get('device-aes-key');
        r.onsuccess = function () { resolve(r.result); };
        r.onerror = function () { reject(r.error); };
      });
      if (existing) return existing;

      var generated = await crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
      await new Promise(function (resolve, reject) {
        var r = db.transaction('keys', 'readwrite').objectStore('keys').put(generated, 'device-aes-key');
        r.onsuccess = function () { resolve(); };
        r.onerror = function () { reject(r.error); };
      });
      return generated;
    } catch (_idbErr) {
      // Fallback efímero en sessionStorage para navegación privada estricta (iOS/Firefox)
      if (_ephemeralSessionKey) return _ephemeralSessionKey;
      var rawJwk = null;
      try { rawJwk = sessionStorage.getItem('ht_session_aes_jwk'); } catch (e) {}
      if (rawJwk) {
        _ephemeralSessionKey = await crypto.subtle.importKey(
          'jwk',
          JSON.parse(rawJwk),
          { name: 'AES-GCM' },
          false,
          ['encrypt', 'decrypt']
        );
        return _ephemeralSessionKey;
      }
      var sessKey = await crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        true,
        ['encrypt', 'decrypt']
      );
      try {
        var jwk = await crypto.subtle.exportKey('jwk', sessKey);
        sessionStorage.setItem('ht_session_aes_jwk', JSON.stringify(jwk));
      } catch (e2) {}
      _ephemeralSessionKey = sessKey;
      return sessKey;
    }
  })();
  return _secureKeyPromise;
}

async function saveEncryptedLocalStorage(storageKey, value) {
  try {
    var key = await getSecureDeviceKey();
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var encoded = new TextEncoder().encode(JSON.stringify(value));
    var cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, encoded);
    var envelope = {
      __enc: 1,
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(cipher))
    };
    localStorage.setItem(storageKey, JSON.stringify(envelope));
    return true;
  } catch (err) {
    return false;
  }
}

async function loadEncryptedLocalStorage(storageKey, fallback) {
  var raw = null;
  try { raw = localStorage.getItem(storageKey); } catch (e) {}
  if (!raw) return fallback;
  try {
    var parsed = JSON.parse(raw);
    if (parsed && parsed.__enc === 1 && parsed.iv && parsed.data) {
      var key = await getSecureDeviceKey();
      var plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(parsed.iv) },
        key,
        base64ToBytes(parsed.data)
      );
      return JSON.parse(new TextDecoder().decode(plain));
    }
    if (Array.isArray(parsed)) {
      saveEncryptedLocalStorage(storageKey, parsed).catch(function () {});
      return parsed;
    }
  } catch (err) {}
  return fallback;
}

async function saveSecurePayloadCache(uid, payload) {
  if (!uid) return;
  try {
    var key = await getSecureDeviceKey();
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var bytes = new TextEncoder().encode(JSON.stringify(payload));
    var cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, bytes);
    try {
      var db = await openSecureCacheDb();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction('payloads', 'readwrite');
        var r = tx.objectStore('payloads').put({ v: 1, iv: iv, data: cipher, ts: Date.now() }, uid);
        r.onsuccess = function () { resolve(); };
        r.onerror = function () { reject(r.error); };
      });
      try { localStorage.removeItem(secureCacheFallbackKey(uid)); } catch (e) {}
    } catch (_idbWriteErr) {
      var b64Env = JSON.stringify({
        v: 1,
        iv: bytesToBase64(iv),
        data: bytesToBase64(new Uint8Array(cipher)),
        ts: Date.now()
      });
      if (b64Env.length < 2400000) {
        try { localStorage.setItem(secureCacheFallbackKey(uid), b64Env); } catch (lsErr) {}
      }
    }
  } catch (err) {
    console.warn('No se pudo cifrar la caché local de habtrack:', err);
  }
}

async function readSecurePayloadCache(uid) {
  if (!uid) return null;
  var envelope = null;
  try {
    var db = await openSecureCacheDb();
    envelope = await new Promise(function (resolve) {
      var r = db.transaction('payloads', 'readonly').objectStore('payloads').get(uid);
      r.onsuccess = function () { resolve(r.result || null); };
      r.onerror = function () { resolve(null); };
    });
  } catch (e) {}

  if (!envelope) {
    try {
      var raw = localStorage.getItem(secureCacheFallbackKey(uid));
      if (raw) envelope = JSON.parse(raw);
    } catch (e2) {
      try { localStorage.removeItem(secureCacheFallbackKey(uid)); } catch (e3) {}
    }
  }
  if (!envelope) return null;

  try {
    var key = await getSecureDeviceKey();
    var ivBytes = (envelope.iv instanceof Uint8Array || envelope.iv instanceof ArrayBuffer)
      ? envelope.iv
      : base64ToBytes(envelope.iv);
    var cipherBytes = (envelope.data instanceof Uint8Array || envelope.data instanceof ArrayBuffer)
      ? envelope.data
      : base64ToBytes(envelope.data);
    var plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBytes }, key, cipherBytes);
    return JSON.parse(new TextDecoder().decode(plain));
  } catch (decErr) {
    clearSecurePayloadCache(uid);
    return null;
  }
}

function clearSecurePayloadCache(uid) {
  if (!uid) return;
  try { localStorage.removeItem(secureCacheFallbackKey(uid)); } catch (e) {}
  openSecureCacheDb().then(function (db) {
    try {
      db.transaction('payloads', 'readwrite').objectStore('payloads').delete(uid);
    } catch (e2) {}
  }).catch(function () {});
}

function currentCachePayload() {
  return {
    habit_groups: habitGroups,
    habits: habits,
    habit_logs: habitLogs
  };
}

function scheduleSaveLocalCache() {
  if (!currentUser) return;
  var uid = currentUser.id;
  clearTimeout(_saveCacheDebounceTimer);
  _saveCacheDebounceTimer = setTimeout(function () {
    if (!currentUser || currentUser.id !== uid) return;
    saveSecurePayloadCache(uid, currentCachePayload());
  }, 180);
}

function dataFingerprint() {
  try {
    return (
      habitGroups.length + ':' +
      habits.length + ':' +
      habitLogs.length + ':' +
      JSON.stringify([habitGroups, habits, habitLogs])
    );
  } catch (e) {
    return '';
  }
}

// -----------------------------------------------------------------------------
// 3. Cola Offline Cifrada, Coalescencia, Backoff y Dead-Letter Queue
// -----------------------------------------------------------------------------

function getOpNaturalKey(op) {
  if (!op || !op.table) return '';
  if (op.table === 'habit_logs') {
    var hid = op.data && op.data.habit_id ? op.data.habit_id : '';
    var dk = op.data && op.data.log_date ? String(op.data.log_date).slice(0, 10) : '';
    if (hid && dk) return 'habit_logs:' + hid + ':' + dk;
  }
  var id = op.id || (op.data && op.data.id) || '';
  return id ? (op.table + ':' + id) : '';
}

function coalesceOfflineQueue(queueArr) {
  if (!Array.isArray(queueArr) || queueArr.length <= 1) return Array.isArray(queueArr) ? queueArr : [];
  var out = [];
  var indexByKey = Object.create(null);

  for (var i = 0; i < queueArr.length; i++) {
    var op = queueArr[i];
    if (!op || !op.table) continue;
    var key = getOpNaturalKey(op);
    if (!key) {
      out.push(op);
      continue;
    }
    var prevIdx = indexByKey[key];
    if (prevIdx === undefined) {
      indexByKey[key] = out.length;
      out.push(op);
      continue;
    }
    var prev = out[prevIdx];
    if (op.table === 'habit_logs') {
      // En habit_logs toda escritura es upsert completo o delete por (habit_id, log_date): la última gana
      out[prevIdx] = op;
    } else if (op.type === 'delete') {
      out[prevIdx] = op;
    } else if (prev.type === 'upsert' && op.type === 'update') {
      out[prevIdx] = {
        table: op.table,
        type: 'upsert',
        id: prev.id,
        data: Object.assign({}, prev.data, op.data),
        ts: op.ts
      };
    } else if (prev.type === 'update' && op.type === 'update') {
      out[prevIdx] = {
        table: op.table,
        type: 'update',
        id: op.id || prev.id,
        data: Object.assign({}, prev.data, op.data),
        ts: op.ts
      };
    } else {
      out[prevIdx] = op;
    }
  }
  return out;
}

function persistOfflineQueue() {
  if (!currentUser) return Promise.resolve(false);
  offlineQueue = coalesceOfflineQueue(offlineQueue);
  var snapshot = offlineQueue.slice();
  var gen = ++_queueWriteGen;
  var key = queueStorageKey(currentUser.id);
  return saveEncryptedLocalStorage(key, snapshot).then(function (ok) {
    if (gen !== _queueWriteGen) return ok;
    updateSyncStatusDom();
    return ok;
  });
}

function getSyncIssues() {
  return _syncIssuesCache.slice();
}

function saveSyncIssues(list) {
  _syncIssuesCache = Array.isArray(list) ? list.slice() : [];
  if (currentUser) {
    saveEncryptedLocalStorage(syncIssuesStorageKey(currentUser.id), _syncIssuesCache).catch(function () {});
  }
  updateSyncStatusDom();
}

function addSyncIssue(op, errMsg) {
  var list = getSyncIssues();
  list.push({
    id: 'iss_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    op: op,
    error: String(errMsg || 'Error de sincronización'),
    date: new Date().toISOString()
  });
  saveSyncIssues(list);
}

function clearSyncIssues() {
  saveSyncIssues([]);
}

function reconcileOfflineQueueIntoMemory() {
  if (!offlineQueue || !offlineQueue.length) return;

  function applyEntityOp(arr, op) {
    var list = Array.isArray(arr) ? arr : [];
    var id = op.id || (op.data && op.data.id);
    if (op.type === 'upsert' && op.data) {
      var idx = list.findIndex(function (x) { return x && x.id === op.data.id; });
      if (idx >= 0) list[idx] = Object.assign({}, list[idx], op.data);
      else list.push(op.data);
    } else if (op.type === 'update' && id && op.data) {
      var uIdx = list.findIndex(function (x) { return x && x.id === id; });
      if (uIdx >= 0) list[uIdx] = Object.assign({}, list[uIdx], op.data);
    } else if (op.type === 'delete' && id) {
      list = list.filter(function (x) { return x && x.id !== id; });
    }
    return list;
  }

  for (var i = 0; i < offlineQueue.length; i++) {
    var op = offlineQueue[i];
    if (!op || !op.table) continue;
    if (op.table === 'habit_groups') {
      habitGroups = applyEntityOp(habitGroups, op);
    } else if (op.table === 'habits') {
      habits = applyEntityOp(habits, op);
      if (op.type === 'delete' && op.id) {
        habitLogs = habitLogs.filter(function (l) { return l && l.habit_id !== op.id; });
      }
    } else if (op.table === 'habit_logs') {
      var hid = op.data && op.data.habit_id;
      var dk = op.data && op.data.log_date ? String(op.data.log_date).slice(0, 10) : '';
      if (op.type === 'upsert' && op.data && hid && dk) {
        var lIdx = habitLogs.findIndex(function (l) {
          return l && l.habit_id === hid && String(l.log_date).slice(0, 10) === dk;
        });
        if (lIdx >= 0) habitLogs[lIdx] = Object.assign({}, habitLogs[lIdx], op.data);
        else habitLogs.push(op.data);
      } else if (op.type === 'delete') {
        habitLogs = habitLogs.filter(function (l) {
          if (!l) return false;
          if (hid && dk) return !(l.habit_id === hid && String(l.log_date).slice(0, 10) === dk);
          if (op.id) return l.id !== op.id;
          return true;
        });
      }
    }
  }
}

async function executeDirectSupabaseOp(op) {
  if (!sb || !currentUser) return { error: { message: 'Sin sesión activa' } };
  if (op.type === 'upsert') {
    var conflict = op.table === 'habit_logs' ? 'user_id,habit_id,log_date' : 'id';
    return await sb.from(op.table).upsert(op.data, { onConflict: conflict });
  }
  if (op.type === 'update') {
    return await sb.from(op.table).update(op.data).eq('id', op.id).eq('user_id', currentUser.id);
  }
  if (op.type === 'delete') {
    if (op.table === 'habit_logs' && op.data && op.data.habit_id && op.data.log_date) {
      return await sb
        .from('habit_logs')
        .delete()
        .eq('user_id', currentUser.id)
        .eq('habit_id', op.data.habit_id)
        .eq('log_date', op.data.log_date);
    }
    return await sb.from(op.table).delete().eq('id', op.id).eq('user_id', currentUser.id);
  }
  return { error: null };
}

function isTransientNetworkError(err, res) {
  if (!navigator.onLine || isOffline) return true;
  if (err && (err.name === 'TypeError' || /fetch|network|timeout|load failed/i.test(String(err.message || '')))) {
    return true;
  }
  var status = (res && (res.status || (res.error && res.error.status))) || 0;
  if (status === 0 || status === 408 || status === 429 || status >= 500) return true;
  return false;
}

function scheduleQueueRetry() {
  clearTimeout(_queueRetryTimer);
  if (!offlineQueue.length || isOffline || !navigator.onLine) return;
  _queueRetryCount = Math.min(_queueRetryCount + 1, 6);
  var baseMs = Math.min(60000, Math.pow(2, _queueRetryCount) * 1000);
  var jitterMs = Math.round(baseMs * (0.75 + Math.random() * 0.5));
  _queueRetryTimer = setTimeout(function () {
    processOfflineQueue();
  }, jitterMs);
}

function enqueueOfflineOp(op) {
  offlineQueue.push(op);
  offlineQueue = coalesceOfflineQueue(offlineQueue);
  persistOfflineQueue();
  scheduleSaveLocalCache();
  updateSyncStatusDom();
}

function processOfflineQueue() {
  if (_offlineQueuePromise) return _offlineQueuePromise;
  if (!currentUser || !sb) return Promise.resolve();
  clearTimeout(_queueRetryTimer);
  _queueRetryTimer = null;

  var uid = currentUser.id;
  _offlineQueuePromise = withOfflineSyncLock(uid, async function () {
    var persisted = await loadEncryptedLocalStorage(queueStorageKey(uid), null);
    if (Array.isArray(persisted)) {
      if (persisted.length === 0 && offlineQueue.length && !_queueWriteGen) {
        offlineQueue = [];
      } else if (persisted.length && !offlineQueue.length) {
        offlineQueue = coalesceOfflineQueue(persisted);
      } else if (persisted.length && offlineQueue.length) {
        offlineQueue = coalesceOfflineQueue(persisted.concat(offlineQueue));
      }
    }
    if (!offlineQueue.length || !navigator.onLine) {
      updateSyncStatusDom();
      return;
    }

    _isProcessingQueue = true;
    setSyncStatus('syncing');
    var batch = offlineQueue.slice();
    var processedSet = new Set();
    var abortedTransient = false;

    try {
      for (var i = 0; i < batch.length; i++) {
        var op = batch[i];
        var res = null;
        var caughtErr = null;
        try {
          if (!navigator.onLine) {
            abortedTransient = true;
            break;
          }
          res = await withSyncTimeout(executeDirectSupabaseOp(op), SYNC_REMOTE_TIMEOUT_MS, 'Timeout cola offline');
        } catch (e) {
          caughtErr = e;
        }

        if (caughtErr || !res) {
          abortedTransient = true;
          break;
        }

        if (res.error) {
          var code = res.error.code ? String(res.error.code) : '';
          if (code === '23505') {
            // Conflicto único ya satisfecho remotamente -> idempotente
            processedSet.add(op);
          } else if (isTransientNetworkError(null, res)) {
            abortedTransient = true;
            break;
          } else {
            // Error permanente (RLS, FK, constraint) -> Dead-Letter Queue
            addSyncIssue(op, res.error.message || res.error.details || code || 'Error permanente');
            processedSet.add(op);
          }
        } else {
          processedSet.add(op);
        }
      }

      offlineQueue = offlineQueue.filter(function (item) {
        return !processedSet.has(item);
      });
      await persistOfflineQueue();
      scheduleSaveLocalCache();

      var hasIssues = getSyncIssues().length > 0;
      if (!offlineQueue.length && !abortedTransient) _queueRetryCount = 0;
      setSyncStatus(offlineQueue.length || hasIssues ? 'err' : 'ok');

      if (hasIssues && processedSet.size > 0 && typeof showUndoToast === 'function') {
        showUndoToast('Incidencia al sincronizar', openSyncTrayModal, 'Revisar');
      }
    } finally {
      _isProcessingQueue = false;
      _offlineQueuePromise = null;
      if (offlineQueue.length && navigator.onLine) {
        scheduleQueueRetry();
      }
      updateSyncStatusDom();
    }
  });

  return _offlineQueuePromise;
}

// Punto de entrada invocado por persistOp() en board.js / ui.js
window.htSyncPersistOp = async function (table, opType, payload, id) {
  if (!currentUser) return { error: { message: 'Sin sesión' } };
  scheduleSaveLocalCache();

  var op = {
    table: table,
    type: opType,
    id: id || (payload && payload.id) || null,
    data: payload || null,
    ts: Date.now()
  };

  if (isOffline || !navigator.onLine || offlineQueue.length > 0) {
    enqueueOfflineOp(op);
    setSyncStatus(isOffline ? 'offline' : 'syncing');
    if (!isOffline && navigator.onLine) processOfflineQueue();
    return { error: null, queued: true };
  }

  setSyncStatus('syncing');
  var res = null;
  var caught = null;
  try {
    res = await withSyncTimeout(executeDirectSupabaseOp(op), SYNC_REMOTE_TIMEOUT_MS, 'Timeout escritura');
  } catch (err) {
    caught = err;
  }

  if (caught || !res || (res.error && isTransientNetworkError(caught, res))) {
    enqueueOfflineOp(op);
    setSyncStatus(navigator.onLine ? 'syncing' : 'offline');
    scheduleQueueRetry();
    return { error: null, queued: true };
  }

  if (res.error) {
    var code = String(res.error.code || '');
    if (code === '23505') {
      setSyncStatus(getSyncIssues().length ? 'err' : 'ok');
      return { error: null };
    }
    addSyncIssue(op, res.error.message || code);
    setSyncStatus('err');
    return res;
  }

  _lastRemoteSyncTs = Date.now();
  setSyncStatus(getSyncIssues().length ? 'err' : 'ok');
  return { error: null };
};

// -----------------------------------------------------------------------------
// 4. Carga Inicial Hidratada con Caché Cifrada + Reconciliación Remota
// -----------------------------------------------------------------------------

async function fetchPaginatedUserTable(uid, table, orderCol) {
  var all = [];
  var pageSize = 1000;
  for (var from = 0; ; from += pageSize) {
    var q = sb.from(table).select('*').eq('user_id', uid);
    if (orderCol) q = q.order(orderCol, { ascending: true });
    q = q.order('id', { ascending: true });
    var res = await q.range(from, from + pageSize - 1);
    if (res.error) throw res.error;
    var chunk = res.data || [];
    for (var i = 0; i < chunk.length; i++) all.push(chunk[i]);
    if (chunk.length < pageSize) break;
  }
  return all;
}

window.htSyncLoadData = async function (force) {
  if (!currentUser || !sb) return false;
  if (_syncLoadInFlight && _syncLoadPromise && !force) return _syncLoadPromise;
  if (
    !force &&
    !isOffline &&
    offlineQueue.length === 0 &&
    _dataLoadedForUser === currentUser.id &&
    Date.now() - _lastRemoteSyncTs < 25000
  ) {
    return true;
  }

  var uid = currentUser.id;
  var gen = ++_syncLoadGeneration;
  _syncLoadInFlight = true;
  setSyncStatus(isOffline ? 'offline' : 'syncing');

  _syncLoadPromise = (async function () {
    var paintedFromCache = false;
    var beforeSig = '';

    // 1. Hidratar cola e incidencias cifradas locales del usuario
    try {
      var pair = await Promise.all([
        loadEncryptedLocalStorage(queueStorageKey(uid), []),
        loadEncryptedLocalStorage(syncIssuesStorageKey(uid), [])
      ]);
      if (!isActiveSyncLoad(uid, gen)) return false;
      if (Array.isArray(pair[0]) && pair[0].length) {
        offlineQueue = coalesceOfflineQueue(pair[0].concat(offlineQueue));
      }
      _syncIssuesCache = Array.isArray(pair[1]) ? pair[1] : [];
      updateSyncStatusDom();
    } catch (e) {}

    // 2. Pintado instantáneo desde caché cifrada IndexedDB (arranque en frío u offline)
    if (_dataLoadedForUser !== uid || isOffline) {
      try {
        var cached = await readSecurePayloadCache(uid);
        if (cached && isActiveSyncLoad(uid, gen)) {
          habitGroups = Array.isArray(cached.habit_groups) ? cached.habit_groups : [];
          habits = Array.isArray(cached.habits) ? cached.habits : [];
          habitLogs = Array.isArray(cached.habit_logs) ? cached.habit_logs : [];
          reconcileOfflineQueueIntoMemory();
          rebuildHabitIndexes(habitGroups, habits, habitLogs);
          _dataLoadedForUser = uid;
          beforeSig = dataFingerprint();
          paintedFromCache = true;
          hideLoadingOverlay();
          renderCurrentView();
        }
      } catch (cacheErr) {}
    } else {
      beforeSig = dataFingerprint();
    }

    // 3. Suscribir Realtime si aún no está activo para este usuario
    subscribeHabtrackRealtime();

    if (isOffline || !navigator.onLine) {
      _syncLoadInFlight = false;
      _syncLoadPromise = null;
      setSyncStatus('offline');
      return paintedFromCache;
    }

    // 4. Vaciar primero la cola offline antes de leer de Supabase
    try {
      if (offlineQueue.length) {
        await withSyncTimeout(processOfflineQueue(), SYNC_REMOTE_TIMEOUT_MS, 'Timeout vaciando cola offline');
      }
      if (!isActiveSyncLoad(uid, gen)) return false;

      var results = await withSyncTimeout(
        Promise.all([
          fetchPaginatedUserTable(uid, 'habit_groups', 'sort_order'),
          fetchPaginatedUserTable(uid, 'habits', 'sort_order'),
          fetchPaginatedUserTable(uid, 'habit_logs', 'log_date')
        ]),
        SYNC_REMOTE_TIMEOUT_MS,
        'Timeout sincronizando datos'
      );
      if (!isActiveSyncLoad(uid, gen)) return false;

      habitGroups = results[0];
      habits = results[1];
      habitLogs = results[2];
      reconcileOfflineQueueIntoMemory();
      rebuildHabitIndexes(habitGroups, habits, habitLogs);
      _dataLoadedForUser = uid;

      var afterSig = dataFingerprint();
      if (!paintedFromCache || afterSig !== beforeSig) {
        scheduleSaveLocalCache();
        if (!document.querySelector('#modalRoot .modal-bg.visible')) {
          renderCurrentView();
        }
      }

      _lastRemoteSyncTs = Date.now();
      setSyncStatus(offlineQueue.length || getSyncIssues().length ? 'err' : 'ok');
      return true;
    } catch (err) {
      console.error('Error sincronizando habtrack:', err);
      setSyncStatus(isOffline ? 'offline' : 'err');
      if (err && err.code === '42P01') {
        showSuccessToast('Ejecuta primero la migración SQL inicial en Supabase');
      } else if (!paintedFromCache && !isOffline) {
        showSuccessToast('No se pudo conectar con Supabase');
      }
      return paintedFromCache;
    } finally {
      _syncLoadInFlight = false;
      _syncLoadPromise = null;
      hideLoadingOverlay();
      updateSyncStatusDom();
    }
  })();

  return _syncLoadPromise;
};

// -----------------------------------------------------------------------------
// 5. Supabase Realtime (Sincronización en Vivo Multi-Dispositivo)
// -----------------------------------------------------------------------------

function getTableArray(table) {
  if (table === 'habit_groups') return habitGroups;
  if (table === 'habits') return habits;
  if (table === 'habit_logs') return habitLogs;
  return null;
}

function setTableArray(table, nextArr) {
  if (table === 'habit_groups') habitGroups = nextArr;
  else if (table === 'habits') habits = nextArr;
  else if (table === 'habit_logs') habitLogs = nextArr;
}

function scheduleRealtimeUiUpdate() {
  clearTimeout(_htRealtimeUiTimer);
  _htRealtimeUiTimer = setTimeout(function () {
    if (!currentUser) return;
    reconcileOfflineQueueIntoMemory();
    rebuildHabitIndexes(habitGroups, habits, habitLogs);
    scheduleSaveLocalCache();
    _lastRemoteSyncTs = Date.now();
    setSyncStatus(offlineQueue.length || getSyncIssues().length ? 'err' : 'ok');
    // No cerrar ni pisar un modal activo mientras el usuario escribe
    if (!document.querySelector('#modalRoot .modal-bg.visible')) {
      var activeEl = document.activeElement;
      if (!activeEl || activeEl.id !== 'analyticsNotesSearch') {
        renderCurrentView();
      }
    }
  }, 220);
}

async function resyncSingleRealtimeTable(table) {
  if (!currentUser || isOffline || offlineQueue.length || _syncLoadInFlight) return;
  var uid = currentUser.id;
  try {
    var orderCol = table === 'habit_logs' ? 'log_date' : 'sort_order';
    var rows = await withSyncTimeout(
      fetchPaginatedUserTable(uid, table, orderCol),
      SYNC_REMOTE_TIMEOUT_MS,
      'Sync tabla ' + table
    );
    if (!currentUser || currentUser.id !== uid) return;
    setTableArray(table, rows);
    scheduleRealtimeUiUpdate();
  } catch (e) {}
}

function scheduleTableResync(table) {
  if (isOffline || offlineQueue.length || _syncLoadInFlight) return;
  _rtPendingTables[table] = true;
  clearTimeout(_htRealtimeTableTimer);
  _htRealtimeTableTimer = setTimeout(function () {
    var tables = Object.keys(_rtPendingTables);
    _rtPendingTables = Object.create(null);
    tables.forEach(function (t) { resyncSingleRealtimeTable(t); });
  }, 380);
}

function handleRealtimeChange(table, payload) {
  if (!currentUser || isOffline || _isProcessingQueue || offlineQueue.length || _syncLoadInFlight) return;
  var ev = payload && payload.eventType;
  var arr = getTableArray(table);
  if (!arr || !ev) {
    scheduleTableResync(table);
    return;
  }

  if (ev === 'INSERT' || ev === 'UPDATE') {
    var row = payload.new;
    if (!row || !row.id) {
      scheduleTableResync(table);
      return;
    }
    if (row.user_id && row.user_id !== currentUser.id) return;

    var idx = -1;
    if (table === 'habit_logs' && row.habit_id && row.log_date) {
      var rdk = String(row.log_date).slice(0, 10);
      idx = arr.findIndex(function (x) {
        return x && (x.id === row.id || (x.habit_id === row.habit_id && String(x.log_date).slice(0, 10) === rdk));
      });
    } else {
      idx = arr.findIndex(function (x) { return x && x.id === row.id; });
    }

    if (idx >= 0) arr[idx] = Object.assign({}, arr[idx], row);
    else arr.push(row);
    scheduleRealtimeUiUpdate();
    return;
  }

  if (ev === 'DELETE') {
    var oldRow = payload.old;
    if (!oldRow || !oldRow.id) {
      scheduleTableResync(table);
      return;
    }
    var beforeLen = arr.length;
    var filtered = arr.filter(function (x) { return x && x.id !== oldRow.id; });
    if (filtered.length !== beforeLen) {
      setTableArray(table, filtered);
      if (table === 'habits') {
        habitLogs = habitLogs.filter(function (l) { return l && l.habit_id !== oldRow.id; });
      }
      scheduleRealtimeUiUpdate();
    }
    return;
  }

  scheduleTableResync(table);
}

var _subscribedRealtimeUid = '';
function subscribeHabtrackRealtime() {
  if (!currentUser || !sb || typeof sb.channel !== 'function') return;
  if (_htRealtimeChannel && _subscribedRealtimeUid === currentUser.id) return;
  unsubscribeHabtrackRealtime();

  var uid = currentUser.id;
  _subscribedRealtimeUid = uid;
  var ch = sb.channel('habtrack-' + uid);

  REALTIME_TABLES.forEach(function (tbl) {
    // INSERT y UPDATE filtrados por user_id
    ch = ch.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: tbl, filter: 'user_id=eq.' + uid },
      function (payload) { handleRealtimeChange(tbl, payload); }
    );
    ch = ch.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: tbl, filter: 'user_id=eq.' + uid },
      function (payload) { handleRealtimeChange(tbl, payload); }
    );
    // DELETE sin filtro de columna porque REPLICA IDENTITY DEFAULT solo envía old.id (RLS ya filtra por propietario)
    ch = ch.on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: tbl },
      function (payload) { handleRealtimeChange(tbl, payload); }
    );
  });

  ch.subscribe();
  _htRealtimeChannel = ch;
}

function unsubscribeHabtrackRealtime() {
  _subscribedRealtimeUid = '';
  clearTimeout(_htRealtimeTableTimer);
  clearTimeout(_htRealtimeUiTimer);
  _rtPendingTables = Object.create(null);
  if (_htRealtimeChannel && sb && typeof sb.removeChannel === 'function') {
    try { sb.removeChannel(_htRealtimeChannel); } catch (e) {}
  }
  _htRealtimeChannel = null;
}

// -----------------------------------------------------------------------------
// 6. Bandeja de Sincronización, Rescate JSON, Limpieza de Caché y SignOut Seguro
// -----------------------------------------------------------------------------

function getPendingSyncTotal() {
  return offlineQueue.length + getSyncIssues().length;
}

function updateSyncStatusDom() {
  var qCount = offlineQueue.length;
  var iCount = getSyncIssues().length;
  var total = qCount + iCount;

  document.querySelectorAll('.sync-tray-badge').forEach(function (el) {
    el.textContent = total > 0 ? String(total) : '';
    el.classList.toggle('is-hidden', total === 0);
    el.classList.toggle('is-danger', iCount > 0);
  });

  var subEl = document.getElementById('settingsSyncSummary');
  if (subEl) {
    if (isOffline) {
      subEl.textContent = qCount
        ? 'Sin conexión · ' + qCount + ' cambio(s) en cola cifrada'
        : 'Sin conexión · operando con caché cifrada';
    } else if (_syncLoadInFlight || _isProcessingQueue || syncState === 'syncing') {
      subEl.textContent = 'Sincronizando con Supabase...';
    } else if (iCount > 0) {
      subEl.textContent = iCount + ' incidencia(s) requieren revisión';
    } else if (qCount > 0) {
      subEl.textContent = qCount + ' cambio(s) pendientes de envío';
    } else {
      subEl.textContent = 'Todo sincronizado en tiempo real · caché AES-GCM activa';
    }
  }
}

function describeQueuedOp(op) {
  if (!op) return 'Operación';
  var tbl = SYNC_TABLE_LABELS[op.table] || op.table || 'Datos';
  var verb = SYNC_OP_LABELS[op.type] || op.type || 'Acción';
  var detail = '';
  if (op.data) {
    if (op.data.name) detail = op.data.name;
    else if (op.data.log_date) {
      var h = op.data.habit_id && _habitById[op.data.habit_id];
      detail = (h ? h.name + ' · ' : '') + formatShortDateEs(String(op.data.log_date).slice(0, 10));
    }
  }
  return verb + ' · ' + (detail || tbl);
}

function openSyncTrayModal() {
  var issues = getSyncIssues();
  var qLen = offlineQueue.length;
  var total = qLen + issues.length;
  var root = document.getElementById('modalRoot');
  if (!root) return;

  var listHtml = '';
  if (total === 0) {
    listHtml =
      '<div class="sync-tray-ok">' +
        '<div class="sync-tray-ok-icon">' + renderHabitIconSvg('check', 24) + '</div>' +
        '<div class="row-title">Todos tus datos están sincronizados</div>' +
        '<div class="row-sub">La caché local está protegida con cifrado AES-GCM de 256 bits.</div>' +
      '</div>';
  } else {
    listHtml = '<div class="sync-tray-list">';
    offlineQueue.forEach(function (op) {
      listHtml +=
        '<div class="sync-tray-item">' +
          '<div>' +
            '<div class="row-title" style="font-size:13px;">' + htmlEscape(describeQueuedOp(op)) + '</div>' +
            '<div class="row-sub" style="font-size:12px;">Pendiente en cola cifrada · ' + htmlEscape(SYNC_TABLE_LABELS[op.table] || op.table) + '</div>' +
          '</div>' +
          '<span class="sync-pill-amber">En cola</span>' +
        '</div>';
    });
    issues.forEach(function (iss) {
      listHtml +=
        '<div class="sync-tray-item is-issue">' +
          '<div>' +
            '<div class="row-title" style="font-size:13px;color:var(--red);">' + htmlEscape(describeQueuedOp(iss.op)) + '</div>' +
            '<div class="row-sub" style="font-size:12px;color:var(--red);">' + htmlEscape(iss.error) + '</div>' +
          '</div>' +
          '<span class="sync-pill-red tabular-nums">' + new Date(iss.date).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) + '</span>' +
        '</div>';
    });
    listHtml += '</div>';
  }

  root.innerHTML =
    '<div class="modal-bg visible" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="syncTrayTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="modal-head">' +
          '<div>' +
            '<div class="section-kicker" style="margin:0;color:var(--brand-accent);">Sincronización</div>' +
            '<h2 class="modal-title" id="syncTrayTitle">Bandeja de operaciones (' + total + ')</h2>' +
          '</div>' +
          '<button type="button" class="icon-btn-sm" data-action="close-modal" aria-label="Cerrar">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
        '</div>' +
        listHtml +
        '<div class="sync-tray-actions">' +
          (total > 0
            ? '<button type="button" class="btn-primary" data-action="retry-sync-queue">Sincronizar ahora</button>'
            : '') +
          (issues.length > 0
            ? '<button type="button" class="btn-secondary" data-action="retry-sync-issues">Reintentar incidencias (' + issues.length + ')</button>'
            : '') +
          (total > 0
            ? '<button type="button" class="btn-secondary" data-action="download-sync-rescue">Descargar JSON de rescate</button>'
            : '') +
          (issues.length > 0
            ? '<button type="button" class="btn-danger-soft" data-action="clear-sync-issues">Descartar incidencias</button>'
            : '') +
          '<button type="button" class="btn-secondary" data-action="close-modal">Cerrar</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  lockBodyScroll();
}

async function retrySyncQueueNow() {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Sin conexión · conéctate para sincronizar');
    return;
  }
  await processOfflineQueue();
  var ok = await window.htSyncLoadData(true);
  closeActiveModal();
  if (ok && getPendingSyncTotal() === 0) {
    showSuccessToast('Sincronización completada');
  } else {
    openSyncTrayModal();
    showSuccessToast('Aún quedan operaciones pendientes');
  }
}

async function retrySyncIssuesNow() {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Sin conexión · conéctate para reintentar');
    return;
  }
  var issues = getSyncIssues();
  issues.forEach(function (iss) {
    if (iss && iss.op) offlineQueue.push(iss.op);
  });
  offlineQueue = coalesceOfflineQueue(offlineQueue);
  saveSyncIssues([]);
  await persistOfflineQueue();
  await retrySyncQueueNow();
}

function downloadSyncRescueJson() {
  var payload = {
    app: 'habtrack',
    type: 'sync_rescue',
    exported_at: new Date().toISOString(),
    queue: offlineQueue,
    issues: getSyncIssues(),
    snapshot: currentCachePayload()
  };
  var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'habtrack_rescate_sync_' + todayKey() + '.json';
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  showSuccessToast('JSON de rescate descargado');
}

async function forceResyncNow() {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Sin conexión · usando caché local cifrada');
    return;
  }
  var ok = await window.htSyncLoadData(true);
  showSuccessToast(ok ? 'Datos sincronizados' : 'No se pudo completar la sincronización');
}

async function clearEncryptedCacheAndResync() {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Conéctate a internet antes de limpiar la caché');
    return;
  }
  if (!currentUser) return;
  if (offlineQueue.length) {
    await processOfflineQueue();
  }
  clearSecurePayloadCache(currentUser.id);
  _lastRemoteSyncTs = 0;
  var ok = await window.htSyncLoadData(true);
  if (activeTab === 3) renderCurrentView();
  showSuccessToast(ok ? 'Caché cifrada regenerada y sincronizada' : 'Error al resincronizar');
}

async function safeSignOutUser() {
  if (!sb) return;
  var uid = currentUser ? currentUser.id : '';
  if (offlineQueue.length && !isOffline && navigator.onLine) {
    await processOfflineQueue();
  }
  var preserveQueue = false;
  if (offlineQueue.length > 0) {
    var ok = window.confirm(
      'Hay ' + offlineQueue.length +
      ' cambio(s) pendientes sin enviar a la nube.\n\nAceptar: cerrar sesión conservando la cola cifrada en este dispositivo para cuando vuelvas a entrar.\nCancelar: permanecer en habtrack.'
    );
    if (!ok) return;
    preserveQueue = true;
  }

  unsubscribeHabtrackRealtime();
  clearTimeout(_queueRetryTimer);
  clearTimeout(_saveCacheDebounceTimer);

  if (uid) {
    clearSecurePayloadCache(uid);
    if (!preserveQueue) {
      try { localStorage.removeItem(queueStorageKey(uid)); } catch (e) {}
      try { localStorage.removeItem(syncIssuesStorageKey(uid)); } catch (e2) {}
    }
  }
  try { sessionStorage.removeItem('ht_session_aes_jwk'); } catch (e3) {}
  _secureKeyPromise = null;
  _ephemeralSessionKey = null;
  _syncLoadGeneration++;
  _syncLoadInFlight = false;
  _syncLoadPromise = null;
  _lastRemoteSyncTs = 0;
  _dataLoadedForUser = '';
  _cloudBackupStatus = null;
  if (!preserveQueue) offlineQueue = [];
  _syncIssuesCache = [];

  currentUser = null;
  habits = [];
  habitGroups = [];
  habitLogs = [];
  rebuildHabitIndexes([], [], []);

  try { await sb.auth.signOut(); } catch (e4) {}
  showAuth();
}

// Reinicio del contador de backoff al recuperar conectividad (ui.js lanza loadUserData -> htSyncLoadData)
window.addEventListener('online', function () {
  _queueRetryCount = 0;
});

// Solicitar almacenamiento persistente al navegador para proteger IndexedDB
if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
  navigator.storage.persist().catch(function () {});
}
