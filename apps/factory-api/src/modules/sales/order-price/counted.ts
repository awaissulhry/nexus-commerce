import type { OrderSnapshot } from '@nexus/factory-domain/sales/amendments/amendments'
import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import { FIRST_PRICE_ACTION, SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { openYesSince, priceYesOpen } from '../orders-depth/approval'
import { moneyWithFirstPrices } from '../orders/pricing'
import { readLines, readOrder, type LineRecord } from '../orders/store'
import { priceRecordOf, replacedOn, splitSourcesOf, type PriceRecord, type Reader } from './facts'

/**
 * THE PRICES THAT COUNT FOR THE CUSTOMER. A new price that a second person of the factory has not said yes to (or said no to) may still be taken back,
 * so the customer's own pages do not show it. They show the order as it stood just before the first change that this yes is about:
 *
 *   a line that was there    its price of then, each size's own too; what was changed earlier stands as it is
 *   a line added since       "to come"; so is a price typed for the first time since
 *   a charge added since     not shown
 *
 * The pieces are those of today, and every sum is made of these prices. After the yes the new prices are there, and the customer is asked. Only orders
 * with such an open yes are in the answer.
 */
export interface CountedLine {
  readonly unitPrice: string
  readonly priceToFollow: boolean
  /** A size's own price; null: the line's. */
  readonly sizes: ReadonlyMap<string, string | null>
  readonly netAmount: number
  readonly vatAmount: number
  /** Another price than the line has today. */
  readonly other: boolean
}
export interface CountedOrder {
  readonly netAmount: number
  readonly vatAmount: number
  readonly grossAmount: number
  readonly lines: ReadonlyMap<string, CountedLine>
  /** Charges the customer does not know yet. */
  readonly leftOut: ReadonlySet<string>
}

export async function countedPrices(db: Reader, orderIds: readonly string[]): Promise<ReadonlyMap<string, CountedOrder>> {
  const out = new Map<string, CountedOrder>()
  if (orderIds.length === 0) return out
  const ids = [...orderIds]
  // The yes is asked on the order, or on the one it was split from.
  const asked = await db.approvalTask.findMany({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: { in: ids } }, select: { recordId: true }, distinct: ['recordId'] })
  const parts = await db.auditLog.findMany({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', recordId: { in: ids } }, select: { recordId: true }, distinct: ['recordId'] })
  for (const orderId of new Set([...asked, ...parts].flatMap((row) => (row.recordId ? [row.recordId] : [])))) {
    if ((await priceYesOpen(db, orderId)) === null) continue
    const counted = await countedOrder(db, orderId)
    if (counted) out.set(orderId, counted)
  }
  return out
}

/** A line's prices as they stood; null: it had none yet. */
interface Stood {
  readonly unitPrice: string | null
  readonly sizes: ReadonlyMap<string, string | null>
}

async function countedOrder(db: Reader, orderId: string): Promise<CountedOrder | null> {
  const since = await openYesSince(db, orderId)
  const record = since && (await priceRecordOf(db, 'ORDER', orderId))
  const order = record && (await readOrder(db, orderId))
  if (!since || !record || !order) return null
  const { stood, first } = await asItStood(db, record, since)
  const stored = await readLines(db, orderId)
  // Without a change since, only first prices were typed: every other line is as it was.
  const added = (line: LineRecord): boolean => stood !== null && !stood.has(line.id)
  const leftOut = new Set(stored.filter((line) => !isGoodsLine(line) && added(line)).map((line) => line.id))
  const changed = new Map<string, Stood>()
  for (const line of stored) {
    if (!isGoodsLine(line) || line.takenOut || line.priceToFollow) continue
    const was: Stood | undefined = first.has(line.id) || added(line) ? { unitPrice: null, sizes: new Map() } : stood?.get(line.id)
    if (was && !samePrices(line, was)) changed.set(line.id, was)
  }
  if ((changed.size === 0 && leftOut.size === 0) || !stored.some(isGoodsLine)) return null
  const lines = stored
    .filter((line) => !leftOut.has(line.id))
    .map((line): LineRecord => {
      const was = changed.get(line.id)
      return was ? { ...line, unitPrice: decimal(was.unitPrice ?? '0'), sizes: line.sizes.map((size) => { const own = was.sizes.get(size.size) ?? null; return { ...size, unitPrice: own === null ? null : decimal(own) } }) } : line
    })
  const money = moneyWithFirstPrices(order, lines, new Map())
  const sums = new Map(money.lines.flatMap((line) => (line.id === null ? [] : [[line.id, line] as const])))
  return {
    netAmount: money.netAmount,
    vatAmount: money.vatAmount,
    grossAmount: money.grossAmount,
    leftOut,
    lines: new Map(
      lines.flatMap((line) => {
        const sum = sums.get(line.id)
        if (!isGoodsLine(line) || line.takenOut || !sum) return []
        const was = changed.get(line.id)
        return [[line.id, { unitPrice: line.unitPrice.toString(), priceToFollow: was ? was.unitPrice === null : line.priceToFollow, sizes: new Map(line.sizes.map((size) => [size.size, size.unitPrice === null ? null : size.unitPrice.toString()])), netAmount: sum.netAmount, vatAmount: sum.vatAmount, other: was !== undefined }] as const]
      }),
    ),
  }
}

const decimal = (value: string) => new Dec(value) as unknown as LineRecord['unitPrice']
const samePrices = (line: LineRecord, was: Stood): boolean =>
  was.unitPrice !== null && samePrice(was.unitPrice, line.unitPrice) && line.sizes.every((size) => samePrice(was.sizes.get(size.size) ?? was.unitPrice, size.unitPrice ?? line.unitPrice))

/**
 * The lines before the first change since then, at the lines of today: also where the order was split off since, or a line took another one's place
 * (another colour of the same pieces). Null: nothing was changed. `first`: the lines whose first price came since.
 */
async function asItStood(db: Reader, record: PriceRecord, since: Date): Promise<{ readonly stood: ReadonlyMap<string, Stood> | null; readonly first: ReadonlySet<string> }> {
  const own = (await replacedOn(db, record)).filter((pair) => pair.at >= since)
  const today = (ids: readonly string[]): string[] => own.reduce((all, pair) => (all.includes(pair.from) ? [...all, pair.to] : all), [...ids])
  let stood: Map<string, Stood> | null = null
  const first = new Set<string>()
  // From the order of today back to what it was split from: the oldest change of them all says how it stood.
  for (const level of [{ id: record.id, until: null, into: null }, ...(await splitSourcesOf(db, record)).map((source) => ({ id: source.record.id, until: source.until, into: source.into }))]) {
    if (level.until !== null && level.until < since) break
    const during = { gte: since, ...(level.until ? { lte: level.until } : {}) }
    const here = (lineId: string): string[] => today(level.into ? (level.into.get(lineId) ?? []) : [lineId])
    const change = await db.salesOrderAmendment.findFirst({ where: { orderId: level.id, createdAt: during }, orderBy: [{ createdAt: 'asc' }, { revision: 'asc' }], select: { before: true } })
    if (change) stood = new Map((change.before as unknown as OrderSnapshot).lines.flatMap((line) => here(line.id).map((id) => [id, { unitPrice: line.priceToFollow ? null : line.unitPrice, sizes: new Map(line.sizes.map((size) => [size.size, size.unitPrice])) }] as const)))
    for (const row of await db.auditLog.findMany({ where: { action: FIRST_PRICE_ACTION, recordType: 'SalesOrder', recordId: level.id, at: during }, select: { after: true } })) {
      const ids = (row.after as { readonly lineIds?: unknown } | null)?.lineIds
      if (Array.isArray(ids)) for (const id of ids as string[]) for (const now of here(id)) first.add(now)
    }
  }
  return { stood, first }
}

/** The order's sums as the customer knows them. */
export const orderAsCounted = <O extends { readonly netAmount: number; readonly vatAmount: number; readonly grossAmount: number }>(order: O, counted: CountedOrder | null | undefined): O =>
  counted ? { ...order, netAmount: counted.netAmount, vatAmount: counted.vatAmount, grossAmount: counted.grossAmount } : order

type Priced = { readonly id: string; readonly netAmount: number }
/** Its lines, each at the price the customer knows, without the charges they do not know; whatever else the row holds stays. */
export function linesAsCounted<L extends Priced>(lines: readonly L[], counted: CountedOrder | null | undefined): L[] {
  if (!counted) return [...lines]
  return lines.flatMap((line) => {
    if (counted.leftOut.has(line.id)) return []
    const known = counted.lines.get(line.id)
    if (!known) return [line]
    const row = line as L & { readonly vatAmount?: number; readonly unitPrice?: unknown; readonly priceToFollow?: boolean; readonly sizes?: readonly { readonly size: string; readonly unitPrice: unknown }[] }
    return [
      {
        ...line,
        netAmount: known.netAmount,
        ...(row.vatAmount === undefined ? {} : { vatAmount: known.vatAmount }),
        ...(row.unitPrice === undefined ? {} : { unitPrice: new Dec(known.unitPrice) }),
        ...(row.priceToFollow === undefined ? {} : { priceToFollow: known.priceToFollow }),
        ...(row.sizes === undefined ? {} : { sizes: row.sizes.map((size) => { const own = known.sizes.get(size.size) ?? null; return { ...size, unitPrice: own === null ? null : new Dec(own) } }) }),
      },
    ]
  })
}
