import type { FactoryClient } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { mainPictureThumbnails } from '../images/main-picture'
import type { PresignFile } from '../images/small-pictures'

/**
 * owb-pd-lm11s (LOOK MATCH; prototype prod.js `lineRoutesSec`): what each line of "Route of each line" shows beside its route —
 *
 *   picture        the line's product main picture (modules/product/images/main-picture.ts: the style's one main picture,
 *                  AVAILABLE, a browser type), its file only with files.read over the file's company (the office reads' rule,
 *                  mainPictureThumbnails), and only for a style of the order's own customer's label or of our own collection
 *                  (Style.brandPartyId null or the order's party: an order holds no other, sales line checks; held here too, so
 *                  no customer's picture reaches another customer's order). The caller presigns its SMALL preview after the
 *                  read (small-pictures smallAddresses: one presign per distinct file), never the original.
 *   floorChanged   a BasketRouteEdit (S5's table, read only) of a basket made for the line: basket (Bundle) → its cell
 *                  (WorkOrderSize.salesOrderLineId) → the line.
 *
 * Reads only, with the request's client, after the order was found (the brand wall: sales/orders/access assertSees). Office only.
 */

export interface LineExtras {
  /** The main picture's file of each style, as the presign needs it. */
  readonly pictures: ReadonlyMap<string, PresignFile>
  /** The lines a basket of which the floor changed the route of. */
  readonly floorChanged: ReadonlySet<string>
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

export async function lineExtras(client: FactoryClient, actor: Actor, order: { readonly partyId: string }, lines: readonly { readonly lineId: string; readonly styleId: string }[]): Promise<LineExtras> {
  const pictures = new Map<string, PresignFile>()
  const styleIds = unique(lines.map((line) => line.styleId))
  const shown = styleIds.length === 0 ? [] : await client.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: order.partyId }] }, select: { id: true } })
  const thumbnails = await mainPictureThumbnails(client, actor, shown.map((style) => style.id))
  const fileIds = unique([...thumbnails.values()].map((thumbnail) => thumbnail.fileId))
  const files = fileIds.length === 0 ? [] : await client.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } })
  const fileOf = new Map(files.map((file) => [file.id, file]))
  for (const [styleId, thumbnail] of thumbnails) {
    const file = fileOf.get(thumbnail.fileId)
    if (file) pictures.set(styleId, file)
  }

  const lineIds = unique(lines.map((line) => line.lineId))
  const cells = lineIds.length === 0 ? [] : await client.workOrderSize.findMany({ where: { salesOrderLineId: { in: lineIds } }, select: { id: true, salesOrderLineId: true } })
  const baskets = cells.length === 0 ? [] : await client.bundle.findMany({ where: { workOrderSizeId: { in: cells.map((cell) => cell.id) } }, select: { id: true, workOrderSizeId: true } })
  const edited = baskets.length === 0 ? [] : await client.basketRouteEdit.findMany({ where: { bundleId: { in: baskets.map((basket) => basket.id) } }, select: { bundleId: true }, distinct: ['bundleId'] })
  const lineOfCell = new Map(cells.map((cell) => [cell.id, cell.salesOrderLineId]))
  const cellOfBasket = new Map(baskets.map((basket) => [basket.id, basket.workOrderSizeId]))
  const floorChanged = new Set<string>()
  for (const { bundleId } of edited) {
    const lineId = lineOfCell.get(cellOfBasket.get(bundleId) ?? '')
    if (lineId) floorChanged.add(lineId)
  }
  return { pictures, floorChanged }
}
