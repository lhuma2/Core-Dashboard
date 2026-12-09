import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Lead, LeadStatus } from './prospecting'

export const LEAD_COLS = 'id, business_name, contact_name, phone, email, address, suburb, call_count, status, created_at, call_log'
const STATUSES: LeadStatus[] = ['new', 'called', 'follow_up', 'walkthrough', 'converted', 'not_interested']

export function toLead(r: any): Lead {
  const main = String(r.email || '').trim()
  const used = (Array.isArray(r.call_log) ? r.call_log : []).map((c: any) => String(c?.to || '').trim()).filter(Boolean) as string[]
  const emails: string[] = []
  for (const e of [main, ...used.slice().reverse()]) if (e && !emails.some(x => x.toLowerCase() === e.toLowerCase())) emails.push(e)
  const last = used[used.length - 1]
  // The saved email goes to the contact on file; any address logged with a name keeps the last name used with it.
  const contact = String(r.contact_name || '').trim()
  const names: Record<string, string> = {}
  for (const e of emails) names[e.toLowerCase()] = contact
  for (const c of Array.isArray(r.call_log) ? r.call_log : []) if (c?.to && typeof c.name === 'string') names[String(c.to).trim().toLowerCase()] = c.name
  return {
    emails, names, sendTo: (last && emails.find(x => x.toLowerCase() === last.toLowerCase())) || main,
    id: r.id, company: r.business_name || 'Unnamed business', name: r.contact_name || '', phone: String(r.phone || '').trim(),
    email: String(r.email || '').trim(), address: String(r.address || r.suburb || '').trim(), calls: Number(r.call_count) || 0,
    status: STATUSES.includes(r.status) ? r.status : 'new',
  }
}

/** Every lead, newest first. cold_leads has no RLS policies (server only), so the page checks staff first. */
export async function loadLeads(): Promise<Lead[] | null> {
  const db = createAdminClient() as any
  const { data, error } = await db.from('cold_leads').select(LEAD_COLS).order('created_at', { ascending: false }).order('business_name').limit(5000)
  if (error) return null
  return ((data || []) as any[]).map(toLead)
}
