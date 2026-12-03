'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { checkXeroNow, dropInvoice, retryInvoice, sendTestReminder } from '@/actions/hub-invoices'

export interface HubInvoice {
  id: string; kind: string; date: string; contact: string; descr: string; amount: number
  status: string; error: string | null; number: string | null; xeroStatus: string | null; link: string | null
}
type View = 'tosend' | 'problems' | 'done'

const KIND: Record<string, string> = { residential: 'Residential', eol: 'End of Lease', commercial: 'Commercial one-off' }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const day = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MON[m - 1]}` }
const money = (n: number) => '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const inView = (r: HubInvoice, v: View) => v === 'tosend' ? r.status === 'draft' : v === 'problems' ? ['queued', 'working', 'failed'].includes(r.status) : ['sent', 'gone', 'skipped'].includes(r.status)
const TAG: Record<string, [string, string]> = {
  draft: ['Draft in Xero', 'tag sent'], sent: ['Sent', 'tag wt'], gone: ['Deleted in Xero', 'tag draft'], skipped: ['Not invoiced', 'tag draft'],
  queued: ['Waiting', 'tag fu'], working: ['Making…', 'tag fu'], failed: ['Not made', 'tag warn'],
}

function b64(s: string): ArrayBuffer {
  const p = '='.repeat((4 - (s.length % 4)) % 4), raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'))
  const a = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i)
  return a.buffer
}

/** Turn on reminders on this phone: register the hub's service worker and save a push subscription. */
function PhoneReminders({ phones, setToast }: { phones: number; setToast: (s: string) => void }) {
  const router = useRouter()
  const [state, setState] = useState<'checking' | 'on' | 'off' | 'blocked' | 'homescreen' | 'unsupported'>('checking')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    (async () => {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
      const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || (navigator as any).standalone === true
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { setState(ios && !standalone ? 'homescreen' : 'unsupported'); return }
      if (Notification.permission === 'denied') { setState('blocked'); return }
      try {
        const reg = await navigator.serviceWorker.getRegistration('/')
        const sub = reg ? await reg.pushManager.getSubscription() : null
        setState(sub && Notification.permission === 'granted' ? 'on' : 'off')
      } catch { setState('off') }
    })()
  }, [])

  async function turnOn() {
    setBusy(true)
    try {
      const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
      if (!key) { setToast('Phone reminders aren’t set up on the server yet.'); return }
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { setState(perm === 'denied' ? 'blocked' : 'off'); setToast('Notifications weren’t allowed, so reminders are still off.'); return }
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
      await navigator.serviceWorker.ready
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) })
      const res = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub.toJSON()) })
      if (!res.ok) throw new Error('save')
      setState('on'); setToast('Reminders are on for this phone. Tap Send a test to see one.'); router.refresh()
    } catch {
      setToast('Reminders couldn’t be turned on. Check your signal and try again.')
    } finally { setBusy(false) }
  }
  async function test() {
    setBusy(true)
    try { const r = await sendTestReminder(); setToast(r.ok ? r.toast : r.error) } catch { setToast('Couldn’t reach the hub. Check your connection and try again.') } finally { setBusy(false) }
  }

  const where = phones ? `Reminders go to ${phones} device${phones === 1 ? '' : 's'}.` : 'No phone gets reminders yet, so they go to your email.'
  return (
    <section className="invset" aria-label="Phone reminders">
      <div className="invsethead"><strong>Phone reminder</strong><span className={state === 'on' ? 'tag wt' : 'tag draft'}>{state === 'on' ? 'On here' : state === 'checking' ? '…' : 'Off here'}</span></div>
      <p className="invnote">At 5 pm each day there are drafts to send, you get a notification with how many and the total. {where}</p>
      {state === 'homescreen' && <p className="invnote strong">On iPhone: in Safari tap Share, then Add to Home Screen. Open the hub from that icon, come back here and tap Turn on.</p>}
      {state === 'blocked' && <p className="invnote strong">Notifications are blocked for the hub on this device. Allow them in its settings (on iPhone: Settings, Notifications, Core Cleaning), then reload this page.</p>}
      {state === 'unsupported' && <p className="invnote">This browser can’t show notifications. Open the hub on your phone to turn them on.</p>}
      <div className="probacts">
        {state === 'off' && <button type="button" className="btn" disabled={busy} onClick={turnOn}>{busy ? 'Turning on…' : 'Turn on for this phone'}</button>}
        <button type="button" className="btn ghost" disabled={busy} onClick={test}>{busy && state !== 'off' ? 'Sending…' : 'Send a test'}</button>
      </div>
    </section>
  )
}

export function InvoiceList({ rows, org, phones, flash, flashBad, initial }: { rows: HubInvoice[]; org: string | null; phones: number; flash: string; flashBad: boolean; initial: View | 'sent' }) {
  const [view, setView] = useState<View>(initial === 'sent' ? 'done' : initial)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState(flashBad ? flash : '')
  const [toast, setToast] = useState(flashBad ? '' : flash)
  const [, start] = useTransition()
  const router = useRouter()
  const shown = rows.filter(r => inView(r, view))
  const n = (v: View) => rows.filter(r => inView(r, v)).length
  const toSend = rows.filter(r => r.status === 'draft').reduce((s, r) => s + r.amount, 0)

  function act(key: string, fn: () => Promise<{ ok: boolean; toast?: string; error?: string }>) {
    setError(''); setBusy(key)
    start(async () => {
      try {
        const r = await fn()
        if (r.ok) setToast(r.toast || 'Done.'); else setError(r.error || 'Couldn’t save that. Please try again.')
        router.refresh()
      } catch {
        setError('Couldn’t reach the hub. Check your connection and try again.')
      } finally { setBusy(null) }
    })
  }

  const empty = view === 'tosend' ? 'Nothing to send. Finished cleans show here once their draft is in Xero.'
    : view === 'problems' ? 'Nothing needs a look.' : 'Nothing sent yet.'
  return (
    <>
      <div className="invsets">
        <section className="invset" aria-label="Xero">
          <div className="invsethead"><strong>Xero</strong><span className={org ? 'tag wt' : 'tag warn'}>{org ? 'Connected' : 'Not connected'}</span></div>
          <p className="invnote">{org ? <>Drafts go into <strong>{org}</strong>. They’re never approved or emailed from the hub.</> : 'Connect Xero once, and pick Core Cleaning QLD Pty Ltd. Until then, finished cleans wait here.'}</p>
          <div className="probacts">
            <a className={org ? 'btn ghost' : 'btn'} href="/api/xero/connect">{org ? 'Reconnect' : 'Connect Xero'}</a>
            {org && <button type="button" className="btn ghost" disabled={!!busy} onClick={() => act('check', checkXeroNow)}>{busy === 'check' ? 'Checking…' : 'Check Xero now'}</button>}
          </div>
        </section>
        <PhoneReminders phones={phones} setToast={setToast} />
      </div>

      <div className="chips" role="group" aria-label="Show">
        {([['tosend', 'To send'], ['problems', 'Needs a look'], ['done', 'Done']] as const).map(([v, label]) => (
          <button key={v} type="button" className={view === v ? 'chip on' : 'chip'} aria-pressed={view === v} onClick={() => { setView(v); setError('') }}>
            {label} <span className="n">{n(v)}</span>
          </button>
        ))}
      </div>
      {view === 'tosend' && n('tosend') > 0 && <p className="invtotal">{n('tosend')} to send, {money(toSend)} in total. Open each in Xero, check it, then Approve and email.</p>}
      {error && <p className="err" role="alert">{error}</p>}
      <div className="problist invlist">
        {!shown.length && <p className="empty">{empty}</p>}
        {shown.map(r => {
          const [tag, cls] = TAG[r.status] || [r.status, 'tag draft']
          return (
            <article key={r.id} className={'probcard inv ' + r.status}>
              <div className="invhead"><strong>{r.contact}</strong><span className="invamt">{money(r.amount)}</span></div>
              <div className="probmeta">{KIND[r.kind] || r.kind} · clean on {day(r.date)}{r.number ? ` · ${r.number}` : ''} <span className={cls}>{tag}</span></div>
              {r.descr && <div className="invdesc">{r.descr}</div>}
              {r.error && r.status !== 'draft' && r.status !== 'sent' && <p className="inverr">{r.error}</p>}
              {(r.link || ['queued', 'failed'].includes(r.status)) && (
                <div className="probacts">
                  {r.link && <a className={r.status === 'draft' ? 'btn' : 'btn ghost'} href={r.link} target="_blank" rel="noopener noreferrer">Open in Xero</a>}
                  {['queued', 'failed'].includes(r.status) && <>
                    <button type="button" className="btn" disabled={!!busy} onClick={() => act(r.id, () => retryInvoice(r.id))}>{busy === r.id ? 'Making…' : 'Try again'}</button>
                    <button type="button" className="btn ghost" disabled={!!busy} onClick={() => act(r.id + 'x', () => dropInvoice(r.id))}>{busy === r.id + 'x' ? 'Saving…' : 'Take off list'}</button>
                  </>}
                </div>
              )}
            </article>
          )
        })}
      </div>
      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
          <button type="button" className="undo" onClick={() => setToast('')} aria-label="Dismiss">OK</button>
        </div>
      )}
    </>
  )
}
