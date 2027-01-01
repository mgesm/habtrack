'use strict';

// =============================================================================
// habtrack — Tablero Visual de Bloques Grandes estilo everyday Pro (Rediseño)
// =============================================================================

var boardFilter = 'all';       // 'all' | 'pending' | 'group:<id>'
var boardSort = 'manual';      // 'manual' | 'streak' | 'name' | 'pending'
var _dataLoadedForUser = '';
var _loadingDataPromise = null;
var _longPressTimer = null;
var _longPressTriggered = false;
var _lpStartX = 0;
var _lpStartY = 0;

// -----------------------------------------------------------------------------
// 1. Capa de datos (delega en window.htSync* cuando sync.js está cargado)
// -----------------------------------------------------------------------------

async function fetchAllTableRows(table, orderCol) {
  var rows = [];
  var pageSize = 1000;
  for (var from = 0; ; from += pageSize) {
    var q = sb.from(table).select('*').eq('user_id', currentUser.id);
    if (orderCol) q = q.order(orderCol, { ascending: true });
    var res = await q.range(from, from + pageSize - 1);
    if (res.error) throw res.error;
    var chunk = Array.isArray(res.data) ? res.data : [];
    for (var i = 0; i < chunk.length; i++) rows.push(chunk[i]);
    if (chunk.length < pageSize) break;
  }
  return rows;
}

async function loadUserData(force) {
  if (!currentUser || !sb) return false;
  if (typeof window.htSyncLoadData === 'function') {
    return window.htSyncLoadData(force);
  }
  if (_loadingDataPromise && !force) return _loadingDataPromise;
  if (!force && _dataLoadedForUser === currentUser.id) return true;

  var uid = currentUser.id;
  syncState = isOffline ? 'offline' : 'syncing';
  if (typeof updateUserChrome === 'function') updateUserChrome();

  _loadingDataPromise = (async function () {
    try {
      var results = await Promise.all([
        fetchAllTableRows('habit_groups', 'sort_order'),
        fetchAllTableRows('habits', 'sort_order'),
        fetchAllTableRows('habit_logs', 'log_date')
      ]);
      if (!currentUser || currentUser.id !== uid) return false;
      habitGroups = results[0];
      habits = results[1];
      habitLogs = results[2];
      rebuildHabitIndexes(habitGroups, habits, habitLogs);
      _dataLoadedForUser = uid;
      syncState = 'ok';
      if (typeof updateUserChrome === 'function') updateUserChrome();
      if (typeof renderCurrentView === 'function') renderCurrentView();
      return true;
    } catch (err) {
      console.error('Error cargando datos de habtrack:', err);
      syncState = 'err';
      if (typeof updateUserChrome === 'function') updateUserChrome();
      if (!isOffline) showSuccessToast('No se pudieron cargar los hábitos');
      return false;
    } finally {
      _loadingDataPromise = null;
    }
  })();

  return _loadingDataPromise;
}

async function persistOp(table, opType, payload, id) {
  if (typeof window.htSyncPersistOp === 'function') {
    return window.htSyncPersistOp(table, opType, payload, id);
  }
  if (!sb || !currentUser) return { error: { message: 'Sin sesión' } };
  try {
    if (opType === 'upsert') {
      var conflict = table === 'habit_logs' ? 'user_id,habit_id,log_date' : 'id';
      return await sb.from(table).upsert(payload, { onConflict: conflict });
    }
    if (opType === 'update') {
      return await sb.from(table).update(payload).eq('id', id).eq('user_id', currentUser.id);
    }
    if (opType === 'delete') {
      if (table === 'habit_logs' && payload && payload.habit_id && payload.log_date) {
        return await sb
          .from('habit_logs')
          .delete()
          .eq('user_id', currentUser.id)
          .eq('habit_id', payload.habit_id)
          .eq('log_date', payload.log_date);
      }
      return await sb.from(table).delete().eq('id', id).eq('user_id', currentUser.id);
    }
  } catch (err) {
    return { error: err };
  }
  return { error: null };
}

