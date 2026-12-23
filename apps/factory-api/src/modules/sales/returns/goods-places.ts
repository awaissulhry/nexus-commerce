import { STOCK_OUTCOMES, type GoodsOutcome } from '@nexus/factory-domain/sales/returns/rules'
import { placesWithArea } from '../../inventory/locations-depth/areas'
import type { Reader } from './store'

/** A place of the site a decision may name for its goods. */
export interface GoodsPlace {
  readonly id: string
  readonly code: string
  readonly name: string
}

/** Where garments may lie for good: never the dock, the quality shelf, the line, or a place outside the house. */
const SHELVES = ['WAREHOUSE', 'ZONE', 'BIN', 'BULK', 'PICK_FACE'] as const
export const isShelf = (kind: string): boolean => (SHELVES as readonly string[]).includes(kind)
const LIST_MAX = 300

/**
 * The places a decision offers for its goods: the finished-goods places (back into stock), the quality shelves (quarantine), and for second
 * quality every shelf outside the finished goods: a garment and its second quality are one article, only the place tells them apart. In code order.
 */
export async function goodsPlaces(db: Reader, siteId: string, outcome: GoodsOutcome): Promise<GoodsPlace[]> {
  if (!STOCK_OUTCOMES.includes(outcome)) return []
  const pick = ({ id, code, name }: GoodsPlace): GoodsPlace => ({ id, code, name })
  const places = (await placesWithArea(db, { siteId })).filter((place) => place.status === 'ACTIVE')
  if (outcome === 'QUARANTINE') return places.filter((place) => place.kind === 'QUARANTINE').slice(0, LIST_MAX).map(pick)
  if (outcome === 'RESTOCK') return places.filter((place) => place.area.finished).map(pick)
  // A shelf inside a hold place holds what lies on it: none for second quality.
  return places.filter((place) => isShelf(place.kind) && !place.area.finished && !place.area.hold).slice(0, LIST_MAX).map(pick)
}

/** Where second quality went the last time at this site, while that place still stands: named once, then it is known. */
export async function lastSecondPlace(db: Reader, siteId: string): Promise<string | null> {
  const last = await db.stockMove.findFirst({
    where: { siteId, reason: 'CUSTOMER_RETURN', returnLine: { is: { goodsOutcome: 'SECOND_QUALITY' } }, toLocation: { is: { status: 'ACTIVE' } } },
    select: { toLocationId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return last?.toLocationId ?? null
}
