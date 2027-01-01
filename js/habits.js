'use strict';

// =============================================================================
// habtrack — Motor de Hábitos, Rachas, Frecuencias y Color Progresivo (Fase 2)
// Módulo puro y determinista (compatible con navegador y Node.js para tests).
// =============================================================================

var _logsByHabitDate = Object.create(null);
var _logsByDate = Object.create(null);
var _habitById = Object.create(null);
var _groupById = Object.create(null);
var _statsCache = Object.create(null);
var _statsCacheRefDate = '';

function htPad(n) {
  return String(n).padStart(2, '0');
}

function htParseDateKey(key) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), 12, 0, 0);
}

function htToDateKey(d) {
  return d.getFullYear() + '-' + htPad(d.getMonth() + 1) + '-' + htPad(d.getDate());
}

function htAddDays(dateKey, delta) {
  var d = htParseDateKey(dateKey);
  if (!d) return dateKey;
  d.setDate(d.getDate() + delta);
  return htToDateKey(d);
}

function htIsoWeekday(dateKey) {
  var d = htParseDateKey(dateKey);
  if (!d) return 1;
  var day = d.getDay();
  return day === 0 ? 7 : day; // 1=Lun .. 7=Dom
}

function htWeekStartKey(dateKey, weekStartPref) {
  // weekStartPref: 1 = Lunes (ISO), 0 = Domingo
  var d = htParseDateKey(dateKey);
  if (!d) return dateKey;
  var dow = d.getDay(); // 0=Dom, 1=Lun .. 6=Sab
  var diff = weekStartPref === 0 ? dow : (dow === 0 ? 6 : dow - 1);
  d.setDate(d.getDate() - diff);
  return htToDateKey(d);
}

