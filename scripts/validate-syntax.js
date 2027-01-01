'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT_DIR = path.resolve(__dirname, '..');
const JS_FILES = [
  'js/theme-init.js',
  'js/core.js',
  'js/habits.js',
  'js/sync.js',
  'js/board.js',
  'js/charts.js',
  'js/export.js',
  'js/ui.js',
  'js/bootstrap.js'
];

// Detecta emojis Unicode, ZWJ y variation selector-16 (política inviolable: CERO EMOJIS)
const EMOJI_REGEX = /[\u{1F300}-\u{1F9FF}\u{1FA00}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;

let errors = 0;
let checked = 0;

function checkNoEmojis(relPath, content) {
  const m = content.match(EMOJI_REGEX);
  if (m) {
    console.error(`✕ Emoji o selector gráfico detectado en ${relPath}: "${m[0]}" (viola política CERO EMOJIS)`);
    errors++;
  }
}

// 1. Validar todos los módulos JS (sintaxis estricta + cero emojis)
let combinedJs = '';
let allJsWithTheme = '';
for (const rel of JS_FILES) {
  const full = path.join(ROOT_DIR, rel);
  if (!fs.existsSync(full)) {
    console.error(`✕ Falta módulo JS: ${rel}`);
    errors++;
    continue;
  }
  const code = fs.readFileSync(full, 'utf8');
  checked++;
  if (!/^\s*['"]use strict['"];?/.test(code)) {
    console.error(`✕ Falta directiva 'use strict' en ${rel}`);
    errors++;
  }
  checkNoEmojis(rel, code);
  try {
    new vm.Script(code, { filename: rel });
    console.log(`✓ ${rel} válido (modo estricto)`);
  } catch (err) {
    console.error(`✕ Error de sintaxis en ${rel}:`, err.message);
    errors++;
  }
  allJsWithTheme += `\n// --- ${rel} ---\n` + code;
  if (rel !== 'js/theme-init.js') {
    combinedJs += `\n// --- ${rel} ---\n` + code;
  }
}

// 2. Validar serviceworker.js, CRITICAL_PRECACHE y OPTIONAL_PRECACHE
const swPath = path.join(ROOT_DIR, 'serviceworker.js');
let swCode = '';
if (fs.existsSync(swPath)) {
  swCode = fs.readFileSync(swPath, 'utf8');
  checked++;
  checkNoEmojis('serviceworker.js', swCode);
  try {
    new vm.Script(swCode, { filename: 'serviceworker.js' });
    console.log('✓ serviceworker.js válido');
  } catch (err) {
    console.error('✕ Error de sintaxis en serviceworker.js:', err.message);
    errors++;
  }

  for (const listName of ['CRITICAL_PRECACHE', 'OPTIONAL_PRECACHE']) {
    const m = swCode.match(new RegExp(`var\\s+${listName}\\s*=\\s*\\[([\\s\\S]*?)\\];`));
    if (m) {
      const entries = [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
      for (const entry of entries) {
        if (entry === './') continue;
        const target = path.join(ROOT_DIR, entry.replace(/^\.\//, ''));
        if (!fs.existsSync(target)) {
          console.error(`✕ Archivo en ${listName} no existe: ${entry}`);
          errors++;
        }
      }
      console.log(`✓ ${listName} verificado (${entries.length} entradas)`);
    }
  }
}

// 3. Validar index.html (CSP: cero scripts inline, cero handlers on*=, cero emojis, URL Supabase en CSP)
const htmlPath = path.join(ROOT_DIR, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
checkNoEmojis('index.html', html);

const inlineScriptRegex = /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
if (inlineScriptRegex.test(html)) {
  console.error('✕ Detectado <script> inline en index.html (viola CSP script-src self)');
  errors++;
} else {
  console.log('✓ Cero <script> inline en index.html');
}

const inlineHandlerRegex = /\son(?:click|change|input|pointerdown|submit|keydown|keyup|focus|blur|load|error)=/i;
if (inlineHandlerRegex.test(html)) {
  console.error('✕ Detectado handler inline on*= en index.html (viola CSP)');
  errors++;
} else {
  console.log('✓ Cero handlers inline on*= en index.html');
}

const sbUrl = (allJsWithTheme.match(/var SB_URL\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const cspMatch = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)
  || html.match(/http-equiv='Content-Security-Policy'\s+content='([^']+)'/i);
const csp = cspMatch ? cspMatch[1] : '';
if (sbUrl && csp) {
  const wssUrl = sbUrl.replace('https://', 'wss://');
  if (!csp.includes(sbUrl) || !csp.includes(wssUrl)) {
    console.error(`✕ CSP connect-src no autoriza https/wss de SB_URL (${sbUrl})`);
    errors++;
  } else {
    console.log('✓ CSP connect-src coherente con SB_URL (https + wss)');
  }
}

// 4. Validar styles.css (cero emojis + existencia de url() locales)
const css = fs.readFileSync(path.join(ROOT_DIR, 'styles.css'), 'utf8');
checkNoEmojis('styles.css', css);
for (const m of css.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)) {
  const target = path.join(ROOT_DIR, m[1].replace(/^\.\//, ''));
  if (!fs.existsSync(target)) {
    console.error(`✕ Recurso CSS inexistente: ${m[1]}`);
    errors++;
  }
}
console.log('✓ styles.css verificado (cero emojis y fuentes locales existentes)');

// 5. Validar manifest.json (JSON válido, cero emojis, iconos existentes)
try {
  const manifestRaw = fs.readFileSync(path.join(ROOT_DIR, 'manifest.json'), 'utf8');
  checkNoEmojis('manifest.json', manifestRaw);
  const manifest = JSON.parse(manifestRaw);
  for (const ic of manifest.icons || []) {
    if (!fs.existsSync(path.join(ROOT_DIR, ic.src))) {
      console.error(`✕ Icono de manifest.json no existe: ${ic.src}`);
      errors++;
    }
  }
  console.log('✓ manifest.json válido (iconos verificados)');
} catch (err) {
  console.error('✕ manifest.json inválido:', err.message);
  errors++;
}

// 6. Validar coherencia de delegación data-action y cero declaraciones top-level duplicadas
const usedActions = new Set();
for (const src of [html, allJsWithTheme]) {
  for (const m of src.matchAll(/data-action=['"]([^'"]+)['"]/g)) usedActions.add(m[1]);
}
const handledActions = new Set();
for (const m of allJsWithTheme.matchAll(/action\s*===\s*['"]([^'"]+)['"]/g)) handledActions.add(m[1]);
for (const m of allJsWithTheme.matchAll(/\[data-action=['"]([^'"]+)['"]\]/g)) handledActions.add(m[1]);
const unhandledActions = [...usedActions].filter((a) => !handledActions.has(a));
if (unhandledActions.length) {
  console.error('✕ Acciones data-action sin handler:', unhandledActions.join(', '));
  errors++;
} else {
  console.log(`✓ Delegación data-action completa (${usedActions.size}/${usedActions.size})`);
}

const topDecls = new Map();
for (const rel of JS_FILES) {
  const code = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
  for (const m of code.matchAll(/^(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/gm)) {
    const prev = topDecls.get(m[1]);
    if (prev) {
      console.error(`✕ Función global duplicada: ${m[1]} (${prev} y ${rel})`);
      errors++;
    } else {
      topDecls.set(m[1], rel);
    }
  }
}

// 7. Validar ausencia de recordatorios / notificaciones (regla funcional) y cero emojis en SQL/TS/docs
for (const extra of [
  'favicon.svg',
  'README.md',
  'PROJECT_CONTEXT.md',
  'supabase/functions/automatic-backup/index.ts',
  'supabase/functions/restore-backup/index.ts',
  'supabase/migrations/20270101000000_reset_and_initial_schema.sql',
  'supabase/migrations/20270101120000_clear_data_rpc_and_storage_hardening.sql'
]) {
  const fp = path.join(ROOT_DIR, extra);
  if (fs.existsSync(fp)) checkNoEmojis(extra, fs.readFileSync(fp, 'utf8'));
}
if (/\b(pushManager|Notification\.requestPermission|recordatorio)\b/i.test(allJsWithTheme)) {
  console.error('✕ Detectado código de recordatorios/notificaciones no deseado');
  errors++;
} else {
  console.log('✓ Sin recordatorios ni notificaciones Push (conforme a especificación)');
}

// 8. Validar presencia de APP_VERSION y CACHE_NAME
const appVer = (allJsWithTheme.match(/var APP_VERSION\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const cacheName = (swCode.match(/var CACHE_NAME\s*=\s*['"]([^'"]+)['"]/) || [])[1];
if (!appVer || !cacheName) {
  console.error('✕ Falta APP_VERSION o CACHE_NAME');
  errors++;
} else {
  console.log(`✓ Versionado coherente: APP_VERSION=${appVer} | CACHE_NAME=${cacheName}`);
}

// 9. Validación combinada de módulos de runtime
try {
  new vm.Script(combinedJs, { filename: 'habtrack-combined.js' });
  console.log('✓ Validación combinada de módulos OK');
} catch (err) {
  console.error('✕ Error en validación combinada:', err.message);
  errors++;
}

if (errors > 0) {
  console.error(`\nFallo de validación: ${errors} error(es) encontrado(s).`);
  process.exit(1);
} else {
  console.log(`\nÉxito: ${checked} archivos JS, index.html, styles.css, manifest.json, docs y SQL/Edge Functions validados.`);
  process.exit(0);
}
