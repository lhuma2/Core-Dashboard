import { createAdminClient } from '@/lib/supabase/admin'

// XERO_API_ORIGIN / XERO_IDENTITY_ORIGIN are only set for local tests (a stand-in Xero); production uses Xero itself.
const XERO_API_BASE = (process.env.XERO_API_ORIGIN || 'https://api.xero.com') + '/api.xro/2.0'
const XERO_TOKEN_URL = (process.env.XERO_IDENTITY_ORIGIN || 'https://identity.xero.com') + '/connect/token'
const TOKEN_REFRESH_BUFFER_SECONDS = 300 // 5 minutes

// ─── Types ────────────────────────────────────────────────────────────────────

export interface XeroTokenRow {
  id: string
  tenant_id: string
  tenant_name: string | null
  access_token: string
  refresh_token: string
  expires_at: string
  created_at: string
  updated_at: string
}

export interface XeroTokens {
  tenantId: string
  tenantName: string | null
  accessToken: string
  refreshToken: string
  expiresAt: Date
}

export interface XeroPLPeriod {
  label: string      // e.g. "Mar 2026"
  fromDate: string
  toDate: string
  revenue: number
  expenses: number
  cleanerCost: number
  netProfit: number
}

export interface XeroTransaction {
  id: string
  type: 'INCOME' | 'EXPENSE'
  contact: string
  description: string
  amount: number
  date: string | null
  dueDate: string | null
  status: string
  invoiceNumber: string
}

export interface XeroBankAccount {
  accountId: string
  name: string
  balance: number
  currencyCode: string
}

// ─── Token management ─────────────────────────────────────────────────────────

export async function getXeroTokens(): Promise<XeroTokens | null> {
  const supabase = createAdminClient()
  const { data, error } = await (supabase as any)
    .from('xero_tokens')
    .select('*')
    .single()

  if (error || !data) return null

  const row = data as XeroTokenRow
  const expiresAt = new Date(row.expires_at)
  const now = new Date()
  const secondsUntilExpiry = (expiresAt.getTime() - now.getTime()) / 1000

  if (secondsUntilExpiry < TOKEN_REFRESH_BUFFER_SECONDS) {
    return refreshXeroTokens(row)
  }

  return {
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    accessToken: row.access_token,
    refreshToken: row.refresh_token,
    expiresAt,
  }
}

async function refreshXeroTokens(row: XeroTokenRow): Promise<XeroTokens | null> {
  const clientId = process.env.XERO_CLIENT_ID!
  const clientSecret = process.env.XERO_CLIENT_SECRET!
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')

  try {
    const res = await fetch(XERO_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: row.refresh_token,
      }),
    })

    if (!res.ok) {
      console.error('Xero token refresh failed:', res.status, await res.text())
      return null
    }

    const tokenData = await res.json()
    const expiresAt = new Date(Date.now() + tokenData.expires_in * 1000)

    const supabase = createAdminClient()
    await (supabase as any)
      .from('xero_tokens')
      .update({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token ?? row.refresh_token,
        expires_at: expiresAt.toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)

    return {
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token ?? row.refresh_token,
      expiresAt,
    }
  } catch (err) {
    console.error('Xero token refresh error:', err)
    return null
  }
}

// ─── Authenticated fetch ───────────────────────────────────────────────────────

