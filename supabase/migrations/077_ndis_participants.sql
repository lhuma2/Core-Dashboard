-- 077: NDIS participants. A residential client with an `ndis` block is an NDIS participant: their agreement is an NDIS
-- service agreement (GST-free, by the hour at the NDIS price limit). Every key inside is optional; null = not NDIS.
-- Keys: number, dob, access, nominee, nomRel, nomPhone, nomEmail, managed (plan|self|ndia), pmName, pmEmail, pmPhone,
-- planStart, planEnd, scName, scOrg, scPhone, scEmail, hours, travel. Staff-only like the rest of homes (existing RLS).
alter table public.homes add column if not exists ndis jsonb;
alter table public.homes drop constraint if exists homes_ndis_object;
alter table public.homes add constraint homes_ndis_object check (ndis is null or (jsonb_typeof(ndis) = 'object' and pg_column_size(ndis) < 16000));
