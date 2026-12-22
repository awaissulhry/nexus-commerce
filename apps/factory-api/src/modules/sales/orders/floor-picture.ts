import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements'
import type { CommandTools } from '../../../core/command'
import type { Reader } from './log'

/**
 * The order's picture on the floor (owb- order workflow, b3.2; research R-base C: "floor files are read only when stamped with
 * the device's site", StoredFile.floorSiteId — the floor role's policy key; precedent: modules/sales/quote-proofs/freeze.ts,
 * which changes a file's sharing inside the command that needs it). Two hooks, no route:
 *
 *   floorOrderPicture(db, { salesOrderId, siteId })   S5's basket read calls it: the order's chosen picture ONLY when that file
 *                                                     is shared with the floor of the device's site (visibility FLOOR,
 *                                                     floorSiteId = the site), AVAILABLE, and never a priced file, body data
 *                                                     (a measurement sheet, a body or fitting photo), a voice note or a fiscal
 *                                                     archive; else null (the card shows no picture — never the office's file)
 *   stampOrderPictureForFloor(tools, { salesOrderId, siteId })
 *                                                     S3's "Print and start the work" calls it in its command: shares the
 *                                                     chosen picture with that site's floor (visibility + FLOOR, floorSiteId),
 *                                                     once, with an audit row; a file already on another site's floor, or one
 *                                                     that may never reach a floor, is left as it is (null)
 * The office's own picture reads stay ./picture-set and product/images/small-pictures.
 *
 * owr-s3-18 — the stamp never fails a print. It flags ONLY a file the database takes on that floor; any other file is left as it
 * is (null, no audit row) and the caller's command goes on. The floor of that site then shows no order picture (the shirt mark),
 * as for an order with no picture chosen. Before, the update was refused and the whole "Print and start the work" rolled back
 * (409 in the guard's words, at every try) for:
 *   - a picture "of the whole factory" (StoredFile.companyId null: ./picture-set and factory_order_picture_check allow it) —
 *     factory_stored_file_guard: "shared with a floor, so it belongs to that site's company"
 *     (…_customer_page_guards/migration.sql, the floorSiteId + companyId check);
 *   - a file of another company than the site's — the key StoredFile_tenantId_companyId_floorSiteId_fkey (…_files_storage);
 *   - a superseded version (a newer version of the picture's file was added; the order still names the old one) —
 *     factory_stored_file_guard: "a superseded version: it is never shared more widely".
 * No guard is widened: the office chooses the current version, or a file of the order's company, as the picture.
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

/** The order's chosen picture as the floor of `siteId` may see it, or null (see the file's head). */
export async function floorOrderPicture(db: Reader, input: { readonly salesOrderId: string; readonly siteId: string }): Promise<{ readonly fileId: string; readonly contentType: string } | null> {
  const order = await db.salesOrder.findUnique({ where: { id: input.salesOrderId }, select: { pictureFileId: true } })
  if (!order?.pictureFileId) return null
  const file = await db.storedFile.findUnique({ where: { id: order.pictureFileId }, select: PICTURE_FILE })
  if (!file || !mayReachFloor(file) || !file.visibility.includes('FLOOR') || file.floorSiteId !== input.siteId) return null
  return { fileId: file.id, contentType: file.contentType }
}

/**
 * gh-s4 (speed sweep S5): `floorOrderPicture` of several orders, by order id: the orders and their pictures' files in one read each
 * (the baskets board and the team home read one per order); each order answered as floorOrderPicture answers it.
 */
export async function floorOrderPictures(db: Reader, inputs: readonly { readonly salesOrderId: string; readonly siteId: string }[]): Promise<Map<string, { readonly fileId: string; readonly contentType: string } | null>> {
  const ids = [...new Set(inputs.map((input) => input.salesOrderId))]
  const orders = ids.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, pictureFileId: true } })
  const pictureOf = new Map(orders.map((order) => [order.id, order.pictureFileId]))
  const fileIds = [...new Set(orders.flatMap((order) => (order.pictureFileId ? [order.pictureFileId] : [])))]
  const files = new Map((fileIds.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: fileIds } }, select: PICTURE_FILE })).map((file) => [file.id, file]))
  return new Map(
    inputs.map((input) => {
      const pictureFileId = pictureOf.get(input.salesOrderId) ?? null
      const file = pictureFileId ? files.get(pictureFileId) : undefined
      return [input.salesOrderId, !file || !mayReachFloor(file) || !file.visibility.includes('FLOOR') || file.floorSiteId !== input.siteId ? null : { fileId: file.id, contentType: file.contentType }]
    }),
  )
}

/** Shares the order's chosen picture with the floor of `siteId`, inside the caller's command (see the file's head). */
export async function stampOrderPictureForFloor(tools: Pick<CommandTools, 'tx' | 'audit'>, input: { readonly salesOrderId: string; readonly siteId: string; readonly reason: string }): Promise<string | null> {
  const order = await tools.tx.salesOrder.findUnique({ where: { id: input.salesOrderId }, select: { pictureFileId: true } })
  if (!order?.pictureFileId) return null
  const file = await tools.tx.storedFile.findUnique({ where: { id: order.pictureFileId }, select: { ...PICTURE_FILE, companyId: true, supersededAt: true } })
  if (!file || !mayReachFloor(file)) return null
  if (file.visibility.includes('FLOOR')) return file.floorSiteId === input.siteId ? file.id : null
  // owr-s3-18: only a file the database takes on this floor (see the file's head) — the current version of a file of the SITE's
  // own company. A picture of the whole factory, of another company or a superseded version is left as it is: no flag, no audit row.
  if (file.companyId === null || file.supersededAt !== null) return null
  const site = await tools.tx.site.findUnique({ where: { id: input.siteId }, select: { companyId: true } })
  if (!site || site.companyId !== file.companyId) return null
  const visibility = [...file.visibility, 'FLOOR' as const]
  await tools.tx.storedFile.update({ where: { id: file.id }, data: { visibility, floorSiteId: input.siteId, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'files.setVisibility', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { visibility: file.visibility, floorSiteId: null }, after: { visibility, floorSiteId: input.siteId }, reason: input.reason })
  return file.id
}
