'use strict';

// =============================================================================
// habtrack — Pestaña Análisis: Heatmap 365d, Curva 1.6px, Días y Notas (Fase 3)
// =============================================================================

var analyticsHabitId = 'all';
var analyticsYear = new Date().getFullYear();
var analyticsRange = 30; // 30 | 90 | 365
var analyticsNotesQuery = '';
var _heatmapHitCells = [];
var _curveHitPoints = [];
var _detailCalYear = new Date().getFullYear();
var _detailCalMonth = new Date().getMonth();

// -----------------------------------------------------------------------------
// 1. Cálculos agregados para Análisis (100 % honestos, sin datos simulados)
// -----------------------------------------------------------------------------

function getAnalyticsYears() {
  var yrs = Object.create(null);
  var curY = new Date().getFullYear();
  yrs[String(curY)] = true;
  for (var i = 0; i < habitLogs.length; i++) {
    var dk = habitLogs[i] && habitLogs[i].log_date ? String(habitLogs[i].log_date).slice(0, 4) : '';
    if (/^\d{4}$/.test(dk)) yrs[dk] = true;
  }
  return Object.keys(yrs).map(function (y) { return parseInt(y, 10); }).sort(function (a, b) { return b - a; });
}

function getAnalyticsScopeHabits() {
  if (analyticsHabitId !== 'all' && _habitById[analyticsHabitId]) {
    return [_habitById[analyticsHabitId]];
  }
  return habits.filter(function (h) { return h && !h.archived_at; });
}

function computeDailyCompletionRatio(scopeHabits, dateKey) {
  var scheduled = 0;
  var done = 0;
  var skipped = 0;
  for (var i = 0; i < scopeHabits.length; i++) {
    var h = scopeHabits[i];
    if (h.start_date && String(h.start_date).slice(0, 10) > dateKey) continue;
    var lg = getHabitLog(h.id, dateKey);
    if (lg && lg.status === 'skipped') {
      skipped++;
      continue;
    }
    if (lg && lg.status === 'done') {
      done++;
      scheduled++;
    } else if (isScheduledDay(h, dateKey)) {
      scheduled++;
    }
  }
  return {
    done: done,
    scheduled: scheduled,
    skipped: skipped,
    ratio: scheduled > 0 ? Math.min(1, done / scheduled) : 0
  };
}

function computeAnalyticsMetrics(scopeHabits, year) {
  var today = todayKey();
  var singleHabit = scopeHabits.length === 1 && analyticsHabitId !== 'all' ? scopeHabits[0] : null;

  // 1. Consistencia últimos 30 días
  var rate30 = 0;
  if (singleHabit) {
    rate30 = computeHabitStats(singleHabit, today).rate30;
  } else if (scopeHabits.length) {
    var sumR = 0;
    for (var i = 0; i < scopeHabits.length; i++) {
      sumR += computeHabitStats(scopeHabits[i], today).rate30;
    }
    rate30 = Math.round(sumR / scopeHabits.length);
  }

  // 2. Totales y días perfectos del año seleccionado
  var yStart = year + '-01-01';
  var yEnd = year + '-12-31';
  var capEnd = yEnd > today ? today : yEnd;
  var totalDoneYear = 0;
  var totalSkippedYear = 0;
  var perfectDaysYear = 0;
  var weekdayDone = [0, 0, 0, 0, 0, 0, 0];
  var weekdaySched = [0, 0, 0, 0, 0, 0, 0];

  if (scopeHabits.length && yStart <= capEnd) {
    var span = htDiffDays(yStart, capEnd);
    for (var d = 0; d <= span; d++) {
      var dk = htAddDays(yStart, d);
      var info = computeDailyCompletionRatio(scopeHabits, dk);
      totalDoneYear += info.done;
      totalSkippedYear += info.skipped;
      if (info.scheduled > 0 && info.done >= info.scheduled) {
        perfectDaysYear++;
      }
      if (info.scheduled > 0) {
        var wdIdx = htIsoWeekday(dk) - 1;
        weekdayDone[wdIdx] += info.done;
        weekdaySched[wdIdx] += info.scheduled;
      }
    }
  }

  var weekdayRates = [];
  var bestWdIdx = -1;
  var bestWdVal = -1;
  for (var w = 0; w < 7; w++) {
    var pct = weekdaySched[w] > 0 ? Math.round((weekdayDone[w] / weekdaySched[w]) * 100) : 0;
    weekdayRates.push(pct);
    if (weekdaySched[w] > 0 && pct > bestWdVal) {
      bestWdVal = pct;
      bestWdIdx = w;
    }
  }

  var longestStreak = 0;
  if (singleHabit) {
    longestStreak = computeHabitStats(singleHabit, today).longestStreak;
  } else {
    for (var j = 0; j < scopeHabits.length; j++) {
      var ls = computeHabitStats(scopeHabits[j], today).longestStreak;
      if (ls > longestStreak) longestStreak = ls;
    }
  }

  return {
    singleHabit: singleHabit,
    rate30: rate30,
    totalDoneYear: totalDoneYear,
    totalSkippedYear: totalSkippedYear,
    perfectDaysYear: perfectDaysYear,
    longestStreak: longestStreak,
    weekdayRates: weekdayRates,
    bestWdIdx: bestWdIdx
  };
}

