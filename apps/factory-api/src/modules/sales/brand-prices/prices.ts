import { said, saidAlways, ConflictError, ForbiddenError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
// B-OM-006 (order money tab M2-S2): each line's price source, from the waterfall the order keeps.
import { orderPriceSourceOf } from '@nexus/factory-domain/sales/price-waterfall/rules'
import { storedSteps } from '../price-waterfall/quote-price'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoneyKeys } from '@nexus/factory-domain/money/marked' // B-CP-017
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { priceText } from '@nexus/factory-domain/sales/quotes/quotes'
import { parseDecimal } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { NothingChanged as NothingToSave } from '../../../core/nothing-changed'
import type { OfficeContext } from '../../../core/context'
import { mayOn, officeContextOf } from '../orders/access'
import { officeOrder } from '../orders/moves'
import { lockOrder, readOrder, type OrderRow, type Reader } from '../orders/store'
import { decimal } from '../quotes/store'
import { announceBrandPrices, auditBrandPrice, brandPriceAuditView, brandPriceRowsOf, checkOfOrder, markSourceFilesPriced, NOT_A_PRICE_HOLDER, PRICE_PERMISSION, type BrandPriceRecord, type PricedOrder } from './store'
// B-CP-076 (lead): the take-over by the accept's line map (its audit row), and the customer's amount of a line total.
import { brandAmountOf } from '@nexus/factory-domain/sales/brand-prices/match'
import { readAcceptedLineMap } from '../portal-ordering/store'
// B-OM-020 (order money tab; Owner D4): a price difference accepted by hand, in force while the check reads as it was accepted.
import { acceptanceInForce } from '@nexus/factory-domain/sales/brand-prices/accept'
import { acceptancesOf } from './store'

/**
 * The customer's price of an order and the price check (customer page plan C2d, C3, B-CP-017; design customer-page 11 §1.2, §2;
 * Owner picks O1-O4, D5; review B2, B3, B4, C2, F4). The office's three commands and one read of ONE order:
 *
 *   GET  /sales/orders/:orderId/price-check           orders.view over the order (else not found, the brand wall) AND the price
 *                                                     grain over it (else 403 "Shown to people who see prices"): each line —
 *                                                     ours (unit price, line net) beside the customer's (its row: unit price or
 *                                                     line total, where from, the PO file, the note, who typed it), the check
 *                                                     (factory-domain priceCheckOf: EQUAL / NOT_EQUAL / NO_BRAND_PRICE, the
 *                                                     difference = ours − the customer's) — the order's total the same way, the
 *                                                     customer's own request whose prices can be taken over, and whether the
 *                                                     reader may write (in words when not)
 *   PUT  /sales/orders/:orderId/brand-prices          orders.manage AND the price grain (the grain filter already refuses every
 *                                                     key of the body to anyone else: each is money-marked): ONE command that
 *                                                     sets, changes and removes rows at the versions read (409 with every row as
 *                                                     it is now, in the issues), refused by place (400: the currency, a closed
 *                                                     or cancelled order, not a line of this order, both or none of unit price
 *                                                     and line total, a source file that is not this order's); the PO file named
 *                                                     is marked priced (StoredFile.priced, audited: the priced-file lock)
 *   POST /sales/orders/:orderId/brand-prices/from-request   the same rights: the customer's own prices of its portal request
 *                                                     (accepted as a QUOTE whose order came later, or an order the accept did not
 *                                                     carry them to) copied to the lines without a row — B-CP-076: paired by
 *                                                     the accept's line map, never by place (seq) — source PORTAL (the
 *                                                     customer's own: no one in the office typed it)
 *
 * Computed on every read, never stored (D5): nothing closes a NOT_EQUAL but a change of one of the two prices. "No customer price
 * yet" is never EQUAL. Without VAT, in the order's currency, exact to the cent. The history is the audit under OrderBrandPrice (./store).
 */