async function setHabitDayState(habitId, dateKey, status, noteText, opts) {
  if (!currentUser) return false;
  var options = opts || {};
  var prevLog = getHabitLog(habitId, dateKey);
  var prevSnapshot = prevLog ? Object.assign({}, prevLog) : null;
  var cleanNote = String(noteText != null ? noteText : (prevLog ? prevLog.note : '')).trim().slice(0, 500);

  if (!status) {
    habitLogs = habitLogs.filter(function (l) {
      return !(l.habit_id === habitId && String(l.log_date).slice(0, 10) === dateKey);
    });
    rebuildHabitIndexes(habitGroups, habits, habitLogs);
    if (!options.skipPatch) {
      patchBoardAfterToggle(habitId, dateKey, false);
    }
    var delRes = await persistOp('habit_logs', 'delete', { habit_id: habitId, log_date: dateKey }, prevSnapshot ? prevSnapshot.id : null);
    if (delRes && delRes.error) {
      console.error('Error eliminando registro:', delRes.error);
      showSuccessToast('No se pudo guardar el cambio en la nube');
    }
    if (prevSnapshot && !options.silentUndo) {
      showUndoToast('Registro eliminado', function () {
        setHabitDayState(habitId, dateKey, prevSnapshot.status, prevSnapshot.note, { silentUndo: true });
      });
    }
    return true;
  }

  var nowIso = new Date().toISOString();
  var logObj = {
    id: prevSnapshot ? prevSnapshot.id : generateUuid(),
    user_id: currentUser.id,
    habit_id: habitId,
    log_date: dateKey,
    status: status === 'skipped' ? 'skipped' : 'done',
    note: cleanNote,
    created_at: prevSnapshot ? prevSnapshot.created_at : nowIso,
    updated_at: nowIso
  };

  var idx = habitLogs.findIndex(function (l) {
    return l.habit_id === habitId && String(l.log_date).slice(0, 10) === dateKey;
  });
  if (idx >= 0) habitLogs[idx] = logObj;
  else habitLogs.push(logObj);

  rebuildHabitIndexes(habitGroups, habits, habitLogs);
  if (!options.skipPatch) {
    patchBoardAfterToggle(habitId, dateKey, status === 'done');
  }

  var upRes = await persistOp('habit_logs', 'upsert', logObj, logObj.id);
  if (upRes && upRes.error) {
    console.error('Error guardando registro:', upRes.error);
    showSuccessToast('Error al sincronizar con Supabase');
  }
  return true;
}

// -----------------------------------------------------------------------------
// 2. Ventana temporal optimizada para recuadros GRANDES (7 días móvil / 10–14 PC)
// -----------------------------------------------------------------------------

function getBoardVisibleDayCount() {
  var w = window.innerWidth;
  if (w >= 1220) return 14;
  if (w >= 980) return 11;
  if (w >= 768) return 8;
  return 7; // En móvil cada banda ocupa el 100 % del ancho -> 7 recuadros grandes de ~46–52 px
}

function getBoardDates() {
  var count = getBoardVisibleDayCount();
  var anchor = boardAnchorDate || todayKey();
  var today = todayKey();
  if (anchor > today) anchor = today;
  var dates = [];
  for (var i = count - 1; i >= 0; i--) {
    dates.push(htAddDays(anchor, -i));
  }
  if (getBoardDirectionPref() === 'today-left') {
    dates.reverse();
  }
  return dates;
}

function shiftBoardDays(delta) {
  var today = todayKey();
  var cur = boardAnchorDate || today;
  var next = htAddDays(cur, delta);
  if (next > today) next = today;
  if (next === cur) return;
  boardAnchorDate = next;
  renderCurrentView();
}

function onJumpToday() {
  boardAnchorDate = todayKey();
  renderCurrentView();
}

function updateHeaderTodayPulse(summaryObj) {
  var sum = summaryObj;
  if (!sum) {
    var activeAll = habits.filter(function (h) { return h && !h.archived_at; });
    sum = computeBoardSummary(activeAll, todayKey());
  }
  var pct = sum.scheduledToday > 0 ? Math.min(1, sum.doneToday / sum.scheduledToday) : 0;
  var circumference = 47.12;
  var offset = (circumference * (1 - pct)).toFixed(2);

  var mRing = document.getElementById('mobTodayRing');
  var mTxt = document.getElementById('mobTodayPulseText');
  var mPill = document.getElementById('mobTodayPulse');
  if (mRing) mRing.setAttribute('stroke-dashoffset', offset);
  if (mTxt) mTxt.textContent = sum.doneToday + '/' + sum.scheduledToday;
  if (mPill) mPill.classList.toggle('is-perfect', sum.isPerfectDay);

  var dRing = document.getElementById('dtTodayRing');
  var dTxt = document.getElementById('dtTodayPulseText');
  var dPill = document.getElementById('dtTodayPulse');
  if (dRing) dRing.setAttribute('stroke-dashoffset', offset);
  if (dTxt) dTxt.textContent = sum.doneToday + ' / ' + sum.scheduledToday + ' hoy';
  if (dPill) dPill.classList.toggle('is-perfect', sum.isPerfectDay);
}

