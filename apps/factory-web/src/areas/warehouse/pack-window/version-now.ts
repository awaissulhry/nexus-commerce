import type { ApiClient } from '../../../lib/api/client'
import { movedByAnswer, type DoorDraft } from '../leaving/door'
import { readPack, type PackFacts } from './api'
import { sameBoxes } from './model'

/**
 * The version a press after the door's question names. A label printed there moved the shipment on; the phone may have moved it too, and this press
 * writes the weights the window shows. So the version it has now counts only while its boxes are the ones that were read: else the old one, the
 * server refuses it, and the window reads again. Not read: the old one too.
 */
export async function packVersion(api: ApiClient, draft: DoorDraft | null, shipmentId: string, facts: Pick<PackFacts, 'boxes'>, read: number): Promise<number> {
  if (!draft || !movedByAnswer(draft, shipmentId)) return read
  const now = await readPack(api, shipmentId).catch(() => null)
  return now?.shipment && sameBoxes(facts, now) ? now.shipment.version : read
}
