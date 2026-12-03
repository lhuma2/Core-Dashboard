// NDIS participants: a residential client with an `ndis` block on their card. Their service agreement is an NDIS
// service agreement: GST-free, charged by the hour at the NDIS price limit for house cleaning, plus travel time.
// Every NDIS box is optional (only the client's name is required), and a blank box is left off the agreement.
import { BRAND } from '@/config/brand'
import { cash2, dLong } from './home-quotes'

export const NDIS_ITEM = '01_020_0120_1_1'
export const NDIS_ITEM_NAME = 'House Cleaning and Other Household Activities'
export const NDIS_TITLE = 'NDIS service agreement'
/** Travel time the NDIS allows a provider to claim per visit in cities and regional centres (MMM 1 to 3). */
export const NDIS_TRAVEL_MAX = 30
/** Written notice either side gives to end an NDIS agreement. No termination fee. */
export const NDIS_END_NOTICE = 7

/**
 * The NDIS price limit (national, non-remote) for 01_020_0120_1_1, by the first day it applies. Laith charges the cap.
 * NDIA news 11733: $60.10 rises to $64.59 for supports delivered on or after 1 December 2026. Add a row when it changes.
 */
export const NDIS_CAPS: [string, number][] = [['2026-07-01', 60.10], ['2026-12-01', 64.59]]
export function ndisRate(on: string): number {
  let r = NDIS_CAPS[0][1]
  for (const [from, v] of NDIS_CAPS) if (on >= from) r = v
  return r
}
/** The rate an agreement or a visit uses: the cap on its first visit, or today, whichever is later. */
export const ndisRateFor = (today: string, first?: string | null) => ndisRate(first && first > today ? first : today)

export type PlanManaged = '' | 'plan' | 'self' | 'ndia'
export const MANAGED: Record<Exclude<PlanManaged, ''>, string> = { plan: 'Plan-managed', self: 'Self-managed', ndia: 'NDIA-managed' }

/** What's kept on the client's card (homes.ndis). Strings so the form round-trips; hours and travel are numbers as text. */
export interface Ndis {
  number: string; dob: string; access: string
  nominee: string; nomRel: string; nomPhone: string; nomEmail: string
  managed: PlanManaged; pmName: string; pmEmail: string; pmPhone: string
  planStart: string; planEnd: string
  scName: string; scOrg: string; scPhone: string; scEmail: string
  hours: string; travel: string
}
export const NDIS_BLANK: Ndis = {
  number: '', dob: '', access: '', nominee: '', nomRel: '', nomPhone: '', nomEmail: '', managed: '', pmName: '', pmEmail: '', pmPhone: '',
  planStart: '', planEnd: '', scName: '', scOrg: '', scPhone: '', scEmail: '', hours: '', travel: '',
}
const KEYS = Object.keys(NDIS_BLANK) as (keyof Ndis)[]

/** homes.ndis → Ndis, or null when they aren't an NDIS participant. */
export function ndisOf(raw: unknown): Ndis | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const n = { ...NDIS_BLANK }
  for (const k of KEYS) if (o[k] != null) (n as any)[k] = String(o[k])
  if (!['plan', 'self', 'ndia'].includes(n.managed)) n.managed = ''
  return n
}

export const hoursNum = (n: Ndis) => { const v = parseFloat(n.hours); return isFinite(v) && v > 0 ? v : 0 }
export const travelNum = (n: Ndis) => { const v = parseInt(n.travel, 10); return isFinite(v) && v > 0 ? Math.min(v, NDIS_TRAVEL_MAX) : 0 }
const r2 = (v: number) => Math.round(v * 100) / 100
/** Price of one visit: hours plus travel time, both at the rate. GST-free. */
export function visitPrice(n: Ndis, rate: number): number { return r2((hoursNum(n) + travelNum(n) / 60) * rate) }

const hrs = (v: number) => (v === 1 ? '1 hour' : (Number.isInteger(v) ? v : v.toFixed(2).replace(/0$/, '')) + ' hours')
export const hoursText = (n: Ndis) => hrs(hoursNum(n))
export function travelText(n: Ndis, rate: number): string {
  const t = travelNum(n)
  return t ? `Up to ${t} minutes of provider travel time per visit, charged at ${cash2(rate)} an hour (${cash2(r2((t / 60) * rate))}). No kilometre or call-out charges` : 'None. No charges for travel time, kilometres or call-outs'
}
/** The Fees line: the most one visit costs, everything included. */
export function feesText(n: Ndis, rate: number): string {
  const per = cash2(visitPrice(n, rate))
  if (travelNum(n)) return `Up to ${per} per visit (${hoursText(n)} plus ${travelNum(n)} minutes of travel at ${cash2(rate)} an hour), GST-free`
  return `${per} per visit in total (${hoursText(n)} at ${cash2(rate)} an hour), GST-free. Only time worked is charged, so a visit never costs more than this`
}

