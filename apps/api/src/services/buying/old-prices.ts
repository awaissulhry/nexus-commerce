/**
 * Buying — "Dollars or euro? Say it once."
 *
 * Until December 2026 Nexus wrote every supplier price as euro, also at a supplier who sells in dollars. So a stored "40.00 EUR" of
 * such a supplier is 40 dollars or 40 euro, and only a person knows. Nothing guesses: the prices stay visible as they stand, no
 * order takes one by itself (supply/draft-line-costs.ts uses only a price in the order's currency), and one press here says it for
 * all of them:
 *
 *   theirs   the number was right, the currency was not: 40.00 EUR → 40.00 USD
 *   euro     it was really euro: turned with the stored rate of the day, which is named: 40.00 EUR → 46.40 USD
 *
 * The answer has every row as it was, in the shape of supplier-board.ts › saveSupplierCosts: Undo sends it back there.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { storedToEuro } from '../supply/goods-cost.js'
import { BuyingError } from './buying-error.js'

export type OldPriceIs = 'theirs' | 'euro'
export interface OldPriceRow { productId: string; sku: string; name: string; costCents: number; wasIn: string; /** The two answers, in the supplier's currency. null: no rate is stored. */ theirsCents: number; euroCents: number | null }

async function rowsOf(db: Pick<Prisma.TransactionClient, 'supplier' | 'supplierProduct' | 'fxRate' | 'product'>, supplierId: string) {
  const supplier = await db.supplier.findUnique({ where: { id: supplierId }, select: { id: true, defaultCurrency: true } })
  if (!supplier) throw new BuyingError('NOT_FOUND', 'This supplier is not there any more.', 404)
  const currency = (supplier.defaultCurrency ?? 'EUR').toUpperCase()
  if (currency === 'EUR') return { currency, rate: null, offers: [] }
  const offers = await db.supplierProduct.findMany({ where: { supplierId, costCents: { gt: 0 }, currencyCode: 'EUR' }, orderBy: { productId: 'asc' }, select: { id: true, productId: true, costCents: true, currencyCode: true } })
  return { currency, rate: offers.length ? await storedToEuro(db, currency) : null, offers }
}

export async function readOldPrices(supplierId: string) {
  const { currency, rate, offers } = await rowsOf(prisma, supplierId)
  const products = new Map((await prisma.product.findMany({ where: { id: { in: offers.map((o) => o.productId) } }, select: { id: true, sku: true, name: true } })).map((p) => [p.id, p]))
  return {
    currency, count: offers.length, rate: rate ? { perEuro: rate.perEuro, of: rate.of } : null,
    rows: offers.map((o): OldPriceRow => ({ productId: o.productId, sku: products.get(o.productId)?.sku ?? o.productId, name: products.get(o.productId)?.name ?? '', costCents: o.costCents!, wasIn: 'EUR', theirsCents: o.costCents!, euroCents: rate ? Math.round(o.costCents! * rate.perEuro) : null })),
  }
}

/** `count`: how many the person saw. Another number now: they look again first. */
export async function sayOldPrices(supplierId: string, input: { is?: unknown; count?: unknown }, actor: string | null) {
  if (input.is !== 'theirs' && input.is !== 'euro') throw new BuyingError('BAD_INPUT', 'Say which money the old prices are in.', 400)
  const is = input.is
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${supplierId} FOR UPDATE`
    const { currency, rate, offers } = await rowsOf(tx, supplierId)
    if (!offers.length) throw new BuyingError('NOTHING', 'Every price of this supplier has its currency already.')
    if (typeof input.count === 'number' && input.count !== offers.length) throw new BuyingError('CHANGED', 'The prices were changed in the meantime. Look at them again.')
    if (is === 'euro' && !rate) throw new BuyingError('NO_RATE', `No exchange rate for ${currency} is stored, so euro cannot be turned into ${currency}. Nothing was changed.`)
    const undo = offers.map((o) => ({ productIds: [o.productId], costCents: o.costCents, currencyCode: o.currencyCode }))
    for (const o of offers) await tx.supplierProduct.update({ where: { id: o.id }, data: { currencyCode: currency, costCents: is === 'theirs' ? o.costCents : Math.round(o.costCents! * rate!.perEuro) } })
    await tx.auditLog.create({ data: { userId: actor, entityType: 'Supplier', entityId: supplierId, action: 'costs', before: undo as unknown as Prisma.InputJsonValue, after: { currencyCode: currency, is, prices: offers.length }, metadata: { source: 'old-prices', ...(is === 'euro' ? { perEuro: rate!.perEuro, rateOf: rate!.of.toISOString().slice(0, 10) } : {}) } } })
    return { ok: true as const, saved: offers.length, currency, rate: is === 'euro' && rate ? { perEuro: rate.perEuro, of: rate.of } : null, undo }
  }, { maxWait: 10_000, timeout: 60_000 })
}