/** The words of the refusals (the web says `orders.json money.noPrice` and its own catalogue words). */
export const BRAND_PRICE_WORDS = Object.freeze({
  notAPriceHolder: NOT_A_PRICE_HOLDER,
  closedOrder: saidAlways('A closed or cancelled order keeps its prices.', 'Un ordine chiuso o annullato tiene i suoi prezzi.'),
  notAManager: saidAlways('The customer\'s price is set by people who manage orders.', 'Il prezzo del cliente lo scrive chi gestisce gli ordini.'),
  stale: saidAlways('Someone changed these prices meanwhile. Here they are now: read them again.', 'Nel frattempo questi prezzi sono cambiati. Qui ci sono quelli di adesso: vanno riletti.'),
  notALine: saidAlways('Not a line of this order.', 'Questa riga non è di questo ordine.'),
  lineNamed: saidAlways('Name the line, or null for the customer\'s total of the whole order.', 'Serve la riga, oppure niente per il totale di tutto l’ordine.'),
  lineOneOf: saidAlways('A line takes the customer\'s unit price or its line total: one of the two.', 'Una riga prende il prezzo per pezzo oppure il totale della riga: uno dei due.'),
  totalAmount: saidAlways('The customer\'s total of the whole order is an amount (minor units).', 'Il totale del cliente per tutto l’ordine è un importo.'),
  notNegative: saidAlways('At least 0.', 'Almeno 0.'),
  twice: saidAlways('This line is named twice: send it once.', 'Questa riga c’è due volte: ne basta una.'),
  removedAndTyped: saidAlways('This customer\'s price is removed and typed in the same request: send one.', 'Questo prezzo è tolto e scritto insieme: una cosa sola.'),
  source: saidAlways('Where it came from: the customer\'s PO, or typed by us.', 'Da dove viene: dall’ordine del cliente, o scritto da noi.'),
  notAFile: saidAlways('Not a file of this order.', 'Questo file non è di questo ordine.'),
  removedMeanwhile: saidAlways('This customer\'s price was removed meanwhile.', 'Nel frattempo questo prezzo del cliente è stato tolto.'),
  typedMeanwhile: (version: number) => said(`The customer's price of this line was typed meanwhile (version ${version}): read it again.`, 'Nel frattempo il prezzo del cliente per questa riga è stato scritto: va riletto.'),
  atVersion: (version: number) => said(`This customer's price is at version ${version} now.`, 'Nel frattempo questo prezzo del cliente è cambiato: va riletto.'),
  currency: (currency: string) => said(`The order is in ${currency}: the customer's price is typed in the order's currency.`, `L’ordine è in ${currency}: il prezzo del cliente si scrive nella moneta dell’ordine.`),
  nothingToTake: saidAlways('Nothing to take over: the customer\'s request names no price for a line that has none yet.', 'Non c’è niente da prendere: la richiesta del cliente non ha un prezzo per le righe che non ne hanno uno.'),
  notTheRequest: saidAlways('Not the customer\'s request of this order.', 'Questa non è la richiesta del cliente per questo ordine.'),
})

const CLOSED = ['CLOSED', 'CANCELLED'] as const
const isClosed = (status: string): boolean => (CLOSED as readonly string[]).includes(status)
const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/** A 409 of the price rows: each row as it is now, by place (the web reads the check again). */
export class StaleBrandPricesError extends ConflictError {
  override name = 'StaleBrandPricesError'
  override readonly issues: readonly Issue[]
  constructor(issues: readonly Issue[]) {
    super(BRAND_PRICE_WORDS.stale)
    this.issues = issues
  }
}

/** The order the caller reaches (orders.view, else not found; `permission` over it, else forbidden) and holds the price grain over. */
export async function pricedOrder(caller: CommandCaller, orderId: string, permission: Permission = ORDERS_VIEW): Promise<{ context: OfficeContext; order: OrderRow }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, permission)
  if (!mayOn(context, PRICE_PERMISSION, order)) throw new ForbiddenError(BRAND_PRICE_WORDS.notAPriceHolder)
  return { context, order }
}

// ---- the read -----------------------------------------------------------------------------------------------------------------

const LINE_COLUMNS = { id: true, seq: true, styleId: true, colourwayId: true, description: true, quantity: true, unitPrice: true, netAmount: true, quoteLineId: true /* B-CP-076 */, priceSteps: true /* B-OM-006 */ } as const

