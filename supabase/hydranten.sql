-- =====================================================================
--  Hydranten – Kontrolle von Hydranten und Löschwasserstellen
--  Tabellen-Präfix hy_, Kachel "hydranten", Fotos im Bucket hy-fotos
-- =====================================================================

-- ---------- Mitglieder & Freigaben ----------
create table if not exists public.hy_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  role text not null default 'member' check (role in ('admin','member')),
  status text not null default 'pending' check (status in ('pending','approved')),
  tiles jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.hy_members enable row level security;

create or replace function public.hy_level(t text) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when m.role = 'admin' then 'edit' else coalesce(m.tiles->>t, 'none') end
  from public.hy_members m where m.user_id = auth.uid() and m.status = 'approved' $$;
create or replace function public.hy_can_view(t text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.hy_level(t) in ('view','edit'), false) $$;
create or replace function public.hy_can_edit(t text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.hy_level(t) = 'edit', false) $$;
create or replace function public.hy_is_admin() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists(select 1 from public.hy_members where user_id = auth.uid() and role = 'admin' and status = 'approved') $$;

create or replace function public.hy_members_before_insert() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  new.email := (select email from auth.users where id = new.user_id);
  if not exists (select 1 from public.hy_members) then
    new.role := 'admin'; new.status := 'approved';
  else
    new.role := 'member'; new.status := 'pending'; new.tiles := '{}'::jsonb;
  end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists hy_members_bi on public.hy_members;
create trigger hy_members_bi before insert on public.hy_members for each row execute function public.hy_members_before_insert();

create or replace function public.hy_members_keep_admin() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if old.role = 'admin' and old.status = 'approved'
     and (tg_op = 'DELETE' or new.role <> 'admin' or new.status <> 'approved')
     and not exists (select 1 from public.hy_members where user_id <> old.user_id and role = 'admin' and status = 'approved') then
    raise exception 'Der letzte Admin kann nicht entfernt werden';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists hy_members_keep_admin on public.hy_members;
create trigger hy_members_keep_admin before update or delete on public.hy_members for each row execute function public.hy_members_keep_admin();

create or replace function public.hy_set_name(n text) returns void
language sql security definer set search_path to 'public' as $$
  update public.hy_members set name = left(btrim(n), 80) where user_id = auth.uid() $$;

create policy hy_members_select on public.hy_members for select to authenticated using (user_id = auth.uid() or public.hy_is_admin());
create policy hy_members_insert on public.hy_members for insert to authenticated with check (user_id = auth.uid());
create policy hy_members_update on public.hy_members for update to authenticated using (public.hy_is_admin()) with check (public.hy_is_admin());
create policy hy_members_delete on public.hy_members for delete to authenticated using (public.hy_is_admin() and user_id <> auth.uid());

