import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/require-admin'
import { Back } from '@/components/hub/icons'
import { InvoiceList, type HubInvoice } from '@/components/hub/InvoiceList'
import { adminPhones, xeroLink } from '@/lib/hub/xero-invoices'

export const dynamic = 'force-dynamic'

const XERO_ERR: Record<string, string> = {
  access_denied: 'Xero wasn’t connected because access was declined.',
  state_mismatch: 'Xero wasn’t connected because the sign-in took too long or came back in another browser. Tap Connect Xero again.',
  not_signed_in: 'Xero wasn’t connected because you weren’t signed in to the hub. Sign in, then tap Connect Xero again.',
  not_configured: 'Xero can’t be connected yet: the Xero app keys aren’t set on the server (XERO_CLIENT_ID and XERO_CLIENT_SECRET).',
  token_exchange_failed: 'Xero didn’t accept the sign-in. Tap Connect Xero to try again.',
  no_tenant: 'Xero didn’t share an organisation. Tap Connect Xero and tick Core Cleaning QLD Pty Ltd.',
}

export default async function InvoicesPage({ searchParams }: { searchParams: { xero?: string; reason?: string; show?: string } }) {
  const no = await requireAdmin()
  if (no) return <><Link className="back" href="/hub"><Back /> Dashboard</Link><h1 className="greet">Invoices</h1><p className="err" role="alert">Only the admin login can open invoices.</p></>
  const db = createAdminClient() as any
  const [tokQ, rowsQ, phones] = await Promise.all([
    db.from('xero_tokens').select('tenant_name, updated_at').limit(1).maybeSingle(),
    db.from('job_invoices').select('id, kind, clean_date, contact, descr, amount, status, error, attempts, xero_id, xero_number, xero_status, drafted_at, sent_at, created_at')
      .order('clean_date', { ascending: false }).order('created_at', { ascending: false }).limit(400),
    adminPhones().catch(() => 0),
  ])
  const org: string | null = tokQ.data ? (tokQ.data.tenant_name || 'your Xero organisation') : null
  const rows: HubInvoice[] = ((rowsQ.data || []) as any[]).map(r => ({
    id: r.id, kind: r.kind, date: String(r.clean_date).slice(0, 10), contact: r.contact, descr: r.descr, amount: Number(r.amount) || 0,
    status: r.status, error: r.error, number: r.xero_number, xeroStatus: r.xero_status, link: r.xero_id ? xeroLink(r.xero_id) : null,
  }))
  const flash = searchParams.xero === 'connected' ? `Xero is connected${org ? ` to ${org}` : ''}. New finished cleans will go in as drafts.`
    : searchParams.xero === 'error' ? (XERO_ERR[searchParams.reason || ''] || 'Xero couldn’t be connected. Tap Connect Xero to try again.') : ''

  return (
    <>
      <Link className="back" href="/hub"><Back /> Dashboard</Link>
      <h1 className="greet">Invoices</h1>
      <p className="sub">When a clean is finished, its invoice goes into Xero as a draft for you to check and send.</p>
      {rowsQ.error
        ? <p className="err" role="alert">The invoices couldn’t load just now. Refresh the page to try again.</p>
        : <InvoiceList rows={rows} org={org} phones={phones} flash={flash} flashBad={searchParams.xero === 'error'}
            initial={searchParams.show === 'problems' ? 'problems' : searchParams.show === 'sent' ? 'sent' : 'tosend'} />}
    </>
  )
}
