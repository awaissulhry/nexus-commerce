import type { FactoryClient } from '@nexus/factory-db'
import { TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import type { CommandCaller } from '../../../core/command'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { filePictures } from '../../product/images/small-pictures'
import { measurementFilesOf } from '../../production/print-start/store'
import { currentPictures, ordersOfOneProduct } from '../../sales/orders/floor-picture'
import { whoseLinesOf } from '../../sales/portal-ordering/whose-lines'
import { lineMockupsOf } from '../../sales/portal-orders/line-mockups'
import { linePicturesFor } from '../../sales/portal-orders/line-pictures'
import type { PieceOf } from './pieces'
import type { Reader } from './store'

/**
 * What tells one piece from another on the customer's own pages of packages: the design it sent for this very line, and for whom a piece made
 * to measure is. Two suits of one product with two designs stay two. Names of people are read for the customer alone: never for the packing table.
 */

/** A piece made to measure: for whom, as the customer wrote it; null: nobody can say which person. */
export interface MadeFor {
  readonly person: string | null
}

/**
 * Which of these order lines are made to measure, and for whom: a made-to-measure line, one with a measurement sheet of its own (the rule of the
 * floor, production/baskets/to-measure.ts), and one confirmed in a size of ours when the row it was made from was made to measure for its
 * customer. The line's measurement profile names the rider; else the people of that row the Confirm made the line for (portal-ordering/whose-lines).
 */
export async function madeForOf(db: Reader, partyId: string, lineIds: readonly string[]): Promise<Map<string, MadeFor>> {
  const out = new Map<string, MadeFor>()
  const ids = [...new Set(lineIds)]
  if (ids.length === 0) return out
  const lines = await db.salesOrderLine.findMany({ where: { id: { in: ids }, partyId, kind: { not: 'FEE' } }, select: { id: true, orderId: true, kind: true, quantity: true, measurementProfileId: true } })
  const profileIds = lines.flatMap((line) => (line.measurementProfileId ? [line.measurementProfileId] : []))
  const riders = new Map((profileIds.length === 0 ? [] : await db.measurementProfile.findMany({ where: { id: { in: profileIds }, partyId }, select: { id: true, riderName: true } })).map((row) => [row.id, row.riderName]))
  const sheets = await measurementFilesOf(db, lines.map(({ id }) => ({ id })))
  for (const line of lines) if (line.kind === 'MADE_TO_MEASURE' || sheets.has(line.id)) out.set(line.id, { person: riders.get(line.measurementProfileId ?? '')?.trim() || null })
  const measured = await db.salesOrderLineSize.findMany({ where: { lineId: { in: ids }, size: TO_MEASURE_SIZE }, select: { lineId: true } })
  for (const { lineId } of measured) if (!out.has(lineId) && lines.some((line) => line.id === lineId)) out.set(lineId, { person: null })
  // The rows the customer typed people on (every made-to-measure row has them), and the lines the office made from each.
  for (const [lineId, { tailored, names }] of await whoseLinesOf(db, partyId, lines.filter((line) => !out.get(line.id)?.person))) if (tailored || out.has(lineId)) out.set(lineId, { person: names.join(', ') || null })
  return out
}

/** At most this many files get an address for one page, as on the office's (production/baskets/pictures.ts); the rest shows the product's picture. */
const FILES_MOST = 200

/** The picture of a piece on the customer's pages. */
export type CustomerPicture = { readonly url: string; readonly expiresAt: string }

/**
 * The picture of each piece, by its order line: the newest design of this very line that the customer may open (never a priced file), else the
 * picture of its order when that is of ONE product (of several, it can show another one), else the product's own. Every file passes the content wall of this customer first.
 */
export async function customerPicturesOf(
  inTenant: <T>(work: (client: FactoryClient) => Promise<T>) => Promise<T>,
  system: CommandCaller,
  partyId: string,
  names: ReadonlyMap<string, Omit<PieceOf, 'size'>>,
): Promise<Map<string, CustomerPicture>> {
  const lineIds = [...names.keys()]
  if (lineIds.length === 0) return new Map()
  const read = await inTenant(async (client) => {
    const designs = await lineMockupsOf(client, partyId, lineIds, false)
    const orders = await client.salesOrder.findMany({ where: { id: { in: [...new Set([...names.values()].map((name) => name.orderId))] }, partyId, pictureFileId: { not: null } }, select: { id: true, pictureFileId: true } })
    const current = await currentPictures(client, orders.map((order) => order.pictureFileId!))
    const ofOne = await ordersOfOneProduct(client, orders.map((order) => order.id))
    const chosen = new Map(orders.flatMap((order) => (ofOne.has(order.id) ? [[order.id, current.get(order.pictureFileId!)!] as const] : [])))
    const fileOf = new Map(lineIds.flatMap((lineId) => { const fileId = designs.get(lineId)?.fileId ?? chosen.get(names.get(lineId)!.orderId); return fileId ? [[lineId, fileId] as const] : [] }))
    const ids = [...new Set(fileOf.values())].slice(0, FILES_MOST)
    const files = ids.length === 0 ? [] : await client.storedFile.findMany({ where: { id: { in: ids }, partyId, status: 'AVAILABLE', priced: false, visibility: { has: 'PARTNER' } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true, storageKey: true, status: true } })
    const walled = files.length === 0 ? new Set<string>() : await contentWalledFor(client, partyId, files.map((file) => file.id))
    return { fileOf, files: files.filter((file) => !walled.has(file.id)) }
  })
  const own = read.files.length === 0 ? new Map<string, CustomerPicture>() : await filePictures(system, read.files)
  const out = new Map<string, CustomerPicture>()
  for (const [lineId, fileId] of read.fileOf) if (own.has(fileId)) out.set(lineId, own.get(fileId)!)
  const rest = [...names.values()].filter((name) => !out.has(name.salesOrderLineId))
  const products = await linePicturesFor(inTenant, system, partyId, rest.map((name) => ({ id: name.salesOrderLineId, styleId: name.styleId, colourwayId: name.colourwayId })))
  for (const [lineId, picture] of products) if (picture?.small) out.set(lineId, picture.small)
  return out
}