// ---- B-CP-076 (lead, 11-19; review E3): the take-over pairs a request line with an order line ONLY through the accept's line map ---
/**
 * The accept keeps ONE map, request line → the lines made from it (B-CP-077; portal-ordering/store readAcceptedLineMap): this order's
 * lines when the request was accepted as an order, the quote's lines when it was accepted as a quote. An order line pairs with a
 * request line when it is one of the lines made from it, or — an order made from the quote — when its quote line is one of them,
 * or the same line (its place and style) on another version of that quote (a revised quote keeps a line's place, as its artwork
 * travels: configurator artworkOf). Never by the request line's own place: a request's lines are 1, 2, 3 …, an order's 10, 20,
 * 30 …. A line with no pair takes nothing, and a request accepted before the map was kept takes nothing (better empty than wrong).
 * Returns each request line's order lines, in the order's line order.
 */
type TakeLine = { readonly id: string; readonly seq: number; readonly quantity: number; readonly quoteLineId: string | null }
async function pairsByMap(db: Reader, requestId: string, lines: readonly TakeLine[]): Promise<Map<string, TakeLine[]>> {
  const out = new Map<string, TakeLine[]>()
  const map = await readAcceptedLineMap(db, requestId)
  if (!map) return out
  const pair = (requestLineId: string, line: TakeLine) => {
    const into = out.get(requestLineId) ?? []
    if (!into.some((entry) => entry.id === line.id)) into.push(line)
    out.set(requestLineId, into)
  }
  // Accepted as an order: the lines made are this order's own.
  const byId = new Map(lines.map((line) => [line.id, line]))
  for (const entry of map) for (const lineId of entry.into) if (byId.has(lineId)) pair(entry.requestLineId, byId.get(lineId)!)
  // Made from the quote: through the order line's quote line (the one the accept made, or its place and style on another version).
  const fromQuote = lines.filter((line) => line.quoteLineId !== null)
  if (fromQuote.length > 0) {
    const made = map.flatMap((entry) => entry.into.map((lineId) => ({ requestLineId: entry.requestLineId, lineId })))
    const ids = [...new Set([...fromQuote.map((line) => line.quoteLineId!), ...made.map((entry) => entry.lineId)])]
    const quoteLines = new Map((await db.quoteLine.findMany({ where: { id: { in: ids } }, select: { id: true, seq: true, styleId: true, quoteVersion: { select: { quoteId: true } } } })).map((row) => [row.id, row]))
    const placeOf = (row: { readonly seq: number; readonly styleId: string | null; readonly quoteVersion: { readonly quoteId: string } }) => `${row.quoteVersion.quoteId}|${row.seq}|${row.styleId ?? ''}`
    const byQuoteLine = new Map(made.filter((entry) => quoteLines.has(entry.lineId)).map((entry) => [entry.lineId, entry.requestLineId]))
    const byPlace = new Map(made.flatMap((entry) => (quoteLines.has(entry.lineId) ? [[placeOf(quoteLines.get(entry.lineId)!), entry.requestLineId] as const] : [])))
    for (const line of fromQuote) {
      const quoteLine = quoteLines.get(line.quoteLineId!)
      const requestLineId = byQuoteLine.get(line.quoteLineId!) ?? (quoteLine ? byPlace.get(placeOf(quoteLine)) : undefined)
      if (requestLineId) pair(requestLineId, line)
    }
  }
  for (const into of out.values()) into.sort((a, b) => a.seq - b.seq)
  return out
}
// ---- end B-CP-076

/**
 * The customer's own portal request of this order whose prices may be taken over (lines without a row yet), or null. B-CP-076:
 * paired by the accept's line map (pairsByMap), never by place: a request line made into one order line takes its unit price; made
 * into several, its amount (its price × their pieces) as a line total on the first of them — and only while none of them has a row.
 */
