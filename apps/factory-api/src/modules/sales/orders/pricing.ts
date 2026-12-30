import { inWords, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors' // B-OL-033: + NotFoundError
import { targetStopIssues } from '../line-checks/target-overrides' // owr-s4-ov4b (A20)
import { toMinorUnits, type CurrencyCode, type MinorUnits } from '@nexus/factory-domain/core/money'
import type { SnapshotHeader, SnapshotLine } from '@nexus/factory-domain/sales/amendments/amendments'
import { isIssueList, madeToMeasureGrid, piecesOf, priceBasisOf, priceText, priceVersion, resolvePrice, sizeGrid, type SaleTaxMode, type SizeInput, type SizeRow } from '@nexus/factory-domain/sales/quotes/quotes'
import { QUOTE_RULE_DEFAULTS } from '@nexus/factory-domain/sales/quotes/rules'
import type { PriceBasis } from '@nexus/factory-domain/tax/vat-summary'
import type { VatTreatment } from '@nexus/factory-domain/tax/vat-treatment'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { chainForQuote, listPriceOf } from '../quotes/list-price' // B-OL-033: + chainForQuote
import { costingCompanyOf, costLine, type SheetCache } from '../quotes/pricing'
import { defaultLineDescription, lineTarget } from '../quotes/lines'
import { quotePartyOf, storedVat, treatmentOfStored, type QuoteParty } from '../quotes/store' // B-OL-033: + quotePartyOf
import type { PriceChain } from '../pricelists/store'
import type { LineRecord, OrderRow, Reader } from './store' // B-OL-033: + OrderRow
import { unitPiece } from './amendments/mtm'
import { keptCount } from './amendments/sizes-to-follow'
import type { LinePick } from '@nexus/factory-domain/sales/configurator/rules'
// owr-s4-1 (step 1.3): the ONE price function's answer prices a new line before the list.
import type { UnitPrice } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import { agreedOnBasis } from '../../pricing/on-basis'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s4-ov4c (A19)
// owr-s2-ov2b (BLOCKS A11, A13): a line's count when its sizes are still to follow.
import { SIZES_TO_FOLLOW_WORDS } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import { TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'

/**
 * The money of an order's lines when the office types them (B-W2a-30): a manual order (manual.ts) and an amendment
 * (amend.ts). The quote module's rules, reused as they are: a line is a style in one active colourway of the company,
 * sizes of the style's range offered as ACTIVE SKUs (sales/quotes `sizeGrid`), its unit price typed or the customer's
 * list price (B-W2a-19 price chain; on the order's basis), costed from its style revision's sheet (the RELEASED one,
 * else the newest draft: an estimate); the order's VAT treatment for every line; one rounding per figure
 * (sales/quotes `priceVersion`). A line the order already had keeps its cost per piece (the cost it was sold with).
 */

/** A line as it will be written. */
export interface LineDraft {
  /** The order line it changes; null: a new line. */
  readonly id: string | null
  readonly seq: number
  readonly kind: 'SIZE_GRID' | 'MADE_TO_MEASURE'
  readonly styleId: string
  /** Stored on the order line: the RELEASED revision only (else the work order chooses, as at acceptance). */
  readonly styleRevisionId: string | null
  readonly colourwayId: string
  readonly measurementProfileId: string | null
  readonly baseSize: string | null
  readonly description: string | null
  readonly note: string | null
  readonly unitPrice: string
  readonly sizes: readonly SizeRow[]
  readonly unitCost: string | null
  readonly costAmount: MinorUnits | null
  /** A new line, or an existing one whose sizes or prices change. */
  readonly changed: boolean
  // ── owr-s4-1 (step 1.3): where a NEW line's price came from (written on the new order line; an existing line keeps its own) ──
  /**
   * AGREED: the customer's agreed price — the one price function (A/modules/pricing) — on the order's basis; HAND: a price of the
   * factory for this order: typed, a discount, or an offer the customer has not said yes to (never agreed: its answer is still open); null: the list price (or a line priced before agreed prices).
   */
  readonly priceSource?: 'AGREED' | 'HAND' | null
  /** The agreed price on the order's basis when the line was priced (null: none): what "Back to the agreed price" knew. */
  readonly agreedUnitPrice?: string | null
  /** The price taken is the year's price with this customer for the product in its leather: agreed, or our offer that waits for their yes. */
  readonly yearPrice?: 'AGREED' | 'OFFER'
  /** The price is of the whole garment (a person typed it, or it was agreed or offered; a discount on such a one too): no option adds to it by itself. */
  readonly wholePrice?: true
  /** The line's leather (its pick of a MATERIAL option group): the agreed price's key; an agreed price holds that option's own effect. */
  readonly materialValueId?: string | null
  /** owr-s4-ov4c (BLOCKS A19): saved with its price to follow (unit price 0; a price holder sets it later; the invoice waits). */
  readonly priceToFollow?: boolean
  /** The line of the order it takes the place of (amendments AmendLineInput.comesFrom). */
  readonly comesFrom?: string
  /**
   * owr-s2-ov2b (BLOCKS A11, A13 "Sizes to follow"): the line's count when it is above its size rows (the sizes known so far; the rest
   * follow) — priced at the line's unit price, written as the line's quantity; absent or null: its size rows are its pieces.
   */
  readonly pieces?: number | null
  /** s2-lines-tabs (R6): taken out by a change of the order — it keeps its sizes and unit price, and counts 0 in the order's money. */
  readonly takenOut?: boolean
}

/**
 * owr-s4-ov4c (BLOCKS A19 "Price to follow"; the override kit): a new line no price list prices, saved without a typed price — the
 * person may not type one (no money.price) or does not know it yet. Passed with a reason, the line is written at 0 and marked; a
 * price holder sets its price later (PUT /pricing/prices/lines/:lineId or an amendment with a typed price), which clears the mark.
 */
export const PRICE_TO_FOLLOW = 'PRICE_TO_FOLLOW'
const priceToFollowNamed = (override: OverrideInput | null | undefined): boolean => Boolean(override?.codes.includes(PRICE_TO_FOLLOW) && override.reason.trim().length >= 3)
/** The kit's "price to follow" stop of a new line, in its words (newLineDraft; and beside a target stop: priceStopBeside). */
const priceToFollowIssue = (styleCode: string, colourwayName: string): Issue => ({
  path: `override/${PRICE_TO_FOLLOW}`,
  message: `No price list prices ${styleCode} in ${colourwayName} for this customer: type its unit price, or save the line with its price to follow (a price holder sets it later; it is not invoiced before).`,
  words: {
    en: `${styleCode} in ${colourwayName} has no price for this customer yet. Type the price, or save the line and give its price later: until then nobody can invoice it.`,
    it: `${styleCode} in ${colourwayName} non ha ancora un prezzo per questo cliente. Scrivi il prezzo, oppure salva la riga e dallo più tardi: fino ad allora nessuno può fatturarla.`,
  },
})

export interface PricedDraft extends LineDraft {
  readonly quantity: number
  readonly netAmount: MinorUnits
  readonly vatAmount: MinorUnits
  /** Null while the order's VAT is undecided. */
  readonly vatRatePct: string | null
  readonly vatNature: string | null
}

export interface PricedLines {
  readonly lines: readonly PricedDraft[]
  /** owr-s2-9b (G3): each fixed row priced, in the order given (a new charge's own net and VAT); absent where nothing reads it. */
  readonly fixed?: readonly { readonly seq: number; readonly quantity: number; readonly netAmount: MinorUnits; readonly vatAmount: MinorUnits; readonly vatRatePct: string | null; readonly vatNature: string | null }[]
  readonly netAmount: MinorUnits
  readonly vatAmount: MinorUnits
  readonly grossAmount: MinorUnits
  readonly costAmount: MinorUnits | null
}

// ── B-OL-012 (order lines plan O12): a charge (fee) line no longer blocks an amendment ──
/**
 * A line the amendment keeps as it is stored and never writes — the order's charge (FEE) lines: no size rows, its own pieces at
 * its own price (sales/quotes `priceVersion` prices such a row as a quote's fee line, B-W2b-330) — priced with the lines so the
 * order's totals still hold it, as they did when the order was made.
 */
export interface FixedLine {
  readonly seq: number
  readonly unitPrice: string
  readonly quantity: number
  readonly costAmount: MinorUnits | null
}
// ── end B-OL-012 ──

/**
 * Every line priced on the basis with the treatment, and the totals (the cost only when every line has one). B-OL-012: `fixed`
 * rows (the order's charge lines) count in the totals only; `lines` answers the drafts, in their order. s2-lines-tabs (R6): a draft
 * `takenOut` is answered at net and VAT 0 and is in no total, its cost neither, as the line a change deleted before.
 */
export function priceLines(basis: PriceBasis, currency: string, treatment: VatTreatment | null, lines: readonly LineDraft[], fixed: readonly FixedLine[] = []): PricedLines {
  const counted = lines.filter((line) => line.takenOut !== true)
  const place = new Map(counted.map((line, index) => [line, index]))
  // B-W2b-368: a made-to-measure unit (no size rows) is its one piece (./amendments/mtm).
  const rows = [
    // owr-s2-ov2b: a line whose sizes follow sells its count (the pieces without a size at its unit price).
    ...counted.map((line) => ({ seq: line.seq, unitPrice: line.unitPrice, listUnitPrice: null, sizes: line.sizes, costAmount: line.costAmount, ...unitPiece(line), ...(line.pieces ? { quantity: line.pieces } : {}) })),
    /* B-OL-012 */ ...fixed.map((line) => ({ seq: line.seq, unitPrice: line.unitPrice, listUnitPrice: null, sizes: [], costAmount: line.costAmount, quantity: line.quantity })),
  ]
  const priced = priceVersion({ basis, currency, treatment, lines: rows, depositPct: null, rules: QUOTE_RULE_DEFAULTS })
  const vat = storedVat(treatment)
  return {
    lines: lines.map((line) => {
      const money = place.has(line) ? priced.lines[place.get(line)!]! : { quantity: line.pieces ?? unitPiece(line).quantity ?? piecesOf(line.sizes), netAmount: 0, vatAmount: 0 }
      return { ...line, quantity: money.quantity, netAmount: money.netAmount, vatAmount: money.vatAmount, vatRatePct: vat.vatRatePct, vatNature: vat.vatNature }
    }),
    // owr-s2-9b (G3): the fixed rows follow the drafts in priceVersion's answer.
    fixed: fixed.map((line, index) => ({ seq: line.seq, quantity: priced.lines[counted.length + index]!.quantity, netAmount: priced.lines[counted.length + index]!.netAmount, vatAmount: priced.lines[counted.length + index]!.vatAmount, vatRatePct: vat.vatRatePct, vatNature: vat.vatNature })),
    netAmount: priced.netAmount,
    vatAmount: priced.vatAmount,
    grossAmount: priced.grossAmount,
    costAmount: priced.costAmount,
  }
}

// ── B-OL-033 (order lines plan, 18 F1): the price chain an order reads ──
/**
 * The customer's price list chain of an order, read on `now` (quotes `chainForQuote`: the customer's list with the order's
 * company, else its own, else the company's BASE list; the list version its quote kept), and the customer as the list reads it.
 * The one rule for what prices a new line of the order (./amend.ts) and what the style search for the order calls priced
 * (./style-search.ts). `styleIds`: the styles asked (none: every style of the lists).
 */
export async function orderPriceChain(db: Reader, order: Pick<OrderRow, 'companyId' | 'partyId' | 'currency' | 'quoteVersionId'>, now: Date, styleIds?: readonly string[]): Promise<{ party: QuoteParty; chain: PriceChain }> {
  const party = await quotePartyOf(db, order.partyId, now, order.companyId)
  if (!party) throw new NotFoundError('Customer not found.')
  const pinned = order.quoteVersionId ? ((await db.quoteVersion.findUnique({ where: { id: order.quoteVersionId }, select: { priceListVersionId: true } }))?.priceListVersionId ?? null) : null
  return { party, chain: await chainForQuote(db, order, { currency: order.currency, priceListVersionId: pinned }, party, now, styleIds) }
}
// ── end B-OL-033 ──

// ── s2-lines-tabs (R6): the money of an order when a line taken out comes back ──
/** A stored line as `priceLines` reads it: its own sizes, price and cost; a line a change took out (and that stays out) counts 0. */
function storedDraft(line: LineRecord, out: boolean): LineDraft {
  return {
    id: line.id,
    seq: line.seq,
    kind: line.kind === 'MADE_TO_MEASURE' ? 'MADE_TO_MEASURE' : 'SIZE_GRID',
    styleId: line.styleId,
    styleRevisionId: line.styleRevisionId,
    colourwayId: line.colourwayId,
    measurementProfileId: line.measurementProfileId,
    baseSize: line.baseSize,
    description: line.description,
    note: line.note,
    unitPrice: priceText(line.unitPrice.toString()),
    sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: size.unitPrice === null ? null : priceText(size.unitPrice.toString()) })),
    ...keptCount(line, line.sizes),
    unitCost: line.unitCost === null ? null : line.unitCost.toString(),
    costAmount: line.costAmount,
    changed: false,
    ...(out ? { takenOut: true } : {}),
  }
}

