// ATS-120 Konfigurator: "Angebot anfordern". Speichert die Anfrage und schickt das Angebot per E-Mail,
// sobald ein Maildienst eingerichtet ist (Secrets RESEND_API_KEY und ATS_MAIL_FROM). Preise rechnet der Server
// selbst aus der Preistabelle, Mengen kommen aus der Stückliste des Besuchers.
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const eur = (v: number) => v.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const num = (v: number) => v.toLocaleString("de-DE", { maximumFractionDigits: 2 });
const APP = "https://grisu-e.github.io/florian-hq/ats-konfigurator/";
const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b: Record<string, unknown>; try { b = await req.json(); } catch { return json({ error: "bad" }, 400); }
  const token = String(b.k ?? ""); if (!/^[a-f0-9]{32}$/.test(token)) return json({ error: "link" }, 403);
  const { data: link } = await sb.from("ats_links").select("id, aktiv, ablauf").eq("token", token).maybeSingle();
  if (!link || !link.aktiv || (link.ablauf && new Date(link.ablauf) < new Date())) return json({ error: "link" }, 403);
  if (String(b.hp ?? "")) return json({ ok: true, mail: "nein" }); // Honigtopf-Feld: Bots
  const s = (k: string, n = 200) => String(b[k] ?? "").trim().slice(0, n);
  const a = { firma: s("firma"), ansprechpartner: s("ansprechpartner"), strasse: s("strasse"), plz_ort: s("plz_ort"), email: s("email", 120), telefon: s("telefon", 60), nachricht: s("nachricht", 2000), code: s("code", 8).toUpperCase() };
  if (!a.firma || !a.strasse || !a.plz_ort || !MAIL.test(a.email)) return json({ error: "Bitte Firma, Anschrift und eine gültige E-Mail-Adresse angeben." }, 400);
  // Schutz gegen massenhafte Anfragen: je Absender (IP) 10 je Stunde, insgesamt 200 je Tag
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "?";
  const ipk = "anf:" + Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip))), (x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
  const { data: n1 } = await sb.rpc("ats_rate_hit", { k: ipk, sek: 3600 }), { data: n2 } = await sb.rpc("ats_rate_hit", { k: "anf:alle", sek: 86400 });
  if ((n1 || 0) > 10 || (n2 || 0) > 200) return json({ error: "Zu viele Anfragen in kurzer Zeit. Bitte später noch einmal." }, 429);
  const { count } = await sb.from("ats_anfragen").select("id", { count: "exact", head: true }).eq("email", a.email).gt("created_at", new Date(Date.now() - 3600e3).toISOString());
  if ((count || 0) >= 5) return json({ error: "Zu viele Anfragen in kurzer Zeit. Bitte später noch einmal." }, 429);

  // Preise vom Server: gleiche Regeln wie in der App
  const { data: P } = await sb.from("ats_prices").select("bezeichnung, muster, einheit, preis");
  const L = P || [], alu = L.find((p) => p.einheit === "alu_m"), cut = L.find((p) => p.einheit === "schnitt");
  const muster = L.filter((p) => (p.einheit === "Stk" || p.einheit === "m") && p.muster).sort((x, y) => y.muster.length - x.muster.length);
  const pz = (v: unknown) => (v == null || v === "" ? null : +v); // leerer Preis = noch ohne Preis
  const rowsIn = Array.isArray(b.rows) ? (b.rows as Record<string, unknown>[]).slice(0, 300) : [];
  const rows = rowsIn.map((r) => {
    const t = String(r.t ?? "").slice(0, 200), q = Math.max(0, Number(r.q) || 0), kind = String(r.kind ?? ""), k = !!r.k, x = String(r.x ?? "").slice(0, 60);
    let p: number | null = null, u = String(r.u ?? "Stk").slice(0, 4);
    if (kind === "alu" && alu) { p = pz(alu.preis); u = "m"; } else if (kind === "schnitt" && cut) { p = pz(cut.preis); u = "Stk"; }
    else { const m = muster.find((m) => t.startsWith(m.muster)); if (m) { p = pz(m.preis); u = m.einheit === "m" ? "m" : "Stk"; } }
    return { t, q, u, p, k, x };
  }).filter((r) => r.t && r.q > 0);
  const sum = (l: typeof rows) => l.reduce((v, r) => v + (r.p == null ? 0 : r.q * r.p), 0);
  const ger = rows.filter((r) => !r.k), kr = rows.filter((r) => r.k), netto = sum(rows), offen = rows.filter((r) => r.p == null).length;
  const info = Array.isArray(b.info) ? (b.info as unknown[]).slice(0, 20).map((z) => Array.isArray(z) ? [String(z[0]).slice(0, 60), String(z[1]).slice(0, 120)] : null).filter(Boolean) as string[][] : [];
  const angebot = { rows, netto, offen, info };
  const { data: ins, error } = await sb.from("ats_anfragen").insert({ ...a, angebot, link_id: link.id, mail_status: "gespeichert" }).select("id").single();
  if (error) return json({ error: "Anfrage konnte nicht gespeichert werden." }, 500);
  const nr = `KW-${new Date().getFullYear()}-${String(ins.id).padStart(4, "0")}`;

  const key = Deno.env.get("RESEND_API_KEY"), from = Deno.env.get("ATS_MAIL_FROM");
  if (!key || !from) return json({ ok: true, nr, mail: "nein" });
  const { data: st } = await sb.from("ats_settings").select("value").eq("key", "mail_kopie").maybeSingle();
  const kopie = st?.value && MAIL.test(st.value) ? st.value : "";
  const link2 = `${APP}?k=${token}${a.code ? "&c=" + a.code : ""}`;
  const tr = (r: (typeof rows)[number]) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e3e6e8">${esc(r.t)}</td><td style="padding:6px 8px;border-bottom:1px solid #e3e6e8;text-align:right;white-space:nowrap">${r.x ? esc(r.x) : num(r.q) + " " + esc(r.u)}</td><td style="padding:6px 8px;border-bottom:1px solid #e3e6e8;text-align:right;white-space:nowrap">${r.p == null ? "–" : eur(r.p)}</td><td style="padding:6px 8px;border-bottom:1px solid #e3e6e8;text-align:right;white-space:nowrap">${r.p == null ? "ohne Preis" : eur(r.q * r.p)}</td></tr>`;
  const grp = (t: string, l: typeof rows) => l.length ? `<tr><td colspan="4" style="padding:10px 8px 4px;font-weight:700;color:#485156">${t}</td></tr>${l.map(tr).join("")}<tr><td colspan="3" style="padding:6px 8px;text-align:right">Zwischensumme</td><td style="padding:6px 8px;text-align:right;font-weight:700">${eur(sum(l))}</td></tr>` : "";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:720px">
<div style="background:#485156;padding:18px 22px"><span style="color:#e30613;font-weight:800;font-size:24px;letter-spacing:.04em">KRANWERK</span><div style="color:#fff;font-size:13px;margin-top:2px">ATS-120 Konfigurator</div></div>
<h2 style="color:#e30613;text-transform:uppercase;font-size:18px;margin:22px 0 4px">Ihr Angebot ${nr}</h2>
<p style="margin:0 0 14px;color:#485156">${new Date().toLocaleDateString("de-DE")}</p>
<p style="margin:0 0 14px">${esc(a.firma)}<br>${a.ansprechpartner ? esc(a.ansprechpartner) + "<br>" : ""}${esc(a.strasse)}<br>${esc(a.plz_ort)}</p>
<p>Guten Tag${a.ansprechpartner ? " " + esc(a.ansprechpartner) : ""},<br>vielen Dank für Ihre Anfrage. Hier ist das Angebot zu Ihrer Konfiguration.</p>
${info.length ? `<table style="border-collapse:collapse;font-size:14px;margin:8px 0 14px">${info.map((z) => `<tr><td style="padding:3px 14px 3px 0;color:#485156">${esc(z[0])}</td><td style="padding:3px 0">${esc(z[1])}</td></tr>`).join("")}</table>` : ""}
<table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr style="background:#f1f2f2;text-align:left"><th style="padding:8px">Position</th><th style="padding:8px;text-align:right">Menge</th><th style="padding:8px;text-align:right">Einzelpreis</th><th style="padding:8px;text-align:right">Gesamt</th></tr></thead><tbody>
${grp("Traggerüst ATS-120", ger)}${grp("Kran", kr)}
<tr><td colspan="3" style="padding:10px 8px 4px;text-align:right">Summe netto</td><td style="padding:10px 8px 4px;text-align:right;font-weight:700">${eur(netto)}</td></tr>
<tr><td colspan="3" style="padding:4px 8px;text-align:right">zzgl. 19 % MwSt.</td><td style="padding:4px 8px;text-align:right">${eur(netto * .19)}</td></tr>
<tr><td colspan="3" style="padding:8px;text-align:right;font-weight:700;border-top:2px solid #485156">Summe brutto</td><td style="padding:8px;text-align:right;font-weight:700;border-top:2px solid #485156">${eur(netto * 1.19)}</td></tr></tbody></table>
<p style="font-size:13px;color:#485156;margin-top:14px">Unverbindliches Richtpreisangebot. Die Preise sind vorläufig und noch nicht freigegeben.${offen ? ` ${offen} Positionen sind noch ohne Preis.` : ""} Ein verbindliches Angebot folgt nach Prüfung der Anlage und der Statik.</p>
${a.code ? `<p style="margin:18px 0"><a href="${link2}" style="background:#e30613;color:#fff;padding:11px 18px;text-decoration:none;font-weight:700;text-transform:uppercase;font-size:14px">Konfiguration ${esc(a.code)} öffnen</a></p>` : ""}
${a.nachricht ? `<p style="font-size:14px"><b>Ihre Nachricht:</b><br>${esc(a.nachricht).replace(/\n/g, "<br>")}</p>` : ""}
<p style="font-size:13px;color:#485156;margin-top:24px">KranWerk Krantechnik</p></div>`;
  const send = async (to: string, subject: string, h: string, reply?: string) => {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ from, to: [to], subject, html: h, ...(reply ? { reply_to: reply } : {}) }) });
    return r.ok;
  };
  const ok = await send(a.email, `Ihr Angebot ${nr} – KranWerk ATS-120`, html, kopie || undefined);
  let ok2 = true;
  if (kopie) ok2 = await send(kopie, `Neue Angebotsanfrage ${nr}: ${a.firma}`, `<p style="font-family:Arial,sans-serif">Neue Anfrage über den Konfigurator.<br>E-Mail: ${esc(a.email)}${a.telefon ? "<br>Telefon: " + esc(a.telefon) : ""}</p>` + html, a.email);
  await sb.from("ats_anfragen").update({ mail_status: ok ? (kopie ? (ok2 ? "gesendet, Kopie gesendet" : "gesendet, Kopie fehlgeschlagen") : "gesendet") : "Versand fehlgeschlagen" }).eq("id", ins.id);
  return json({ ok: true, nr, mail: ok ? "ja" : "fehler" });
});
