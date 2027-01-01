# habtrack — Contexto Técnico y Operativo

> **Versión del documento:** 1.2 (Rediseño Everyday-First + Identidad Syne / Kinetic h)  
> **Última actualización:** 2027-01-01  
> **Repositorio:** `mgesm/habtrack` (rama `main`)  
> **Producción prevista:** https://mgesm.github.io/habtrack/  
> **Supabase:** proyecto `bpwwjfibxjvrkodhvthe`

## Regla de seguridad y mantenimiento
- Nunca anotar en este documento secretos, tokens privados, JWT, contraseñas ni claves de servicio (`service_role`).
- Actualizar este documento y su changelog tras cada fase o cambio relevante.
- Antes de publicar cualquier cambio frontend, ejecutar `node scripts/validate-syntax.js`, incrementar `APP_VERSION` (`js/core.js`), `APP_PUBLISHED_AT` y `CACHE_NAME` (`serviceworker.js`).

## 1. Qué es habtrack
`habtrack` es una PWA privada de seguimiento diario de hábitos inspirada en la mecánica completa de **everyday.app Pro** ("Don't Break the Chain" con escalas cromáticas progresivas por racha), construida sobre el lenguaje de diseño **White Edition & Liquid Glass** del ecosistema FinTrack pero con identidad visual propia:
- **Tipografía de marca exclusiva:** `Syne` (pesos `700`/`800`, alojada en `fonts/`) con wordmark sólido unitario `habtrack` + `Inter` para interfaz y datos con `tabular-nums`.
- **Emblema propio:** cinta cinética escultórica en forma de `h` (coral→ámbar→turquesa→esmeralda) coronada por un orbe luminoso sobre base obsidian glass (`favicon.svg`, `icon-192.png`, `icon-512.png`).
- **Pantalla de carga propia:** animación *Kinetic Ribbon Ignition* sobre el emblema SVG y wordmark en `Syne 800`.
- **Disposición propia (diferenciada de FinTrack):** barra superior flotante *Top Island* en escritorio (sin sidebar izquierdo) + micro-anillo de progreso diario en cabecera + tablero everyday-first protagonista con recuadros grandes (`44–52 px` en bandas full-width de 7 días en móvil y `44×44 px` panorámicos en escritorio).
- **Reglas funcionales acordadas:**
  - Hábitos binarios (`Completado / Saltado / Vacío`) + **Nota diaria** libre por celda.
  - Hábitos ilimitados, grupos colapsables, frecuencias flexibles (`daily`, `weekdays`, `custom_days`, `weekly_target`), modo ruptura (`break`) y archivado no destructivo.
  - **Sin recordatorios** (ni banners de riesgo, ni Web Push ni correos).
  - **CERO EMOJIS** en toda la aplicación, alertas y exportaciones (iconografía 100 % SVG monocromática).

## 2. Arquitectura actual (Fase 1)
SPA estática **zero-bundler** con CSP estricta (`script-src 'self'`, cero scripts o handlers inline, delegación `data-action`):