// -----------------------------------------------------------------------------
// 2. Renderizado HTML de la pestaña Análisis
// -----------------------------------------------------------------------------

function renderAnalyticsTab() {
  var allHabits = habits.slice().sort(function (a, b) {
    var aa = a.archived_at ? 1 : 0;
    var ba = b.archived_at ? 1 : 0;
    return aa - ba || (a.sort_order || 0) - (b.sort_order || 0);
  });

  if (!allHabits.length) {
    return (
      '<div class="tab-enter">' +
        (IS_DESKTOP
          ? '<div class="dt-page-head"><div><h1 class="dt-page-title">Análisis</h1><p class="dt-page-sub">Heatmap anual, curvas de consistencia y diario de notas</p></div></div>'
          : '') +
        renderEmptyState(
          'Sin datos de análisis todavía',
          'Crea tu primer hábito y empieza a registrar días para ver tu heatmap anual, rachas y tendencias.',
          renderHabitIconSvg('flame', 24),
          '<button type="button" class="btn-primary" style="width:auto;padding:0 22px;" data-action="open-new-habit">Nuevo hábito</button>'
        ) +
      '</div>'
    );
  }

  if (analyticsHabitId !== 'all' && !_habitById[analyticsHabitId]) {
    analyticsHabitId = 'all';
  }

  var years = getAnalyticsYears();
  if (years.indexOf(analyticsYear) === -1) analyticsYear = years[0];
  var scopeHabits = getAnalyticsScopeHabits();
  var metrics = computeAnalyticsMetrics(scopeHabits, analyticsYear);
  var today = todayKey();

  // Selectores superiores
  var habitOpts = '<option value="all"' + (analyticsHabitId === 'all' ? ' selected' : '') + '>Todos los hábitos activos</option>' +
    allHabits.map(function (h) {
      return '<option value="' + htmlEscape(h.id) + '"' + (analyticsHabitId === h.id ? ' selected' : '') + '>' +
        htmlEscape(h.name) + (h.archived_at ? ' (archivado)' : '') +
        '</option>';
    }).join('');

  var yearOpts = years.map(function (y) {
    return '<option value="' + y + '"' + (y === analyticsYear ? ' selected' : '') + '>' + y + '</option>';
  }).join('');

  var controlsHtml =
    '<div class="analytics-controls">' +
      '<select class="form-select analytics-habit-sel" aria-label="Filtrar hábito" data-action="set-analytics-habit">' + habitOpts + '</select>' +
      '<select class="form-select analytics-year-sel tabular-nums" aria-label="Año" data-action="set-analytics-year">' + yearOpts + '</select>' +
    '</div>';

  // KPIs
  var kpisHtml =
    '<div class="summary">' +
      '<div class="scard t-teal">' +
        '<div class="scard-label">Últimos 30 d</div>' +
        '<div class="scard-value tabular-nums">' + metrics.rate30 + ' %</div>' +
        '<div class="scard-sub">consistencia</div>' +
      '</div>' +
      '<div class="scard t-green">' +
        '<div class="scard-label">' + (metrics.singleHabit ? 'Récord racha' : 'Días perfectos') + '</div>' +
        '<div class="scard-value tabular-nums">' + (metrics.singleHabit ? (metrics.longestStreak + ' d') : metrics.perfectDaysYear) + '</div>' +
        '<div class="scard-sub">' + (metrics.singleHabit ? 'mejor cadena' : ('en ' + analyticsYear)) + '</div>' +
      '</div>' +
      '<div class="scard t-indigo">' +
        '<div class="scard-label">Registros ' + analyticsYear + '</div>' +
        '<div class="scard-value tabular-nums">' + metrics.totalDoneYear + '</div>' +
        '<div class="scard-sub">' + (metrics.totalSkippedYear ? (metrics.totalSkippedYear + ' saltados') : 'completados') + '</div>' +
      '</div>' +
    '</div>';

  // Tarjeta 1: Heatmap Anual 365 días
  var heatmapAccent = metrics.singleHabit ? metrics.singleHabit.color : '#00C7BE';
  var heatmapCardHtml =
    '<div class="glass-card analytics-card">' +
      '<div class="analytics-card-head">' +
        '<div>' +
          '<div class="section-kicker" style="margin:0;">Mapa anual ' + analyticsYear + '</div>' +
          '<div class="analytics-card-sub">' + (metrics.singleHabit ? htmlEscape(metrics.singleHabit.name) : 'Cumplimiento diario global') + '</div>' +
        '</div>' +
        '<div class="heatmap-legend" aria-hidden="true">' +
          '<span>Menos</span>' +
          '<span class="hm-leg-box" style="background:var(--bg3);"></span>' +
          '<span class="hm-leg-box" style="background:' + heatmapAccent + ';opacity:0.32;"></span>' +
          '<span class="hm-leg-box" style="background:' + heatmapAccent + ';opacity:0.64;"></span>' +
          '<span class="hm-leg-box" style="background:' + heatmapAccent + ';opacity:1;"></span>' +
          '<span>Más</span>' +
        '</div>' +
      '</div>' +
      '<div class="heatmap-scroll">' +
        '<canvas id="htHeatmapCanvas" class="ht-canvas"></canvas>' +
      '</div>' +
      '<div class="canvas-tooltip tabular-nums" id="htHeatmapTooltip">Pasa el cursor o toca un día del mapa para ver su detalle.</div>' +
    '</div>';

  // Tarjeta 2: Curva de consistencia + Distribución por día de semana (2 columnas en escritorio)
  var curveCardHtml =
    '<div class="glass-card analytics-card">' +
      '<div class="analytics-card-head">' +
        '<div>' +
          '<div class="section-kicker" style="margin:0;">Tendencia de consistencia</div>' +
          '<div class="analytics-card-sub">Media móvil de 7 días</div>' +
        '</div>' +
        '<div class="seg-control" role="group" aria-label="Rango">' +
          '<button type="button" class="seg-btn' + (analyticsRange === 30 ? ' active' : '') + '" data-action="set-analytics-range" data-val="30">30D</button>' +
          '<button type="button" class="seg-btn' + (analyticsRange === 90 ? ' active' : '') + '" data-action="set-analytics-range" data-val="90">90D</button>' +
          '<button type="button" class="seg-btn' + (analyticsRange === 365 ? ' active' : '') + '" data-action="set-analytics-range" data-val="365">1A</button>' +
        '</div>' +
      '</div>' +
      '<div class="curve-wrap">' +
        '<canvas id="htCurveCanvas" class="ht-canvas"></canvas>' +
      '</div>' +
      '<div class="canvas-tooltip tabular-nums" id="htCurveTooltip">Desliza sobre la curva para inspeccionar cada jornada.</div>' +
    '</div>';

  var wdBarsHtml = WEEKDAYS_SHORT.map(function (lbl, idx) {
    var val = metrics.weekdayRates[idx] || 0;
    var isBest = idx === metrics.bestWdIdx && val > 0;
    var barColor = isBest ? (metrics.singleHabit ? metrics.singleHabit.color : 'var(--brand-accent)') : 'var(--bg4)';
    return (
      '<div class="wd-bar-col">' +
        '<span class="wd-bar-pct tabular-nums' + (isBest ? ' is-best' : '') + '">' + val + '%</span>' +
        '<div class="wd-bar-track">' +
          '<div class="wd-bar-fill" style="height:' + Math.max(4, val) + '%;background:' + barColor + ';"></div>' +
        '</div>' +
        '<span class="wd-bar-lbl' + (isBest ? ' is-best' : '') + '">' + lbl + '</span>' +
      '</div>'
    );
  }).join('');

  var weekdayCardHtml =
    '<div class="glass-card analytics-card">' +
      '<div class="analytics-card-head">' +
        '<div>' +
          '<div class="section-kicker" style="margin:0;">Consistencia semanal</div>' +
          '<div class="analytics-card-sub">' +
            (metrics.bestWdIdx >= 0
              ? 'Tu mejor día: ' + WEEKDAYS_LABEL[metrics.bestWdIdx] + ' (' + metrics.weekdayRates[metrics.bestWdIdx] + ' %)'
              : 'Sin suficientes registros en ' + analyticsYear) +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="wd-bars-grid">' + wdBarsHtml + '</div>' +
    '</div>';

  // Tarjeta 3: Ranking por hábito (en vista global) o Ficha de Calendario Mensual (en hábito individual)
  var rankingOrCalHtml = '';
  if (metrics.singleHabit) {
    rankingOrCalHtml = renderSingleHabitCalendarCard(metrics.singleHabit);
  } else {
    var ranked = scopeHabits
      .map(function (h) { return { habit: h, stats: computeHabitStats(h, today) }; })
      .sort(function (a, b) { return b.stats.rate30 - a.stats.rate30 || b.stats.currentStreak - a.stats.currentStreak; });

    rankingOrCalHtml =
      '<div class="section-kicker" style="margin-top:4px;">Rendimiento por hábito (últimos 30 días)</div>' +
      '<div class="group-card">' +
        ranked.map(function (item) {
          var h = item.habit;
          var st = item.stats;
          return (
            '<div class="group-row analytics-habit-row" data-action="focus-analytics-habit" data-id="' + htmlEscape(h.id) + '" role="button" tabindex="0">' +
              '<div class="group-row-main" style="flex:1;">' +
                '<div class="icon-wrap" style="background:' + htmlEscape(h.color) + '20;color:' + htmlEscape(h.color) + ';">' +
                  renderHabitIconSvg(h.icon, 18) +
                '</div>' +
                '<div style="flex:1;min-width:0;">' +
                  '<div class="row-title">' + htmlEscape(h.name) + '</div>' +
                  '<div class="analytics-mini-bar-wrap">' +
                    '<div class="analytics-mini-bar"><span style="width:' + st.rate30 + '%;background:' + htmlEscape(h.color) + ';"></span></div>' +
                    '<span class="row-sub tabular-nums">' + st.rate30 + ' %</span>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<div class="habit-manage-stats tabular-nums">' +
                '<span class="hm-streak" style="color:' + htmlEscape(h.color) + ';">' + st.currentStreak + ' d</span>' +
                '<span class="hm-total">récord ' + st.longestStreak + ' d</span>' +
              '</div>' +
            '</div>'
          );
        }).join('') +
      '</div>';
  }

  // Tarjeta 4: Diario filtrable de notas
  var notesHtml = renderNotesJournalSection(scopeHabits);

  return (
    '<div class="tab-enter">' +
      (IS_DESKTOP
        ? '<div class="dt-page-head"><div><h1 class="dt-page-title">Análisis</h1><p class="dt-page-sub">Evolución anual, rachas históricas y diario de notas</p></div></div>'
        : '') +
      controlsHtml +
      kpisHtml +
      heatmapCardHtml +
      '<div class="analytics-grid-2">' + curveCardHtml + weekdayCardHtml + '</div>' +
      rankingOrCalHtml +
      notesHtml +
    '</div>'
  );
}

