import { netOfBasis } from '@nexus/factory-domain/sales/configurator/rules'
import { listPriceOnBasis } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { linePricesOnBasis } from '@nexus/factory-domain/sales/price-waterfall/on-basis'
import type { WaterfallStep } from '@nexus/factory-domain/sales/price-waterfall/rules'
import type { PriceBasis } from '@nexus/factory-domain/tax/vat-summary'
import type { CommandTools } from '../../../core/command'
import { decimal, type LineRecord } from './store'

/**
 * Inside a command: the lines' prices put on the basis of the tax details just decided. A quote made without them is
 * priced without VAT: a consumer's takes the VAT on top (GROSS), and the other way round the VAT comes out again.
 */
export async function putOnBasis(tools: CommandTools, lines: readonly LineRecord[], to: PriceBasis, vatRatePct: string | null): Promise<void> {
  const { tx } = tools
  const steps = new Map((await tx.quoteLine.findMany({ where: { id: { in: lines.map((line) => line.id) } }, select: { id: true, priceSteps: true } })).map((row) => [row.id, row.priceSteps]))
  for (const line of lines) {
    const rate = line.vatRatePct === null || line.vatNature !== null ? null : line.vatRatePct.toString()
    const stored = steps.get(line.id) ?? null
    const prices = linePricesOnBasis(
      { unitPrice: decimal(line.unitPrice)!, listUnitPrice: decimal(line.listUnitPrice), sizes: line.sizes.map((size) => ({ size: size.size, unitPrice: size.unitPrice })), steps: Array.isArray(stored) ? (stored as unknown as WaterfallStep[]) : null },
      to === 'GROSS' ? (price) => listPriceOnBasis(price, 'GROSS', vatRatePct) : (price) => netOfBasis(price, 'GROSS', rate),
    )
    // The database checks the steps against the price in one go: they are written together.
    const json = prices.steps === null ? null : JSON.stringify(prices.steps)
    await tx.$executeRaw`UPDATE "QuoteLine" SET "unitPrice" = ${prices.unitPrice}::numeric, "listUnitPrice" = ${prices.listUnitPrice}::numeric, "priceSteps" = ${json}::jsonb, "version" = "version" + 1, "updatedAt" = ${tools.now} WHERE "id" = ${line.id}::uuid`
    for (const size of prices.sizes) if (size.unitPrice !== null) await tx.quoteLineSize.updateMany({ where: { lineId: line.id, size: size.size }, data: { unitPrice: size.unitPrice } })
  }
}
