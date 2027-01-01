# habtrack

PWA privada de seguimiento diario de hábitos inspirada en la mecánica de cadenas visuales (*Don't Break the Chain*) y construida sobre el lenguaje de diseño *White Edition & Liquid Glass* con identidad y disposición propias (`Syne 800`, emblema escultórico Kinetic `h`, barra superior flotante *Top Island*, pantalla de carga *Kinetic Ribbon Ignition* y tablero de recuadros grandes).

## Características

- **Tablero visual progresivo:** hábitos ilimitados con 12 colores curados y curva cromática logarítmica de 21 días por cadena (`build` ascendente y `break` descendente/ascendente).
- **Flexibilidad total:** diario, lunes a viernes (`weekdays`), días concretos (`custom_days`) y meta flexible semanal (`weekly_target`), además de días saltados (`Skip`) sin romper la racha.
- **Notas contextuales diarias:** pulsación larga (móvil) o clic derecho (escritorio) para editar estado y añadir nota libre por fecha.
- **Organización:** grupos colapsables, filtros rápidos, ordenación (manual, pendientes, mayor racha, alfabético), drag-and-drop táctil/ratón, swipe en móvil para archivar y restauración de hábitos archivados.
- **Análisis en Canvas 2D Hi-DPI:** mapa anual de 365 días, curva de consistencia (`30D`/`90D`/`1A`), barras por día de semana, calendario mensual por hábito y diario filtrable de notas.
- **Sincronización y seguridad:** Supabase Auth + RLS estricto + Realtime multi-dispositivo, caché local cifrada AES-GCM (256 bits) en IndexedDB, cola offline cifrada con coalescencia y `navigator.locks`, y bandeja de incidencias con JSON de rescate.
- **Copias de seguridad y exportación:** Edge Functions para backups automáticos cada 5 días (retención de 3) y restauración segura con copia previa; exportación local a PDF A4 *White Edition*, Excel `.xlsx` multi-hoja, CSV UTF-8 BOM y JSON, e importación atómica.
- **Sin ruido:** sin recordatorios ni notificaciones, sin emojis (iconografía 100 % SVG monocromática) y soporte claro/oscuro/automático sin FOUC.

## Estructura

- `index.html`, `styles.css`, `manifest.json`, `serviceworker.js`: app shell PWA zero-bundler con CSP estricta (`script-src 'self'`).
- `js/theme-init.js`, `js/core.js`, `js/habits.js`, `js/sync.js`, `js/board.js`, `js/charts.js`, `js/export.js`, `js/ui.js`, `js/bootstrap.js`.
- `fonts/`: `Syne` (700/800) e `Inter` variable locales para operación offline.
- `vendor/` y `supabase-js.min.js`: librerías locales (`jspdf`, `exceljs`, `supabase-js`).
- `supabase/migrations/` y `supabase/functions/`: esquema SQL con RLS/Realtime/RPC y funciones `automatic-backup` y `restore-backup`.
- `scripts/`: validador estático y suites de tests unitarios en Node.

## Configuración de Supabase

1. Ejecuta `supabase/migrations/20270101000000_reset_and_initial_schema.sql` en el **SQL Editor** de tu proyecto Supabase (`bpwwjfibxjvrkodhvthe`). El script incluye el reset del esquema `public` anterior, todas las tablas, políticas RLS, Realtime, bucket privado `habtrack-backups` y las RPC atómicas `replace_habits_data` y `clear_habits_data`.
2. *(Opcional para backups automáticos y restauración en la nube)* Despliega `supabase/functions/automatic-backup` y `supabase/functions/restore-backup` con `supabase functions deploy`, guarda el hash SHA-256 de tu token en `public.backup_scheduler_secret` y programa un cron hacia `automatic-backup` enviando la cabecera `x-backup-cron-token`.

## Validación local

```powershell
node scripts/validate-syntax.js
node scripts/test-habits-engine.js
node scripts/test-sync-and-export.js
```

## Publicación en GitHub Pages

1. Asegúrate de haber incrementado `APP_VERSION`, `APP_PUBLISHED_AT` (`js/core.js`) y `CACHE_NAME` (`serviceworker.js`) tras cualquier cambio frontend.
2. Ejecuta los 3 scripts de validación anteriores sin errores.
3. Publica en la rama `main` de `mgesm/habtrack` con GitHub Pages apuntando a la raíz `/`.