const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DOW_NAME: Record<string, string> = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' }
/** The last day to cancel a visit on `day` for free: 2 clear business days (Mon to Fri) must sit between it and the visit. */
export function cancelBy(day: string): string {
  let i = DOW.indexOf(day), clear = 0
  if (i < 0) return ''
  while (clear < 2) { i = (i + 6) % 7; if (i >= 1 && i <= 5) clear++ }
  return DOW[(i + 6) % 7]
}
/** "(for a Tuesday visit, by the end of the Thursday before)" when the visits are on one weekday, else ''. */
export function cancelExample(days?: string[] | null): string {
  const ds = (days || []).filter(d => DOW.includes(d))
  if (ds.length !== 1) return ''
  return ` (for a ${DOW_NAME[ds[0]]} visit, by the end of the ${DOW_NAME[cancelBy(ds[0])]} before)`
}
/** The Cancelling a visit line. */
export function cancelText(n: Ndis, rate: number, days?: string[] | null): string {
  return `No charge with at least 2 clear business days’ notice${cancelExample(days)}. With less notice, up to ${cash2(visitPrice(n, rate))} for that visit (clause 8)`
}
const join = (a: (string | null | undefined)[], sep = ', ') => a.map(x => (x || '').trim()).filter(Boolean).join(sep)

export function managedText(n: Ndis): string {
  if (n.managed === 'plan') return join(['Plan-managed', join([n.pmName, n.pmEmail, n.pmPhone])], ': ')
  if (n.managed === 'self') return 'Self-managed'
  if (n.managed === 'ndia') return 'NDIA-managed'
  return ''
}
export function payText(n: Ndis): string {
  if (n.managed === 'plan') return 'Invoiced to the plan manager after each visit'
  if (n.managed === 'ndia') return 'Claimed from the NDIA after each visit'
  if (n.managed === 'self') return 'Invoiced to the participant (or their nominee) after each visit, payable within 7 days'
  return 'Invoiced after each visit'
}
export function termText(n: Ndis): string {
  return n.planEnd
    ? `Until the plan end date (${dLong(n.planEnd)}), unless ended sooner with ${NDIS_END_NOTICE} days’ written notice. It can be renewed for a new plan. No termination fee`
    : `No fixed term. Either party can end it with ${NDIS_END_NOTICE} days’ written notice. No termination fee`
}

/** The NDIS parts of the particulars, in agreement order. Blank boxes are left out. */
export function ndisPeople(n: Ndis): { k: string; v: string }[] {
  const out: { k: string; v: string }[] = []
  const add = (k: string, v: string) => { if (v) out.push({ k, v }) }
  add('NDIS number', n.number.trim())
  add('Date of birth', n.dob ? dLong(n.dob) : '')
  add('Nominee or guardian', join([n.nominee && n.nominee.trim() + (n.nomRel.trim() ? ' (' + n.nomRel.trim() + ')' : ''), n.nominee ? n.nomPhone : '', n.nominee ? n.nomEmail : '']))
  add('Access and support needs', n.access.trim())
  add('Plan management', managedText(n))
  add('Plan dates', n.planStart && n.planEnd ? dLong(n.planStart) + ' to ' + dLong(n.planEnd) : n.planStart ? 'From ' + dLong(n.planStart) : n.planEnd ? 'Until ' + dLong(n.planEnd) : '')
  add('Support coordinator', join([n.scName, n.scOrg, n.scPhone, n.scEmail]))
  return out
}

