import { inWords, type Issue } from '../../core/errors'
import type { MinorUnits } from '../../core/money'
import type { BusinessDate } from '../../core/time'
import { LINE_CHANGE_STATUSES, MAX_REASON, type SalesOrderStatus } from '../orders/orders'
import { isGoodsLine, MAX_QUOTE_LINES, MAX_SIZE_QUANTITY, type SalesLineKind } from '../quotes/quotes'
import type { LinePick } from '../configurator/rules'
import { ONE_PERSON_WORDS, TO_MEASURE_SIZE } from '../../product/styles/to-measure'

/**
 * Order amendments (B-W2a-30; SAL-209 "confirmed orders locked", SAL-217 "order amendment with snapshot"; the design's
 * Lines tab "Amend order" → EditModeBar "Amendment N — not applied" → Review amendment (lines old → new by size, money
 * change, reason, whether the customer must accept again) and the Changes tab), pure. A confirmed order's lines change
 * only through an amendment: apps/factory-api's modules/sales/orders applies one in ONE command (the order locked, the
 * lines written, SalesOrderAmendment with the next revision and the order before and after, frozen). The snapshot holds
 * prices, never a cost (the table's grain is price: whoever reads a change without the cost grain sees it whole).
 *
 *   when      CONFIRMED, IN_PRODUCTION or READY (the …_sales_guards triggers: once anything shipped the lines are
 *             fixed; a later change is a return)
 *   what      the order's lines as they should be: a line's sizes and unit price, its description and note; a new line
 *             (a style in one colourway); a line left out is removed. Its customer reference and requested date. A
 *             made-to-measure line and a line closed short stay as they are (reopen it first)
 *   limits    B-OP-014 (order page plan N1): a line left out that work orders make is CLOSED SHORT in the same command, never
 *             deleted (their cells point at it): what is left of it will not be made or shipped, its gap goes to the work orders
 *             as a close of lines' does (cut pieces need their outcome); the diff names it REMOVED with `closedShort`. R6: EVERY
 *             line left out is taken out like that (SalesOrderLine.takenOut), never deleted, and counts in no total of the order —
 *             its net and VAT go to 0 and the order's total goes down, as the deleted line's did. (A line closed by "Close line"
 *             keeps its money: that is no change of the order.) B-SA-042 (sales page plan P6', R1; a business-rule
 *             change named for the Owner): a size MAY drop under what work orders make — the gap becomes a WorkOrderChange
 *             proposed in the same command (factory-domain order-apply), the work order never goes below what is cut, and
 *             pieces cut beyond the new figure are extra pieces with a named outcome; a made-to-measure unit is cancel only
 *   money     the lines priced again on the order's basis and VAT; the customer accepts again when asked (B-OL-005: the
 *             office's tick, else when the total goes up; SalesOrder.reapprovalNeededAt; the re-acceptance link, SAL-190)
 */

/** owr-ov-a39a48 (BLOCKS A39, a bug): also an order waiting for a yes — nothing of it was made or shipped (…_owr_ov_a39a48_guards). */
export const AMEND_STATUSES: readonly SalesOrderStatus[] = Object.freeze(['PENDING_APPROVAL', ...LINE_CHANGE_STATUSES])

/** The order's header as an amendment freezes it. */
export interface SnapshotHeader {
  readonly customerRef: string | null
  readonly requestedDate: BusinessDate | null
  readonly promiseDate: BusinessDate | null
  readonly paymentTerms: string | null
  readonly currency: string
  /** Null: the order's VAT is undecided (its customer had no tax details). */
  readonly taxMode: string | null
  readonly netAmount: MinorUnits
  readonly vatAmount: MinorUnits
  readonly grossAmount: MinorUnits
}

export interface SnapshotSize {
  readonly size: string
  readonly quantity: number
  /** The size's own unit price when it differs from the line's; null: the line's. */
  readonly unitPrice: string | null
}

/** One line as an amendment freezes it: prices, never a cost. */
export interface SnapshotLine {
  readonly id: string
  readonly seq: number
  readonly kind: SalesLineKind
  readonly styleId: string
  readonly colourwayId: string
  readonly description: string | null
  readonly note: string | null
  readonly quantity: number
  readonly unitPrice: string
  /** Its price was still to come: its 0 is no price. */
  readonly priceToFollow?: true | undefined
  readonly netAmount: MinorUnits
  /** Null while the order's VAT is undecided. */
  readonly vatRatePct: string | null
  readonly vatAmount: MinorUnits
  readonly closedShortQuantity: number | null
  readonly sizes: readonly SnapshotSize[]
}

