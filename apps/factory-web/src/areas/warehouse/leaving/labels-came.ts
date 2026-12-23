import type { ApiClient } from '../../../lib/api/client'
import { readBoxLabel } from '../shipments/box-label/api'
import { BOX_ANSWERS, printerSays } from './door'

const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, 1_500))

/**
 * Who watches these goods now. "It left" right after "Make paper…" watches the same print again: the first watch ends without a word, and a printer
 * that stays silent is said once.
 */
const watching = new Map<string, number>()
let turns = 0
function watch(what: string): () => boolean {
  const turn = ++turns
  watching.set(what, turn)
  return () => watching.get(what) !== turn
}

/**
 * What became of the box labels that a press just sent to a printer: of `boxIds` alone, for another box may have its label from a PDF. CAME: the
 * printer says so. LATE: it says nothing in time, or it failed. UNKNOWN: nobody can say (nothing sent, never read, or not for this person): then the
 * page says nothing either.
 */
export async function newLabelsCame(api: ApiClient, shipmentId: string, boxIds: readonly string[], wait: () => Promise<void> = sleep, now: () => number = Date.now): Promise<'CAME' | 'LATE' | 'UNKNOWN'> {
  if (boxIds.length === 0) return 'UNKNOWN'
  let seen = false
  // A box that is not in the answer is at no printer any more, or at one that never says anything: nobody can say, and the others alone count.
  const read = async () => {
    const mine = ((await readBoxLabel(api, shipmentId)).prints ?? []).filter((print) => boxIds.includes(print.parcelId))
    seen = mine.length > 0
    return seen ? [...mine, ...boxIds.filter((id) => !mine.some((print) => print.parcelId === id)).map((parcelId) => ({ parcelId, state: 'PRINTED' as const }))] : []
  }
  const said = await printerSays(boxIds, read, { sleep: wait, now, stopped: watch(`labels of ${shipmentId}`) })
  return said === 'PRINTED' ? 'CAME' : seen && said === 'LATE' ? 'LATE' : 'UNKNOWN'
}

/**
 * Goods that left with "It left": a label sent just before was too fresh for the door to ask about. Watched now. One that is late already was asked
 * about there, and answered: only that box is left out. `said`, of an older server that does not say which are late: any answer about a box ends it.
 */
export async function lastLabelCame(api: ApiClient, shipmentId: string, said: readonly string[], wait: () => Promise<void> = sleep, now: () => number = Date.now): ReturnType<typeof newLabelsCame> {
  const answered = said.some((code) => BOX_ANSWERS.includes(code))
  const waiting = await readBoxLabel(api, shipmentId).then(({ prints }) => (prints ?? []).filter((print) => print.state === 'WAITS' && !(print.late ?? answered)).map((print) => print.parcelId), () => [])
  return newLabelsCame(api, shipmentId, waiting, wait, now)
}

type Prints = Parameters<typeof printerSays>[1]
/** The one delivery note, read like a box's label. */
const NOTE = 'note'
const noteRead = (api: ApiClient, shipmentId: string): Prints => () => readBoxLabel(api, shipmentId).then(({ note }) => (note ? [{ parcelId: NOTE, state: note.state }] : []))

/** The printer's word about the delivery note that this window sent (NoteLine.tsx). */
export const noteSays = (api: ApiClient, shipmentId: string, stopped: () => boolean): ReturnType<typeof printerSays> => printerSays([NOTE], noteRead(api, shipmentId), { sleep, now: Date.now, stopped })

/**
 * What became of the delivery note that a press just sent to the paper printer. The driver goes without it when nobody says that it never came. UNKNOWN:
 * nobody can say (never read, or it is at no printer any more, as one that was opened as a PDF meanwhile).
 */
export async function noteCame(api: ApiClient, shipmentId: string, wait: () => Promise<void> = sleep, now: () => number = Date.now): Promise<'CAME' | 'LATE' | 'UNKNOWN'> {
  let there = false
  const read = async () => {
    const prints = await noteRead(api, shipmentId)()
    there = prints.length > 0
    return prints
  }
  const said = await printerSays([NOTE], read, { sleep: wait, now, stopped: watch(`note of ${shipmentId}`) })
  return said === 'PRINTED' ? 'CAME' : there && said === 'LATE' ? 'LATE' : 'UNKNOWN'
}

/** The same of a delivery note sent just before; one that is late already was asked about at the door. */
export async function lastNoteCame(api: ApiClient, shipmentId: string, wait: () => Promise<void> = sleep, now: () => number = Date.now): ReturnType<typeof noteCame> {
  const fresh = await readBoxLabel(api, shipmentId).then(({ note }) => note?.state === 'WAITS' && note.late !== true, () => false)
  return fresh ? noteCame(api, shipmentId, wait, now) : 'UNKNOWN'
}
