/**
 * Days that are the same for every shop: public holidays (no carrier comes), the sales that a law or a custom opens, and the days a
 * tax is due. They are worked out by their rule, not typed for one year, and each says where it comes from. PURE.
 *
 * Italy, winter sales: the first working day before 6 January (agreement of the regions; a region can choose another day).
 * France: winter = the second Wednesday of January, or the first one when the second falls after the 12th; summer = the last Wednesday
 * of June, or the one before when the last falls after the 28th; four weeks each (Code de commerce, D310-15-2).
 */
import { easterSunday, italianHolidays } from '@nexus/shared/fba-working-day'
import { addDays } from '../numbers/period.js'
import { longDay } from './types.js'

export interface PublicDay { key: string; kind: 'carrier' | 'event' | 'tax'; from: string; until?: string; text: string; title: string; detail: string; source: string; /** The place of the sale, for "you have no sale there". */ market?: string }
const pad = (n: number) => String(n).padStart(2, '0')
const on = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()
/** The n-th (1…) or the last (-1) weekday of a month; 0 = Sunday. */
export function nth(y: number, m: number, day: number, n: number): string {
  if (n > 0) { const first = on(y, m, 1); return addDays(first, ((day - weekday(first) + 7) % 7) + (n - 1) * 7) }
  const last = addDays(on(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1), -1)
  return addDays(last, -((weekday(last) - day + 7) % 7))
}
/** A tax day on a weekend or a holiday is due on the next working day. */
export function nextWorkday(day: string): string {
  const free = new Set(italianHolidays(Number(day.slice(0, 4))).map((h) => h.day))
  let d = day
  while ([0, 6].includes(weekday(d)) || free.has(d)) d = addDays(d, 1)
  return d
}

const NAMES: Record<string, string> = { IT: 'Italy', DE: 'Germany', FR: 'France', ES: 'Spain', UK: 'the UK' }
/** Days without a carrier, by country: the ones that every region has. */
export function holidaysOf(country: string, y: number): Array<{ day: string; name: string }> {
  const easter = easterSunday(y), monday = { day: addDays(easter, 1), name: 'Easter Monday' }, friday = { day: addDays(easter, -2), name: 'Good Friday' }
  const all = { newYear: { day: on(y, 1, 1), name: 'New Year' }, christmas: { day: on(y, 12, 25), name: 'Christmas' }, labour: { day: on(y, 5, 1), name: 'Labour Day' } }
  switch (country) {
    case 'IT': return [all.newYear, { day: on(y, 1, 6), name: 'Epiphany' }, monday, { day: on(y, 4, 25), name: 'Liberation Day' }, all.labour, { day: on(y, 6, 2), name: 'Republic Day' }, { day: on(y, 8, 15), name: 'Ferragosto' }, ...(y >= 2026 ? [{ day: on(y, 10, 4), name: 'St Francis' }] : []), { day: on(y, 11, 1), name: 'All Saints' }, { day: on(y, 12, 8), name: 'Immaculate Conception' }, all.christmas, { day: on(y, 12, 26), name: 'St Stephen' }]
    case 'DE': return [all.newYear, friday, monday, all.labour, { day: addDays(easter, 39), name: 'Ascension Day' }, { day: addDays(easter, 50), name: 'Whit Monday' }, { day: on(y, 10, 3), name: 'German Unity Day' }, all.christmas, { day: on(y, 12, 26), name: 'Second day of Christmas' }]
    case 'FR': return [all.newYear, monday, all.labour, { day: on(y, 5, 8), name: 'Victory Day' }, { day: addDays(easter, 39), name: 'Ascension Day' }, { day: on(y, 7, 14), name: 'Bastille Day' }, { day: on(y, 8, 15), name: 'Assumption' }, { day: on(y, 11, 1), name: 'All Saints' }, { day: on(y, 11, 11), name: 'Armistice Day' }, all.christmas]
    case 'ES': return [all.newYear, { day: on(y, 1, 6), name: 'Epiphany' }, friday, all.labour, { day: on(y, 8, 15), name: 'Assumption' }, { day: on(y, 10, 12), name: 'National Day' }, { day: on(y, 11, 1), name: 'All Saints' }, { day: on(y, 12, 6), name: 'Constitution Day' }, { day: on(y, 12, 8), name: 'Immaculate Conception' }, all.christmas]
    default: return []
  }
}

