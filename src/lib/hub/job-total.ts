// The running total for a quote in the editor, for pricing a job on the phone: everything ticked so far, what the
// client pays, and (internal only) what the cleaner is paid and what's left. Never shown on the quote.
import { cash2, eAddsOn, eOnly, EOL_ADDK, eUnits, qMoney, Q_WINF, winAdhoc, xAdds, type Quote, type ResExtra } from './home-quotes'
import { eolBlindsHours, RES_DEEP_PAY, resWindowsHours } from './price-calc'

const hoursOf = (v: string) => { const n = parseFloat(String(v || '')); return isFinite(n) && n > 0 ? n : 0 }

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
  /** Internal: cleaner pay and profit ex GST, or '' when there's nothing priced with a pay rate yet. */
  internal: string
}

// ── What the cleaner is paid (set by Laith, 12 Dec 2026). All ex GST. ──
/** End of lease cleans: cleaner pay an hour. */
export const EOL_PAY = 50
/** Carpet steam cleaning: cleaner pay a room (deep clean and end of lease). */
export const CARPET_PAY_ROOM = 35
/** Oven clean and fridge interior: a flat 1 hr at $50 when no hours are typed. */
export const FLAT_ADDON_PAY = 50
/** End of lease wall cleaning: 10 minutes a wall, as the website prices it. */
export const EOL_WALL_HRS = 10 / 60
/** End of lease furnished property: +25% on the clean's hours, as the website prices it. */
export const EOL_FURNISHED_SHARE = 0.25
/** Your own add-ons charged by the hour (like a garage sweep out): the price an hour, incl GST, same as on-site extra work. */
export const EXTRA_HOURLY_PRICE = 66

/** The cleaner's pay for one of your own add-ons: its hours at $50, or a flat $50 for an oven or fridge. Null when unknown. */
export function extraPay(x: ResExtra): number | null {
  const h = hoursOf(x.hrs || '')
  if (h > 0) return h * RES_DEEP_PAY
  return /oven|fridge/i.test(x.name || '') ? FLAT_ADDON_PAY : null
}

export interface CleanerCost {
  /** Cleaner pay, ex GST. */
  pay: number
  /** Everything counted, ex GST, less the pay. */
  profit: number
  /** "Clean 9.5 hrs $475.00", "Carpet 3 rooms $105.00" */
  parts: string[]
  /** Priced add-ons with no cleaner pay set, so left out of both pay and profit. */
  skipped: string[]
}

const hrsOut = (h: number) => String(Number(h.toFixed(2)))
const rooms = (n: number, w: string) => n + ' ' + w + (n === 1 ? '' : 's')

/** What the cleaner is paid for this quote and what's left, ex GST. Null for NDIS, or until the clean (or an add-on) is priced. */
export function cleanerCost(q: Quote): CleanerCost | null {
  if (q.ndis) return null
  let pay = 0, income = 0
  const parts: string[] = [], skipped: string[] = []
  const count = (label: string, price: number, p: number | null) => {
    if (!(price > 0)) return
    if (p == null) { skipped.push(label); return }
    pay += p; income += price; parts.push(label + ' ' + cash2(p))
  }
  const hrs = hoursOf(q.hours)
  if (q.type === 'eol') {
    const only = eOnly(q), clean = only ? 0 : qMoney(q.price)
    if (clean > 0) count('Clean ' + hrsOut(hrs) + ' hrs', clean, hrs > 0 ? hrs * EOL_PAY : null)
    for (const a of eAddsOn(q)) {
      const n = +a.qty || 0, label = EOL_ADDK[a.k]?.label || a.k
      const p = a.k === 'carpet' ? (n > 0 ? n * CARPET_PAY_ROOM : null)
        : a.k === 'walls' ? (n > 0 ? n * EOL_WALL_HRS * EOL_PAY : null)
        : a.k === 'fridge' ? FLAT_ADDON_PAY
        : a.k === 'blinds' ? eolBlindsHours(+q.beds || 0) * EOL_PAY
        : a.k === 'furnished' ? (!only && hrs > 0 ? hrs * EOL_FURNISHED_SHARE * EOL_PAY : null)
        : null
      count(label + (a.k === 'carpet' || a.k === 'walls' ? ' ' + eUnits(a) : a.k === 'blinds' ? ' ' + hrsOut(eolBlindsHours(+q.beds || 0)) + ' hrs' : ''), qMoney(a.price), p)
    }
  } else {
    const clean = qMoney(q.price), rate = q.type === 'deep' ? RES_DEEP_PAY : RES_REG_PAY
    if (clean > 0) count('Clean ' + hrsOut(hrs) + ' hrs', clean, hrs > 0 ? hrs * rate : null)
    if (q.windows.on && !winAdhoc(q)) { const w = resWindowsHours(+q.beds || 0); count('Windows ' + hrsOut(w) + ' hrs', qMoney(q.windows.price), w * RES_DEEP_PAY) }
    if (q.type === 'deep' && q.carpet.on) { const n = +q.carpet.rooms || 0; count('Carpet ' + rooms(n, 'room'), qMoney(q.carpet.price), n > 0 ? n * CARPET_PAY_ROOM : null) }
    for (const x of xAdds(q)) { const h = hoursOf(x.hrs || ''); count(((x.name || '').trim() || 'Add-on') + (h > 0 ? ' ' + hrsOut(h) + ' hrs' : ''), qMoney(x.price), extraPay(x)) }
  }
  if (!parts.length) return null
  return { pay, profit: income / 1.1 - pay, parts, skipped }
}

/** One line for the editor bar and the quote page: "Cleaner $580.00 (Clean 9.5 hrs $475.00, ...) · profit $X ex GST". */
export function cleanerCostText(c: CleanerCost | null): string {
  if (!c) return ''
  return 'Cleaner ' + cash2(c.pay) + ' (' + c.parts.join(', ') + ') · profit ' + cash2(c.profit) + ' ex GST'
    + (c.skipped.length ? '. No cleaner pay set for ' + c.skipped.join(', ') + ', so not counted.' : '')
}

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
    return { total, per: 'incl GST', parts, unpriced, internal: cleanerCostText(cleanerCost(q)) }
  }
  const clean = qMoney(q.price), oneoff = q.every === 'oneoff'
  add(oneoff ? 'Clean' : 'Each clean', clean)
  // Ad hoc windows are priced on the quote but only charged when asked for, so they stay out of the total.
  const adhoc = winAdhoc(q), win = q.windows.on && !adhoc ? qMoney(q.windows.price) : 0
  if (q.windows.on) add('Internal windows' + (oneoff ? '' : adhoc ? ' (ad hoc, when asked)' : ' (' + Q_WINF[q.windows.freq || 'monthly'] + ')'), qMoney(q.windows.price))
  const car = q.type === 'deep' && q.carpet.on ? qMoney(q.carpet.price) : 0
  if (q.type === 'deep' && q.carpet.on) add('Carpet steam cleaning' + (+q.carpet.rooms > 0 ? ' (' + q.carpet.rooms + (q.carpet.rooms === '1' ? ' room' : ' rooms') + ')' : ''), car)
  let xs = 0
  for (const x of xAdds(q)) { const p = qMoney(x.price); xs += p; add((x.name || '').trim() || 'Add-on', p) }
  // A regular clean's windows can be charged less often than every clean; the first clean always has them.
  const total = clean + win + car + xs

  return { total, per: oneoff ? 'incl GST' : win > 0 ? 'incl GST, first clean' : 'incl GST per clean', parts, unpriced, internal: cleanerCostText(cleanerCost(q)) }
}
