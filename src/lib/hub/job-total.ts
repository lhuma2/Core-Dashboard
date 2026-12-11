// The running total for a quote in the editor, for pricing a job on the phone: everything ticked so far, what the
// client pays, and (internal only) what the cleaner is paid and what's left. Never shown on the quote.
import { cash2, eAddsOn, eOnly, EOL_ADDK, eUnits, qMoney, Q_WINF, xAdds, type Quote } from './home-quotes'
import { RES_DEEP_PAY, resWindowsHours } from './price-calc'

/** Regular cleans: cleaner pay an hour, ex GST (same as the website's regular calculator). */
export const RES_REG_PAY = 45

export interface JobTotal {
  /** What the client pays for this job (first clean for a regular clean), incl GST. 0 when nothing is priced yet. */
  total: number
  /** "per clean" style suffix for the total. */
  per: string
  /** Each priced part: "Clean $690.00", "Internal windows $115.00". */
  parts: string[]
  /** Parts ticked but with no price yet. */
  unpriced: string[]
  /** Internal: cleaner hours, pay and profit ex GST, or '' when there's no pay rate for this kind of clean. */
  internal: string
}

const hoursOf = (v: string) => { const n = parseFloat(String(v || '')); return isFinite(n) && n > 0 ? n : 0 }

export function jobTotal(q: Quote): JobTotal {
  const parts: string[] = [], unpriced: string[] = []
  const add = (label: string, p: number) => { if (p > 0) parts.push(label + ' ' + cash2(p)); else unpriced.push(label) }
  if (q.ndis) {
    const p = qMoney(q.price)
    return { total: p, per: 'GST-free', parts: p > 0 ? ['NDIS deep clean ' + cash2(p)] : [], unpriced: [], internal: '' }
  }
  if (q.type === 'eol') {
    const only = eOnly(q)
    if (!only) add('Clean', qMoney(q.price))
    for (const a of eAddsOn(q)) add((EOL_ADDK[a.k]?.label || a.k) + (eUnits(a) ? ' (' + eUnits(a) + ')' : ''), qMoney(a.price))
    const total = (only ? 0 : qMoney(q.price)) + eAddsOn(q).reduce((t, a) => t + qMoney(a.price), 0)
    return { total, per: 'incl GST', parts, unpriced, internal: '' }
  }
  const clean = qMoney(q.price), oneoff = q.every === 'oneoff'
  add(oneoff ? 'Clean' : 'Each clean', clean)
  const win = q.windows.on ? qMoney(q.windows.price) : 0
  if (q.windows.on) add('Internal windows' + (oneoff ? '' : ' (' + Q_WINF[q.windows.freq || 'monthly'] + ')'), win)
  const car = q.type === 'deep' && q.carpet.on ? qMoney(q.carpet.price) : 0
  if (q.type === 'deep' && q.carpet.on) add('Carpet steam cleaning' + (+q.carpet.rooms > 0 ? ' (' + q.carpet.rooms + (q.carpet.rooms === '1' ? ' room' : ' rooms') + ')' : ''), car)
  let xs = 0
  for (const x of xAdds(q)) { const p = qMoney(x.price); xs += p; add((x.name || '').trim() || 'Add-on', p) }
  // A regular clean's windows can be charged less often than every clean; the first clean always has them.
  const total = clean + win + car + xs

  // Internal: the clean's hours at the cleaner's rate, plus internal windows' set hours. Other add-ons have no set hours.
  const hrs = hoursOf(q.hours)
  let internal = ''
  if (clean > 0 && hrs > 0) {
    const rate = q.type === 'deep' ? RES_DEEP_PAY : RES_REG_PAY
    const wHrs = q.windows.on && win > 0 ? resWindowsHours(+q.beds || 0) : 0
    const pay = hrs * rate + wHrs * RES_DEEP_PAY
    const profit = (clean + (wHrs ? win : 0)) / 1.1 - pay
    const other = car > 0 || xs > 0
    internal = 'Cleaner ' + Number((hrs + wHrs).toFixed(2)) + ' hrs = ' + cash2(pay) + ' · profit ' + cash2(profit) + ' ex GST'
      + (wHrs ? ' (clean + windows)' : '') + (other ? '. Other add-ons not counted.' : '')
  }
  return { total, per: oneoff ? 'incl GST' : win > 0 ? 'incl GST, first clean' : 'incl GST per clean', parts, unpriced, internal }
}