export interface OrderSnapshot {
  readonly header: SnapshotHeader
  readonly lines: readonly SnapshotLine[]
}

/** The snapshot in a fixed order (lines by seq, sizes as given): what SalesOrderAmendment.before/after stores. */
export function snapshotOf(header: SnapshotHeader, lines: readonly SnapshotLine[]): OrderSnapshot {
  return {
    header: { ...header },
    lines: [...lines].sort((a, b) => a.seq - b.seq).map((line) => ({ ...line, sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: size.unitPrice })) })),
  }
}

// ---- the difference -------------------------------------------------------------------------------------------------

export const LINE_CHANGES = ['ADDED', 'REMOVED', 'CHANGED'] as const
export type LineChangeKind = (typeof LINE_CHANGES)[number]

export interface SizeChange {
  readonly size: string
  readonly before: number
  readonly after: number
}

export interface LineChange {
  readonly change: LineChangeKind
  /** The line (a new line: its id once written). */
  readonly lineId: string
  readonly seq: number
  readonly styleId: string
  readonly colourwayId: string
  readonly piecesBefore: number
  readonly piecesAfter: number
  /** Every size whose pieces differ, old → new (0: not there). */
  readonly sizes: readonly SizeChange[]
  /** Its unit price old → new, when it changed (null otherwise). */
  readonly unitPrice: { readonly before: string | null; readonly after: string | null } | null
  readonly netBefore: MinorUnits
  readonly netAfter: MinorUnits
  /** The description or the note changed. */
  readonly textChanged: boolean
  /** B-OP-014: a line left out that work orders make — closed short (it stays on the order), not deleted. */
  readonly closedShort: boolean
  /** B-OP-014: a line closed short before and open again after (a put-back of the change that closed it): what was left comes back. */
  readonly reopened: boolean
}

export interface HeaderChange {
  readonly field: 'customerRef' | 'requestedDate'
  readonly before: string | null
  readonly after: string | null
}

export interface AmendmentDiff {
  readonly lines: readonly LineChange[]
  readonly header: readonly HeaderChange[]
  readonly netBefore: MinorUnits
  readonly netAfter: MinorUnits
  readonly grossBefore: MinorUnits
  readonly grossAfter: MinorUnits
  /**
   * The net total changed (the amount moves, never which way: every reader of the diff may know it). B-OL-005 (order lines plan
   * D3): whether the customer is asked to accept the order again is the office's choice, `customerAsked` below.
   */
  readonly reacceptanceNeeded: boolean
  /** Nothing changes at all. */
  readonly empty: boolean
}

const sizeMap = (line: SnapshotLine | undefined): Map<string, number> => new Map((line?.sizes ?? []).map((size) => [size.size, size.quantity]))

