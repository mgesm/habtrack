'use strict';
const assert = require('assert');
const engine = require('../js/habits.js');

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

function makeLogs(habitId, entries) {
  return entries.map(([date, status, note], idx) => ({
    id: `log-${habitId}-${idx}`,
    habit_id: habitId,
    log_date: date,
    status: status || 'done',
    note: note || ''
  }));
}

// 1. Racha diaria consecutiva + conservación de racha si hoy aún no está marcado
test('Racha diaria consecutiva y persistencia antes de marcar hoy', () => {
  const h = { id: 'h1', name: 'Leer', kind: 'build', color: '#34C759', frequency_type: 'daily', start_date: '2026-12-25' };
  const logs = makeLogs('h1', [
    ['2026-12-29', 'done'],
    ['2026-12-30', 'done'],
    ['2026-12-31', 'done']
  ]);
  engine.rebuildHabitIndexes([], [h], logs);
  const st = engine.computeHabitStats(h, '2027-01-01', 1);
  assert.strictEqual(st.currentStreak, 3);
  assert.strictEqual(st.longestStreak, 3);
  assert.strictEqual(st.totalCompletions, 3);
  assert.strictEqual(st.chainPosByDate['2026-12-29'], 1);
  assert.strictEqual(st.chainPosByDate['2026-12-31'], 3);
});

// 2. Skip mantiene viva la cadena sin sumar +1
test('Día saltado (Skip) puentea la cadena sin incrementar contador', () => {
  const h = { id: 'h2', name: 'Correr', kind: 'build', color: '#007AFF', frequency_type: 'daily', start_date: '2026-12-26' };
  const logs = makeLogs('h2', [
    ['2026-12-28', 'done'],
    ['2026-12-29', 'done'],
    ['2026-12-30', 'skipped', 'Viaje'],
    ['2026-12-31', 'done'],
    ['2027-01-01', 'done']
  ]);
  engine.rebuildHabitIndexes([], [h], logs);
  const st = engine.computeHabitStats(h, '2027-01-01', 1);
  assert.strictEqual(st.currentStreak, 4);
  assert.strictEqual(st.longestStreak, 4);
  assert.strictEqual(st.totalSkipped, 1);
  assert.strictEqual(st.totalNotes, 1);
  assert.strictEqual(st.chainPosByDate['2026-12-31'], 3);
  assert.strictEqual(st.chainPosByDate['2027-01-01'], 4);
});

// 3. Hueco real rompe la cadena y preserva récord histórico
test('Hueco no saltado reinicia racha actual pero conserva longestStreak', () => {
  const h = { id: 'h3', name: 'Meditar', kind: 'build', color: '#AF52DE', frequency_type: 'daily', start_date: '2026-12-20' };
  const logs = makeLogs('h3', [
    ['2026-12-21', 'done'],
    ['2026-12-22', 'done'],
    ['2026-12-23', 'done'],
    ['2026-12-24', 'done'],
    // 25 vacío -> rompe
    ['2026-12-31', 'done'],
    ['2027-01-01', 'done']
  ]);
  engine.rebuildHabitIndexes([], [h], logs);
  const st = engine.computeHabitStats(h, '2027-01-01', 1);
  assert.strictEqual(st.currentStreak, 2);
  assert.strictEqual(st.longestStreak, 4);
  assert.strictEqual(st.longestStart, '2026-12-21');
  assert.strictEqual(st.longestEnd, '2026-12-24');
});

// 4. Sin fines de semana (weekdays) puentea sábado y domingo
test('Frecuencia weekdays (L-V) puentea fines de semana sin romper cadena', () => {
  // 2026-12-25 = Viernes, 26 = Sábado, 27 = Domingo, 28 = Lunes
  const h = { id: 'h4', name: 'Estudiar', kind: 'build', color: '#FF9500', frequency_type: 'weekdays', start_date: '2026-12-24' };
  const logs = makeLogs('h4', [
    ['2026-12-24', 'done'],
    ['2026-12-25', 'done'],
    ['2026-12-28', 'done']
  ]);
  engine.rebuildHabitIndexes([], [h], logs);
  assert.strictEqual(engine.isScheduledDay(h, '2026-12-26'), false);
  assert.strictEqual(engine.isScheduledDay(h, '2026-12-27'), false);
  assert.strictEqual(engine.isScheduledDay(h, '2026-12-28'), true);
  const st = engine.computeHabitStats(h, '2026-12-28', 1);
  assert.strictEqual(st.currentStreak, 3);
  assert.strictEqual(st.chainPosByDate['2026-12-28'], 3);
});

// 5. Días concretos (L-X-V)
test('Frecuencia custom_days (L-X-V) puentea martes y jueves', () => {
  // 2026-12-28=Lun, 29=Mar, 30=Mie, 31=Jue, 2027-01-01=Vie
  const h = { id: 'h5', name: 'Gimnasio', kind: 'build', color: '#00C7BE', frequency_type: 'custom_days', frequency_days: [1, 3, 5], start_date: '2026-12-28' };
  const logs = makeLogs('h5', [
    ['2026-12-28', 'done'],
    ['2026-12-30', 'done'],
    ['2027-01-01', 'done']
  ]);
  engine.rebuildHabitIndexes([], [h], logs);
  const st = engine.computeHabitStats(h, '2027-01-01', 1);
  assert.strictEqual(st.currentStreak, 3);
  assert.strictEqual(st.rateAll, 100);
});

