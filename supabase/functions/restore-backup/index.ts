import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const ALLOWED_ORIGINS = new Set([
  "https://mgesm.github.io",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
]);

const BUCKET = "habtrack-backups";
const TABLES = ["habit_groups", "habits", "habit_logs"] as const;
const RETAIN_COUNT = 3;

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") || "";
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://mgesm.github.io";
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(req) });
}

function computeCounts(data: Record<string, unknown>) {
  return {
    habit_groups: Array.isArray(data?.habit_groups) ? data.habit_groups.length : 0,
    habits: Array.isArray(data?.habits) ? data.habits.length : 0,
    habit_logs: Array.isArray(data?.habit_logs) ? data.habit_logs.length : 0
  };
}

async function fetchAllRows(client: any, table: string, userId: string) {
  const rows: any[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client
      .from(table)
      .select("*")
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    if (!data || !data.length) break;
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

async function createSafetyBackup(client: any, userId: string) {
  const entries = await Promise.all(
    TABLES.map(async (table) => [table, await fetchAllRows(client, table, userId)] as const)
  );
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const path = `${userId}/habtrack-before-restore-${stamp}.json`;
  const payload = {
    app: "habtrack",
    version: 1,
    exported_at: now.toISOString(),
    user_id: userId,
    reason: "before_restore",
    data: Object.fromEntries(entries)
  };

  const { error: uploadError } = await client.storage
    .from(BUCKET)
    .upload(path, JSON.stringify(payload), { contentType: "application/json", upsert: false });
  if (uploadError) throw new Error(uploadError.message);

  const { error: runError } = await client
    .from("backup_runs")
    .insert({ user_id: userId, path, status: "completed" });
  if (runError) throw new Error(runError.message);

  const { data: oldRuns } = await client
    .from("backup_runs")
    .select("id,path")
    .eq("user_id", userId)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .range(RETAIN_COUNT, 200);

  if (oldRuns?.length) {
    await client.storage.from(BUCKET).remove(oldRuns.map((r: any) => r.path));
    await client.from("backup_runs").delete().in("id", oldRuns.map((r: any) => r.id));
  }
  return path;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return json(req, { error: "Unauthorized" }, 401);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: authData, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !authData?.user) return json(req, { error: "Unauthorized" }, 401);
  const user = authData.user;

  let body: any = {};
  try { body = await req.json(); } catch (_) {}

  const { data: latestRun } = await admin
    .from("backup_runs")
    .select("path,created_at")
    .eq("user_id", user.id)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!latestRun) {
    return json(req, { error: "No hay copias de seguridad disponibles en la nube" }, 404);
  }

  const { data: blob, error: dlErr } = await admin.storage.from(BUCKET).download(latestRun.path);
  if (dlErr || !blob) {
    return json(req, { error: "No se pudo leer el archivo de copia de seguridad" }, 500);
  }

  let parsed: any;
  try {
    parsed = JSON.parse(await blob.text());
  } catch (_) {
    return json(req, { error: "La copia almacenada no contiene un JSON válido" }, 422);
  }

  if (parsed.user_id !== user.id || !parsed.data || typeof parsed.data !== "object") {
    return json(req, { error: "La copia no pertenece al usuario autenticado o es inválida" }, 403);
  }

  const summary = {
    created_at: parsed.exported_at || latestRun.created_at,
    counts: computeCounts(parsed.data)
  };

  if (body.action === "preview") {
    return json(req, { ok: true, preview: summary });
  }

  let safetyPath: string;
  try {
    safetyPath = await createSafetyBackup(admin, user.id);
  } catch (err) {
    return json(req, {
      error: "No se pudo crear la copia previa de seguridad: " + (err instanceof Error ? err.message : "error")
    }, 500);
  }

  const userClient = createClient(url, serviceKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { error: rpcErr } = await userClient.rpc("replace_habits_data", { payload: parsed.data });
  if (rpcErr) {
    return json(req, {
      error: "Fallo en la restauración atómica: " + rpcErr.message,
      safety_backup: safetyPath
    }, 500);
  }

  return json(req, {
    ok: true,
    restored: summary,
    safety_backup: safetyPath
  });
});