/** What an amendment changes, line by line and size by size (the review dialog and the Changes tab). */
export function amendmentDiff(before: OrderSnapshot, after: OrderSnapshot): AmendmentDiff {
  const oldLines = new Map(before.lines.map((line) => [line.id, line]))
  const newLines = new Map(after.lines.map((line) => [line.id, line]))
  const changes: LineChange[] = []
  const ids = [...new Set([...before.lines.map((line) => line.id), ...after.lines.map((line) => line.id)])]
  for (const id of ids) {
    const old = oldLines.get(id)
    const now = newLines.get(id)
    const reference = (now ?? old)!
    const oldSizes = sizeMap(old)
    const newSizes = sizeMap(now)
    const order = [...new Set([...(old?.sizes ?? []).map((size) => size.size), ...(now?.sizes ?? []).map((size) => size.size)])]
    const sizes = order.flatMap((size) => ((oldSizes.get(size) ?? 0) === (newSizes.get(size) ?? 0) ? [] : [{ size, before: oldSizes.get(size) ?? 0, after: newSizes.get(size) ?? 0 }]))
    const priceBefore = old?.unitPrice ?? null
    const priceAfter = now?.unitPrice ?? null
    // A size that leaves, one that comes at the line's price, or another order of them moves no price; a price of its own on a size does.
    const ownPriceBefore = (size: string): string | null => old?.sizes.find((one) => one.size === size)?.unitPrice ?? null
    const priceChanged = old !== undefined && now !== undefined && (priceBefore !== priceAfter || now.sizes.some((size) => (size.unitPrice ?? null) !== ownPriceBefore(size.size)))
    const textChanged = old !== undefined && now !== undefined && (old.description !== now.description || old.note !== now.note)
    // B-OP-014: a line closed short by the amendment (left out while work orders make it): REMOVED, what is left of it to 0.
    if (old !== undefined && now !== undefined && old.closedShortQuantity === null && now.closedShortQuantity !== null) {
      const left = Math.max(0, now.quantity - now.closedShortQuantity)
      changes.push({
        change: 'REMOVED',
        lineId: id,
        seq: reference.seq,
        styleId: reference.styleId,
        colourwayId: reference.colourwayId,
        piecesBefore: old.quantity,
        piecesAfter: left,
        sizes: left === 0 ? old.sizes.flatMap((size) => (size.quantity > 0 ? [{ size: size.size, before: size.quantity, after: 0 }] : [])) : [],
        unitPrice: null,
        netBefore: old.netAmount,
        netAfter: now.netAmount,
        textChanged: false,
        closedShort: true,
        reopened: false,
      })
      continue
    }
    // B-OP-014: a line reopened by the amendment (a put-back of the change that closed it short): what was left of it comes back.
    if (old !== undefined && now !== undefined && old.closedShortQuantity !== null && now.closedShortQuantity === null) {
      const left = Math.max(0, old.quantity - old.closedShortQuantity)
      const was = left === 0 ? new Map<string, number>() : oldSizes
      changes.push({
        change: 'CHANGED',
        lineId: id,
        seq: reference.seq,
        styleId: reference.styleId,
        colourwayId: reference.colourwayId,
        piecesBefore: left,
        piecesAfter: now.quantity,
        sizes: order.flatMap((size) => ((was.get(size) ?? 0) === (newSizes.get(size) ?? 0) ? [] : [{ size, before: was.get(size) ?? 0, after: newSizes.get(size) ?? 0 }])),
        unitPrice: priceChanged ? { before: priceBefore, after: priceAfter } : null,
        netBefore: old.netAmount,
        netAfter: now.netAmount,
        textChanged,
        closedShort: false,
        reopened: true,
      })
      continue
    }
    const change: LineChangeKind | null = old === undefined ? 'ADDED' : now === undefined ? 'REMOVED' : sizes.length > 0 || priceChanged || textChanged || old.quantity !== now.quantity ? 'CHANGED' : null
    if (change === null) continue
    changes.push({
      change,
      lineId: id,
      seq: reference.seq,
      styleId: reference.styleId,
      colourwayId: reference.colourwayId,
      piecesBefore: old?.quantity ?? 0,
      piecesAfter: now?.quantity ?? 0,
      sizes,
      unitPrice: change === 'CHANGED' && priceChanged ? { before: priceBefore, after: priceAfter } : null,
      netBefore: old?.netAmount ?? 0,
      netAfter: now?.netAmount ?? 0,
      textChanged,
      closedShort: false,
      reopened: false,
    })
  }
  changes.sort((a, b) => a.seq - b.seq)
  const header: HeaderChange[] = []
  for (const field of ['customerRef', 'requestedDate'] as const) {
    if (before.header[field] !== after.header[field]) header.push({ field, before: before.header[field], after: after.header[field] })
  }
  const netBefore = before.header.netAmount
  const netAfter = after.header.netAmount
  return {
    lines: changes,
    header,
    netBefore,
    netAfter,
    grossBefore: before.header.grossAmount,
    grossAfter: after.header.grossAmount,
    reacceptanceNeeded: netBefore !== netAfter,
    empty: changes.length === 0 && header.length === 0,
  }
}

// ---- what an amendment may do ------------------------------------------------------------------------------------------

/** One line of the amendment as sent: an existing line (its id) or a new one (style and colourway). */
export interface AmendLineInput {
  readonly id?: string | undefined
  readonly styleId?: string | undefined
  readonly colourwayId?: string | undefined
  readonly sizes?: readonly { readonly size: string; readonly quantity: number; readonly unitPrice?: string | null | undefined }[] | undefined
  readonly unitPrice?: string | null | undefined
  readonly description?: string | null | undefined
  readonly note?: string | null | undefined
  /** B-W2b-374 (XF3:02): a NEW line's options (an existing line keeps its own: they change in its Options dialog). */
  readonly options?: readonly LinePick[] | undefined
  /**
   * FR-2 (fix round 2026-12-21, R2 #14; rule R3): a NEW line a customer asked made to measure after Confirm (sales line-asks): its size is
   * the person's base size, never a size or SKU asked of the product (the API's newLineDraft and customSizesFor). Internal: no HTTP
   * body names it.
   */
  readonly madeToMeasure?: boolean | undefined
  /**
   * A NEW line that takes the place of a line of this order (the same pieces in another colour): it keeps that line's price as it stands — still to
   * come, agreed, or typed — and what the customer said to it. Internal: no HTTP body names it.
   */
  readonly comesFrom?: string | undefined
}

