-- =====================================================================
--  Florian HQ – v12: Kleider-Push-Meldungen öffnen die Kleiderverwaltung
--  (Kachel unter „Reservieren & melden“, Ansicht #inventur) statt #clothing.
--  Ändert in fhq_notify_clothing() und fhq_daily_reminders() nur den Link.
-- =====================================================================
do $$
declare r record; d text;
begin
  for r in select p.oid, p.proname from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname in ('fhq_notify_clothing','fhq_daily_reminders') loop
    d := pg_get_functiondef(r.oid);
    if (length(d) - length(replace(d, '''url'',''#clothing''', ''))) <> length('''url'',''#clothing''') then
      raise exception 'Unerwarteter Inhalt in %', r.proname;
    end if;
    execute replace(d, '''url'',''#clothing''', '''url'',''#inventur''');
  end loop;
end $$;
