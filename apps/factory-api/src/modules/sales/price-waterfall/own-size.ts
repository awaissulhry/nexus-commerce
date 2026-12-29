import type { Prisma } from '@nexus/factory-db'
import { ownSizeOf, withOwnSize } from '@nexus/factory-domain/sales/price-waterfall/rules'
import type { CommandTools } from '../../../core/command'
import { restartOf } from '../configurator/reprice'
import { linePricesOf } from '../pricing-depth/quote-pricing'
import { decimal, type QuoteRow, type Reader, type VersionRow } from '../quotes/store'
import { ownSizeFrom, planLinePrice, priceContextOf, storedSteps } from './quote-price'

/**
 * A piece made to measure on a quote takes its list's surcharge of the size it is graded from, as a step of its own: when it is added at its list price, and
 * when it is graded from another size (its price follows the list, a net typed stays). A price typed by hand is never moved, and a surcharge that was left out
 * of the price stays out. The person takes it off, or puts it in again, with PUT …/price (`sizeSurcharge`).
 */

/** The list adds something for the size the line is graded from, and its price does not hold it: somebody left it out. */
export async function leavesSizeOut(db: Reader, quote: QuoteRow, version: VersionRow, lineId: string, now: Date): Promise<boolean> {
  const { lines } = await linePricesOf(db, quote, version, now)
  if (!lines.find((row) => row.line.id === lineId)?.priced.ownSize) return false
  const kept = await db.quoteLine.findUnique({ where: { id: lineId }, select: { priceSteps: true } })
  return ownSizeOf(storedSteps(kept?.priceSteps ?? null)) === null
}

/**
 * The line as it stands in the command, priced with the surcharge of its size. `leftOut`: it was left out of the price until now (`leavesSizeOut`; a new line:
 * no). Returns its price when it moved.
 */
export async function takeOwnSize(tools: CommandTools, quote: QuoteRow, version: VersionRow, lineId: string, leftOut: boolean): Promise<{ readonly unitPrice: string } | null> {
  if (leftOut) return null
  const { tx, now } = tools
  const { lines } = await linePricesOf(tx, quote, version, now)
  const row = lines.find((entry) => entry.line.id === lineId)
  if (!row) return null
  const { line } = row
  const ctx = await priceContextOf(tx, quote, version, [line], now)
  const extra = ctx.extras.get(line.id)
  const stored = storedSteps(extra?.priceSteps ?? null)
  const own = ownSizeFrom(row.priced.ownSize)
  if (own === null && ownSizeOf(stored) === null) return null
  const restart = restartOf(line, stored, row.priced.listPrice)
  if (restart.kind === 'HELD') return null
  if (restart.kind === 'STORED' && restart.steps[0]!.kind !== 'LIST') return null
  const next =
    restart.kind === 'STORED'
      ? { ...withOwnSize(restart.steps, own), adjustmentReason: extra?.adjustmentReason ?? null }
      : await planLinePrice(tx, ctx, version, line, { version: 1, start: 'LIST', ...(restart.discountPct ? { discount: { pct: restart.discountPct } } : {}) })
  await tx.quoteLine.update({
    where: { id: line.id },
    data: { unitPrice: next.unitPrice, priceSteps: next.steps as unknown as Prisma.InputJsonValue, adjustmentReason: next.adjustmentReason, version: { increment: 1 } },
    select: { id: true },
  })
  return next.unitPrice === decimal(line.unitPrice) ? null : { unitPrice: next.unitPrice }
}