// ── checks (the form and the server) ──────────────────────────
const ISO = /^\d{4}-\d{2}-\d{2}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phoneOk = (p: string) => { const d = p.replace(/[^\d]/g, ''); return d.length >= 8 && d.length <= 11 }
/** Tidies the boxes and returns the first problem, if any. */
export function ndisCheck(raw: Ndis, today: string): { n: Ndis } | { error: string } {
  const n = { ...NDIS_BLANK }
  for (const k of KEYS) (n as any)[k] = String((raw as any)?.[k] ?? '').trim().slice(0, k === 'access' ? 1000 : 200)
  if (!['plan', 'self', 'ndia'].includes(n.managed)) n.managed = ''
  n.number = n.number.replace(/\s+/g, '')
  if (n.number && !/^\d{9}$/.test(n.number)) return { error: 'The NDIS number is 9 digits. Leave it blank if you don’t have it yet.' }
  if (n.dob && (!ISO.test(n.dob) || n.dob >= today || n.dob < '1900-01-01')) return { error: 'Check the date of birth.' }
  if (!n.nominee) { n.nomRel = ''; n.nomPhone = ''; n.nomEmail = '' }
  if (n.nomPhone && !phoneOk(n.nomPhone)) return { error: 'Check the nominee’s phone number.' }
  if (n.nomEmail && !EMAIL.test(n.nomEmail)) return { error: 'Check the nominee’s email.' }
  if (n.managed !== 'plan') { n.pmName = ''; n.pmEmail = ''; n.pmPhone = '' }
  if (n.pmEmail && !EMAIL.test(n.pmEmail)) return { error: 'Check the plan manager’s email.' }
  if (n.pmPhone && !phoneOk(n.pmPhone)) return { error: 'Check the plan manager’s phone number.' }
  if (n.planStart && !ISO.test(n.planStart)) return { error: 'Check the plan start date.' }
  if (n.planEnd && !ISO.test(n.planEnd)) return { error: 'Check the plan end date.' }
  if (n.planStart && n.planEnd && n.planEnd <= n.planStart) return { error: 'The plan end date is before the plan start date.' }
  if (n.scEmail && !EMAIL.test(n.scEmail)) return { error: 'Check the support coordinator’s email.' }
  if (n.scPhone && !phoneOk(n.scPhone)) return { error: 'Check the support coordinator’s phone number.' }
  if (/^0+$/.test(n.travel)) n.travel = ''
  return { n }
}
/** The hours and travel boxes (checked with the price, after the rest of the form). */
export function ndisHoursCheck(n: Ndis): string | null {
  const h = parseFloat(n.hours)
  if (!n.hours || !/^\d+(\.\d{1,2})?$/.test(n.hours) || !(h > 0)) return 'Add the hours per visit, like 2 or 2.5.'
  if (h > 12) return 'That’s more than 12 hours a visit. Check the hours.'
  if (Math.round(h * 4) !== h * 4) return 'Use quarter hours for the hours per visit, like 2, 2.25 or 2.5.'
  if (n.travel) {
    if (!/^\d+$/.test(n.travel)) return 'Travel time is in whole minutes, like 20.'
    if (+n.travel > NDIS_TRAVEL_MAX) return `The NDIS allows up to ${NDIS_TRAVEL_MAX} minutes of travel time per visit.`
  }
  return null
}