function htDiffDays(fromKey, toKey) {
  var a = htParseDateKey(fromKey);
  var b = htParseDateKey(toKey);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function rebuildHabitIndexes(groupsArr, habitsArr, logsArr) {
  var gList = Array.isArray(groupsArr) ? groupsArr : (typeof habitGroups !== 'undefined' ? habitGroups : []);
  var hList = Array.isArray(habitsArr) ? habitsArr : (typeof habits !== 'undefined' ? habits : []);
  var lList = Array.isArray(logsArr) ? logsArr : (typeof habitLogs !== 'undefined' ? habitLogs : []);

  _groupById = Object.create(null);
  for (var gi = 0; gi < gList.length; gi++) {
    if (gList[gi] && gList[gi].id) _groupById[gList[gi].id] = gList[gi];
  }

  _habitById = Object.create(null);
  for (var hi = 0; hi < hList.length; hi++) {
    if (hList[hi] && hList[hi].id) _habitById[hList[hi].id] = hList[hi];
  }

  _logsByHabitDate = Object.create(null);
  _logsByDate = Object.create(null);
  for (var li = 0; li < lList.length; li++) {
    var log = lList[li];
    if (!log || !log.habit_id || !log.log_date) continue;
    var dk = String(log.log_date).slice(0, 10);
    if (!_logsByHabitDate[log.habit_id]) _logsByHabitDate[log.habit_id] = Object.create(null);
    _logsByHabitDate[log.habit_id][dk] = log;
    if (!_logsByDate[dk]) _logsByDate[dk] = [];
    _logsByDate[dk].push(log);
  }

  _statsCache = Object.create(null);
  _statsCacheRefDate = '';
}

function invalidateHabitStatsCache(habitId) {
  if (habitId) {
    delete _statsCache[habitId];
  } else {
    _statsCache = Object.create(null);
  }
}

function getHabitLog(habitId, dateKey) {
  var map = _logsByHabitDate[habitId];
  return map ? map[dateKey] || null : null;
}

function getHabitLogsMap(habitId) {
  return _logsByHabitDate[habitId] || Object.create(null);
}

function isScheduledDay(habit, dateKey) {
  if (!habit) return true;
  var freq = habit.frequency_type || 'daily';
  if (freq === 'daily' || freq === 'weekly_target') return true;
  var wd = htIsoWeekday(dateKey);
  if (freq === 'weekdays') return wd >= 1 && wd <= 5;
  if (freq === 'custom_days') {
    var days = Array.isArray(habit.frequency_days) && habit.frequency_days.length
      ? habit.frequency_days
      : [1, 2, 3, 4, 5, 6, 7];
    return days.indexOf(wd) !== -1;
  }
  return true;
}

function describeHabitFrequency(habit) {
  if (!habit) return 'Diario';
  var freq = habit.frequency_type || 'daily';
  if (freq === 'daily') return 'Todos los días';
  if (freq === 'weekdays') return 'Lunes a viernes';
  if (freq === 'weekly_target') {
    var t = Math.max(1, Math.min(7, parseInt(habit.weekly_target, 10) || 3));
    return t + (t === 1 ? ' vez / semana' : ' veces / semana');
  }
  if (freq === 'custom_days') {
    var labels = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
    var days = Array.isArray(habit.frequency_days) ? habit.frequency_days.slice().sort(function (a, b) { return a - b; }) : [];
    if (!days.length || days.length === 7) return 'Todos los días';
    return days.map(function (d) { return labels[d - 1] || ''; }).filter(Boolean).join(' · ');
  }
  return 'Todos los días';
}

function computeHabitStats(habit, refDateKey, weekStartPref, logsMapOverride) {
  var ref = refDateKey || (typeof todayKey === 'function' ? todayKey() : htToDateKey(new Date()));
  var wStart = typeof weekStartPref === 'number' ? weekStartPref : (typeof getWeekStartPref === 'function' ? getWeekStartPref() : 1);

  if (!logsMapOverride && _statsCacheRefDate === ref + '|' + wStart && _statsCache[habit.id]) {
    return _statsCache[habit.id];
  }
  if (!logsMapOverride && _statsCacheRefDate !== ref + '|' + wStart) {
    _statsCache = Object.create(null);
    _statsCacheRefDate = ref + '|' + wStart;
  }

  var logsMap = logsMapOverride || getHabitLogsMap(habit.id);
  var logDates = Object.keys(logsMap).sort();

  var startKey = habit.start_date ? String(habit.start_date).slice(0, 10) : ref;
  if (logDates.length && logDates[0] < startKey) {
    startKey = logDates[0];
  }
  var endKey = ref;
  if (logDates.length && logDates[logDates.length - 1] > endKey) {
    endKey = logDates[logDates.length - 1];
  }

  var totalCompletions = 0;
  var totalSkipped = 0;
  var totalNotes = 0;
  var weeklyDoneCounts = Object.create(null);
  var weeklySkippedCounts = Object.create(null);

  for (var i = 0; i < logDates.length; i++) {
    var ldk = logDates[i];
    var lg = logsMap[ldk];
    if (!lg) continue;
    if (lg.note && String(lg.note).trim()) totalNotes++;
    var wk = htWeekStartKey(ldk, wStart);
    if (lg.status === 'done') {
      totalCompletions++;
      weeklyDoneCounts[wk] = (weeklyDoneCounts[wk] || 0) + 1;
    } else if (lg.status === 'skipped') {
      totalSkipped++;
      weeklySkippedCounts[wk] = (weeklySkippedCounts[wk] || 0) + 1;
    }
  }

  var chainPosByDate = Object.create(null);
  var runningChain = 0;
  var longestStreak = 0;
  var longestStart = null;
  var longestEnd = null;
  var curChainStart = null;

  var freqType = habit.frequency_type || 'daily';
  var weeklyTarget = Math.max(1, Math.min(7, parseInt(habit.weekly_target, 10) || 7));

  var spanDays = htDiffDays(startKey, endKey);
  if (spanDays < 0) spanDays = 0;
  // Límite defensivo de 20 años (~7305 días) frente a fechas corruptas
  if (spanDays > 7305) {
    startKey = htAddDays(endKey, -7305);
    spanDays = 7305;
  }

  var refRunningChain = 0;
  var refYesterdayChain = 0;
  var yesterdayKey = htAddDays(ref, -1);

  for (var offset = 0; offset <= spanDays; offset++) {
    var dk = htAddDays(startKey, offset);
    var log = logsMap[dk] || null;
    var status = log ? log.status : null;

    if (status === 'done') {
      if (runningChain === 0) curChainStart = dk;
      runningChain++;
      chainPosByDate[dk] = runningChain;
      if (runningChain > longestStreak) {
        longestStreak = runningChain;
        longestStart = curChainStart;
        longestEnd = dk;
      }
    } else if (status === 'skipped') {
      // Skip puentea la cadena sin sumar ni romper
    } else {
      // Día vacío: evaluar si se puentea por descanso o por meta semanal cumplida
      var isRestBridge = false;
      if (freqType === 'weekdays' || freqType === 'custom_days') {
        isRestBridge = !isScheduledDay(habit, dk);
      } else if (freqType === 'weekly_target') {
        var wkKey = htWeekStartKey(dk, wStart);
        var weekEndKey = htAddDays(wkKey, 6);
        var doneInWeek = (weeklyDoneCounts[wkKey] || 0) + (weeklySkippedCounts[wkKey] || 0);
        // Si la semana ya cumplió su objetivo, o aún está en curso (hasta ref) y todavía quedan días posibles
        if (doneInWeek >= weeklyTarget) {
          isRestBridge = true;
        } else if (dk <= ref && weekEndKey >= ref) {
          var remainingDaysInWeek = htDiffDays(dk, weekEndKey); // días después de dk en la semana
          var needed = weeklyTarget - doneInWeek;
          if (remainingDaysInWeek >= needed) {
            isRestBridge = true;
          }
        }
      }

      if (!isRestBridge && dk < ref) {
        runningChain = 0;
        curChainStart = null;
      }
    }

    if (dk === yesterdayKey) {
      refYesterdayChain = runningChain;
    }
    if (dk === ref) {
      refRunningChain = runningChain;
    }
  }

  // Racha activa en ref: si hoy está marcado o saltado usamos refRunningChain;
  // si hoy aún no está marcado, conservamos la cadena viva de ayer (no penaliza antes de acabar el día).
  var refLog = logsMap[ref] || null;
  var currentStreak = refLog ? refRunningChain : (refRunningChain > 0 ? refRunningChain : refYesterdayChain);

  // Tasas de cumplimiento (7 días, 30 días, total desde start_date)
  function calcRate(windowStartKey) {
    var effStart = habit.start_date ? String(habit.start_date).slice(0, 10) : startKey;
    if (windowStartKey > effStart) effStart = windowStartKey;
    if (effStart > ref) return 0;

    if (freqType === 'weekly_target') {
      var daysCount = htDiffDays(effStart, ref) + 1;
      var doneCount = 0;
      var skipCount = 0;
      for (var dIdx = 0; dIdx < daysCount; dIdx++) {
        var dKey = htAddDays(effStart, dIdx);
        var l = logsMap[dKey];
        if (l && l.status === 'done') doneCount++;
        else if (l && l.status === 'skipped') skipCount++;
      }
      var expected = Math.max(1, Math.round((daysCount / 7) * weeklyTarget) - skipCount);
      return Math.min(100, Math.round((doneCount / expected) * 100));
    }

    var totalDays = htDiffDays(effStart, ref) + 1;
    var scheduled = 0;
    var completed = 0;
    for (var k = 0; k < totalDays; k++) {
      var curKey = htAddDays(effStart, k);
      var lg2 = logsMap[curKey];
      if (lg2 && lg2.status === 'skipped') continue;
      if (isScheduledDay(habit, curKey)) {
        scheduled++;
        if (lg2 && lg2.status === 'done') completed++;
      } else if (lg2 && lg2.status === 'done') {
        completed++;
        scheduled++;
      }
    }
    if (scheduled === 0) return 0;
    return Math.min(100, Math.round((completed / scheduled) * 100));
  }

  var result = {
    currentStreak: currentStreak,
    longestStreak: longestStreak,
    longestStart: longestStart,
    longestEnd: longestEnd,
    totalCompletions: totalCompletions,
    totalSkipped: totalSkipped,
    totalNotes: totalNotes,
    chainPosByDate: chainPosByDate,
    rate7: calcRate(htAddDays(ref, -6)),
    rate30: calcRate(htAddDays(ref, -29)),
    rateAll: calcRate(habit.start_date ? String(habit.start_date).slice(0, 10) : startKey)
  };

  if (!logsMapOverride && habit.id) {
    _statsCache[habit.id] = result;
  }
  return result;
}

// =============================================================================
// Motor de Color Progresivo ("Chromatic Chain Engine")
// =============================================================================

function hexToRgbTuple(hex) {
  var h = String(hex || '#34C759').replace('#', '').trim();
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (!/^[0-9A-Fa-f]{6}$/.test(h)) return [52, 199, 89];
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16)
  ];
}

