import { appUrl } from '@/config/brand'
import 'server-only'
import { headers } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { makeClientLogin } from './client-login'
import { AGR_COLS, PROP_COLS, agrOf, jobLines, jobName, ncFromProp, propOf, type Job, type SignDetails } from './proposals'

function siteUrl(): string {
  const h = headers()
  const host = h.get('x-forwarded-host') || h.get('host')
  if (host) return `${h.get('x-forwarded-proto') || 'https'}://${host}`
  return appUrl()
}

/**
 * "Set up as client" on an accepted proposal, after the new client is saved: links the proposal and its signed
 * agreement to the client, copies the proposal's scope onto the client (the cleaners' checklist), and makes their
 * client portal login from the details they signed with. Returns the extra words for the toast.
 */
export async function setUpFromProposal(db: any, propId: string, clientId: string, today: string): Promise<string> {
  const { data: p } = await db.from('proposals').select('id, ref, ptype, body, setup_client_id').eq('id', propId).maybeSingle()
  if (!p) return ''
  if (p.setup_client_id) return ` ${p.ref} was already set up as a client, so nothing else was linked.`
  await db.from('proposals').update({ setup_client_id: clientId, client_id: clientId }).eq('id', propId)
  const { data: aRow } = await db.from('agreements').select(AGR_COLS).eq('proposal_id', propId).maybeSingle()
  const a = aRow ? agrOf(aRow) : null
  // the scope they agreed to becomes the client's checklist (one line per task, under its heading)
  // (specialist and post-construction works: each service's lines, under its name and area)
  const jobs = (a?.snap?.prop?.jobs || (Array.isArray(p.body?.jobs) ? p.body.jobs : [])) as Job[]
  const sow = (p.ptype === 'spec'
    ? jobs.filter(j => j?.kind).map(j => ({ heading: jobName(j) + (j.area ? ': ' + j.area : ''), items: jobLines(j).map(text => ({ text })) }))
    : (a?.snap?.prop?.sow || (Array.isArray(p.body?.sow) ? p.body.sow : []))) as { heading: string; items: { text: string }[] }[]
  const scope = sow.flatMap(h => (h.items || []).map(it => ({ task: String(it.text || '').trim().slice(0, 300), area: String(h.heading || '').trim().slice(0, 120), frequency: 'visit' }))).filter(t => t.task)
  if (scope.length) await db.from('clients').update({ scope }).eq('id', clientId)
  if (!a) return ''
  await db.from('agreements').update({ client_id: clientId }).eq('id', a.id)
  await db.from('client_history').insert({ client_id: clientId, date: today, text: `Set up from proposal ${p.ref}. ${a.status === 'signed' ? 'Signed' : 'Unsigned'} agreement ${a.ref} linked.` })
  if (a.status !== 'signed' || !a.details) return ` ${a.ref} is linked. Their client portal login is made when they sign.`
  const lg = await makeClientLogin(clientId, a.details.name, a.details.email, siteUrl(), +today.slice(0, 4))
  if (lg.ok && lg.made) {
    await (createAdminClient() as any).from('agreements').update({ portal: { email: lg.email, first: lg.first, sentAt: today } }).eq('id', a.id)
    return lg.tested
      ? ` Their signed agreement ${a.ref} is linked, and their client portal login is made (${lg.email}, starter password ${lg.pw}). This is the test site, so no welcome email went out.`
      : ` Their signed agreement ${a.ref} is linked, and ${lg.first} gets a welcome email with their client portal login at ${lg.email}.`
  }
  if (lg.ok) return ` Their signed agreement ${a.ref} is linked. They already have a client portal login (${lg.email}).`
  return ` Their signed agreement ${a.ref} is linked, but the client portal login couldn’t be made` + (lg.error === 'taken' ? ` because ${a.details.email} already has a login for something else.` : ' just now.')
}

const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
/** The time a clean starts when they didn't pick one on the signing page, from when the proposal said it happens. */
const WHEN_START: Record<string, string> = { after: '18:00', early: '06:00', day: '09:00', weekend: '08:00' }

