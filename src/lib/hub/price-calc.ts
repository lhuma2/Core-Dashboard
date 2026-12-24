// The website's price calculators, copied into the hub so a phone quote gets the same price
// the website would have shown. Keep these numbers in step with the website repo:
//   residential  api/_lib/residentialHours.js (regular cleans only: deep cleans use the price list below since 9 Dec 2026)
//   end of lease src/lib/endOfLeaseHours.js + src/lib/endOfLeasePricing.js
import type { Quote } from './home-quotes'

// ── Residential (regular and deep cleans) ─────────────────────
// Minutes for one cleaner. Every home is assumed to have one kitchen and one laundry.
export const RES_ROOM_MIN = { bedroom: 15, bathroom: 25, livingArea: 20, kitchen: 30, laundry: 10 }
export const RES_SETUP_MIN = 10
export const RES_LARGE_BEDS = 3
export const RES_LARGE_FACTOR = 1.15
export const RES_PETS_FACTOR = 1.15
export const RES_MONTHLY_FACTOR = 1.15
/** Regular cleans are charged at least this many hours. */
export const RES_MIN_HOURS = 2.75
/** Regular cleans: $ an hour before GST, cleaner pay $45 + 20% margin. */
export const RES_RATE_EX = 45 * 1.2

// ── Deep cleans: a fixed price list (set 11 Dec 2026, realistic hours for a lived-in home) ──
/** Cleaner hours a deep clean area: one kitchen, laundry and fixtures & floors per home, plus each room. */
export const RES_DEEP_HRS = { kitchen: 2, bathroom: 1.5, bedroom: 0.5, livingArea: 1, laundry: 0.5, fixturesFloors: 1 }
/**
 * Price incl GST (about 28% margin on $50/hr pay), and the cleaner's paid hours. Homes with 3 or more bedrooms use the
 * area hours above. Homes with 1 or 2 bedrooms have their own lower hours (set 22 Dec 2026): the kitchen, laundry and
 * floors take less time in a small home, and a second bathroom is usually an ensuite.
 */
export const RES_DEEP_LIST: { beds: number; baths: number; living: number; price: number; hours: number }[] = [
  { beds: 1, baths: 1, living: 1, price: 420, hours: 5.5 },
  { beds: 1, baths: 2, living: 1, price: 470, hours: 6.25 },
  { beds: 2, baths: 1, living: 1, price: 460, hours: 6 },
  { beds: 2, baths: 2, living: 1, price: 520, hours: 6.75 },
  { beds: 3, baths: 1, living: 1, price: 570, hours: 7.5 },
  { beds: 3, baths: 2, living: 1, price: 690, hours: 9 },
  { beds: 4, baths: 2, living: 1, price: 720, hours: 9.5 },
  { beds: 3, baths: 2, living: 2, price: 760, hours: 10 },
  { beds: 4, baths: 2, living: 2, price: 800, hours: 10.5 },
  { beds: 5, baths: 3, living: 2, price: 950, hours: 12.5 },
]
/** A home not on the list starts from the closest listed home and moves by these amounts (incl GST) a room. */
export const RES_DEEP_STEP = { bedroom: 40, bathroom: 115, livingArea: 75 }
/** Cleaner pay an hour, ex GST. */
export const RES_DEEP_PAY = 50
/** Oven clean add-on on a deep clean, incl GST. */
export const RES_OVEN_PRICE = 100
/** Internal windows add-on by bedrooms, incl GST. */
export const resWindowsPrice = (beds: number) => (beds >= 5 ? 150 : beds >= 4 ? 135 : beds >= 3 ? 115 : beds >= 2 ? 80 : 60)
/** The cleaner's paid hours for the internal windows add-on, by bedrooms. */
export const resWindowsHours = (beds: number) => (beds >= 5 ? 2 : beds >= 4 ? 1.75 : beds >= 3 ? 1.5 : beds >= 2 ? 1 : 0.75)
/** End of lease blind cleaning by bedrooms, incl GST: $10 above internal windows (set 12 Dec 2026). */
export const eolBlindsPrice = (beds: number) => resWindowsPrice(beds) + 10
/** The cleaner's paid hours for blind cleaning: the same as internal windows. */
export const eolBlindsHours = (beds: number) => resWindowsHours(beds)
/** Carpet steam cleaning add-on on a deep clean, a room, incl GST. */
export const RES_CARPET_ROOM = 50

