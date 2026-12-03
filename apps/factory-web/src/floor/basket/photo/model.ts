import type { HelpRead } from '../help/api'

/**
 * owb-fl8 step 3 — the Photo button of every basket (design § 5zf B "Photo: one button on every basket. The photo goes to the
 * office"; § 5zf D: the office reads it under "From the floor" and only sales shares it). Today's floor photo note
 * (A/production/floornotes): the picture goes up first (announce, PUT, confirm: online), then the note names it (the queue kind
 * `production.floorNote.post`). The queue keeps no bytes, so with no network the window says "Needs the network". Pure.
 */

export const PHOTO_NOTE_KIND = 'production.floorNote.post'

/**
 * owr-s5-f4 (FLOOR finish plan row 8; P fplus.js:212 fphoto "Photo: Patch & print"): the Photo button's OWN tile (floornotes rules PHOTO,
 * never offered among the note tiles; its photo required) — the note says "Photo: ‹the step's department›", no longer "Other (B-… at Op …)".
 */
export const PHOTO_TILE_CODE = 'PHOTO'

/** Why the photo cannot go now: no network (the window says it in words), else null. */
export const photoHeld = (online: boolean): 'offline' | null => (online ? null : 'offline')

/**
 * The basket as the Photo button reads it: the help read's basket and (owr-s5-36) where it stands — the basket page's `place` (the
 * operation of its work order it stands at; null: none).
 */
export type PhotoRead = Pick<HelpRead, 'basket'> & { readonly place?: { readonly operationId: string | null } | null }

/**
 * The queued note that names the photo: this basket, its work order and (owr-s5-36, look11 S5-19 (8); P fplus.js:212 fphoto
 * `step: b.stage`) the step the basket stands at — as the Operation screen's note names its operation (`workOrderOperationId`), so the
 * office's From the floor titles the photo by its step. No step known: none (the card says "Photo").
 */
export function photoNotePayload(read: PhotoRead, fileId: string): Record<string, unknown> {
  const operationId = read.place?.operationId ?? null
  return { workOrderId: read.basket.workOrderId, tileCode: PHOTO_TILE_CODE, fileIds: [fileId], bundleId: read.basket.id, ...(operationId ? { workOrderOperationId: operationId } : {}) }
}
