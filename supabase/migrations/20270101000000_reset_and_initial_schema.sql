-- =============================================================================
-- habtrack — Reset limpio de base de datos + Esquema inicial (Fase 1)
-- Proyecto Supabase: bpwwjfibxjvrkodhvthe
-- =============================================================================
-- IMPORTANTE: Este script borra todas las tablas/datos anteriores del proyecto
-- en el esquema public (habits, habit_logs, habit_notes, etc.) para empezar
-- desde cero con un modelo íntegro, RLS estricto, Realtime y backups.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. LIMPIEZA COMPLETA DEL ESQUEMA ANTERIOR
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.replace_habits_data(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.set_updated_at() CASCADE;

DROP TABLE IF EXISTS public.habit_notes CASCADE;
DROP TABLE IF EXISTS public.habit_logs CASCADE;
DROP TABLE IF EXISTS public.habits CASCADE;
DROP TABLE IF EXISTS public.habit_groups CASCADE;
DROP TABLE IF EXISTS public.backup_runs CASCADE;
DROP TABLE IF EXISTS public.backup_scheduler_secret CASCADE;

-- Limpieza defensiva de cualquier otra tabla legacy en public
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  ) LOOP
    EXECUTE format('DROP TABLE IF EXISTS public.%I CASCADE', r.tablename);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. UTILIDAD DE UPDATED_AT
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. TABLAS PRINCIPALES
-- -----------------------------------------------------------------------------

-- 3.1 Grupos / Secciones colapsables de hábitos
CREATE TABLE public.habit_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 60),
  sort_order  integer NOT NULL DEFAULT 0,
  collapsed   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- 3.2 Definición de hábitos (Opción A: binarios + notas, sin recordatorios)
CREATE TABLE public.habits (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  group_id        uuid REFERENCES public.habit_groups(id) ON DELETE SET NULL,
  name            text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  description     text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  kind            text NOT NULL DEFAULT 'build' CHECK (kind IN ('build', 'break')),
  break_scale     text NOT NULL DEFAULT 'descending' CHECK (break_scale IN ('descending', 'ascending')),
  color           text NOT NULL DEFAULT '#34C759' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  icon            text NOT NULL DEFAULT 'check' CHECK (char_length(icon) BETWEEN 1 AND 40),
  frequency_type  text NOT NULL DEFAULT 'daily'
                  CHECK (frequency_type IN ('daily', 'weekdays', 'custom_days', 'weekly_target')),
  frequency_days  smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  weekly_target   smallint NOT NULL DEFAULT 7 CHECK (weekly_target BETWEEN 1 AND 7),
  start_date      date NOT NULL DEFAULT CURRENT_DATE,
  sort_order      integer NOT NULL DEFAULT 0,
  archived_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- 3.3 Registros diarios (celdas del tablero + notas)
CREATE TABLE public.habit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  habit_id    uuid NOT NULL REFERENCES public.habits(id) ON DELETE CASCADE,
  log_date    date NOT NULL,
  status      text NOT NULL CHECK (status IN ('done', 'skipped')),
  note        text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT habit_logs_unique_user_habit_date UNIQUE (user_id, habit_id, log_date)
);

-- 3.4 Historial de copias de seguridad automáticas y manuales
CREATE TABLE public.backup_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  path          text NOT NULL,
  status        text NOT NULL CHECK (status IN ('completed', 'failed')),
  error_message text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- 3.5 Secreto hash SHA-256 para cron de automatic-backup (solo accesible por service_role)
