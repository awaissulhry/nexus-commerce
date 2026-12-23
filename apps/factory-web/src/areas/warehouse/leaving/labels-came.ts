import type { ApiClient } from '../../../lib/api/client'
import { readBoxLabel } from '../shipments/box-label/api'
import { printerSays } from './door'

const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, 1_500))

/**
 * What became of the box labels that a press just sent to a printer: of `boxIds` alone, for another box may have its label from a PDF. CAME: the
 * printer says so. LATE: it says nothing in time, or it failed. UNKNOWN: nobody can say (nothing sent, never read, or not for this person): then the
 * page says nothing either.
 */
export async function newLabelsCame(api: ApiClient, shipmentId: string, boxIds: readonly string[], wait: () => Promise<void> = sleep, now: () => number = Date.now): Promise<'CAME' | 'LATE' | 'UNKNOWN'> {
  if (boxIds.length === 0) return 'UNKNOWN'
  let seen = false
  const read = async () => {
    const { prints } = await readBoxLabel(api, shipmentId)
    seen = true
    return prints ?? []
  }
  const said = await printerSays(boxIds, read, { sleep: wait, now, stopped: () => false })
  return said === 'PRINTED' ? 'CAME' : seen ? 'LATE' : 'UNKNOWN'
}