function renderSingleHabitCalendarCard(habit) {
  var today = todayKey();
  var stats = computeHabitStats(habit, today);
  var theme = getEffectiveTheme();
  var y = _detailCalYear;
  var m = _detailCalMonth;
  var firstKey = y + '-' + pad(m + 1) + '-01';
  var daysInMonth = new Date(y, m + 1, 0).getDate();
  var wStart = getWeekStartPref();
  var firstDow = htParseDateKey(firstKey).getDay(); // 0=Dom .. 6=Sab
  var leadBlanks = wStart === 0 ? firstDow : (firstDow === 0 ? 6 : firstDow - 1);
  var headers = wStart === 0 ? ['D', 'L', 'M', 'X', 'J', 'V', 'S'] : WEEKDAYS_SHORT;

  var cells = '';
  for (var b = 0; b < leadBlanks; b++) {
    cells += '<div class="cal-cell is-blank"></div>';
  }
  for (var day = 1; day <= daysInMonth; day++) {
    var dk = y + '-' + pad(m + 1) + '-' + pad(day);
    var log = getHabitLog(habit.id, dk);
    var isToday = dk === today;
    var isFuture = dk > today;
    var cls = 'cal-cell tabular-nums' + (isToday ? ' is-today' : '') + (isFuture ? ' is-future' : '');
    var style = '';
    if (log && log.status === 'done') {
      var cs = getCellColorStyle(habit, stats.chainPosByDate[dk] || 1, theme);
      cls += ' is-done';
      style = 'background:' + cs.bg + ';border-color:' + cs.border + ';';
    } else if (log && log.status === 'skipped') {
      cls += ' is-skipped';
    }
    var hasNote = !!(log && log.note && String(log.note).trim());
    cells +=
      '<button type="button" class="' + cls + '"' +
      (style ? ' style="' + style + '"' : '') +
      (isFuture ? ' disabled' : ' data-action="open-day-detail-direct" data-habit-id="' + htmlEscape(habit.id) + '" data-date="' + dk + '"') +
      '>' + day + (hasNote ? '<span class="cell-note-dot"></span>' : '') + '</button>';
  }

  return (
    '<div class="glass-card analytics-card">' +
      '<div class="analytics-card-head">' +
        '<div>' +
          '<div class="section-kicker" style="margin:0;">Calendario mensual · ' + htmlEscape(habit.name) + '</div>' +
          '<div class="analytics-card-sub tabular-nums">' + capitalize(MONTHS[m]) + ' ' + y + ' · Racha actual ' + stats.currentStreak + ' d · Total ' + stats.totalCompletions + '</div>' +
        '</div>' +
        '<div class="board-date-nav">' +
          '<button type="button" class="board-nav-btn" data-action="shift-detail-month" data-delta="-1" aria-label="Mes anterior">' +
            '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>' +
          '</button>' +
          '<button type="button" class="board-nav-btn" data-action="shift-detail-month" data-delta="1" aria-label="Mes siguiente">' +
            '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="cal-grid-head">' + headers.map(function (h) { return '<span>' + h + '</span>'; }).join('') + '</div>' +
      '<div class="cal-grid">' + cells + '</div>' +
    '</div>'
  );
}

