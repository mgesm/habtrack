'use strict';
var APP_VERSION = '2027.01.01.6';
var APP_PUBLISHED_AT = '01/01/2027 12:58 CET';
var SB_URL = 'https://bpwwjfibxjvrkodhvthe.supabase.co';
var SB_KEY = 'sb_publishable_DUno6axx3HkSElLGRQnKhQ_oGnVddHb';
var sb = window.supabase && typeof window.supabase.createClient === 'function'
  ? window.supabase.createClient(SB_URL, SB_KEY)
  : null;

// Paleta curada de 12 colores armónicos (DESIGN_SYSTEM.md)
var PALETTE = [
  '#007AFF', // Azul cobalto
  '#34C759', // Verde esmeralda
  '#FF9500', // Ámbar cálido
  '#FF3B30', // Rojo coral
  '#AF52DE', // Púrpura orquídea
  '#5856D6', // Índigo eléctrico
  '#00C7BE', // Turquesa
  '#32ADE6', // Celeste
  '#FF2D55', // Rosa frambuesa
  '#A2845E', // Bronce
  '#64D2FF', // Azul cielo
  '#30B0C7'  // Cian profundo
];

var MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];
var MONTHS_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
var WEEKDAYS_SHORT = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
var WEEKDAYS_LABEL = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

// Catálogo de iconos vectoriales monocromáticos SVG para hábitos (CERO EMOJIS)
var HABIT_ICON_PATHS = {
  check: '<polyline points="20 6 9 17 4 12"/>',
  flame: '<path d="M12 2c.5 3.5-2 5.5-2 8.5a4 4 0 0 0 8 0c0-3-2-5.5-3-7.5 0 2-1.5 3-2 3 .5-1.5 0-3-1-4z"/><path d="M8.5 14.5A3.5 3.5 0 0 0 12 18a3.5 3.5 0 0 0 3.5-3.5"/>',
  drop: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  run: '<circle cx="15" cy="4" r="2"/><path d="M10 17l-2 5"/><path d="M14 14l3 8"/><path d="M9 11l3-3 4 2 3-2"/><path d="M12 8l-2 6 4 2"/>',
  dumbbell: '<path d="M6.5 6.5v11"/><path d="M17.5 6.5v11"/><path d="M3 9.5v5"/><path d="M21 9.5v5"/><path d="M6.5 12h11"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sun: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>',
  heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
  brain: '<path d="M9.5 2A2.5 2.5 0 0 0 7 4.5v.5A2.5 2.5 0 0 0 4.5 7.5a2.5 2.5 0 0 0 .5 4.9A3 3 0 0 0 7 18a3 3 0 0 0 5 2.2V2"/><path d="M14.5 2A2.5 2.5 0 0 1 17 4.5v.5a2.5 2.5 0 0 1 2.5 2.5 2.5 2.5 0 0 1-.5 4.9A3 3 0 0 1 17 18a3 3 0 0 1-5 2.2V2"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.78 10-10 10z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  bike: '<circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-3-3 4-3 2 3h3"/>',
  cup: '<path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>'
};

// Estado global de sesión y datos
var currentUser = null;
var habitGroups = [];
var habits = [];
var habitLogs = [];
var activeTab = 0;
var authMode = 'login';
var IS_DESKTOP = window.innerWidth >= 768;
var isOffline = navigator.onLine === false;
var offlineQueue = [];
var syncState = isOffline ? 'offline' : 'ok';
var boardAnchorDate = '';