/**
 * The order's money with these taken-out lines back ("Put it back" = Reopen lines): the lines' own net and VAT and the order's totals,
 * from the lines as they are stored (their prices, sizes and cost never left them). Null: none of `back` was taken out by a change, so no
 * money moves (a line closed by "Close line" kept its own).
 */
export function moneyWithLinesBack(order: Pick<OrderRow, 'taxMode' | 'currency'>, lines: readonly LineRecord[], back: ReadonlySet<string>): PricedLines | null {
  if (!lines.some((line) => line.takenOut && back.has(line.id))) return null
  const goods = lines.filter((line) => line.kind !== 'FEE')
  const fees = lines.filter((line) => line.kind === 'FEE')
  return priceLines(
    priceBasisOf(order.taxMode),
    order.currency,
    treatmentOfStored(goods[0]!),
    goods.map((line) => storedDraft(line, line.takenOut && !back.has(line.id))),
    fees.map((line) => ({ seq: line.seq, unitPrice: priceText(line.unitPrice.toString()), quantity: line.quantity, costAmount: line.costAmount })),
  )
}
// ── end s2-lines-tabs ──

/** The order's money with these lines at their first price (they were "to follow"), every other line as it is stored. */
export function moneyWithFirstPrices(order: Pick<OrderRow, 'taxMode' | 'currency'>, lines: readonly LineRecord[], prices: ReadonlyMap<string, string>): PricedLines {
  const goods = lines.filter((line) => line.kind !== 'FEE')
  const fees = lines.filter((line) => line.kind === 'FEE')
  return priceLines(
    priceBasisOf(order.taxMode),
    order.currency,
    treatmentOfStored(goods[0]!),
    goods.map((line) => ({ ...storedDraft(line, line.takenOut), ...(prices.has(line.id) ? { unitPrice: priceText(prices.get(line.id)!) } : {}) })),
    fees.map((line) => ({ seq: line.seq, unitPrice: priceText(line.unitPrice.toString()), quantity: line.quantity, costAmount: line.costAmount })),
  )
}

