-- Esegui UNA volta nello SQL Editor di Supabase (progetto evfuel), dopo il «Resume project».
-- Tabella minuscola che il workflow anti-pausa aggiorna 3 volte al giorno:
-- una scrittura vera sul database conta come attivita' per il piano gratuito.
create table if not exists public.keepalive (
  id integer primary key,
  ultimo timestamptz not null default now()
);
alter table public.keepalive enable row level security;

-- La chiave pubblica (anon) puo' solo scrivere/leggere questa tabella, nient'altro.
drop policy if exists "keepalive_anon_select" on public.keepalive;
drop policy if exists "keepalive_anon_insert" on public.keepalive;
drop policy if exists "keepalive_anon_update" on public.keepalive;
create policy "keepalive_anon_select" on public.keepalive for select to anon using (true);
create policy "keepalive_anon_insert" on public.keepalive for insert to anon with check (id = 1);
create policy "keepalive_anon_update" on public.keepalive for update to anon using (id = 1) with check (id = 1);
insert into public.keepalive (id) values (1) on conflict (id) do nothing;
