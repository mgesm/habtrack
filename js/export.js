'use strict';

// =============================================================================
// habtrack — Exportación (PDF White Edition A4, Excel, CSV, JSON),
// Copias en la Nube, Importación Atómica y Zona de Peligro (Fase 4)
// =============================================================================

var _vendorScriptPromises = Object.create(null);
var _exportBusy = false;
var _pendingImportPayload = null;
var _pdfIconCache = Object.create(null);

// -----------------------------------------------------------------------------
// 1. Carga diferida de librerías locales (vendor/jspdf y vendor/exceljs)
// -----------------------------------------------------------------------------

function loadLocalVendorScript(src, timeoutMs) {
  if (_vendorScriptPromises[src]) return _vendorScriptPromises[src];
  _vendorScriptPromises[src] = new Promise(function (resolve, reject) {
    var s = document.createElement('script');
    s.src = src;
    var timer = setTimeout(function () {
      delete _vendorScriptPromises[src];
      reject(new Error('Tiempo agotado cargando ' + src));
    }, timeoutMs || 12000);
    s.onload = function () {
      clearTimeout(timer);
      resolve();
    };
    s.onerror = function () {
      clearTimeout(timer);
      delete _vendorScriptPromises[src];
      reject(new Error('No se pudo cargar ' + src));
    };
    document.head.appendChild(s);
  });
  return _vendorScriptPromises[src];
}

async function ensureExportVendor(fmt) {
  if (fmt === 'pdf') {
    if (typeof window.jspdf === 'undefined') {
      await loadLocalVendorScript('./vendor/jspdf.umd.min.js');
    }
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (e) {}
    }
  } else if (fmt === 'xlsx') {
    if (typeof window.ExcelJS === 'undefined') {
      await loadLocalVendorScript('./vendor/exceljs.min.js');
    }
  }
}

function triggerBlobDownload(blob, filename) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
}

