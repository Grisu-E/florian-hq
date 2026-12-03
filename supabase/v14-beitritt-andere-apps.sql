-- =====================================================================
--  Florian HQ – v14: Beitritt mit einem Konto aus einer anderen App
--  Wer sich z. B. über Alarmstufe Pink registriert hat, bekommt von
--  handle_new_user() kein Florian-HQ-Profil. Meldet sich so jemand in
--  Florian HQ an, legt die App über diese Funktion ein Profil mit Rolle
--  'pending' an. Der bestehende Trigger fhq_signup_push meldet die neue
--  Anfrage dann per Push. Rechte gibt es erst nach der Freigabe.
-- =====================================================================
create or replace function public.fhq_request_access()
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare u record; r text;
begin
  if auth.uid() is null then raise exception 'nicht angemeldet'; end if;
  select role into r from public.profiles where id = auth.uid();
  if found then return r; end if;
  select id, email, raw_user_meta_data into u from auth.users where id = auth.uid();
  insert into public.profiles (id, name, email, role)
  values (u.id,
          coalesce(nullif(btrim(u.raw_user_meta_data->>'name'),''), split_part(u.email,'@',1)),
          u.email,
          'pending')
  on conflict (id) do nothing;
  return 'pending';
end $$;

revoke all on function public.fhq_request_access() from public, anon;
grant execute on function public.fhq_request_access() to authenticated;
