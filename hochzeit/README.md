# Ja-Wort – Hochzeitsplaner

Live: https://grisu-e.github.io/florian-hq/hochzeit/

- Eine Datei (`index.html`), Service Worker `sw.js`. Bei jeder Änderung `CACHE` in `sw.js` und `VERSION` in `index.html` hochzählen.
- Datenbank: Supabase-Projekt florian-hq, Tabellen `hz_members`, `hz_items`, `hz_push_subs`, Schema in `supabase/hochzeit.sql`.
- Push: Edge Function `hz-push`, tägliche Erinnerungen über den Cron-Job `hz-daily` (17:19 UTC).
- Rechte: Das erste Konto ist Admin. Alle weiteren werden unter „Personen“ freigegeben, pro Bereich privat / ansehen / bearbeiten.
- Aufgaben aus der Vorlage speichern „Tage vor der Hochzeit“ (`vor`). Ändert sich das Datum, wandern die Fristen mit.