function getActiveHabitsSorted() {
  var ref = todayKey();
  var list = habits.filter(function (h) { return h && !h.archived_at; });

  if (boardFilter === 'pending') {
    list = list.filter(function (h) {
      var l = getHabitLog(h.id, ref);
      return !(l && (l.status === 'done' || l.status === 'skipped'));
    });
  } else if (boardFilter.indexOf('group:') === 0) {
    var gid = boardFilter.slice(6);
    if (gid === 'none') {
      list = list.filter(function (h) { return !h.group_id; });
    } else {
      list = list.filter(function (h) { return h.group_id === gid; });
    }
  }

  list = list.slice();
  if (boardSort === 'streak') {
    list.sort(function (a, b) {
      return computeHabitStats(b, ref).currentStreak - computeHabitStats(a, ref).currentStreak || (a.sort_order - b.sort_order);
    });
  } else if (boardSort === 'name') {
    list.sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    });
  } else if (boardSort === 'pending') {
    list.sort(function (a, b) {
      var la = getHabitLog(a.id, ref);
      var lb = getHabitLog(b.id, ref);
      var da = la && (la.status === 'done' || la.status === 'skipped') ? 1 : 0;
      var db = lb && (lb.status === 'done' || lb.status === 'skipped') ? 1 : 0;
      return da - db || (a.sort_order - b.sort_order);
    });
  } else {
    list.sort(function (a, b) {
      return (a.sort_order || 0) - (b.sort_order || 0) || String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
  }
  return list;
}

// -----------------------------------------------------------------------------
// 3. Renderizado de recuadros grandes visuales (Everyday-First Layout)
// -----------------------------------------------------------------------------

function renderSingleCellHtml(habit, dateKey, stats, theme, today) {
  var log = getHabitLog(habit.id, dateKey);
  var status = log ? log.status : '';
  var hasNote = !!(log && log.note && String(log.note).trim());
  var scheduled = isScheduledDay(habit, dateKey);
  var isTodayCell = dateKey === today;
  var isFuture = dateKey > today;

  var classes = ['habit-cell'];
  var styleAttr = '';
  var innerHtml = '';
  var ariaLabel = habit.name + ' · ' + formatShortDateEs(dateKey);

  if (isTodayCell) classes.push('is-today');
  if (isFuture) classes.push('is-future');

  if (status === 'done') {
    var pos = stats.chainPosByDate[dateKey] || 1;
    var cs = getCellColorStyle(habit, pos, theme);
    var rgb = hexToRgbTuple(habit.color);
    var glowAlpha = (0.14 + cs.intensity * 0.24).toFixed(2);
    classes.push('is-done');
    styleAttr =
      'background:' + cs.bg + ';' +
      'border-color:' + cs.border + ';' +
      'box-shadow:0 1px 0 rgba(255,255,255,0.34) inset,0 6px 16px rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + glowAlpha + ');';
    // Micro-marca visual limpia de completado dentro del recuadro grande
    innerHtml +=
      '<svg class="cell-check-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="' + cs.dotColor + '" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<polyline points="20 6 9 17 4 12"/>' +
      '</svg>';
    if (hasNote) {
      classes.push('has-note');
      innerHtml += '<span class="cell-note-dot" style="background:' + cs.dotColor + ';"></span>';
    }
    ariaLabel += ' · completado (racha ' + pos + ')';
  } else if (status === 'skipped') {
    classes.push('is-skipped');
    innerHtml += '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line x1="6" y1="12" x2="18" y2="12"/></svg>';
    if (hasNote) {
      classes.push('has-note');
      innerHtml += '<span class="cell-note-dot"></span>';
    }
    ariaLabel += ' · saltado';
  } else {
    if (!scheduled) {
      classes.push('is-rest');
      ariaLabel += ' · día de descanso';
    } else if (isTodayCell) {
      var rgbT = hexToRgbTuple(habit.color);
      styleAttr =
        'border-color:rgba(' + rgbT[0] + ',' + rgbT[1] + ',' + rgbT[2] + ',0.55);' +
        'background:rgba(' + rgbT[0] + ',' + rgbT[1] + ',' + rgbT[2] + ',0.07);';
      innerHtml += '<span class="cell-today-dot" style="background:' + htmlEscape(habit.color) + ';"></span>';
      ariaLabel += ' · pendiente hoy';
    } else {
      ariaLabel += ' · sin completar';
    }
  }

  return (
    '<button type="button" class="' + classes.join(' ') + '"' +
    (styleAttr ? ' style="' + styleAttr + '"' : '') +
    ' data-habit-id="' + htmlEscape(habit.id) + '"' +
    ' data-date="' + htmlEscape(dateKey) + '"' +
    ' data-action="board-cell-tap"' +
    ' aria-label="' + htmlEscape(ariaLabel) + '"' +
    (isFuture ? ' disabled' : '') +
    '>' + innerHtml + '</button>'
  );
}

