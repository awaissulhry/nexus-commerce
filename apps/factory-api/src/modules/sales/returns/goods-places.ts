import { STOCK_OUTCOMES, type GoodsOutcome } from '@nexus/factory-domain/sales/returns/rules'
import { finishedPlaces } from '../../inventory/finished/post'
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
  if (outcome === 'QUARANTINE') return (await db.location.findMany({ where: { siteId, kind: 'QUARANTINE', status: 'ACTIVE' }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' }, take: LIST_MAX })).map(pick)
  const finished = (await finishedPlaces(db, siteId)).filter((place) => place.status === 'ACTIVE')
  if (outcome === 'RESTOCK') return finished.map(pick)
  const good = new Set(finished.map((place) => place.id))
  const shelves = await db.location.findMany({ where: { siteId, status: 'ACTIVE', kind: { in: [...SHELVES] } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' }, take: LIST_MAX })
  return shelves.filter((place) => !good.has(place.id)).map(pick)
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
