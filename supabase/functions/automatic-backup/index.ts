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
const CADENCE_MS = 5 * 24 * 60 * 60 * 1000; // 5 días
const RETAIN_COUNT = 3;

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") || "";
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://mgesm.github.io";
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-backup-cron-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(req) });
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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

async function createSnapshot(client: any, userId: string, reason: string) {
  const entries = await Promise.all(
    TABLES.map(async (table) => [table, await fetchAllRows(client, table, userId)] as const)
  );
  const dataObj = Object.fromEntries(entries);
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const path = `${userId}/habtrack-${reason}-${stamp}.json`;
  const payload = {
    app: "habtrack",
    version: 1,
    exported_at: now.toISOString(),
    user_id: userId,
    reason,
    data: dataObj
  };

  const { error: uploadError } = await client.storage
    .from(BUCKET)
    .upload(path, JSON.stringify(payload), { contentType: "application/json", upsert: false });
  if (uploadError) throw new Error(uploadError.message);

  const { error: runError } = await client
    .from("backup_runs")
    .insert({ user_id: userId, path, status: "completed" });
  if (runError) {
    await client.storage.from(BUCKET).remove([path]);
    throw new Error(runError.message);
  }

  // Retener únicamente las últimas RETAIN_COUNT copias completadas por usuario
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

  return {
    path,
    exported_at: now.toISOString(),
    counts: {
      habit_groups: dataObj.habit_groups.length,
      habits: dataObj.habits.length,
      habit_logs: dataObj.habit_logs.length
    }
  };
}

async function getAuthenticatedUser(client: any, req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data, error } = await client.auth.getUser(token);
  return error || !data?.user ? null : data.user;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  let body: any = {};
  try { body = await req.json(); } catch (_) {}

  // 1. Petición autenticada por usuario desde la PWA
  const user = await getAuthenticatedUser(admin, req);
  if (user) {
    if (body.action === "status") {
      const { data: runs, error: statusErr } = await admin
        .from("backup_runs")
        .select("created_at,status,path,error_message")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(RETAIN_COUNT);
      if (statusErr) return json(req, { error: statusErr.message }, 500);
      const completedCount = (runs || []).filter((r: any) => r.status === "completed").length;
      return json(req, {
        ok: true,
        latest: runs && runs.length ? runs[0] : null,
        retained_count: completedCount
      });
    }

    const reason = body.reason === "before_import" ? "before_import" : "manual";
    try {
      const backup = await createSnapshot(admin, user.id, reason);
      return json(req, { ok: true, backup });
    } catch (err) {
      return json(req, { error: err instanceof Error ? err.message : "No se pudo crear la copia" }, 500);
    }
  }

  // 2. Ejecución programada automática vía pg_cron / scheduler
  const cronToken = req.headers.get("x-backup-cron-token") || "";
  const { data: secretRow } = await admin
    .from("backup_scheduler_secret")
    .select("token_hash")
    .eq("singleton", true)
    .maybeSingle();

  if (!secretRow?.token_hash || !cronToken) {
    return json(req, { error: "Unauthorized" }, 401);
  }
  const incomingHash = await sha256Hex(cronToken);
  if (!timingSafeEqualHex(incomingHash, String(secretRow.token_hash).toLowerCase())) {
    return json(req, { error: "Unauthorized" }, 401);
  }

  const results: Array<{ userId: string; status: string; detail?: string }> = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return json(req, { error: "Could not list users" }, 500);
    const users = data?.users ?? [];
    if (!users.length) break;

    for (const account of users) {
      const { data: latest } = await admin
        .from("backup_runs")
        .select("created_at")
        .eq("user_id", account.id)
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latest && Date.now() - new Date(latest.created_at).getTime() < CADENCE_MS) {
        results.push({ userId: account.id, status: "skipped" });
        continue;
      }

      try {
        await createSnapshot(admin, account.id, "automatic");
        results.push({ userId: account.id, status: "completed" });
      } catch (err) {
        const detail = err instanceof Error ? err.message : "Unknown backup error";
        await admin.from("backup_runs").insert({
          user_id: account.id,
          path: `${account.id}/failed-${crypto.randomUUID()}.json`,
          status: "failed",
          error_message: detail
        });
        results.push({ userId: account.id, status: "failed", detail });
      }
    }

    if (users.length < 200) break;
  }

  return json(req, { ok: true, results });
});