/** A line of the order now, with what its work orders already make per size (cells not cancelled). B-OP-014: one left out is closed short. */
export interface AmendableLine {
  readonly id: string
  readonly seq: number
  readonly kind: SalesLineKind
  readonly closedShort: boolean
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
  /** Pieces in work orders, per size (a made-to-measure unit: size ''): B-OP-014 — a line with any, left out, is closed short. */
  readonly inWorkOrders: ReadonlyMap<string, number>
}

export interface AmendmentCheck {
  readonly status: SalesOrderStatus
  readonly reason: string | null | undefined
  readonly lines: readonly AmendLineInput[]
  readonly current: readonly AmendableLine[]
  /**
   * owr-ov-a5 (BLOCKS A40; the override kit): the office's own amendment — a kept line may name another style or colourway (its
   * colour or product changed in place, "before print"; the API passes it with a reason and refuses it once work orders make the
   * line). Off (a customer's request carried out, a split, a put-back, a charge): a line keeps its style and colourway, as before.
   */
  readonly restyle?: boolean
  /** A change put back: its lines go back to what they were. */
  readonly putBack?: boolean | undefined
}

const LINE_TEXT = { description: 1000, note: 2000 } as const

/** Why the order cannot take an amendment in this state; null when it can. */
export const amendStateProblem = (status: SalesOrderStatus): string | null => amendStateSaid(status)?.message ?? null
/** The same in both languages. */
export const amendStateSaid = (status: SalesOrderStatus): ReturnType<typeof inWords> | null =>
  AMEND_STATUSES.includes(status) ? null : inWords(`The order is ${status}: its lines no longer change (once anything shipped they are fixed; a later change is a return).`, 'Le righe di questo ordine non cambiano più: dopo la prima spedizione restano così, e una modifica diventa un reso.')

/**
 * The problems of an amendment's lines, in words, by path (body/lines/<i>/…): a reason that fits (B-OL-004: none is fine); at least one line; existing
 * lines named once (B-SA-042: a size under what work orders make is allowed; B-OP-014: a line they make may be left out —
 * it is closed short, `leftOutOf`); a made-to-measure line or a line closed short unchanged and never left out; a new line
 * names its style and colourway; whole pieces. Style, colourway and sizes offered are the API's checks (they read the catalogue).
 */
