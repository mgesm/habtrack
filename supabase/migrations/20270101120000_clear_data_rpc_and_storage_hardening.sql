-- =============================================================================
-- habtrack — Fase 4: RPC de vaciado atómico para Zona de Peligro y refuerzo Storage
-- =============================================================================

BEGIN;

-- RPC atómica para borrar registros o reiniciar la cuenta del usuario autenticado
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

-- Garantizar que el bucket habtrack-backups siga siendo estrictamente privado
UPDATE storage.buckets
SET public = false
WHERE id = 'habtrack-backups';

COMMIT;
