// ATS-120 Konfigurator: gesicherter Bereich für die Preisliste (Benutzername + Passwort).
// Prüfung nur hier auf dem Server. Dieser Zugang darf nur Preise, Kranprofile, die Kopie-Adresse für Anfragen und das eigene Passwort ändern.
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (u: Uint8Array) => Array.from(u, (x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
async function pbkdf2(pw: string, salt: Uint8Array, it: number) {
  const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: it }, k, 256));
}
async function check(pw: string, stored: string) {
  const [alg, it, s, h] = stored.split("$"); if (alg !== "pbkdf2") return false;
  const got = b64(await pbkdf2(pw, unb64(s), +it)); let d = got.length ^ h.length; for (let i = 0; i < Math.min(got.length, h.length); i++) d |= got.charCodeAt(i) ^ h.charCodeAt(i); return d === 0;
}
async function hashPw(pw: string) { const s = crypto.getRandomValues(new Uint8Array(16)); return `pbkdf2$150000$${b64(s)}$${b64(await pbkdf2(pw, s, 150000))}`; }
const EINH = ["Stk", "m", "alu_m", "schnitt"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b: Record<string, unknown>; try { b = await req.json(); } catch { return json({ error: "bad" }, 400); }
  const act = String(b.a ?? "");

  if (act === "login") {
    const { data: ad } = await sb.from("ats_admin").select("*").eq("id", 1).maybeSingle();
    if (!ad) return json({ error: "aus" }, 403);
    // Schutz gegen Passwort-Raten: je Absender (IP) 5 Fehlversuche in 15 Minuten, insgesamt 30 je Stunde. So kann ein Fremder den Zugang nicht für alle sperren.
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "?", ipk = "login:" + (await sha(ip)).slice(0, 32);
    const { data: lim } = await sb.from("ats_rate").select("key, n, bis").in("key", [ipk, "login:alle"]);
    const now = new Date(), voll = (k: string, max: number) => (lim || []).some((r) => r.key === k && r.n >= max && new Date(r.bis) > now);
    if (voll(ipk, 5) || voll("login:alle", 30)) return json({ error: "gesperrt" }, 429);
    const ok = String(b.u ?? "").trim().toLowerCase() === String(ad.benutzer).toLowerCase() && await check(String(b.p ?? ""), ad.pw_hash);
    if (!ok) {
      const { data: n1 } = await sb.rpc("ats_rate_hit", { k: ipk, sek: 900 }); await sb.rpc("ats_rate_hit", { k: "login:alle", sek: 3600 });
      await new Promise((r) => setTimeout(r, 600));
      return json({ error: (n1 || 0) >= 5 ? "gesperrt" : "falsch" }, 401);
    }
    await sb.from("ats_admin").update({ fehl: 0, gesperrt_bis: null }).eq("id", 1);
    await sb.from("ats_admin_sessions").delete().lt("ablauf", new Date().toISOString());
    const t = hex(crypto.getRandomValues(new Uint8Array(24)));
    await sb.from("ats_admin_sessions").insert({ token_hash: await sha(t), ablauf: new Date(Date.now() + 8 * 3600e3).toISOString() });
    return json({ t, schwach: String(b.p ?? "").length < 8 });
  }

  const t = String(b.t ?? ""); if (!/^[a-f0-9]{48}$/.test(t)) return json({ error: "login" }, 401);
  const { data: s } = await sb.from("ats_admin_sessions").select("ablauf").eq("token_hash", await sha(t)).maybeSingle();
  if (!s || new Date(s.ablauf) < new Date()) return json({ error: "login" }, 401);

  if (act === "logout") { await sb.from("ats_admin_sessions").delete().eq("token_hash", await sha(t)); return json({ ok: true }); }
  if (act === "prices") {
    const { data } = await sb.from("ats_prices").select("id, bezeichnung, muster, einheit, preis, sort, updated_at").order("sort").order("id");
    const { data: st } = await sb.from("ats_settings").select("key, value");
    return json({ prices: data || [], settings: Object.fromEntries((st || []).map((x) => [x.key, x.value])) });
  }
  if (act === "save") {
    const rows = Array.isArray(b.rows) ? b.rows as Record<string, unknown>[] : [], del = Array.isArray(b.del) ? (b.del as unknown[]).map(Number).filter((x) => x > 0) : [];
    if (rows.length > 500) return json({ error: "zu viele Zeilen" }, 400);
    let neu = 0, geaendert = 0;
    for (const r of rows) {
      const v = { bezeichnung: String(r.bezeichnung ?? "").trim().slice(0, 200), muster: String(r.muster ?? "").trim().slice(0, 200), einheit: EINH.includes(String(r.einheit)) ? String(r.einheit) : "Stk", preis: r.preis == null || r.preis === "" ? null : Math.round(Number(r.preis) * 100) / 100, sort: Number.isFinite(Number(r.sort)) ? Math.round(Number(r.sort)) : 1000, updated_at: new Date().toISOString() };
      if (!v.bezeichnung || (v.preis !== null && !(v.preis >= 0))) continue;
      const id = Number(r.id);
      if (id > 0) { const { error } = await sb.from("ats_prices").update(v).eq("id", id); if (!error) geaendert++; }
      else { const { error } = await sb.from("ats_prices").insert(v); if (!error) neu++; }
    }
    let geloescht = 0; if (del.length) { const { data } = await sb.from("ats_prices").delete().in("id", del).select("id"); geloescht = data?.length || 0; }
    return json({ neu, geaendert, geloescht });
  }
  // Kranprofile: Maß Profilende bis Hakenmitte für Kranbahn und Brücke (bestimmt den Hakenbereich)
  if (act === "profile") {
    const { data } = await sb.from("ats_kranprofile").select("id, name, bahn_mm, bruecke_mm, standard, sort").order("sort").order("id");
    return json(data || []);
  }
  if (act === "profsave") {
    const rows = Array.isArray(b.rows) ? b.rows as Record<string, unknown>[] : [], del = Array.isArray(b.del) ? (b.del as unknown[]).map(Number).filter((x) => x > 0) : [];
    if (rows.length > 100) return json({ error: "zu viele Zeilen" }, 400);
    const mm = (v: unknown) => { const n = Math.round(Number(v) * 10) / 10; return n >= 0 && n <= 2000 ? n : NaN; };
    let std = 0;
    for (const r of rows) {
      const v = { name: String(r.name ?? "").trim().slice(0, 120), bahn_mm: mm(r.bahn_mm), bruecke_mm: mm(r.bruecke_mm), sort: Number.isFinite(Number(r.sort)) ? Math.round(Number(r.sort)) : 100, standard: r.standard === true, updated_at: new Date().toISOString() };
      if (!v.name || !Number.isFinite(v.bahn_mm) || !Number.isFinite(v.bruecke_mm)) return json({ error: "Name und Maße (0 bis 2000 mm) prüfen" }, 400);
      const id = Number(r.id);
      if (id > 0) { const { error } = await sb.from("ats_kranprofile").update(v).eq("id", id); if (error) return json({ error: "speichern" }, 500); if (v.standard) std = id; }
      else { const { data, error } = await sb.from("ats_kranprofile").insert(v).select("id").single(); if (error) return json({ error: "speichern" }, 500); if (v.standard) std = data.id; }
    }
    if (std) await sb.from("ats_kranprofile").update({ standard: false }).neq("id", std);
    if (del.length) {
      const { count } = await sb.from("ats_kranprofile").select("id", { count: "exact", head: true });
      if ((count || 0) - del.length < 1) return json({ error: "Mindestens ein Profil muss bleiben" }, 400);
      await sb.from("ats_kranprofile").delete().in("id", del);
    }
    const { data: l } = await sb.from("ats_kranprofile").select("id, standard").order("sort").order("id");
    if (l && l.length && !l.some((x) => x.standard)) await sb.from("ats_kranprofile").update({ standard: true }).eq("id", l[0].id);
    const { data } = await sb.from("ats_kranprofile").select("id, name, bahn_mm, bruecke_mm, standard, sort").order("sort").order("id");
    return json(data || []);
  }
  if (act === "settings") {
    const mail = String(b.mail_kopie ?? "").trim();
    if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return json({ error: "E-Mail-Adresse prüfen" }, 400);
    await sb.from("ats_settings").upsert({ key: "mail_kopie", value: mail, updated_at: new Date().toISOString() });
    return json({ ok: true });
  }
  if (act === "pw") {
    const { data: ad } = await sb.from("ats_admin").select("pw_hash").eq("id", 1).maybeSingle();
    if (!ad || !await check(String(b.alt ?? ""), ad.pw_hash)) return json({ error: "Altes Passwort stimmt nicht" }, 401);
    const neu = String(b.neu ?? ""); if (neu.length < 5) return json({ error: "Mindestens 5 Zeichen" }, 400);
    await sb.from("ats_admin").update({ pw_hash: await hashPw(neu), updated_at: new Date().toISOString() }).eq("id", 1);
    return json({ ok: true });
  }
  return json({ error: "aktion" }, 400);
});
