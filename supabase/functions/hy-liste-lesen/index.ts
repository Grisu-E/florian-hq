// Hydranten – Liste aus Bild/Foto/PDF lesen (Claude über eigenen ANTHROPIC_API_KEY)
// Nur angemeldete Mitglieder mit Bearbeiten-Recht auf die Kachel "hydranten".
// v3: schnelles Modell, kompaktes Zeilenformat, Streaming mit eigener Zeitgrenze –
//     läuft die Zeit ab, kommen die bis dahin gelesenen Zeilen trotzdem zurück.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MODEL = "claude-haiku-5-5";
const DEADLINE_MS = 110_000; // Supabase beendet Functions nach ~150 s

const PROMPT = `Auf dem Bild bzw. Dokument steht eine Liste (oder ein Plan) mit Hydranten und Löschwasserstellen einer Feuerwehr.
Lies JEDEN Eintrag heraus, keinen auslassen, nichts erfinden.

Gib pro Eintrag GENAU EINE Zeile aus, Felder mit | getrennt, in dieser Reihenfolge:
Nummer|Art|Örtlichkeit|Breite|Länge|DN|Notiz

- Nummer: Nummer/Kennung genau wie geschrieben, sonst leer
- Art: Unterflurhydrant, Überflurhydrant, Löschwasserbrunnen, Löschwasserbehälter, Löschteich, Saugstelle oder Sonstige (UH/UF = Unterflurhydrant, ÜH/ÜF/OH = Überflurhydrant; nichts angegeben = Unterflurhydrant)
- Örtlichkeit: Straße mit Hausnummer und/oder Beschreibung, genau wie geschrieben
- Breite/Länge: nur wenn Koordinaten auf dem Bild stehen, als Dezimalzahl mit Punkt, sonst leer. Niemals schätzen.
- DN: Nennweite falls angegeben, sonst leer
- Notiz: weitere Angaben aus der Zeile, sonst leer
Bei einem Plan/einer Karte: Beschriftung des Hydrantensymbols als Nummer, nächste beschriftete Straße als Örtlichkeit.
Unleserliches mit ? markieren. Kein | innerhalb eines Feldes.

Keine Überschrift, keine Erklärung, kein Markdown – nur die Zeilen.
Falls etwas unklar war, als allerletzte Zeile: HINWEIS: <kurzer Hinweis auf Deutsch>`;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const t0 = Date.now();

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "no_api_key", message: "ANTHROPIC_API_KEY ist in Supabase noch nicht hinterlegt." }, 503);

  // Erst Rechte prüfen, dann die (große) Datei lesen
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: allowed, error } = await supabase.rpc("hy_can_edit", { t: "hydranten" });
  if (error || allowed !== true) return json({ error: "forbidden" }, 403);

  let body: { data?: string; mediaType?: string };
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }
  if (!body.data || typeof body.data !== "string" || body.data.length > 12_000_000) return json({ error: "bad_file" }, 400);
  const mt = body.mediaType ?? "";
  const isPdf = mt === "application/pdf";
  const imgType = ["image/jpeg", "image/png", "image/webp"].includes(mt) ? mt : "image/jpeg";
  const source = isPdf
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: body.data } }
    : { type: "image", source: { type: "base64", media_type: imgType, data: body.data } };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), DEADLINE_MS);
  let text = "", stop = "", timedOut = false;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: ctrl.signal,
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 8000, stream: true,
        messages: [{ role: "user", content: [source, { type: "text", text: PROMPT }] }] }),
    });
    if (!r.ok || !r.body) {
      const detail = (await r.text()).slice(0, 300);
      console.error("anthropic", r.status, detail);
      return json({ error: "ai_failed", status: r.status, detail }, 502);
    }
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        try {
          const ev = JSON.parse(line.slice(5));
          if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") text += ev.delta.text;
          else if (ev.type === "message_delta" && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
          else if (ev.type === "error") console.error("anthropic stream", JSON.stringify(ev.error));
        } catch { /* unvollständige Zeile */ }
      }
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") timedOut = true;
    else { console.error("fetch", String(e)); return json({ error: "ai_failed", detail: String(e).slice(0, 200) }, 502); }
  } finally { clearTimeout(timer); }

  let hinweis = "";
  const rows = [];
  for (let raw of text.split(/\r?\n/)) {
    raw = raw.trim().replace(/^[-*•]\s*/, "");
    if (!raw) continue;
    if (/^HINWEIS:/i.test(raw)) { hinweis = raw.replace(/^HINWEIS:\s*/i, "").slice(0, 500); continue; }
    if (!raw.includes("|")) continue;
    const f = raw.split("|").map((x) => x.trim());
    if (/^nummer$/i.test(f[0]) && /^art$/i.test(f[1] ?? "")) continue; // versehentliche Überschrift
    const num = (x?: string) => { const n = parseFloat(String(x ?? "").replace(",", ".")); return isNaN(n) ? null : n; };
    rows.push({ nr: (f[0] ?? "").slice(0, 40), art: (f[1] ?? "").slice(0, 60), ort: (f[2] ?? "").slice(0, 200),
      lat: num(f[3]), lng: num(f[4]), dn: (f[5] ?? "").slice(0, 30), notiz: f.slice(6).join(", ").slice(0, 500) });
    if (rows.length >= 1000) break;
  }
  // Letzte Zeile kann bei Abbruch unvollständig sein
  if ((timedOut || stop === "max_tokens") && rows.length && !text.endsWith("\n")) rows.pop();
  console.log(JSON.stringify({ ms: Date.now() - t0, bytes: body.data.length, rows: rows.length, stop, timedOut }));
  if (!rows.length && !text.trim()) return json({ error: timedOut ? "timeout" : "no_json" }, timedOut ? 504 : 422);
  return json({ rows, hinweis, truncated: timedOut || stop === "max_tokens" });
});