| Ruta | Responsabilidad |
|---|---|
| `index.html` | App shell PWA, CSP estricta, splash *Chain Ignition*, pantalla Auth y layouts móvil/escritorio. |
| `styles.css` | Sistema *White Edition & Liquid Glass* con identidad propia de `habtrack`, claro/oscuro y `prefers-reduced-motion`. |
| `js/theme-init.js` | Script síncrono en `<head>` para aplicar `ht_theme` antes del primer pintado (cero FOUC). |
| `js/core.js` | Cliente Supabase, estado global, `PALETTE` (12 colores), catálogo de 24 iconos SVG, utilidades de fecha local y toasts. |
| `js/habits.js` | Motor puro y testeable en Node: índices `O(1)`, evaluación de frecuencias (`daily`, `weekdays`, `custom_days`, `weekly_target`), cálculo de rachas/récords/totales, modo ruptura y motor cromático *shades*. |
| `js/sync.js` | Sincronización multi-dispositivo: caché local cifrada AES-GCM 256 bits en IndexedDB, cola offline cifrada con coalescencia, `navigator.locks`, backoff exponencial + jitter, Dead-Letter Queue con rescate JSON y suscripción Supabase Realtime. |
| `js/board.js` | Tablero interactivo estilo everyday Pro, navegación temporal ilimitada, filtros/orden, grupos colapsables, actualización incremental GPU (`cellPop`, `chainWave`, `perfectPulse`) y sheet de detalle de día (`Skip` + notas). |
| `js/charts.js` | Pestaña Análisis: Heatmap anual de 365 días en Canvas 2D Hi-DPI, curva de consistencia `1.6px` (30D/90D/1A), barras por día de semana, calendario mensual por hábito y diario filtrable de notas. |
| `js/export.js` | Exportación PDF editorial *White Edition A4* (jsPDF + heatmap/iconos Retina), Excel `.xlsx` multi-hoja (ExcelJS), CSV UTF-8 BOM, copia JSON, copias en la nube, importación atómica (`replace_habits_data`) y Zona de Peligro (`clear_habits_data`). |
| `js/ui.js` | Supabase Auth, navegación de 4 pestañas, gestión completa de hábitos/grupos/archivados, drag-and-drop táctil/ratón, swipe móvil, panel completo de Ajustes y delegación `data-action`. |
| `js/bootstrap.js` | Protección contra pinch-zoom táctil y ciclo de vida coordinado del Service Worker (`SKIP_WAITING`). |
| `serviceworker.js` | Caché versionada atómica (`habtrack-cache-v6`), network-first con timeout 1.200 ms para navegación. |
| `supabase/functions/automatic-backup/index.ts` | Copia automática cada 5 días con retención de 3 copias en bucket privado `habtrack-backups`, copia manual autenticada y copia `before_import`. |
| `supabase/functions/restore-backup/index.ts` | Vista previa (`preview`) y restauración segura (`restore`) con snapshot `before_restore` previo a `replace_habits_data`. |
| `manifest.json`, `favicon.svg`, `icon-192.png`, `icon-512.png` | Metadatos PWA e iconos propios de `habtrack`. |
| `fonts/`, `vendor/`, `supabase-js.min.js` | Fuentes locales (`Syne` + `Inter`) y dependencias locales para operación offline. |
| `supabase/migrations/20270101000000_reset_and_initial_schema.sql` | Reset limpio del esquema legacy + tablas (`habit_groups`, `habits`, `habit_logs`, `backup_runs`, `backup_scheduler_secret`), RLS estricto, Realtime, bucket `habtrack-backups` y RPC `replace_habits_data(jsonb)`. |
| `scripts/validate-syntax.js` | Validación estática JS en modo estricto, CSP (`script-src 'self'` + `SB_URL` https/wss), `CRITICAL_PRECACHE`/`OPTIONAL_PRECACHE`, iconos de `manifest.json`, fuentes CSS, cobertura `data-action`, cero duplicados, cero recordatorios y verificación ampliada de cero emojis/ZWJ/VS16. |