export type AutoSetUp = { ok: true; clientId: string; note: string } | { ok: false; why: 'not_new' | 'duplicate' | 'failed' }

/**
 * A commercial service agreement signed by someone who isn't a client yet: sets them up straight away, with what the
 * New client form would have been filled in with (the accepted proposal and what they signed), then links the
 * proposal and agreement, copies the scope across and makes their client portal login (setUpFromProposal).
 * No cleaner and a cleaner cost of $0 yet: Laith adds those on the client page. If anything fails part-way, the new
 * client is removed again and the manual Set up as client button still works.
 */
export async function autoSetUpSigned(db: any, proposalId: string, det: SignDetails, today: string): Promise<AutoSetUp> {
  const { data: row, error } = await db.from('proposals').select(PROP_COLS).eq('id', proposalId).maybeSingle()
  if (error || !row) return { ok: false, why: 'failed' }
  const p = propOf(row)
  if (p.ptype !== 'comm' || p.clientId || p.setupClientId) return { ok: false, why: 'not_new' }
  const nc = ncFromProp(p, det, today)
  const name = nc.biz.trim().replace(/\s+/g, ' ')
  const { data: all, error: cErr } = await db.from('clients').select('business_name')
  if (cErr) return { ok: false, why: 'failed' }
  if ((all || []).some((x: any) => String(x.business_name || '').trim().replace(/\s+/g, ' ').toLowerCase() === name.toLowerCase())) return { ok: false, why: 'duplicate' }

  const sv = nc.svcs[0]
  const first = sv.first || (det.start >= today ? det.start : today)
  const firstDay = WEEK[new Date(first + 'T00:00:00Z').getUTCDay()]
  let days = Object.keys(sv.days).filter(k => (sv.days as Record<string, boolean>)[k])
  // a fortnightly clean counts its weeks from the first clean, so that day has to be one of its days
  if (!days.length || (sv.every === 'fortnightly' && !days.includes(firstDay))) days = [firstDay]
  const start = sv.start || WHEN_START[p.when] || '18:00'

  const c = await db.from('clients').insert({
    business_name: name, contact_name: nc.contact || null, contact_phone: nc.phone || null, contact_email: nc.email || null,
    address: nc.street || null, suburb: nc.suburb || null, state: nc.state || 'QLD', postcode: nc.postcode || null, is_multi_site: false, status: 'active',
  }).select('id').single()
  if (c.error || !c.data) return { ok: false, why: 'failed' }
  const clientId: string = c.data.id
  const undo = async () => { await db.from('clients').delete().eq('id', clientId) }
  try {
    const site = await db.from('client_sites').insert({ client_id: clientId, site_name: name, address: nc.street || null, suburb: nc.suburb || null, state: nc.state || 'QLD', postcode: nc.postcode || null, sort_order: 0 }).select('id').single()
    if (site.error || !site.data) { await undo(); return { ok: false, why: 'failed' } }
    const svc = await db.from('client_services').insert({
      client_id: clientId, site_id: site.data.id, sort_order: 0, days, every: sv.every === 'fortnightly' ? 'fortnightly' : 'weekly',
      anchor: sv.every === 'fortnightly' ? first : null, first_clean: first, start_time: start, finish_time: null,
      price: Number(sv.price) || 0, cost: 0, access: (sv.access || '').trim().slice(0, 2000) || null,
    }).select('id').single()
    if (svc.error || !svc.data) { await undo(); return { ok: false, why: 'failed' } }
    const adds = (sv.extras || []).map((x: any) => ({ service_id: svc.data.id, name: (x.kind === 'Custom' ? x.custom : x.kind).trim().slice(0, 200), freq: x.freq, price: Number(x.price) || 0, cost: 0 })).filter((a: any) => a.name)
    if (adds.length) { const ad = await db.from('client_addons').insert(adds); if (ad.error) { await undo(); return { ok: false, why: 'failed' } } }
  } catch { await undo(); return { ok: false, why: 'failed' } }
  const note = await setUpFromProposal(db, proposalId, clientId, today)
  return { ok: true, clientId, note }
}
