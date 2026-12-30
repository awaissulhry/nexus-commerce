import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { moves, photoOrder, reorder } from '@nexus/factory-domain/files/order'
import type { CommandTools, CommandTx } from '../../core/command'

/**
 * s4 (N30): the order of a record's photos (factory-db StoredFile.seq, 0 = the main one; factory-domain files/order). ONE helper
 * for every door that orders photos (the customer's portal: a return, one of its rows, a complaint; the office: a return row),
 * called inside the door's command after it checked the person, the record and its state:
 *
 *   which photos   the record's live photos: PHOTO, AVAILABLE, not replaced (`supersededAt` null: a replaced file never changes its
 *                  place, review #23), in their present order (photoOrder: seq, then the oldest first)
 *   what is asked  `ids`, each once, every one among the photos the person SEES (`visible`: the portal's are those shared with its
 *                  party past the content wall; null = every live photo, the office): an id it does not see is "File not found.",
 *                  as an unknown one (the brand wall)
 *   the new order  the asked ids first, in their order; the photos the person does not see (office-only on the portal) and those
 *                  that came meanwhile keep their order after them (reorder); only the rows whose place changes are written
 *                  (seq, version, updatedAt: a tag of a live file, not its content — the files guard lets it through)
 *   the history    ONE audit row per act on the photos' record, `files.order`, before/after `{ photos: [ids] }`; `unchanged: true`
 *                  when nothing moved (the same order again). No event (review #25).
 *   the answer     the photos the person sees, in the new order, by id: `seq` never leaves the API.
 */

/** The most photos one order names (the portal's 10 per record, the office's 12). */
export const ORDER_MAX = 12

/** The record whose photos are ordered (the audit's record, company and site). */
export interface PhotoRecord {
  readonly type: string
  readonly id: string
  readonly companyId: string
  readonly siteId?: string | null | undefined
}

/** The live photos of a record in their order (id, place, when added). */
export async function livePhotosOf(tx: Pick<CommandTx, 'storedFile'>, record: Pick<PhotoRecord, 'type' | 'id'>) {
  const rows = await tx.storedFile.findMany({ where: { recordType: record.type, recordId: record.id, kind: 'PHOTO', status: 'AVAILABLE', supersededAt: null }, select: { id: true, seq: true, createdAt: true } })
  return photoOrder(rows)
}

/**
 * Orders a record's photos (see the module's head), inside the caller's command. Returns the ids the person sees, in the new
 * order, and whether anything moved.
 */
export async function orderPhotosInCommand(tools: CommandTools, record: PhotoRecord, ids: readonly string[], options: { readonly visible: ReadonlySet<string> | null; readonly byPartner?: boolean | undefined }): Promise<{ photos: string[]; unchanged: boolean }> {
  if (new Set(ids).size !== ids.length) throw new ValidationError('Each photo once: the same photo was named twice.', [{ path: 'body/ids', ...inWords('Each photo once.', 'Ogni foto una volta sola.') }], 'Ogni foto una volta sola: la stessa foto c’è due volte.')
  const rows = await livePhotosOf(tools.tx, record)
  const current = rows.map((row) => row.id)
  const live = new Set(current)
  const sees = (id: string): boolean => live.has(id) && (options.visible === null || options.visible.has(id))
  if (ids.some((id) => !sees(id))) throw new NotFoundError('File not found.')
  const ordered = reorder(current, ids)
  const changed = moves(rows, ordered)
  const shown = ordered.filter(sees)
  const partner = options.byPartner ? { byPartner: true } : {}
  const audit = { action: 'files.order', recordType: record.type, recordId: record.id, companyId: record.companyId, ...(record.siteId ? { siteId: record.siteId } : {}) }
  if (changed.length === 0) {
    tools.audit({ ...audit, after: { photos: ordered, unchanged: true, ...partner } })
    return { photos: shown, unchanged: true }
  }
  for (const move of changed) await tools.tx.storedFile.update({ where: { id: move.id }, data: { seq: move.seq, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  tools.audit({ ...audit, before: { photos: current }, after: { photos: ordered, ...partner } })
  return { photos: shown, unchanged: false }
}
