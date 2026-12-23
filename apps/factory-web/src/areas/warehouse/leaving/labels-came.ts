import type { ApiClient } from '../../../lib/api/client'
import { readBoxLabel } from '../shipments/box-label/api'
import { printerSays } from './door'

const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, 1_500))

/**
 * What became of the box labels that a press just sent to a printer. CAME: the printer says so. LATE: it says nothing in time, or it failed. UNKNOWN:
 * nobody can say (not read, or not for this person): then the page says nothing either.
 */
export async function newLabelsCame(api: ApiClient, shipmentId: string, wait: () => Promise<void> = sleep): Promise<'CAME' | 'LATE' | 'UNKNOWN'> {
  const read = async () => (await readBoxLabel(api, shipmentId)).prints ?? []
  let boxes: readonly string[] = []
  for (let tries = 0; tries < 3 && boxes.length === 0; tries++) {
    if (tries > 0) await wait()
    boxes = await read().then((prints) => prints.map((print) => print.parcelId), () => [])
  }
  if (boxes.length === 0) return 'UNKNOWN'
  return (await printerSays(boxes, read, { sleep: wait, now: () => Date.now(), stopped: () => false })) === 'PRINTED' ? 'CAME' : 'LATE'
}