async function takeOverOf(db: Reader, order: OrderRow, lines: readonly TakeLine[], rows: readonly BrandPriceRecord[]) {
  const quoteId = order.quoteVersionId ? ((await db.quoteVersion.findUnique({ where: { id: order.quoteVersionId }, select: { quoteId: true } }))?.quoteId ?? null) : null
  const request = await db.portalOrderRequest.findFirst({
    where: { partyId: order.partyId, status: 'ACCEPTED', OR: [{ salesOrderId: order.id }, ...(quoteId ? [{ quoteId }] : [])] },
    orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, number: true, currency: true },
  })
  // Its prices are in its own currency: one in another currency is never taken over (no exchange rate, ever).
  if (!request || request.currency !== order.currency) return null
  const priced = await db.portalOrderRequestLine.findMany({ where: { requestId: request.id, brandUnitPrice: { not: null } }, select: { id: true, brandUnitPrice: true }, orderBy: { seq: 'asc' } })
  const typed = new Set(rows.flatMap((row) => (row.salesOrderLineId ? [row.salesOrderLineId] : [])))
  // ---- B-CP-076: by the accept's map (not by seq)
  const pairs = priced.length === 0 ? new Map<string, TakeLine[]>() : await pairsByMap(db, request.id, lines)
  const takes: { lineId: string; unitPrice: string | null; netAmount: number | null; requestLineId: string }[] = []
  for (const line of priced) {
    const into = pairs.get(line.id) ?? []
    if (into.length === 0 || into.some((entry) => typed.has(entry.id))) continue
    const price = line.brandUnitPrice!.toString()
    if (into.length === 1) takes.push({ lineId: into[0]!.id, unitPrice: price, netAmount: null, requestLineId: line.id })
    else takes.push({ lineId: into[0]!.id, unitPrice: null, netAmount: brandAmountOf({ unitPrice: price, netAmount: null }, into.reduce((total, entry) => total + entry.quantity, 0), order.currency) ?? 0, requestLineId: line.id })
  }
  // ---- end B-CP-076
  return takes.length === 0 ? null : { requestId: request.id, number: request.number, takes }
}

