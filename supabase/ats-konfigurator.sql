-- ATS-120 Konfigurator – Tabellen mit Präfix ats_
-- Der Konfigurator-Code liegt NICHT im (öffentlichen) Repo, sondern im privaten
-- Storage-Bucket ats-app. Nur freigegebene Nutzer dürfen ihn laden, nur der
-- App-Master darf neue Versionen hochladen.
create table public.ats_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text, name text, firma text,
  role text not null default 'member' check (role in ('master','member')),
  status text not null default 'pending' check (status in ('pending','approved','blocked')),
  rechte jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table public.ats_releases (
  id bigint generated always as identity primary key,
  notiz text check (length(notiz) <= 300),
  dateien jsonb not null default '[]'::jsonb,
  aktiv boolean not null default false,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index ats_releases_ein_aktiv on public.ats_releases(aktiv) where aktiv;
alter table public.ats_members enable row level security;
alter table public.ats_releases enable row level security;

create function public.ats_is_master() returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists(select 1 from public.ats_members where user_id = auth.uid() and role = 'master' and status = 'approved') $$;
create function public.ats_is_approved() returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists(select 1 from public.ats_members where user_id = auth.uid() and status = 'approved') $$;
-- Einzelrechte: pdf, plan, step, duebel (Master hat alles)
create function public.ats_can(r text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select m.role = 'master' or coalesce((m.rechte->>r)::boolean, false)
    from public.ats_members m where m.user_id = auth.uid() and m.status = 'approved'), false) $$;
create function public.ats_set_profile(n text, f text) returns void language sql security definer set search_path to 'public' as $$
  update public.ats_members set name = left(btrim(n), 80), firma = left(btrim(f), 80) where user_id = auth.uid() $$;

create function public.ats_members_before_insert() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform pg_advisory_xact_lock(hashtext('ats_members'));
  new.email := (select email from auth.users where id = new.user_id);
  if not exists (select 1 from public.ats_members) then
    new.role := 'master'; new.status := 'approved'; new.rechte := '{"pdf":true,"plan":true,"step":true,"duebel":true}'::jsonb;
  else new.role := 'member'; new.status := 'pending'; new.rechte := '{"pdf":true,"plan":true}'::jsonb; end if;
  new.created_at := now();
  return new;
end $$;
create function public.ats_members_keep_master() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.role = 'master' and old.status = 'approved'
     and (tg_op = 'DELETE' or new.role <> 'master' or new.status <> 'approved')
     and not exists (select 1 from public.ats_members where user_id <> old.user_id and role = 'master' and status = 'approved') then
    raise exception 'Der letzte App-Master kann nicht entfernt werden';
  end if;
  if tg_op = 'UPDATE' then new.user_id := old.user_id; new.email := old.email; new.created_at := old.created_at; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger ats_members_bi before insert on public.ats_members for each row execute function public.ats_members_before_insert();
create trigger ats_members_keep_master before update or delete on public.ats_members for each row execute function public.ats_members_keep_master();

create policy ats_members_select on public.ats_members for select to authenticated using (user_id = auth.uid() or public.ats_is_master());
create policy ats_members_insert on public.ats_members for insert to authenticated with check (user_id = auth.uid());
create policy ats_members_update on public.ats_members for update to authenticated using (public.ats_is_master()) with check (public.ats_is_master());
create policy ats_members_delete on public.ats_members for delete to authenticated using (public.ats_is_master() and user_id <> auth.uid());
create policy ats_releases_select on public.ats_releases for select to authenticated using (public.ats_is_master() or (aktiv and public.ats_is_approved()));
create policy ats_releases_insert on public.ats_releases for insert to authenticated with check (public.ats_is_master());
create policy ats_releases_update on public.ats_releases for update to authenticated using (public.ats_is_master()) with check (public.ats_is_master());
create policy ats_releases_delete on public.ats_releases for delete to authenticated using (public.ats_is_master() and not aktiv);

-- Version aktiv schalten (genau eine ist aktiv)
create function public.ats_activate(rid bigint) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.ats_is_master() then raise exception 'Nur der App-Master'; end if;
  update public.ats_releases set aktiv = false where aktiv and id <> rid;
  update public.ats_releases set aktiv = true where id = rid;
end $$;

revoke all on function public.ats_is_master(), public.ats_is_approved(), public.ats_can(text), public.ats_set_profile(text,text), public.ats_activate(bigint) from public, anon;
grant execute on function public.ats_is_master(), public.ats_is_approved(), public.ats_can(text), public.ats_set_profile(text,text), public.ats_activate(bigint) to authenticated;
revoke all on function public.ats_members_before_insert(), public.ats_members_keep_master() from public, anon, authenticated;

