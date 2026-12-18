// Residential quotes: website requests become draft quotes that Laith checks, edits and sends.
// Ported from the mock-up (Main.dc.html v80: quoteFromRequest, residentialScope, residentialTermsGlance,
// qCheck, qSave, qTotalLine, the quote document). Wording is the mock-up's, word for word.
// Pure functions only: used by the editor (browser), the server actions and the website request route.

import type { QuoteRequest } from '@/lib/documents/quote-request'
import { brisbaneToday } from './figures'
import { ndisRateFor, NDIS_ITEM, NDIS_ITEM_NAME } from './ndis'
import { eolBlindsPrice, RES_OVEN_PRICE } from './price-calc'

/** The Brisbane calendar day of a timestamp (the website sends UTC times). */
function brisbaneDay(ts?: string): string | undefined { if (!ts) return undefined; const d = new Date(ts); return isNaN(+d) ? ts.slice(0, 10) : brisbaneToday(d) }

export type QType = 'deep' | 'general' | 'eol'
export type QEvery = 'oneoff' | 'weekly' | 'fortnightly' | 'monthly'
export type QStatus = 'draft' | 'sent' | 'changes' | 'accepted' | 'declined'
export type WinFreq = 'each' | 'monthly' | 'quarterly' | 'once' | 'adhoc'
export interface Task { text: string }
export interface Box { heading: string; items: Task[] }

/** A website request, as the mock-up reads it (same rows as the "New Quote Request" email). */
export interface WebReq {
  receivedAt?: string; service?: string; message?: string; name?: string; phone?: string; email?: string; region?: string
  propertyType?: string; beds?: string; baths?: string; living?: string; frequency?: string; pets?: string; start?: string; hours?: string
  priceEx?: string; gst?: string; priceInc?: string; internalWindows?: string; windowsAddon?: string; carpetSteam?: string; carpetAddon?: string; totalWithAddons?: string
  ovenClean?: string; ovenAddon?: string
  // End of Lease form rows
  address?: string; kitchens?: string; garage?: string; balcony?: string; extras?: string; moveOut?: string; prices?: Record<string, string>; estimatedTotal?: string
}

export interface QuoteBody {
  region: string; street: string; suburb: string; postcode: string
  heading: string; intro: string
  type: QType; every: QEvery; beds: number; baths: number; living: number
  start: string; hours: string; price: string; priceFromWeb: boolean; notes: string
  scope: Box[]
  windows: { on: boolean; price: string; detail: string; items: Task[]; fromWeb: boolean; webPrice: string; freq: WinFreq
    /** Stored only: ad hoc windows are saved unticked with this set, so accepting books no windows on the client card. quoteOf ticks them again. */
    adhoc?: boolean }
  carpet: { on: boolean; items: Task[]; price: string; rooms: string; halls: string; fromWeb: boolean; webPrice: string }
  /** End of Lease only: rooms from the form and the add-ons. */
  eol?: EolBody
  /** Residential one-off quotes: your own add-ons (e.g. fridge interior, garage sweep out), each with a price incl GST. */
  extras?: ResExtra[]
  /** The in-hub price calculator: auto = the price follows the calculator until you type your own. */
  calc?: { auto: boolean; pets?: boolean; unit?: boolean }
  /** The client page this quote was started from (an existing client). */
  forHome?: string
  /**
   * Set when the quote is started from an NDIS participant's page: a one-off deep clean charged by the hour at the
   * NDIS price limit, GST-free, with no add-ons. Sent as a PDF (Download PDF), not from the hub, because accepting
   * online would set it up as a normal GST client. managed: how their plan is managed; cleaners: how many work together.
   */
  ndis?: { managed: string; cleaners: number }
  /** Which wording of the additional-charges line the quote was saved or sent with (see QUOTE_TERMS_V). Missing on quotes from before 2. */
  tv?: number
}
/** One of your own add-ons on a residential one-off quote. */
export interface ResExtra { name: string; price: string; items: Task[]; /** Internal: the cleaner's hours for it (paid at $50/hr). Never on the quote. */ hrs?: string }
export type EolKey = 'carpet' | 'blinds' | 'walls' | 'furnished' | 'mattress' | 'sofa' | 'fridge'
export interface EolAdd { k: EolKey; on: boolean; qty: string; price: string; fromWeb: boolean; webPrice: string; items: Task[] }
/** only: add-ons on their own (e.g. carpet steam cleaning only), no end of lease clean, scope or clean price. */
export interface EolBody { kitchens: number; garage: number; balcony: number; adds: EolAdd[]; only?: boolean }

/** A whole quote as the screens use it. */
export interface Quote extends QuoteBody {
  id?: string; division?: 'res' | 'eol'; ref: string; code?: string; status: QStatus; source: 'website' | 'manual'; created: string
  req: WebReq; name: string; email: string; phone: string
  sentTo?: string | null; sentAt?: string | null; changedAt?: string | null; changeNote?: string | null
  declinedAt?: string | null; declineReason?: string | null; acceptedAt?: string | null; acceptedBy?: string | null; homeId?: string | null
}