/** The price check of one order as the answer carries it (every key money-marked in ./contract). */
export async function priceCheckView(db: Reader, context: OfficeContext, order: OrderRow) {
  const lines = await db.salesOrderLine.findMany({ where: { takenOut: false, orderId: order.id }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } })
  const rows = await brandPriceRowsOf(db, [order.id])
  const styleIds = [...new Set(lines.map((line) => line.styleId))]
  const colourwayIds = [...new Set(lines.map((line) => line.colourwayId))]
  const styles = new Map(styleIds.length > 0 ? (await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]) : [])
  const colourways = new Map(colourwayIds.length > 0 ? (await db.colourway.findMany({ where: { id: { in: colourwayIds } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]) : [])
  const peopleIds = [...new Set(rows.flatMap((row) => (row.enteredById ? [row.enteredById] : [])))]
  const people = new Map(peopleIds.length > 0 ? (await db.user.findMany({ where: { id: { in: peopleIds } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]) : [])
  const fileIds = [...new Set(rows.flatMap((row) => (row.sourceFileId ? [row.sourceFileId] : [])))]
  const files = new Map(fileIds.length > 0 ? (await db.storedFile.findMany({ where: { id: { in: fileIds }, status: { not: 'DELETED' } }, select: { id: true, originalName: true } })).map((row) => [row.id, row.originalName]) : [])
  const check = checkOfOrder(order, lines, rows)
  const take = await takeOverOf(db, order, lines, rows)
  // ── B-OM-020: the difference accepted by hand, while it holds (any price change reopens it by itself) ──
  const acceptance = (await acceptancesOf(db, [order.id])).get(order.id) ?? null
  const acceptor = acceptance && acceptanceInForce(check.total, acceptance) ? await db.user.findUnique({ where: { id: acceptance.acceptedById }, select: { displayName: true } }) : null
  const accepted = acceptance && acceptanceInForce(check.total, acceptance) ? { by: acceptor?.displayName ?? null, at: toUtcIso(acceptance.acceptedAt), reason: acceptance.reason, ourNet: acceptance.ourNet, brandNet: acceptance.brandNet } : null
  // ── end B-OM-020 ──
  const rowView = (row: BrandPriceRecord | undefined) =>
    row
      ? {
          id: row.id,
          unitPrice: decimal(row.unitPrice),
          netAmount: row.netAmount,
          currency: row.currency,
          source: row.source,
          sourceFile: row.sourceFileId && files.has(row.sourceFileId) ? { id: row.sourceFileId, name: files.get(row.sourceFileId)! } : null,
          note: row.note,
          enteredBy: row.enteredById ? { name: people.get(row.enteredById) ?? '' } : null,
          enteredAt: toUtcIso(row.enteredAt),
          version: row.version,
        }
      : null
  const byLine = new Map(rows.flatMap((row) => (row.salesOrderLineId ? [[row.salesOrderLineId, row] as const] : [])))
  const totalRow = rows.find((row) => row.salesOrderLineId === null)
  const resultOf = new Map(check.lines.map((line) => [line.lineId, line]))
  const manages = mayOn(context, ORDERS_MANAGE, order)
  const why = isClosed(order.status) ? BRAND_PRICE_WORDS.closedOrder : !manages ? BRAND_PRICE_WORDS.notAManager : null
  // B-CP-017: every key of the price check is the price grain (contract.ts).
  return asMoneyKeys('price', {
    orderId: order.id,
    number: order.number,
    currency: order.currency,
    status: order.status,
    lines: lines.map((line) => {
      const result = resultOf.get(line.id)!
      const label = line.description?.trim() || [styles.get(line.styleId), colourways.get(line.colourwayId)].filter(Boolean).join(' ')
      return {
        lineId: line.id,
        seq: line.seq,
        label,
        pieces: line.quantity,
        ourUnitPrice: decimal(line.unitPrice)!,
        ourAmount: line.netAmount,
        brandAmount: result.brandAmount,
        priceMatch: result.priceMatch,
        priceDiff: result.priceDiff,
        row: rowView(byLine.get(line.id)),
        // B-OM-006 (order money tab M2-S2): from the price list, set by hand, or changed since the quote (no waterfall kept).
        ourPriceSource: orderPriceSourceOf(storedSteps(line.priceSteps)),
      }
    }),
    total: { ...check.total, row: rowView(totalRow) },
    fromRequest: take ? { requestId: take.requestId, number: take.number, lines: take.takes.length } : null,
    mayWrite: { allowed: why === null, why },
    accepted, // B-OM-020
  })
}

/** GET /sales/orders/:orderId/price-check (see the module's head). */
export async function readPriceCheck(caller: CommandCaller, orderId: string) {
  const { context, order } = await pricedOrder(caller, orderId)
  return caller.withClient((client) => priceCheckView(client, context, order))
}

// ---- PUT: set, change and remove ----------------------------------------------------------------------------------------------

export interface BrandPriceRowBody {
  /** The order line; null: the customer's total of the whole order. */
  readonly lineId?: string | null | undefined
  readonly unitPrice?: string | null | undefined
  readonly netAmount?: number | null | undefined
  readonly source?: 'CUSTOMER_PO' | 'OFFICE' | undefined
  readonly sourceFileId?: string | null | undefined
  readonly note?: string | null | undefined
  /** The row's version as read; none: a new row (the line has none yet). */
  readonly version?: number | undefined
}

export interface SaveBrandPricesBody {
  /** The order's currency as the person read it (a check: the price is typed in the order's currency). */
  readonly currency?: string | undefined
  readonly rows?: readonly BrandPriceRowBody[] | undefined
  readonly remove?: readonly { readonly id?: string | undefined; readonly version?: number | undefined }[] | undefined
}

const keyOf = (lineId: string | null | undefined): string => lineId ?? 'total'

/** The body's own problems by place (before the command). */
function bodyProblems(order: OrderRow, body: SaveBrandPricesBody): Issue[] {
  const issues: Issue[] = []
  if (isClosed(order.status)) issues.push({ path: 'body', message: BRAND_PRICE_WORDS.closedOrder })
  if (body.currency !== undefined && body.currency !== order.currency) issues.push({ path: 'body/currency', message: BRAND_PRICE_WORDS.currency(order.currency) })
  const seen = new Set<string>()
  for (const [index, row] of (body.rows ?? []).entries()) {
    const at = `body/rows/${index}`
    if (row.lineId === undefined) issues.push({ path: `${at}/lineId`, message: BRAND_PRICE_WORDS.lineNamed })
    if (row.source === undefined) issues.push({ path: `${at}/source`, message: BRAND_PRICE_WORDS.source })
    const unit = row.unitPrice !== undefined && row.unitPrice !== null
    const total = row.netAmount !== undefined && row.netAmount !== null
    if (row.lineId === null) {
      if (unit || !total) issues.push({ path: `${at}/netAmount`, message: BRAND_PRICE_WORDS.totalAmount })
    } else if (unit === total) {
      issues.push({ path: `${at}/unitPrice`, message: BRAND_PRICE_WORDS.lineOneOf })
    }
    if (unit && (parseDecimal(row.unitPrice)?.isNegative() ?? true)) issues.push({ path: `${at}/unitPrice`, message: BRAND_PRICE_WORDS.notNegative })
    if (total && row.netAmount! < 0) issues.push({ path: `${at}/netAmount`, message: BRAND_PRICE_WORDS.notNegative })
    if (row.lineId !== undefined) {
      if (seen.has(keyOf(row.lineId))) issues.push({ path: `${at}/lineId`, message: BRAND_PRICE_WORDS.twice })
      seen.add(keyOf(row.lineId))
    }
  }
  for (const [index, entry] of (body.remove ?? []).entries()) {
    if (entry.id === undefined) issues.push({ path: `body/remove/${index}/id`, message: BRAND_PRICE_WORDS.removedMeanwhile })
    if (entry.version === undefined) issues.push({ path: `body/remove/${index}/version`, message: BRAND_PRICE_WORDS.removedMeanwhile })
  }
  return issues
}

const sameRow = (row: BrandPriceRecord, data: { unitPrice: string | null; netAmount: number | null; source: string; sourceFileId: string | null; note: string | null }): boolean =>
  decimal(row.unitPrice) === data.unitPrice && row.netAmount === data.netAmount && row.source === data.source && row.sourceFileId === data.sourceFileId && row.note === data.note

/** The writes of one PUT inside its command (the order locked; every check by place and by version first, then the writes). */
async function saveInCommand(tools: CommandTools, context: OfficeContext, order: OrderRow, body: SaveBrandPricesBody): Promise<void> {
  const { tx, now } = tools
  const locked = await lockOrder(tx, order.id)
  if (isClosed(locked.status)) throw new ValidationError(BRAND_PRICE_WORDS.closedOrder, [{ path: 'body', message: BRAND_PRICE_WORDS.closedOrder }])
  const lineIds = new Set((await tx.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true } })).map((line) => line.id))
  const current = await brandPriceRowsOf(tx, [order.id])
  const byKey = new Map(current.map((row) => [keyOf(row.salesOrderLineId), row]))
  const byId = new Map(current.map((row) => [row.id, row]))
  const rows = body.rows ?? []
  const remove = body.remove ?? []
  const removing = new Set(remove.map((entry) => entry.id!))

  const place: Issue[] = []
  const stale: Issue[] = []
  for (const [index, row] of rows.entries()) {
    const at = `body/rows/${index}`
    if (row.lineId !== null && !lineIds.has(row.lineId!)) place.push({ path: `${at}/lineId`, message: BRAND_PRICE_WORDS.notALine })
    const existing = byKey.get(keyOf(row.lineId))
    if (existing && removing.has(existing.id)) place.push({ path: `${at}/lineId`, message: BRAND_PRICE_WORDS.removedAndTyped })
    else if (existing && row.version !== existing.version) stale.push({ path: `${at}/version`, message: row.version === undefined ? BRAND_PRICE_WORDS.typedMeanwhile(existing.version) : BRAND_PRICE_WORDS.atVersion(existing.version) })
    else if (!existing && row.version !== undefined) stale.push({ path: `${at}/version`, message: BRAND_PRICE_WORDS.removedMeanwhile })
  }
  for (const [index, entry] of remove.entries()) {
    const existing = byId.get(entry.id!)
    if (!existing) stale.push({ path: `body/remove/${index}/id`, message: BRAND_PRICE_WORDS.removedMeanwhile })
    else if (existing.version !== entry.version) stale.push({ path: `body/remove/${index}/version`, message: BRAND_PRICE_WORDS.atVersion(existing.version) })
  }
  // The customer's PO named: a file of this order, not deleted, of no other customer (the guard's rule, in words first).
  const fileIds = [...new Set(rows.flatMap((row) => (row.sourceFileId ? [row.sourceFileId] : [])))]
  const files = new Map(fileIds.length > 0 ? (await tx.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, recordType: true, recordId: true, status: true, partyId: true } })).map((file) => [file.id, file]) : [])
  for (const [index, row] of rows.entries()) {
    if (!row.sourceFileId) continue
    const file = files.get(row.sourceFileId)
    // s3-files (N11): a REMOVED file is no source either — only when the row names it now (a row kept as it was keeps its file: the
    // database guard refuses it only when the link is set or changed).
    const named = byKey.get(keyOf(row.lineId))?.sourceFileId !== row.sourceFileId
    if (!file || file.recordType !== 'SalesOrder' || file.recordId !== order.id || file.status === 'DELETED' || (named && file.status === 'REMOVED') || (file.partyId !== null && file.partyId !== order.partyId)) place.push({ path: `body/rows/${index}/sourceFileId`, message: BRAND_PRICE_WORDS.notAFile })
  }
  if (place.length > 0) throw new ValidationError(place.length === 1 ? place[0]!.message : 'The customer\'s prices cannot be saved like this.', place, place.length === 1 ? undefined : 'I prezzi del cliente non si possono salvare così.')
  if (stale.length > 0) throw new StaleBrandPricesError(stale)

  const priced: PricedOrder = { id: order.id, companyId: order.companyId, partyId: order.partyId }
  let changed = 0
  for (const entry of remove) {
    const existing = byId.get(entry.id!)!
    const { count } = await tx.orderBrandPrice.deleteMany({ where: { id: existing.id, version: existing.version } })
    if (count !== 1) throw new StaleBrandPricesError([{ path: 'body/remove', message: BRAND_PRICE_WORDS.removedMeanwhile }])
    auditBrandPrice(tools, priced, { action: 'brandPrices.remove', before: brandPriceAuditView(existing), after: null })
    changed++
  }
  for (const [index, row] of rows.entries()) {
    const data = {
      unitPrice: row.unitPrice === undefined || row.unitPrice === null ? null : priceText(row.unitPrice),
      netAmount: row.netAmount ?? null,
      source: row.source!,
      sourceFileId: row.sourceFileId ?? null,
      note: blankToNull(row.note),
    }
    const existing = byKey.get(keyOf(row.lineId))
    if (existing && sameRow(existing, data)) continue
    // Typed by this person now: a change of a PORTAL row makes it the factory's (the source sent, who typed it).
    const typed = { ...data, enteredById: context.actorId, enteredAt: now, updatedAt: now }
    if (existing) {
      const { count } = await tx.orderBrandPrice.updateMany({ where: { id: existing.id, version: existing.version }, data: { ...typed, version: { increment: 1 } } })
      if (count !== 1) throw new StaleBrandPricesError([{ path: `body/rows/${index}/version`, message: BRAND_PRICE_WORDS.stale }])
      auditBrandPrice(tools, priced, { action: 'brandPrices.change', before: brandPriceAuditView(existing), after: brandPriceAuditView({ ...existing, ...typed, version: existing.version + 1 }) })
    } else {
      const id = newId()
      await tx.orderBrandPrice.create({ data: { id, companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, salesOrderLineId: row.lineId ?? null, currency: order.currency, ...typed, createdAt: now }, select: { id: true } })
      auditBrandPrice(tools, priced, { action: 'brandPrices.set', after: brandPriceAuditView({ id, salesOrderLineId: row.lineId ?? null, currency: order.currency, ...typed, version: 1 }) })
    }
    changed++
  }
  if (changed === 0) throw new NothingToSave()
  // B-CP-017 (lead addition 1): the customer's PO a price was typed from is a priced file (the priced-file lock, cp-1b's).
  await markSourceFilesPriced(tools, priced, fileIds)
  announceBrandPrices(tools, priced)
}

