-- =============================================================================
-- habtrack — Endurecimiento de privilegios RPC + Cron automático de backups
-- =============================================================================

BEGIN;

-- 1. Revocar EXECUTE a anon/PUBLIC en RPCs sensibles (solo authenticated y service_role)
REVOKE ALL ON FUNCTION public.replace_habits_data(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_habits_data(jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.clear_habits_data(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_habits_data(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon;

-- 2. Habilitar pg_cron y pg_net para copias automáticas periódicas
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 3. Generar token aleatorio dentro de Postgres (Vault) y guardar únicamente su hash SHA-256
DO $$
DECLARE
  v_token text;
  v_hash text;
BEGIN
  SELECT decrypted_secret INTO v_token
  FROM vault.decrypted_secrets
  WHERE name = 'habtrack_backup_cron_token'
  LIMIT 1;

  IF v_token IS NULL THEN
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    PERFORM vault.create_secret(
      v_token,
      'habtrack_backup_cron_token',
      'Token interno para el cron diario de automatic-backup en habtrack'
    );
  END IF;

  v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');

  INSERT INTO public.backup_scheduler_secret (singleton, token_hash, updated_at)
  VALUES (true, v_hash, now())
  ON CONFLICT (singleton) DO UPDATE
    SET token_hash = EXCLUDED.token_hash,
        updated_at = now();
END $$;

-- 4. Programar ejecución diaria a las 04:00 UTC (automatic-backup aplica cadencia de 5 días y retención de 3 copias)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'habtrack-automatic-backup') THEN
    PERFORM cron.unschedule('habtrack-automatic-backup');
  END IF;

  PERFORM cron.schedule(
    'habtrack-automatic-backup',
    '0 4 * * *',
    $cron$
    SELECT net.http_post(
      url := 'https://bpwwjfibxjvrkodhvthe.supabase.co/functions/v1/automatic-backup',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-backup-cron-token', (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'habtrack_backup_cron_token'
          LIMIT 1
        )
      ),
      body := '{}'::jsonb
    );
    $cron$
  );
END $$;

COMMIT;
