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

type Prints = Parameters<typeof printerSays>[1]
type Wait = Parameters<typeof printerSays>[2]
/** CAME: the printer says "printed". LATE: it says nothing in time, or it failed. SILENT: at a printer that never says anything, or at none any more: nobody can say. UNREAD: the app never answered. STOPPED: the person went another way. */
export type Came = 'CAME' | 'LATE' | 'SILENT' | 'UNREAD' | 'STOPPED'

/**
 * ONE reading of what became of a print, for the message after a press and for the door's own window. A paper that is not in the answer is at no printer
 * any more, or at one that never says anything: the others alone count.
 */
export async function cameOf(ids: readonly string[], read: Prints, wait: Wait): Promise<Came> {
  let seen: 'never' | 'there' | 'gone' = 'never'
  const mine = async () => {
    const prints = (await read()).filter((print) => ids.includes(print.parcelId))
    seen = prints.length > 0 ? 'there' : 'gone'
    // All gone: a new printer may still say its first "printed" in this time.
    return ids.map((id) => prints.find((print) => print.parcelId === id) ?? { parcelId: id, state: prints.length > 0 ? ('PRINTED' as const) : ('WAITS' as const) })
  }
  const said = await printerSays(ids, mine, wait)
  if (said === 'STOPPED') return 'STOPPED'
  const last = seen as 'never' | 'there' | 'gone'
  return last === 'gone' ? 'SILENT' : last === 'never' ? 'UNREAD' : said === 'PRINTED' ? 'CAME' : 'LATE'
}
const labelRead = (api: ApiClient, shipmentId: string): Prints => () => readBoxLabel(api, shipmentId).then(({ prints }) => prints ?? [])
const toMessage = (came: Came): 'CAME' | 'LATE' | 'UNKNOWN' => (came === 'CAME' || came === 'LATE' ? came : 'UNKNOWN')

/** The printer's word about the box labels that the door's window sent (DoorWindow.tsx). */
export const labelsSay = (api: ApiClient, shipmentId: string, boxIds: readonly string[], stopped: () => boolean): Promise<Came> => cameOf(boxIds, labelRead(api, shipmentId), { sleep, now: Date.now, stopped })

/**
 * What became of the box labels that a press just sent to a printer: of `boxIds` alone, for another box may have its label from a PDF. CAME: the
 * printer says so. LATE: it says nothing in time, or it failed. UNKNOWN: nobody can say (nothing sent, never read, or not for this person): then the
 * page says nothing either.
 */
export async function newLabelsCame(api: ApiClient, shipmentId: string, boxIds: readonly string[], wait: () => Promise<void> = sleep, now: () => number = Date.now): Promise<'CAME' | 'LATE' | 'UNKNOWN'> {
  if (boxIds.length === 0) return 'UNKNOWN'
  return toMessage(await cameOf(boxIds, labelRead(api, shipmentId), { sleep: wait, now, stopped: watch(`labels of ${shipmentId}`) }))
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

/** The one delivery note, read like a box's label. */
const NOTE = 'note'
const noteRead = (api: ApiClient, shipmentId: string): Prints => () => readBoxLabel(api, shipmentId).then(({ note }) => (note ? [{ parcelId: NOTE, state: note.state }] : []))

/** The printer's word about the delivery note that this window sent (NoteLine.tsx). */
export const noteSays = (api: ApiClient, shipmentId: string, stopped: () => boolean): Promise<Came> => cameOf([NOTE], noteRead(api, shipmentId), { sleep, now: Date.now, stopped })

/**
 * What became of the delivery note that a press just sent to the paper printer. The driver goes without it when nobody says that it never came. UNKNOWN:
 * nobody can say (never read, or it is at no printer any more, as one that was opened as a PDF meanwhile).
 */
export async function noteCame(api: ApiClient, shipmentId: string, wait: () => Promise<void> = sleep, now: () => number = Date.now): Promise<'CAME' | 'LATE' | 'UNKNOWN'> {
  return toMessage(await cameOf([NOTE], noteRead(api, shipmentId), { sleep: wait, now, stopped: watch(`note of ${shipmentId}`) }))
}

/** The same of a delivery note sent just before; one that is late already was asked about at the door. */
export async function lastNoteCame(api: ApiClient, shipmentId: string, wait: () => Promise<void> = sleep, now: () => number = Date.now): ReturnType<typeof noteCame> {
  const fresh = await readBoxLabel(api, shipmentId).then(({ note }) => note?.state === 'WAITS' && note.late !== true, () => false)
  return fresh ? noteCame(api, shipmentId, wait, now) : 'UNKNOWN'
}