function getCellColorStyle(habit, chainPos, theme) {
  var pos = Math.max(1, parseInt(chainPos, 10) || 1);
  var isDark = theme === 'dark';
  var rgb = hexToRgbTuple(habit && habit.color);

  // Curva logarítmica suave: alcanza plenitud tonal (1.0) en el día 21
  var t = Math.min(1, Math.log(pos + 1) / Math.log(22));

  // Modo Romper Mal Hábito con escala descendente (everyday Break Habit)
  var isBreakDesc = habit && habit.kind === 'break' && habit.break_scale !== 'ascending';
  var intensity = isBreakDesc ? (1 - t * 0.68) : t;

  var minAlpha = isDark ? 0.30 : 0.26;
  var maxAlpha = isDark ? 0.96 : 1.00;
  var alpha = minAlpha + intensity * (maxAlpha - minAlpha);
  var borderAlpha = Math.min(1, alpha + 0.16);

  var bg = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(3) + ')';
  var border = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + borderAlpha.toFixed(3) + ')';

  // Luminancia relativa aproximada para decidir contraste de micro-punto de nota
  var lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  var dotColor = (alpha > 0.58 && lum < 0.72) ? 'rgba(255,255,255,0.92)' : (isDark ? 'rgba(255,255,255,0.88)' : 'rgba(28,28,30,0.75)');

  return {
    bg: bg,
    border: border,
    dotColor: dotColor,
    intensity: Number(intensity.toFixed(3)),
    alpha: Number(alpha.toFixed(3))
  };
}

