-- =====================================================================
--  Florian HQ – Erweiterung v11: Kleiderkammer-Bestandsaufnahme
--  Merkt sich, welcher gescannte Code (QR, Data Matrix, Strichcode) zu
--  welchem Artikel/Größe gehört. Nur Gerätewart, Kommandant, App-Master.
-- =====================================================================
create table if not exists public.clothing_codes (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (length(code) between 1 and 200),
  item       text not null check (length(item) between 1 and 60),
  size       text not null default '' check (length(size) <= 20),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.clothing_codes enable row level security;
drop policy if exists clothing_codes_gear on public.clothing_codes;
create policy clothing_codes_gear on public.clothing_codes for all to authenticated
  using (public.can_gear()) with check (public.can_gear());

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='clothing_codes') then
    alter publication supabase_realtime add table public.clothing_codes;
  end if;
end $$;
