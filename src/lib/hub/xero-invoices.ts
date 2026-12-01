import 'server-only'
// Draft invoices in Xero for finished cleans (migration 078, table job_invoices).
// A finished clean is queued once (job_invoices.src is unique, so it can never be billed twice), then made in Xero as a
// DRAFT: never approved or emailed from here, Laith does that in Xero. Each request carries an Idempotency-Key, so a
// retry after a lost answer gets the same draft back instead of a second one.
// Covered: Residential regular and one-off cleans, End of Lease cleans, commercial one-off cleans. Regular commercial
// cleans are invoiced monthly (repeating invoices, not built yet), so they're left out.
import { waitUntil } from '@vercel/functions'
import { BRAND, appUrl } from '@/config/brand'
import { sendEmail } from '@/lib/email'
import { sendPushToUser } from '@/lib/push'
import { createAdminClient } from '@/lib/supabase/admin'
import { getXeroTokens, xeroFetch } from '@/lib/xero'
import { brisbaneToday } from '@/lib/hub/figures'
import { isoAdd } from '@/lib/hub/timetable'
import { ndisOf, hoursNum, travelNum, NDIS_ITEM, NDIS_ITEM_NAME } from '@/lib/hub/ndis'

/** Cleans before this day are never invoiced from the hub (they were invoiced by hand before this went live). */
export const INVOICES_FROM = '2026-12-02'
const SALES_ACCOUNT = () => (process.env.XERO_SALES_ACCOUNT || '200').trim()
const MAX_AUTO_TRIES = 8
const STALE_MIN = 10

export interface DraftLine { d: string; q: number; u: number; tax: 'OUTPUT' | 'EXEMPTOUTPUT' }
export interface Draft {
  contact: { name: string; email: string; phone: string; street: string; suburb: string; state: string; postcode: string }
  date: string; due: string; ref: string; amounts: 'Inclusive' | 'Exclusive'; lines: DraftLine[]
}
export interface InvRow {
  id: string; src: string; kind: string; home_id: string | null; client_id: string | null; clean_date: string; contact: string; descr: string
  draft: Draft; amount: number; status: string; error: string | null; attempts: number; idem: string; claimed_at: string | null
  xero_id: string | null; xero_number: string | null; xero_status: string | null; drafted_at: string | null; sent_at: string | null; created_at: string
}

const r2 = (v: number) => Math.round(v * 100) / 100
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function dayText(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MON[m - 1]} ${y}`
}
const addMonths = (iso: string, n: number) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, Math.min(d, 28))).toISOString().slice(0, 10) }
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const str = (v: any) => (v == null ? '' : String(v).trim())
/** Xero's link to open an invoice. */
export const xeroLink = (id: string) => `https://go.xero.com/AccountsReceivable/Edit.aspx?InvoiceID=${encodeURIComponent(id)}`

// ── what to bill ─────────────────────────────────────────────
const FREQ: Record<string, string> = { weekly: 'weekly', fortnightly: 'fortnightly', monthly: 'monthly' }

/** Is the residential windows add-on charged on this clean? Every clean; or the first invoiced clean of the month /
 *  of 3 months / ever. `prior` = earlier invoice dates for this home that had the windows line. */
export function windowsDue(freq: string | null, kind: string, iso: string, prior: string[]): boolean {
  if (kind === 'oneoff') return true
  const f = freq || 'monthly'
  if (f === 'each') return true
  const before = prior.filter(d => d < iso)
  if (f === 'once') return before.length === 0
  if (f === 'quarterly') return !before.some(d => d > addMonths(iso, -3))
  return !before.some(d => d.slice(0, 7) === iso.slice(0, 7))
}