const quarter = (h: number) => Math.round(h * 4) / 4
const quarterDown = (h: number) => Math.floor(h * 4 + 1e-9) / 4
const tens = (n: number) => Math.round(n / 10) * 10
const cents = (n: number) => Math.round(n * 100) / 100

export interface Calc { hours: number; charged: number; rateEx: number; price: number; lines: string[] }

export function resCalc(q: Pick<Quote, 'type' | 'every' | 'beds' | 'baths' | 'living'>, pets: boolean): Calc {
  if (q.type === 'deep') return deepCalc(q, pets)
  const beds = Math.max(0, +q.beds || 0), baths = Math.max(0, +q.baths || 0), living = Math.max(0, +q.living || 0)
  const rooms = beds * RES_ROOM_MIN.bedroom + baths * RES_ROOM_MIN.bathroom + living * RES_ROOM_MIN.livingArea + RES_ROOM_MIN.kitchen + RES_ROOM_MIN.laundry
  let min = rooms
  const lines = [`Rooms ${rooms} min (${beds} bed, ${baths} bath, ${living} living, kitchen, laundry)`]
  if (beds >= RES_LARGE_BEDS) { min *= RES_LARGE_FACTOR; lines.push('3+ bedrooms +15%') }
  if (pets) { min *= RES_PETS_FACTOR; lines.push('Pets +15%') }
  if (q.every === 'monthly') { min *= RES_MONTHLY_FACTOR; lines.push('Monthly +15%') }
  min += RES_SETUP_MIN
  const hours = quarter(min / 60)
  const charged = Math.max(hours, RES_MIN_HOURS)
  if (charged > hours) lines.push(`Minimum charge ${RES_MIN_HOURS} hrs`)
  return { hours, charged, rateEx: RES_RATE_EX, price: cents(charged * RES_RATE_EX * 1.1), lines }
}

const homeText = (b: number, ba: number, l: number) => `${b} bed, ${ba} bath, ${l} living`
type DeepRow = (typeof RES_DEEP_LIST)[number]

/** Deep clean: the price list price (incl GST), with the cleaner's paid hours as the hours. */
export function deepCalc(q: Pick<Quote, 'beds' | 'baths' | 'living'>, pets: boolean): Calc {
  const beds = Math.max(0, +q.beds || 0), baths = Math.max(0, +q.baths || 0), living = Math.max(0, +q.living || 0)
  const exact = RES_DEEP_LIST.find(r => r.beds === beds && r.baths === baths && r.living === living)
  let price: number, hours: number
  const lines: string[] = []
  if (exact) {
    price = exact.price
    hours = exact.hours
    lines.push(`Price list: ${homeText(beds, baths, living)}`)
  } else {
    // The closest listed home (fewest rooms different, the smaller one on a tie), moved by the step a room.
    const dist = (r: DeepRow) => Math.abs(r.beds - beds) + Math.abs(r.baths - baths) + Math.abs(r.living - living)
    const near = RES_DEEP_LIST.reduce((best, r) => (dist(r) < dist(best) ? r : best))
    const db = beds - near.beds, dba = baths - near.baths, dl = living - near.living
    price = Math.max(0, tens(near.price + db * RES_DEEP_STEP.bedroom + dba * RES_DEEP_STEP.bathroom + dl * RES_DEEP_STEP.livingArea))
    hours = Math.max(0, near.hours + db * RES_DEEP_HRS.bedroom + dba * RES_DEEP_HRS.bathroom + dl * RES_DEEP_HRS.livingArea)
    const step = (n: number, what: string, each: number) => (n ? `${n > 0 ? '+' : ''}${n} ${what} ${n > 0 ? '+' : '-'}$${Math.abs(n) * each}` : '')
    lines.push(`Not on the price list: from ${homeText(near.beds, near.baths, near.living)} $${near.price}`)
    for (const t of [step(db, 'bed', RES_DEEP_STEP.bedroom), step(dba, 'bath', RES_DEEP_STEP.bathroom), step(dl, 'living', RES_DEEP_STEP.livingArea)]) if (t) lines.push(t)
  }
  if (pets) {
    price = tens(price * RES_PETS_FACTOR)
    hours = quarterDown(hours * RES_PETS_FACTOR)
    lines.push('Pets +15%')
  }
  const pay = hours * RES_DEEP_PAY, ex = price / 1.1
  lines.push(`Cleaner paid ${hrsText(hours)} hrs = $${Math.round(pay)}, profit $${Math.round(ex - pay)} ex GST`)
  return { hours, charged: hours, rateEx: hours ? cents(ex / hours) : 0, price, lines }
}

