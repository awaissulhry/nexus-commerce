import { onlyGoodsIn } from '@nexus/factory-domain/inventory/stock-now/on-hold'
import { protects } from '@nexus/factory-domain/product/styles/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../../core/command'

/** The finished garments among these items whose product is protective. A product that cannot be read counts as protective. */
export async function protectiveGarments(db: Pick<CommandTx, 'item'>, itemIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(itemIds)]
  if (ids.length === 0) return new Set()
  const rows = await db.item.findMany({
    where: { id: { in: ids }, kind: 'FINISHED', variantId: { not: null } },
    select: { id: true, variant: { select: { colourway: { select: { style: { select: { ppeCategory: true, protectionSaid: true } } } } } } },
  })
  return new Set(rows.flatMap((row) => (row.variant?.colourway?.style && !protects(row.variant.colourway.style) ? [] : [row.id])))
}

const MAX_MOVES = 2000

/** Of this garment only pieces lie at the place that came straight from goods-in: they never were anywhere else. Only what we ordered: what a customer sent us, or nobody ordered, may be used. */
export async function fromGoodsIn(db: Pick<CommandTx, 'stockMove'>, itemId: string, locationId: string): Promise<boolean> {
  const sum = async (where: { readonly toLocationId: string } | { readonly fromLocationId: string }) => new Dec((await db.stockMove.aggregate({ where: { itemId, ...where }, _sum: { baseQuantity: true } }))._sum.baseQuantity?.toString() ?? '0')
  const onHand = (await sum({ toLocationId: locationId })).minus(await sum({ fromLocationId: locationId }))
  const moves = await db.stockMove.findMany({
    where: { itemId, OR: [{ toLocationId: locationId }, { fromLocationId: locationId }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MAX_MOVES,
    select: { reason: true, toLocationId: true, baseQuantity: true, reversalOfId: true, receiptLine: { select: { receipt: { select: { kind: true } } } } },
  })
  return onlyGoodsIn(
    moves.map((move) => {
      const quantity = new Dec(move.baseQuantity.toString())
      return { change: move.toLocationId === locationId ? quantity : quantity.negated(), goodsIn: move.reversalOfId === null && (move.reason === 'PRODUCTION_RECEIPT' || (move.reason === 'RECEIPT' && move.receiptLine?.receipt.kind === 'STANDARD')) }
    }),
    onHand,
  )
}