// Previene CSV/Excel Formula Injection (=, +, -, @, tab, CR)
function sanitizeSpreadsheetCell(text) {
  var s = String(text == null ? '' : text);
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

// -----------------------------------------------------------------------------
// 2. Copia JSON Local (Formato 1:1 con automatic-backup en Supabase Storage)
// -----------------------------------------------------------------------------

function buildFullBackupObject(reason) {
  return {
    app: 'habtrack',
    version: 1,
    exported_at: new Date().toISOString(),
    user_id: currentUser ? currentUser.id : null,
    reason: reason || 'local_export',
    data: {
      habit_groups: habitGroups.slice(),
      habits: habits.slice(),
      habit_logs: habitLogs.slice()
    }
  };
}

function exportBackupJSON(customSuffix) {
  var payload = buildFullBackupObject(customSuffix || 'local_export');
  var json = JSON.stringify(payload, null, 2);
  var blob = new Blob([json], { type: 'application/json' });
  var suffix = customSuffix ? ('_' + customSuffix) : '';
  triggerBlobDownload(blob, 'habtrack_backup_' + todayKey() + suffix + '.json');
  return true;
}

// -----------------------------------------------------------------------------
// 3. Modal de Exportación y Selección de Ámbito (Mes / Año / Rango / Todo)
// -----------------------------------------------------------------------------

function getAvailableDataYears() {
  var map = Object.create(null);
  var curY = new Date().getFullYear();
  map[String(curY)] = true;
  habitLogs.forEach(function (l) {
    if (l && l.log_date) {
      var y = String(l.log_date).slice(0, 4);
      if (/^\d{4}$/.test(y)) map[y] = true;
    }
  });
  return Object.keys(map).sort().reverse();
}

function lastDayOfMonthKey(year, month1Based) {
  var d = new Date(year, month1Based, 0);
  return year + '-' + pad(month1Based) + '-' + pad(d.getDate());
}

function openExportModal() {
  var root = document.getElementById('modalRoot');
  if (!root) return;
  var now = new Date();
  var curMonth = now.getMonth();
  var curYear = now.getFullYear();
  var years = getAvailableDataYears();
  var defaultFrom = htAddDays(todayKey(), -29);
  var defaultTo = todayKey();

  var monthOpts = MONTHS.map(function (m, idx) {
    return '<option value="' + idx + '"' + (idx === curMonth ? ' selected' : '') + '>' + capitalize(m) + '</option>';
  }).join('');

  var yearOpts = years.map(function (y) {
    return '<option value="' + y + '"' + (String(curYear) === y ? ' selected' : '') + '>' + y + '</option>';
  }).join('');

  root.innerHTML =
    '<div class="modal-bg visible" id="exportModalBg" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="exportModalTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="modal-head">' +
          '<div>' +
            '<div class="section-kicker" style="margin:0;color:var(--brand-accent);">Exportar datos</div>' +
            '<h2 class="modal-title" id="exportModalTitle">Informe y hojas de datos</h2>' +
          '</div>' +
          '<button type="button" class="icon-btn-sm" data-action="close-modal" aria-label="Cerrar">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
        '</div>' +

        '<div class="form-field">' +
          '<label class="form-label" for="expScopeSel">Periodo a incluir</label>' +
          '<select id="expScopeSel" class="form-select" data-action="change-export-scope">' +
            '<option value="month">Mes concreto</option>' +
            '<option value="year">Año completo</option>' +
            '<option value="range">Rango personalizado</option>' +
            '<option value="all">Todo el historial</option>' +
          '</select>' +
        '</div>' +

        '<div id="expMonthWrap" class="form-row-2">' +
          '<div class="form-field">' +
            '<label class="form-label" for="expMonthSel">Mes</label>' +
            '<select id="expMonthSel" class="form-select">' + monthOpts + '</select>' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label" for="expMonthYearSel">Año</label>' +
            '<select id="expMonthYearSel" class="form-select tabular-nums">' + yearOpts + '</select>' +
          '</div>' +
        '</div>' +

        '<div id="expYearWrap" class="form-field is-hidden">' +
          '<label class="form-label" for="expYearSel">Año</label>' +
          '<select id="expYearSel" class="form-select tabular-nums">' + yearOpts + '</select>' +
        '</div>' +

        '<div id="expRangeWrap" class="form-row-2 is-hidden">' +
          '<div class="form-field">' +
            '<label class="form-label" for="expFromDate">Desde</label>' +
            '<input type="date" id="expFromDate" class="form-input tabular-nums" value="' + defaultFrom + '">' +
          '</div>' +
          '<div class="form-field">' +
            '<label class="form-label" for="expToDate">Hasta</label>' +
            '<input type="date" id="expToDate" class="form-input tabular-nums" value="' + defaultTo + '">' +
          '</div>' +
        '</div>' +

        '<div class="form-field">' +
          '<label class="form-label">Elige el formato</label>' +
          '<div class="export-formats-grid">' +
            '<button type="button" class="export-fmt-btn" data-action="run-export" data-fmt="pdf">' +
              '<span class="export-fmt-title">PDF A4</span>' +
              '<span class="export-fmt-sub">Informe White Edition</span>' +
            '</button>' +
            '<button type="button" class="export-fmt-btn" data-action="run-export" data-fmt="xlsx">' +
              '<span class="export-fmt-title">Excel .xlsx</span>' +
              '<span class="export-fmt-sub">Resumen + Matriz + Notas</span>' +
            '</button>' +
            '<button type="button" class="export-fmt-btn" data-action="run-export" data-fmt="csv">' +
              '<span class="export-fmt-title">CSV</span>' +
              '<span class="export-fmt-sub">Tabla universal UTF-8</span>' +
            '</button>' +
          '</div>' +
        '</div>' +

        '<div class="status-msg" id="exportModalStatus"></div>' +
      '</div>' +
    '</div>';

  lockBodyScroll();
}

function updateExportScopeFields() {
  var sel = document.getElementById('expScopeSel');
  if (!sel) return;
  var v = sel.value;
  var mw = document.getElementById('expMonthWrap');
  var yw = document.getElementById('expYearWrap');
  var rw = document.getElementById('expRangeWrap');
  if (mw) mw.classList.toggle('is-hidden', v !== 'month');
  if (yw) yw.classList.toggle('is-hidden', v !== 'year');
  if (rw) rw.classList.toggle('is-hidden', v !== 'range');
}

function resolveExportRangeFromModal() {
  var sel = document.getElementById('expScopeSel');
  var scope = sel ? sel.value : 'month';
  var today = todayKey();

  if (scope === 'month') {
    var m = parseInt((document.getElementById('expMonthSel') || {}).value, 10);
    var y = parseInt((document.getElementById('expMonthYearSel') || {}).value, 10);
    if (isNaN(m) || isNaN(y)) return null;
    var from = y + '-' + pad(m + 1) + '-01';
    var to = lastDayOfMonthKey(y, m + 1);
    return { scope: 'month', from: from, to: to, label: capitalize(MONTHS[m]) + ' ' + y, slug: y + '-' + pad(m + 1) };
  }

  if (scope === 'year') {
    var yr = parseInt((document.getElementById('expYearSel') || {}).value, 10) || new Date().getFullYear();
    return { scope: 'year', from: yr + '-01-01', to: yr + '-12-31', label: 'Año ' + yr, slug: String(yr) };
  }

  if (scope === 'range') {
    var f = (document.getElementById('expFromDate') || {}).value || '';
    var t = (document.getElementById('expToDate') || {}).value || '';
    if (!f || !t) {
      showSuccessToast('Selecciona fecha de inicio y fin');
      return null;
    }
    if (f > t) { var tmp = f; f = t; t = tmp; }
    return { scope: 'range', from: f, to: t, label: formatShortDateEs(f) + ' a ' + formatShortDateEs(t), slug: f + '_' + t };
  }

  // Todo el historial
  var dates = habitLogs.map(function (l) { return l && l.log_date ? String(l.log_date).slice(0, 10) : ''; }).filter(Boolean).sort();
  var minD = dates[0] || today;
  var maxD = dates[dates.length - 1] || today;
  if (maxD < today) maxD = today;
  return { scope: 'all', from: minD, to: maxD, label: 'Historial completo', slug: 'completo_' + today };
}

function getFilteredLogsInRange(range) {
  return habitLogs
    .filter(function (l) {
      if (!l || !l.log_date) return false;
      var dk = String(l.log_date).slice(0, 10);
      if (range.from && dk < range.from) return false;
      if (range.to && dk > range.to) return false;
      return true;
    })
    .sort(function (a, b) {
      var cmp = String(a.log_date).localeCompare(String(b.log_date));
      if (cmp !== 0) return cmp;
      return String(a.habit_id).localeCompare(String(b.habit_id));
    });
}

async function runFormattedExport(fmt) {
  if (_exportBusy) return;
  var range = resolveExportRangeFromModal();
  if (!range) return;

  var statusEl = document.getElementById('exportModalStatus');
  var btns = document.querySelectorAll('#exportModalBg .export-fmt-btn');
  _exportBusy = true;
  btns.forEach(function (b) { b.disabled = true; });
  if (statusEl) {
    statusEl.textContent = 'Generando ' + fmt.toUpperCase() + '...';
    statusEl.className = 'status-msg';
  }

  try {
    await ensureExportVendor(fmt);
    if (fmt === 'csv') {
      exportHabtrackCSV(range);
    } else if (fmt === 'xlsx') {
      await exportHabtrackXLSX(range);
    } else if (fmt === 'pdf') {
      await exportHabtrackPDF(range);
    }
    closeActiveModal();
    showSuccessToast(fmt === 'pdf' ? 'Informe PDF descargado' : fmt === 'xlsx' ? 'Excel descargado' : 'CSV descargado');
  } catch (err) {
    console.error('Error exportando ' + fmt + ':', err);
    if (statusEl) {
      statusEl.textContent = 'No se pudo generar el archivo: ' + (err.message || 'error');
      statusEl.className = 'status-msg status-err';
    }
  } finally {
    _exportBusy = false;
    btns.forEach(function (b) { b.disabled = false; });
  }
}

// -----------------------------------------------------------------------------
// 4. Exportación CSV (UTF-8 BOM + RFC 4180 + Anti-Formula Injection)
// -----------------------------------------------------------------------------

function csvCell(val) {
  var safe = sanitizeSpreadsheetCell(val);
  if (/[",\r\n]/.test(safe)) {
    return '"' + safe.replace(/"/g, '""') + '"';
  }
  return safe;
}

function exportHabtrackCSV(range) {
  var today = todayKey();
  var statsByHabit = Object.create(null);
  habits.forEach(function (h) {
    statsByHabit[h.id] = computeHabitStats(h, today);
  });

  var header = ['Fecha', 'Dia_Semana', 'Habito', 'Grupo', 'Tipo', 'Frecuencia', 'Estado', 'Dia_Racha', 'Nota'];
  var lines = [header.join(',')];
  var logs = getFilteredLogsInRange(range);

  for (var i = 0; i < logs.length; i++) {
    var l = logs[i];
    var h = _habitById[l.habit_id];
    if (!h) continue;
    var dk = String(l.log_date).slice(0, 10);
    var grp = h.group_id && _groupById[h.group_id] ? _groupById[h.group_id].name : '';
    var st = statsByHabit[h.id];
    var chainPos = l.status === 'done' && st ? (st.chainPosByDate[dk] || 1) : '';
    var wd = WEEKDAYS_LABEL[htIsoWeekday(dk) - 1] || '';

    lines.push([
      csvCell(dk),
      csvCell(wd),
      csvCell(h.name),
      csvCell(grp),
      csvCell(h.kind === 'break' ? 'Romper' : 'Construir'),
      csvCell(describeHabitFrequency(h)),
      csvCell(l.status === 'skipped' ? 'Saltado' : 'Completado'),
      csvCell(chainPos),
      csvCell(l.note || '')
    ].join(','));
  }

  var csvContent = '\uFEFF' + lines.join('\r\n');
  var blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  triggerBlobDownload(blob, 'habtrack_' + range.slug + '.csv');
}

// -----------------------------------------------------------------------------
// 5. Exportación Excel .xlsx Multi-Hoja (Resumen + Matriz + Notas)
// -----------------------------------------------------------------------------

async function exportHabtrackXLSX(range) {
  var wb = new window.ExcelJS.Workbook();
  wb.creator = 'habtrack';
  wb.created = new Date();

  var today = todayKey();
  var capTo = range.to > today ? today : range.to;
  var logs = getFilteredLogsInRange(range);
  var allHabits = habits.slice().sort(function (a, b) {
    return (a.archived_at ? 1 : 0) - (b.archived_at ? 1 : 0) || (a.sort_order || 0) - (b.sort_order || 0);
  });

  // --- Hoja 1: Resumen ---
  var wsSum = wb.addWorksheet('Resumen');
  wsSum.columns = [
    { header: 'Hábito', key: 'name', width: 28 },
    { header: 'Grupo', key: 'group', width: 18 },
    { header: 'Tipo', key: 'kind', width: 14 },
    { header: 'Frecuencia', key: 'freq', width: 22 },
    { header: 'Estado', key: 'state', width: 13 },
    { header: 'Racha actual', key: 'cur', width: 14 },
    { header: 'Récord racha', key: 'best', width: 14 },
    { header: 'Completados (periodo)', key: 'doneP', width: 22 },
    { header: 'Saltados (periodo)', key: 'skipP', width: 19 },
    { header: 'Consistencia 30 d (%)', key: 'rate30', width: 21 }
  ];
  wsSum.getRow(1).font = { bold: true, color: { argb: 'FF0F172A' } };
  wsSum.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2F7F5' } };

  var doneByHabitPeriod = Object.create(null);
  var skipByHabitPeriod = Object.create(null);
  logs.forEach(function (l) {
    if (l.status === 'done') doneByHabitPeriod[l.habit_id] = (doneByHabitPeriod[l.habit_id] || 0) + 1;
    else if (l.status === 'skipped') skipByHabitPeriod[l.habit_id] = (skipByHabitPeriod[l.habit_id] || 0) + 1;
  });

  allHabits.forEach(function (h) {
    var st = computeHabitStats(h, today);
    var grp = h.group_id && _groupById[h.group_id] ? _groupById[h.group_id].name : '—';
    wsSum.addRow({
      name: sanitizeSpreadsheetCell(h.name),
      group: sanitizeSpreadsheetCell(grp),
      kind: h.kind === 'break' ? 'Romper' : 'Construir',
      freq: describeHabitFrequency(h),
      state: h.archived_at ? 'Archivado' : 'Activo',
      cur: st.currentStreak,
      best: st.longestStreak,
      doneP: doneByHabitPeriod[h.id] || 0,
      skipP: skipByHabitPeriod[h.id] || 0,
      rate30: st.rate30
    });
  });

  // --- Hoja 2: Matriz Hábitos × Fechas (acotada a máx. 366 días hasta capTo) ---
  var wsMat = wb.addWorksheet('Matriz');
  var matEnd = capTo >= range.from ? capTo : range.to;
  var matSpan = Math.max(0, htDiffDays(range.from, matEnd));
  var matStart = matSpan > 365 ? htAddDays(matEnd, -365) : range.from;
  var matDays = Math.max(0, htDiffDays(matStart, matEnd));
  var dateKeys = [];
  for (var d = 0; d <= matDays; d++) dateKeys.push(htAddDays(matStart, d));

  var matCols = [{ header: 'Hábito', key: 'habit', width: 26 }];
  dateKeys.forEach(function (dk) {
    matCols.push({ header: dk.slice(5), key: 'd_' + dk, width: 6.5 });
  });
  wsMat.columns = matCols;
  wsMat.getRow(1).font = { bold: true, size: 10 };

  allHabits.forEach(function (h) {
    var rowData = { habit: sanitizeSpreadsheetCell(h.name) };
    dateKeys.forEach(function (dk) {
      var lg = getHabitLog(h.id, dk);
      rowData['d_' + dk] = lg ? (lg.status === 'skipped' ? '—' : 1) : '';
    });
    var added = wsMat.addRow(rowData);
    var rgb = hexToRgbTuple(h.color);
    var pastelHex = 'FF' + [rgb[0], rgb[1], rgb[2]].map(function (c) {
      var mix = Math.round(c * 0.30 + 255 * 0.70);
      return mix.toString(16).padStart(2, '0').toUpperCase();
    }).join('');

    dateKeys.forEach(function (dk, cIdx) {
      var cell = added.getCell(cIdx + 2);
      cell.alignment = { horizontal: 'center' };
      if (cell.value === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pastelHex } };
        cell.font = { bold: true };
      }
    });
  });

  // --- Hoja 3: Registros y Notas ---
  var wsLogs = wb.addWorksheet('Registros y Notas');
  wsLogs.columns = [
    { header: 'Fecha', key: 'date', width: 13 },
    { header: 'Día', key: 'wd', width: 13 },
    { header: 'Hábito', key: 'habit', width: 26 },
    { header: 'Estado', key: 'status', width: 14 },
    { header: 'Nota diaria', key: 'note', width: 52 }
  ];
  wsLogs.getRow(1).font = { bold: true };
  wsLogs.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

  logs.forEach(function (l) {
    var h = _habitById[l.habit_id];
    if (!h) return;
    var dk = String(l.log_date).slice(0, 10);
    wsLogs.addRow({
      date: dk,
      wd: WEEKDAYS_LABEL[htIsoWeekday(dk) - 1] || '',
      habit: sanitizeSpreadsheetCell(h.name),
      status: l.status === 'skipped' ? 'Saltado' : 'Completado',
      note: sanitizeSpreadsheetCell(l.note || '')
    });
  });

  var buffer = await wb.xlsx.writeBuffer();
  var blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  triggerBlobDownload(blob, 'habtrack_' + range.slug + '.xlsx');
}

// -----------------------------------------------------------------------------
// 6. Exportación PDF Editorial "White Edition A4" (jsPDF + Retina Canvas)
// -----------------------------------------------------------------------------

function renderHabitIconForPdf(iconKey, hexColor) {
  var cacheKey = (iconKey || 'check') + '|' + (hexColor || '#009B93');
  if (_pdfIconCache[cacheKey]) return Promise.resolve(_pdfIconCache[cacheKey]);

  return new Promise(function (resolve) {
    try {
      var rgb = hexToRgbTuple(hexColor);
      var bgRgba = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0.15)';
      var inner = HABIT_ICON_PATHS[iconKey] || HABIT_ICON_PATHS.check;
      var svgStr =
        '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">' +
          '<rect x="2" y="2" width="92" height="92" rx="24" fill="' + bgRgba + '"/>' +
          '<g transform="translate(22,22) scale(2.166)" fill="none" stroke="' + hexColor + '" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
            inner +
          '</g>' +
        '</svg>';
      var img = new Image();
      img.onload = function () {
        var cv = document.createElement('canvas');
        cv.width = 96;
        cv.height = 96;
        var ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, 96, 96);
        var url = cv.toDataURL('image/png');
        _pdfIconCache[cacheKey] = url;
        resolve(url);
      };
      img.onerror = function () { resolve(null); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);
    } catch (e) {
      resolve(null);
    }
  });
}