function renderNotesJournalSection(scopeHabits) {
  var allowedIds = Object.create(null);
  for (var i = 0; i < scopeHabits.length; i++) allowedIds[scopeHabits[i].id] = true;

  var q = String(analyticsNotesQuery || '').toLowerCase().trim();
  var notes = habitLogs
    .filter(function (l) {
      if (!l || !allowedIds[l.habit_id]) return false;
      var txt = String(l.note || '').trim();
      if (!txt) return false;
      if (!q) return true;
      var h = _habitById[l.habit_id];
      return txt.toLowerCase().indexOf(q) !== -1 || (h && String(h.name || '').toLowerCase().indexOf(q) !== -1);
    })
    .sort(function (a, b) {
      return String(b.log_date || '').localeCompare(String(a.log_date || ''));
    });

  var listHtml = !notes.length
    ? '<div class="board-empty-filter">' + (q ? 'No hay notas que coincidan con tu búsqueda.' : 'Aún no has escrito notas diarias. Mantén pulsada cualquier celda del tablero para añadir una.') + '</div>'
    : notes.slice(0, 40).map(function (l) {
        var h = _habitById[l.habit_id];
        if (!h) return '';
        var dk = String(l.log_date).slice(0, 10);
        return (
          '<div class="group-row note-journal-row" data-action="open-day-detail-direct" data-habit-id="' + htmlEscape(h.id) + '" data-date="' + dk + '" role="button" tabindex="0">' +
            '<div class="group-row-main" style="align-items:flex-start;flex:1;">' +
              '<div class="icon-wrap" style="background:' + htmlEscape(h.color) + '20;color:' + htmlEscape(h.color) + ';">' +
                renderHabitIconSvg(h.icon, 16) +
              '</div>' +
              '<div style="flex:1;min-width:0;">' +
                '<div class="note-journal-head">' +
                  '<span class="row-title">' + htmlEscape(h.name) + '</span>' +
                  '<span class="note-status-badge">' + (l.status === 'skipped' ? 'Saltado' : 'Completado') + '</span>' +
                '</div>' +
                '<div class="note-journal-body">' + htmlEscape(l.note) + '</div>' +
                '<div class="row-sub tabular-nums" style="margin-top:3px;">' + htmlEscape(formatLongDateEs(dk)) + '</div>' +
              '</div>' +
            '</div>' +
          '</div>'
        );
      }).join('');

  return (
    '<div class="notes-journal-section">' +
      '<div class="notes-journal-bar">' +
        '<div class="section-kicker" style="margin:0;">Diario de notas (' + notes.length + ')</div>' +
        '<input type="search" id="analyticsNotesSearch" class="form-input notes-search-input" placeholder="Buscar en notas..." value="' + htmlEscape(analyticsNotesQuery) + '">' +
      '</div>' +
      '<div class="group-card">' + listHtml + '</div>' +
    '</div>'
  );
}

