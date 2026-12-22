import { toUtcIso } from '@nexus/factory-domain/core/time'
import { newDesignsOf } from '../../sales/orders/floor-designs'
import { currentPictures, isOnFloor, mayReachFloor, PICTURE_FILE } from '../../sales/orders/floor-picture'
import { lineDesigns } from '../../sales/configurator/artwork'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { filePictures } from '../../product/images/small-pictures'
import { FLOOR_MESSAGES } from '../dispatch/mywork-messages'
import { garmentPicturesOf, type GarmentAsk } from '../print-start/store'
import type { Reader } from '../scans/store'
import type { BasketPictureView } from './pictures-contract'

/**
 * The picture of a basket — ONE rule for the phone, the board, the team leader's lists, the office's page of the basket, the final check, the package,
 * the design page and the printed card: the design of
 * its OWN order line; a line without one, the order's picture; without that, the product's (the front of its colour version). `of` says which.
 *
 *   the floor   only a file shared with the floor of its site (sales/orders/floor-designs.ts). A line whose design the floor may not see shows no
 *               other order file in its place: a red suit is never made from the picture of a blue one
 *   the office  the same picture, whether the floor has it or not
 *   since       when the floor got another design than the one the basket was printed with (a fortnight long); null: none
 * Asked by the basket's cell (one colour and size of one line in a work order), for a whole list in a few reads. Read through the tenant's system
 * view for the floor (it reads no order), after the caller's own checks of who may see the basket.
 */

export interface BasketPicture {
  readonly fileId: string
  readonly contentType: string
  readonly of: 'LINE' | 'ORDER' | 'PRODUCT'
  readonly since: Date | null
}

const DAY_MS = 86_400_000

/** What a picture is asked for: a piece of an order line, at the site that makes it (null: not made yet), with its product. */
interface PictureAsk extends GarmentAsk {
  readonly salesOrderLineId: string | null
  readonly siteId: string | null
}

/** Of baskets, by their cell. */
export async function basketPicturesOf(db: Reader, cellIds: readonly string[], audience: 'floor' | 'office'): Promise<Map<string, BasketPicture>> {
  if (cellIds.length === 0) return new Map()
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(cellIds)] } }, select: { id: true, salesOrderLineId: true, colourwayId: true, workOrder: { select: { tenantId: true, companyId: true, siteId: true, styleId: true, styleRevisionId: true } } } })
  return picturesOf(db, cells.map((cell) => ({ key: cell.id, salesOrderLineId: cell.salesOrderLineId, colourwayId: cell.colourwayId, ...cell.workOrder })), audience)
}

/** Of pieces of an order that are no longer in a basket (packed, on the shelf), by their order line: for the office. */
export async function piecePicturesOf(db: Reader, lineIds: readonly string[]): Promise<Map<string, BasketPicture>> {
  if (lineIds.length === 0) return new Map()
  const lines = await db.salesOrderLine.findMany({ where: { id: { in: [...new Set(lineIds)] } }, select: { id: true, styleId: true, styleRevisionId: true, colourwayId: true, order: { select: { tenantId: true, companyId: true } } } })
  return picturesOf(db, lines.flatMap((line) => (line.styleId && line.colourwayId ? [{ key: line.id, salesOrderLineId: line.id, siteId: null, styleId: line.styleId, styleRevisionId: line.styleRevisionId, colourwayId: line.colourwayId, ...line.order }] : [])), 'office')
}

/** The rule itself (see the file's head). */
async function picturesOf(db: Reader, asks: readonly PictureAsk[], audience: 'floor' | 'office'): Promise<Map<string, BasketPicture>> {
  const out = new Map<string, BasketPicture>()
  const lineIds = [...new Set(asks.flatMap((ask) => (ask.salesOrderLineId ? [ask.salesOrderLineId] : [])))]
  const lines = lineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, quoteLineId: true, order: { select: { pictureFileId: true } } } })
  const current = await currentPictures(db, lines.flatMap((line) => (line.order.pictureFileId ? [line.order.pictureFileId] : [])))
  const pictureOf = new Map(lines.map((line) => [line.id, line.order.pictureFileId && current.get(line.order.pictureFileId)]))
  const designs = await lineDesigns(db, lines)
  const fileIds = [...new Set([...[...designs.values()].map((design) => design.fileId), ...[...pictureOf.values()].flatMap((id) => (id ? [id] : []))])]
  const files = new Map((fileIds.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: fileIds } }, select: PICTURE_FILE })).map((file) => [file.id, file]))
  const news = await newDesignsOf(db, lineIds, new Date(serverClock.now().getTime() - FLOOR_MESSAGES.days * DAY_MS))
  for (const { key, salesOrderLineId: lineId, siteId } of asks) {
    if (!lineId) continue
    const design = designs.get(lineId)
    const fileId = design?.fileId ?? pictureOf.get(lineId)
    const file = fileId ? files.get(fileId) : undefined
    if (!file || !(audience === 'floor' ? siteId !== null && isOnFloor(file, siteId) : mayReachFloor(file))) continue
    const told = news.get(lineId)
    out.set(key, { fileId: file.id, contentType: file.contentType, of: design ? 'LINE' : 'ORDER', since: told?.fileId === file.id ? told.at : null })
  }
  for (const [key, garment] of await garmentPicturesOf(db, asks.filter((ask) => !out.has(ask.key)))) out.set(key, { ...garment, of: 'PRODUCT', since: null })
  return out
}

/**
 * These pictures with an address of this moment each (a photo's small one, a PDF's own; `whole`: a photo's full size), at most `limit` files; one that no browser draws is left out. `caller`:
 * the tenant's system view for the floor. Never a file's name: it can hold a customer's.
 */
export async function pictureViews(caller: CommandCaller, pictures: ReadonlyMap<string, BasketPicture>, { limit = 200, whole = false }: { readonly limit?: number; readonly whole?: boolean } = {}): Promise<Map<string, BasketPictureView>> {
  const ids = [...new Set([...pictures.values()].map((picture) => picture.fileId))].slice(0, limit)
  const files = ids.length === 0 ? [] : await caller.withClient((client) => client.storedFile.findMany({ where: { id: { in: ids }, status: 'AVAILABLE' }, select: { id: true, contentType: true, storeAccountId: true, thumbnailKey: true, storageKey: true, status: true } }))
  const addresses = await filePictures(caller, files.map((file) => ({ ...file, originalName: file.contentType.startsWith('image/') ? 'design' : 'design.pdf' })), whole)
  return new Map(
    [...pictures].flatMap(([key, { since, ...picture }]) => {
      const address = addresses.get(picture.fileId)
      return address ? [[key, { ...picture, src: address.url, expiresAt: address.expiresAt, since: since ? toUtcIso(since) : null }] as const] : []
    }),
  )
}

/** The pictures of a whole list, by cell (the board, a team's list, the list of the check, the chain). */
export const shownPictures = async (caller: CommandCaller, db: Reader, cellIds: readonly string[], audience: 'floor' | 'office'): Promise<Map<string, BasketPictureView>> => pictureViews(caller, await basketPicturesOf(db, cellIds, audience))