export async function xeroFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const tokens = await getXeroTokens()
  if (!tokens) throw new Error('Xero not connected — no valid tokens found')

  const url = path.startsWith('http') ? path : `${XERO_API_BASE}${path}`

  return fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${tokens.accessToken}`,
      'Xero-Tenant-Id': tokens.tenantId,
      'Accept': 'application/json',
      ...(options.headers ?? {}),
    },
  })
}

// ─── All transactions (invoices + bills) for approval review ──────────────────

export async function getXeroAllTransactions(): Promise<XeroTransaction[]> {
  const [incomeRes, expenseRes] = await Promise.all([
    xeroFetch('/Invoices?where=Type%3D%3D%22ACCREC%22&Statuses=AUTHORISED,PAID&order=Date+DESC&page=1'),
    xeroFetch('/Invoices?where=Type%3D%3D%22ACCPAY%22&Statuses=AUTHORISED,PAID&order=Date+DESC&page=1'),
  ])

  const [incomeJson, expenseJson] = await Promise.all([
    incomeRes.ok ? incomeRes.json() : { Invoices: [] },
    expenseRes.ok ? expenseRes.json() : { Invoices: [] },
  ])

  const income: XeroTransaction[] = (incomeJson.Invoices ?? []).map((inv: any) => ({
    id: inv.InvoiceID,
    type: 'INCOME' as const,
    contact: inv.Contact?.Name ?? 'Unknown',
    description: inv.Reference ?? inv.InvoiceNumber ?? '',
    amount: inv.Total ?? 0,
    date: inv.DateString ?? null,
    dueDate: inv.DueDateString ?? null,
    status: inv.Status ?? '',
    invoiceNumber: inv.InvoiceNumber ?? '',
  }))

  const expenses: XeroTransaction[] = (expenseJson.Invoices ?? []).map((inv: any) => ({
    id: inv.InvoiceID,
    type: 'EXPENSE' as const,
    contact: inv.Contact?.Name ?? 'Unknown',
    description: inv.Reference ?? inv.InvoiceNumber ?? '',
    amount: inv.Total ?? 0,
    date: inv.DateString ?? null,
    dueDate: inv.DueDateString ?? null,
    status: inv.Status ?? '',
    invoiceNumber: inv.InvoiceNumber ?? '',
  }))

  return [...income, ...expenses].sort((a, b) =>
    (b.date ?? '').localeCompare(a.date ?? '')
  )
}

// ─── P&L derived from approved transactions only ──────────────────────────────

export async function getApprovedPL(months = 3): Promise<XeroPLPeriod[]> {
  const supabase = createAdminClient()

  // Get all approved transaction IDs
  const { data: approved } = await (supabase as any)
    .from('xero_approved_transactions')
    .select('xero_id, type, amount, date')

  // Cleaner pay on one-off bond/residential jobs — these have no revenue of
  // their own (invoiced directly in Xero) but their cost should still reduce
  // the P&L. Only counts once the clean is actually completed (not just
  // scheduled), so a future job's cost doesn't drag down profit before it's
  // even happened. Excludes recurring templates (frequency set) — only actual
  // dated occurrences (one-off jobs and generated instances) carry a real date.
  const [{ data: bondJobs }, { data: residentialJobs }] = await Promise.all([
    (supabase as any).from('bond_jobs').select('clean_date, cleaner_cost').eq('status', 'completed').not('cleaner_cost', 'is', null),
    (supabase as any).from('residential_jobs').select('clean_date, cleaner_cost').is('frequency', null).eq('status', 'completed').not('cleaner_cost', 'is', null),
  ])
  const jobCosts = [...(bondJobs ?? []), ...(residentialJobs ?? [])]

  if ((!approved || approved.length === 0) && jobCosts.length === 0) return []

  // Build month buckets for the last N months
  const now = new Date()
  const periods: XeroPLPeriod[] = []

  for (let i = months - 1; i >= 0; i--) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const end   = new Date(now.getFullYear(), now.getMonth() - i + 1, 0)
    const label = start.toLocaleDateString('en-AU', { month: 'short', year: 'numeric' })

    const inPeriod = (approved ?? []).filter((t: any) => {
      if (!t.date) return false
      const d = new Date(t.date)
      return d >= start && d <= end
    })

    const revenue  = inPeriod.filter((t: any) => t.type === 'INCOME').reduce((s: number, t: any) => s + (t.amount ?? 0), 0)
    const expenses = inPeriod.filter((t: any) => t.type === 'EXPENSE').reduce((s: number, t: any) => s + (t.amount ?? 0), 0)

    const cleanerCost = jobCosts
      .filter((j: any) => {
        if (!j.clean_date) return false
        const d = new Date(j.clean_date)
        return d >= start && d <= end
      })
      .reduce((s: number, j: any) => s + (Number(j.cleaner_cost) || 0), 0)

    periods.push({
      label,
      fromDate: start.toISOString().split('T')[0],
      toDate:   end.toISOString().split('T')[0],
      revenue,
      expenses,
      cleanerCost,
      netProfit: revenue - expenses - cleanerCost,
    })
  }

  return periods
}

// ─── Bank summary ─────────────────────────────────────────────────────────────

export async function getXeroBankSummary(): Promise<XeroBankAccount[]> {
  const res = await xeroFetch('/Accounts?where=Type=="BANK"&includeArchived=false')
  if (!res.ok) throw new Error(`Xero accounts fetch failed: ${res.status}`)

  const json = await res.json()
  const accounts: any[] = json?.Accounts ?? []

  return accounts.map((acc: any) => ({
    accountId: acc.AccountID,
    name: acc.Name ?? 'Unknown Account',
    balance: acc.Balance ?? 0,
    currencyCode: acc.CurrencyCode ?? 'AUD',
  }))
}