// 6. Meta semanal flexible (3 veces por semana)
test('Frecuencia weekly_target (3/sem) puentea días libres cuando se alcanza el objetivo', () => {
  // Semana Lun 2026-12-21 a Dom 2026-12-27 (3 veces) + Lun 2026-12-28
  const h = { id: 'h6', name: 'Natación', kind: 'build', color: '#32ADE6', frequency_type: 'weekly_target', weekly_target: 3, start_date: '2026-12-21' };
  const logs = makeLogs('h6', [
    ['2026-12-21', 'done'],
    ['2026-12-23', 'done'],
    ['2026-12-25', 'done'],
    ['2026-12-28', 'done']
  ]);
  engine.rebuildHabitIndexes([], [h], logs);
  const st = engine.computeHabitStats(h, '2026-12-28', 1);
  assert.strictEqual(st.currentStreak, 4);
});

// 7. Motor cromático (build ascendente vs break descendente)
test('Chromatic Chain Engine: build asciende intensidad y break descendente suaviza', () => {
  const buildHabit = { kind: 'build', color: '#34C759' };
  const b1 = engine.getCellColorStyle(buildHabit, 1, 'light');
  const b10 = engine.getCellColorStyle(buildHabit, 10, 'light');
  const b21 = engine.getCellColorStyle(buildHabit, 21, 'light');
  assert.ok(b1.alpha < b10.alpha && b10.alpha < b21.alpha, 'build debe crecer de día 1 a 21');
  assert.strictEqual(b21.alpha, 1);

  const breakHabit = { kind: 'break', break_scale: 'descending', color: '#FF3B30' };
  const r1 = engine.getCellColorStyle(breakHabit, 1, 'dark');
  const r21 = engine.getCellColorStyle(breakHabit, 21, 'dark');
  assert.ok(r1.alpha > r21.alpha, 'break descendente debe empezar más intenso y suavizarse');
});

// 8. Año bisiesto (28 Feb -> 29 Feb -> 1 Mar 2028)
test('Transición correcta por año bisiesto (2028-02-29)', () => {
  const h = { id: 'h8', name: 'Agua', kind: 'build', color: '#007AFF', frequency_type: 'daily', start_date: '2028-02-28' };
  const logs = makeLogs('h8', [
    ['2028-02-28', 'done'],
    ['2028-02-29', 'done'],
    ['2028-03-01', 'done']
  ]);
  engine.rebuildHabitIndexes([], [h], logs);
  const st = engine.computeHabitStats(h, '2028-03-01', 1);
  assert.strictEqual(st.currentStreak, 3);
});

// 9. Resumen KPI global y detección de Día Perfecto
test('computeBoardSummary calcula hoy, consistencia semanal y Día Perfecto', () => {
  const h1 = { id: 'p1', name: 'A', kind: 'build', color: '#34C759', frequency_type: 'daily', start_date: '2027-01-01' };
  const h2 = { id: 'p2', name: 'B', kind: 'build', color: '#007AFF', frequency_type: 'daily', start_date: '2027-01-01' };
  const logs = makeLogs('p1', [['2027-01-01', 'done']]).concat(makeLogs('p2', [['2027-01-01', 'done']]));
  engine.rebuildHabitIndexes([], [h1, h2], logs);
  const sum = engine.computeBoardSummary([h1, h2], '2027-01-01', 1);
  assert.strictEqual(sum.doneToday, 2);
  assert.strictEqual(sum.scheduledToday, 2);
  assert.strictEqual(sum.isPerfectDay, true);
  assert.strictEqual(sum.bestActiveStreak, 1);
});

// 10. Hábitos archivados excluidos de computeBoardSummary
test('computeBoardSummary ignora hábitos archivados', () => {
  const active = { id: 'a1', name: 'Leer', kind: 'build', color: '#34C759', frequency_type: 'daily', start_date: '2027-01-01', archived_at: null };
  const archived = { id: 'a2', name: 'Viejo', kind: 'build', color: '#FF3B30', frequency_type: 'daily', start_date: '2027-01-01', archived_at: '2027-01-01T10:00:00Z' };
  const logs = makeLogs('a1', [['2027-01-01', 'done']]).concat(makeLogs('a2', [['2027-01-01', 'done']]));
  engine.rebuildHabitIndexes([], [active, archived], logs);
  const sum = engine.computeBoardSummary([active, archived], '2027-01-01', 1);
  assert.strictEqual(sum.scheduledToday, 1);
  assert.strictEqual(sum.doneToday, 1);
  assert.strictEqual(sum.isPerfectDay, true);
});

// 11. Modo break ascendente y fallback ante hex inválido
test('Chromatic Chain Engine soporta break ascendente y color hex inválido', () => {
  const breakAsc = { kind: 'break', break_scale: 'ascending', color: '#5856D6' };
  const a1 = engine.getCellColorStyle(breakAsc, 1, 'light');
  const a21 = engine.getCellColorStyle(breakAsc, 21, 'light');
  assert.ok(a1.alpha < a21.alpha, 'break ascendente debe intensificarse con la racha');

  const badHex = { kind: 'build', color: 'not-a-hex' };
  const fallback = engine.getCellColorStyle(badHex, 21, 'light');
  assert.strictEqual(fallback.bg, 'rgba(52,199,89,1.000)');
});

// 12. Semana empezando en Domingo vs Lunes
test('htWeekStartKey respeta inicio de semana Lunes (1) y Domingo (0)', () => {
  // 2027-01-03 es Domingo
  assert.strictEqual(engine.htIsoWeekday('2027-01-03'), 7);
  assert.strictEqual(engine.htWeekStartKey('2027-01-03', 1), '2026-12-28');
  assert.strictEqual(engine.htWeekStartKey('2027-01-03', 0), '2027-01-03');
});

if (!process.exitCode) {
  console.log(`\nÉxito: ${passed} pruebas del motor de hábitos superadas.`);
}