/** PUT /sales/orders/:orderId/brand-prices (see the module's head). */
export async function saveBrandPrices(caller: CommandCaller, orderId: string, body: SaveBrandPricesBody, idempotencyKey?: string) {
  const { context, order } = await pricedOrder(caller, orderId, ORDERS_MANAGE)
  const problems = bodyProblems(order, body)
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'The customer\'s prices cannot be saved like this.', problems, problems.length === 1 ? undefined : 'I prezzi del cliente non si possono salvare così.')
  try {
    await command(caller, { name: 'brandPrices.save', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
      await saveInCommand(tools, context, order, body)
      return null
    })
  } catch (error) {
    if (!(error instanceof NothingToSave)) throw error
  }
  return caller.withClient(async (client) => priceCheckView(client, context, (await readOrder(client, order.id)) ?? order))
}

// ---- POST from-request: the customer's own prices of its request ------------------------------------------------------------

/** POST /sales/orders/:orderId/brand-prices/from-request (see the module's head). */
export async function takeOverBrandPrices(caller: CommandCaller, orderId: string, body: { readonly requestId?: string | undefined }, idempotencyKey?: string) {
  const { context, order } = await pricedOrder(caller, orderId, ORDERS_MANAGE)
  if (isClosed(order.status)) throw new ValidationError(BRAND_PRICE_WORDS.closedOrder, [{ path: 'body', message: BRAND_PRICE_WORDS.closedOrder }])
  try {
    await command(caller, { name: 'brandPrices.takeOver', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
      const { tx, now } = tools
      const locked = await lockOrder(tx, order.id)
      if (isClosed(locked.status)) throw new ValidationError(BRAND_PRICE_WORDS.closedOrder, [{ path: 'body', message: BRAND_PRICE_WORDS.closedOrder }])
      const lines = await tx.salesOrderLine.findMany({ where: { takenOut: false, orderId: order.id }, select: { id: true, seq: true, quantity: true, quoteLineId: true /* B-CP-076 */ } })
      const take = await takeOverOf(tx, order, lines, await brandPriceRowsOf(tx, [order.id]))
      if (take && body.requestId !== undefined && take.requestId !== body.requestId) throw new ValidationError(BRAND_PRICE_WORDS.notTheRequest, [{ path: 'body/requestId', message: BRAND_PRICE_WORDS.notTheRequest }])
      if (!take) throw new NothingToSave()
      const priced: PricedOrder = { id: order.id, companyId: order.companyId, partyId: order.partyId }
      for (const entry of take.takes) {
        const id = newId()
        // The customer's own price, carried from its request: PORTAL, no one in the office typed it (the guard's carry).
        const row = { id, companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, salesOrderLineId: entry.lineId, unitPrice: entry.unitPrice, netAmount: entry.netAmount /* B-CP-076: a line total when the request line was made into several */, currency: order.currency, source: 'PORTAL' as const, sourceFileId: null, note: null, enteredById: null, enteredAt: now }
        await tx.orderBrandPrice.create({ data: { ...row, createdAt: now, updatedAt: now }, select: { id: true } })
        auditBrandPrice(tools, priced, { action: 'brandPrices.takeOver', after: { ...brandPriceAuditView({ ...row, version: 1 }), requestId: take.requestId, requestLineIds: [entry.requestLineId] /* B-CP-076 */ } })
      }
      announceBrandPrices(tools, priced)
      return null
    })
  } catch (error) {
    if (!(error instanceof NothingToSave)) throw error
    throw new ConflictError(BRAND_PRICE_WORDS.nothingToTake)
  }
  return caller.withClient(async (client) => priceCheckView(client, context, (await readOrder(client, order.id)) ?? order))
}
