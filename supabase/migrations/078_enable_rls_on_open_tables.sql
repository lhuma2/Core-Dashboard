-- 078: Switch row level security back on for six tables where it was off.
-- Five already have their policies (016, 017), which weren't being enforced. xero_transactions has no policy on
-- purpose: nothing in the app reads it, so only the service key can. Applied to the live database on 2026-12-22.
-- Safe to re-run.
alter table public.invoices                  enable row level security;
alter table public.invoice_line_items        enable row level security;
alter table public.client_monthly_financials enable row level security;
alter table public.client_feedback           enable row level security;
alter table public.service_requests          enable row level security;
alter table public.xero_transactions         enable row level security;
