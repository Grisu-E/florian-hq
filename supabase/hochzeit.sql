-- Hochzeits-App „Ja-Wort“ – Tabellen mit Präfix hz_ (gleiches Muster wie kk_/he_)
create table public.hz_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text, name text,
  role text not null default 'member' check (role in ('admin','member')),
  status text not null default 'pending' check (status in ('pending','approved')),
  tiles jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table public.hz_items (
  id uuid primary key default gen_random_uuid(),
  tile text not null check (tile in ('start','aufgaben','standesamt','locations','gaeste','essen','budget','dienstleister','ablauf','geschenke','ideen')),
  kind text not null check (length(kind) between 1 and 30),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 20000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index hz_items_tile on public.hz_items(tile);
-- Grunddaten und Standesamt-Angaben gibt es je nur einmal
create unique index hz_items_einmal on public.hz_items(kind) where kind in ('config','standesamt','budgetcfg');
create table public.hz_push_subs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique, p256dh text not null, auth text not null,
  prefs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.hz_members enable row level security;
alter table public.hz_items enable row level security;
alter table public.hz_push_subs enable row level security;

-- Rechte: Admin darf alles; 'start' (Datum, Namen) sehen alle Freigegebenen
create function public.hz_level(t text) returns text language sql stable security definer set search_path to 'public' as $$
  select case when m.role = 'admin' then 'edit' when t = 'start' then 'view' else coalesce(m.tiles->>t, 'none') end
  from public.hz_members m where m.user_id = auth.uid() and m.status = 'approved' $$;
create function public.hz_can_view(t text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.hz_level(t) in ('view','edit'), false) $$;
create function public.hz_can_edit(t text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.hz_level(t) = 'edit', false) $$;
create function public.hz_is_admin() returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists(select 1 from public.hz_members where user_id = auth.uid() and role = 'admin' and status = 'approved') $$;
create function public.hz_set_name(n text) returns void language sql security definer set search_path to 'public' as $$
  update public.hz_members set name = left(btrim(n), 80) where user_id = auth.uid() $$;

create function public.hz_members_before_insert() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform pg_advisory_xact_lock(hashtext('hz_members'));
  new.email := (select email from auth.users where id = new.user_id);
  if not exists (select 1 from public.hz_members) then new.role := 'admin'; new.status := 'approved';
  else new.role := 'member'; new.status := 'pending'; new.tiles := '{}'::jsonb; end if;
  new.created_at := now();
  return new;
end $$;
create function public.hz_members_keep_admin() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.role = 'admin' and old.status = 'approved'
     and (tg_op = 'DELETE' or new.role <> 'admin' or new.status <> 'approved')
     and not exists (select 1 from public.hz_members where user_id <> old.user_id and role = 'admin' and status = 'approved') then
    raise exception 'Der letzte Admin kann nicht entfernt werden';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create function public.hz_items_stamp() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_at := now();
  elsif auth.uid() is not null then new.created_by := old.created_by; new.created_at := old.created_at; end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;

create policy hz_members_select on public.hz_members for select to authenticated using (user_id = auth.uid() or public.hz_is_admin());
create policy hz_members_insert on public.hz_members for insert to authenticated with check (user_id = auth.uid());
create policy hz_members_update on public.hz_members for update to authenticated using (public.hz_is_admin()) with check (public.hz_is_admin());
create policy hz_members_delete on public.hz_members for delete to authenticated using (public.hz_is_admin() and user_id <> auth.uid());
create policy hz_items_select on public.hz_items for select to authenticated using (public.hz_can_view(tile));
create policy hz_items_insert on public.hz_items for insert to authenticated with check (public.hz_can_edit(tile));
create policy hz_items_update on public.hz_items for update to authenticated using (public.hz_can_edit(tile)) with check (public.hz_can_edit(tile));
create policy hz_items_delete on public.hz_items for delete to authenticated using (public.hz_can_edit(tile));
create policy hz_push_subs_own on public.hz_push_subs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Push (VAPID-Schlüssel und Geheimnis von Florian HQ)
create function public.hz_push_targets(cat text, t text, ids uuid[], excl uuid) returns setof public.hz_push_subs
language sql stable security definer set search_path to 'public' as $$
  select s.* from public.hz_push_subs s join public.hz_members m on m.user_id = s.user_id
  where m.status = 'approved'
    and (t is null or m.role = 'admin' or coalesce(m.tiles->>t, 'none') <> 'none')
    and coalesce((s.prefs->>cat)::boolean, true)
    and (ids is null or s.user_id = any(ids))
    and (excl is null or s.user_id <> excl) $$;
create function public.hz_send(p jsonb) returns void language plpgsql security definer set search_path to 'public','fhq_private','extensions' as $$
declare sec text;
begin
  select hook_secret into sec from fhq_private.push_config where id = 1;
  if sec is null then return; end if;
  perform net.http_post(url := 'https://kdqtfbhwjqymfbaunkwg.supabase.co/functions/v1/hz-push',
    headers := jsonb_build_object('Content-Type','application/json','x-hook-secret', sec), body := p);
exception when others then null;
end $$;
create function public.hz_date(x text) returns date language plpgsql stable set search_path to 'public' as $$
begin
  if x ~ '^\d{4}-\d{2}-\d{2}$' then return x::date; end if;
  return null;
exception when others then return null;
end $$;
create function public.hz_num(x text) returns numeric language plpgsql immutable set search_path to 'public' as $$
begin return coalesce(nullif(x,'')::numeric, 0); exception when others then return 0; end $$;

create function public.hz_items_notify() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare wer text; lbl text;
begin
  if new.kind in ('config','standesamt','budgetcfg') or coalesce(new.data->>'vorlage','') = 'true' then return new; end if;
  -- nicht für jeden einzelnen Eintrag klingeln, wenn jemand gerade mehrere einträgt
  if exists (select 1 from public.hz_items x where x.tile = new.tile and x.created_by = new.created_by and x.id <> new.id and x.created_at > now() - interval '5 minutes') then return new; end if;
  select coalesce(nullif(name,''), split_part(email,'@',1)) into wer from public.hz_members where user_id = new.created_by;
  lbl := case new.tile when 'aufgaben' then 'Aufgaben' when 'standesamt' then 'Standesamt' when 'locations' then 'Locations' when 'gaeste' then 'Gäste'
    when 'essen' then 'Essen & Trinken' when 'budget' then 'Budget' when 'dienstleister' then 'Dienstleister' when 'ablauf' then 'Tagesablauf' when 'geschenke' then 'Geschenke' else 'Ideen' end;
  perform public.hz_send(jsonb_build_object('category','neu','tile',new.tile,'exclude',new.created_by,'title','Neu: ' || lbl,
    'body', coalesce(wer,'Jemand') || ' hat „' || coalesce(nullif(new.data->>'name',''), 'etwas') || '“ eingetragen','url','./#' || new.tile));
  return new;
exception when others then return new;
end $$;

create function public.hz_daily_reminders() returns void language plpgsql security definer set search_path to 'public' as $$
declare heute date := (now() at time zone 'Europe/Berlin')::date; h date; f2 date; n int; liste text; r record;
begin
  select public.hz_date(data->>'datum'), public.hz_date(data->>'feierdatum') into h, f2 from public.hz_items where kind = 'config';
  -- Aufgaben: in 7 Tagen, morgen, seit gestern überfällig – je eine Sammelmeldung
  for r in select f.d, f.titel from (values (heute + 7, 'In einer Woche fällig'), (heute + 1, 'Morgen fällig'), (heute - 1, 'Seit gestern überfällig')) f(d, titel) loop
    select count(*), string_agg(name, ', ' order by name) into n, liste from (
      select data->>'name' as name, coalesce(public.hz_date(data->>'datum'),
        case when (data->>'vor') ~ '^-?\d{1,4}$' then (case when data->>'basis' = 'frueh' then least(h, f2) when data->>'bereich' = 'Standesamt' then h else f2 end) - (data->>'vor')::int end) as due
      from public.hz_items where kind = 'aufgabe' and coalesce(data->>'erledigt','') <> 'true') q where due = r.d;
    if n > 0 then perform public.hz_send(jsonb_build_object('category','aufgaben','tile','aufgaben','title', r.titel, 'body', left(liste, 180), 'url','./#aufgaben')); end if;
  end loop;
  -- Zahlungen
  for r in select data, public.hz_date(data->>'faellig') as f from public.hz_items
    where kind = 'kosten' and public.hz_date(data->>'faellig') in (heute + 3, heute - 1)
      and (case when coalesce(data->>'ist','') <> '' then public.hz_num(data->>'ist') else public.hz_num(data->>'plan') end) > public.hz_num(data->>'bezahlt') loop
    perform public.hz_send(jsonb_build_object('category','zahlung','tile','budget','title', case when r.f > heute then 'Zahlung in 3 Tagen fällig' else 'Zahlung überfällig' end,
      'body', coalesce(r.data->>'name',''), 'url','./#budget'));
  end loop;
  -- Termine morgen: Besichtigungen, Dienstleister, Anmeldung beim Standesamt
  for r in select tile, kind, data from public.hz_items where kind in ('location','dienstleister','standesamt') and coalesce(data->>'status','') <> 'Raus' and public.hz_date(data->>'termin') = heute + 1 loop
    perform public.hz_send(jsonb_build_object('category','termin','tile',r.tile,
      'title', case r.kind when 'location' then 'Morgen Besichtigung' when 'standesamt' then 'Morgen Anmeldung beim Standesamt' else 'Morgen Termin' end,
      'body', coalesce(nullif(r.data->>'name',''), 'Standesamt') || coalesce(' · ' || nullif(r.data->>'terminzeit',''), ''), 'url','./#' || r.tile));
  end loop;
  if heute = (h - interval '6 months')::date and not exists (select 1 from public.hz_items where kind = 'standesamt' and data->>'status' in ('Angemeldet','Alles bestätigt')) then
    perform public.hz_send(jsonb_build_object('category','termin','tile','standesamt','title','Anmeldung ist jetzt möglich','body','Noch 6 Monate – ab jetzt könnt ihr die Eheschließung beim Standesamt anmelden.','url','./#standesamt'));
  end if;
  if h - heute in (100, 50, 30, 7, 1) then
    perform public.hz_send(jsonb_build_object('category','countdown','title', case when h - heute = 1 then 'Morgen ist es so weit!' else 'Noch ' || (h - heute) || ' Tage' end,'body','bis zum Standesamt','url','./'));
  end if;
  if f2 is distinct from h and f2 - heute in (100, 50, 30, 7, 1) then
    perform public.hz_send(jsonb_build_object('category','countdown','title', case when f2 - heute = 1 then 'Morgen ist es so weit!' else 'Noch ' || (f2 - heute) || ' Tage' end,'body','bis zur freien Trauung und Party','url','./'));
  end if;
end $$;

create trigger hz_members_bi before insert on public.hz_members for each row execute function public.hz_members_before_insert();
create trigger hz_members_keep_admin before update or delete on public.hz_members for each row execute function public.hz_members_keep_admin();
create trigger hz_items_stamp before insert or update on public.hz_items for each row execute function public.hz_items_stamp();
create trigger hz_items_notify after insert on public.hz_items for each row execute function public.hz_items_notify();

revoke all on function public.hz_level(text), public.hz_can_view(text), public.hz_can_edit(text), public.hz_is_admin(), public.hz_set_name(text) from public, anon;
grant execute on function public.hz_level(text), public.hz_can_view(text), public.hz_can_edit(text), public.hz_is_admin(), public.hz_set_name(text) to authenticated;
revoke all on function public.hz_members_before_insert(), public.hz_members_keep_admin(), public.hz_items_stamp(), public.hz_items_notify(), public.hz_daily_reminders(),
  public.hz_send(jsonb), public.hz_push_targets(text,text,uuid[],uuid), public.hz_date(text), public.hz_num(text) from public, anon, authenticated;
grant execute on function public.hz_push_targets(text,text,uuid[],uuid) to service_role;

alter publication supabase_realtime add table public.hz_items;
select cron.schedule('hz-daily', '19 17 * * *', 'select public.hz_daily_reminders()');

-- Gemeinsamer Anmelde-Trigger: nur der Wert 'hochzeit' kommt dazu
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(new.raw_user_meta_data->>'app','') in ('hehub','fwmaedels','stallwache','kleiderkammer','hydranten','hochzeit') then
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

-- v2: Änderungen feldweise zusammenführen (zwei Personen gleichzeitig), Art muss zur Kachel passen
create function public.hz_patch(p_id uuid, p jsonb) returns setof public.hz_items language sql security invoker set search_path to 'public' as $$
  update public.hz_items set data = data || p || case when p ? 'stimmen' then jsonb_build_object('stimmen', coalesce(data->'stimmen','{}'::jsonb) || (p->'stimmen')) else '{}'::jsonb end
  where id = p_id returning * $$;
revoke all on function public.hz_patch(uuid, jsonb) from public, anon;
grant execute on function public.hz_patch(uuid, jsonb) to authenticated;
alter table public.hz_items add constraint hz_items_art check ((tile, kind) in (
  ('start','config'),('budget','budgetcfg'),('budget','kosten'),('aufgaben','aufgabe'),('standesamt','standesamt'),('standesamt','unterlage'),
  ('locations','location'),('gaeste','gast'),('gaeste','tisch'),('essen','speise'),('dienstleister','dienstleister'),('ablauf','punkt'),('geschenke','geschenk'),('ideen','idee')));
