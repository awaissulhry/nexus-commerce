import type { ApiClient } from '../../../lib/api/client'
import { readBoxLabel } from '../shipments/box-label/api'
import { printerSays } from './door'

/** Whether the new labels of a shipment's boxes came out of the printer they were just sent to: the printer says so, or it says nothing in time. */
export async function newLabelsCame(api: ApiClient, shipmentId: string): Promise<boolean> {
  const read = async () => (await readBoxLabel(api, shipmentId)).prints ?? []
  const boxes = (await read().catch(() => [])).map((print) => print.parcelId)
  if (boxes.length === 0) return false
  return (await printerSays(boxes, read, { sleep: () => new Promise((resolve) => setTimeout(resolve, 1_500)), now: () => Date.now(), stopped: () => false })) === 'PRINTED'
}