function renderBoardHabitRowHtml(habit, dates, theme, today) {
  var stats = computeHabitStats(habit, today);
  var rgb = hexToRgbTuple(habit.color);
  var iconBg = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + (theme === 'dark' ? '0.22' : '0.15') + ')';
  var freqHint = habit.frequency_type && habit.frequency_type !== 'daily' ? describeHabitFrequency(habit) : '';
  var kindTag = habit.kind === 'break'
    ? '<span class="habit-kind-pill" title="Romper hábito">' + renderHabitIconSvg('shield', 12) + '</span>'
    : '';

  var cellsHtml = '';
  for (var i = 0; i < dates.length; i++) {
    cellsHtml += '<div class="board-cell-slot">' + renderSingleCellHtml(habit, dates[i], stats, theme, today) + '</div>';
  }

  // En móvil: banda de ancho completo con cabecera de hábito arriba + 7 recuadros grandes debajo
  if (!IS_DESKTOP) {
    return (
      '<article class="ev-habit-band" data-board-row="' + htmlEscape(habit.id) + '">' +
        '<div class="ev-band-head" data-action="open-habit-edit" data-id="' + htmlEscape(habit.id) + '" role="button" tabindex="0">' +
          '<div class="ev-band-left">' +
            '<div class="board-habit-icon" style="background:' + iconBg + ';color:' + htmlEscape(habit.color) + ';">' +
              renderHabitIconSvg(habit.icon, 16) +
            '</div>' +
            '<div class="ev-band-titles">' +
              '<div class="ev-band-name">' + htmlEscape(habit.name) + kindTag + '</div>' +
              (freqHint ? '<div class="ev-band-freq">' + htmlEscape(freqHint) + '</div>' : '') +
            '</div>' +
          '</div>' +
          '<div class="ev-band-streak tabular-nums">' +
            '<span class="ev-streak-val" data-mobile-streak="' + htmlEscape(habit.id) + '" style="' + (stats.currentStreak > 0 ? 'color:' + htmlEscape(habit.color) + ';' : '') + '">' + stats.currentStreak + '</span>' +
            '<span class="ev-streak-best" data-mobile-best="' + htmlEscape(habit.id) + '">/ ' + stats.longestStreak + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="ev-tiles-grid">' + cellsHtml + '</div>' +
      '</article>'
    );
  }

  // En escritorio: tablero panorámico ancho completo con recuadros grandes 44x44px + Racha/Récord/Total
  return (
    '<div class="board-row" data-board-row="' + htmlEscape(habit.id) + '">' +
      '<div class="board-habit-sticky" data-action="open-habit-edit" data-id="' + htmlEscape(habit.id) + '" role="button" tabindex="0">' +
        '<div class="board-habit-icon" style="background:' + iconBg + ';color:' + htmlEscape(habit.color) + ';">' +
          renderHabitIconSvg(habit.icon, 17) +
        '</div>' +
        '<div class="board-habit-meta">' +
          '<div class="board-habit-name">' + htmlEscape(habit.name) + kindTag + '</div>' +
          '<div class="board-habit-sub">' + htmlEscape(freqHint || 'Diario') + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="board-cells-track">' + cellsHtml + '</div>' +
      '<div class="board-metrics">' +
        '<div class="board-metric-val streak-num' + (stats.currentStreak > 0 ? ' is-active' : '') + '" data-metric="current" style="' + (stats.currentStreak > 0 ? 'color:' + htmlEscape(habit.color) + ';' : '') + '">' + stats.currentStreak + '</div>' +
        '<div class="board-metric-val streak-num" data-metric="longest">' + stats.longestStreak + '</div>' +
        '<div class="board-metric-val streak-num" data-metric="total">' + stats.totalCompletions + '</div>' +
      '</div>' +
    '</div>'
  );
}

