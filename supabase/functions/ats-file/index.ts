// ATS-120 Konfigurator: liefert die Konfigurator-Dateien an Besucher mit gültigem Zugangslink aus.
// Ohne gültigen, aktiven und nicht abgelaufenen Link gibt es nichts. Ausgeliefert wird nur die
// verschleierte Fassung (index.pub.html), nie der lesbare Quellcode (index.html).
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const FILES = ["index.pub.html", "ats-parts.json", "kts-parts.json", "step-lib.txt"];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: { k?: unknown; f?: unknown };
  try { body = await req.json(); } catch { return json({ error: "bad" }, 400); }
  const token = String(body.k ?? ""), name = String(body.f ?? "");
  if (!/^[a-f0-9]{32}$/.test(token)) return json({ error: "link" }, 403);

  const { data: link } = await sb.from("ats_links").select("rechte, aktiv, ablauf, label").eq("token", token).maybeSingle();
  if (!link || !link.aktiv || (link.ablauf && new Date(link.ablauf) < new Date())) return json({ error: "link" }, 403);
  const { data: rel } = await sb.from("ats_releases").select("id, dateien").eq("aktiv", true).maybeSingle();
  if (!rel) return json({ error: "version" }, 404);
  const have = (rel.dateien || []).map((f: { name: string }) => f.name);

  if (name === "info") {
    await sb.rpc("ats_link_hit", { t: token });
    return json({ rechte: link.rechte || {}, release: rel.id, dateien: have.filter((n: string) => n !== "index.html" && (n !== "step-lib.txt" || link.rechte?.step)) });
  }
  if (!FILES.includes(name) || !have.includes(name)) return json({ error: "datei" }, 404);
  if (name === "step-lib.txt" && !link.rechte?.step) return json({ error: "recht" }, 403);
  const { data, error } = await sb.storage.from("ats-app").download(`r${rel.id}/${name}`);
  if (error || !data) return json({ error: "speicher" }, 500);
  return new Response(data, { headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
});
