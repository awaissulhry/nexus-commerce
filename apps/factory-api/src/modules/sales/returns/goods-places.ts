import { STOCK_OUTCOMES, type GoodsOutcome } from '@nexus/factory-domain/sales/returns/rules'
import { defaultPlaceOf, finishedPlaces } from '../../inventory/finished/post'
import type { Reader } from './store'

/** A place of the site a decision may name for its goods. */
export interface GoodsPlace {
  readonly id: string
  readonly code: string
  readonly name: string
}

/** Where garments may lie for good: never the dock, the quality shelf, the line, or a place outside the house. */
const SHELVES = ['FINISHED_GOODS', 'WAREHOUSE', 'ZONE', 'BIN', 'BULK', 'PICK_FACE'] as const
const LIST_MAX = 300

/**
 * The places a decision offers for its goods: the finished-goods places (back into stock), the quality shelves (quarantine), and for second
 * quality every shelf but the one the good garments go to: a garment and its second quality are one article, only the place tells them apart.
 * The places of the finished goods first, each in code order.
 */
export async function goodsPlaces(db: Reader, siteId: string, outcome: GoodsOutcome): Promise<GoodsPlace[]> {
  if (!STOCK_OUTCOMES.includes(outcome)) return []
  const pick = ({ id, code, name }: GoodsPlace): GoodsPlace => ({ id, code, name })
  if (outcome === 'QUARANTINE') return (await db.location.findMany({ where: { siteId, kind: 'QUARANTINE', status: 'ACTIVE' }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' }, take: LIST_MAX })).map(pick)
  const finished = (await finishedPlaces(db, siteId)).filter((place) => place.status === 'ACTIVE')
  if (outcome === 'RESTOCK') return finished.map(pick)
  const good = defaultPlaceOf(finished)?.id
  const own = new Set(finished.map((place) => place.id))
  const shelves = await db.location.findMany({ where: { siteId, status: 'ACTIVE', kind: { in: [...SHELVES] } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' }, take: LIST_MAX })
  return [...finished, ...shelves.filter((place) => !own.has(place.id))].filter((place) => place.id !== good).map(pick)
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
