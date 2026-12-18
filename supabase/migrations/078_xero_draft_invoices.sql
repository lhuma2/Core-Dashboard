-- ============================================================
-- 078_xero_draft_invoices.sql
-- Draft invoices in Xero when a clean is finished, and a daily phone reminder to send them.
--
-- * job_invoices   one row per finished clean that gets an invoice: Residential (regular and one-off), End of Lease,
--                  and commercial one-off cleans (one_offs). Regular commercial cleans are invoiced monthly, so they
--                  are left out until repeating invoices are built.
--                  `src` is the clean itself ('h:<home id>:<date>' or 'o:<one_off id>'), unique, so the same clean can
--                  never get a second invoice, whoever marks it done and however many times.
--                  status: queued (not in Xero yet) → working (being made) → draft (in Xero as a draft)
--                          → sent (approved or paid in Xero) | gone (deleted or voided in Xero)
--                          failed (Xero said no; tried again by the daily run and Try again) | skipped (nothing to bill).
--                  idem is the Idempotency-Key sent to Xero, so a retried request can't make a second draft there.
-- * xero_tokens    unchanged. The hub reconnects with write access to invoices and contacts.
--
-- Staff only (admin/manager), like the rest of the hub. Cleaners and clients never see it; the server writes with the
-- service key. Safe to re-run; additive only.
-- ============================================================

create table if not exists public.job_invoices (
  id           uuid primary key default gen_random_uuid(),
  src          text not null unique check (length(src) between 5 and 120),
  kind         text not null check (kind in ('residential','eol','commercial')),
  home_id      uuid references public.homes(id) on delete set null,
  client_id    uuid references public.clients(id) on delete set null,
  one_off_id   uuid,
  job_id       uuid references public.jobs(id) on delete set null,
  clean_date   date not null,
  contact      text not null check (length(contact) between 1 and 255),
  descr        text not null default '' check (length(descr) <= 4000),   -- short line for the hub list
  draft        jsonb not null check (jsonb_typeof(draft) = 'object' and pg_column_size(draft) < 32000),  -- what goes to Xero
  amount       numeric(10,2) not null default 0,          -- what the client pays, incl GST (GST-free for NDIS)
  windows      boolean not null default false,            -- a residential windows add-on line is on it
  status       text not null default 'queued' check (status in ('queued','working','draft','sent','failed','skipped','gone')),
  error        text check (error is null or length(error) <= 1000),
  attempts     smallint not null default 0,
  idem         text not null default gen_random_uuid()::text,
  claimed_at   timestamptz,
  xero_id      text,
  xero_number  text,
  xero_status  text,
  drafted_at   timestamptz,
  sent_at      timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists job_invoices_status_idx on public.job_invoices (status, clean_date);
create index if not exists job_invoices_home_idx on public.job_invoices (home_id, clean_date);
drop trigger if exists set_job_invoices_updated_at on public.job_invoices;
create trigger set_job_invoices_updated_at before update on public.job_invoices for each row execute procedure handle_updated_at();

alter table public.job_invoices enable row level security;
drop policy if exists staff_all on public.job_invoices;
create policy staff_all on public.job_invoices for all to authenticated
  using (public.app_user_role() in ('admin','manager')) with check (public.app_user_role() in ('admin','manager'));
