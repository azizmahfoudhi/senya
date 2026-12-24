alter table public.yields
  add column if not exists date_iso date,
  add column if not exists quantite_vendue_kg numeric,
  add column if not exists prix_vente_unitaire numeric;

alter table public.yields
  drop constraint if exists yields_quantite_kg_check;

alter table public.yields
  add constraint yields_quantite_kg_check check (quantite_kg >= 0);

alter table public.yields
  drop constraint if exists yields_quantite_vendue_kg_check;

alter table public.yields
  add constraint yields_quantite_vendue_kg_check
  check (
    quantite_vendue_kg is null
    or (quantite_vendue_kg >= 0 and quantite_vendue_kg <= quantite_kg)
  );

alter table public.yields
  drop constraint if exists yields_rendement_huile_pct_check;

alter table public.yields
  add constraint yields_rendement_huile_pct_check
  check (rendement_huile_pct is null or rendement_huile_pct between 0 and 100);