// -----------------------------------------------------------------------------
// 3. Dibujo en Canvas 2D Hi-DPI (Heatmap 365 días + Curva 1.6px)
// -----------------------------------------------------------------------------

function mountAnalyticsCharts() {
  if (activeTab !== 2) return;
  var scopeHabits = getAnalyticsScopeHabits();
  if (!scopeHabits.length) return;
  drawAnnualHeatmapCanvas(scopeHabits, analyticsYear);
  drawConsistencyCurveCanvas(scopeHabits, analyticsRange);
}

function drawAnnualHeatmapCanvas(scopeHabits, year) {
  var canvas = document.getElementById('htHeatmapCanvas');
  if (!canvas || !canvas.getContext) return;
  var theme = getEffectiveTheme();
  var isDark = theme === 'dark';
  var dpr = Math.min(window.devicePixelRatio || 1, 3);
  var singleHabit = scopeHabits.length === 1 && analyticsHabitId !== 'all' ? scopeHabits[0] : null;
  var singleStats = singleHabit ? computeHabitStats(singleHabit, todayKey()) : null;
  var wStart = getWeekStartPref();

  var cellSize = 12;
  var gap = 3;
  var step = cellSize + gap;
  var padLeft = 24;
  var padTop = 20;
  var cols = 53;
  var width = padLeft + cols * step + 8;
  var height = padTop + 7 * step + 6;

  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);

  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  var textMuted = isDark ? 'rgba(235,235,245,0.52)' : '#5C5C61';
  var emptyFill = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(120,120,140,0.10)';
  var baseRgb = hexToRgbTuple(singleHabit ? singleHabit.color : '#00C7BE');

  // Etiquetas de días a la izquierda
  var rowLabels = wStart === 0 ? ['D', 'L', 'M', 'X', 'J', 'V', 'S'] : WEEKDAYS_SHORT;
  ctx.font = '600 10px Inter, -apple-system, sans-serif';
  ctx.fillStyle = textMuted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  [0, 2, 4, 6].forEach(function (rIdx) {
    ctx.fillText(rowLabels[rIdx], 2, padTop + rIdx * step + cellSize / 2);
  });

  var jan1 = year + '-01-01';
  var dec31 = year + '-12-31';
  var jan1Dow = htParseDateKey(jan1).getDay();
  var offsetStart = wStart === 0 ? jan1Dow : (jan1Dow === 0 ? 6 : jan1Dow - 1);
  var totalDays = htDiffDays(jan1, dec31) + 1;
  var lastMonthDrawn = -1;
  _heatmapHitCells = [];

  for (var i = 0; i < totalDays; i++) {
    var dk = htAddDays(jan1, i);
    var slot = offsetStart + i;
    var col = Math.floor(slot / 7);
    var row = slot % 7;
    var x = padLeft + col * step;
    var y = padTop + row * step;
    var dObj = htParseDateKey(dk);

    if (dObj && dObj.getDate() === 1 && dObj.getMonth() !== lastMonthDrawn) {
      lastMonthDrawn = dObj.getMonth();
      ctx.fillStyle = textMuted;
      ctx.textBaseline = 'top';
      ctx.fillText(MONTHS_SHORT[lastMonthDrawn], x, 3);
    }

    var fill = emptyFill;
    var label = formatLongDateEs(dk);
    if (singleHabit) {
      var lg = getHabitLog(singleHabit.id, dk);
      if (lg && lg.status === 'done') {
        var pos = singleStats.chainPosByDate[dk] || 1;
        fill = getCellColorStyle(singleHabit, pos, theme).bg;
        label += ' · Completado (racha ' + pos + ' d)';
        if (lg.note) label += ' · "' + lg.note.slice(0, 48) + '"';
      } else if (lg && lg.status === 'skipped') {
        fill = isDark ? 'rgba(255,255,255,0.18)' : 'rgba(120,120,140,0.28)';
        label += ' · Saltado';
      } else {
        label += ' · Sin registro';
      }
    } else {
      var info = computeDailyCompletionRatio(scopeHabits, dk);
      if (info.done > 0) {
        var a = 0.24 + info.ratio * 0.76;
        fill = 'rgba(' + baseRgb[0] + ',' + baseRgb[1] + ',' + baseRgb[2] + ',' + a.toFixed(3) + ')';
        label += ' · ' + info.done + '/' + info.scheduled + ' (' + Math.round(info.ratio * 100) + ' %)';
      } else {
        label += ' · 0 completados';
      }
    }

    drawRoundedRect(ctx, x, y, cellSize, cellSize, 3.2);
    ctx.fillStyle = fill;
    ctx.fill();
    _heatmapHitCells.push({ x: x, y: y, size: cellSize, dateKey: dk, label: label });
  }

  bindHeatmapPointer(canvas);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function bindHeatmapPointer(canvas) {
  var tip = document.getElementById('htHeatmapTooltip');
  if (!tip) return;
  function inspect(clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    var mx = clientX - rect.left;
    var my = clientY - rect.top;
    for (var i = 0; i < _heatmapHitCells.length; i++) {
      var c = _heatmapHitCells[i];
      if (mx >= c.x - 1 && mx <= c.x + c.size + 1 && my >= c.y - 1 && my <= c.y + c.size + 1) {
        tip.textContent = c.label;
        return;
      }
    }
  }
  canvas.onpointermove = function (e) { inspect(e.clientX, e.clientY); };
  canvas.onpointerdown = function (e) { inspect(e.clientX, e.clientY); };
}