export function amendmentProblems(check: AmendmentCheck): Issue[] {
  const issues: Issue[] = []
  // B-OL-004 (D2): the reason is optional (none: the amendment stores ./reasons AUTOMATIC_REASONS.amend); typed, it fits the column.
  if (typeof check.reason === 'string' && check.reason.trim().length > MAX_REASON) issues.push({ path: 'body/reason', ...inWords(`At most ${MAX_REASON} characters.`, `Al massimo ${MAX_REASON} caratteri.`) })
  if (check.lines.length === 0) issues.push({ path: 'body/lines', ...inWords('An order keeps at least one line: to stop the whole order, cancel it.', 'Un ordine tiene almeno una riga: per fermarlo tutto, annullalo.') })
  if (check.lines.length > MAX_QUOTE_LINES) issues.push({ path: 'body/lines', ...inWords(`An order holds at most ${MAX_QUOTE_LINES} lines.`, `Un ordine ha al massimo ${MAX_QUOTE_LINES} righe.`) })
  const current = new Map(check.current.map((line) => [line.id, line]))
  const named = new Set<string>()
  check.lines.forEach((line, index) => {
    const at = `body/lines/${index}`
    for (const [field, max] of Object.entries(LINE_TEXT) as ['description' | 'note', number][]) {
      const value = line[field]
      if (typeof value === 'string' && value.trim().length > max) issues.push({ path: `${at}/${field}`, ...inWords(`At most ${max} characters.`, `Al massimo ${max} caratteri.`) })
    }
    ;(line.sizes ?? []).forEach((size, sizeIndex) => {
      if (!Number.isInteger(size.quantity) || size.quantity < 0 || size.quantity > MAX_SIZE_QUANTITY) issues.push({ path: `${at}/sizes/${sizeIndex}/quantity`, ...inWords(`Whole pieces from 0 to ${MAX_SIZE_QUANTITY}.`, `Pezzi interi da 0 a ${MAX_SIZE_QUANTITY}.`) })
    })
    if (line.id === undefined) {
      if (!line.styleId) issues.push({ path: `${at}/styleId`, ...inWords('A new line names its style.', 'Una riga nuova vuole il suo prodotto.') })
      if (!line.colourwayId) issues.push({ path: `${at}/colourwayId`, ...inWords('A new line names its colourway.', 'Una riga nuova vuole il suo colore.') })
      if (!line.sizes || line.sizes.every((size) => size.quantity === 0)) issues.push({ path: `${at}/sizes`, ...inWords('A size grid line has at least one piece.', 'Una riga con le taglie ha almeno un pezzo.') })
      return
    }
    const existing = current.get(line.id)
    if (!existing) {
      issues.push({ path: `${at}/id`, ...inWords('Not a line of this order.', 'Non è una riga di questo ordine.') })
      return
    }
    if (named.has(line.id)) issues.push({ path: `${at}/id`, ...inWords('This line is named twice.', 'Questa riga è indicata due volte.') })
    named.add(line.id)
    if (line.styleId !== undefined || line.colourwayId !== undefined) {
      if (!check.restyle) issues.push({ path: `${at}/colourwayId`, ...inWords("A line keeps its style and colourway: remove it and add a new line for another one.", 'Una riga tiene il suo prodotto e il suo colore: per cambiarli toglila e aggiungine una nuova.') })
      // owr-ov-a5 (BLOCKS A40): never a made-to-measure unit (sold to its measures) nor a line closed short (reopen it first).
      else if (existing.kind === 'MADE_TO_MEASURE') issues.push({ path: `${at}/colourwayId`, ...inWords('A made-to-measure unit keeps its style and colourway: remove it and add a new unit for another one.', 'Un capo su misura tiene il suo prodotto e il suo colore: per cambiarli toglilo e aggiungine uno nuovo.') })
      else if (existing.closedShort) issues.push({ path: `${at}/colourwayId`, ...inWords('This line is closed short: reopen it first.', 'Questa riga è chiusa con meno pezzi: prima riaprila.') })
    }
    const sizesChange = line.sizes !== undefined && JSON.stringify([...line.sizes].filter((size) => size.quantity > 0).map((size) => [size.size, size.quantity]).sort()) !== JSON.stringify(existing.sizes.map((size) => [size.size, size.quantity]).sort())
    const sizePrice = (line.sizes ?? []).some((size) => size.unitPrice !== undefined)
    // Made for one person: its body, size, cloth and one piece stay. Its price touches none of them, and changes like any other line's.
    if (existing.kind === 'MADE_TO_MEASURE' && (sizesChange || sizePrice)) issues.push({ path: `${at}/sizes`, ...inWords('This line is made to measure for one person: its size and its piece stay. Its price may change.', 'Questa riga è su misura per una persona: taglia e pezzo restano, il prezzo può cambiare.') })
    if (existing.closedShort && (sizesChange || sizePrice || line.unitPrice !== undefined)) issues.push({ path: `${at}/sizes`, ...inWords('This line is closed short: reopen it first.', 'Questa riga è chiusa con meno pezzi: prima riaprila.') })
    // One garment to measure is one person's: more of them on this line would share one basket and one sheet. A put-back restores what was.
    const measured = (rows: readonly { readonly size: string; readonly quantity: number }[]): number => rows.find((size) => size.size === TO_MEASURE_SIZE)?.quantity ?? 0
    if (check.putBack !== true && line.sizes !== undefined && measured(line.sizes) > Math.max(1, measured(existing.sizes))) issues.push({ path: `${at}/sizes`, ...inWords(ONE_PERSON_WORDS.en, ONE_PERSON_WORDS.it) })
    // B-SA-042 (P6', R1): a size may go under what work orders make — the gap is proposed to them (a WorkOrderChange), never refused here.
    if (existing.kind === 'SIZE_GRID' && line.sizes !== undefined && line.sizes.every((size) => size.quantity === 0)) issues.push({ path: `${at}/sizes`, ...inWords('A line keeps at least one piece: leave the line out to remove it.', 'Una riga tiene almeno un pezzo: per non averla più, toglila.') })
  })
  for (const line of check.current) {
    if (named.has(line.id)) continue
    // B-OP-014, R6: a line left out is closed in the same command (`leftOutOf`), never refused and never deleted.
    if (line.closedShort) issues.push({ path: 'body/lines', ...inWords(`Line ${line.seq} is closed short: reopen it before removing it.`, `La riga ${line.seq} è chiusa con meno pezzi: prima di toglierla riaprila.`) })
    if (line.kind === 'MADE_TO_MEASURE') issues.push({ path: 'body/lines', ...inWords(`Line ${line.seq} is made to measure for one person: a change never leaves it out. Close the line instead.`, `La riga ${line.seq} è su misura per una persona: una modifica non la toglie. Chiudila.`) })
  }
  return issues
}