// ── the agreement ─────────────────────────────────────────────
/** Plain-English terms for an NDIS service agreement. `days` (the visit weekdays) and `rate` make the cancellation terms exact. */
export function ndisClauses(n: Ndis, o: { rate?: number; days?: string[] | null } = {}): { n: number; t: string; b: string }[] {
  const pm = n.managed === 'plan'
  const fee = o.rate && hoursNum(n) ? ` (up to ${cash2(visitPrice(n, o.rate))})` : ''
  const c: [string, string][] = [
    ['About this agreement', 'This agreement is between the participant named above and Core Cleaning (the provider). It is for house cleaning supports funded under the participant’s NDIS plan. Where a nominee or guardian signs, they sign on the participant’s behalf and can make decisions about these supports. The participant’s own goals and choices come first: they choose how, when and by whom their supports are delivered, within this agreement.'],
    ['What we will do', 'We will clean the home as set out in Schedule 1, on the days and for the hours in the particulars. We will treat the participant, their family and carers with respect, protect their privacy and dignity, follow the NDIS Code of Conduct, and talk openly about anything that affects their supports. If we need to change a visit, we will let them know as early as we can.'],
    ['Delays, missed visits and cleaner changes', 'We aim to start on time and to send the same cleaner each visit. If our cleaner is running late, we will let the participant (or the contact they choose) know as soon as possible, with a new arrival time. If we need to send a different cleaner, we will give as much notice as we can and check with the participant first, and we will follow any preferences in the particulars (such as the cleaner’s gender). This is how a late or missed visit is charged. (a) If our cleaner doesn’t come, or we cancel, there is no charge. (b) If our cleaner arrives late, they still finish at the agreed end time unless the participant is happy for them to stay, and we only charge for the time actually worked. If it is too late to go ahead, or the participant would rather not, there is no charge for that visit. (c) If the participant says no to a replacement cleaner they haven’t agreed to, there is no charge, and it is not a short notice cancellation. In each case we will offer another time that suits the participant to make up the visit or the missed time, and the visit never costs more than the agreed hours.'],
    ['What the participant agrees to', 'The participant (or their nominee) agrees to give us safe access to the home at the agreed time, tell us about anything that could affect our cleaner’s safety (such as pets, hazards or illness in the home), treat our staff with respect, and let us know as soon as possible about changes to their plan, plan manager or support needs.'],
    ['Fees', `Supports are charged by the hour under NDIS support item ${NDIS_ITEM} (${NDIS_ITEM_NAME}) at the rate in the particulars, which is no more than the NDIS price limit. NDIS supports are GST-free. We only charge for the time worked, up to the hours agreed for each visit. If the NDIA changes the price limit, we will tell the participant in writing at least 14 days before any change to the rate, and only change it with their agreement.`],
    ['Travel', travelNum(n)
      ? `We charge the cleaner’s travel time to the participant’s home at the same hourly rate, up to the minutes in the particulars and never more than ${NDIS_TRAVEL_MAX} minutes per visit, as the NDIS Pricing Arrangements allow. We do not charge for kilometres or call-outs.`
      : 'We do not charge for the cleaner’s travel time, kilometres or call-outs. The fee in the particulars is the total for each visit.'],
    ['Payment', pm
      ? 'We send an invoice to the plan manager after each visit, showing the support item, the date and the hours. The participant agrees that we can share these details with their plan manager to be paid.'
      : n.managed === 'ndia'
        ? 'We claim payment from the NDIA after each visit, using the participant’s NDIS number, the support item, the date and the hours.'
        : 'We send an invoice after each visit, showing the support item, the date and the hours. Self-managed participants pay within 7 days and claim the cost back from their NDIS funding.'],
    ['Short notice cancellations', `The participant can cancel or move a visit at no charge by giving us at least 2 clear business days’ notice${cancelExample(o.days)}, by calling or texting 0407 026 360, emailing ${BRAND.email}, or through their support coordinator. Business days are Monday to Friday, not counting Queensland public holidays. If a visit is cancelled with less notice, or the participant isn’t home or we can’t get in when we arrive, it is a short notice cancellation and we may charge up to 100% of the fee for that visit${fee}, as the NDIS Pricing Arrangements allow. We won’t charge it if we can give our cleaner other paid work in that time. There is no other cancellation fee. If we cancel a visit, there is no charge.`],
    ['Plan funding', 'The participant (or their nominee) is responsible for making sure there is enough funding in their plan for these supports, and for telling us if their plan ends, changes or runs low. If a claim is refused because of a change we weren’t told about, the participant may need to pay for supports already delivered.'],
    ['Changes and ending this agreement', `Any change to this agreement must be agreed in writing by both of us. Either of us can end it with ${NDIS_END_NOTICE} days’ written notice (an email is enough, including from the participant’s nominee or support coordinator), or straight away if there is a serious breach or a risk to anyone’s safety. There is no termination or exit fee. During the notice period we only charge for visits that go ahead: a visit the participant no longer needs is not charged, as long as we are told by the cancellation cut-off in clause 8. If the participant’s plan is reviewed or replaced, we will review this agreement with them.`],
    ['Feedback and complaints', `We want to hear if something isn’t right. Contact Laith Humadi on 0407 026 360 or ${BRAND.email} and we will work with you to fix it. If you aren’t happy with how we handle it, you can contact the NDIS Quality and Safeguards Commission on 1800 035 544 or at ndiscommission.gov.au. You can bring an advocate or support person at any time.`],
    ['Privacy', 'We keep the participant’s personal information private and secure under the Privacy Act 1988 (Cth). We only share it with the participant’s plan manager, support coordinator or the NDIA where needed to deliver and claim for these supports, or where the law requires.'],
    ['Safety and insurance', 'We follow the Work Health and Safety Act 2011 (Qld). We supply our own cleaning equipment and products; tell us about any allergies or sensitivities and we will use suitable products. We hold public liability insurance of at least $20 million. We are not responsible for wear and tear or damage that was already there.'],
    ['General', 'This agreement is governed by the laws of Queensland. It is the whole agreement between us for these supports. It can be signed electronically, and an electronic signature is as valid as a signature on paper. Nothing in it limits the participant’s rights under the Australian Consumer Law or the NDIS.'],
  ]
  return c.map(([t, b], i) => ({ n: i + 1, t, b }))
}

/** The plain scope for Schedule 1. */
export function ndisScope(homeText: string, n: Ndis): { heading: string; items: string[] }[] {
  return [{
    heading: '',
    items: [
      'House cleaning of the participant’s home' + (homeText ? ': ' + homeText : ''),
      'Kitchen: benches, splashback, cooktop, outside of appliances, sink, cupboard fronts, floors',
      'Bathrooms and toilets: shower, bath, basin, toilet, mirrors, tiles, floors',
      'Bedrooms and living areas: dusting of reachable surfaces, vacuum and mop floors',
      'Bins emptied, beds made if linen is left out, and other household tasks agreed with the participant within the hours',
      'The cleaner works for the hours agreed (' + hoursText(n) + ' per visit). If the home needs more time, we will talk with the participant first.',
    ],
  }]
}