function renderBoardTab() {
  var today = todayKey();
  var theme = getEffectiveTheme();
  var activeAll = habits.filter(function (h) { return h && !h.archived_at; });
  var sum = computeBoardSummary(activeAll, today);
  updateHeaderTodayPulse(sum);

  var dates = getBoardDates();
  var visibleHabits = getActiveHabitsSorted();
  var step = IS_DESKTOP ? 7 : 7;
  var anchor = boardAnchorDate || today;
  var isAtToday = anchor >= today;
  var firstDate = dates[0];
  var lastDate = dates[dates.length - 1];
  var rangeMin = firstDate < lastDate ? firstDate : lastDate;
  var rangeMax = firstDate < lastDate ? lastDate : firstDate;
  var rangeLabel = formatShortDateEs(rangeMin) + ' – ' + formatShortDateEs(rangeMax);

  // Estado vacío editorial y limpio si aún no hay hábitos
  if (!activeAll.length) {
    return (
      '<div class="tab-enter">' +
        renderEmptyState(
          'Tu cadena empieza hoy',
          'Añade tu primer hábito y toca su recuadro cada día. Cuantos más días encadenes, más profundo y brillante se volverá tu tablero.',
          renderHabitIconSvg('target', 24),
          '<button type="button" class="btn-primary" style="width:auto;padding:0 26px;" data-action="open-new-habit">Crear primer hábito</button>'
        ) +
      '</div>'
    );
  }

  // Barra ligera de navegación temporal + filtros (protagonismo absoluto al tablero)
  var sortedGroups = habitGroups.slice().sort(function (a, b) {
    return (a.sort_order || 0) - (b.sort_order || 0);
  });

  var filterChipsHtml =
    '<button type="button" class="filter-chip' + (boardFilter === 'all' ? ' active' : '') + '" data-action="set-board-filter" data-val="all">Todos</button>' +
    '<button type="button" class="filter-chip' + (boardFilter === 'pending' ? ' active' : '') + '" data-action="set-board-filter" data-val="pending">Pendientes</button>';

  for (var gi = 0; gi < sortedGroups.length; gi++) {
    var grp = sortedGroups[gi];
    var fKey = 'group:' + grp.id;
    filterChipsHtml +=
      '<button type="button" class="filter-chip' + (boardFilter === fKey ? ' active' : '') + '" data-action="set-board-filter" data-val="' + htmlEscape(fKey) + '">' +
      htmlEscape(grp.name) +
      '</button>';
  }

  var controlsBarHtml =
    '<div class="ev-top-strip">' +
      '<div class="ev-period-cluster">' +
        '<div class="board-date-nav">' +
          '<button type="button" class="board-nav-btn" data-action="shift-board" data-delta="' + (-step) + '" aria-label="Semana anterior">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>' +
          '</button>' +
          '<span class="board-range-label tabular-nums">' + htmlEscape(rangeLabel) + '</span>' +
          '<button type="button" class="board-nav-btn" data-action="shift-board" data-delta="' + step + '" aria-label="Semana siguiente"' + (isAtToday ? ' disabled' : '') + '>' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>' +
          '</button>' +
        '</div>' +
        (!isAtToday ? '<button type="button" class="pill-btn" data-action="jump-today">Hoy</button>' : '') +
      '</div>' +
      '<div class="ev-filters-cluster">' +
        '<div class="filter-chips-scroll">' + filterChipsHtml + '</div>' +
        '<select class="board-sort-select" aria-label="Ordenar hábitos" data-action="set-board-sort">' +
          '<option value="manual"' + (boardSort === 'manual' ? ' selected' : '') + '>Manual</option>' +
          '<option value="pending"' + (boardSort === 'pending' ? ' selected' : '') + '>Pendientes</option>' +
          '<option value="streak"' + (boardSort === 'streak' ? ' selected' : '') + '>Racha</option>' +
          '<option value="name"' + (boardSort === 'name' ? ' selected' : '') + '>A–Z</option>' +
        '</select>' +
      '</div>' +
    '</div>';

  // Cabecera de días
  var daysHeaderHtml = '';
  for (var di = 0; di < dates.length; di++) {
    var dk = dates[di];
    var dObj = htParseDateKey(dk);
    var wdIdx = htIsoWeekday(dk) - 1;
    var isTodayCol = dk === today;
    var showMonth = IS_DESKTOP && (di === 0 || (dObj && dObj.getDate() === 1));
    daysHeaderHtml +=
      '<div class="board-day-head' + (isTodayCol ? ' is-today' : '') + (isTodayCol && sum.isPerfectDay ? ' is-perfect' : '') + '" data-day-head="' + dk + '">' +
        (showMonth && dObj ? '<span class="board-day-month">' + MONTHS_SHORT[dObj.getMonth()] + '</span>' : (IS_DESKTOP ? '<span class="board-day-month"></span>' : '')) +
        '<span class="board-day-wd">' + WEEKDAYS_SHORT[wdIdx] + '</span>' +
        '<span class="board-day-num tabular-nums">' + (dObj ? dObj.getDate() : '') + '</span>' +
      '</div>';
  }

  // Construcción de filas (agrupadas si hay grupos, orden manual y filtro todos)
  var rowsHtml = '';
  var shouldGroup = sortedGroups.length > 0 && boardSort === 'manual' && boardFilter === 'all';

  if (!visibleHabits.length) {
    rowsHtml =
      '<div class="glass-card board-empty-filter">' +
        'Todos los hábitos de este filtro están completados. ' +
        '<button type="button" class="auth-link-btn" style="min-height:32px;" data-action="set-board-filter" data-val="all">Ver todos</button>' +
      '</div>';
  } else if (shouldGroup) {
    for (var g2 = 0; g2 < sortedGroups.length; g2++) {
      var group = sortedGroups[g2];
      var gHabits = visibleHabits.filter(function (h) { return h.group_id === group.id; });
      if (!gHabits.length) continue;
      rowsHtml +=
        '<div class="board-group-header' + (group.collapsed ? ' is-collapsed' : '') + '" data-action="toggle-group-collapse" data-id="' + htmlEscape(group.id) + '" role="button" tabindex="0">' +
          '<svg class="board-group-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>' +
          '<span>' + htmlEscape(group.name) + '</span>' +
          '<span class="board-group-count tabular-nums">' + gHabits.length + '</span>' +
        '</div>';
      if (!group.collapsed) {
        for (var gh = 0; gh < gHabits.length; gh++) {
          rowsHtml += renderBoardHabitRowHtml(gHabits[gh], dates, theme, today);
        }
      }
    }
    var ungrouped = visibleHabits.filter(function (h) { return !h.group_id || !_groupById[h.group_id]; });
    if (ungrouped.length) {
      rowsHtml +=
        '<div class="board-group-header is-static">' +
          '<span>Sin grupo</span>' +
          '<span class="board-group-count tabular-nums">' + ungrouped.length + '</span>' +
        '</div>';
      for (var ug = 0; ug < ungrouped.length; ug++) {
        rowsHtml += renderBoardHabitRowHtml(ungrouped[ug], dates, theme, today);
      }
    }
  } else {
    for (var vh = 0; vh < visibleHabits.length; vh++) {
      rowsHtml += renderBoardHabitRowHtml(visibleHabits[vh], dates, theme, today);
    }
  }

  // Móvil: cabecera sticky de 7 días + bandas full-width de recuadros grandes
  if (!IS_DESKTOP) {
    return (
      '<div class="tab-enter ev-mobile-board">' +
        controlsBarHtml +
        '<div class="ev-mob-days-sticky">' +
          '<div class="ev-tiles-grid">' + daysHeaderHtml + '</div>' +
        '</div>' +
        '<div class="ev-bands-list" id="boardRowsWrap">' + rowsHtml + '</div>' +
        '<div class="board-hint">Mantén pulsado un recuadro para saltar el día o escribir una nota.</div>' +
      '</div>'
    );
  }

  // Escritorio: gran tablero panorámico Liquid Glass de bloques grandes
  return (
    '<div class="tab-enter">' +
      controlsBarHtml +
      '<div class="board-card">' +
        '<div class="board-header-row">' +
          '<div class="board-habit-sticky board-head-label">Hábitos</div>' +
          '<div class="board-cells-track">' + daysHeaderHtml + '</div>' +
          '<div class="board-metrics-head"><span>Racha</span><span>Récord</span><span>Total</span></div>' +
        '</div>' +
        '<div class="board-rows-wrap" id="boardRowsWrap">' + rowsHtml + '</div>' +
      '</div>' +
      '<div class="board-hint">Clic izquierdo para completar · Clic derecho para saltar el día (Skip) o añadir una nota.</div>' +
    '</div>'
  );
}