## 3. Changelog
| Fecha | Fase / Cambio | Archivos afectados | Validación |
|---|---|---|---|
| 2027-01-01 | **Fase 1:** Cimientos de `habtrack`, identidad visual propia (`Sora`, isotipo 2×2, carga *Chain Ignition*), app shell responsive móvil/escritorio, Supabase Auth, PWA/SW, migración SQL de reset limpio + esquema inicial con RLS/Realtime/RPC y validador estático. | `index.html`, `styles.css`, `js/theme-init.js`, `js/core.js`, `js/ui.js`, `js/bootstrap.js`, `manifest.json`, `serviceworker.js`, `favicon.svg`, `icon-192.png`, `icon-512.png`, `fonts/*`, `vendor/*`, `supabase/*`, `scripts/validate-syntax.js`, `PROJECT_CONTEXT.md`. | `node scripts/validate-syntax.js` (0 errores). |
| 2027-01-01 | **Fase 2:** Motor puro de hábitos/rachas/frecuencias/shades (`js/habits.js`), tablero interactivo estilo everyday Pro con actualización incremental GPU (`cellPop`, `chainWave`, `perfectPulse`), `Skip` y notas diarias por long-press/clic derecho (`js/board.js`), gestión completa de hábitos, grupos, archivado, drag-and-drop y swipe móvil (`js/ui.js`), y suite unitaria (`scripts/test-habits-engine.js`). | `js/habits.js`, `js/board.js`, `js/ui.js`, `js/core.js`, `styles.css`, `index.html`, `serviceworker.js`, `scripts/validate-syntax.js`, `scripts/test-habits-engine.js`, `PROJECT_CONTEXT.md`. | `node scripts/validate-syntax.js` y `node scripts/test-habits-engine.js` (9/9 OK); versión `2027.01.01.2`, caché `v2`. |
| 2027-01-01 | **Fase 3:** Pestaña Análisis completa (`js/charts.js`): Heatmap anual de 365 días en Canvas 2D Hi-DPI con tooltip táctil/hover, curva de consistencia `1.6px` (30D/90D/1A), consistencia por día de semana, calendario mensual interactivo por hábito y diario filtrable de notas. | `js/charts.js`, `js/ui.js`, `js/core.js`, `styles.css`, `index.html`, `serviceworker.js`, `scripts/validate-syntax.js`, `PROJECT_CONTEXT.md`. | `node scripts/validate-syntax.js` y `node scripts/test-habits-engine.js`; versión `2027.01.01.3`, caché `v3`. |
| 2027-01-01 | **Fase 4:** Sincronización offline cifrada AES-GCM 256 bits en IndexedDB, cola offline con coalescencia, `navigator.locks`, backoff exponencial, Dead-Letter Queue y Realtime (`js/sync.js`); Edge Functions `automatic-backup` y `restore-backup`; exportación PDF editorial *White Edition A4*, Excel `.xlsx`, CSV, JSON, importación atómica y Zona de Peligro (`js/export.js`, migración `clear_habits_data`). | `js/sync.js`, `js/export.js`, `js/ui.js`, `js/core.js`, `styles.css`, `index.html`, `serviceworker.js`, `supabase/functions/*`, `supabase/migrations/*`, `scripts/validate-syntax.js`, `scripts/test-sync-and-export.js`, `PROJECT_CONTEXT.md`. | `node scripts/validate-syntax.js`, `node scripts/test-habits-engine.js` (9/9) y `node scripts/test-sync-and-export.js` (5/5); versión `2027.01.01.4`, caché `v4`. |
| 2027-01-01 | **Fase 5:** Auditoría integral estática/semántica y pulido final: accesibilidad por teclado (`Enter`/`Space` en `[role="button"]`, `:focus-visible`, submit controlado de `habitForm`), consistencia `data-action="change-export-scope"`, ajuste responsive móvil (`aspect-ratio` en `.habit-cell`, wrapping en 360–520 px), validador ampliado, tests extra (12/12 motor + 6/6 sync/export) y `README.md`. | `js/ui.js`, `js/export.js`, `js/core.js`, `styles.css`, `serviceworker.js`, `scripts/validate-syntax.js`, `scripts/test-habits-engine.js`, `scripts/test-sync-and-export.js`, `README.md`, `PROJECT_CONTEXT.md`. | `validate-syntax.js`, `test-habits-engine.js` (12/12) y `test-sync-and-export.js` (6/6) OK; versión `2027.01.01.5`, caché `v5`. |
| 2027-01-01 | **Despliegue Supabase (`bpwwjfibxjvrkodhvthe`):** Proyecto vinculado vía CLI; verificado esquema limpio (5 tablas vacías, RLS y Realtime activos, bucket privado `habtrack-backups`), endurecido `REVOKE ... FROM PUBLIC, anon` en RPCs, habilitados `pg_cron` + `pg_net` con token aleatorio en Vault y job `habtrack-automatic-backup` (`0 4 * * *`), y desplegadas Edge Functions `automatic-backup` (`verify_jwt=false`) y `restore-backup` (`verify_jwt=true`). | `supabase/config.toml`, `supabase/migrations/20270101130000_revoke_anon_and_enable_backup_cron.sql`, `PROJECT_CONTEXT.md`. | Ambas funciones `ACTIVE` y devolviendo HTTP `401` sin auth; `anon_exec=false`, `cron.job` activo, `backup_scheduler_secret=1` fila. |
| 2027-01-01 | **Rediseño visual Everyday-First e identidad propia:** Nueva fuente de marca **`Syne` (700/800)** con wordmark unitario `habtrack`, nuevo emblema escultórico Kinetic `h` + orbe (`favicon.svg`, `icon-192.png`, `icon-512.png`, PDF), nueva pantalla de carga *Kinetic Ribbon Ignition*, layout propio de escritorio con barra superior flotante *Top Island* (sin sidebar de FinTrack), micro-anillo diario en cabecera (eliminando KPI cards superiores) y tablero de **recuadros grandes** (`44–52 px` en bandas de 7 columnas en móvil y `44×44 px` panorámicos en escritorio). | `index.html`, `styles.css`, `js/board.js`, `js/ui.js`, `js/export.js`, `js/core.js`, `serviceworker.js`, `favicon.svg`, `icon-192.png`, `icon-512.png`, `fonts/syne-*`, `README.md`, `PROJECT_CONTEXT.md`. | `validate-syntax.js`, `test-habits-engine.js` (12/12) y `test-sync-and-export.js` (6/6) OK; versión `2027.01.01.6`, caché `v6`. |