CREATE TABLE public.backup_scheduler_secret (
  singleton   boolean PRIMARY KEY DEFAULT true CHECK (singleton = true),
  token_hash  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 4. TRIGGERS DE UPDATED_AT
-- -----------------------------------------------------------------------------
CREATE TRIGGER trg_habit_groups_updated_at
  BEFORE UPDATE ON public.habit_groups
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_habits_updated_at
  BEFORE UPDATE ON public.habits
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_habit_logs_updated_at
  BEFORE UPDATE ON public.habit_logs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. ÍNDICES DE RENDIMIENTO
-- -----------------------------------------------------------------------------
CREATE INDEX idx_habit_groups_user_sort
  ON public.habit_groups(user_id, sort_order, created_at);

CREATE INDEX idx_habits_user_active_sort
  ON public.habits(user_id, archived_at, sort_order, created_at);

CREATE INDEX idx_habit_logs_user_date
  ON public.habit_logs(user_id, log_date DESC);

CREATE INDEX idx_habit_logs_habit_date
  ON public.habit_logs(habit_id, log_date DESC);

CREATE INDEX idx_backup_runs_user_created
  ON public.backup_runs(user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (RLS ESTRICTO)
-- -----------------------------------------------------------------------------
ALTER TABLE public.habit_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_scheduler_secret ENABLE ROW LEVEL SECURITY;

-- habit_groups
CREATE POLICY habit_groups_select_own ON public.habit_groups
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY habit_groups_insert_own ON public.habit_groups
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY habit_groups_update_own ON public.habit_groups
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY habit_groups_delete_own ON public.habit_groups
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- habits (garantiza también que group_id pertenece al mismo usuario)
CREATE POLICY habits_select_own ON public.habits
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY habits_insert_own ON public.habits
  FOR INSERT TO authenticated WITH CHECK (
    auth.uid() = user_id
    AND (
      group_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.habit_groups g
        WHERE g.id = group_id AND g.user_id = auth.uid()
      )
    )
  );
CREATE POLICY habits_update_own ON public.habits
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (
    auth.uid() = user_id
    AND (
      group_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.habit_groups g
        WHERE g.id = group_id AND g.user_id = auth.uid()
      )
    )
  );
CREATE POLICY habits_delete_own ON public.habits
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- habit_logs (garantiza propiedad tanto del log como del hábito)
CREATE POLICY habit_logs_select_own ON public.habit_logs
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY habit_logs_insert_own ON public.habit_logs
  FOR INSERT TO authenticated WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.habits h
      WHERE h.id = habit_id AND h.user_id = auth.uid()
    )
  );
CREATE POLICY habit_logs_update_own ON public.habit_logs
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.habits h
      WHERE h.id = habit_id AND h.user_id = auth.uid()
    )
  );
CREATE POLICY habit_logs_delete_own ON public.habit_logs
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- backup_runs (solo lectura del propio usuario; escritura desde Edge Functions)
CREATE POLICY backup_runs_select_own ON public.backup_runs
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- backup_scheduler_secret: sin políticas para authenticated/anon (solo service_role)