// -----------------------------------------------------------------------------
// 4. Actualización incremental GPU de fila (cellPop + chainWave + perfectPulse)
// -----------------------------------------------------------------------------

function patchBoardAfterToggle(habitId, toggledDateKey, triggeredPop) {
  var row = document.querySelector('[data-board-row="' + habitId + '"]');
  var habit = _habitById[habitId];
  var today = todayKey();
  var theme = getEffectiveTheme();

  if (row && habit) {
    var stats = computeHabitStats(habit, today);
    var cells = row.querySelectorAll('.habit-cell');
    var waveDelayIdx = 0;

    cells.forEach(function (btn) {
      var dk = btn.getAttribute('data-date');
      var prevBg = btn.style.background;
      var wrapper = btn.parentNode;
      if (!wrapper) return;
      wrapper.innerHTML = renderSingleCellHtml(habit, dk, stats, theme, today);
      var newBtn = wrapper.firstElementChild;
      if (!newBtn) return;

      if (dk === toggledDateKey && triggeredPop) {
        newBtn.classList.add('pop');
      } else if (dk > toggledDateKey && newBtn.classList.contains('is-done') && newBtn.style.background !== prevBg) {
        waveDelayIdx++;
        (function (el, delay) {
          setTimeout(function () {
            el.classList.add('chain-wave');
            setTimeout(function () { el.classList.remove('chain-wave'); }, 320);
          }, delay);
        })(newBtn, Math.min(waveDelayIdx * 28, 280));
      }
    });

    // Actualizar contadores escritorio
    var mCur = row.querySelector('[data-metric="current"]');
    var mLong = row.querySelector('[data-metric="longest"]');
    var mTot = row.querySelector('[data-metric="total"]');
    if (mCur) {
      mCur.textContent = String(stats.currentStreak);
      mCur.classList.toggle('is-active', stats.currentStreak > 0);
      mCur.style.color = stats.currentStreak > 0 ? habit.color : '';
    }
    if (mLong) mLong.textContent = String(stats.longestStreak);
    if (mTot) mTot.textContent = String(stats.totalCompletions);

    // Actualizar contadores móvil
    var mMob = row.querySelector('[data-mobile-streak="' + habitId + '"]');
    var mBest = row.querySelector('[data-mobile-best="' + habitId + '"]');
    if (mMob) {
      mMob.textContent = String(stats.currentStreak);
      mMob.style.color = stats.currentStreak > 0 ? habit.color : '';
    }
    if (mBest) mBest.textContent = '/ ' + stats.longestStreak;
  }

  // Actualizar micro-anillo de progreso diario en cabecera y brillo de Día Perfecto
  var activeAll = habits.filter(function (h) { return h && !h.archived_at; });
  var sum = computeBoardSummary(activeAll, today);
  updateHeaderTodayPulse(sum);

  var todayHead = document.querySelector('[data-day-head="' + today + '"]');
  if (todayHead) {
    var wasPerfect = todayHead.classList.contains('is-perfect');
    todayHead.classList.toggle('is-perfect', sum.isPerfectDay);
    if (sum.isPerfectDay && !wasPerfect) {
      todayHead.classList.add('perfect-pulse');
      setTimeout(function () { todayHead.classList.remove('perfect-pulse'); }, 650);
    }
  }
}

