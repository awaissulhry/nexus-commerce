import { LEATHER_NAME, type ReaderLocale, leatherNameIn, namedFor, productNamesIn } from '../../platform/portal/product-name'
import { createHash } from 'node:crypto'
import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { DEFAULT_STEP_FROMS, priceText, upToOf } from '@nexus/factory-domain/pricing/agreed'
import type { AgreedRef, AgreedSheetView } from '@nexus/factory-domain/pricing/contracts'
import type { CommandTx } from '../../core/command'
import { agreedBeforeOffers } from './agreed-or-list'

/**
 * owr-s4-2 steps 2.1–2.2 — ONE CUSTOMER'S AGREED SHEET, as both doors read it (§ Shape `AgreedSheet`; design § 5e, prototype sheet.js
 * `priceGrid`): its quantity steps (the columns), its rows (a product in a leather, R19 a), one cell per step, the counts of the card's
 * bar, the last row's choices and the lines that use each row. Reads only; the caller holds the door's rights and the price grain,
 * and asks only for customers it reaches (the brand wall: every query here names its customers).
 *
 *   the year        `sheetYearsOf`: a year asked is that year. None asked: the year of today when the customer has steps in it, else
 *                   the latest EARLIER year that has (the prices that still hold, lead 68 answer 6: no cliff on 1 January), else
 *                   today's year. No automatic copy.
 *   the steps       the customer's stored steps of the year, by quantity. A year never started has the three steps every year
 *                   starts with (1 – 50 · 51 – 100 · 101 and more) at version 0, NOT stored: their ids are worked out from the
 *                   customer, the year and the quantity (`defaultStepId`), so the first office write stores them under the same ids
 *                   (`ensureSteps`) and a cell typed on the screen still names its step.
 *   the rows        every product + leather with a price (OFFER or AGREED) or an OPEN ask of the year, in the order they came (the
 *                   prototype adds rows at the end), then a row only just added (`extra`: the office's "Add this product" has no
 *                   price yet and no table of its own — it lives by its prices).
 *   a cell          its price, state and version; the customer's open ask on that step, else an open ask on the whole row (one that
 *                   names no step: "Ask the factory for a price" on a year with no saved steps).
 *   the counts      agreed and offered cells, and cells with an ask (as the prototype counts them).
 *   the choices     every product + leather the customer may get a price for: a product of the customer's company or of every
 *                   company, never another customer's private label, not archived, offering an ACTIVE MATERIAL option group with
 *                   that ACTIVE value — the database's own rule (factory_style_offers_material).
 *   lines using it  the customer's order lines in that product + leather: draft and SENT request lines (not taken out) and lines of
 *                   orders not cancelled (their leather is their MATERIAL option).
 */

type Reader = FactoryClient | CommandTx

export interface SheetParty {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly companyId: string | null
}

export interface StepRow {
  readonly id: string
  readonly fromQty: number
  readonly seq: number
  readonly version: number
  /** Stored (AgreedPriceStep); false: one of the three steps a year starts with, not stored yet. */
  readonly saved: boolean
}

const key = (partyId: string, year: number): string => `${partyId}|${year}`
export const refKey = (ref: AgreedRef): string => `${ref.styleId}|${ref.materialValueId ?? ''}`