-- -----------------------------------------------------------------------------
-- 7. RPC ATÓMICA DE IMPORTACIÓN Y RESTAURACIÓN
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.replace_habits_data(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_groups_count integer := 0;
  v_habits_count integer := 0;
  v_logs_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  IF payload IS NULL OR jsonb_typeof(payload) <> 'object' THEN
    RAISE EXCEPTION 'Payload de restauración inválido' USING ERRCODE = '22023';
  END IF;

  -- Borrado ordenado respetando claves foráneas
  DELETE FROM public.habit_logs WHERE user_id = v_uid;
  DELETE FROM public.habits WHERE user_id = v_uid;
  DELETE FROM public.habit_groups WHERE user_id = v_uid;

  -- 1. Insertar grupos
  INSERT INTO public.habit_groups (id, user_id, name, sort_order, collapsed, created_at)
  SELECT
    COALESCE((g->>'id')::uuid, gen_random_uuid()),
    v_uid,
    left(trim(COALESCE(g->>'name', 'General')), 60),
    COALESCE((g->>'sort_order')::integer, 0),
    COALESCE((g->>'collapsed')::boolean, false),
    COALESCE((g->>'created_at')::timestamptz, now())
  FROM jsonb_array_elements(COALESCE(payload->'habit_groups', '[]'::jsonb)) AS g
  WHERE char_length(trim(COALESCE(g->>'name', ''))) > 0;
  GET DIAGNOSTICS v_groups_count = ROW_COUNT;

  -- 2. Insertar hábitos
  INSERT INTO public.habits (
    id, user_id, group_id, name, description, kind, break_scale,
    color, icon, frequency_type, frequency_days, weekly_target,
    start_date, sort_order, archived_at, created_at
  )
  SELECT
    COALESCE((h->>'id')::uuid, gen_random_uuid()),
    v_uid,
    CASE
      WHEN NULLIF(h->>'group_id', '') IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.habit_groups g WHERE g.id = (h->>'group_id')::uuid AND g.user_id = v_uid)
      THEN (h->>'group_id')::uuid
      ELSE NULL
    END,
    left(trim(COALESCE(h->>'name', 'Hábito')), 80),
    left(COALESCE(h->>'description', ''), 300),
    CASE WHEN (h->>'kind') IN ('build', 'break') THEN h->>'kind' ELSE 'build' END,
    CASE WHEN (h->>'break_scale') IN ('descending', 'ascending') THEN h->>'break_scale' ELSE 'descending' END,
    CASE WHEN COALESCE(h->>'color', '') ~ '^#[0-9A-Fa-f]{6}$' THEN h->>'color' ELSE '#34C759' END,
    left(COALESCE(NULLIF(h->>'icon', ''), 'check'), 40),
    CASE WHEN (h->>'frequency_type') IN ('daily', 'weekdays', 'custom_days', 'weekly_target')
         THEN h->>'frequency_type' ELSE 'daily' END,
    COALESCE(
      (SELECT array_agg(elem::smallint)
       FROM jsonb_array_elements_text(COALESCE(h->'frequency_days', '[1,2,3,4,5,6,7]'::jsonb)) elem
       WHERE elem ~ '^[1-7]$'),
      '{1,2,3,4,5,6,7}'::smallint[]
    ),
    LEAST(7, GREATEST(1, COALESCE((h->>'weekly_target')::smallint, 7))),
    COALESCE(NULLIF(h->>'start_date', '')::date, CURRENT_DATE),
    COALESCE((h->>'sort_order')::integer, 0),
    NULLIF(h->>'archived_at', '')::timestamptz,
    COALESCE((h->>'created_at')::timestamptz, now())
  FROM jsonb_array_elements(COALESCE(payload->'habits', '[]'::jsonb)) AS h
  WHERE char_length(trim(COALESCE(h->>'name', ''))) > 0;
  GET DIAGNOSTICS v_habits_count = ROW_COUNT;

  -- 3. Insertar registros diarios (deduplicados por habit_id + log_date)
  INSERT INTO public.habit_logs (id, user_id, habit_id, log_date, status, note, created_at)
  SELECT DISTINCT ON ((l->>'habit_id')::uuid, (l->>'log_date')::date)
    COALESCE((l->>'id')::uuid, gen_random_uuid()),
    v_uid,
    (l->>'habit_id')::uuid,
    (l->>'log_date')::date,
    CASE WHEN (l->>'status') = 'skipped' THEN 'skipped' ELSE 'done' END,
    left(COALESCE(l->>'note', ''), 500),
    COALESCE((l->>'created_at')::timestamptz, now())
  FROM jsonb_array_elements(COALESCE(payload->'habit_logs', '[]'::jsonb)) AS l
  WHERE NULLIF(l->>'habit_id', '') IS NOT NULL
    AND NULLIF(l->>'log_date', '') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.habits h
      WHERE h.id = (l->>'habit_id')::uuid AND h.user_id = v_uid
    )
  ORDER BY (l->>'habit_id')::uuid, (l->>'log_date')::date, COALESCE((l->>'updated_at')::timestamptz, now()) DESC;
  GET DIAGNOSTICS v_logs_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'habit_groups', v_groups_count,
    'habits', v_habits_count,
    'habit_logs', v_logs_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.replace_habits_data(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.replace_habits_data(jsonb) TO authenticated;

-- RPC atómica para Zona de Peligro (borrar solo registros o toda la cuenta)
CREATE OR REPLACE FUNCTION public.clear_habits_data(clear_mode text DEFAULT 'all')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_logs integer := 0;
  v_habits integer := 0;
  v_groups integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  IF clear_mode NOT IN ('logs_only', 'all') THEN
    RAISE EXCEPTION 'Modo de borrado inválido' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.habit_logs WHERE user_id = v_uid;
  GET DIAGNOSTICS v_logs = ROW_COUNT;

  IF clear_mode = 'all' THEN
    DELETE FROM public.habits WHERE user_id = v_uid;
    GET DIAGNOSTICS v_habits = ROW_COUNT;

    DELETE FROM public.habit_groups WHERE user_id = v_uid;
    GET DIAGNOSTICS v_groups = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'mode', clear_mode,
    'deleted_logs', v_logs,
    'deleted_habits', v_habits,
    'deleted_groups', v_groups
  );
END;
$$;

REVOKE ALL ON FUNCTION public.clear_habits_data(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clear_habits_data(text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. REALTIME (Sincronización en vivo multi-dispositivo)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.habit_groups;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.habits;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.habit_logs;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 9. STORAGE PRIVADO PARA BACKUPS
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('habtrack-backups', 'habtrack-backups', false)
ON CONFLICT (id) DO NOTHING;

COMMIT;