// -----------------------------------------------------------------------------
// 5. Sheet de Detalle de Día (Skip + Nota diaria)
// -----------------------------------------------------------------------------

function openDayDetailModal(habitId, dateKey) {
  var habit = _habitById[habitId];
  if (!habit) return;
  var log = getHabitLog(habitId, dateKey);
  var status = log ? log.status : '';
  var note = log && log.note ? log.note : '';
  var stats = computeHabitStats(habit, todayKey());
  var chainPos = stats.chainPosByDate[dateKey] || 0;
  var root = document.getElementById('modalRoot');
  if (!root) return;

  root.innerHTML =
    '<div class="modal-bg visible" id="dayDetailModalBg" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dayDetailTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="modal-head">' +
          '<div class="modal-head-brand">' +
            '<div class="board-habit-icon" style="background:' + htmlEscape(habit.color) + '22;color:' + htmlEscape(habit.color) + ';">' + renderHabitIconSvg(habit.icon, 18) + '</div>' +
            '<div>' +
              '<h2 class="modal-title" id="dayDetailTitle">' + htmlEscape(habit.name) + '</h2>' +
              '<div class="modal-sub">' + htmlEscape(formatLongDateEs(dateKey)) + (chainPos ? ' · Día ' + chainPos + ' de la racha' : '') + '</div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="icon-btn-sm" data-action="close-modal" aria-label="Cerrar">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
        '</div>' +

        '<div class="form-field">' +
          '<label class="form-label">Estado del día</label>' +
          '<div class="day-status-grid" id="dayStatusGrid" data-selected="' + htmlEscape(status || 'done') + '">' +
            '<button type="button" class="day-status-opt' + (status === 'done' || !status ? ' active' : '') + '" data-action="select-day-status" data-val="done">' +
              renderHabitIconSvg('check', 16) + '<span>Completado</span>' +
            '</button>' +
            '<button type="button" class="day-status-opt' + (status === 'skipped' ? ' active' : '') + '" data-action="select-day-status" data-val="skipped">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg><span>Saltar (Skip)</span>' +
            '</button>' +
            '<button type="button" class="day-status-opt' + (!status && log ? ' active' : '') + '" data-action="select-day-status" data-val="">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg><span>Limpiar</span>' +
            '</button>' +
          '</div>' +
          '<div class="form-hint">Saltar un día mantiene intacta tu racha sin sumar un día adicional.</div>' +
        '</div>' +

        '<div class="form-field">' +
          '<label class="form-label" for="dayNoteInput">Nota diaria (opcional)</label>' +
          '<textarea id="dayNoteInput" class="form-textarea" rows="3" maxlength="500" placeholder="Ej. 35 minutos, 18 páginas, entrené por la mañana...">' + htmlEscape(note) + '</textarea>' +
        '</div>' +

        '<div class="modal-btns">' +
          '<button type="button" class="btn-secondary" data-action="close-modal">Cancelar</button>' +
          '<button type="button" class="btn-primary" data-action="save-day-detail" data-habit-id="' + htmlEscape(habitId) + '" data-date="' + htmlEscape(dateKey) + '">Guardar</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  lockBodyScroll();
}

