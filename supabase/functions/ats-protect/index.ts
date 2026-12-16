// ATS-120 Konfigurator: erzeugt für die aktive Version die verschleierte Fassung index.pub.html,
// falls sie fehlt (z. B. bei Versionen, die vor der Link-Funktion hochgeladen wurden).
// Tut nichts, wenn die Fassung schon da ist. Gibt keinen Code zurück.
import { createClient } from "jsr:@supabase/supabase-js@2";
import JavaScriptObfuscator from "npm:javascript-obfuscator@4.1.1";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const OPTS = { compact: true, controlFlowFlattening: false, deadCodeInjection: false, stringArray: true, stringArrayEncoding: ["base64"], stringArrayThreshold: 0.75, identifierNamesGenerator: "hexadecimal", renameGlobals: false, selfDefending: false, simplify: true, splitStrings: false, transformObjectKeys: false, unicodeEscapeSequence: false, numbersToExpressions: false };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async () => {
  const { data: rel } = await sb.from("ats_releases").select("id, dateien").eq("aktiv", true).maybeSingle();
  if (!rel) return json({ ok: false, grund: "keine aktive Version" });
  const dateien = (rel.dateien || []) as { name: string; size: number }[];
  if (dateien.some((f) => f.name === "index.pub.html")) return json({ ok: true, schon: true });
  const { data: blob, error } = await sb.storage.from("ats-app").download(`r${rel.id}/index.html`);
  if (error || !blob) return json({ ok: false, grund: "index.html fehlt" }, 500);
  let html = await blob.text();
  html = html.replace(/<script>([\s\S]*?)<\/script>/g, (_m, code: string) =>
    code.trim() ? "<script>" + JavaScriptObfuscator.obfuscate(code, OPTS).getObfuscatedCode() + "</script>" : _m);
  html = html.replace(/<meta name="claude:search"[^>]*>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const pub = new Blob([html], { type: "text/plain" });
  const { error: e2 } = await sb.storage.from("ats-app").upload(`r${rel.id}/index.pub.html`, pub, { upsert: true, contentType: "text/plain" });
  if (e2) return json({ ok: false, grund: e2.message }, 500);
  await sb.from("ats_releases").update({ dateien: [...dateien, { name: "index.pub.html", size: pub.size }] }).eq("id", rel.id);
  return json({ ok: true, release: rel.id, size: pub.size });
});
