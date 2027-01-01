'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

// Crear contexto aislado simulando navegador mínimo para probar funciones puras de sync.js y export.js
const sandbox = {
  window: { innerWidth: 1280, addEventListener: () => {} },
  document: {
    addEventListener: () => {},
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: () => null,
    documentElement: { setAttribute: () => {}, removeAttribute: () => {} }
  },
  navigator: { onLine: true, storage: { persist: () => Promise.resolve(true) } },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  console,
  setTimeout,
  clearTimeout,
  Date,
  Math,
  JSON,
  Object,
  Array,
  String,
  Number,
  Boolean,
  Promise,
  Error,
  RegExp,
  Set,
  Map,
  Uint8Array,
  TextEncoder,
  TextDecoder,
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  atob: (b) => Buffer.from(b, 'base64').toString('binary')
};
sandbox.window.supabase = { createClient: () => null };
vm.createContext(sandbox);

['js/core.js', 'js/habits.js', 'js/sync.js', 'js/export.js'].forEach((rel) => {
  const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  vm.runInContext(code, sandbox, { filename: rel });
});

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`✕ ${name}:`, err.message);
    process.exitCode = 1;
  }
}

// 1. Coalescencia de cola offline en habit_logs (múltiples toques offline en la misma celda)
test('coalesceOfflineQueue colapsa múltiples cambios sobre el mismo (habit_id, log_date)', () => {
  const rawQueue = [
    { table: 'habit_logs', type: 'upsert', data: { id: '1', habit_id: 'h1', log_date: '2027-01-01', status: 'done', note: '' }, ts: 1 },
    { table: 'habit_logs', type: 'delete', data: { habit_id: 'h1', log_date: '2027-01-01' }, ts: 2 },
    { table: 'habit_logs', type: 'upsert', data: { id: '2', habit_id: 'h1', log_date: '2027-01-01', status: 'skipped', note: 'Descanso' }, ts: 3 },
    { table: 'habit_logs', type: 'upsert', data: { id: '3', habit_id: 'h2', log_date: '2027-01-01', status: 'done', note: '' }, ts: 4 }
  ];
  const coalesced = sandbox.coalesceOfflineQueue(rawQueue);
  assert.strictEqual(coalesced.length, 2);
  assert.strictEqual(coalesced[0].data.status, 'skipped');
  assert.strictEqual(coalesced[0].data.note, 'Descanso');
  assert.strictEqual(coalesced[1].data.habit_id, 'h2');
});

// 2. Coalescencia de upsert + update sobre un hábito creado offline
test('coalesceOfflineQueue fusiona upsert + update posterior del mismo hábito', () => {
  const rawQueue = [
    { table: 'habits', type: 'upsert', id: 'hab-1', data: { id: 'hab-1', name: 'Leer', sort_order: 0 }, ts: 1 },
    { table: 'habits', type: 'update', id: 'hab-1', data: { sort_order: 3, archived_at: '2027-01-01T10:00:00Z' }, ts: 2 }
  ];
  const coalesced = sandbox.coalesceOfflineQueue(rawQueue);
  assert.strictEqual(coalesced.length, 1);
  assert.strictEqual(coalesced[0].type, 'upsert');
  assert.strictEqual(coalesced[0].data.name, 'Leer');
  assert.strictEqual(coalesced[0].data.sort_order, 3);
  assert.strictEqual(coalesced[0].data.archived_at, '2027-01-01T10:00:00Z');
});

// 3. Reconciliación de cola offline en memoria sobre datos remotos
test('reconcileOfflineQueueIntoMemory reaplica cambios offline sobre lectura remota', () => {
  sandbox.habitGroups = [];
  sandbox.habits = [{ id: 'h1', name: 'Correr', sort_order: 0 }];
  sandbox.habitLogs = [{ id: 'l1', habit_id: 'h1', log_date: '2026-12-31', status: 'done', note: '' }];
  sandbox.offlineQueue = [
    { table: 'habits', type: 'update', id: 'h1', data: { name: 'Correr 5K' } },
    { table: 'habit_logs', type: 'upsert', data: { id: 'l2', habit_id: 'h1', log_date: '2027-01-01', status: 'done', note: 'Año nuevo' } }
  ];
  sandbox.reconcileOfflineQueueIntoMemory();
  assert.strictEqual(sandbox.habits[0].name, 'Correr 5K');
  assert.strictEqual(sandbox.habitLogs.length, 2);
  assert.strictEqual(sandbox.habitLogs[1].note, 'Año nuevo');
});

// 4. Protección contra CSV / Excel Formula Injection
test('sanitizeSpreadsheetCell y csvCell neutralizan fórmulas peligrosas y escapan comillas', () => {
  assert.strictEqual(sandbox.sanitizeSpreadsheetCell('=CMD()'), "'=CMD()");
  assert.strictEqual(sandbox.sanitizeSpreadsheetCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.strictEqual(sandbox.sanitizeSpreadsheetCell('-10+20'), "'-10+20");
  assert.strictEqual(sandbox.sanitizeSpreadsheetCell('@HYPERLINK()'), "'@HYPERLINK()");
  assert.strictEqual(sandbox.csvCell('Nota con "comillas", y coma'), '"Nota con ""comillas"", y coma"');
});

// 5. Normalización de JSON de importación (formato local y formato automatic-backup de Supabase)
test('normalizeImportedBackupJson acepta tanto envoltura cloud { data: ... } como raíz directa', () => {
  const cloudSample = {
    app: 'habtrack',
    version: 1,
    exported_at: '2027-01-01T12:00:00Z',
    user_id: 'u1',
    data: {
      habit_groups: [{ id: 'g1', name: 'Mañana' }],
      habits: [{ id: 'h1', name: 'Agua' }],
      habit_logs: [{ id: 'l1', habit_id: 'h1', log_date: '2027-01-01', status: 'done' }]
    }
  };
  const norm1 = sandbox.normalizeImportedBackupJson(cloudSample);
  assert.strictEqual(norm1.data.habit_groups.length, 1);
  assert.strictEqual(norm1.data.habits.length, 1);
  assert.strictEqual(norm1.data.habit_logs.length, 1);

  const flatSample = {
    habits: [{ id: 'h2', name: 'Dormir' }],
    habitLogs: []
  };
  const norm2 = sandbox.normalizeImportedBackupJson(flatSample);
  assert.strictEqual(norm2.data.habit_groups.length, 0);
  assert.strictEqual(norm2.data.habits.length, 1);
});

// 6. Coalescencia de delete posterior reemplaza upsert/update previo
test('coalesceOfflineQueue permite que delete sobrescriba upsert previo del mismo hábito', () => {
  const rawQueue = [
    { table: 'habits', type: 'upsert', id: 'h-temp', data: { id: 'h-temp', name: 'Temporal' }, ts: 1 },
    { table: 'habits', type: 'update', id: 'h-temp', data: { name: 'Temporal 2' }, ts: 2 },
    { table: 'habits', type: 'delete', id: 'h-temp', data: null, ts: 3 }
  ];
  const coalesced = sandbox.coalesceOfflineQueue(rawQueue);
  assert.strictEqual(coalesced.length, 1);
  assert.strictEqual(coalesced[0].type, 'delete');
  assert.strictEqual(coalesced[0].id, 'h-temp');
});

if (!process.exitCode) {
  console.log(`\nÉxito: ${passed} pruebas de sincronización y exportación superadas.`);
}
