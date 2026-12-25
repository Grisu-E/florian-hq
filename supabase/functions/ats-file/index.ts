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
const CODE = /^[A-Z0-9]{8}$/;
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => ABC[x % ABC.length]).join("");
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: { k?: unknown; f?: unknown; [x: string]: unknown };
  try { body = await req.json(); } catch { return json({ error: "bad" }, 400); }
  const token = String(body.k ?? ""), name = String(body.f ?? "");
  if (!/^[a-f0-9]{32}$/.test(token)) return json({ error: "link" }, 403);

  const { data: link } = await sb.from("ats_links").select("id, rechte, aktiv, ablauf, label").eq("token", token).maybeSingle();
  if (!link || !link.aktiv || (link.ablauf && new Date(link.ablauf) < new Date())) return json({ error: "link" }, 403);
  const { data: rel } = await sb.from("ats_releases").select("id, dateien").eq("aktiv", true).maybeSingle();
  if (!rel) return json({ error: "version" }, 404);
  const have = (rel.dateien || []).map((f: { name: string }) => f.name);

  // Konfigurationen unter einem Code speichern und wieder öffnen
  if (name === "load") {
    const code = String((body as { code?: unknown }).code ?? "").toUpperCase();
    if (!CODE.test(code)) return json({ error: "code" }, 404);
    const { data: c } = await sb.from("ats_configs").select("code, data, updated_at").eq("code", code).maybeSingle();
    return c ? json(c) : json({ error: "code" }, 404);
  }
  if (name === "save") {
    const b = body as { code?: unknown; data?: unknown; titel?: unknown };
    const data = b.data && typeof b.data === "object" && !Array.isArray(b.data) ? b.data : null;
    if (!data || JSON.stringify(data).length > 90000) return json({ error: "daten" }, 400);
    const titel = String(b.titel ?? "").slice(0, 120);
    let code = String(b.code ?? "").toUpperCase();
    if (CODE.test(code)) {
      const { data: u } = await sb.from("ats_configs").update({ data, titel, updated_at: new Date().toISOString() }).eq("code", code).select("code").maybeSingle();
      if (u) return json({ code });
    }
    for (let i = 0; i < 5; i++) {
      code = newCode();
      const { error } = await sb.from("ats_configs").insert({ code, data, titel, link_id: link.id });
      if (!error) return json({ code, neu: true });
    }
    return json({ error: "speichern" }, 500);
  }
  if (name === "prices") {
    const { data: p } = await sb.from("ats_prices").select("id, bezeichnung, muster, einheit, preis, sort").order("sort");
    return json(p || []);
  }
  if (name === "profile") {
    const { data: p } = await sb.from("ats_kranprofile").select("id, name, bahn_mm, bruecke_mm, standard, sort").order("sort").order("id");
    return json(p || []);
  }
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