-- Privater Speicher für den Konfigurator-Code. Pfad: r<release-id>/<datei>
insert into storage.buckets (id, name, public, file_size_limit) values ('ats-app', 'ats-app', false, 52428800);
create policy ats_app_read on storage.objects for select to authenticated using (
  bucket_id = 'ats-app' and public.ats_is_approved() and (storage.filename(name) <> 'step-lib.txt' or public.ats_can('step')));
create policy ats_app_insert on storage.objects for insert to authenticated with check (bucket_id = 'ats-app' and public.ats_is_master());
create policy ats_app_update on storage.objects for update to authenticated using (bucket_id = 'ats-app' and public.ats_is_master()) with check (bucket_id = 'ats-app' and public.ats_is_master());
create policy ats_app_delete on storage.objects for delete to authenticated using (bucket_id = 'ats-app' and public.ats_is_master());

-- Gemeinsamer Anmelde-Trigger: nur der Wert 'atskonfig' kommt dazu
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(new.raw_user_meta_data->>'app','') in ('hehub','fwmaedels','stallwache','kleiderkammer','hydranten','hochzeit','atskonfig') then
    return new;
  end if;
  insert into public.profiles (id, name, email, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'name',''), split_part(new.email,'@',1)),
    new.email,
    case when exists(select 1 from public.profiles) then 'pending' else 'admin' end
  )
  on conflict (id) do nothing;
  return new;
end $function$;

-- Härtung wie bei den anderen Apps
revoke all on public.ats_members, public.ats_releases from anon;
revoke truncate, references, trigger on public.ats_members, public.ats_releases from authenticated;
-- Hinweis: Der erste App-Master wurde bei der Einrichtung direkt per Insert angelegt.

-- v3: Zugangslinks ohne Anmeldung (ausgeliefert von der Edge Function ats-file)
create table public.ats_links (
  id bigint generated always as identity primary key,
  token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  label text not null default '' check (length(label) <= 100),
  rechte jsonb not null default '{"pdf":true,"plan":true}'::jsonb,
  aktiv boolean not null default true,
  ablauf timestamptz,
  zugriffe integer not null default 0,
  zuletzt timestamptz,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.ats_links enable row level security;
create policy ats_links_master on public.ats_links for all to authenticated using (public.ats_is_master()) with check (public.ats_is_master());
revoke all on public.ats_links from anon;
revoke truncate, references, trigger on public.ats_links from authenticated;
create function public.ats_link_hit(t text) returns void language sql security definer set search_path to 'public' as $$
  update public.ats_links set zugriffe = zugriffe + 1, zuletzt = now() where token = t $$;
revoke all on function public.ats_link_hit(text) from public, anon, authenticated;
grant execute on function public.ats_link_hit(text) to service_role;
-- Lesbaren Code (index.html) sehen nur App-Master
alter policy ats_app_read on storage.objects using (
  bucket_id = 'ats-app' and (public.ats_is_master() or (public.ats_is_approved()
    and storage.filename(name) <> 'index.html'
    and (storage.filename(name) <> 'step-lib.txt' or public.ats_can('step')))));

-- v6: Konfigurationen unter einem Code (Besucher über Edge Function ats-file, Angemeldete direkt)
create table public.ats_configs (
  code text primary key check (code ~ '^[A-Z0-9]{8}$'),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 100000),
  titel text check (length(titel) <= 120),
  link_id bigint references public.ats_links(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ats_configs enable row level security;
create policy ats_configs_select on public.ats_configs for select to authenticated using (public.ats_is_approved());
create policy ats_configs_insert on public.ats_configs for insert to authenticated with check (public.ats_is_approved());
create policy ats_configs_update on public.ats_configs for update to authenticated using (public.ats_is_approved()) with check (public.ats_is_approved());
create policy ats_configs_delete on public.ats_configs for delete to authenticated using (public.ats_is_master());
revoke all on public.ats_configs from anon;
revoke truncate, references, trigger on public.ats_configs from authenticated;

-- v8: Preistabelle (Testwerte), Besucher lesen sie über die Edge Function ats-file (f = prices)
-- Tabelle ats_prices (bezeichnung, muster = Anfang des Bauteilnamens, einheit Stk/m/alu_m/schnitt, preis, sort);
-- lesen: freigegebene Nutzer, ändern: nur App-Master. Startwerte per Migration „ats_prices“ eingetragen.
