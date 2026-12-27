/**
 * FU.5 — Italian B2C corrispettivi telematici (telematic receipts).
 *
 * Italian B2C sales don't use FatturaPA — that's B2B-only. B2C
 * sales must instead be submitted as corrispettivi telematici to
 * Agenzia delle Entrate, transmitted via a Registratore Telematico
 * (RT, electronic cash register, can be virtual for online sales).
 *
 * The submission is a DAILY summary, not per-transaction:
 *   - Aggregate all B2C sales for a given date
 *   - Group by VAT rate (22% / 10% / 4% / 0% with Natura)
 *   - Emit imponibile + imposta per group
 *   - Submit to RT before 12 days after sale date (legal window)
 *
 * Why XAVIA needs this even on Amazon:
 *   - Amazon handles VAT/MOSS on cross-EU B2C ("marketplace
 *     facilitator regime") so Amazon orders are out-of-scope
 *   - Shopify direct B2C IS Xavia's responsibility — Shopify
 *     isn't a marketplace facilitator under Italian law for IT
 *     domestic sales
 *   - eBay similar — facilitator for cross-EU but not domestic IT
 *
 * Scope of this commit:
 *   ✓ Aggregate B2C orders by date + VAT rate
 *   ✓ Generate the daily summary as XML (simplified tracciato;
 *     real Agenzia delle Entrate format requires RT vendor's
 *     specific schema variant — sandbox-test against the
 *     operator's chosen RT before flipping to production)
 *   ✓ Env-flag-gated dispatch stub
 *   ✓ Endpoint to download for manual upload to RT
 *
 * Out of scope (follow-up):
 *   - Real RT vendor integration (XML format varies per vendor —
 *     Custom, Olivetti, RCH, etc. all expose subtly different
 *     schemas; commercial integration is its own engagement)
 *   - Inbound ack handling (RT issues a "ricevuta" which Nexus
 *     should record on FiscalCorrispettivo.providerAckId)
 *   - Daily auto-dispatch cron (today operator triggers manually)
 *   - Closure-of-day (chiusura) workflow when RT requires explicit
 *     end-of-day stamping
 */

import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { requireCompanyIdentity } from './business-identity.service.js'
import { logger } from '../utils/logger.js'
import { drawPaper, goodsOf, OWN_DAYS_FROM, paperOf, vatOfItem, type PaperSums } from './fiscal-paper.js'
import { addDays, businessPlace, startOf } from './numbers/period.js'
import { readRefunds } from './numbers/refunds.js'
import { readingContext, SOLD_WHERE } from './numbers/sales.js'
import { areaOf } from './numbers/vat.js'
import { centsOf, MONEY_ITEM_SELECT, MONEY_ORDER_SELECT, oldLineAmount } from './orders/line-money.js'
import { shipToOf } from './orders/ship-to.js'
import { countsWhatWasPaid, paperRule } from './paper-rule.js'

const ENABLED = process.env.NEXUS_ENABLE_CORRISPETTIVI_DISPATCH === 'true'

export interface CorrispettiviDailyResult {
  date: string // YYYY-MM-DD
  xml: string
  filename: string
  orderCount: number
  byRate: Array<{ rate: number; imponibile: number; imposta: number }>
  totalImponibile: number
  totalImposta: number
  grandTotal: number
  /** Orders whose channel sent no total: they stand at the full price of their lines, and a person must look. */
  toCheck: Array<{ orderId: string; orderNo: string }>
  /** Orders inside whose buyer nobody marked as private or company. */
  notMarked: number
  /** Orders of the day that are not inside, each with its reason. The file is complete, or it says what is missing. */
  outside: TakingsOutside[]
  /** What went back on this day to the buyers of these takings, in euro. The file never takes it off; it says it. */
  paidBack: number
}

export interface Takings { byRate: Array<{ rate: number; imponibile: number; imposta: number }>; totalImponibile: number; totalImposta: number; toCheck: CorrispettiviDailyResult['toCheck'] }

function fmtDecimal(n: number): string {
  return n.toFixed(2)
}

