import { actorOf } from '../../../core/context'
import type { CommandCaller } from '../../../core/command'
import { mainPictureThumbnails } from '../../product/images/main-picture'
import { smallAddresses, type PresignFile } from '../../product/images/small-pictures'
import { officeContextOf } from '../../sales/orders/access'

/**
 * Each made line's garment picture for one order's structure (owb-ss-lm4e; prototype oplanModal: the category box shows its line's
 * picture). The app's ONE reading of a line's product picture, as "Route of each line" reads it (modules/product/line-routes/extras.ts):
 * the style's main picture (product/images/main-picture.ts: AVAILABLE, a browser type), its file only with files.read over the file's
 * company, and only for a style of the order's own customer's label or of our own collection; its SMALL preview presigned after the
 * read (small-pictures smallAddresses: one presign per distinct file, never the original, never inside a transaction). Read after the
 * caller was found to see the order (./order.ts); a line with no picture, or a reader without files.read, has none.
 */
export async function linePicturesOf(caller: CommandCaller, order: { readonly id: string; readonly partyId: string }): Promise<Map<string, { url: string; expiresAt: string }>> {
  const actor = actorOf(officeContextOf(caller))
  const fileOfLine = await caller.withClient(async (client) => {
    const lines = await client.salesOrderLine.findMany({ where: { takenOut: false, orderId: order.id, kind: { not: 'FEE' } }, select: { id: true, styleId: true } })
    const styleIds = [...new Set(lines.map((line) => line.styleId))]
    const shown = styleIds.length === 0 ? [] : await client.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: order.partyId }] }, select: { id: true } })
    const thumbnails = await mainPictureThumbnails(client, actor, shown.map((style) => style.id))
    const fileIds = [...new Set([...thumbnails.values()].map((thumbnail) => thumbnail.fileId))]
    const files = fileIds.length === 0 ? [] : await client.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } })
    const byId = new Map(files.map((file) => [file.id, file]))
    const out = new Map<string, PresignFile>()
    for (const line of lines) {
      const thumbnail = thumbnails.get(line.styleId)
      const file = thumbnail ? byId.get(thumbnail.fileId) : undefined
      if (file) out.set(line.id, file)
    }
    return out
  })
  const addresses = await smallAddresses(caller, [...fileOfLine.values()])
  const pictures = new Map<string, { url: string; expiresAt: string }>()
  for (const [lineId, file] of fileOfLine) {
    const small = addresses.get(file.id)
    if (small) pictures.set(lineId, small)
  }
  return pictures
}