/** Moon days are known only about; the years that are not in the list show nothing. */
const CHINESE_NEW_YEAR: Record<number, string> = { 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03' }
/** When the factories of a country close for long, for the year of the feast: the first day and about how many days. Null: nothing is known. */
export const factoriesClosed = (country: string | null | undefined, year: number): { from: string; days: number; feast: string } | null =>
  /^(CN|CHINA)$/i.test(country?.trim() ?? '') && CHINESE_NEW_YEAR[year] ? { from: CHINESE_NEW_YEAR[year], days: 14, feast: 'Chinese New Year' } : null
const RAMADAN: Record<number, string> = { 2026: '2026-02-18', 2027: '2027-02-08', 2028: '2028-01-28', 2029: '2029-01-16' }

export function salesByRule(market: string, y: number): PublicDay[] {
  const LAW_FR = 'French law (Code de commerce, D310-15-2)'
  if (market === 'IT') {
    let start = addDays(on(y, 1, 6), -1)
    while ([0, 6].includes(weekday(start))) start = addDays(start, -1)
    const summer = nth(y, 7, 6, 1)
    return [
      { key: `sales-IT-winter-${y}`, kind: 'event', market, from: start, text: 'Sales start: Italy', title: 'Winter sales start in Italy', detail: 'Most regions, for about 60 days. A region can choose another day.', source: 'Agreement of the regions. Look at your region' },
      { key: `sales-IT-summer-${y}`, kind: 'event', market, from: summer, text: 'Sales start: Italy', title: 'Summer sales start in Italy', detail: 'Most regions, for about 60 days. A region can choose another day.', source: 'Agreement of the regions. Look at your region' },
    ]
  }
  if (market === 'FR') {
    const second = nth(y, 1, 3, 2), winter = Number(second.slice(8)) > 12 ? nth(y, 1, 3, 1) : second
    const last = nth(y, 6, 3, -1), summer = Number(last.slice(8)) > 28 ? addDays(last, -7) : last
    return [['Winter', winter] as const, ['Summer', summer] as const].flatMap(([season, start]): PublicDay[] => {
      const end = addDays(start, 27)
      return [
        { key: `sales-FR-${season.toLowerCase()}-${y}`, kind: 'event', market, from: start, text: 'Sales start: France', title: `${season} sales start in France`, detail: `By law from 08:00, until ${longDay(end)}. Some places by the border have other days.`, source: LAW_FR },
        { key: `sales-FR-${season.toLowerCase()}-end-${y}`, kind: 'event', from: end, text: 'Sales end: France', title: `${season} sales end in France`, detail: 'After today no "soldes" by law.', source: LAW_FR },
      ]
    })
  }
  if (market === 'ES') return [{ key: `sales-ES-winter-${y}`, kind: 'event', market, from: on(y, 1, 7), text: 'Sales start: Spain', title: 'Winter sales start in Spain', detail: 'No date by law. Most shops start the day after Epiphany.', source: 'Custom' }]
  if (market === 'DE') return [{ key: `sales-DE-winter-${y}`, kind: 'event', market, from: nth(y, 1, 1, -1), text: 'Sale week: Germany', title: 'Winter sale week in Germany', detail: 'No date by law. By custom the last week of January.', source: 'Custom' }]
  return []
}

/** `suppliers`: how many suppliers the business has in each country: their long holidays matter. */
export function publicDays(years: readonly number[], markets: readonly string[], home: string, suppliers: ReadonlyMap<string, number>): PublicDay[] {
  const out: PublicDay[] = []
  for (const y of years) {
    // One line for a day that is free in many countries.
    const free = new Map<string, { names: Set<string>; where: string[] }>()
    for (const c of [...new Set([home, ...markets])]) for (const h of holidaysOf(c, y)) { const d = free.get(h.day) ?? { names: new Set(), where: [] }; d.names.add(h.name); d.where.push(c); free.set(h.day, d) }
    for (const [day, { names, where }] of free) {
      const name = [...names][0], here = where.includes(home)
      out.push({ key: `holiday-${day}`, kind: 'carrier', from: day, text: here ? `${name}: no pick-up` : `${name}: ${where.join(', ')}`, title: here ? `${name}: no carrier comes` : `${name}: no delivery in ${where.map((c) => NAMES[c] ?? c).join(' and ')}`, detail: `A public holiday in ${where.map((c) => NAMES[c] ?? c).join(', ')}. ${here ? 'Orders of this day leave on the next working day.' : 'Parcels arrive a day later there.'}`, source: 'Public holidays' })
    }
    for (const m of markets) out.push(...salesByRule(m, y))
    const thanks = nth(y, 11, 4, 4)
    out.push(
      { key: `valentine-${y}`, kind: 'event', from: on(y, 2, 14), text: "Valentine's day", title: "Valentine's day", detail: 'Gifts must leave some days before.', source: 'Every year' },
      { key: `black-friday-${y}`, kind: 'event', from: addDays(thanks, 1), text: 'Black Friday', title: 'Black Friday', detail: 'The strongest days of the year for most shops.', source: 'The day after the fourth Thursday of November' },
      { key: `cyber-monday-${y}`, kind: 'event', from: addDays(thanks, 4), text: 'Cyber Monday', title: 'Cyber Monday', detail: 'The Monday after Black Friday.', source: 'Every year' },
    )
    const china = suppliers.get('CN') ?? 0
    if (china && CHINESE_NEW_YEAR[y]) out.push({ key: `chinese-new-year-${y}`, kind: 'event', from: CHINESE_NEW_YEAR[y], text: 'Chinese New Year', title: 'Chinese New Year', detail: `Factories in China are closed for about 2 weeks. You have ${china} ${china === 1 ? 'supplier' : 'suppliers'} there: order before it.`, source: 'The Chinese calendar' })
    const ramadan = ['PK', 'BD', 'TR', 'ID', 'EG', 'MA', 'TN'].reduce((n, c) => n + (suppliers.get(c) ?? 0), 0)
    if (ramadan && RAMADAN[y]) out.push({ key: `ramadan-${y}`, kind: 'event', from: RAMADAN[y], text: 'Ramadan starts', title: `Ramadan starts, about ${longDay(RAMADAN[y])}`, detail: `It depends on the moon and lasts about 30 days. ${ramadan} of your suppliers may work fewer hours.`, source: 'About. It depends on the moon' })
  }
  return out
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** What a business in Italy sends in: VAT each month, Intrastat, OSS each quarter. Another home country: only OSS (its own days are not known here). */
export function taxDays(years: readonly number[], home: string): PublicDay[] {
  const ASK = 'Tax calendar. Ask your accountant'
  return years.flatMap((y) => MONTHS.flatMap((_, i): PublicDay[] => {
    const m = i + 1, before = MONTHS[(i + 11) % 12], out: PublicDay[] = []
    if (home === 'IT') {
      // Everything due from 1 to 20 August may be paid until the 20th.
      const vat = nextWorkday(on(y, m, m === 8 ? 20 : 16))
      out.push({ key: `vat-${y}-${pad(m)}`, kind: 'tax', from: vat, text: `VAT for ${before}`, title: `Pay the VAT for ${before}`, detail: 'If you pay each month. By quarter: 16 May, 20 August, 16 November and 16 March.', source: ASK })
      out.push({ key: `intrastat-${y}-${pad(m)}`, kind: 'tax', from: nextWorkday(on(y, m, 25)), text: `Intrastat ${before}`, title: `Send Intrastat for ${before}`, detail: 'The list of goods to other EU countries, if you must send it.', source: ASK })
      if (m === 12) out.push({ key: `vat-advance-${y}`, kind: 'tax', from: nextWorkday(on(y, 12, 27)), text: 'VAT advance', title: 'Pay the VAT advance for December', detail: 'The advance of the last VAT payment of the year.', source: ASK })
    }
    // Also on a weekend: the EU does not move this one.
    if ([1, 4, 7, 10].includes(m)) out.push({ key: `oss-${y}-${pad(m)}`, kind: 'tax', from: addDays(on(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1), -1), text: 'OSS, last quarter', title: `OSS return, ${MONTHS[(i + 9) % 12]} to ${before}`, detail: 'VAT of sales to buyers in other EU countries.', source: 'EU rule: the last day of the month after the quarter. Ask your accountant' })
    return out
  }))
}