function escapeXml(s: unknown): string {
  if (s == null) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// The issuer (P.IVA, codice fiscale, RT matricola) is the business the day belongs to: its company identity
// (business-identity.service: Settings › Company, then NEXUS_ISSUER_* / NEXUS_RT_MATRICOLA for Xavia). Without a
// P.IVA the day is refused: never reported under another business's or a made-up number.

// Channels Xavia is responsible for direct VAT settlement on:
//   SHOPIFY (always; not a facilitator under IT law for domestic)
//   MANUAL  (offline sales operator entered)
// Excluded:
//   AMAZON  (marketplace facilitator regime)
//   EBAY    (facilitator for cross-EU; we conservatively exclude
//            all eBay since the per-marketplace gate isn't set on
//            Order rows yet — operators can include manually)
export const RESPONSIBLE_CHANNELS = ['SHOPIFY', 'MANUAL'] as const

/** The orders to look at for the takings; the caller adds the day, and `takingsPlaceOf` says of each if it is inside. */
export const TAKINGS_ORDERS = {
  channel: { in: [...RESPONSIBLE_CHANNELS] },
  // An order that left and was paid back whole later stays in the takings of its day (numbers/sales.ts): see `takingsPaidBack`.
  ...SOLD_WHERE,
  // The parcel of a swap (another size in place of one that comes back) is no sale: nobody pays for it.
  replacesReturnId: null,
} satisfies Prisma.OrderWhereInput
export const TAKINGS_SELECT = {
  id: true, channelOrderId: true, purchaseDate: true, createdAt: true, currencyCode: true, status: true, deletedAt: true, marketplace: true, fiscalKind: true, partitaIva: true, shippingAddress: true, ...MONEY_ORDER_SELECT,
  items: { select: { sku: true, orderedSku: true, itVatRatePct: true, ...MONEY_ITEM_SELECT } },
} satisfies Prisma.OrderSelect
export type TakingsOrder = Prisma.OrderGetPayload<{ select: typeof TAKINGS_SELECT }>

/**
 * WHICH ORDERS ARE INSIDE: sold to a private buyer at home, paid in euro, not in the recycle bin, not cancelled. An order of the
 * shop that left and was paid back later was a sale of its day, and stays: the money that went back is said on its own day
 * (`takingsPaidBack`). PAID_BACK is only an order whose state here is REFUNDED; no writer of the shop sets that.
 *
 * Private is who has no VAT number and no company name, also when nobody marked the buyer: the shop never says it. A mark by a
 * person wins over the name, but not over the country: a parcel to Switzerland is no Italian sale, whoever buys it. Until 25
 * December 2026 only the mark was asked (`wasInside`): orders of the shop were missing without a word, and orders to other
 * countries, dollars and the bin stood inside. The address is the one the channel sent, as on an invoice.
 */
export type TakingsWhy = 'BIN' | 'PAID_BACK' | 'COMPANY' | 'ABROAD' | 'AREA' | 'NO_COUNTRY' | 'OTHER_MONEY'
export interface TakingsOutside { why: TakingsWhy; orders: Array<{ id: string; number: string; /** Cents in its own money; null: the channel sent no total. */ paid: number | null; currency: string }> }

/** A company buys: marked so, or not marked as private and with a VAT number or a company name. ONE rule, for the takings and for the list of invoices (numbers/tax.ts). Pure. */
export const isCompanyBuyer = (order: Pick<TakingsOrder, 'fiscalKind' | 'partitaIva' | 'shippingAddress'>): boolean =>
  order.fiscalKind === 'B2B' || (order.fiscalKind !== 'B2C' && !!(order.partitaIva?.trim() || shipToOf({ shippingAddress: order.shippingAddress }).company))

type PlacedOrder = Pick<TakingsOrder, 'channel' | 'status' | 'deletedAt' | 'marketplace' | 'fiscalKind' | 'partitaIva' | 'shippingAddress' | 'currencyCode'>
/** Why an order is not inside; null = it is. `home`: the country of the business. Pure. */
export function takingsPlaceOf(order: PlacedOrder, home: string): TakingsWhy | null {
  if (order.deletedAt) return 'BIN'
  if (order.status === 'REFUNDED') return 'PAID_BACK'
  if (isCompanyBuyer(order)) return 'COMPANY'
  const to = shipToOf({ shippingAddress: order.shippingAddress })
  const code = to.countryCode ?? (order.marketplace === 'IT' ? 'IT' : null)
  const country = code === 'GB' ? 'UK' : code
  // Sold over the counter, or fetched from the shop, and marked as private: no parcel goes anywhere, so no country is missing.
  if (!country && (order.channel === 'EBAY' || order.fiscalKind !== 'B2C')) return 'NO_COUNTRY'
  if (country && country !== home) return 'ABROAD'
  if (areaOf(country, to.postalCode, to.city)) return 'AREA'
  return (order.currencyCode ?? 'EUR') === 'EUR' ? null : 'OTHER_MONEY'
}
/** eBay beside the file: a person adds these sums by hand (insights/takings.ts). Paid back later, it was a sale all the same. */
export const EBAY_SALES = { channel: 'EBAY', deletedAt: null, status: { not: 'CANCELLED' } } satisfies Prisma.OrderWhereInput
/** Which of these orders stand in the takings: in the file of their day, or in the eBay sums beside it. `home`: the country of the business. */
export async function takingsWith(ids: readonly string[], home: string): Promise<Map<string, 'FILE' | 'EBAY'>> {
  const orders = ids.length ? await prisma.order.findMany({ where: { id: { in: [...ids] }, OR: [TAKINGS_ORDERS, EBAY_SALES] }, select: TAKINGS_SELECT }) : []
  const held = new Map<string, 'FILE' | 'EBAY'>()
  for (const o of orders) {
    const ebay = o.channel === 'EBAY'
    if (takingsPlaceOf(ebay ? { ...o, status: 'DELIVERED' } : o, home) || (ebay && !((centsOf(o.totalPrice) ?? 0) > 0))) continue
    held.set(o.id, ebay ? 'EBAY' : 'FILE')
  }
  return held
}
/** The rule of the file until 25 December 2026, to say beside a day what it said then. */
export const wasInside = (o: Pick<TakingsOrder, 'status' | 'marketplace' | 'fiscalKind'>): boolean => o.status !== 'REFUNDED' && o.status !== 'CANCELLED' && (o.fiscalKind === 'B2C' || (o.marketplace === 'IT' && o.fiscalKind === null))

const WHY_ORDER: TakingsWhy[] = ['NO_COUNTRY', 'OTHER_MONEY', 'AREA', 'ABROAD', 'COMPANY', 'PAID_BACK', 'BIN']
/** The orders of a day in two parts: what the file holds, and what it leaves out with the reason. Pure. */
export function splitTakings<T extends TakingsOrder>(orders: readonly T[], home: string): { inside: T[]; notMarked: T[]; outside: TakingsOutside[] } {
  const placed = orders.map((order) => ({ order, why: takingsPlaceOf(order, home) }))
  const inside = placed.filter((p) => !p.why).map((p) => p.order)
  return {
    inside, notMarked: inside.filter((o) => o.fiscalKind === null),
    outside: WHY_ORDER.map((why) => ({ why, orders: placed.filter((p) => p.why === why).map(({ order: o }) => ({ id: o.id, number: o.channelOrderId, paid: centsOf(o.totalPrice) || null, currency: o.currencyCode ?? 'EUR' })) })).filter((o) => o.orders.length),
  }
}

const cents = (n: number) => Math.round(n * 100) / 100

/** The takings of these orders: what the buyers paid, less discounts and with the shipping, by VAT rate. */
export const takingsOf = (orders: readonly TakingsOrder[]): Takings => added(orders, orders.map((o) => paperOf(o)))
/** The goods only, each line at its right full price. For eBay, which stands beside the file; the file itself: oldTakingsOf. */
export const goodsTakingsOf = (orders: readonly TakingsOrder[]): Takings => added(orders, orders.map((o) => goodsOf(o)))
function added(orders: readonly TakingsOrder[], papers: readonly PaperSums[]): Takings {
  const day = drawPaper({ rule: 'PAID', currency: 'EUR', totalCents: papers.reduce((s, p) => s + p.totalCents, 0), discountCents: 0, lines: papers.flatMap((p) => p.lines), notes: [] })
  return {
    byRate: [...day.byRate].sort((a, b) => b[0] - a[0]).map(([rate, sum]) => ({ rate, imponibile: sum.net, imposta: sum.vat })), totalImponibile: day.net, totalImposta: day.vat,
    toCheck: orders.flatMap((o, i) => (papers[i].notes.includes('NO_TOTAL') ? [{ orderId: o.id, orderNo: o.channelOrderId }] : [])),
  }
}

/** The file of a day while the business counts the goods only, as it always was: price × pieces, no discount, no shipping. */
export function oldTakingsOf(orders: readonly TakingsOrder[]): Takings {
  const byRate = new Map<number, { imponibile: number; imposta: number }>()
  let [totalImponibile, totalImposta] = [0, 0]
  for (const it of orders.flatMap((o) => o.items)) {
    const gross = oldLineAmount(it)
    const rate = vatOfItem(it)
    const net = rate > 0 ? gross / (1 + rate / 100) : gross
    const slot = byRate.get(rate) ?? { imponibile: 0, imposta: 0 }
    byRate.set(rate, { imponibile: slot.imponibile + net, imposta: slot.imposta + (gross - net) })
    totalImponibile += net
    totalImposta += gross - net
  }
  return { byRate: [...byRate].sort((a, b) => b[0] - a[0]).map(([rate, v]) => ({ rate, imponibile: cents(v.imponibile), imposta: cents(v.imposta) })), totalImponibile, totalImposta, toCheck: [] }
}

/** A day of takings, first and last moment: from 2027 on by the clock of the business, before that in UTC, as its file always said it (`paperDay`). */
export const takingsDay = (date: string, timeZone: string) => {
  const begins = (day: string) => (day < OWN_DAYS_FROM ? new Date(`${day}T00:00:00Z`) : startOf(day, timeZone))
  return { start: begins(date), end: new Date(begins(addDays(date, 1)).getTime() - 1) }
}

/**
 * Money that went back to the buyers of these takings, whole or a part, in cents by the day it went back (the days of the file: `takingsDay`).
 * No file ever took it off, so a person must be able to see it: on the page, in the list for the accountant and in the words of the file.
 */
export async function takingsPaidBack(from: Date, to: Date): Promise<Map<string, number>> {
  const ctx = await readingContext()
  const [end, turn] = [new Date(to.getTime() + 1), startOf(OWN_DAYS_FROM, ctx.place.timeZone)]
  const read = async (from: Date, to: Date, timeZone: string) => (from < to ? (await readRefunds({ from, to }, { ...ctx, place: { ...ctx.place, timeZone } }, RESPONSIBLE_CHANNELS)).lines : [])
  const lines = [...await read(from, end < turn ? end : turn, 'UTC'), ...await read(from > turn ? from : turn, end, ctx.place.timeZone)]
  const ids = [...new Set(lines.flatMap((l) => l.orderId ?? []))]
  const orders = ids.length ? await prisma.order.findMany({ where: { ...TAKINGS_ORDERS, id: { in: ids } }, select: TAKINGS_SELECT }) : []
  const inside = new Set(orders.filter((o) => !takingsPlaceOf(o, ctx.place.country)).map((o) => o.id))
  const byDay = new Map<string, number>()
  for (const l of lines) if (l.orderId && inside.has(l.orderId)) byDay.set(l.day, (byDay.get(l.day) ?? 0) + (l.paidEur ?? 0))
  return byDay
}

/**
 * Aggregate B2C orders for a given date + emit the daily summary.
 *
 * Eligibility:
 *   - a private buyer at home, paid in euro, not in the bin, not cancelled: `takingsPlaceOf`. Everything else of the day
 *     is named in `outside` and in the first words of the file
 *   - Order.purchaseDate (or createdAt fallback) within the day
 *   - Marketplace facilitator orders (Amazon all marketplaces, eBay
 *     cross-EU) are EXCLUDED — those are reported by the platform
 *     under the marketplace facilitator regime
 */
export async function generateCorrispettiviDaily(
  date: string, // YYYY-MM-DD
): Promise<CorrispettiviDailyResult> {
  const legal = await requireCompanyIdentity(['vat'], 'the daily corrispettivi')
  const ISSUER = { vatNumber: legal.vatNumber ?? '', fiscalCode: legal.fiscalCode, rtMatricola: legal.rtMatricola }
  const place = await businessPlace()
  const { start, end } = takingsDay(date, place.timeZone)
  const within = { gte: start, lte: end }
  const [allOrders, rule, backByDay] = await Promise.all([
    prisma.order.findMany({ where: { ...TAKINGS_ORDERS, AND: [{ OR: [{ purchaseDate: within }, { purchaseDate: null, createdAt: within }] }] }, select: TAKINGS_SELECT }),
    paperRule(), takingsPaidBack(start, end),
  ])
  const paidBack = (backByDay.get(date) ?? 0) / 100
  const { inside: dayOrders, notMarked, outside } = splitTakings(allOrders, place.country)
  const paidCounts = countsWhatWasPaid(rule, date)
  // The goods only, until a person turned on that shipping and discounts count (paper-rule.ts), and then from the next day on.
  // A day of before is not changed: its file may be with the tax office already.
  const { byRate, totalImponibile, totalImposta, toCheck } = paidCounts ? takingsOf(dayOrders) : oldTakingsOf(dayOrders)
  const grandTotal = totalImponibile + totalImposta

  // XML — simplified tracciato. The real Agenzia delle Entrate
  // format expected by an RT depends on the vendor (Custom /
  // Olivetti / RCH / etc.); this is a reasonable starting shape
  // that captures the same data and survives a JSON-equivalent
  // ingest by most RT software. Sandbox-test against the
  // operator's chosen RT before production submission.
  const filename = `corrispettivi_${ISSUER.vatNumber.replace(/^IT/i, '')}_${date}.xml`
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!--
${ruleWords(paidCounts, notMarked.length, outside, paidBack).map((line) => `  ${line}`).join('\n')}
-->
<CorrispettiviGiornalieri xmlns="http://nexus-commerce.example/corrispettivi/v1">
  <Emittente>
    <PartitaIva>${escapeXml(ISSUER.vatNumber.replace(/^IT/i, ''))}</PartitaIva>
    <CodiceFiscale>${escapeXml(ISSUER.fiscalCode)}</CodiceFiscale>
    ${ISSUER.rtMatricola ? `<MatricolaRT>${escapeXml(ISSUER.rtMatricola)}</MatricolaRT>` : ''}
  </Emittente>
  <Riepilogo data="${escapeXml(date)}" numeroOperazioni="${dayOrders.length}">
    ${byRate
      .map(
        (g) => `<TotaleAliquota aliquota="${fmtDecimal(g.rate)}">
      <Imponibile>${fmtDecimal(g.imponibile)}</Imponibile>
      <Imposta>${fmtDecimal(g.imposta)}</Imposta>
    </TotaleAliquota>`,
      )
      .join('\n    ')}
    <TotaleImponibile>${fmtDecimal(totalImponibile)}</TotaleImponibile>
    <TotaleImposta>${fmtDecimal(totalImposta)}</TotaleImposta>
    <TotaleGenerale>${fmtDecimal(grandTotal)}</TotaleGenerale>
  </Riepilogo>
</CorrispettiviGiornalieri>
`

  return {
    date,
    xml,
    filename,
    orderCount: dayOrders.length,
    byRate,
    totalImponibile: Math.round(totalImponibile * 100) / 100,
    totalImposta: Math.round(totalImposta * 100) / 100,
    grandTotal: Math.round(grandTotal * 100) / 100,
    toCheck, notMarked: notMarked.length, outside, paidBack,
  }
}

const OUT_WORDS: Record<TakingsWhy, [italian: string, english: string]> = {
  NO_COUNTRY: ['paese non noto', 'no country known'], OTHER_MONEY: ['altra moneta', 'other money'], AREA: ['Livigno o Campione', 'Livigno or Campione'], ABROAD: ['altri paesi', 'other countries'],
  COMPANY: ['aziende', 'companies'], PAID_BACK: ['rimborsati per intero', 'paid back whole'], BIN: ['nel cestino di Nexus', 'in the recycle bin of Nexus'],
}
/** The first words of the file: which rule made it, and what is not inside. No "--": it would end an XML comment. */
function ruleWords(paidCounts: boolean, notMarked: number, outside: readonly TakingsOutside[], paidBack: number): string[] {
  const money = (o: TakingsOutside) => (o.why === 'OTHER_MONEY' ? ` (${[...new Set(o.orders.map((x) => x.currency))].map((c) => `${o.orders.filter((x) => x.currency === c).length} in ${c}`).join(', ')})` : '')
  const out = (language: 0 | 1) => outside.map((o) => `${OUT_WORDS[o.why][language]}: ${o.orders.length}${money(o)}`).join('; ')
  return [
    `Regola di questo file: vendite del negozio e inserite a mano, a privati in Italia, in euro. ${paidCounts ? 'Quanto il cliente ha pagato, con spedizione e meno sconti.' : 'Solo la merce a prezzo pieno, senza spedizione e sconti.'}`,
    ...(notMarked ? [`Dentro, ma nessuno ha segnato il cliente come privato o azienda: ${notMarked}.`] : []), `Non dentro: ${out(0) || 'niente'}. Gli ordini eBay e Amazon non sono mai qui.`,
    ...(paidBack ? [`Rimborsato ai clienti in questo giorno, non tolto qui: ${fmtDecimal(paidBack)}.`] : []),
    `Rule of this file: sales of the shop and typed in, to private buyers in Italy, in euro. ${paidCounts ? 'What the buyer paid, with shipping and less discounts.' : 'The goods only, at full price, without shipping and discounts.'}`,
    ...(notMarked ? [`Inside, but nobody marked the buyer as private or company: ${notMarked}.`] : []), `Not inside: ${out(1) || 'nothing'}. Orders of eBay and Amazon are never here.`,
    ...(paidBack ? [`Paid back to buyers on this day, not taken off here: ${fmtDecimal(paidBack)}.`] : []),
  ].map((line) => line.replace(/-{2,}/g, '-'))
}

/**
 * Stub for RT dispatch. Like the F.4 SDI dispatch, real
 * implementation goes through whichever RT vendor the operator
 * is registered with — each has its own auth/format/
 * acknowledgement loop.
 */
export async function dispatchCorrispettiviDaily(date: string): Promise<{
  status: 'PENDING' | 'SENT' | 'NOT_IMPLEMENTED'
  message: string
  orderCount?: number
}> {
  const result = await generateCorrispettiviDaily(date)

  if (!ENABLED) {
    logger.info('corrispettivi: dryRun', {
      date,
      orderCount: result.orderCount,
      grandTotal: result.grandTotal,
    })
    return {
      status: 'PENDING',
      message:
        'dryRun: corrispettivi summary generated locally but not transmitted to RT. Set NEXUS_ENABLE_CORRISPETTIVI_DISPATCH=true and ship the RT-vendor integration to actually submit.',
      orderCount: result.orderCount,
    }
  }

  return {
    status: 'NOT_IMPLEMENTED',
    message:
      'Real RT dispatch not implemented in this commit. Follow-up: pick an RT vendor (Custom / Olivetti / RCH / virtual cloud RT), wire their REST + auth, handle the ricevuta callback. Until then, download the XML and upload manually via the vendor portal.',
  }
}