/** A line's cost at its cost per piece for its new pieces (an existing line keeps what it was sold with). */
export function scaledCost(unitCost: string | null, pieces: number, currency: string): MinorUnits | null {
  if (unitCost === null) return null
  return toMinorUnits(new Dec(unitCost).times(pieces), currency as CurrencyCode)
}

export interface NewLineInput {
  readonly styleId: string
  readonly colourwayId: string
  readonly sizes: readonly SizeInput[]
  readonly unitPrice?: string | null | undefined
  readonly discountPct?: string | null | undefined
  readonly description?: string | null | undefined
  readonly note?: string | null | undefined
  /** B-W2b-374 (XF3:02): the options chosen when the line is typed (orders/lines/options-entry.ts). */
  readonly options?: readonly LinePick[] | undefined
  /**
   * owr-s2-ov2b (BLOCKS A11, A13): the line's pieces when not every size is known yet — its sizes may then be none or some (the rest
   * follow: the order's SIZES_TO_FOLLOW warning, manual.ts); at least the pieces of its sizes. Absent: its sizes are its pieces.
   */
  readonly pieces?: number | null | undefined
  /**
   * FR-2 (fix round 2026-12-21, R2 #14; rule R3): a made-to-measure row of a customer's order made an order line (its MTM_AS_ORDER passed,
   * portal-ordering/office.ts orderBodyOf) — its sizes are its people's base sizes: no size and no SKU of the product is asked
   * (targetStopIssues, sizeGrid), the line keeps its base-size rows and the product never changes. Internal: no HTTP body names it.
   */
  readonly madeToMeasure?: boolean | undefined
}