function handleBoardCellTap(habitId, dateKey) {
  if (_longPressTriggered) {
    _longPressTriggered = false;
    return;
  }
  if (dateKey > todayKey()) return;
  var existing = getHabitLog(habitId, dateKey);
  if (existing && (existing.status === 'done' || existing.status === 'skipped')) {
    setHabitDayState(habitId, dateKey, '', '');
  } else {
    setHabitDayState(habitId, dateKey, 'done', '');
  }
}

// Pulsación larga (móvil) y clic derecho (escritorio) en celdas del tablero
document.addEventListener('pointerdown', function (e) {
  var cell = e.target.closest('.habit-cell[data-habit-id]');
  if (!cell || cell.disabled || e.button === 2) return;
  _longPressTriggered = false;
  _lpStartX = e.clientX;
  _lpStartY = e.clientY;
  clearTimeout(_longPressTimer);
  _longPressTimer = setTimeout(function () {
    _longPressTriggered = true;
    openDayDetailModal(cell.getAttribute('data-habit-id'), cell.getAttribute('data-date'));
  }, 420);
});

document.addEventListener('pointermove', function (e) {
  if (!_longPressTimer) return;
  if (Math.abs(e.clientX - _lpStartX) > 10 || Math.abs(e.clientY - _lpStartY) > 10) {
    clearTimeout(_longPressTimer);
    _longPressTimer = null;
  }
});

['pointerup', 'pointercancel', 'pointerleave'].forEach(function (evt) {
  document.addEventListener(evt, function () {
    clearTimeout(_longPressTimer);
    _longPressTimer = null;
  });
});

document.addEventListener('contextmenu', function (e) {
  var cell = e.target.closest('.habit-cell[data-habit-id]');
  if (!cell || cell.disabled) return;
  e.preventDefault();
  clearTimeout(_longPressTimer);
  openDayDetailModal(cell.getAttribute('data-habit-id'), cell.getAttribute('data-date'));
});

document.addEventListener('change', function (e) {
  var sel = e.target.closest('[data-action="set-board-sort"]');
  if (!sel) return;
  boardSort = sel.value || 'manual';
  renderCurrentView();
});

async function toggleGroupCollapse(groupId) {
  var g = _groupById[groupId];
  if (!g) return;
  g.collapsed = !g.collapsed;
  g.updated_at = new Date().toISOString();
  renderCurrentView();
  await persistOp('habit_groups', 'update', { collapsed: g.collapsed, updated_at: g.updated_at }, g.id);
}