function drawConsistencyCurveCanvas(scopeHabits, rangeDays) {
  var canvas = document.getElementById('htCurveCanvas');
  if (!canvas || !canvas.getContext) return;
  var wrap = canvas.parentElement;
  var width = Math.max(260, wrap ? wrap.clientWidth : 320);
  var height = 166;
  var dpr = Math.min(window.devicePixelRatio || 1, 3);
  var theme = getEffectiveTheme();
  var isDark = theme === 'dark';
  var singleHabit = scopeHabits.length === 1 && analyticsHabitId !== 'all' ? scopeHabits[0] : null;
  var strokeHex = singleHabit ? singleHabit.color : '#00C7BE';
  var rgb = hexToRgbTuple(strokeHex);

  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);

  var ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  var today = todayKey();
  var series = [];
  for (var i = rangeDays - 1; i >= 0; i--) {
    var dk = htAddDays(today, -i);
    // Media móvil de 7 días para una curva limpia y legible
    var sumRatio = 0;
    var validDays = 0;
    for (var k = 0; k < 7; k++) {
      var info = computeDailyCompletionRatio(scopeHabits, htAddDays(dk, -k));
      if (info.scheduled > 0) {
        sumRatio += info.ratio;
        validDays++;
      }
    }
    var pct = validDays > 0 ? Math.round((sumRatio / validDays) * 100) : 0;
    series.push({ dateKey: dk, pct: pct });
  }

  var padL = 32;
  var padR = 10;
  var padT = 14;
  var padB = 24;
  var plotW = width - padL - padR;
  var plotH = height - padT - padB;

  var gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(60,60,67,0.08)';
  var labelColor = isDark ? 'rgba(235,235,245,0.50)' : '#5C5C61';
  ctx.font = '600 10px Inter, -apple-system, sans-serif';

  // Guías horizontales (0 %, 50 %, 100 %)
  [0, 50, 100].forEach(function (val) {
    var y = padT + plotH - (val / 100) * plotH;
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(width - padR, y);
    ctx.stroke();

    ctx.fillStyle = labelColor;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(val + '%', padL - 6, y);
  });

  // Coordenadas de puntos
  _curveHitPoints = [];
  for (var p = 0; p < series.length; p++) {
    var px = padL + (series.length > 1 ? (p / (series.length - 1)) * plotW : plotW / 2);
    var py = padT + plotH - (series[p].pct / 100) * plotH;
    _curveHitPoints.push({ x: px, y: py, dateKey: series[p].dateKey, pct: series[p].pct });
  }

  // Área degradada translúcida bajo la línea
  var grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  grad.addColorStop(0, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + (isDark ? '0.28' : '0.22') + ')');
  grad.addColorStop(1, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0)');

  ctx.beginPath();
  ctx.moveTo(_curveHitPoints[0].x, padT + plotH);
  for (var a = 0; a < _curveHitPoints.length; a++) {
    ctx.lineTo(_curveHitPoints[a].x, _curveHitPoints[a].y);
  }
  ctx.lineTo(_curveHitPoints[_curveHitPoints.length - 1].x, padT + plotH);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Línea uniforme fina 1.6px estilo FinTrack
  ctx.beginPath();
  for (var l = 0; l < _curveHitPoints.length; l++) {
    if (l === 0) ctx.moveTo(_curveHitPoints[l].x, _curveHitPoints[l].y);
    else ctx.lineTo(_curveHitPoints[l].x, _curveHitPoints[l].y);
  }
  ctx.strokeStyle = strokeHex;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  // Etiquetas inicio / fin en eje X
  ctx.fillStyle = labelColor;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(formatShortDateEs(series[0].dateKey), padL, padT + plotH + 7);
  ctx.textAlign = 'right';
  ctx.fillText(formatShortDateEs(series[series.length - 1].dateKey), width - padR, padT + plotH + 7);

  bindCurvePointer(canvas);
}