-- ---------- Hydranten & Löschwasserstellen ----------
create table if not exists public.hy_hydranten (
  id uuid primary key default gen_random_uuid(),
  tile text not null default 'hydranten' check (tile = 'hydranten'),
  nr text not null default '' check (length(nr) <= 40),
  art text not null default 'Unterflurhydrant' check (length(art) <= 60),
  ort text not null default '' check (length(ort) <= 200),
  dn text not null default '' check (length(dn) <= 30),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  notiz text not null default '' check (length(notiz) <= 2000),
  foto text check (length(foto) <= 300),
  status text not null default 'offen' check (status in ('offen','ok','mangel')),
  geprueft_am timestamptz,
  geprueft_von text check (length(geprueft_von) <= 80),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.hy_hydranten enable row level security;

create or replace function public.hy_stamp() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_at := now(); end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists hy_hydranten_stamp on public.hy_hydranten;
create trigger hy_hydranten_stamp before insert or update on public.hy_hydranten for each row execute function public.hy_stamp();

create policy hy_hydranten_select on public.hy_hydranten for select to authenticated using (public.hy_can_view(tile));
create policy hy_hydranten_insert on public.hy_hydranten for insert to authenticated with check (public.hy_can_edit(tile));
create policy hy_hydranten_update on public.hy_hydranten for update to authenticated using (public.hy_can_edit(tile)) with check (public.hy_can_edit(tile));
create policy hy_hydranten_delete on public.hy_hydranten for delete to authenticated using (public.hy_can_edit(tile));

-- ---------- Kontrollen (Verlauf je Hydrant) ----------
create table if not exists public.hy_kontrollen (
  id uuid primary key default gen_random_uuid(),
  hydrant_id uuid not null references public.hy_hydranten(id) on delete cascade,
  tile text not null default 'hydranten' check (tile = 'hydranten'),
  datum timestamptz not null default now(),
  ergebnis text not null check (ergebnis in ('ok','mangel')),
  notiz text not null default '' check (length(notiz) <= 2000),
  foto text check (length(foto) <= 300),
  by_user uuid default auth.uid() references auth.users(id) on delete set null,
  by_name text check (length(by_name) <= 80),
  created_at timestamptz not null default now()
);
create or replace function public.hy_kontrolle_stamp() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then new.by_user := auth.uid(); new.created_at := now();
  else new.by_user := old.by_user; new.created_at := old.created_at; new.hydrant_id := old.hydrant_id; end if;
  return new;
end $$;
drop trigger if exists hy_kontrolle_stamp on public.hy_kontrollen;
create trigger hy_kontrolle_stamp before insert or update on public.hy_kontrollen for each row execute function public.hy_kontrolle_stamp();
create index if not exists hy_kontrollen_hydrant_idx on public.hy_kontrollen(hydrant_id, datum desc);
alter table public.hy_kontrollen enable row level security;

create policy hy_kontrollen_select on public.hy_kontrollen for select to authenticated using (public.hy_can_view(tile));
create policy hy_kontrollen_insert on public.hy_kontrollen for insert to authenticated with check (public.hy_can_edit(tile));
create policy hy_kontrollen_update on public.hy_kontrollen for update to authenticated using (public.hy_can_edit(tile)) with check (public.hy_can_edit(tile));
create policy hy_kontrollen_delete on public.hy_kontrollen for delete to authenticated using (public.hy_can_edit(tile));

-- ---------- Push ----------
create table if not exists public.hy_push_subs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  prefs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.hy_push_subs enable row level security;
create policy hy_push_subs_own on public.hy_push_subs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.hy_push_targets(cat text, t text, ids uuid[], excl uuid)
returns setof public.hy_push_subs
language sql stable security definer set search_path to 'public' as $$
  select s.* from public.hy_push_subs s join public.hy_members m on m.user_id = s.user_id
  where m.status = 'approved'
    and (t is null or m.role = 'admin' or coalesce(m.tiles->>t, 'none') <> 'none')
    and coalesce((s.prefs->>cat)::boolean, true)
    and (ids is null or s.user_id = any(ids))
    and (excl is null or s.user_id <> excl) $$;

create or replace function public.hy_send(p jsonb) returns void
language plpgsql security definer set search_path to 'public', 'fhq_private', 'extensions' as $$
declare sec text;
begin
  select hook_secret into sec from fhq_private.push_config where id = 1;
  if sec is null then return; end if;
  perform net.http_post(url := 'https://kdqtfbhwjqymfbaunkwg.supabase.co/functions/v1/hy-push',
    headers := jsonb_build_object('Content-Type','application/json','x-hook-secret', sec), body := p);
exception when others then null;
end $$;

-- Neue Kontrolle: Hydrant-Status übernehmen + Push bei Mangel / behoben
create or replace function public.hy_kontrolle_apply() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare h record; wer text; titel text;
begin
  select * into h from public.hy_hydranten where id = new.hydrant_id;
  select coalesce(nullif(name,''), split_part(email,'@',1)) into wer from public.hy_members where user_id = new.by_user;
  wer := coalesce(wer, new.by_name, 'Jemand');
  -- nur die neueste Kontrolle bestimmt den Status
  if not exists (select 1 from public.hy_kontrollen where hydrant_id = new.hydrant_id and datum > new.datum) then
    update public.hy_hydranten set status = new.ergebnis, geprueft_am = new.datum, geprueft_von = left(wer, 80),
      foto = coalesce(new.foto, foto) where id = new.hydrant_id;
  end if;
  titel := coalesce(nullif(h.art,''), 'Hydrant') || case when h.nr <> '' then ' ' || h.nr else '' end;
  begin
    if new.ergebnis = 'mangel' then
      perform public.hy_send(jsonb_build_object('category','mangel','tile','hydranten','exclude',new.by_user,
        'title','Mangel: ' || titel, 'body', wer || ': ' || coalesce(nullif(left(new.notiz, 140),''), h.ort), 'url','./#h=' || new.hydrant_id));
    elsif h.status = 'mangel' then
      perform public.hy_send(jsonb_build_object('category','behoben','tile','hydranten','exclude',new.by_user,
        'title','Behoben: ' || titel, 'body', wer || ': wieder in Ordnung · ' || h.ort, 'url','./#h=' || new.hydrant_id));
    end if;
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists hy_kontrolle_apply on public.hy_kontrollen;
create trigger hy_kontrolle_apply after insert on public.hy_kontrollen for each row execute function public.hy_kontrolle_apply();

-- Nur Kanäle über die App, nie anonym
revoke all on public.hy_members, public.hy_hydranten, public.hy_kontrollen, public.hy_push_subs from anon;
revoke all on function public.hy_push_targets(text, text, uuid[], uuid) from public, anon, authenticated;
revoke all on function public.hy_send(jsonb) from public, anon, authenticated;
revoke all on function public.hy_kontrolle_apply() from public, anon, authenticated;
revoke all on function public.hy_members_before_insert() from public, anon, authenticated;
revoke all on function public.hy_members_keep_admin() from public, anon, authenticated;
revoke all on function public.hy_set_name(text) from public, anon;
grant execute on function public.hy_set_name(text) to authenticated;
grant execute on function public.hy_push_targets(text, text, uuid[], uuid) to service_role;

-- ---------- Fotos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hy-fotos', 'hy-fotos', false, 8388608, array['image/jpeg'])
on conflict (id) do nothing;

create policy hy_fotos_select on storage.objects for select to authenticated using (bucket_id = 'hy-fotos' and public.hy_can_view('hydranten'));
create policy hy_fotos_insert on storage.objects for insert to authenticated with check (bucket_id = 'hy-fotos' and public.hy_can_edit('hydranten'));
create policy hy_fotos_delete on storage.objects for delete to authenticated using (bucket_id = 'hy-fotos' and public.hy_can_edit('hydranten'));

-- ---------- Registrierung über diese App: kein Florian-HQ-Profil ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(new.raw_user_meta_data->>'app','') in ('hehub','fwmaedels','stallwache','kleiderkammer','hydranten') then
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

-- =====================================================================
--  v2: Hilfsfunktionen nicht für anon, Push nur für die neueste Kontrolle,
--      Indizes für Fremdschlüssel
-- =====================================================================
revoke all on function public.hy_level(text), public.hy_can_view(text), public.hy_can_edit(text), public.hy_is_admin() from public, anon;
grant execute on function public.hy_level(text), public.hy_can_view(text), public.hy_can_edit(text), public.hy_is_admin() to authenticated;
create index if not exists hy_kontrollen_by_user_idx on public.hy_kontrollen(by_user);
create index if not exists hy_hydranten_created_by_idx on public.hy_hydranten(created_by);
create index if not exists hy_hydranten_updated_by_idx on public.hy_hydranten(updated_by);
create index if not exists hy_push_subs_user_idx on public.hy_push_subs(user_id);

create or replace function public.hy_kontrolle_apply() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare h record; wer text; titel text;
begin
  select * into h from public.hy_hydranten where id = new.hydrant_id;
  select coalesce(nullif(name,''), split_part(email,'@',1)) into wer from public.hy_members where user_id = new.by_user;
  wer := coalesce(wer, new.by_name, 'Jemand');
  -- nachgetragene ältere Kontrollen ändern weder Status noch schicken sie Push
  if exists (select 1 from public.hy_kontrollen where hydrant_id = new.hydrant_id and datum > new.datum) then return new; end if;
  update public.hy_hydranten set status = new.ergebnis, geprueft_am = new.datum, geprueft_von = left(wer, 80),
    foto = coalesce(new.foto, foto) where id = new.hydrant_id;
  titel := coalesce(nullif(h.art,''), 'Hydrant') || case when h.nr <> '' then ' ' || h.nr else '' end;
  begin
    if new.ergebnis = 'mangel' then
      perform public.hy_send(jsonb_build_object('category','mangel','tile','hydranten','exclude',new.by_user,
        'title','Mangel: ' || titel, 'body', wer || ': ' || coalesce(nullif(left(new.notiz, 140),''), h.ort), 'url','./#h=' || new.hydrant_id));
    elsif h.status = 'mangel' then
      perform public.hy_send(jsonb_build_object('category','behoben','tile','hydranten','exclude',new.by_user,
        'title','Behoben: ' || titel, 'body', wer || ': wieder in Ordnung · ' || h.ort, 'url','./#h=' || new.hydrant_id));
    end if;
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function public.hy_kontrolle_apply() from public, anon, authenticated;

-- =====================================================================
--  v3: beliebig viele Fotos je Hydrant (und je Kontrolle)
--  hy_hydranten.foto bleibt das Titelbild, hy_kontrollen.foto das erste Foto der Kontrolle
-- =====================================================================
create table if not exists public.hy_fotos (
  id uuid primary key default gen_random_uuid(),
  hydrant_id uuid not null references public.hy_hydranten(id) on delete cascade,
  kontrolle_id uuid references public.hy_kontrollen(id) on delete cascade,
  tile text not null default 'hydranten' check (tile = 'hydranten'),
  path text not null unique check (length(path) <= 300),
  by_user uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists hy_fotos_hydrant_idx on public.hy_fotos(hydrant_id, created_at desc);
create index if not exists hy_fotos_kontrolle_idx on public.hy_fotos(kontrolle_id);
create index if not exists hy_fotos_by_user_idx on public.hy_fotos(by_user);
alter table public.hy_fotos enable row level security;
create or replace function public.hy_fotos_stamp() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.by_user := auth.uid(); new.created_at := now();
  if split_part(new.path, '/', 1) <> new.hydrant_id::text then raise exception 'Foto-Pfad passt nicht zum Hydranten'; end if;
  return new;
end $$;
drop trigger if exists hy_fotos_stamp on public.hy_fotos;
create trigger hy_fotos_stamp before insert on public.hy_fotos for each row execute function public.hy_fotos_stamp();
create policy hy_fotos_row_select on public.hy_fotos for select to authenticated using (public.hy_can_view(tile));
create policy hy_fotos_row_insert on public.hy_fotos for insert to authenticated with check (public.hy_can_edit(tile));
create policy hy_fotos_row_delete on public.hy_fotos for delete to authenticated using (public.hy_can_edit(tile));
revoke all on public.hy_fotos from anon;
revoke all on function public.hy_fotos_stamp() from public, anon, authenticated;

-- =====================================================================
--  v4: Kontrollfoto überschreibt ein selbst gewähltes Titelbild nicht mehr
--      (hy_kontrolle_apply: foto = coalesce(foto, new.foto)),
--      hy_fotos_stamp prüft, dass die Kontrolle zum Hydranten gehört.
--      Vollständige Fassung siehe Migration hydranten_v4_titelbild_behalten.
-- =====================================================================
