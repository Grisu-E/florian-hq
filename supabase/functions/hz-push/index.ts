// Ja-Wort (Hochzeits-App) – Push-Versand (VAPID-Schlüssel von Florian HQ)
// GET  → öffentlicher VAPID-Schlüssel
// POST → von der Datenbank mit x-hook-secret ODER als Testnachricht vom angemeldeten Mitglied an sich selbst
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
type Cfg = { hook_secret: string; vapid_public: string; vapid_private: string };
type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

async function cfg(): Promise<Cfg> {
  const { data, error } = await sb.rpc("fhq_push_config");
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) as Cfg;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const c = await cfg();
    if (req.method === "GET") return json({ publicKey: c.vapid_public });

    let msg: { category?: string; tile?: string | null; userIds?: string[]; exclude?: string | null; title?: string; body?: string; url?: string; test?: boolean };
    try { msg = await req.json(); } catch { return json({ error: "bad_request" }, 400); }

    let subs: Sub[] = [];
    if (c.hook_secret && req.headers.get("x-hook-secret") === c.hook_secret) {
      const { data, error } = await sb.rpc("hz_push_targets", { cat: msg.category || "neu", t: msg.tile ?? null, ids: Array.isArray(msg.userIds) ? msg.userIds : null, excl: msg.exclude ?? null });
      if (error) throw error;
      subs = data ?? [];
    } else if (msg.test) {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "unauthorized" }, 401);
      const { data } = await sb.from("hz_push_subs").select("id,endpoint,p256dh,auth").eq("user_id", u.user.id);
      subs = data ?? [];
      msg = { title: "Ja-Wort", body: "Benachrichtigungen funktionieren ✅", url: "./" };
    } else return json({ error: "unauthorized" }, 401);

    webpush.setVapidDetails("https://grisu-e.github.io/florian-hq/hochzeit/", c.vapid_public, c.vapid_private);
    const payload = JSON.stringify({ title: msg.title || "Ja-Wort", body: msg.body || "", url: msg.url || "./" });
    let sent = 0; const gone: string[] = [];
    await Promise.all(subs.map(async (s) => {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 12 }); sent++; }
      catch (e) { const code = (e as { statusCode?: number }).statusCode; if (code === 404 || code === 410) gone.push(s.id); }
    }));
    if (gone.length) await sb.from("hz_push_subs").delete().in("id", gone);
    return json({ sent, removed: gone.length });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
