# Kleiderkammer

Feuerwehr-Kleidung verwalten: QR-/Strichcode scannen, der Langtext (z. B. `Name: …; Größe: …; SN: …; Herstellung: …`) wird in einzelne Felder zerlegt. Jede Beschriftung im Code wird automatisch zu einem eigenen Filter.

- **Frontend:** `index.html` auf GitHub Pages, installierbar als App (PWA). Live: https://grisu-e.github.io/florian-hq/kleiderkammer/
- **Daten:** gemeinsames Supabase-Projekt `florian-hq`, Tabellen `kk_members`, `kk_items`, `kk_push_subs`. Zugriff pro Kachel per RLS (`kk_can_view` / `kk_can_edit`).
- **Anmeldung:** E-Mail + Passwort. Wer sich zuerst registriert, ist Admin; alle weiteren unter „Personen & Freigaben“ freigeben.
- **Push:** Edge Function `kk-push` (VAPID-Schlüssel von Florian HQ). Meldet neu erfasste und als defekt markierte Kleidung.
- **Updates:** Bei jeder Änderung die Version in `sw.js` (`kleiderkammer-vN`) hochzählen.