/**
 * owr-s2-ov2b (BLOCKS A11, A13; S4's rule, the costing owner): what a line whose sizes follow is costed on — its known size rows and ONE
 * row more of the style's base size (`baseSize ?? sizes[0]`, the size standardLine takes) for the pieces without a size: a complete
 * sheet costs them at that size's cell of the colourway, an incomplete one falls back to the standard × every piece. The snapshot keeps
 * the row like any size. null: the style names no size (the line stays without a cost).
 */
async function costSizesOf(db: Reader, styleId: string, sizes: readonly SizeRow[], rest: number): Promise<readonly SizeRow[] | null> {
  if (rest <= 0) return sizes
  const style = await db.style.findUnique({ where: { id: styleId }, select: { baseSize: true, sizes: true } })
  const base = style?.baseSize ?? style?.sizes[0] ?? null
  return base === null ? null : [...sizes, { size: base, quantity: rest, unitPrice: null }]
}

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/**
 * PR-3 (B7 = R2 D7; the hard review's claim 4): beside a target stop, the "price to follow" stop the line would meet once its product is
 * fixed — decided from the line's ids alone, as newLineDraft decides it after lineTarget: no price typed, no agreed or offered price and no
 * list price for this style and colourway, and the caller offers the stop (`'override' in ctx`). Before, the price was checked only after
 * the first "Do it anyway…" fixed the product: a second window. Never a plain problem here (the kit's 409 must stay a 409); a caller that
 * does not offer the stop meets the plain refusal once its product is fixed, as before. Nothing when the override names it already.
 * A target stop exists only for a style and colourway of this company (targetStopIssues), so both are there to name.
 */