/**
 * R6, "nothing is ever deleted" (owner round 2026-12-17, plan §10; B-OP-014 before it): the order's lines an amendment leaves out (not
 * named) are TAKEN OUT — closed in the same command, every one of them, whether work orders make them or nothing refers to them — and
 * come back with "Put it back" (Reopen lines). No change of an order deletes a line. Lines closed already and made-to-measure units are
 * never left out (amendmentProblems says so).
 */
export function leftOutOf(check: Pick<AmendmentCheck, 'lines' | 'current'>): string[] {
  const named = new Set(check.lines.flatMap((line) => (line.id ? [line.id] : [])))
  return check.current.filter((line) => !named.has(line.id)).map((line) => line.id)
}

// ── B-OL-005 (order lines plan D3; 18 F10): the customer accepts the new order again only when asked ──
/** The money of a change as the ask reads it: the order's net before and after, and a fee charged on top (minor units). */
export interface ChangeMoney {
  readonly netBefore: MinorUnits
  readonly netAfter: MinorUnits
  /** A priced change's fee (its extra pieces' CHARGE too); null or absent: none. */
  readonly feeAmount?: MinorUnits | null | undefined
}

/** What the customer pays goes up: a higher net, or a fee charged (the preview's `totalUp`, for readers with the price grain). */
export const totalGoesUp = (money: ChangeMoney): boolean => money.netAfter > money.netBefore || (money.feeAmount ?? 0) > 0

/** The amount moves at all, never which way (the preview's `amountChanges`, every writer: Sales never learns the direction). */
export const amountMoves = (money: ChangeMoney): boolean => money.netAfter !== money.netBefore || (money.feeAmount ?? 0) > 0

/**
 * Whether a change asks the customer to accept the order again (SalesOrderAmendment.reacceptanceNeeded and the order's
 * reapprovalNeededAt): the office's tick (`askCustomer`), else only when what the customer pays goes up — before B-OL-005 every
 * change that moved the net asked, one that lowered it too. A split and a put-back never ask (their callers say so).
 */
export const customerAsked = (askCustomer: boolean | null | undefined, money: ChangeMoney): boolean => (typeof askCustomer === 'boolean' ? askCustomer : totalGoesUp(money))
// ── end B-OL-005 ──

/**
 * owr-s3-asks (Owner round 2026-12-17, decision D3): a customer's OWN change we accept asks nobody again when the customer said yes
 * already — the person who asked sees prices (their ask is the yes), or the customer agreed our counter-offer with a price. A fee WE put
 * on top was never theirs: it is asked.
 */
export const stillToAccept = (asked: boolean, customerSaidYes: boolean, feeAmount: MinorUnits | null | undefined): boolean => asked && !(customerSaidYes && (feeAmount ?? 0) <= 0)

/** The next amendment's number on an order: one more than the highest so far (1 for the first). */
export const nextRevision = (revisions: readonly number[]): number => Math.max(0, ...revisions) + 1

/**
 * A change of an order is about money when it moves the price of a line, adds or takes off a charge, or has a price of its own (parts, a fee): why it was
 * made can then name an amount. More pieces, another colour or another day are not, though the total moves with them.
 */
export function changeOfMoney(change: { readonly before: OrderSnapshot; readonly after: OrderSnapshot; readonly priceDeltaLines: unknown; readonly feeAmount: number | null }): boolean {
  if (change.feeAmount !== null || (change.priceDeltaLines !== null && change.priceDeltaLines !== undefined)) return true
  const goods = new Map([...change.before.lines, ...change.after.lines].map((line) => [line.id, isGoodsLine(line)]))
  return amendmentDiff(change.before, change.after).lines.some((line) => line.unitPrice !== null || goods.get(line.lineId) === false)
}
