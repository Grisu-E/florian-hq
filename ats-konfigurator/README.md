# ATS-120 Konfigurator (App)

Live: https://grisu-e.github.io/florian-hq/ats-konfigurator/

- Dieser Ordner enthält nur die Anmelde-Hülle. Der eigentliche Konfigurator-Code liegt im privaten
  Supabase-Storage-Bucket `ats-app` (Pfad `r<version>/<datei>`) und wird erst nach Anmeldung und Freigabe geladen.
- Tabellen: `ats_members` (Rolle master/member, Status pending/approved/blocked, Einzelrechte pdf/plan/step/duebel),
  `ats_releases` (Versionen, genau eine aktiv). SQL: `supabase/ats-konfigurator.sql`.
- Nur App-Master: Nutzer freischalten/sperren, Rechte setzen, Versionen hochladen/aktivieren/herunterladen.
- `step-lib.txt` ist per Storage-Policy nur mit Recht `step` lesbar.

## AR-Ansicht (iPhone/iPad)
Der Knopf „In AR ansehen“ erzeugt im Browser eine USDZ-Datei und öffnet sie mit AR Quick Look.
Auswahl vor dem Start: Originalgröße mit Stütze S1 als Ankerpunkt (Anlage geht vom Betrachter weg),
Originalgröße mit der Mitte als Ankerpunkt oder Tischmodell 1:20.
