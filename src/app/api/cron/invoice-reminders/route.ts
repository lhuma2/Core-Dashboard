import { NextResponse } from 'next/server'
import { pushPending, queueMissed, reminderNow, sendReminder, syncFromXero } from '@/lib/hub/xero-invoices'

// Vercel cron, daily at 5pm Brisbane (07:00 UTC):
// 1. queue any finished clean from the last week that has no invoice yet (lost signal, etc.),
// 2. make any drafts still waiting (or that Xero refused earlier, up to 8 tries),
// 3. ask Xero which drafts have since been approved/sent, deleted or voided,
// 4. remind Laith's phone about drafts still to send (and any that couldn't be made). Nothing to send = no reminder.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const queued = await queueMissed()
  const made = await pushPending()
  const synced = await syncFromXero()
  const msg = await reminderNow()
  const sentBy = msg ? await sendReminder(msg) : 'none'
  return NextResponse.json({ queued, made, synced, reminder: msg?.title ?? null, sentBy })
}
