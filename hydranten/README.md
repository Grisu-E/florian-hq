# Hydranten

Hydranten und Löschwasserstellen der Feuerwehr kontrollieren: Liste und Karte mit Status, je Stelle Foto und Notiz, Kontrollen mit Verlauf.

- **Frontend:** `index.html` auf GitHub Pages, installierbar als App (PWA). Live: https://grisu-e.github.io/florian-hq/hydranten/
- **Daten:** gemeinsames Supabase-Projekt `florian-hq`, Tabellen `hy_members`, `hy_hydranten`, `hy_kontrollen`, `hy_fotos`, `hy_push_subs`; Fotos im privaten Bucket `hy-fotos` (Ordner je Hydrant, Foto + Vorschaubild `_t.jpg`, beliebig viele je Hydrant und Kontrolle, `hy_hydranten.foto` = Titelbild). Zugriff per RLS (`hy_can_view` / `hy_can_edit`, Kachel `hydranten`). SQL: `supabase/hydranten.sql`.
- **Status:** „fällig“ = in diesem Kalenderjahr noch nicht geprüft, „geprüft“ = OK-Kontrolle in diesem Jahr, „Mangel“ bleibt bis zur nächsten OK-Kontrolle. Die neueste Kontrolle setzt den Status per Trigger `hy_kontrolle_apply`; das Titelbild nur, wenn noch keins gewählt ist.
- **Liste einlesen:** Foto, Bild oder PDF über Edge Function `hy-liste-lesen` (Claude, Secret `ANTHROPIC_API_KEY`, nur mit Recht „bearbeiten“) oder Tabelle aus Excel einfügen oder CSV wählen. Spalten Nr · Art · Örtlichkeit · Breite · Länge · DN · Notiz, oder mit Überschriftenzeile in beliebiger Reihenfolge.
- **Anmeldung:** E-Mail + Passwort (`app: hydranten`). Wer sich zuerst registriert, ist Admin.
- **Push:** Edge Function `hy-push` (VAPID-Schlüssel von Florian HQ). Meldet neue Mängel und behobene Mängel.
- **Updates:** Bei jeder Änderung die Version in `sw.js` (`hydranten-vN`) und `VERSION` in `index.html` hochzählen.
