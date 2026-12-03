-- =====================================================================
--  Florian HQ – v13: Kleidergrößen für Personen ohne App-Konto
--  (Reiter „Größen“ in der Kleiderverwaltung). Nur Gerätewart,
--  Kommandant und App-Master dürfen lesen und schreiben.
-- =====================================================================
create table if not exists public.clothing_sizes_ext (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 80),
  sizes      jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists clothing_sizes_ext_created_by_idx on public.clothing_sizes_ext(created_by);
alter table public.clothing_sizes_ext enable row level security;
drop policy if exists clothing_sizes_ext_gear on public.clothing_sizes_ext;
create policy clothing_sizes_ext_gear on public.clothing_sizes_ext for all to authenticated
  using (public.can_gear()) with check (public.can_gear());

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='clothing_sizes_ext') then
    alter publication supabase_realtime add table public.clothing_sizes_ext;
  end if;
end $$;