// ── End of lease ──────────────────────────────────────────────
export const EOL_ROOM_HRS = { bedrooms: 1, bathrooms: 1.5, livingAreas: 1.5, kitchens: 2.5, garage: 1, balcony: 1 }
export const EOL_UNIT_FACTOR = 0.9
export const EOL_RATE_EX = 62

/** The clean alone (no add-ons), incl GST, rounded down to the nearest $5 like the website. */
export function eolCalc(q: Pick<Quote, 'beds' | 'baths' | 'living' | 'eol'>, unit: boolean): Calc {
  const n = (v: unknown) => Math.max(0, +(v as number) || 0)
  const beds = n(q.beds), baths = n(q.baths), living = n(q.living), kit = n(q.eol?.kitchens), gar = n(q.eol?.garage), bal = n(q.eol?.balcony)
  let hours = beds * EOL_ROOM_HRS.bedrooms + baths * EOL_ROOM_HRS.bathrooms + living * EOL_ROOM_HRS.livingAreas + kit * EOL_ROOM_HRS.kitchens + gar * EOL_ROOM_HRS.garage + bal * EOL_ROOM_HRS.balcony
  const lines = [`Rooms ${hours} hrs (${beds} bed, ${baths} bath, ${living} living, ${kit} kitchen${gar ? ', ' + gar + ' garage' : ''}${bal ? ', ' + bal + ' balcony' : ''})`]
  if (unit) { hours = quarter(hours * EOL_UNIT_FACTOR); lines.push('Unit or apartment ×0.9') }
  return { hours, charged: hours, rateEx: EOL_RATE_EX, price: Math.floor((hours * EOL_RATE_EX * 1.1) / 5) * 5, lines }
}

/**
 * Furnished property on an end of lease clean, incl GST, the way the website prices it: +25% of the clean before GST,
 * folded into the clean, then rounded down to $5 together. So it's that rounded total less the clean's own price.
 */
export function eolFurnishedPrice(hours: number, cleanPrice: number): number {
  const both = Math.floor((hours * EOL_RATE_EX * 1.25 * 1.1 + 1e-9) / 5) * 5
  return Math.max(0, Math.round((both - cleanPrice) * 100) / 100)
}

/** The calculator for this quote. Null for an add-ons only quote, or a home with no rooms picked. */
export function quoteCalc(q: Quote): Calc | null {
  if (q.type === 'eol') {
    if (q.eol?.only) return null
    const c = eolCalc(q, !!q.calc?.unit)
    return c.hours > 0 ? c : null
  }
  if (q.type === 'deep' && !(+q.beds > 0) && !(+q.baths > 0)) return null
  return resCalc(q, !!q.calc?.pets)
}

/** "3.25" style hours for the Estimated hours box. */
export const hrsText = (h: number) => String(Number(h.toFixed(2)))