function bindCurvePointer(canvas) {
  var tip = document.getElementById('htCurveTooltip');
  if (!tip) return;
  function inspect(clientX) {
    var rect = canvas.getBoundingClientRect();
    var mx = clientX - rect.left;
    var best = null;
    var bestDist = Infinity;
    for (var i = 0; i < _curveHitPoints.length; i++) {
      var dist = Math.abs(_curveHitPoints[i].x - mx);
      if (dist < bestDist) {
        bestDist = dist;
        best = _curveHitPoints[i];
      }
    }
    if (best) {
      tip.textContent = formatLongDateEs(best.dateKey) + ' · Consistencia 7 d: ' + best.pct + ' %';
    }
  }
  canvas.onpointermove = function (e) { inspect(e.clientX); };
  canvas.onpointerdown = function (e) { inspect(e.clientX); };
}

// Eventos de filtros y búsqueda en tiempo real dentro de Análisis
document.addEventListener('change', function (e) {
  var hSel = e.target.closest('[data-action="set-analytics-habit"]');
  if (hSel) {
    analyticsHabitId = hSel.value || 'all';
    renderCurrentView();
    return;
  }
  var ySel = e.target.closest('[data-action="set-analytics-year"]');
  if (ySel) {
    analyticsYear = parseInt(ySel.value, 10) || new Date().getFullYear();
    renderCurrentView();
  }
});

document.addEventListener('input', function (e) {
  if (e.target && e.target.id === 'analyticsNotesSearch') {
    analyticsNotesQuery = e.target.value || '';
    var cursor = e.target.selectionStart;
    renderCurrentView();
    var inp = document.getElementById('analyticsNotesSearch');
    if (inp) {
      inp.focus();
      try { inp.setSelectionRange(cursor, cursor); } catch (err) {}
    }
  }
});