async function priceStopBeside(db: Reader, ctx: { readonly taxMode: SaleTaxMode; readonly party: QuoteParty; readonly chain: PriceChain; readonly override?: OverrideInput | null | undefined }, input: NewLineInput, agreed: { readonly price: UnitPrice | null } | null): Promise<Issue[]> {
  if (!('override' in ctx) || priceToFollowNamed(ctx.override)) return []
  if (input.unitPrice !== undefined && input.unitPrice !== null) return []
  if (agreed?.price && agreed.price.source !== 'LIST') return []
  if (listPriceOf(ctx.chain, ctx.taxMode, ctx.party, input.styleId, input.colourwayId) !== null) return []
  const style = await db.style.findUnique({ where: { id: input.styleId }, select: { code: true } })
  const colourway = await db.colourway.findFirst({ where: { id: input.colourwayId, styleId: input.styleId }, select: { name: true } })
  return style && colourway ? [priceToFollowIssue(style.code, colourway.name)] : []
}

/**
 * A new line from what the office typed: its style, colourway and revision checked (quotes `lineTarget`, in the
 * order's company), its size grid, its price (typed, else the list price; a discount off the list price), costed from
 * today's sheet. Returns the draft or the problems at `at`.
 *
 * owr-s4-1 (step 1.3; R16 a, R19 a; S4 lead answers 2 and 7): `agreed` is the ONE price function's answer for the line (the caller
 * asks A/modules/pricing agreedOrListPrices with every line of the order: the pieces of one product + leather pick the step) and
 * the line's leather. An AGREED or OFFER answer prices the line before the list (on the order's basis, as a list price): an offer
 * is the factory's own price, so Confirm takes it, as a price of its own (HAND): only the customer's yes makes it agreed; a discount
 * is taken off it. The line says where its price came from
 * (`priceSource` AGREED / HAND / null for the list) and keeps the agreed price (`agreedUnitPrice`). Without `agreed`, or with a
 * LIST answer: today's list chain, as before.
 */
