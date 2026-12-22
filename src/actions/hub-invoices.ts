'use server'
// Hub → Invoices buttons. Admin only (checked against the profile, not the user's own metadata).
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/require-admin'
import { pushInvoice, pushPending, queueMissed, reminderNow, sendReminder, syncFromXero } from '@/lib/hub/xero-invoices'
import { getXeroTokens } from '@/lib/xero'

type R = { ok: true; toast: string } | { ok: false; error: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const refresh = () => { revalidatePath('/hub/invoices'); revalidatePath('/hub') }

/** Try again: make this one in Xero now, whatever the daily retry count says. */
export async function retryInvoice(id: string): Promise<R> {
  const no = await requireAdmin(); if (no) return { ok: false, error: no }
  if (!UUID.test(String(id))) return { ok: false, error: 'That invoice couldn’t be found.' }
  const r = await pushInvoice(id, { force: true })
  refresh()
  if (r.ok) return { ok: true, toast: 'Draft made in Xero.' }
  if (r.status === 'working') return { ok: false, error: 'It’s being made right now. Give it a few seconds and refresh.' }
  return { ok: false, error: r.error || 'Xero didn’t take it. Try again in a minute.' }
}

/** Not needed (e.g. invoiced by hand): take it off the list. It's never made in Xero after this. */
export async function dropInvoice(id: string): Promise<R> {
  const no = await requireAdmin(); if (no) return { ok: false, error: no }
  if (!UUID.test(String(id))) return { ok: false, error: 'That invoice couldn’t be found.' }
  const db = createAdminClient() as any
  const { data, error } = await db.from('job_invoices').update({ status: 'skipped', error: 'Taken off the list by you.', claimed_at: null })
    .eq('id', id).in('status', ['queued', 'failed']).select('contact')
  if (error) return { ok: false, error: 'Couldn’t save that. Try again.' }
  refresh()
  if (!(data || []).length) return { ok: false, error: 'That one has already been made in Xero, so it can’t be taken off here. Delete it in Xero instead.' }
  return { ok: true, toast: `${data[0].contact} is off the list.` }
}

/** Check Xero now: catch missed cleans, make waiting drafts, and see which have been sent. */
export async function checkXeroNow(): Promise<R> {
  const no = await requireAdmin(); if (no) return { ok: false, error: no }
  if (!(await getXeroTokens())) return { ok: false, error: 'Xero isn’t connected yet. Tap Connect Xero first.' }
  await queueMissed()
  const made = await pushPending(25, true)
  const s = await syncFromXero()
  refresh()
  if (s.error) return { ok: false, error: s.error }
  const bits = [made.made ? `${made.made} draft${made.made === 1 ? '' : 's'} made` : '', s.changed ? `${s.changed} updated from Xero` : ''].filter(Boolean)
  return { ok: true, toast: bits.length ? bits.join(', ') + '.' : 'All up to date with Xero.' }
}

/** Send the reminder now, so Laith can see it arrive on the phone. */
export async function sendTestReminder(): Promise<R> {
  const no = await requireAdmin(); if (no) return { ok: false, error: no }
  const msg = (await reminderNow()) ?? { title: 'Phone reminders are on', body: 'Nothing to send right now. On days with draft invoices to send you’ll get a reminder at 5 pm.' }
  const how = await sendReminder(msg)
  if (how === 'push') return { ok: true, toast: 'Sent. It should pop up on your phone in a few seconds.' }
  if (how === 'email') return { ok: true, toast: 'No phone has reminders on yet, so it went to your email instead.' }
  return { ok: false, error: 'It couldn’t be sent. Try again in a minute.' }
}