// Preferencias locales (tema, inicio de semana, dirección de tablero)
function getThemePref() {
  try {
    var v = localStorage.getItem('ht_theme');
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch (e) {
    return 'auto';
  }
}

function setThemePref(mode) {
  var next = mode === 'light' || mode === 'dark' ? mode : 'auto';
  try {
    if (next === 'auto') localStorage.removeItem('ht_theme');
    else localStorage.setItem('ht_theme', next);
  } catch (e) {}
  if (next === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', next);
  if (typeof syncThemeColorMeta === 'function') syncThemeColorMeta(next);
}

function getEffectiveTheme() {
  var pref = getThemePref();
  if (pref === 'light' || pref === 'dark') return pref;
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

function getWeekStartPref() {
  try {
    return localStorage.getItem('ht_week_start') === '0' ? 0 : 1; // 1=Lunes, 0=Domingo
  } catch (e) {
    return 1;
  }
}

function setWeekStartPref(val) {
  try {
    localStorage.setItem('ht_week_start', val === 0 ? '0' : '1');
  } catch (e) {}
}

function getBoardDirectionPref() {
  try {
    return localStorage.getItem('ht_board_dir') === 'today-left' ? 'today-left' : 'today-right';
  } catch (e) {
    return 'today-right';
  }
}

function setBoardDirectionPref(val) {
  try {
    localStorage.setItem('ht_board_dir', val === 'today-left' ? 'today-left' : 'today-right');
  } catch (e) {}
}

// Utilidades de texto y seguridad
function pad(n) {
  return String(n).padStart(2, '0');
}

function htmlEscape(s) {
  return s == null
    ? ''
    : String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/`/g, '&#96;');
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function maskEmail(email) {
  var str = String(email || '');
  var parts = str.split('@');
  if (parts.length !== 2) return str;
  var name = parts[0];
  var visible = name.length <= 2 ? name[0] || '' : name.slice(0, 2);
  return visible + '•••@' + parts[1];
}

// Utilidades seguras de fechas en hora local (evita saltos UTC)
function toDateKey(dateObj) {
  var d = dateObj instanceof Date ? dateObj : new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function todayKey() {
  return toDateKey(new Date());
}

function parseDateKey(key) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), 12, 0, 0);
}

function addDays(dateKey, delta) {
  var d = parseDateKey(dateKey);
  if (!d) return todayKey();
  d.setDate(d.getDate() + delta);
  return toDateKey(d);
}

function isoWeekday(dateKey) {
  var d = parseDateKey(dateKey);
  if (!d) return 1;
  var day = d.getDay();
  return day === 0 ? 7 : day; // 1=Lun .. 7=Dom
}

function formatShortDateEs(dateKey) {
  var d = parseDateKey(dateKey);
  if (!d) return '';
  return d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()];
}

function formatLongDateEs(dateKey) {
  var d = parseDateKey(dateKey);
  if (!d) return '';
  var wd = WEEKDAYS_LABEL[isoWeekday(dateKey) - 1];
  return wd + ', ' + d.getDate() + ' de ' + MONTHS[d.getMonth()];
}

function renderHabitIconSvg(iconKey, size) {
  var s = size || 18;
  var inner = HABIT_ICON_PATHS[iconKey] || HABIT_ICON_PATHS.check;
  return (
    '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s +
    '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    inner +
    '</svg>'
  );
}

function renderEmptyState(title, subtitle, iconSvg, actionHtml) {
  return (
    '<div class="glass-card empty-state">' +
      '<div class="empty-state-icon">' +
        (iconSvg || renderHabitIconSvg('target', 24)) +
      '</div>' +
      '<div class="empty-state-title">' + htmlEscape(title) + '</div>' +
      '<div class="empty-state-sub">' + htmlEscape(subtitle) + '</div>' +
      (actionHtml ? '<div style="margin-top:8px;">' + actionHtml + '</div>' : '') +
    '</div>'
  );
}

// Bloqueo de scroll para modales
function lockBodyScroll() {
  document.body.classList.add('modal-open');
}

function unlockBodyScroll() {
  document.body.classList.remove('modal-open');
}

// Sistema de toasts (Dynamic Island Undo + informativo)
var _successToastTimer = null;
function showSuccessToast(msg) {
  var el = document.getElementById('successToast');
  if (!el) return;
  el.textContent = String(msg || '');
  el.classList.add('show');
  clearTimeout(_successToastTimer);
  _successToastTimer = setTimeout(function () {
    el.classList.remove('show');
  }, 2400);
}

var _undoToastTimer = null;
var _undoToastCallback = null;
function showUndoToast(msg, onAction, btnLabel) {
  var el = document.getElementById('undoToast');
  var msgEl = document.getElementById('undoToastMsg');
  var btnEl = document.getElementById('undoToastBtn');
  if (!el || !msgEl || !btnEl) return;
  msgEl.textContent = String(msg || '');
  btnEl.textContent = btnLabel || 'Deshacer';
  _undoToastCallback = typeof onAction === 'function' ? onAction : null;
  el.classList.add('show');
  clearTimeout(_undoToastTimer);
  _undoToastTimer = setTimeout(function () {
    el.classList.remove('show');
    _undoToastCallback = null;
  }, 5500);
}

function triggerUndoToastAction() {
  var cb = _undoToastCallback;
  _undoToastCallback = null;
  var el = document.getElementById('undoToast');
  if (el) el.classList.remove('show');
  clearTimeout(_undoToastTimer);
  if (typeof cb === 'function') cb();
}

boardAnchorDate = todayKey();