// ── formatting (mock-up helpers) ──────────────────────────────
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function dLong(iso?: string | null): string { if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return ''; const p = iso!.split('-'); return `${+p[2]} ${MONTHS[+p[1] - 1]} ${p[0]}` }
export function dShort(iso?: string | null): string { if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return ''; const p = iso!.split('-'); return `${+p[2]} ${MON3[+p[1] - 1]} ${p[0]}` }
export function isoAdd(iso: string, n: number): string { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10) }
export function cash(n: number): string { return '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') }
export function cash2(n: number): string { return (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',') }
export function qMoney(v: unknown): number { const n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')); return isNaN(n) ? 0 : n }
/** Your own add-ons that count on this quote: residential one-off quotes only (regular quotes keep them saved but off the quote). */
export function xAdds(q: { type?: QType; every?: QEvery; extras?: ResExtra[] }): ResExtra[] { return q.type !== 'eol' && q.every === 'oneoff' ? (q.extras || []) : [] }
export function xLines(x: ResExtra): string[] { return (x.items || []).map(i => (i.text || '').trim()).filter(Boolean) }
export function xTotal(q: { type?: QType; every?: QEvery; extras?: ResExtra[] }): number { return xAdds(q).reduce((t, x) => t + qMoney(x.price), 0) }
/** Ready-made lists for your own add-ons. Pick one, then change anything. */
export const EXTRA_PRESETS: { name: string; items: string[]; price?: string; hrs?: string; deepOnly?: boolean }[] = [
  { name: 'Oven clean', price: String(RES_OVEN_PRICE), hrs: '1', deepOnly: true, items: ['Inside of the oven degreased, including racks and trays', 'Oven door glass cleaned inside and out', 'Door seals and outside of the oven wiped'] },
  { name: 'Fridge interior', price: '100', hrs: '1', items: ['Shelves and drawers removed and washed', 'Inside walls and door seals wiped', 'Outside and handle wiped'] },
  { name: 'Garage sweep out and dust out', items: ['Garage floor swept out', 'Cobwebs and dust removed from walls, shelving and surfaces', 'Light switches and power points wiped'] },
]
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

// ── Laith's standard content ──────────────────────────────────
export const SPEC: Record<'Internal windows' | 'Carpet steam clean', string[]> = {
  'Carpet steam clean': ['Pre-vacuum of all carpeted areas', 'Pre-spray of traffic lanes and marks', 'Hot water extraction', 'Spot treatment of stains where possible', 'Carpet left to dry with airflow'],
  'Internal windows': ['Internal glass cleaned streak-free', 'Internal window frames wiped down', 'Window seals wiped and detailed', 'Window tracks vacuumed and wiped', 'Window sills wiped down'],
}
const tasks = (l: string[]): Task[] => l.map(text => ({ text }))

export function residentialScope(type: QType): Box[] {
  const deep = [
    // Wording tightened 11 Dec 2026 so each line matches what the paid hours cover. Saved quotes keep their own scope.
    { heading: 'Full kitchen', items: ['Cooktop & range hood degreased', 'Appliance fronts wiped & degreased', 'Microwave, inside & out', 'Cupboards & drawers, inside when empty, outside wiped', 'Benchtops & splashback degreased', 'Sink & tapware descaled'] },
    { heading: 'Bathrooms & ensuites', items: ['Tiles cleaned, grout spot-scrubbed (stained or discoloured grout is not restored)', 'Shower, screen & bathtub: general soap scum & light scale removed', 'Toilet cleaned & sanitised', 'Vanity, cabinets, mirrors & fixtures', 'Exhaust fans & air vents dusted'] },
    { heading: 'Bedrooms & living areas', items: ['Wardrobes & built-ins, inside when empty, outside wiped', 'All hard furniture surfaces wiped (tables, desks, benches, cabinet & drawer fronts), where clear of personal items', 'Mirrors, shelving & surfaces', 'Light fittings & ceiling fans dusted (external only, no disassembly)'] },
    { heading: 'Fixtures', items: ['Skirting boards wiped', 'Light switches & power points', 'Cobwebs removed throughout'] },
    { heading: 'Laundry', items: ['Trough/sink & tapware', 'Cabinets, inside when empty, outside wiped', 'Exterior of washer/dryer'] },
    { heading: 'Floors', items: ['Floors vacuumed & mopped, including edges'] },
  ]
  const general = [
    { heading: 'Full kitchen', items: ['External oven & microwave, cooktop & range hood', 'Benchtops & splashback', 'Sink & tapware'] },
    { heading: 'Bathrooms & ensuites', items: ['Wall & floor tiles, shower & screen', 'Bathtub', 'Toilet', 'Vanity, mirrors & fixtures'] },
    { heading: 'Bedrooms & living areas', items: ['Wardrobes, inside & out', 'Table tops wiped down', 'Mirrors, shelving & surfaces', 'Reachable surfaces & fittings'] },
    { heading: 'Laundry', items: ['Trough/sink & tapware', 'Exterior of washer/dryer'] },
    { heading: 'Floors', items: ['Floors, vacuumed & mopped'] },
  ]
  return (type === 'deep' ? deep : general).map(g => ({ heading: g.heading, items: tasks(g.items) }))
}

/** Deep clean terms added 11 Dec 2026 (terms wording 3). */
export const DEEP_TERMS_V3 = [
  'Results depend on the condition of surfaces. We can’t restore permanent stains, damage or wear.',
  'Any concerns must be raised within 24 hours, and we’ll return to fix listed items only.',
]
/** Furniture term added 11 Dec 2026 to every home quote (terms wording 3). */
export const FURNITURE_TERM_V3 = 'Our team does not move heavy or bulky furniture or appliances. Please make sure any areas you’d like cleaned are clear and accessible before we arrive. We’ll clean around anything left in place.'

/** v: the terms wording the quote was sent with (QUOTE_TERMS_V); deep cleans from 3 get DEEP_TERMS_V3. */
export function residentialTermsGlance(type: QType, every?: QEvery, v: number = QUOTE_TERMS_V): string[] {
  const one = every ? every === 'oneoff' : type === 'deep'
  const t = [
    'This quote is valid for 30 days from the date of issue and applies to the scope and price set out above.',
    'Scope is limited strictly to the areas and items listed above; anything not listed is excluded. Excessive soiling or items beyond scope may attract an additional charge, confirmed with you first.',
    one ? 'The Client must provide clear, safe access to the property for the duration of the clean.' : 'The Client must provide clear, safe access to the property for the duration of each visit.',
    'Payment is due on the same day as the service. Payments not made on the day of service will incur a 10% late fee.',
    one ? 'At least 24 hours’ notice is required to cancel or reschedule. Less notice, or a lockout on arrival, incurs a fee of up to 100% of the quoted price.' : 'At least 24 hours’ notice is required to cancel or reschedule a visit. Less notice, or a lockout on arrival, incurs a fee of up to 100% of that visit’s charge.',
  ]
  t.push(one ? 'This quote covers a one-off ' + (type === 'deep' ? 'deep clean' : 'clean') + '. Ongoing or additional services will be quoted separately.' : 'Once accepted, the service continues on a recurring basis until terminated by either party on 14 days’ written notice.')
  if (v >= 3) t.push(FURNITURE_TERM_V3)
  if (type === 'deep' && v >= 3) t.push(...DEEP_TERMS_V3)
  return t
}

/** Residential (deep and regular) quotes: the additional-charges line, as on End of Lease quotes. Added 19 Nov 2026. */
/** Deep clean additional-charges line from terms wording 4 (11 Dec 2026): the on-site rate. */
export const RES_CHARGES_DEEP = 'Excessive or extra-heavy mould, heavy grease or baked-on build-up, shower glass calcification or mineral deposits, and heavily soiled areas found on site are charged at $66/hr incl GST in 30 minute blocks, only with your approval first.'
export const RES_CHARGES = 'Excessive or extra-heavy mould, heavy grease or baked-on build-up, shower glass calcification or mineral deposits, and heavily soiled areas may incur an additional charge. Any variation will be confirmed with you before further work proceeds.'

/** ovenOut: a deep clean whose scope and add-ons don't cover the oven (since 9 Dec 2026 the oven is an add-on). */
export function residentialExcludes(ovenOut = false, v: number = QUOTE_TERMS_V): string {
  return 'Excludes carpet steam cleaning, ' + (ovenOut ? 'inside the oven (available as an add-on), ' : '') + 'pest control, rubbish removal, and any item outside the scope listed above. Table tops with excessive belongings are left untouched to avoid loss of items.' + (v >= 4 ? ' Upholstery, mattresses and the inside of freestanding furniture are not included.' : '')
}

// ── website request → quote ───────────────────────────────────
/** Where a website request goes. Residential Cleaning → Residential › Quotes (One-Off = Deep-Clean, else General Maintenance). */
export function requestRoute(w: { service?: string; frequency?: string }): { tab: 'eol' | 'commercial' | 'residential'; label: string; type?: QType } {
  const sv = String(w.service || 'Residential Cleaning').toLowerCase(), f = String(w.frequency || '').toLowerCase()
  if (/end of lease|bond|vacate/.test(sv)) return { tab: 'eol', label: 'End of Lease' }
  if (/commercial|office/.test(sv)) return { tab: 'commercial', label: 'Commercial' }
  return { tab: 'residential', label: 'Residential', type: /one|once|deep/.test(f) ? 'deep' : 'general' }
}

/** "15/11/2026" or "2026-11-15" → "2026-11-15"; anything else ''. */
function isoFrom(v: string): string {
  const s = (v || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''
}

/**
 * The website's labelled rows, read into the mock-up's request shape. Labels as the live form sends them
 * (checked 11 Nov 2026): "Internal Windows: Yes" + "Internal Windows Add-on: $60.00 inc GST (by bedrooms)",
 * the same pair for carpet, and "Total with Add-ons (inc GST)". Also reads "Add-on: Internal Windows" = "$80.00 inc GST".
 */
export function webReqFrom(r: QuoteRequest): WebReq {
  const rows = r.fields.map(f => ({ l: f.label.toLowerCase().trim(), v: f.value.trim() }))
  const get = (re: RegExp) => rows.find(x => re.test(x.l))?.v ?? ''
  const w: WebReq = {
    receivedAt: brisbaneDay(r.receivedAt), service: r.service, message: r.message ?? '', name: r.name, phone: r.phone, email: r.email,
    region: r.region || get(/^region/),
    propertyType: get(/property type|premises type/),
    beds: get(/^bedrooms?$|^no\.? of bedrooms|^number of bedrooms/), baths: get(/^bathrooms?$|^no\.? of bathrooms|^number of bathrooms/),
    living: get(/living/), frequency: get(/frequen/), pets: get(/^pets?\b|\bpets in\b/),
    start: isoFrom(get(/start date|preferred|cleaning date/)), hours: get(/hours/),
    priceEx: get(/^price \(ex gst\)$/), gst: get(/^gst$/), priceInc: get(/^price \(inc gst\)$/),
    internalWindows: get(/^internal windows\??$/), windowsAddon: get(/^internal windows add-?on/),
    carpetSteam: get(/^carpet steam clean(ing)?\??$/), carpetAddon: get(/^carpet steam clean(ing)? add-?on/),
    ovenClean: get(/^oven clean(ing)?\??$/), ovenAddon: get(/^oven clean(ing)? add-?on/),
    totalWithAddons: get(/total with add-?ons/),
  }
  const addWin = rows.find(x => /^add-?on:?\s*internal windows/.test(x.l))
  if (addWin) { w.internalWindows = 'Yes'; w.windowsAddon = addWin.v }
  const addCar = rows.find(x => /^add-?on:?\s*carpet/.test(x.l))
  if (addCar) { w.carpetSteam = 'Yes'; w.carpetAddon = addCar.v }
  return w
}

/** A website request, read into a quote. Prices from the website calculator are filled in for you to check. */
export function quoteFromRequest(w: WebReq, ref: string, today: string): Quote {
  const num = (v: unknown) => { const n = parseInt(String(v || '').replace(/[^0-9]/g, ''), 10); return isNaN(n) ? 0 : Math.min(n, 7) }
  const cashS = (v: unknown) => { const n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')); return isNaN(n) ? '' : String(Math.round(n * 100) / 100) }
  const f = String(w.frequency || '').toLowerCase()
  const every: QEvery = /one|once|deep/.test(f) ? 'oneoff' : (/fortnight/.test(f) ? 'fortnightly' : (/month/.test(f) ? 'monthly' : 'weekly'))
  const type: QType = every === 'oneoff' ? 'deep' : 'general'
  const yes = (v: unknown) => /^\s*y/i.test(String(v || '')) || +String(v || '').replace(/[^0-9]/g, '') > 0
  const win = yes(w.internalWindows) ? /\$\s*([0-9.,]+)/.exec(w.windowsAddon || '') : null
  const car = type === 'deep' && yes(w.carpetSteam) ? /\$\s*([0-9.,]+)/.exec(w.carpetAddon || '') : null
  const ov = type === 'deep' && yes(w.ovenClean) ? /\$\s*([0-9.,]+)/.exec(w.ovenAddon || '') : null
  if (win) win[1] = win[1].replace(/,/g, ''); if (car) car[1] = car[1].replace(/,/g, ''); if (ov) ov[1] = ov[1].replace(/,/g, '')
  const ovenPreset = EXTRA_PRESETS.find(x => x.name === 'Oven clean')!
  const carRooms = car ? /(\d+)\s*room/i.exec(w.carpetAddon || '') : null, carHalls = car ? /(\d+)\s*hall/i.exec(w.carpetAddon || '') : null
  const notes: string[] = []
  if (w.pets) notes.push('Pets in the home: ' + w.pets)
  if (w.propertyType) notes.push(w.propertyType)
  if (w.message) notes.push('Their message: ' + String(w.message).trim())
  return {
    ref, status: 'draft', source: 'website', created: today, req: w,
    name: w.name || '', email: w.email || '', phone: w.phone || '', region: w.region || '', street: '', suburb: '', postcode: '',
    heading: type === 'deep' ? 'Your deep clean quote' : 'Your regular home clean quote',
    intro: 'Thanks for asking us to quote' + (w.propertyType ? ' for your ' + String(w.propertyType).toLowerCase().replace(' / apartment', '') : '') + '. Here is what we will do, what it costs and how it works.',
    type, every, beds: num(w.beds), baths: num(w.baths), living: num(w.living), start: /^\d{4}-\d{2}-\d{2}$/.test(w.start || '') ? w.start! : '', hours: String(w.hours || '').replace(/[^0-9.]/g, ''),
    price: cashS(w.priceInc), priceFromWeb: !!cashS(w.priceInc), notes: notes.join('. '),
    scope: residentialScope(type),
    windows: { on: !!win, price: win ? cashS(win[1]) : '', detail: 'Internal windows', items: tasks(SPEC['Internal windows']), fromWeb: !!win, webPrice: win ? cashS(win[1]) : '', freq: 'monthly' },
    carpet: { on: !!car, items: tasks(SPEC['Carpet steam clean']), price: car ? cashS(car[1]) : '', rooms: carRooms ? String(Math.min(+carRooms[1], 8)) : '0', halls: carHalls ? String(Math.min(+carHalls[1], 8)) : '0', fromWeb: !!car, webPrice: car ? cashS(car[1]) : '' },
    ...(ov ? { extras: [{ name: ovenPreset.name, price: cashS(ov[1]), items: tasks(ovenPreset.items), hrs: ovenPreset.hrs }] } : {}),
  }
}

/** A blank quote for a phone enquiry ("New quote"). */
export function blankQuote(today: string): Quote {
  const b = quoteFromRequest({ frequency: 'Fortnightly' }, '', today)
  b.source = 'manual'; b.req = {}
  b.heading = 'Your regular home clean quote'
  b.intro = 'Thanks for asking us to quote. Here is what we will do, what it costs and how it works.'
  b.price = ''
  return b
}

// ── labels and rules ──────────────────────────────────────────
export const Q_EVERY: Record<QEvery, string> = { oneoff: 'One-off', weekly: 'Every week', fortnightly: 'Every fortnight', monthly: 'Once a month' }
export const Q_TYPE: Record<QType, string> = { deep: 'Deep-Clean', general: 'General Maintenance', eol: 'End of Lease' }
export const Q_STATE: Record<QStatus, [string, string]> = { draft: ['To send', 'tag draft'], sent: ['Sent', 'tag sent'], changes: ['Wants changes', 'tag warn'], accepted: ['Accepted', 'tag wt'], declined: ['Declined', 'tag draft'] }
export const Q_WINF: Record<WinFreq, string> = { each: 'every clean', monthly: 'once a month', quarterly: 'every 3 months', once: 'once only, on the first clean', adhoc: 'ad hoc, only when you ask for them' }
export const Q_WINF_OPTS: { v: WinFreq; label: string }[] = [{ v: 'each', label: 'Every clean' }, { v: 'monthly', label: 'Once a month' }, { v: 'quarterly', label: 'Every 3 months' }, { v: 'once', label: 'Once only (first clean)' }, { v: 'adhoc', label: 'Ad hoc (only when asked)' }]
export const EVERY_OPTS: { v: QEvery; label: string }[] = [{ v: 'oneoff', label: 'One-off' }, { v: 'weekly', label: 'Every week' }, { v: 'fortnightly', label: 'Every fortnight' }, { v: 'monthly', label: 'Once a month' }]
export const DECLINE_REASONS = ['Price', 'Found another cleaner', 'No longer needed', 'Other'] as const

/** Windows charged only when the client asks (a regular clean set to ad hoc): never part of a clean's price. */
export const winAdhoc = (q: { every?: QEvery; windows: { freq?: WinFreq } }) => q.every !== 'oneoff' && q.windows.freq === 'adhoc'

/** The price page's total line. One-off: everything together. Regular: depends on how often windows are charged. */
export function qTotalLine(every: QEvery, b: number, w: number, c: number, wf?: WinFreq, x = 0): string {
  if (every === 'oneoff') return 'Total: ' + cash2(b + w + c + x) + ' incl GST'
  wf = wf || 'monthly'
  if (!w) return 'Total: ' + cash2(b) + ' incl GST per clean'
  if (wf === 'each') return 'Total: ' + cash2(b + w) + ' incl GST per clean, windows included'
  if (wf === 'once') return 'First clean total: ' + cash2(b + w) + ' incl GST, then ' + cash2(b) + ' per clean'
  if (wf === 'adhoc') return 'Total: ' + cash2(b) + ' incl GST per clean. Internal windows are ad hoc: ' + cash2(w) + ' each time you ask for them'
  return 'First clean total: ' + cash2(b + w) + ' incl GST. After that ' + cash2(b) + ' per clean, plus ' + cash2(w) + ' for windows ' + Q_WINF[wf]
}

const ADD_PRESET = { windows: 'Internal windows', carpet: 'Carpet steam clean' } as const
export function qAddItems(q: QuoteBody, k: 'windows' | 'carpet'): Task[] { return q[k].items ? q[k].items : tasks(SPEC[ADD_PRESET[k]]) }
export function qAddLines(q: QuoteBody, k: 'windows' | 'carpet'): string[] { return qAddItems(q, k).map(i => (i.text || '').trim()).filter(Boolean) }
export function standardAddItems(k: 'windows' | 'carpet'): Task[] { return tasks(SPEC[ADD_PRESET[k]]) }

export function qWhatLine(q: Quote): string {
  if (q.type === 'eol') { const n = eAddsOn(q).length; return (eOnly(q) ? 'Add-ons only · ' : 'End of Lease · ') + q.beds + ' bed, ' + q.baths + ' bath' + (q.suburb || q.region ? ' · ' + (q.suburb || q.region) : '') + (n ? ' · ' + n + ' add-on' + (n === 1 ? '' : 's') : '') }
  return Q_TYPE[q.type] + ' · ' + Q_EVERY[q.every] + ' · ' + q.beds + ' bed, ' + q.baths + ' bath' + (q.region ? ' · ' + q.region : '') }
export function qMeta(q: Quote): string {
  if (q.status === 'draft') return (q.source === 'website' ? 'From the website ' + dShort(q.created) + '. Check it and send' : 'Created ' + dShort(q.created) + ', not sent yet')
  if (q.status === 'sent') return 'Sent to ' + q.sentTo + ' on ' + dShort(q.sentAt)
  if (q.status === 'changes') return 'Asked for changes on ' + dShort(q.changedAt) + ': “' + q.changeNote + '”'
  if (q.status === 'accepted') return 'Accepted by ' + q.acceptedBy + ' on ' + dShort(q.acceptedAt) + '. Client set up, agreement sent to sign'
  return 'Declined on ' + dShort(q.declinedAt) + (q.declineReason ? ': ' + q.declineReason : '')
}

/** Everything a quote needs before it can be sent. '' when it's ready. */
export function qCheck(q: Quote, today: string): string {
  if (q.ndis) return NDIS_Q_SEND
  if (!(q.name || '').trim()) return 'Add the client’s name.'
  if (!EMAIL_RE.test((q.email || '').trim())) return 'Add a valid email to send the quote to.'
  if (eOnly(q) && !eAddsOn(q).length) return 'Tick at least one add-on, like carpet steam cleaning.'
  if (!eOnly(q) && (!q.scope.length || !q.scope.some(g => g.items.some(i => (i.text || '').trim())))) return 'The scope of works is empty. Add at least one task.'
  if (!eOnly(q) && !(qMoney(q.price) > 0)) return q.type === 'eol' ? 'Add the price for the clean, including GST.' : 'Add the price per clean, including GST.'
  if (q.type === 'eol') {
    for (const a of eAddsOn(q)) {
      const d = EOL_ADDK[a.k]; if (!d) continue
      if (d.unit && !(+a.qty > 0)) return 'Pick how many for ' + d.label.toLowerCase() + '.'
      if (!(qMoney(a.price) > 0)) return 'Add the price for ' + d.label.toLowerCase() + ', or untick it.'
      if (!eLines(a).length) return 'List what’s included in ' + d.label.toLowerCase() + ', at least one task.'
    }
    if (q.start && q.start < today) return 'The clean date has passed. Change it or clear it.'
    return ''
  }
  if (q.windows.on && !(qMoney(q.windows.price) > 0)) return 'Add the price for windows, or untick it.'
  if (q.windows.on && !qAddLines(q, 'windows').length) return 'List what’s included in the windows add-on, at least one task.'
  if (q.carpet.on && q.type === 'deep' && !qAddLines(q, 'carpet').length) return 'List what’s included in carpet steam cleaning, at least one task.'
  if (q.carpet.on && q.type === 'deep' && !(qMoney(q.carpet.price) > 0)) return 'Add the price for carpet steam cleaning, or untick it.'
  if (q.carpet.on && q.type === 'deep' && !(+q.carpet.rooms || +q.carpet.halls)) return 'Pick how many rooms or hallways for carpet steam cleaning.'
  for (const x of xAdds(q)) {
    const nm = (x.name || '').trim()
    if (!nm) return 'Name each of your add-ons, like fridge interior.'
    if (!(qMoney(x.price) > 0)) return 'Add the price for ' + nm.toLowerCase() + ', or remove it.'
    if (!xLines(x).length) return 'List what’s included in ' + nm.toLowerCase() + ', at least one task.'
  }
  if (q.start && q.start < today) return 'The preferred date has passed. Change it or clear it.'
  return ''
}

/** Tidy before saving: trim, drop blank tasks and empty boxes. */
export function qClean<T extends Quote>(y: T): T {
  y.name = (y.name || '').trim(); y.email = (y.email || '').trim()
  y.scope = y.scope.map(g => ({ heading: (g.heading || '').trim() || 'Area', items: g.items.filter(i => (i.text || '').trim()).map(i => ({ text: i.text.trim() })) })).filter(g => g.items.length)
  for (const k of ['windows', 'carpet'] as const) y[k].items = qAddLines(y, k).map(text => ({ text }))
  if (y.eol) for (const a of y.eol.adds) a.items = eLines(a).map(text => ({ text }))
  if (y.extras) y.extras = y.extras.map(x => ({ name: (x.name || '').trim(), price: (x.price || '').trim(), items: xLines(x).map(text => ({ text })), ...(parseFloat(x.hrs || '') > 0 ? { hrs: String(parseFloat(x.hrs || '')) } : {}) }))
    .filter(x => x.name || qMoney(x.price) > 0 || x.items.length)
  if (y.ndis) ndisFix(y)
  return y
}

/** The checks on Save draft / Preview (sending adds qCheck). '' when it can be saved. */
export function qSaveCheck(y: Quote, today: string): string {
  if (!y.name) return 'Add the client’s name.'
  if (y.email && !EMAIL_RE.test(y.email)) return 'Check the email address.'
  if (y.postcode && !/^\d{4}$/.test(y.postcode)) return 'Postcode is 4 digits.'
  if (y.start && y.start < today) return 'The preferred date has passed. Change it or clear it.'
  if (y.ndis) return ndisHoursBad(y.hours)
  return ''
}

/** Note under the price in the editor: website price to check, and whether it still matches the website total. */
export function priceNote(q: Quote): string {
  if (!q.priceFromWeb) return ''
  if (q.type === 'eol') {
    const t = qMoney(q.req && q.req.estimatedTotal), mine = eTotal(q)
    return 'Base clean filled in from the website calculator. Check it before you send.' + (!t ? '' : Math.abs(mine - t) < 0.5 ? ' Matches the website estimated total of ' + cash2(t) + '.' : ' Heads up: the website estimated total was ' + cash2(t) + ', this quote now comes to ' + cash2(mine) + '.')
  }
  const t = qMoney(q.req && q.req.totalWithAddons)
  let tail = ''
  if (t) {
    const mine = qMoney(q.price) + (q.windows.on && !winAdhoc(q) ? qMoney(q.windows.price) : 0) + (q.type === 'deep' && q.carpet.on ? qMoney(q.carpet.price) : 0) + xTotal(q)
    tail = Math.abs(mine - t) < 0.01 ? ' Matches the website total of ' + cash2(t) + ' with add-ons.' : ' Heads up: the website total with add-ons was ' + cash2(t) + ', this quote now comes to ' + cash2(mine) + '.'
  }
  return 'Filled in from the website calculator. Check it before you send.' + tail
}

/** "Total…" line under the add-ons in the editor. */
export function addTotal(q: Quote): string {
  if (eOnly(q)) return eAddsOn(q).length ? 'Total: ' + cash2(eTotal(q)) + ' incl GST.' : ''
  if (q.type === 'eol') return eAddsOn(q).length && qMoney(q.price) > 0 ? 'Total: ' + cash2(eTotal(q)) + ' incl GST.' : ''
  const b = qMoney(q.price), w = q.windows.on ? qMoney(q.windows.price) : 0, c = q.type === 'deep' && q.carpet.on ? qMoney(q.carpet.price) : 0, x = xTotal(q)
  if (!(w || c || x) || !(b > 0)) return ''
  return qTotalLine(q.every, b, w, c, q.windows.freq, x) + '.'
}

/** The website request rows shown above the editor. */
export function webRows(q: Quote): { k: string; v: string }[] {
  if (q.source !== 'website') return []
  const r = q.req
  if (q.type === 'eol') {
    const e: [string, string | undefined][] = [
      ['Received', dShort(r.receivedAt || q.created)], ['Service', r.service], ['Address', r.address], ['Property', r.propertyType], ['Bedrooms', r.beds], ['Bathrooms', r.baths],
      ['Living areas', r.living], ['Kitchens', r.kitchens], ['Garage', r.garage], ['Balcony', r.balcony], ['Move-out / cleaning date', r.moveOut ? dShort(r.moveOut) : ''],
      ['Estimated hours', r.hours], ['Extras selected', r.extras], ['Website prices', Object.keys(r.prices || {}).map(k => k + ' ' + r.prices![k]).join(' · ')], ['Estimated total', r.estimatedTotal], ['Message', r.message],
    ]
    return e.filter(x => x[1]).map(x => ({ k: x[0], v: x[1]! }))
  }
  const rows: [string, string | undefined][] = [
    ['Received', dShort(r.receivedAt || q.created)], ['Service', r.service || 'Residential Cleaning'], ['Property', r.propertyType], ['Bedrooms', r.beds], ['Bathrooms', r.baths],
    ['Living areas', r.living], ['How often', r.frequency], ['Pets', r.pets], ['Preferred start', r.start ? dShort(r.start) : ''], ['Region', r.region], ['Estimated hours', r.hours],
    ['Website price', r.priceInc ? r.priceInc + ' incl GST (' + r.priceEx + ' ex GST)' : ''], ['Message', r.message],
    ['Add-ons picked', [/^\s*y/i.test(r.internalWindows || '') ? 'Internal windows ' + r.windowsAddon : '', r.carpetAddon ? 'Carpet steam cleaning ' + r.carpetAddon : '', r.ovenAddon ? 'Oven clean ' + r.ovenAddon : ''].filter(Boolean).join('; ') || 'None'],
    ['Total with add-ons', r.totalWithAddons ? r.totalWithAddons + ' incl GST' : ''],
  ]
  return rows.filter(x => x[1]).map(x => ({ k: x[0], v: x[1]! }))
}

// ── the quote document (admin preview and the client's page) ──
export interface QuoteDoc {
  isEol: boolean; charges: string
  /** Add-ons only (no end of lease clean): the price block shows the total and priceSub, and there are no add-on rows. */
  only?: boolean; priceSub?: string
  ref: string; heading: string; intro: string; name: string; date: string; issued: string; validTo: string; address: string; typeLabel: string; freqLine: string; homeLine: string
  scopeSub: string; excl: string; price: string; per: string; priceKick: string; hoursLine: string; totalLine: string; addonsLead: string
  scope: { num: string; heading: string; items: { text: string; tag: string }[] }[]
  terms: string[]
  addons: { name: string; desc: string; items: string[]; price: string; note?: string }[]
  /** 'Incl. GST', or 'GST-free' on an NDIS quote. */
  gst: string
  /** The line under the terms. */
  termsNote: string
  /** The heading over `charges`. */
  chargesHead: string
}
/**
 * The wording version of a quote's additional-charges line and terms. 2 adds shower glass calcification or mineral deposits
 * (End of Lease) and the line itself (residential). 3 adds DEEP_TERMS_V3 to deep cleans. 4 adds the upholstery
 * exclusion and the deep clean on-site rate. A quote shows the wording it was
 * sent with: drafts and anything saved or sent from now on show the current one; quotes sent before keep the old wording.
 */
export const QUOTE_TERMS_V = 5
/** Under the blinds and internal windows add-ons from terms 5 (12 Dec 2026): fixed security bars and screens stay on. */
export const BARS_NOTE = 'Security bars, grilles or screens that need tools to remove are not taken off. Areas they block, such as windows, tracks or blinds behind them, are cleaned only as far as can be reached.'
/** The terms wording a quote shows: the current one for a draft, else the one it was saved or sent with. */
export const quoteTermsV = (q: Pick<Quote, 'status' | 'tv'>) => (q.status === 'draft' ? QUOTE_TERMS_V : q.tv || 1)
export function quoteDoc(q: Quote, today: string): QuoteDoc {
  const d = quoteDocBase(q, today)
  if (q.ndis) return ndisDoc(d, q, today)
  if (d.only) return d
  if (q.status !== 'draft' && (q.tv || 1) < 2) return { ...d, charges: d.isEol ? EOL_CHARGES_V1 : '' }
  return { ...d, charges: d.isEol ? EOL_CHARGES : q.type === 'deep' && quoteTermsV(q) >= 4 ? RES_CHARGES_DEEP : RES_CHARGES }
}
/** The additional-charges line on an add-ons only quote (no end of lease clean). Added 20 Nov 2026. */
export const ADDON_CHARGES = 'Heavily soiled areas, stains or marks that need extra treatment, items beyond the scope above, and anything not reasonably accessible may incur an additional charge. Any variation will be confirmed with you before further work proceeds. Final scope is subject to on-site inspection.'
/** An add-ons only End of Lease quote: carpet steam cleaning (or other add-ons) without the clean. */
function quoteDocOnly(d: QuoteDoc, q: Quote): QuoteDoc {
  const adds = eAddsOn(q), names = adds.map(a => EOL_ADDK[a.k]?.label || a.k)
  const label = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] || 'Add-on service'
  return {
    ...d, only: true, charges: ADDON_CHARGES,
    typeLabel: label, freqLine: 'One-off service' + (q.start ? ', ' + dLong(q.start) : ''),
    scopeSub: 'The service you asked for, covering the following.',
    scope: adds.map((a, i) => ({ num: ('0' + (i + 1)).slice(-2), heading: (EOL_ADDK[a.k]?.label || a.k) + (eUnits(a) ? ' (' + eUnits(a) + ')' : ''), items: [...eLines(a), ...(a.k === 'blinds' && quoteTermsV(q) >= 5 ? [BARS_NOTE] : [])].map(text => ({ text, tag: '' })) })),
    price: cash2(eTotal(q)), per: '', priceKick: label,
    priceSub: adds.map(a => [eUnits(a), adds.length > 1 ? cash2(qMoney(a.price)) : ''].filter(Boolean).join(', ')).filter(Boolean).join(' · '),
    totalLine: '', addons: [], addonsLead: '',
  }
}
function quoteDocBase(q: Quote, today: string): QuoteDoc {
  const price = qMoney(q.price)
  const eol = q.type === 'eol'
  const ovenOut = q.type === 'deep' && !(q.scope || []).some(b => b.items.some(i => /oven/i.test(i.text))) && !xAdds(q).some(x => /oven/i.test(x.name))
  let excl = eol ? '' : residentialExcludes(ovenOut, quoteTermsV(q))
  if (q.carpet.on && q.type === 'deep') excl = excl.replace('carpet steam cleaning, ', '')
  const addons: QuoteDoc['addons'] = []
  const bars = quoteTermsV(q) >= 5 ? BARS_NOTE : undefined
  if (q.windows.on) addons.push({ name: 'Internal windows', desc: q.every === 'oneoff' ? '' : winAdhoc(q) ? 'Ad hoc: only charged when you ask for them, not part of your regular clean.' : 'Charged ' + Q_WINF[q.windows.freq || 'monthly'] + '.', items: qAddLines(q, 'windows'), price: cash2(qMoney(q.windows.price)), note: bars })
  if (q.carpet.on && q.type === 'deep') {
    const cr = +q.carpet.rooms, ch = +q.carpet.halls
    addons.push({ name: 'Carpet Steam Cleaning', desc: [cr ? cr + (cr === 1 ? ' room' : ' rooms') : '', ch ? ch + (ch === 1 ? ' hallway' : ' hallways') : ''].filter(Boolean).join(' and '), items: qAddLines(q, 'carpet'), price: cash2(qMoney(q.carpet.price)) })
  }
  if (eol) for (const a of eAddsOn(q)) addons.push({ name: EOL_ADDK[a.k]?.label || a.k, desc: eUnits(a), items: eLines(a), price: cash2(qMoney(a.price)), note: a.k === 'blinds' ? bars : undefined })
  for (const x of xAdds(q)) addons.push({ name: (x.name || '').trim() || 'Add-on', desc: '', items: xLines(x), price: cash2(qMoney(x.price)) })
  const from = q.sentAt || q.created || today
  const d: QuoteDoc = {
    isEol: eol, charges: eol ? EOL_CHARGES : '',
    ref: q.ref, heading: q.heading || 'Your cleaning quote', intro: q.intro || '', name: q.name, date: dLong(from), issued: from, validTo: dLong(isoAdd(from, 30)),
    address: [q.street, [q.suburb, q.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') || q.region || 'Address to be confirmed',
    typeLabel: Q_TYPE[q.type],
    freqLine: eol ? 'End of lease clean' + (q.start ? ', ' + dLong(q.start) : '') : (q.every === 'oneoff' ? 'One-off ' + (q.type === 'deep' ? 'deep clean' : 'clean') : Q_EVERY[q.every]) + (q.start ? ', from ' + dLong(q.start) : ''),
    homeLine: q.beds + (q.beds === 1 ? ' bedroom' : ' bedrooms') + ', ' + q.baths + (q.baths === 1 ? ' bathroom' : ' bathrooms') + (q.living ? ', ' + q.living + (q.living === 1 ? ' living area' : ' living areas') : ''),
    scopeSub: eol ? 'A full end of lease clean covering the following areas.' : q.type === 'deep' ? 'A detailed, top-to-bottom deep clean covering the following areas.' : 'A standard residential clean covering the following areas.',
    excl,
    price: price > 0 ? cash2(price) : '$0.00', per: q.every === 'oneoff' ? '' : 'per clean',
    priceKick: eol ? 'End of lease clean' : q.every === 'oneoff' ? 'One-off ' + Q_TYPE[q.type].toLowerCase() : Q_EVERY[q.every] + ', ' + Q_TYPE[q.type].toLowerCase(),
    hoursLine: q.hours ? 'About ' + q.hours + ' hours' + (q.every === 'oneoff' ? '' : ' each clean') : '',
    totalLine: eol ? (addons.length ? 'Total: ' + cash2(eTotal(q)) + ' incl GST' : '') : addons.length ? qTotalLine(q.every, price, q.windows.on ? qMoney(q.windows.price) : 0, q.carpet.on && q.type === 'deep' ? qMoney(q.carpet.price) : 0, q.windows.freq, xTotal(q)) : '',
    addonsLead: addons.length > 1 ? 'The add-ons you asked for are included below.' : 'The add-on you asked for is included below.',
    scope: q.scope.map((g, i) => ({ num: ('0' + (i + 1)).slice(-2), heading: g.heading, items: g.items.map(it => { const m = /^(.*?)\s*\(([^()]*\*)\)\s*$/.exec(it.text || ''); return { text: m ? m[1] : it.text, tag: m ? m[2] : '' } }) })),
    terms: eol ? EOL_TERMS : residentialTermsGlance(q.type, q.every, quoteTermsV(q)),
    addons, gst: 'Incl. GST', chargesHead: 'Subject to additional charges', termsNote: 'Full terms are set out in Core Cleaning’s Master Terms & Conditions, which apply to this quote.',
  }
  return eOnly(q) ? quoteDocOnly(d, q) : d
}

// ── database row ⇄ quote ──────────────────────────────────────
const BODY_KEYS: (keyof QuoteBody)[] = ['region', 'street', 'suburb', 'postcode', 'heading', 'intro', 'type', 'every', 'beds', 'baths', 'living', 'start', 'hours', 'price', 'priceFromWeb', 'notes', 'scope', 'windows', 'carpet', 'eol', 'extras', 'tv', 'calc', 'forHome', 'ndis']
export function bodyOf(q: QuoteBody): QuoteBody {
  const o: any = {}; for (const k of BODY_KEYS) if ((q as any)[k] !== undefined) o[k] = (q as any)[k]
  if (o.windows) { const { adhoc: _a, ...w } = o.windows; o.windows = w }
  // Ad hoc windows: saved unticked so accepting puts no windows on the client card or cleaner schedule (charged when asked).
  if (o.windows && o.windows.on && o.windows.freq === 'adhoc' && o.every !== 'oneoff') o.windows = { ...o.windows, on: false, adhoc: true }
  return o
}

export interface QuoteRow {
  id: string; division?: 'res' | 'eol'; ref: string; code: string; source: 'website' | 'manual'; status: QStatus; name: string; email: string | null; phone: string | null
  body: QuoteBody; request: WebReq | null; created_on: string; sent_to: string | null; sent_at: string | null; changed_at: string | null; change_note: string | null
  declined_at: string | null; decline_reason: string | null; accepted_at: string | null; accepted_by: string | null; home_id: string | null
}
export const QUOTE_COLS = 'id, division, ref, code, source, status, name, email, phone, body, request, created_on, sent_to, sent_at, changed_at, change_note, declined_at, decline_reason, accepted_at, accepted_by, home_id'
const d10 = (v: string | null) => (v ? String(v).slice(0, 10) : null)
const winOf = (w: QuoteBody['windows']): QuoteBody['windows'] => { const { adhoc, ...rest } = w; return adhoc ? { ...rest, on: true, freq: 'adhoc' } : rest }
export function quoteOf(r: QuoteRow): Quote {
  const blank = blankQuote(d10(r.created_on) || '')
  const b = { ...bodyOf(blank), ...(r.body || {}) } as QuoteBody
  return {
    ...b, windows: winOf({ ...blank.windows, ...(b.windows || {}) }), carpet: { ...blank.carpet, ...(b.carpet || {}) },
    eol: b.type === 'eol' ? { kitchens: 1, garage: 0, balcony: 0, ...(b.eol || {}), adds: eolAdds(b.eol?.adds) } : undefined,
    id: r.id, division: r.division === 'eol' ? 'eol' : 'res', ref: r.ref, code: r.code, status: r.status, source: r.source, created: d10(r.created_on) || '', req: r.request || {},
    name: r.name || '', email: r.email || '', phone: r.phone || '',
    sentTo: r.sent_to, sentAt: d10(r.sent_at), changedAt: d10(r.changed_at), changeNote: r.change_note, declinedAt: d10(r.declined_at), declineReason: r.decline_reason,
    acceptedAt: d10(r.accepted_at), acceptedBy: r.accepted_by, homeId: r.home_id,
  }
}

/** Ref for a new quote: CCQ-0001 for residential, CCEQ-0001 for End of Lease. */
export function quoteRef(n: number, div: 'res' | 'eol' = 'res'): string { return (div === 'eol' ? 'CCEQ-' : 'CCQ-') + String(n).padStart(4, '0') }

// ── End of Lease (mock-up v73–v75: eolScope, EOL_ADDS, eolTerms, eolCharges, eolQuoteFromRequest) ──
/** Laith's standard End of Lease scope (11 Nov 2026). A trailing "(… *)" shows as an orange note on the quote. */
export function eolScope(garage = 0, balcony = 0): Box[] {
  const g = [
    { heading: 'Full kitchen', items: ['Oven — internal & external (heavy grease*)', 'Cooktop & range hood', 'Cabinets — inside & out', 'Benchtops & splashback', 'Sink & tapware'] },
    { heading: 'Bathrooms', items: ['Wall & floor tiles', 'Toilet', 'Shower & screen (glass calcification*)', 'Bathtub (heavy mould*)', 'Vanity, mirrors & fixtures'] },
    { heading: 'Bedrooms', items: ['Wardrobes — inside & out', 'Mirrors', 'Shelving & surfaces', 'Reachable surfaces dusted'] },
    { heading: 'Internal windows', items: ['Glass — internal', 'Window frames', 'Tracks'] },
    { heading: 'Laundry', items: ['One standard laundry', 'Sink, benchtops & cabinetry', 'Exterior of appliances'] },
    { heading: 'Throughout', items: ['Skirting boards', 'Light switches & power points', 'Doors & door frames'] },
  ]
  if (+garage > 0) g.push({ heading: 'Garage' + (+garage > 1 ? ' (' + garage + ')' : ''), items: ['Floor swept', 'Cobwebs removed', 'Light switches & power points'] })
  if (+balcony > 0) g.push({ heading: 'Balcony' + (+balcony > 1 ? ' (' + balcony + ')' : ''), items: ['Floor swept & mopped', 'Balustrade & glass wiped', 'Cobwebs removed'] })
  return g.map(x => ({ heading: x.heading, items: tasks(x.items) }))
}
/** The additional-charges wording before shower glass calcification was added (19 Nov 2026). Quotes sent with it keep it. */
export const EOL_CHARGES_V1 = 'Excessive or extra-heavy mould treatment (including the bathtub), heavy grease or baked-on build-up (including the oven), heavily soiled areas, items beyond the standard scope above, and anything not reasonably accessible may incur an additional charge. Any variation will be confirmed with you before further work proceeds. Final scope is subject to on-site inspection.'
export const EOL_CHARGES = 'Excessive or extra-heavy mould treatment (including the bathtub), heavy grease or baked-on build-up (including the oven), shower glass calcification or mineral deposits, heavily soiled areas, items beyond the standard scope above, and anything not reasonably accessible may incur an additional charge. Any variation will be confirmed with you before further work proceeds. Final scope is subject to on-site inspection.'
export const EOL_TERMS = [
  'This quote is valid for 30 days from the date of issue and applies to the scope and price set out above.',
  'Scope is limited strictly to the areas and items listed above; anything not listed is excluded. Excessive soiling or items beyond scope may attract an additional charge, confirmed with you first.',
  'The Client must provide clear, safe access to the property with power and water connected for the duration of the clean.',
  'Payment is due on the same day as the service. Payments not made on the day of service will incur a 10% late fee.',
  'At least 24 hours’ notice is required to cancel or reschedule. Less notice, or a lockout on arrival, incurs a fee of up to 100% of the quoted price.',
  'Includes a re-clean guarantee for cleaning-related items raised by the real estate within 72 hours of the clean. This does not cover damage, wear and tear, pest requirements, or items outside the agreed scope.',
]
export interface EolAddDef { k: EolKey; label: string; unit: string; max?: number; rate?: number; pct?: number; byBeds?: boolean; re: RegExp; items: string[] }
/** The add-ons on the website's End of Lease form, with the website's prices incl GST (src/lib/endOfLeasePricing.js: blinds by bedrooms ($10 above internal windows), a wall 10 min at $70/hr + GST, mattress and sofa $100 + GST, fridge $100 incl GST). */
export const EOL_ADDS: EolAddDef[] = [
  { k: 'carpet', label: 'Carpet steam clean', unit: 'room', max: 40, rate: 50, re: /carpet/i, items: SPEC['Carpet steam clean'] },
  { k: 'blinds', label: 'Blind cleaning', unit: '', byBeds: true, re: /blind/i, items: ['Blinds dusted and wiped, slat by slat', 'Cords, chains and fittings wiped', 'Marks spot-cleaned where possible'] },
  { k: 'walls', label: 'Wall cleaning', unit: 'wall', max: 80, rate: 12.83, re: /wall/i, items: ['Marks and scuffs spot-cleaned', 'Marked walls wiped down', 'Care taken on painted finishes (results depend on the paint)'] },
  { k: 'furnished', label: 'Furnished property', unit: '', pct: 25, re: /furnish/i, items: ['Furniture moved where safe, cleaned under and around', 'Furniture surfaces dusted and wiped', 'Extra time allowed for a furnished home'] },
  { k: 'mattress', label: 'Mattress cleaning', unit: '', rate: 110, re: /mattress/i, items: ['Mattress vacuumed, both sides where possible', 'Spot stains treated', 'Deodorised'] },
  { k: 'sofa', label: 'Sofa cleaning', unit: '', rate: 110, re: /sofa|couch/i, items: ['Fabric sofa vacuumed, including under cushions', 'Spot stains treated', 'Deodorised'] },
  { k: 'fridge', label: 'Fridge interior', unit: '', rate: 100, re: /fridge/i, items: ['Shelves and drawers removed and washed', 'Inside walls and door seals wiped', 'Outside and handle wiped'] },
]
export const EOL_ADDK = Object.fromEntries(EOL_ADDS.map(d => [d.k, d])) as Record<EolKey, EolAddDef>
export function eolAddsBlank(): EolAdd[] { return EOL_ADDS.map(a => ({ k: a.k, on: false, qty: a.unit ? '1' : '', price: '', fromWeb: false, webPrice: '', items: tasks(a.items) })) }
export const eAddsOn = (q: { eol?: EolBody }): EolAdd[] => (q.eol?.adds || []).filter(a => a.on)
/** An End of Lease quote for add-ons only (e.g. carpet steam cleaning on its own), no clean. */
export const eOnly = (q: { type?: QType; eol?: EolBody }): boolean => q.type === 'eol' && !!q.eol?.only
export function eUnits(a: EolAdd): string { const d = EOL_ADDK[a.k], n = +a.qty || 0; return d && d.unit ? n + ' ' + d.unit + (n === 1 ? '' : 's') : '' }
export function eLines(a: EolAdd): string[] { return (a.items || []).map(i => (i.text || '').trim()).filter(Boolean) }
export function eTotal(q: { price: string; eol?: EolBody }): number { return (q.eol?.only ? 0 : qMoney(q.price)) + eAddsOn(q).reduce((t, a) => t + qMoney(a.price), 0) }
/** The website rate for an add-on at this count (furnished is a share of the clean). '' when there's no rate. */
export function eolAutoPrice(a: EolAdd, basePrice: string, beds?: number | string): string {
  const d = EOL_ADDK[a.k]
  if (!d) return a.price
  if (d.byBeds) return String(eolBlindsPrice(+(beds ?? 0) || 0))
  if (d.rate && d.unit) return String(Math.round(d.rate * (+a.qty || 0) * 100) / 100)
  if (d.rate) return String(d.rate)
  if (d.pct) return qMoney(basePrice) > 0 ? String(Math.round(qMoney(basePrice) * d.pct) / 100) : ''
  return a.price
}
/** "Website rate $50.00 a room." under each add-on in the editor. */
export function eolRateNote(a: EolAdd): string {
  const d = EOL_ADDK[a.k]
  if (d.byBeds) return 'Website rate by bedrooms: ' + [1, 2, 3, 4, 5].map(b => cash(eolBlindsPrice(b))).join(', ') + ' (1 to 5+ bed).'
  if (d.unit && d.rate) return 'Website rate ' + cash2(d.rate) + ' a ' + d.unit + '.'
  if (d.pct) return 'Website rate +' + d.pct + '% of the clean.'
  if (d.rate) return 'Website rate ' + cash2(d.rate) + ' flat.'
  return a.fromWeb && qMoney(a.webPrice) > 0 ? 'Price from the website.' : 'The price comes from the website form. Adding it yourself? Enter the price.'
}
export function eolAddNote(a: EolAdd): string {
  const d = EOL_ADDK[a.k]
  return a.fromWeb ? 'Picked on the website' + (qMoney(a.webPrice) > 0 ? ' at ' + cash2(qMoney(a.webPrice)) : '') + (d.unit && a.qty ? ' (' + eUnits(a) + ')' : '') + '. Shows on the quote.'
    : a.on ? 'Added by you. Shows on the quote.' : 'Not picked. Tick it only if they asked another way.'
}

/**
 * The website's End of Lease rows (checked against real emails 23–26 Oct): Address, Property Type, Bedrooms, Bathrooms,
 * Living Areas, Kitchens, Garage, Balcony, Estimated Hours, Extras Selected, Move-Out / Cleaning Date, Message, and the
 * "Your price" rows: Base Clean, one row per extra, Estimated Total. Every price includes GST.
 */
export function eolWebReqFrom(r: QuoteRequest): WebReq {
  const rows = r.fields.map(f => ({ label: f.label.trim(), l: f.label.toLowerCase().trim(), v: f.value.trim() }))
  const get = (re: RegExp) => rows.find(x => re.test(x.l))?.v ?? ''
  const prices: Record<string, string> = {}
  for (const x of rows) {
    if (!/\$/.test(x.v) || /total/.test(x.l)) continue
    if (/^base\b/.test(x.l) || EOL_ADDS.some(d => d.re.test(x.l))) prices[x.label] = x.v
  }
  return {
    receivedAt: brisbaneDay(r.receivedAt), service: r.service, message: r.message || get(/^message/), name: r.name, phone: r.phone, email: r.email,
    region: r.region || get(/^region/), address: get(/address/), propertyType: get(/property type|premises type/),
    beds: get(/^bedrooms?$|^no\.? of bedrooms|^number of bedrooms/), baths: get(/^bathrooms?$|^no\.? of bathrooms|^number of bathrooms/),
    living: get(/living/), kitchens: get(/kitchen/), garage: get(/^garages?$/), balcony: get(/^balcon/), hours: get(/hours/),
    extras: get(/extras?( selected)?$/), moveOut: isoFrom(get(/move.?out|cleaning date|clean date|preferred/)), prices, estimatedTotal: get(/estimated total|^total/),
  }
}

/** A website End of Lease request, read into a quote. Unknown extras go into the notes, never dropped. */
export function eolQuoteFromRequest(w: WebReq, ref: string, today: string): Quote {
  const num = (v: unknown, mx = 7) => { const n = parseInt(String(v || '').replace(/[^0-9]/g, ''), 10); return isNaN(n) ? 0 : Math.min(n, mx) }
  const cashS = (v: unknown) => { const m = /\$\s*([0-9.,]+)/.exec(String(v || '')); if (!m) return ''; const n = parseFloat(m[1].replace(/,/g, '')); return isNaN(n) ? '' : String(Math.round(n * 100) / 100) }
  const prices = w.prices || {}, pk = Object.keys(prices)
  const priceFor = (re: RegExp) => { const k = pk.find(x => re.test(x)); return k ? cashS(prices[k]) : '' }
  const adds = eolAddsBlank(), other: string[] = []
  String(w.extras || '').split(',').map(s => s.trim()).filter(Boolean).forEach(s => {
    const i = EOL_ADDS.findIndex(d => d.re.test(s))
    if (i === -1) { other.push(s); return }
    const n = /[×x]\s*(\d+)/i.exec(s), a = adds[i], d = EOL_ADDS[i], p = priceFor(d.re)
    a.on = true; a.fromWeb = true; a.qty = d.unit ? String(Math.min(n ? +n[1] : 1, d.max || 1)) : ''; a.price = p; a.webPrice = p
  })
  const addr = String(w.address || '').trim(), cut = addr.lastIndexOf(',')
  const notes: string[] = []
  if (w.propertyType) notes.push(w.propertyType)
  if (other.length) notes.push('Also picked on the website: ' + other.join(', '))
  if (w.message) notes.push('Their message: ' + String(w.message).trim())
  const base = priceFor(/base/i)
  const q = quoteFromRequest({ frequency: 'One-Off' }, ref, today)
  return {
    ...q, source: 'website', req: w, created: today,
    name: w.name || '', email: w.email || '', phone: w.phone || '', region: w.region || '',
    street: cut > 0 ? addr.slice(0, cut).trim() : addr, suburb: cut > 0 ? addr.slice(cut + 1).trim() : '', postcode: '',
    heading: 'Your end of lease clean quote',
    intro: 'Thanks for asking us to quote' + (w.propertyType ? ' for your ' + String(w.propertyType).toLowerCase().replace(' / apartment', '') : '') + '. Here is what we will do, what it costs and how it works.',
    type: 'eol', every: 'oneoff', beds: num(w.beds), baths: num(w.baths), living: num(w.living),
    start: /^\d{4}-\d{2}-\d{2}$/.test(w.moveOut || '') ? w.moveOut! : '', hours: String(w.hours || '').replace(/[^0-9.]/g, ''),
    price: base, priceFromWeb: !!base, notes: notes.join('. '),
    scope: eolScope(num(w.garage), num(w.balcony)),
    eol: { kitchens: num(w.kitchens) || 1, garage: num(w.garage), balcony: num(w.balcony), adds },
  }
}
/** Saved add-ons in the standard order, any missing ones filled in unticked. */
function eolAdds(saved?: EolAdd[]): EolAdd[] { return eolAddsBlank().map(b => { const x = (saved || []).find(a => a.k === b.k); return x ? { ...b, ...x, items: x.items || b.items } : b }) }
/** A blank End of Lease quote for a phone enquiry. */
export function blankEolQuote(today: string): Quote {
  const b = eolQuoteFromRequest({}, '', today)
  b.source = 'manual'; b.req = {}; b.price = ''; b.priceFromWeb = false
  b.intro = 'Thanks for asking us to quote. Here is what we will do, what it costs and how it works.'
  return b
}

// ── NDIS participants: a one-off deep clean quote ─────────────
/** Why an NDIS quote can't be sent from the hub. */
export const NDIS_Q_SEND = 'NDIS quotes aren’t sent from the hub. Use Download PDF and email it to the participant’s support coordinator.'
const r2 = (v: number) => Math.round(v * 100) / 100
/** The hourly rate on an NDIS quote: the NDIS price limit on the clean date (or today). */
export const ndisQuoteRate = (q: { start?: string }, today: string) => ndisRateFor(today, q.start || null)
/** Hours × the NDIS price limit, GST-free. 0 until the hours are filled in. */
export function ndisQuotePrice(q: { start?: string; hours: string }, today: string): number {
  const h = parseFloat(q.hours)
  return isFinite(h) && h > 0 ? r2(h * ndisQuoteRate(q, today)) : 0
}
/** '' when the hours are fine. */
export function ndisHoursBad(hours: string): string {
  const h = parseFloat(hours)
  if (!hours || !/^\d+(\.\d{1,2})?$/.test(hours) || !(h > 0)) return 'Add the hours for the clean, like 4 or 6.75.'
  if (Math.round(h * 4) !== h * 4) return 'Use quarter hours, like 4, 4.25 or 6.75.'
  if (h > 24) return 'That’s more than 24 hours. Check the hours.'
  return ''
}
/** "3 hours 25 minutes" style, to the nearest 5 minutes. */
function hm(h: number): string {
  const m = Math.round((h * 60) / 5) * 5, hh = Math.floor(m / 60), mm = m % 60
  return (hh ? hh + (hh === 1 ? ' hour' : ' hours') : '') + (hh && mm ? ' ' : '') + (mm ? mm + ' minutes' : '')
}
/** The hours line on an NDIS quote. */
export function ndisHoursLine(q: { hours: string; ndis?: { cleaners: number } }): string {
  const h = parseFloat(q.hours), n = Math.max(1, Math.min(3, q.ndis?.cleaners || 1))
  if (!(h > 0)) return ''
  return n > 1 ? `${q.hours} hours in total: ${n} cleaners working together, about ${hm(h / n)} each` : `${q.hours} hours, one cleaner`
}
/** An NDIS quote is always a one-off deep clean with no add-ons, priced from the hours. */
export function ndisFix<T extends Quote>(y: T): T {
  if (!y.ndis) return y
  y.ndis = { managed: ['plan', 'self', 'ndia'].includes(y.ndis.managed) ? y.ndis.managed : '', cleaners: Math.max(1, Math.min(3, Math.round(+y.ndis.cleaners || 1))) }
  y.type = 'deep'; y.every = 'oneoff'; y.priceFromWeb = false
  y.calc = { auto: false }
  y.windows.on = false; y.carpet.on = false; y.extras = []
  const p = ndisQuotePrice(y, brisbaneToday())
  y.price = p > 0 ? String(p) : ''
  return y
}
/** The NDIS quote's terms, in order. */
export function ndisQuoteTerms(q: { ndis?: { managed: string }; start?: string }, today: string): string[] {
  const rate = cash2(ndisQuoteRate(q, today)), m = q.ndis?.managed
  return [
    'This quote is valid for 30 days from the date of issue and applies to the scope and price set out above.',
    `Charged under NDIS support item ${NDIS_ITEM} (${NDIS_ITEM_NAME}) at ${rate} an hour, the NDIS price limit. NDIS supports are GST-free. There are no charges for travel time, kilometres or call-outs.`,
    'We only charge for the time worked, up to the hours quoted, so the price above is the most this clean will cost. Anything outside the scope listed is only done with the participant’s agreement.',
    m === 'plan' ? 'We invoice the plan manager after the clean, showing the support item, the date and the hours.'
      : m === 'ndia' ? 'We claim payment from the NDIA after the clean, using the participant’s NDIS number, the support item, the date and the hours.'
        : m === 'self' ? 'We invoice after the clean, showing the support item, the date and the hours. Payment is due within 7 days.'
          : 'We invoice after the clean, showing the support item, the date and the hours.',
    'The clean can be cancelled or moved at no charge with at least 2 clear business days’ notice. With less notice, or if we can’t get in when we arrive, we may charge up to 100% of the quoted price, as the NDIS Pricing Arrangements allow, unless we can give our cleaner other paid work in that time.',
    'This quote covers a one-off deep clean. Ongoing cleans are covered by the participant’s NDIS service agreement.',
  ]
}
export const NDIS_Q_CHARGES = 'If the home needs more time than quoted, we will check with the participant first and only go ahead with their agreement, charged at the same hourly rate.'
function ndisDoc(d: QuoteDoc, q: Quote, today: string): QuoteDoc {
  const p = qMoney(q.price)
  return {
    ...d, charges: NDIS_Q_CHARGES, chargesHead: 'If more time is needed', terms: ndisQuoteTerms(q, today), addons: [], totalLine: '', gst: 'GST-free',
    termsNote: 'The participant’s NDIS service agreement with Core Cleaning also applies to this clean.',
    typeLabel: 'NDIS deep clean', priceKick: 'One-off deep clean', per: '', price: p > 0 ? cash2(p) : '$0.00',
    freqLine: 'One-off deep clean' + (q.start ? ', ' + dLong(q.start) : ''),
    hoursLine: [ndisHoursLine(q), cash2(ndisQuoteRate(q, today)) + ' an hour'].filter(Boolean).join(' · '),
  }
}
