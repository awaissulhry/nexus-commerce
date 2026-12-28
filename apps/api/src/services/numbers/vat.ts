/**
 * The VAT rate of a country, a special area and a day. ONE function answers (`vatPercentOn`), always in percent (22 = 22 %):
 *   1. `VatRate`             what a person set on the Tax tab, from a day on. The newest "from" day not after the day counts.
 *   2. `Marketplace.vatRate` the rate of the market with that country (percent too), as prices are made with it
 *   3. nothing               "Not known". Never the Italian rate for another country, and never 0.
 *
 * A special area (Canary Islands, Livigno …) lies outside the VAT of its country: only its own `VatRate` counts there.
 * A country outside the EU has no VAT of ours: 0, unless rule 1 or 2 gives a rate (the United Kingdom).
 *
 * `usualPercent` is what the country normally takes, as far as we know. It is a hint beside "Set rate". Where the rate is
 * not known, sales without VAT are worked out with it and are marked "estimate"; the Tax tab still says "Not known".
 */
import prisma from '../../db.js'

/** Normal rates of the EU, in percent. Hints only: the accountant decides. */
const USUAL: Record<string, number> = {
  AT: 20, BE: 21, BG: 20, HR: 25, CY: 19, CZ: 21, DK: 25, EE: 24, FI: 25.5, FR: 20, DE: 19, GR: 24, HU: 27, IE: 23, IT: 22, LV: 21, LT: 21,
  LU: 17, MT: 18, NL: 21, PL: 23, PT: 23, RO: 21, SK: 23, SI: 22, ES: 21, SE: 25,
}
export const isEu = (country: string) => country in USUAL

/** Areas of an EU country that lie outside its VAT, told by the postal code. */
const AREAS: Array<{ country: string; area: string; name: string; postal: RegExp }> = [
  { country: 'ES', area: 'CANARY', name: 'Canary Islands', postal: /^(35|38)\d{3}$/ },
  { country: 'ES', area: 'CEUTA', name: 'Ceuta', postal: /^51\d{3}$/ },
  { country: 'ES', area: 'MELILLA', name: 'Melilla', postal: /^52\d{3}$/ },
  { country: 'IT', area: 'LIVIGNO', name: 'Livigno', postal: /^(23041|23030)$/ },
  { country: 'IT', area: 'CAMPIONE', name: "Campione d'Italia", postal: /^(22061|22060)$/ },
  { country: 'DE', area: 'BUESINGEN', name: 'Büsingen', postal: /^78266$/ },
  { country: 'DE', area: 'HELGOLAND', name: 'Helgoland', postal: /^27498$/ },
  { country: 'FR', area: 'OVERSEAS', name: 'French overseas', postal: /^9[78]\d{3}$/ },
  { country: 'FI', area: 'ALAND', name: 'Åland', postal: /^22\d{3}$/ },
  { country: 'GR', area: 'ATHOS', name: 'Mount Athos', postal: /^63086$/ },
]
/** 23030 and 22060 are also the codes of neighbour towns inside the VAT: there the name of the town decides. */
const SHARED_CODE: Record<string, RegExp> = { '23030': /livigno/i, '22060': /campione/i }

export function areaOf(country: string | null, postalCode: string | null, city?: string | null): string | null {
  const code = (postalCode ?? '').replace(/\s/g, '')
  const hit = AREAS.find((a) => a.country === country && a.postal.test(code))
  if (!hit) return null
  return SHARED_CODE[code] && !SHARED_CODE[code].test(city ?? '') ? null : hit.area
}
export const areaName = (country: string, area: string) => AREAS.find((a) => a.country === country && a.area === area)?.name ?? area
export const isArea = (country: string, area: string) => AREAS.some((a) => a.country === country && a.area === area)

const NAMES = new Intl.DisplayNames(['en'], { type: 'region' })
export function countryName(country: string | null): string {
  if (!country) return 'No country'
  if (country === 'UK') return 'United Kingdom'
  try { return NAMES.of(country) ?? country } catch { return country }
}

export interface VatRates {
  /** What people set, newest "from" day first. */
  set: Array<{ country: string; area: string; ratePercent: number; fromDay: string }>
  /** Country → rate of its market. */
  markets: ReadonlyMap<string, number>
}

export interface VatPercent {
  /** null = not known. */
  percent: number | null
  from: 'SET' | 'MARKET' | 'OUTSIDE' | null
  usualPercent: number | null
  /** The rate of the market when it is another one than the rate that counts: prices and invoices still use it. */
  otherPercent: number | null
}

export function vatPercentOn(rates: VatRates, country: string, area: string | null, day: string): VatPercent {
  const set = rates.set.find((r) => r.country === country && r.area === (area ?? '') && r.fromDay <= day)
  const market = area ? undefined : rates.markets.get(country)
  const usualPercent = area ? 0 : USUAL[country] ?? (country === 'UK' ? 20 : 0)
  if (set) return { percent: set.ratePercent, from: 'SET', usualPercent, otherPercent: market !== undefined && market !== set.ratePercent ? market : null }
  if (market !== undefined) return { percent: market, from: 'MARKET', usualPercent, otherPercent: null }
  if (!area && !isEu(country) && country !== 'UK') return { percent: 0, from: 'OUTSIDE', usualPercent: 0, otherPercent: null }
  return { percent: null, from: null, usualPercent, otherPercent: null }
}

const CHANNEL_ORDER = ['AMAZON', 'EBAY']
export async function readVatRates(): Promise<VatRates> {
  const [set, markets] = await Promise.all([
    prisma.vatRate.findMany({ orderBy: { fromDay: 'desc' }, select: { country: true, area: true, ratePercent: true, fromDay: true } }),
    prisma.marketplace.findMany({ where: { vatRate: { not: null } }, select: { channel: true, code: true, vatRate: true } }),
  ])
  const rank = (channel: string) => { const i = CHANNEL_ORDER.indexOf(channel); return i < 0 ? CHANNEL_ORDER.length : i }
  const byCountry = new Map<string, number>()
  for (const m of [...markets].sort((a, b) => rank(a.channel) - rank(b.channel))) {
    if (/^[A-Z]{2}$/.test(m.code) && !byCountry.has(m.code)) byCountry.set(m.code, Number(m.vatRate))
  }
  return { set: set.map((r) => ({ country: r.country, area: r.area, ratePercent: Number(r.ratePercent), fromDay: r.fromDay.toISOString().slice(0, 10) })), markets: byCountry }
}
