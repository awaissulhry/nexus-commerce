import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import { SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { serverClock } from '../../../core/time'
import { priceYesOpen } from '../orders-depth/approval'
import { moneyWithFirstPrices } from '../orders/pricing'
import { readLines, readOrder } from '../orders/store'
import { priceFactsOf, priceRecordOf, type Reader } from './facts'

/**
 * THE PRICES THAT COUNT FOR THE CUSTOMER. A new price that a second person of the factory has not said yes to (or said no to) may still be taken back,
 * so the customer's own pages do not show it: a line has the price they know, or "to come" while they never read one; the order's sums are made of
 * these. After the yes, the new price is there and they are asked. Only orders with such an open yes are in the answer.
 */
export interface CountedLine {
  readonly unitPrice: string
  readonly priceToFollow: boolean
  readonly netAmount: number
  readonly vatAmount: number
  /** Another price than the line has today: the prices of its sizes are not the ones they know either. */
  readonly other: boolean
}
export interface CountedOrder {
  readonly netAmount: number
  readonly vatAmount: number
  readonly grossAmount: number
  readonly lines: ReadonlyMap<string, CountedLine>
}

export async function countedPrices(db: Reader, orderIds: readonly string[], now: Date = serverClock.now()): Promise<ReadonlyMap<string, CountedOrder>> {
  const out = new Map<string, CountedOrder>()
  if (orderIds.length === 0) return out
  const ids = [...orderIds]
  // The yes is asked on the order, or on the one it was split from.
  const asked = await db.approvalTask.findMany({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: { in: ids } }, select: { recordId: true }, distinct: ['recordId'] })
  const parts = await db.auditLog.findMany({ where: { action: SPLIT_OFF_ACTION, recordType: 'SalesOrder', recordId: { in: ids } }, select: { recordId: true }, distinct: ['recordId'] })
  for (const orderId of new Set([...asked, ...parts].flatMap((row) => (row.recordId ? [row.recordId] : [])))) {
    if ((await priceYesOpen(db, orderId)) === null) continue
    const counted = await countedOrder(db, orderId, now)
    if (counted) out.set(orderId, counted)
  }
  return out
}

async function countedOrder(db: Reader, orderId: string, now: Date): Promise<CountedOrder | null> {
  const record = await priceRecordOf(db, 'ORDER', orderId)
  const order = await readOrder(db, orderId)
  if (!record || !order) return null
  const { known } = await priceFactsOf(db, record, now)
  const stored = await readLines(db, orderId)
  const other = new Set(stored.filter((line) => known.has(line.id) && !line.priceToFollow && !samePrice(known.get(line.id) ?? null, line.unitPrice)).map((line) => line.id))
  if (other.size === 0 || !stored.some(isGoodsLine)) return null
  // One price for the line: its sizes' own prices came with the new one, or went with it.
  const lines = stored.map((line) => (other.has(line.id) ? { ...line, sizes: line.sizes.map((size) => ({ ...size, unitPrice: null })) } : line))
  const money = moneyWithFirstPrices(order, lines, new Map([...other].map((id) => [id, known.get(id) ?? '0'])))
  return {
    netAmount: money.netAmount,
    vatAmount: money.vatAmount,
    grossAmount: money.grossAmount,
    lines: new Map(money.lines.flatMap((line) => (line.id === null || !known.has(line.id) ? [] : [[line.id, { unitPrice: line.unitPrice, priceToFollow: (known.get(line.id) ?? null) === null, netAmount: line.netAmount, vatAmount: line.vatAmount, other: other.has(line.id) }] as const]))),
  }
}

/** The order's sums as the customer knows them. */
export const orderAsCounted = <O extends { readonly netAmount: number; readonly vatAmount: number; readonly grossAmount: number }>(order: O, counted: CountedOrder | null | undefined): O =>
  counted ? { ...order, netAmount: counted.netAmount, vatAmount: counted.vatAmount, grossAmount: counted.grossAmount } : order

type Priced = { readonly id: string; readonly netAmount: number }
/** Its lines, each at the price the customer knows; whatever else the row holds stays. */
export function linesAsCounted<L extends Priced>(lines: readonly L[], counted: CountedOrder | null | undefined): L[] {
  if (!counted) return [...lines]
  return lines.map((line) => {
    const known = counted.lines.get(line.id)
    if (!known) return line
    const row = line as L & { readonly vatAmount?: number; readonly unitPrice?: unknown; readonly priceToFollow?: boolean; readonly sizes?: readonly { readonly unitPrice: unknown }[] }
    return {
      ...line,
      netAmount: known.netAmount,
      ...(row.vatAmount === undefined ? {} : { vatAmount: known.vatAmount }),
      ...(row.unitPrice === undefined ? {} : { unitPrice: new Dec(known.unitPrice) }),
      ...(row.priceToFollow === undefined ? {} : { priceToFollow: known.priceToFollow }),
      ...(known.other && row.sizes ? { sizes: row.sizes.map((size) => ({ ...size, unitPrice: null })) } : {}),
    }
  })
}
