'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { sendQuote, markNdisQuoteSent } from '@/actions/hub-quotes'
import { setFlash } from '@/lib/hub/flash'
import type { QStatus } from '@/lib/hub/home-quotes'
import { useDiv } from '@/lib/hub/use-div'

// Above the quote preview: where it's up to, and Edit / Send / client view / PDF.
export function QuoteAdminBar({ id, code, status, email, statusText, statusCls, ndis = false }: { id: string; code: string; status: QStatus; email: string; statusText: string; statusCls: string; ndis?: boolean }) {
  const { base, div, name: divName, lower: divLower } = useDiv()
  const router = useRouter()
  const [err, setErr] = useState('')
  const [busy, start] = useTransition()
  const canEdit = status === 'draft' || status === 'changes' || status === 'sent'
  const canSend = (status === 'draft' || status === 'changes') && !ndis
  return (
    <div className="pdbar">
      <p className={statusCls}>{statusText}</p>
      <div className="sheetbtns">
        {canEdit && <Link className="btn log" href={`${base}/quotes/${id}/edit?from=view`}>Edit</Link>}
        {canSend && (
          <button type="button" className="btn call" disabled={busy} onClick={() => start(async () => {
            const r = await sendQuote(id, email)
            if (!r.ok) { setErr(r.error); return }
            setFlash(r.toast)
            router.push(base + '/quotes?show=sent')
            router.refresh()
          })}>{busy ? 'Sending…' : 'Send to client'}</button>
        )}
        {ndis && (status === 'draft' || status === 'changes') && (
          <button type="button" className="btn call" disabled={busy} onClick={() => start(async () => {
            setErr('')
            const r = await markNdisQuoteSent(id)
            if (!r.ok) { setErr(r.error); return }
            setFlash(r.toast)
            router.push(base + '/quotes?show=sent')
            router.refresh()
          })}>{busy ? 'Saving…' : 'Mark as sent'}</button>
        )}
        {status === 'sent' && !ndis && <a className="btn log" href={`/q/${code}`} target="_blank" rel="noreferrer">See what the client sees</a>}
        <button type="button" className="btn log" onClick={() => window.print()}>Download PDF</button>
      </div>
      {ndis && (status === 'draft' || status === 'changes') && <p className="fhint noprint">NDIS quote: use Download PDF and email it to the participant’s support coordinator, then tap Mark as sent. It isn’t sent from the hub.</p>}
      {err && <p className="ferr" role="alert">{err}</p>}
    </div>
  )
}
