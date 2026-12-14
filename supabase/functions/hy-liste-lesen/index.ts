// Hydranten – Liste aus Bild/Foto/PDF lesen (Claude über eigenen ANTHROPIC_API_KEY)
// Nur angemeldete Mitglieder mit Bearbeiten-Recht auf die Kachel "hydranten".
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const PROMPT = `Auf dem Bild bzw. Dokument steht eine Liste (oder ein Plan) mit Hydranten und Löschwasserstellen einer Feuerwehr.
Lies JEDEN Eintrag heraus, keinen auslassen, nichts erfinden.

Für jeden Eintrag:
- "nr": Nummer/Kennung, genau wie geschrieben (sonst "")
- "art": eine von "Unterflurhydrant", "Überflurhydrant", "Löschwasserbrunnen", "Löschwasserbehälter", "Löschteich", "Saugstelle", "Sonstige". Abkürzungen: UH/UF = Unterflurhydrant, ÜH/ÜF/OH = Überflurhydrant. Wenn nichts dasteht: "Unterflurhydrant".
- "ort": Örtlichkeit (Straße mit Hausnummer und/oder Beschreibung, z. B. "Seestraße 12, vor Garage"), genau wie geschrieben
- "lat", "lng": nur wenn Koordinaten auf dem Bild stehen, als Dezimalzahl (Grad-Minuten-Sekunden umrechnen), sonst null. Niemals schätzen.
- "dn": Nennweite, falls angegeben (z. B. "DN 100"), sonst ""
- "notiz": weitere Angaben aus der Zeile (z. B. Leitung, Bemerkung), sonst ""

Bei einem Plan/einer Karte: nimm die Beschriftungen der Hydrantensymbole als "nr" und die nächste beschriftete Straße als "ort".
Unleserliche Stellen mit "?" markieren.

Antworte NUR mit JSON in genau dieser Form, ohne weiteren Text:
{"rows":[{"nr":"","art":"","ort":"","lat":null,"lng":null,"dn":"","notiz":""}],"hinweis":""}
"hinweis" kurz auf Deutsch, falls etwas unklar war, sonst "".`;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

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
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      max_tokens: 8000,
      messages: [{ role: "user", content: [source, { type: "text", text: PROMPT }] }],
    }),
  });
  if (!r.ok) return json({ error: "ai_failed", status: r.status, detail: (await r.text()).slice(0, 300) }, 502);
  const out = await r.json();
  const text = (out.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return json({ error: "no_json", raw: text.slice(0, 500) }, 422);
  try {
    const res = JSON.parse(m[0]);
    const rows = (Array.isArray(res.rows) ? res.rows : []).slice(0, 1000).map((x: Record<string, unknown>) => ({
      nr: String(x.nr ?? "").slice(0, 40), art: String(x.art ?? "").slice(0, 60), ort: String(x.ort ?? "").slice(0, 200),
      lat: typeof x.lat === "number" ? x.lat : null, lng: typeof x.lng === "number" ? x.lng : null,
      dn: String(x.dn ?? "").slice(0, 30), notiz: String(x.notiz ?? "").slice(0, 500),
    }));
    return json({ rows, hinweis: String(res.hinweis ?? "").slice(0, 500), truncated: out.stop_reason === "max_tokens" });
  } catch { return json({ error: "no_json", raw: text.slice(0, 500) }, 422); }
});