// Resumen global para las 3 tarjetas KPI del Tablero
function computeBoardSummary(activeHabits, refDateKey, weekStartPref) {
  var ref = refDateKey || (typeof todayKey === 'function' ? todayKey() : htToDateKey(new Date()));
  var list = Array.isArray(activeHabits) ? activeHabits : [];
  var scheduledToday = 0;
  var doneToday = 0;
  var bestActiveStreak = 0;
  var rateSum = 0;
  var rateCount = 0;

  for (var i = 0; i < list.length; i++) {
    var h = list[i];
    if (!h || h.archived_at) continue;
    var st = computeHabitStats(h, ref, weekStartPref);
    if (st.currentStreak > bestActiveStreak) bestActiveStreak = st.currentStreak;
    rateSum += st.rate7;
    rateCount++;

    var todayLog = getHabitLog(h.id, ref);
    var isSkippedToday = todayLog && todayLog.status === 'skipped';
    var isDoneToday = todayLog && todayLog.status === 'done';
    if (!isSkippedToday && (isScheduledDay(h, ref) || isDoneToday)) {
      scheduledToday++;
      if (isDoneToday) doneToday++;
    }
  }

  var weekRate = rateCount > 0 ? Math.round(rateSum / rateCount) : 0;
  var isPerfectDay = scheduledToday > 0 && doneToday >= scheduledToday;

  return {
    doneToday: doneToday,
    scheduledToday: scheduledToday,
    weekRate: weekRate,
    bestActiveStreak: bestActiveStreak,
    isPerfectDay: isPerfectDay
  };
}

// Generador UUID v4 seguro en cliente para escrituras optimistas idempotentes
function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    var r = (Math.random() * 16) | 0;
    var v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Export para pruebas unitarias en Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    rebuildHabitIndexes: rebuildHabitIndexes,
    invalidateHabitStatsCache: invalidateHabitStatsCache,
    getHabitLog: getHabitLog,
    isScheduledDay: isScheduledDay,
    describeHabitFrequency: describeHabitFrequency,
    computeHabitStats: computeHabitStats,
    getCellColorStyle: getCellColorStyle,
    computeBoardSummary: computeBoardSummary,
    htAddDays: htAddDays,
    htIsoWeekday: htIsoWeekday,
    htWeekStartKey: htWeekStartKey
  };
}
