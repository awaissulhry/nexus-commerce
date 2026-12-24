import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements'
import type { Reader } from './log'

/**
 * Which file of an order may be on the floor at all: ready, never one with prices, never body data (a measurement sheet, a body or fitting photo),
 * never a voice note or a tax paper. ONE rule for who shares (./floor-designs.ts) and who shows (production/baskets/pictures.ts).
 */

/** Body data and money never reach a floor. */
const NEVER_ON_THE_FLOOR_CATEGORIES: readonly string[] = ['MEASUREMENTS', 'BODY_PHOTO', 'MTM_PHOTO', 'FITTING_PHOTO']
const NEVER_ON_THE_FLOOR_KINDS: readonly string[] = ['FISCAL_ARCHIVE', 'AUDIO']

export interface PictureFile {
  readonly id: string
  readonly contentType: string
  readonly status: string
  readonly kind: string
  readonly category: string | null
  readonly priced: boolean
  readonly visibility: readonly string[]
  readonly floorSiteId: string | null
}

export const mayReachFloor = (file: PictureFile): boolean =>
  file.status === 'AVAILABLE' && !file.priced && !NEVER_ON_THE_FLOOR_KINDS.includes(file.kind) && !(file.category !== null && NEVER_ON_THE_FLOOR_CATEGORIES.includes(file.category)) && !isMeasurementSheet(file)

export const PICTURE_FILE = { id: true, contentType: true, status: true, kind: true, category: true, priced: true, visibility: true, floorSiteId: true } as const

/** The floor of `siteId` has this file: it may be there, and it was shared with it. */
export const isOnFloor = (file: PictureFile, siteId: string): boolean => mayReachFloor(file) && file.visibility.includes('FLOOR') && file.floorSiteId === siteId

/** An order names its picture by one file; when a newer version of that file came, the picture is the newer one. By the id the order names. */
export async function currentPictures(db: Reader, fileIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(fileIds)]
  const out = new Map(ids.map((id) => [id, id]))
  const old = ids.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: ids }, supersededAt: { not: null } }, select: { id: true, seriesId: true } })
  if (old.length === 0) return out
  const newest = await db.storedFile.findMany({ where: { seriesId: { in: old.map((file) => file.seriesId ?? file.id) }, supersededAt: null, status: 'AVAILABLE' }, select: { id: true, seriesId: true } })
  for (const file of old) out.set(file.id, newest.find((one) => one.seriesId === (file.seriesId ?? file.id))?.id ?? file.id)
  return out
}

/**
 * Of these orders, those whose goods are all of ONE product: only there the order's picture is a picture of each of its pieces. Of several, it can
 * show another one: gloves are never sewn from the picture of a jacket. A line that was taken out and a charge are no goods.
 */
export async function ordersOfOneProduct(db: Reader, orderIds: readonly string[]): Promise<ReadonlySet<string>> {
  const ids = [...new Set(orderIds)]
  const products = ids.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { orderId: { in: ids }, takenOut: false, kind: { not: 'FEE' } }, select: { orderId: true, styleId: true }, distinct: ['orderId', 'styleId'] })
  const count = new Map<string, number>()
  for (const { orderId } of products) count.set(orderId, (count.get(orderId) ?? 0) + 1)
  return new Set(ids.filter((id) => count.get(id) === 1))
}