/** The id of a step a year starts with (not stored yet): the same for the same customer, year and quantity (a v5-shaped uuid). */
export function defaultStepId(partyId: string, year: number, fromQty: number): string {
  const hex = createHash('sha256').update(`agreed-price-step|${partyId}|${year}|${fromQty}`).digest('hex')
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The three steps a year starts with, not stored (version 0). */
export const defaultSteps = (partyId: string, year: number): StepRow[] => DEFAULT_STEP_FROMS.map((fromQty, seq) => ({ id: defaultStepId(partyId, year, fromQty), fromQty, seq, version: 0, saved: false }))

/** The stored steps of these customers' years, by quantity. */
async function storedStepsOf(db: Reader, pairs: readonly { readonly partyId: string; readonly year: number }[]): Promise<Map<string, StepRow[]>> {
  const out = new Map<string, StepRow[]>()
  if (pairs.length === 0) return out
  const rows = await db.agreedPriceStep.findMany({ where: { OR: pairs.map((pair) => ({ partyId: pair.partyId, year: pair.year })) }, select: { id: true, partyId: true, year: true, fromQty: true, seq: true, version: true }, orderBy: [{ fromQty: 'asc' }, { id: 'asc' }] })
  for (const row of rows) out.set(key(row.partyId, row.year), [...(out.get(key(row.partyId, row.year)) ?? []), { id: row.id, fromQty: row.fromQty, seq: row.seq, version: row.version, saved: true }])
  return out
}

/** One customer's steps of a year: the stored ones, else the three a year starts with (not stored). */
export async function stepsOf(db: Reader, partyId: string, year: number): Promise<StepRow[]> {
  return (await storedStepsOf(db, [{ partyId, year }])).get(key(partyId, year)) ?? defaultSteps(partyId, year)
}

/**
 * The steps, stored: a year never started gets its three steps now, under the ids the screen read (inside the caller's command). No
 * person (actorId null: the customer's portal, owr-s4-9) leaves createdById out of the write: the portal role holds no grant on it.
 */
export async function ensureSteps(tx: CommandTx, input: { readonly partyId: string; readonly year: number; readonly actorId: string | null; readonly now: Date }): Promise<StepRow[]> {
  const steps = await stepsOf(tx, input.partyId, input.year)
  if (steps.every((step) => step.saved)) return steps
  await tx.agreedPriceStep.createMany({
    data: steps.map((step) => ({ id: step.id, partyId: input.partyId, year: input.year, fromQty: step.fromQty, seq: step.seq, createdAt: input.now, updatedAt: input.now, ...(input.actorId === null ? {} : { createdById: input.actorId }) })),
    skipDuplicates: true,
  })
  return stepsOf(tx, input.partyId, input.year)
}

/**
 * owr-s4-9 — the rows of one customer's year as the sheet draws them (readSheets: every product + leather with a price or an OPEN
 * ask, in the order they came), read from the agreed tables only: the portal's command reads them in the partner scope, which reads
 * no style or option table (and only its own party's rows).
 */
export async function rowRefsOf(db: Reader, partyId: string, year: number): Promise<AgreedRef[]> {
  const prices = await db.agreedPrice.findMany({ where: { partyId, year }, select: { styleId: true, materialValueId: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const asks = await db.agreedPriceAsk.findMany({ where: { partyId, year, state: 'OPEN', styleId: { not: null } }, select: { styleId: true, materialValueId: true, askedAt: true }, orderBy: [{ askedAt: 'asc' }, { id: 'asc' }] })
  const firsts = [...prices.map((row) => ({ at: row.createdAt.getTime(), ref: { styleId: row.styleId, materialValueId: row.materialValueId } })), ...asks.map((row) => ({ at: row.askedAt.getTime(), ref: { styleId: row.styleId!, materialValueId: row.materialValueId } }))].sort((a, b) => a.at - b.at)
  const seen = new Set<string>()
  const out: AgreedRef[] = []
  for (const first of firsts) {
    if (seen.has(refKey(first.ref))) continue
    seen.add(refKey(first.ref))
    out.push(first.ref)
  }
  return out
}

/** The year each customer's sheet shows (see the module's head), and every year any of them has steps in (with today's). */
export async function sheetYearsOf(db: Reader, partyIds: readonly string[], asked: number | undefined, todayYear: number): Promise<{ readonly yearOf: Map<string, number>; readonly years: number[]; /** N33: the years each customer has steps in. */ readonly held: ReadonlyMap<string, readonly number[]> }> {
  const ids = [...new Set(partyIds.filter((partyId) => isUuid(partyId)))]
  const groups = ids.length === 0 ? [] : await db.agreedPriceStep.groupBy({ by: ['partyId', 'year'], where: { partyId: { in: ids } } })
  const years = [...new Set([todayYear, ...groups.map((group) => group.year), ...(asked === undefined ? [] : [asked])])].sort((a, b) => a - b)
  const yearOf = new Map<string, number>()
  for (const partyId of ids) {
    if (asked !== undefined) {
      yearOf.set(partyId, asked)
      continue
    }
    const held = groups.filter((group) => group.partyId === partyId && group.year <= todayYear).map((group) => group.year)
    yearOf.set(partyId, held.length === 0 ? todayYear : Math.max(...held))
  }
  return { yearOf, years, held: new Map(ids.map((partyId) => [partyId, groups.filter((group) => group.partyId === partyId).map((group) => group.year)])) }
}

interface Choice {
  readonly styleId: string
  readonly materialValueId: string
  readonly product: string
  readonly productCode: string
  readonly material: string
  readonly companyId: string | null
  readonly brandPartyId: string | null
  readonly order: string
}

/** Every product + leather any of these customers may get a price for (filtered per customer by `choicesFor`). */
async function choicesOf(db: Reader, styleIds?: readonly string[], locale?: ReaderLocale): Promise<Choice[]> {
  const offers = await db.styleOptionGroup.findMany({
    where: { status: 'ACTIVE', group: { is: { status: 'ACTIVE', takes: 'MATERIAL' } }, style: { is: { status: { not: 'ARCHIVED' } } }, ...(styleIds ? { styleId: { in: [...styleIds] } } : {}) },
    select: { styleId: true, groupId: true, style: { select: { code: true, name: true, companyId: true, brandPartyId: true } } },
  })
  if (offers.length === 0) return []
  const values = await db.optionValue.findMany({ where: { groupId: { in: [...new Set(offers.map((offer) => offer.groupId))] }, status: 'ACTIVE' }, select: { id: true, groupId: true, name: true, nameI18n: true, seq: true } })
  const names = locale ? await productNamesIn(db, [...new Set(offers.map((offer) => offer.styleId))], locale) : null
  const out: Choice[] = []
  for (const offer of offers) {
    for (const value of values.filter((entry) => entry.groupId === offer.groupId)) {
      out.push({
        styleId: offer.styleId,
        materialValueId: value.id,
        product: names?.get(offer.styleId) ?? (offer.style.name?.trim() || offer.style.code),
        productCode: offer.style.code,
        material: leatherNameIn(value, locale),
        companyId: offer.style.companyId,
        brandPartyId: offer.style.brandPartyId,
        order: `${offer.style.code}|${String(value.seq).padStart(6, '0')}|${value.name}`,
      })
    }
  }
  const seen = new Set<string>()
  return out
    .sort((a, b) => a.order.localeCompare(b.order))
    .filter((choice) => {
      const at = `${choice.styleId}|${choice.materialValueId}`
      if (seen.has(at)) return false
      seen.add(at)
      return true
    })
}

/** The choices of one customer (its company or every company's products; never another customer's private label). */
const choicesFor = (choices: readonly Choice[], party: SheetParty, companyId: string | null): Choice[] =>
  choices.filter((choice) => (choice.brandPartyId === null || choice.brandPartyId === party.id) && (choice.companyId === null || companyId === null || choice.companyId === companyId))

/** May this customer get a price for this product + leather (the database's rule, read in the tenant's scope). */
export async function isChoiceOf(db: Reader, party: SheetParty, companyId: string | null, ref: AgreedRef): Promise<boolean> {
  if (ref.materialValueId === null || !isUuid(ref.styleId) || !isUuid(ref.materialValueId)) return false
  return choicesFor(await choicesOf(db, [ref.styleId]), party, companyId).some((choice) => choice.styleId === ref.styleId && choice.materialValueId === ref.materialValueId)
}

/** The lines of each customer that use a product + leather, by `partyId|styleId|materialValueId`. */
async function linesUsingOf(db: Reader, partyIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (partyIds.length === 0) return out
  const add = (partyId: string, styleId: string, valueId: string) => out.set(`${partyId}|${styleId}|${valueId}`, (out.get(`${partyId}|${styleId}|${valueId}`) ?? 0) + 1)
  const requests = await db.portalOrderRequest.findMany({ where: { partyId: { in: [...partyIds] }, status: { in: ['DRAFT', 'SENT'] } }, select: { id: true } })
  if (requests.length > 0) {
    const lines = await db.portalOrderRequestLine.findMany({ where: { requestId: { in: requests.map((request) => request.id) }, removedAt: null, styleId: { not: null }, materialValueId: { not: null } }, select: { partyId: true, styleId: true, materialValueId: true } })
    for (const line of lines) add(line.partyId, line.styleId!, line.materialValueId!)
  }
  const orders = await db.salesOrder.findMany({ where: { partyId: { in: [...partyIds] }, status: { not: 'CANCELLED' } }, select: { id: true } })
  if (orders.length > 0) {
    const lines = await db.salesOrderLine.findMany({ where: { takenOut: false, orderId: { in: orders.map((order) => order.id) } }, select: { id: true, partyId: true, styleId: true } })
    const byId = new Map(lines.map((line) => [line.id, line]))
    const options = lines.length === 0 ? [] : await db.salesOrderLineOption.findMany({ where: { lineId: { in: lines.map((line) => line.id) }, group: { is: { takes: 'MATERIAL' } } }, select: { lineId: true, valueId: true }, orderBy: [{ lineId: 'asc' }, { valueId: 'asc' }] })
    const counted = new Set<string>()
    for (const option of options) {
      if (counted.has(option.lineId)) continue
      counted.add(option.lineId)
      const line = byId.get(option.lineId)
      if (line) add(line.partyId, line.styleId, option.valueId)
    }
  }
  return out
}

export interface SheetAsk {
  /** A customer reads it (its own sheet alone): the products in their language. */
  readonly locale?: ReaderLocale
  /** A customer, the year of its sheet, and the selling company its new prices take (the choices' company). */
  readonly party: SheetParty
  readonly year: number
  readonly companyId: string | null
  /** A row only just added, with no price yet (the office's "Add this product"). */
  readonly extra?: AgreedRef | null
}

/** The sheets of these customers, each of its own year (see the module's head). */
export async function readSheets(db: Reader, asks: readonly SheetAsk[]): Promise<AgreedSheetView[]> {
  if (asks.length === 0) return []
  const locale = asks[0]!.locale
  const pairs = asks.map((ask) => ({ partyId: ask.party.id, year: ask.year }))
  const stored = await storedStepsOf(db, pairs)
  const prices = await db.agreedPrice.findMany({
    where: { OR: pairs },
    select: { id: true, companyId: true, partyId: true, year: true, styleId: true, materialValueId: true, stepId: true, unitPrice: true, state: true, standingPrice: true, version: true, createdAt: true, step: { select: { fromQty: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  // The first price of a new year waits like any other: the one agreed for an earlier year counts until the customer says yes.
  const earlier = await agreedBeforeOffers(db, prices.flatMap((row) => (row.state === 'OFFER' && row.standingPrice === null ? [{ ...row, fromQuantity: row.step.fromQty }] : [])))
  const asked = await db.agreedPriceAsk.findMany({
    where: { OR: pairs, state: 'OPEN', styleId: { not: null } },
    select: { id: true, partyId: true, year: true, styleId: true, materialValueId: true, stepId: true, wish: true, askedAt: true },
    orderBy: [{ askedAt: 'asc' }, { id: 'asc' }],
  })
  const styleIds = [...new Set([...prices.map((row) => row.styleId), ...asked.map((row) => row.styleId!), ...asks.flatMap((ask) => (ask.extra ? [ask.extra.styleId] : []))])].filter((styleId) => isUuid(styleId))
  const valueIds = [...new Set([...prices.map((row) => row.materialValueId), ...asked.flatMap((row) => (row.materialValueId ? [row.materialValueId] : [])), ...asks.flatMap((ask) => (ask.extra?.materialValueId ? [ask.extra.materialValueId] : []))])].filter((valueId) => isUuid(valueId))
  const kept = styleIds.length === 0 ? [] : await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } })
  const styles = new Map((await namedFor(db, kept, locale)).map((style) => [style.id, style]))
  const values = new Map((valueIds.length === 0 ? [] : await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: LEATHER_NAME })).map((value) => [value.id, leatherNameIn(value, locale)]))
  const choices = await choicesOf(db, undefined, locale)
  const using = await linesUsingOf(db, [...new Set(asks.map((ask) => ask.party.id))])

  return asks.map((ask) => {
    const { party, year } = ask
    const steps = stored.get(key(party.id, year)) ?? defaultSteps(party.id, year)
    const stepIds = new Set(steps.map((step) => step.id))
    const froms = steps.map((step) => step.fromQty)
    const ownPrices = prices.filter((row) => row.partyId === party.id && row.year === year && stepIds.has(row.stepId))
    const ownAsks = asked.filter((row) => row.partyId === party.id && row.year === year)
    // The rows, in the order they came: the first price or ask of each product + leather, then the row only just added.
    const order: AgreedRef[] = []
    const seen = new Set<string>()
    const push = (ref: AgreedRef) => {
      if (seen.has(refKey(ref))) return
      seen.add(refKey(ref))
      order.push(ref)
    }
    const firsts = [...ownPrices.map((row) => ({ at: row.createdAt.getTime(), ref: { styleId: row.styleId, materialValueId: row.materialValueId } })), ...ownAsks.map((row) => ({ at: row.askedAt.getTime(), ref: { styleId: row.styleId!, materialValueId: row.materialValueId } }))].sort((a, b) => a.at - b.at)
    for (const first of firsts) push(first.ref)
    if (ask.extra) push(ask.extra)
    let agreed = 0
    let offers = 0
    let askCells = 0
    const rows = order.map((ref) => {
      const style = styles.get(ref.styleId)
      const cells = steps.map((step) => {
        const price = ownPrices.find((row) => row.styleId === ref.styleId && row.materialValueId === ref.materialValueId && row.stepId === step.id) ?? null
        const sameRow = (row: (typeof ownAsks)[number]) => row.styleId === ref.styleId && (row.materialValueId ?? null) === (ref.materialValueId ?? null)
        const open = ownAsks.find((row) => sameRow(row) && row.stepId === step.id) ?? ownAsks.find((row) => sameRow(row) && row.stepId === null) ?? null
        if (price?.state === 'AGREED') agreed++
        if (price?.state === 'OFFER') offers++
        if (open) askCells++
        return {
          stepId: step.id,
          priceId: price?.id ?? null,
          price: asMoney('price', price ? priceText(price.unitPrice.toString()) : null),
          state: price?.state ?? null,
          standing: asMoney('price', price === null ? null : price.standingPrice ? priceText(price.standingPrice.toString()) : earlier.has(price.id) ? priceText(earlier.get(price.id)!) : null),
          ask: open ? { id: open.id, wish: asMoney('price', open.wish === null ? null : priceText(open.wish.toString())), at: toUtcIso(open.askedAt) } : null,
          version: price?.version ?? null,
        }
      })
      return {
        styleId: ref.styleId,
        materialValueId: ref.materialValueId,
        product: { code: style?.code ?? '', name: style?.name?.trim() || style?.code || '', picture: null },
        material: ref.materialValueId === null ? null : (values.get(ref.materialValueId) ?? null),
        cells,
        linesUsing: ref.materialValueId === null ? 0 : (using.get(`${party.id}|${ref.styleId}|${ref.materialValueId}`) ?? 0),
      }
    })
    return {
      party: { id: party.id, code: party.code, name: party.name },
      year,
      currency: 'EUR' as const,
      steps: steps.map((step, index) => ({ id: step.id, from: step.fromQty, upTo: upToOf(froms, index), version: step.version })),
      rows,
      counts: { agreed, offers, asks: askCells },
      choices: choicesFor(choices, party, ask.companyId).map((choice) => ({ styleId: choice.styleId, materialValueId: choice.materialValueId, product: choice.product, productCode: choice.productCode /* owr-s4-ns-16b */, material: choice.material })),
    }
  })
}

/** One customer's sheet of a year (see readSheets). */
export async function readSheet(db: Reader, ask: SheetAsk): Promise<AgreedSheetView> {
  return (await readSheets(db, [ask]))[0]!
}

/** A customer as the sheets name it (its trade name, else its legal name). */
export async function sheetPartiesOf(db: Reader, partyIds: readonly string[]): Promise<SheetParty[]> {
  const ids = [...new Set(partyIds.filter((partyId) => isUuid(partyId)))]
  if (ids.length === 0) return []
  const rows = await db.party.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, legalName: true, tradeName: true, companyId: true } })
  return rows.map((row) => ({ id: row.id, code: row.code, name: row.tradeName?.trim() || row.legalName, companyId: row.companyId }))
}

/**
 * The selling company of a customer's agreed prices: the company of a price it already has, else its own company, else the
 * screen's (the office context's). Null: none known (the write is refused in words).
 */
/** gh-s4 (glitch hunt AP-8): `sellingCompanyOf` for many customers in one read (each one's oldest agreed price, else its company). */
export async function sellingCompaniesOf(db: Reader, parties: readonly SheetParty[], fallback: string | null | undefined): Promise<Map<string, string | null>> {
  if (parties.length === 0) return new Map()
  const oldest = await db.agreedPrice.findMany({ where: { partyId: { in: parties.map((party) => party.id) } }, select: { partyId: true, companyId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], distinct: ['partyId'] })
  const first = new Map(oldest.map((row) => [row.partyId, row.companyId]))
  return new Map(parties.map((party) => [party.id, first.get(party.id) ?? party.companyId ?? fallback ?? null]))
}

export async function sellingCompanyOf(db: Reader, party: SheetParty, fallback: string | null | undefined): Promise<string | null> {
  const existing = await db.agreedPrice.findFirst({ where: { partyId: party.id }, select: { companyId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  return existing?.companyId ?? party.companyId ?? fallback ?? null
}