/** The invoice for a home's clean on `iso` (Residential or End of Lease). Prices on the card include GST; NDIS is GST-free. */
export function homeDraft(h: any, iso: string, windows: boolean): { draft: Draft; descr: string; amount: number } {
  const eol = h.division === 'eol', one = h.kind === 'oneoff'
  const nd = !eol ? ndisOf(h.ndis) : null
  const place = [str(h.street), [str(h.suburb), str(h.state) || 'QLD', str(h.postcode)].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const what = eol ? 'End of lease clean' : one ? 'One-off deep clean' : `Regular clean (${FREQ[h.every] || 'recurring'})`
  const price = r2(Number(h.price) || 0)
  const lines: DraftLine[] = []
  if (nd) {
    const hrs = hoursNum(nd), tr = travelNum(nd)
    const time = [hrs ? `${hrs} hour${hrs === 1 ? '' : 's'}` : '', tr ? `${tr} min travel` : ''].filter(Boolean).join(' + ')
    lines.push({ d: clip(`${NDIS_ITEM} ${NDIS_ITEM_NAME}${time ? ` (${time})` : ''}, ${dayText(iso)}${place ? `, ${place}` : ''}`, 4000), q: 1, u: price, tax: 'EXEMPTOUTPUT' })
  } else {
    lines.push({ d: clip(`${what}, ${dayText(iso)}${place ? `, ${place}` : ''}`, 4000), q: 1, u: price, tax: 'OUTPUT' })
  }
  const win = r2(Number(h.windows_price) || 0)
  if (!eol && !nd && windows && win > 0) lines.push({ d: `Internal windows add-on, ${dayText(iso)}`, q: 1, u: win, tax: 'OUTPUT' })
  // NDIS plan-managed: the plan manager gets the invoice; the participant and NDIS number go on the reference
  const pm = nd && nd.managed === 'plan' && nd.pmEmail ? nd.pmEmail : ''
  const ref = nd ? clip(['NDIS', nd.number ? `#${nd.number}` : '', h.name].filter(Boolean).join(' '), 255) : clip(`${eol ? 'End of lease' : 'Clean'} ${dayText(iso)}`, 255)
  const draft: Draft = {
    contact: { name: clip(str(h.name) || 'Client', 255), email: pm || str(h.email), phone: str(h.phone), street: str(h.street), suburb: str(h.suburb), state: str(h.state) || 'QLD', postcode: str(h.postcode) },
    // same-day payment for homes (agreement clause 5); NDIS 7 days
    date: iso, due: nd ? isoAdd(iso, 7) : iso, ref, amounts: 'Inclusive', lines,
  }
  const amount = r2(lines.reduce((s, l) => s + l.q * l.u, 0))
  return { draft, descr: lines.map(l => l.d.split(',')[0]).join(' + '), amount }
}

/** A commercial one-off clean (one_offs row; price ex GST), due in 14 days like the commercial terms. */
export function oneOffDraft(c: any, site: any, o: any): { draft: Draft; descr: string; amount: number } {
  const iso = String(o.clean_date).slice(0, 10)
  const at = site?.address ? site : c
  const place = [str(at?.address), [str(at?.suburb), str(at?.state) || 'QLD', str(at?.postcode)].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const note = str(o.note) && str(o.note) !== 'One-off clean' ? ` (${str(o.note)})` : ''
  const label = (o.request_id ? 'Extra clean' : 'One-off clean') + (site?.site_name ? `, ${str(site.site_name)}` : '')
  const price = r2(Number(o.price) || 0)
  const lines: DraftLine[] = [{ d: clip(`${label}${note}, ${dayText(iso)}${place ? `, ${place}` : ''}`, 4000), q: 1, u: price, tax: 'OUTPUT' }]
  const draft: Draft = {
    contact: { name: clip(str(c.business_name) || 'Client', 255), email: str(c.contact_email), phone: str(c.contact_phone), street: str(c.address), suburb: str(c.suburb), state: str(c.state) || 'QLD', postcode: str(c.postcode) },
    date: iso, due: isoAdd(iso, 14), ref: clip(`${label} ${dayText(iso)}`, 255), amounts: 'Exclusive', lines,
  }
  return { draft, descr: label, amount: r2(price * 1.1) }
}

// ── queueing ─────────────────────────────────────────────────
type Db = any
async function insertOnce(db: Db, row: Record<string, any>): Promise<string | null> {
  const ins = await db.from('job_invoices').insert(row).select('id').maybeSingle()
  if (ins.data?.id) return ins.data.id
  if (ins.error && ins.error.code !== '23505') { console.error('[invoices] queue failed', ins.error.message); return null }
  return null // already queued: never twice
}

/** Queue the invoice for a home's clean on `iso`. Returns the new row id, or null if it was already queued or isn't billed. */
export async function queueHomeClean(homeId: string, iso: string, jobId: string | null = null): Promise<string | null> {
  if (iso < INVOICES_FROM) return null
  const db = createAdminClient() as Db
  const src = `h:${homeId}:${iso}`
  const have = await db.from('job_invoices').select('id').eq('src', src).maybeSingle()
  if (have.data) return null
  const hq = await db.from('homes').select('id, division, name, phone, email, street, suburb, state, postcode, kind, every, price, windows_price, windows_freq, ndis').eq('id', homeId).maybeSingle()
  const h = hq.data
  if (!h) return null
  let windows = false
  if (h.division !== 'eol' && Number(h.windows_price) > 0 && !ndisOf(h.ndis)) {
    const pq = await db.from('job_invoices').select('clean_date').eq('home_id', homeId).eq('windows', true)
    windows = windowsDue(h.windows_freq, h.kind, iso, ((pq.data || []) as any[]).map(r => String(r.clean_date).slice(0, 10)))
  }
  const { draft, descr, amount } = homeDraft(h, iso, windows)
  const row: Record<string, any> = {
    src, kind: h.division === 'eol' ? 'eol' : 'residential', home_id: homeId, job_id: jobId, clean_date: iso, contact: draft.contact.name,
    descr, draft, amount, windows: windows && draft.lines.length > 1,
  }
  if (!(amount > 0)) Object.assign(row, { status: 'skipped', error: 'There’s no price on their card, so no invoice was made.' })
  return insertOnce(db, row)
}

/** Queue the invoice for a commercial clean on `iso`, only if it's a one-off (one_offs). Regular cleans are monthly. */
export async function queueServiceClean(serviceId: string, iso: string, jobId: string | null = null): Promise<string | null> {
  if (iso < INVOICES_FROM) return null
  const db = createAdminClient() as Db
  const oq = await db.from('one_offs').select('id, client_id, service_id, request_id, clean_date, price, note').eq('service_id', serviceId).eq('clean_date', iso).maybeSingle()
  const o = oq.data
  if (!o) return null
  const src = `o:${o.id}`
  const have = await db.from('job_invoices').select('id').eq('src', src).maybeSingle()
  if (have.data) return null
  const [cq, sq] = await Promise.all([
    db.from('clients').select('id, business_name, contact_email, contact_phone, address, suburb, state, postcode').eq('id', o.client_id).maybeSingle(),
    db.from('client_services').select('site_id').eq('id', serviceId).maybeSingle(),
  ])
  if (!cq.data) return null
  const site = sq.data?.site_id ? (await db.from('client_sites').select('site_name, address, suburb, state, postcode').eq('id', sq.data.site_id).maybeSingle()).data : null
  const { draft, descr, amount } = oneOffDraft(cq.data, site, o)
  const row: Record<string, any> = { src, kind: 'commercial', client_id: o.client_id, one_off_id: o.id, job_id: jobId, clean_date: iso, contact: draft.contact.name, descr, draft, amount }
  if (!(amount > 0)) Object.assign(row, { status: 'skipped', error: 'This one-off has no price, so no invoice was made.' })
  return insertOnce(db, row)
}

// ── Xero ─────────────────────────────────────────────────────
class XeroErr extends Error { constructor(msg: string, public definite: boolean) { super(msg) } }

async function xeroError(res: Response): Promise<string> {
  const t = await res.text().catch(() => '')
  try {
    const j = JSON.parse(t)
    const v = (j.Elements || []).flatMap((e: any) => (e.ValidationErrors || []).map((x: any) => x.Message)).filter(Boolean)
    if (v.length) return Array.from(new Set(v)).join(' ')
    return j.Message || j.Detail || j.Title || `Xero answered ${res.status}.`
  } catch { return `Xero answered ${res.status}.` }
}
async function call(path: string, init: RequestInit = {}): Promise<any> {
  let res: Response
  try {
    res = await xeroFetch(path, { ...init, signal: AbortSignal.timeout(20000) })
  } catch (e: any) {
    if (/not connected/i.test(String(e?.message))) throw new XeroErr('Xero isn’t connected. Connect it on the Invoices page.', false)
    throw new XeroErr('Couldn’t reach Xero just now.', false)
  }
  if (res.ok) return res.json()
  if (res.status === 401 || res.status === 403) throw new XeroErr('Xero needs reconnecting (it said no access). Tap Connect Xero on the Invoices page.', false)
  if (res.status === 429 || res.status >= 500) throw new XeroErr(`Xero was busy (${res.status}). It’ll try again.`, false)
  throw new XeroErr(await xeroError(res), true)
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
async function contactId(c: Draft['contact'], key: string): Promise<string> {
  const find = async () => {
    const j = await call(`/Contacts?searchTerm=${encodeURIComponent(c.name)}&summaryOnly=true`)
    const list: any[] = (j.Contacts || []).filter((x: any) => norm(x.Name || '') === norm(c.name))
    return (list.find(x => x.ContactStatus === 'ACTIVE') || list[0])?.ContactID as string | undefined
  }
  const got = await find()
  if (got) return got
  const body: any = { Name: c.name }
  if (c.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) body.EmailAddress = c.email
  if (c.phone) body.Phones = [{ PhoneType: 'MOBILE', PhoneNumber: c.phone.slice(0, 50) }]
  if (c.street || c.suburb) body.Addresses = [{ AddressType: 'STREET', AddressLine1: c.street.slice(0, 500), City: c.suburb.slice(0, 255), Region: c.state.slice(0, 255), PostalCode: c.postcode.slice(0, 50), Country: 'Australia' }]
  try {
    const j = await call('/Contacts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'c-' + key }, body: JSON.stringify({ Contacts: [body] }) })
    const id = j.Contacts?.[0]?.ContactID
    if (id) return id
  } catch (e) {
    const again = await find().catch(() => undefined) // made at the same moment by another invoice
    if (again) return again
    throw e
  }
  throw new XeroErr('Xero didn’t return the new contact.', false)
}

/** Make one queued invoice in Xero as a draft. Safe to call from anywhere, any number of times. */
export async function pushInvoice(id: string, opts: { force?: boolean } = {}): Promise<{ ok: boolean; status: string; error?: string }> {
  const db = createAdminClient() as Db
  const { data: r } = await db.from('job_invoices').select('*').eq('id', id).maybeSingle()
  if (!r) return { ok: false, status: 'missing', error: 'That invoice isn’t in the hub any more.' }
  const stale = r.status === 'working' && (!r.claimed_at || Date.now() - new Date(r.claimed_at).getTime() > STALE_MIN * 60000)
  if (!(r.status === 'queued' || r.status === 'failed' || stale)) return { ok: r.status === 'draft' || r.status === 'sent', status: r.status }
  if (r.xero_id) { // made already; only the save afterwards was lost
    await db.from('job_invoices').update({ status: 'draft', error: null }).eq('id', id)
    return { ok: true, status: 'draft' }
  }
  if (!opts.force && r.status === 'failed' && r.attempts >= MAX_AUTO_TRIES) return { ok: false, status: 'failed', error: r.error }
  // claim it, so the cleaner's tap and the daily run can't both send it
  const claim = await db.from('job_invoices').update({ status: 'working', claimed_at: new Date().toISOString(), attempts: (r.attempts || 0) + 1 })
    .eq('id', id).eq('status', r.status).eq('attempts', r.attempts || 0).select('id')
  if (claim.error || !(claim.data || []).length) return { ok: false, status: 'working' }

  const d: Draft = r.draft
  try {
    if (!(await getXeroTokens())) throw new XeroErr('Xero isn’t connected. Connect it on the Invoices page.', false)
    const cid = await contactId(d.contact, r.idem)
    const inv = {
      Type: 'ACCREC', Contact: { ContactID: cid }, Date: d.date, DueDate: d.due, Reference: d.ref, LineAmountTypes: d.amounts, Status: 'DRAFT',
      LineItems: d.lines.map(l => ({ Description: l.d, Quantity: l.q, UnitAmount: l.u, AccountCode: SALES_ACCOUNT(), TaxType: l.tax })),
    }
    const j = await call('/Invoices', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': r.idem }, body: JSON.stringify({ Invoices: [inv] }) })
    const x = j.Invoices?.[0]
    if (!x?.InvoiceID) throw new XeroErr('Xero didn’t return the invoice.', false)
    const st = mapStatus(x.Status)
    await db.from('job_invoices').update({
      status: st, xero_id: x.InvoiceID, xero_number: x.InvoiceNumber || null, xero_status: x.Status || null, error: null,
      drafted_at: new Date().toISOString(), sent_at: st === 'sent' ? new Date().toISOString() : null,
    }).eq('id', id)
    return { ok: true, status: st }
  } catch (e: any) {
    const msg = String(e?.message || 'Something went wrong.').slice(0, 1000)
    const definite = e instanceof XeroErr && e.definite
    // nothing was made on a definite "no", so the next try gets a fresh key; otherwise keep it (Xero may have made it)
    // waiting for Xero to be (re)connected doesn't use up a try
    const notOn = /isn’t connected|needs reconnecting/.test(msg)
    await db.from('job_invoices').update({ status: 'failed', error: msg, claimed_at: null, ...(notOn ? { attempts: r.attempts || 0 } : {}), ...(definite ? { idem: crypto.randomUUID() } : {}) }).eq('id', id)
    return { ok: false, status: 'failed', error: msg }
  }
}

function mapStatus(s: string | undefined): 'draft' | 'sent' | 'gone' {
  if (s === 'AUTHORISED' || s === 'PAID') return 'sent'
  if (s === 'DELETED' || s === 'VOIDED') return 'gone'
  return 'draft' // DRAFT, SUBMITTED (awaiting approval)
}

/** Ask Xero which drafts have since been approved/sent, deleted or voided. */
export async function syncFromXero(): Promise<{ checked: number; changed: number; error?: string }> {
  const db = createAdminClient() as Db
  const { data } = await db.from('job_invoices').select('id, xero_id, status').eq('status', 'draft').not('xero_id', 'is', null).limit(500)
  const rows: any[] = data || []
  let changed = 0
  try {
    for (let i = 0; i < rows.length; i += 40) {
      const part = rows.slice(i, i + 40)
      const j = await call(`/Invoices?IDs=${part.map(r => encodeURIComponent(r.xero_id)).join(',')}&summaryOnly=true`)
      const by = new Map<string, any>(((j.Invoices || []) as any[]).map(x => [String(x.InvoiceID).toLowerCase(), x]))
      for (const r of part) {
        const x = by.get(String(r.xero_id).toLowerCase())
        if (!x) continue
        const st = mapStatus(x.Status)
        const upd: any = { xero_status: x.Status || null, xero_number: x.InvoiceNumber || null }
        if (st !== r.status) { upd.status = st; changed++; if (st === 'sent') upd.sent_at = new Date().toISOString() }
        await db.from('job_invoices').update(upd).eq('id', r.id)
      }
    }
  } catch (e: any) { return { checked: rows.length, changed, error: String(e?.message || e) } }
  return { checked: rows.length, changed }
}

/** Catch any finished clean that wasn't queued (e.g. the tap lost signal part-way), from the last week. */
export async function queueMissed(): Promise<number> {
  const db = createAdminClient() as Db
  const today = brisbaneToday()
  const from = [isoAdd(today, -7), INVOICES_FROM].sort()[1]
  let n = 0
  const jq = await db.from('jobs').select('id, home_id, service_id, clean_date').eq('status', 'done').gte('clean_date', from).limit(1000)
  for (const j of (jq.data || []) as any[]) {
    const iso = String(j.clean_date).slice(0, 10)
    const made = j.home_id ? await queueHomeClean(j.home_id, iso, j.id) : j.service_id ? await queueServiceClean(j.service_id, iso, j.id) : null
    if (made) n++
  }
  // one-off homes Laith marked done himself (there may be no job row)
  const hq = await db.from('homes').select('id, first_clean').eq('kind', 'oneoff').eq('done', true).gte('first_clean', from).lte('first_clean', today).limit(500)
  for (const h of (hq.data || []) as any[]) if (await queueHomeClean(h.id, String(h.first_clean).slice(0, 10))) n++
  return n
}

/** Everything still to do: queued, failed (under the retry cap) and stuck ones. */
export async function pushPending(limit = 25, force = false): Promise<{ tried: number; made: number }> {
  const db = createAdminClient() as Db
  const { data } = await db.from('job_invoices').select('id, status, attempts').in('status', ['queued', 'failed', 'working']).order('created_at').limit(200)
  const list = ((data || []) as any[]).filter(r => force || r.status !== 'failed' || r.attempts < MAX_AUTO_TRIES).slice(0, limit)
  let made = 0
  for (const r of list) if ((await pushInvoice(r.id, { force })).ok) made++
  return { tried: list.length, made }
}

/** Called the moment a clean is finished: queues it (fast, in the hub's own database), then makes the Xero draft in
 *  the background so the cleaner isn't kept waiting on Xero. Never throws; the daily run catches anything missed. */
export async function invoiceFinished(src: { homeId?: string | null; serviceId?: string | null; iso: string; jobId?: string | null }): Promise<boolean> {
  try {
    const id = src.homeId ? await queueHomeClean(src.homeId, src.iso, src.jobId ?? null)
      : src.serviceId ? await queueServiceClean(src.serviceId, src.iso, src.jobId ?? null) : null
    if (id) waitUntil(pushInvoice(id).catch(e => console.error('[invoices] push', e)))
    return !!id
  } catch (e) {
    console.error('[invoices] finished clean', e)
    return false
  }
}

// ── the phone reminder ───────────────────────────────────────
const money = (n: number) => '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const names = (a: string[]) => { const u = Array.from(new Set(a)); return u.length <= 3 ? u.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${u.slice(0, 2).join(', ')} and ${u.length - 2} more` }

/** The reminder's words, or null when there's nothing to send. */
export function reminderText(drafts: { contact: string; amount: number }[], stuck: { contact: string }[]): { title: string; body: string } | null {
  if (!drafts.length && !stuck.length) return null
  const total = drafts.reduce((s, d) => s + (Number(d.amount) || 0), 0)
  const title = drafts.length
    ? `${drafts.length} invoice${drafts.length === 1 ? '' : 's'} to send (${money(total)})`
    : `${stuck.length} invoice${stuck.length === 1 ? '' : 's'} couldn’t be made`
  const parts: string[] = []
  if (drafts.length) parts.push(`Drafts in Xero for ${names(drafts.map(d => d.contact))}.`)
  if (drafts.length && stuck.length) parts.push(`${stuck.length} more couldn’t be made in Xero.`)
  if (!drafts.length) parts.push(`For ${names(stuck.map(d => d.contact))}.`)
  parts.push('Tap to check and send.')
  return { title, body: parts.join(' ') }
}

/** What the reminder would say right now, from the hub's own list. */
export async function reminderNow(): Promise<{ title: string; body: string } | null> {
  const db = createAdminClient() as Db
  const { data } = await db.from('job_invoices').select('contact, amount, status').in('status', ['draft', 'queued', 'failed', 'working']).limit(1000)
  const rows: any[] = data || []
  return reminderText(rows.filter(r => r.status === 'draft'), rows.filter(r => r.status !== 'draft'))
}

/** Phones that will get the reminder: push subscriptions of admin profiles. */
export async function adminPhones(): Promise<number> {
  const db = createAdminClient() as Db
  const { data: ad } = await db.from('profiles').select('user_id').eq('role', 'admin')
  const ids = ((ad || []) as any[]).map(a => a.user_id).filter(Boolean)
  if (!ids.length) return 0
  const { count } = await db.from('push_subscriptions').select('endpoint', { count: 'exact', head: true }).in('user_id', ids)
  return count || 0
}

/** Send the reminder to Laith's phone (push). If no phone has reminders on, email admin@ instead so it isn't lost. */
export async function sendReminder(msg: { title: string; body: string }): Promise<'push' | 'email' | 'none'> {
  const url = '/hub/invoices'
  const db = createAdminClient() as Db
  if (await adminPhones()) {
    const { data: ad } = await db.from('profiles').select('user_id').eq('role', 'admin')
    await Promise.allSettled(((ad || []) as any[]).filter(a => a.user_id).map(a => sendPushToUser(a.user_id, { ...msg, url })))
    return 'push'
  }
  const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  const r = await sendEmail(BRAND.email, msg.title, `<p>${esc(msg.body.replace(' Tap to check and send.', ''))}</p><p><a href="${appUrl()}${url}">Open Invoices in the hub</a> to check and send them.</p><p style="color:#5d6b65;font-size:13px">Tip: turn on phone reminders on that page to get this as a notification instead.</p>`).catch(() => ({ success: false }))
  return r.success ? 'email' : 'none'
}