function renderPdfHeatmapDataUrl(activeHabits, endDateKey) {
  var dpr = 3;
  var cols = 53;
  var cellSize = 11;
  var gap = 2.6;
  var step = cellSize + gap;
  var padL = 22;
  var padT = 18;
  var width = Math.ceil(padL + cols * step + 6);
  var height = Math.ceil(padT + 7 * step + 6);

  var cv = document.createElement('canvas');
  cv.width = width * dpr;
  cv.height = height * dpr;
  var ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  var wStart = getWeekStartPref();
  var rowLabels = wStart === 0 ? ['D', 'L', 'M', 'X', 'J', 'V', 'S'] : WEEKDAYS_SHORT;
  ctx.font = '600 8.5px Inter, Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#64748B';
  ctx.textBaseline = 'middle';
  [0, 2, 4, 6].forEach(function (r) {
    ctx.fillText(rowLabels[r], 2, padT + r * step + cellSize / 2);
  });

  var startRaw = htAddDays(endDateKey, -364);
  var startDow = htParseDateKey(startRaw).getDay();
  var alignOffset = wStart === 0 ? startDow : (startDow === 0 ? 6 : startDow - 1);
  var alignedStart = htAddDays(startRaw, -alignOffset);
  var totalDays = htDiffDays(alignedStart, endDateKey) + 1;
  var lastMonth = -1;

  for (var i = 0; i < totalDays; i++) {
    var dk = htAddDays(alignedStart, i);
    var col = Math.floor(i / 7);
    var row = i % 7;
    if (col >= cols) break;
    var x = padL + col * step;
    var y = padT + row * step;
    var dObj = htParseDateKey(dk);

    if (dObj && dObj.getDate() <= 7 && row === 0 && dObj.getMonth() !== lastMonth) {
      lastMonth = dObj.getMonth();
      ctx.fillStyle = '#64748B';
      ctx.textBaseline = 'top';
      ctx.fillText(MONTHS_SHORT[lastMonth], x, 2);
    }

    var info = computeDailyCompletionRatio(activeHabits, dk);
    var fill = '#EEF2F6';
    if (info.done > 0) {
      var a = 0.25 + info.ratio * 0.75;
      fill = 'rgba(0, 168, 158, ' + a.toFixed(3) + ')';
    }
    drawRoundedRect(ctx, x, y, cellSize, cellSize, 2.6);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  return { dataUrl: cv.toDataURL('image/png'), aspect: height / width };
}

function drawPdfBrandHeader(doc, rangeLabel) {
  // Emblema vectorial Kinetic h + orbe habtrack
  doc.setFillColor(13, 16, 24);
  doc.roundedRect(14, 12.5, 11, 11, 2.8, 2.8, 'F');
  // Pilar coral-ámbar izquierdo
  doc.setFillColor(255, 110, 62);
  doc.roundedRect(16.4, 14.5, 2, 7, 1, 1, 'F');
  // Arco y columna derecha turquesa-esmeralda
  doc.setFillColor(0, 199, 190);
  doc.roundedRect(18.2, 17.5, 4.2, 1.8, 0.8, 0.8, 'F');
  doc.setFillColor(52, 199, 89);
  doc.roundedRect(20.6, 17.5, 2, 4, 1, 1, 'F');
  // Orbe corona superior derecho
  doc.setFillColor(110, 238, 218);
  doc.circle(21.6, 15.6, 1.1, 'F');

  // Wordmark unitario limpio White Edition
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17.5);
  doc.setTextColor(15, 23, 42);
  doc.text('habtrack', 28, 19.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('Informe de constancia · ' + rangeLabel, 28, 24.2);

  var genDate = new Date().toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
  doc.text('Exportado: ' + genDate, 196, 19.6, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(14, 28, 196, 28);
}

async function exportHabtrackPDF(range) {
  var jsPDF = window.jspdf.jsPDF;
  var doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  var today = todayKey();
  var activeHabits = habits
    .filter(function (h) { return h && !h.archived_at; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
  var logsInRange = getFilteredLogsInRange(range);

  drawPdfBrandHeader(doc, range.label);

  // Cálculo de KPIs del informe
  var rateSum = 0;
  var bestRecord = 0;
  activeHabits.forEach(function (h) {
    var st = computeHabitStats(h, today);
    rateSum += st.rate30;
    if (st.longestStreak > bestRecord) bestRecord = st.longestStreak;
  });
  var avgRate30 = activeHabits.length ? Math.round(rateSum / activeHabits.length) : 0;
  var doneInPeriod = logsInRange.filter(function (l) { return l.status === 'done'; }).length;
  var skippedInPeriod = logsInRange.filter(function (l) { return l.status === 'skipped'; }).length;

  // 3 Tarjetas KPI vectoriales White Edition
  var kpis = [
    { label: 'CONSISTENCIA 30 D', val: avgRate30 + ' %', sub: activeHabits.length + ' hábitos activos', bg: [240, 253, 250], br: [204, 251, 241], fg: [0, 122, 116] },
    { label: 'RÉCORD DE RACHA', val: bestRecord + ' días', sub: 'mejor cadena histórica', bg: [240, 253, 244], br: [220, 252, 231], fg: [22, 128, 61] },
    { label: 'REGISTROS PERIODO', val: String(doneInPeriod), sub: skippedInPeriod + ' días saltados', bg: [238, 242, 255], br: [224, 231, 255], fg: [67, 56, 202] }
  ];

  var cardW = 58;
  var gapX = 4;
  for (var k = 0; k < 3; k++) {
    var cx = 14 + k * (cardW + gapX);
    var kp = kpis[k];
    doc.setFillColor(kp.bg[0], kp.bg[1], kp.bg[2]);
    doc.setDrawColor(kp.br[0], kp.br[1], kp.br[2]);
    doc.setLineWidth(0.25);
    doc.roundedRect(cx, 33, cardW, 22, 3, 3, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(kp.label, cx + 4, 38.5);

    doc.setFontSize(14);
    doc.setTextColor(kp.fg[0], kp.fg[1], kp.fg[2]);
    doc.text(kp.val, cx + 4, 46.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(kp.sub, cx + 4, 51.5);
  }

  var y = 62;

  // Heatmap Retina (365 días hasta fin del periodo o hoy)
  if (activeHabits.length > 0) {
    var hmEnd = range.to > today ? today : range.to;
    var hm = renderPdfHeatmapDataUrl(activeHabits, hmEnd);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text('MAPA DE CONSTANCIA (365 DÍAS)', 14, y);
    y += 3;

    var imgW = 182;
    var imgH = Math.round(imgW * hm.aspect * 10) / 10;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.roundedRect(14, y, imgW, imgH + 4, 2.5, 2.5, 'S');
    doc.addImage(hm.dataUrl, 'PNG', 15.5, y + 2, imgW - 3, imgH);
    y += imgH + 11;
  }

  // Tabla editorial de hábitos con iconos SVG rasterizados HD
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  doc.text('DESGLOSE POR HÁBITO', 14, y);
  y += 4;

  // Cabecera de tabla
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, y, 182, 7.5, 1.5, 1.5, 'F');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('HÁBITO', 24, y + 5);
  doc.text('FRECUENCIA', 96, y + 5);
  doc.text('RACHA', 142, y + 5, { align: 'right' });
  doc.text('RÉCORD', 160, y + 5, { align: 'right' });
  doc.text('PERIODO', 178, y + 5, { align: 'right' });
  doc.text('30 D', 193, y + 5, { align: 'right' });
  y += 9.5;

  var doneCountMap = Object.create(null);
  logsInRange.forEach(function (l) {
    if (l.status === 'done') doneCountMap[l.habit_id] = (doneCountMap[l.habit_id] || 0) + 1;
  });

  for (var i = 0; i < activeHabits.length; i++) {
    var h = activeHabits[i];
    if (y > 268) {
      doc.addPage();
      y = 20;
    }
    var st = computeHabitStats(h, today);
    var iconUrl = await renderHabitIconForPdf(h.icon, h.color);
    if (iconUrl) {
      doc.addImage(iconUrl, 'PNG', 15, y - 4.2, 6, 6);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    var cleanName = h.name.length > 34 ? h.name.slice(0, 33) + '...' : h.name;
    doc.text(cleanName, 24, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(100, 116, 139);
    doc.text(describeHabitFrequency(h), 96, y);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(st.currentStreak + ' d', 142, y, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.text(st.longestStreak + ' d', 160, y, { align: 'right' });
    doc.text(String(doneCountMap[h.id] || 0), 178, y, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 135, 128);
    doc.text(st.rate30 + '%', 193, y, { align: 'right' });

    doc.setDrawColor(235, 240, 245);
    doc.setLineWidth(0.15);
    doc.line(14, y + 3.2, 196, y + 3.2);
    y += 8.2;
  }

  // Notas registradas en el periodo
  var notesInPeriod = logsInRange.filter(function (l) {
    return l.note && String(l.note).trim().length > 0 && _habitById[l.habit_id];
  }).reverse();

  if (notesInPeriod.length > 0) {
    y += 5;
    if (y > 252) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text('DIARIO DE NOTAS (' + notesInPeriod.length + ')', 14, y);
    y += 5;

    var maxNotesPdf = Math.min(notesInPeriod.length, 60);
    for (var n = 0; n < maxNotesPdf; n++) {
      var nl = notesInPeriod[n];
      var nh = _habitById[nl.habit_id];
      var wrapped = doc.splitTextToSize(String(nl.note).trim(), 174);
      var blockH = 6 + wrapped.length * 4;
      if (y + blockH > 274) {
        doc.addPage();
        y = 20;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(15, 23, 42);
      doc.text(String(nl.log_date).slice(0, 10) + ' · ' + nh.name + (nl.status === 'skipped' ? ' (Saltado)' : ''), 16, y);
      y += 4;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(71, 85, 105);
      doc.text(wrapped, 16, y);
      y += wrapped.length * 3.8 + 2.5;

      doc.setDrawColor(241, 245, 249);
      doc.setLineWidth(0.15);
      doc.line(16, y - 1, 194, y - 1);
    }
  }

  // Pie de página numerado en todas las hojas
  var pageCount = doc.getNumberOfPages();
  for (var p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.18);
    doc.line(14, 284, 196, 284);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text('habtrack · Constancia visual sin ruido', 14, 288.5);
    doc.text('Página ' + p + ' de ' + pageCount, 196, 288.5, { align: 'right' });
  }

  doc.save('habtrack_informe_' + range.slug + '.pdf');
}

// -----------------------------------------------------------------------------
// 7. Copias Automáticas en la Nube (Supabase Storage + Edge Functions)
// -----------------------------------------------------------------------------

async function refreshCloudBackupStatus() {
  if (!currentUser || !sb || isOffline || !navigator.onLine) return;
  try {
    // Lectura directa protegida por RLS de backup_runs (funciona siempre, incluso sin Edge Function desplegada)
    var res = await sb
      .from('backup_runs')
      .select('created_at,status,path,error_message')
      .eq('user_id', currentUser.id)
      .order('created_at', { ascending: false })
      .limit(3);

    if (!res.error && Array.isArray(res.data)) {
      var completed = res.data.filter(function (r) { return r.status === 'completed'; });
      _cloudBackupStatus = {
        latest: completed[0] || res.data[0] || null,
        retainedCount: completed.length,
        checkedAt: Date.now()
      };
      updateCloudBackupDom();
    }
  } catch (e) {}
}

function updateCloudBackupDom() {
  var el = document.getElementById('cloudBackupStatusSub');
  if (!el) return;
  if (!_cloudBackupStatus) {
    el.textContent = isOffline ? 'Sin conexión para consultar copias en la nube' : 'Copias automáticas cada 5 días (retención de 3)';
    return;
  }
  if (!_cloudBackupStatus.latest) {
    el.textContent = 'Aún no hay copias registradas en la nube';
    return;
  }
  var dt = new Date(_cloudBackupStatus.latest.created_at).toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  if (_cloudBackupStatus.latest.status === 'completed') {
    el.textContent = 'Última copia: ' + dt + ' · ' + _cloudBackupStatus.retainedCount + '/3 retenidas';
  } else {
    el.textContent = 'Último intento con fallo (' + dt + ')';
  }
}

async function triggerManualCloudBackup(btnEl) {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Conéctate a internet para crear una copia en la nube');
    return;
  }
  if (!sb || !currentUser) return;
  if (btnEl) btnEl.disabled = true;
  try {
    if (offlineQueue.length && typeof processOfflineQueue === 'function') {
      await processOfflineQueue();
    }
    var res = await sb.functions.invoke('automatic-backup', { body: { reason: 'manual' } });
    if (res.error || (res.data && res.data.error)) {
      var msg = (res.data && res.data.error) || (res.error && res.error.message) || 'Edge Function no desplegada';
      showSuccessToast('Copia cloud no disponible (' + msg + '). Usa descarga JSON.');
      return;
    }
    await refreshCloudBackupStatus();
    showSuccessToast('Copia de seguridad guardada en la nube');
  } catch (err) {
    showSuccessToast('Despliega automatic-backup en Supabase para copias en la nube');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function openCloudRestorePreview(btnEl) {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Conéctate a internet para restaurar desde la nube');
    return;
  }
  if (!sb || !currentUser) return;
  if (btnEl) btnEl.disabled = true;
  try {
    var res = await sb.functions.invoke('restore-backup', { body: { action: 'preview' } });
    if (res.error || !res.data || !res.data.preview) {
      var errMsg = (res.data && res.data.error) || (res.error && res.error.message) || 'No hay copias en la nube';
      showSuccessToast(errMsg);
      return;
    }
    var pv = res.data.preview;
    var root = document.getElementById('modalRoot');
    if (!root) return;
    var dateStr = new Date(pv.created_at).toLocaleString('es-ES', {
      day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    root.innerHTML =
      '<div class="modal-bg visible" data-action="close-modal-bg">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="cloudRestoreTitle">' +
          '<div class="modal-handle"></div>' +
          '<div class="section-kicker" style="color:var(--brand-accent);">Restauración desde la nube</div>' +
          '<h2 class="modal-title" id="cloudRestoreTitle">Confirmar restauración</h2>' +
          '<p class="modal-sub" style="margin-top:6px;">Se creará automáticamente una copia de seguridad de tu estado actual antes de sustituir los datos.</p>' +
          '<div class="preview-counts-box tabular-nums">' +
            '<div class="preview-count-row"><span>Fecha de la copia</span><strong>' + htmlEscape(dateStr) + '</strong></div>' +
            '<div class="preview-count-row"><span>Grupos</span><strong>' + (pv.counts.habit_groups || 0) + '</strong></div>' +
            '<div class="preview-count-row"><span>Hábitos</span><strong>' + (pv.counts.habits || 0) + '</strong></div>' +
            '<div class="preview-count-row"><span>Registros diarios</span><strong>' + (pv.counts.habit_logs || 0) + '</strong></div>' +
          '</div>' +
          '<div class="modal-btns">' +
            '<button type="button" class="btn-secondary" data-action="close-modal">Cancelar</button>' +
            '<button type="button" class="btn-primary" data-action="execute-cloud-restore">Restaurar ahora</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    lockBodyScroll();
  } catch (e) {
    showSuccessToast('No se pudo consultar la copia en la nube');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function executeCloudRestore(btnEl) {
  if (!sb || !currentUser) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Restaurando...';
  }
  try {
    var res = await sb.functions.invoke('restore-backup', { body: { action: 'restore' } });
    if (res.error || !res.data || !res.data.ok) {
      var msg = (res.data && res.data.error) || (res.error && res.error.message) || 'Error al restaurar';
      showSuccessToast(msg);
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = 'Restaurar ahora';
      }
      return;
    }
    offlineQueue = [];
    await persistOfflineQueue();
    clearSecurePayloadCache(currentUser.id);
    _lastRemoteSyncTs = 0;
    closeActiveModal();
    await window.htSyncLoadData(true);
    await refreshCloudBackupStatus();
    showSuccessToast('Copia restaurada con éxito');
  } catch (err) {
    showSuccessToast('Error de red durante la restauración');
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = 'Restaurar ahora';
    }
  }
}

// -----------------------------------------------------------------------------
// 8. Importación Manual de Archivo JSON (Secuencia Atómica Protegida)
// -----------------------------------------------------------------------------

function normalizeImportedBackupJson(rawObj) {
  if (!rawObj || typeof rawObj !== 'object') throw new Error('El archivo no contiene un objeto JSON válido.');
  var block = rawObj.data && typeof rawObj.data === 'object' ? rawObj.data : rawObj;
  var groups = Array.isArray(block.habit_groups) ? block.habit_groups : (Array.isArray(block.habitGroups) ? block.habitGroups : null);
  var hbs = Array.isArray(block.habits) ? block.habits : null;
  var logs = Array.isArray(block.habit_logs) ? block.habit_logs : (Array.isArray(block.habitLogs) ? block.habitLogs : null);

  if (!hbs || !logs) {
    throw new Error('El JSON no corresponde a una copia válida de habtrack.');
  }
  return {
    exported_at: rawObj.exported_at || null,
    data: {
      habit_groups: groups || [],
      habits: hbs,
      habit_logs: logs
    }
  };
}

function triggerImportJsonPicker() {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Conéctate a internet para importar una copia de forma atómica');
    return;
  }
  var inp = document.getElementById('htImportFileInput');
  if (inp) {
    inp.value = '';
    inp.click();
  }
}

function handleImportFileSelected(file) {
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) {
    showSuccessToast('El archivo supera el límite de 15 MB');
    return;
  }
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var parsed = JSON.parse(String(reader.result || ''));
      var normalized = normalizeImportedBackupJson(parsed);
      _pendingImportPayload = normalized.data;
      openImportPreviewModal(file.name, normalized);
    } catch (err) {
      showSuccessToast(err.message || 'Archivo JSON inválido');
    }
  };
  reader.onerror = function () {
    showSuccessToast('No se pudo leer el archivo seleccionado');
  };
  reader.readAsText(file, 'utf-8');
}

function openImportPreviewModal(filename, normalized) {
  var root = document.getElementById('modalRoot');
  if (!root) return;
  var d = normalized.data;
  var expDate = normalized.exported_at
    ? new Date(normalized.exported_at).toLocaleString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'Copia local';

  root.innerHTML =
    '<div class="modal-bg visible" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="importPreviewTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="section-kicker" style="color:var(--brand-accent);">Vista previa de importación</div>' +
        '<h2 class="modal-title" id="importPreviewTitle">Sustituir datos actuales</h2>' +
        '<p class="modal-sub" style="margin-top:6px;">Antes de importar se guardará una copia de seguridad de tu estado actual y después se aplicará una sustitución atómica.</p>' +
        '<div class="preview-counts-box tabular-nums">' +
          '<div class="preview-count-row"><span>Archivo</span><strong>' + htmlEscape(filename) + '</strong></div>' +
          '<div class="preview-count-row"><span>Origen</span><strong>' + htmlEscape(expDate) + '</strong></div>' +
          '<div class="preview-count-row"><span>Grupos</span><strong>' + d.habit_groups.length + '</strong></div>' +
          '<div class="preview-count-row"><span>Hábitos</span><strong>' + d.habits.length + '</strong></div>' +
          '<div class="preview-count-row"><span>Registros diarios</span><strong>' + d.habit_logs.length + '</strong></div>' +
        '</div>' +
        '<div class="modal-btns">' +
          '<button type="button" class="btn-secondary" data-action="close-modal">Cancelar</button>' +
          '<button type="button" class="btn-primary" data-action="execute-json-import">Confirmar e importar</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  lockBodyScroll();
}

async function executeJsonImport(btnEl) {
  if (!_pendingImportPayload || !sb || !currentUser) return;
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Sin conexión · importación cancelada');
    return;
  }
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Creando copia previa...';
  }

  try {
    if (offlineQueue.length && typeof processOfflineQueue === 'function') {
      await processOfflineQueue();
    }

    // 1. Intentar backup previo en la nube; si la Edge Function no está activa y hay datos actuales, descargar backup local automático
    var cloudBackupOk = false;
    try {
      var bRes = await sb.functions.invoke('automatic-backup', { body: { reason: 'before_import' } });
      cloudBackupOk = !!(bRes && !bRes.error && bRes.data && bRes.data.ok);
    } catch (e) {}

    if (!cloudBackupOk && (habits.length > 0 || habitLogs.length > 0)) {
      exportBackupJSON('previo_importacion');
    }

    if (btnEl) btnEl.textContent = 'Importando...';

    // 2. Sustitución atómica en PostgreSQL mediante RPC replace_habits_data
    var payloadToApply = _pendingImportPayload;
    var rpcRes = await sb.rpc('replace_habits_data', { payload: payloadToApply });
    if (rpcRes.error) {
      throw new Error(rpcRes.error.message || 'Fallo en replace_habits_data');
    }

    _pendingImportPayload = null;
    offlineQueue = [];
    await persistOfflineQueue();
    clearSecurePayloadCache(currentUser.id);
    _lastRemoteSyncTs = 0;
    closeActiveModal();
    await window.htSyncLoadData(true);
    await refreshCloudBackupStatus();
    showSuccessToast('Copia importada correctamente');
  } catch (err) {
    console.error('Error importando JSON:', err);
    showSuccessToast('Error al importar: ' + (err.message || 'revisa la migración SQL'));
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = 'Confirmar e importar';
    }
  }
}

// -----------------------------------------------------------------------------
// 9. Zona de Peligro (Confirmación con frase explícita BORRAR + Backup previo)
// -----------------------------------------------------------------------------

function openDangerZoneModal(mode) {
  if (isOffline || !navigator.onLine) {
    showSuccessToast('Conéctate a internet para realizar operaciones de borrado');
    return;
  }
  var isAll = mode === 'all';
  var root = document.getElementById('modalRoot');
  if (!root) return;

  root.innerHTML =
    '<div class="modal-bg visible" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dangerModalTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="section-kicker" style="color:var(--red);">Zona de peligro</div>' +
        '<h2 class="modal-title" id="dangerModalTitle">' + (isAll ? 'Restablecer cuenta desde cero' : 'Vaciar historial de registros') + '</h2>' +
        '<p class="modal-sub" style="margin-top:6px;">' +
          (isAll
            ? 'Se descargará automáticamente una copia JSON de seguridad y se eliminarán todos tus grupos (' + habitGroups.length + '), hábitos (' + habits.length + ') y registros (' + habitLogs.length + ').'
            : 'Se descargará una copia JSON previa y se eliminarán los ' + habitLogs.length + ' registros diarios, manteniendo tus hábitos y grupos.') +
        '</p>' +
        '<div class="form-field" style="margin-top:14px;">' +
          '<label class="form-label" for="dangerPhraseInput">Escribe BORRAR para confirmar</label>' +
          '<input type="text" id="dangerPhraseInput" class="form-input" placeholder="BORRAR" autocomplete="off">' +
        '</div>' +
        '<div class="modal-btns">' +
          '<button type="button" class="btn-secondary" data-action="close-modal">Cancelar</button>' +
          '<button type="button" class="btn-danger" data-action="execute-danger-clear" data-mode="' + (isAll ? 'all' : 'logs_only') + '">Confirmar borrado</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  lockBodyScroll();
}

async function executeDangerZoneClear(mode, btnEl) {
  var inp = document.getElementById('dangerPhraseInput');
  var phrase = inp ? inp.value.trim() : '';
  if (phrase !== 'BORRAR') {
    showSuccessToast('Escribe exactamente BORRAR en mayúsculas');
    return;
  }
  if (!sb || !currentUser || isOffline || !navigator.onLine) return;

  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Borrando...';
  }

  try {
    if (habits.length > 0 || habitLogs.length > 0) {
      exportBackupJSON('antes_de_borrar');
    }

    var clearMode = mode === 'all' ? 'all' : 'logs_only';
    var rpc = await sb.rpc('clear_habits_data', { clear_mode: clearMode });
    if (rpc.error) {
      // Fallback atómico sobre replace_habits_data si aún no se ejecutó la 2ª migración SQL
      var fallbackPayload = clearMode === 'all'
        ? { habit_groups: [], habits: [], habit_logs: [] }
        : { habit_groups: habitGroups, habits: habits, habit_logs: [] };
      var fb = await sb.rpc('replace_habits_data', { payload: fallbackPayload });
      if (fb.error) throw new Error(fb.error.message || rpc.error.message);
    }

    offlineQueue = [];
    await persistOfflineQueue();
    clearSecurePayloadCache(currentUser.id);
    _lastRemoteSyncTs = 0;
    closeActiveModal();
    await window.htSyncLoadData(true);
    showSuccessToast(clearMode === 'all' ? 'Cuenta restablecida desde cero' : 'Historial de registros vaciado');
  } catch (err) {
    console.error('Error en borrado crítico:', err);
    showSuccessToast('No se pudo completar el borrado: ' + (err.message || 'error'));
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = 'Confirmar borrado';
    }
  }
}

// Listener de cambio en ámbito del modal de exportación e input oculto de archivo JSON
document.addEventListener('change', function (e) {
  if (e.target && (e.target.id === 'expScopeSel' || e.target.closest('[data-action="change-export-scope"]'))) {
    updateExportScopeFields();
    return;
  }
  if (e.target && e.target.id === 'htImportFileInput') {
    var file = e.target.files && e.target.files[0];
    if (file) handleImportFileSelected(file);
  }
});