export async function newLineDraft(
  db: Reader,
  ctx: { readonly companyId: string; readonly taxMode: SaleTaxMode; readonly party: QuoteParty; readonly chain: PriceChain; readonly cache: SheetCache; readonly now: Date; /** the order's: a line without words of its own says its product's name in it */ readonly language?: string | null | undefined; readonly override?: OverrideInput | null | undefined /* owr-s4-ov4c (A19) */; /** s2-lines-tabs: false — a size the product does not have stays on the line (SIZE_ON_LINE_ONLY) */ readonly managesStyles?: boolean | undefined },
  input: NewLineInput,
  seq: number,
  at: string,
  agreed: { readonly price: UnitPrice | null; readonly materialValueId: string | null } | null = null, // owr-s4-1
): Promise<LineDraft | Issue[]> {
  // owr-s4-ov4b (BLOCKS A20): a style archived, a colourway not active, a size outside the range or without its SKU → `override/<CODE>`
  // (planRefusal makes it the kit's 409); with the override the command fixed the product before the plan (addToStyleAnyway).
  // FR-2 (R2 #14): a made-to-measure line asks no size and no SKU of its product (an archived style, a colourway not active still stop).
  const toMeasure = input.sizes.some((row) => row.quantity > 0 && row.size === TO_MEASURE_SIZE) && (await db.style.count({ where: { id: input.styleId, mtmAllowed: true } })) > 0
  const madeToMeasure = input.madeToMeasure === true || (toMeasure && input.sizes.every((row) => row.quantity <= 0 || row.size === TO_MEASURE_SIZE))
  const stops = await targetStopIssues(db, ctx.companyId, { styleId: input.styleId, colourwayId: input.colourwayId, sizes: madeToMeasure ? [] : input.sizes.filter((row) => row.quantity > 0).map((row) => row.size) }, null, ctx.managesStyles ?? true)
  // PR-3 (B7 = R2 D7, "ONE 409 for ONE press"): the price stop the line meets once its product is fixed is said in the SAME refusal
  // (priceStopBeside); still an early return — lineTarget and sizeGrid would add plain problems, and the kit's 409 would become a 400.
  if (stops.length > 0) return [...stops, ...(await priceStopBeside(db, ctx, input, agreed))]
  let target: Awaited<ReturnType<typeof lineTarget>>
  try {
    target = await lineTarget(db, ctx.companyId, { styleId: input.styleId, colourwayId: input.colourwayId, styleRevisionId: undefined }, null, at, ctx.language)
  } catch (error) {
    if (error instanceof ValidationError) return [...(error.issues ?? [{ path: at, message: error.message }])]
    throw error
  }
  // owr-s2-ov2b (BLOCKS A11, A13): with its pieces (`pieces`) a line may name none of its sizes yet; the ones it names are checked.
  const count = input.pieces ?? null
  const named = input.sizes.reduce((sum, row) => sum + (row.quantity > 0 ? row.quantity : 0), 0)
  // A made-to-measure piece with no size its pattern starts from is "to measure": it is made as it is, no size follows.
  const wanted = madeToMeasure && count !== null && count > named ? [...input.sizes, { size: TO_MEASURE_SIZE, quantity: count - named }] : input.sizes
  const typedPieces = wanted === input.sizes ? named : count!
  // FR-2 (R2 #14): a made-to-measure line keeps its base-size rows, in the product's range or not (Print and start warns SIZE_RANGE).
  const sizes: SizeRow[] | Issue[] = count !== null && typedPieces === 0 ? [] : sizeGrid(wanted, madeToMeasure ? madeToMeasureGrid(target.grid, wanted) : target.grid, `${at}/sizes`)
  const listed = listPriceOf(ctx.chain, ctx.taxMode, ctx.party, target.style.id, target.colourway.id)
  // owr-s4-1: the agreed (or offered) price first, on the order's basis; else the list price as before.
  const agreedPrice = agreed?.price && agreed.price.source !== 'LIST' ? agreedOnBasis(agreed.price.unitPrice, ctx.taxMode, ctx.party) : null
  const saidYes = agreedPrice !== null && agreed!.price!.source === 'AGREED'
  const base = agreedPrice ?? listed?.onBasis ?? null
  const typed = input.unitPrice !== undefined && input.unitPrice !== null
  const discounted = input.discountPct !== undefined && input.discountPct !== null
  const issues: Issue[] = sizes.length > 0 && isIssueList(sizes) ? [...sizes] : []
  if (count !== null && count < typedPieces) issues.push({ path: `${at}/pieces`, message: SIZES_TO_FOLLOW_WORDS.piecesUnder(typedPieces) }) // owr-s2-ov2b
  // owr-s4-ov4c (A19): no price and none typed → the kit's stop "price to follow" (its window asks why); passed → 0, marked.
  // Only a caller that names `override` in ctx offers it (the office's NEW lines: manual.ts, amend.ts); a line changed in place
  // (owr-ov-a5 A40) is never marked (the database marks only a new line), so it keeps the plain refusal.
  const offersToFollow = 'override' in ctx
  const toFollow = offersToFollow && !typed && base === null && priceToFollowNamed(ctx.override)
  if (!typed && base === null && !toFollow) {
    issues.push(offersToFollow ? priceToFollowIssue(target.style.code, target.colourway.name) : { path: `${at}/unitPrice`, ...inWords('No price list prices this style in this colourway for the customer: type its unit price.', 'Nessun listino ha un prezzo di questo prodotto in questo colore per il cliente: scrivi il prezzo.') })
  }
  const price = toFollow ? { unitPrice: '0', listUnitPrice: null } : base === null && !typed ? null : resolvePrice(typed ? { unitPrice: input.unitPrice, listUnitPrice: base } : discounted ? { listUnitPrice: base!, discountPct: input.discountPct } : { unitPrice: base!, listUnitPrice: base! }, null, at)
  if (price !== null && isIssueList(price)) issues.push(...price)
  if (issues.length > 0) return issues
  const grid = sizes as SizeRow[]
  const resolved = price as Exclude<typeof price, Issue[] | null>
  const company = await costingCompanyOf(db, ctx.companyId)
  // owr-s2-ov2b: the pieces whose sizes follow (its count above its size rows), costed at the base size (costSizesOf).
  const rest = count === null ? 0 : count - grid.reduce((sum, row) => sum + row.quantity, 0)
  const costed = await costSizesOf(db, target.style.id, grid, rest)
  // owr-s4-5 step 2 (lead 68 answer 5, price parts only): a sheet not complete → the product's standard (kept, else rough).
  const cost = costed === null ? { cost: { unitCost: null, amount: null } } : await costLine(db, ctx.cache, { styleId: target.style.id, styleRevisionId: target.revisionId, colourwayId: target.colourway.id, sizes: costed }, company, ctx.now, { standardFallback: true })
  const released = target.revisionId === null ? null : await db.styleRevision.findUnique({ where: { id: target.revisionId }, select: { status: true } })
  return {
    id: null,
    seq,
    kind: 'SIZE_GRID',
    styleId: target.style.id,
    styleRevisionId: released?.status === 'RELEASED' ? target.revisionId : null,
    colourwayId: target.colourway.id,
    measurementProfileId: null,
    baseSize: null,
    description: blankToNull(input.description) ?? defaultLineDescription(target.style, target.colourway),
    note: blankToNull(input.note),
    unitPrice: priceText(resolved.unitPrice),
    sizes: toFollow ? grid.map((row) => ({ ...row, unitPrice: null })) : grid, // owr-s4-ov4c: no size price while to follow
    unitCost: cost.cost.unitCost,
    costAmount: cost.cost.amount,
    changed: true,
    // owr-s4-1
    priceSource: toFollow ? null : typed || discounted ? 'HAND' : agreedPrice !== null ? (saidYes ? 'AGREED' : 'HAND') : null, // owr-s4-ov4c: none while to follow
    agreedUnitPrice: agreedPrice === null || !saidYes ? null : priceText(agreedPrice),
    ...(toFollow || typed || discounted || agreedPrice === null ? {} : { yearPrice: saidYes ? ('AGREED' as const) : ('OFFER' as const) }),
    ...(!toFollow && (typed || agreedPrice !== null) ? { wholePrice: true as const } : {}),
    materialValueId: agreed?.materialValueId ?? null,
    ...(toFollow ? { priceToFollow: true } : {}), // owr-s4-ov4c (A19)
    ...(rest > 0 ? { pieces: count } : {}), // owr-s2-ov2b: its count, the rest of its sizes to follow
  }
}

/** A line whose price is still to come: no price, no source, no price of a size. */
export const stillToFollow = (draft: LineDraft): LineDraft => ({ ...draft, unitPrice: '0', priceToFollow: true, priceSource: null, agreedUnitPrice: null, sizes: draft.sizes.map((size) => ({ ...size, unitPrice: null })) })

/** The snapshot of a priced line (prices, never a cost). */
export const snapshotLine = (line: PricedDraft & { readonly id: string; readonly closedShortQuantity: number | null }): SnapshotLine => ({
  id: line.id,
  seq: line.seq,
  kind: line.kind,
  styleId: line.styleId,
  colourwayId: line.colourwayId,
  description: line.description,
  note: line.note,
  quantity: line.quantity,
  unitPrice: priceText(line.unitPrice),
  ...(line.priceToFollow === true ? { priceToFollow: true as const } : {}),
  netAmount: line.netAmount,
  vatRatePct: line.vatRatePct === null ? null : new Dec(line.vatRatePct).toFixed(2),
  vatAmount: line.vatAmount,
  closedShortQuantity: line.closedShortQuantity,
  sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: size.unitPrice === null ? null : priceText(size.unitPrice) })),
})

export type { SnapshotHeader, Reader }
export { piecesOf }
