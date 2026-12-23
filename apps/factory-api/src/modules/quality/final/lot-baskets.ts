import { ValidationError } from '@nexus/factory-domain/core/errors'
import { basketsOfLot, lotBasketsOf, type LotBasket } from '@nexus/factory-domain/quality/final/lots'
import { stillAsThen } from './basket-check'
import type { InspectionRow, Reader } from './store'
import { atQuality } from './waits-inspection'

const WORDS = {
  NOT_HERE: 'One of these baskets is not at Quality now, or was looked at already. Open the order again and pick from the baskets that are there.',
  MORE_THAN_LOT: 'These baskets hold more garments than the lot.',
  LESS_THAN_LOT: 'The lot is more than the garments in these baskets. Open the order again and pick the baskets that you check.',
  NAME_THEM: 'Say which baskets this inspection looks at: more garments wait than this lot.',
} as const

/**
 * The baskets an inspection of a lot looks at, as they are kept on it when it is opened (Inspection.lotBaskets): the ones the inspector named, or all
 * that it can look at (./waits-inspection.ts: at the quality step, or past it unchecked). An order with no basket there: an empty list, and such an
 * inspection releases nothing. Only one opened before this rule has no list at all (null), and keeps its number. Read inside the command that opens it, so nothing comes in between.
 */
export async function lotBasketsFor(db: Reader, lot: { readonly workOrderId: string; readonly lotSize: number; readonly named?: readonly string[] | undefined; readonly now: Date }): Promise<{ readonly kept: LotBasket[]; readonly codes: string[] }> {
  const [order] = await atQuality(db, [lot.workOrderId])
  const choice = basketsOfLot({ lotSize: lot.lotSize, here: order ? [...order.baskets, ...order.gone] : [], named: lot.named })
  if (!choice.ok) throw new ValidationError(WORDS[choice.why], [{ path: 'body/basketIds', message: WORDS[choice.why] }])
  return { kept: choice.baskets.map(({ bundleId, garments }) => ({ bundleId, garments, at: lot.now.toISOString() })), codes: choice.baskets.map((basket) => basket.code) }
}

/**
 * The garments of one colour and size that an inspection looked at, as they still stand (a basket that went back since is looked at again), and how many of
 * them it released; `nothing`: it names no basket. Undefined: opened before inspections named their baskets, so its number counts.
 */
export async function lookedOfCell(db: Reader, inspection: Pick<InspectionRow, 'id' | 'workOrderId' | 'bundleId' | 'lotSize' | 'lotBaskets'>, cellId: string): Promise<{ readonly garments: number; readonly released: number; readonly nothing?: boolean } | undefined> {
  if (!inspection.bundleId && inspection.lotBaskets === null) return undefined
  const lot = lotBasketsOf(inspection.lotBaskets)
  // Whether the check of ONE basket still speaks of it: ./basket-check outdatedCheckOf.
  const stands = inspection.bundleId ? [{ bundleId: inspection.bundleId, garments: inspection.lotSize }] : await stillAsThen(db, inspection.workOrderId, lot)
  const here = new Set((await db.bundle.findMany({ where: { id: { in: stands.map((basket) => basket.bundleId) }, workOrderSizeId: cellId }, select: { id: true } })).map((bundle) => bundle.id))
  const released = (await db.qualityRelease.aggregate({ where: { inspectionId: inspection.id, workOrderSizeId: cellId }, _sum: { quantity: true } }))._sum.quantity ?? 0
  return { garments: stands.reduce((sum, basket) => sum + (here.has(basket.bundleId) ? basket.garments : 0), 0), released, ...(!inspection.bundleId && lot.length === 0 ? { nothing: true } : {}) }
}
