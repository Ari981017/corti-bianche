-- 2026-12-01 – Il caseificio non vende al pubblico: vendono i negozi.
-- Da eseguire una volta nell'SQL editor di Supabase (progetto già esistente).
-- Si può rieseguire senza danni.

-- 1. Prezzi: il sito non li mostra più. La colonna resta (i dati non si perdono)
--    ma diventa facoltativa, così il pannello può creare prodotti senza prezzo.
alter table products alter column price drop not null;

-- 2. Negozi che vendono i formaggi (pagina "Dove trovarci")
create table if not exists stores (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  address text,
  town text not null check (length(trim(town)) > 0),
  is_visible boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);

alter table stores enable row level security;

drop policy if exists "public read visible stores" on stores;
create policy "public read visible stores" on stores for select using (is_visible = true);

drop policy if exists "admin all stores" on stores;
create policy "admin all stores" on stores
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
