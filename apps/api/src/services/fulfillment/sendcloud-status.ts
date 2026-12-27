/**
 * What a state of a Sendcloud parcel means for us (06-4).
 *
 * Nexus had a list of ten numbers, and every other number was a silent "INFO": a parcel could travel for days and Nexus still said
 * "Label printed". The number of a state is Sendcloud's own business, and new ones come. Its words travel with it
 * (`status.message`), so the words count first, then the numbers we have, then the list that Sendcloud gives to the business.
 *
 * What nobody knows is never silent: the step is kept as "It moves (unknown word: …)", and the parcel has left us when it comes
 * after "ready to send" and is no error and no cancel: the channel gets the tracking number (else the order counts as late). The
 * mail "your parcel is on its way" waits for a word that we know (MOVED_UNKNOWN). A state without words and number moves nothing.
 */
import { logger } from '../../utils/logger.js'

export type ParcelMove = 'SHIPPED' | 'IN_TRANSIT' | 'DELIVERED' | 'CANCELLED' | 'RETURNED'
export interface ParcelMeaning { trackingCode: string; shipmentStatus?: ParcelMove }
/** The last scan of a parcel that left by a word nobody knows: the buyer has not heard of it yet. */
export const MOVED_UNKNOWN = 'MOVED_UNKNOWN'
export interface ParcelState { id?: number | null; message?: string | null }

/** The numbers we have. */
export const PARCEL_STATUS_MAP: Readonly<Record<number, ParcelMeaning>> = {
  // "Ready to send" — label printed, carrier hasn't picked up yet.
  1: { trackingCode: 'ANNOUNCED' },
  // Picked up by carrier (depot scan).
  3: { trackingCode: 'PICKED_UP', shipmentStatus: 'SHIPPED' },
  // In transit through the network.
  4: { trackingCode: 'IN_TRANSIT', shipmentStatus: 'IN_TRANSIT' },
  // Out for delivery (last-mile vehicle).
  5: { trackingCode: 'OUT_FOR_DELIVERY', shipmentStatus: 'IN_TRANSIT' },
  11: { trackingCode: 'DELIVERED', shipmentStatus: 'DELIVERED' },
  // Awaiting customer pickup at a service point.
  13: { trackingCode: 'INFO' },
  // Delivery attempt failed.
  15: { trackingCode: 'DELIVERY_ATTEMPTED' },
  62: { trackingCode: 'RETURNED_TO_SENDER', shipmentStatus: 'RETURNED' },
  // Exception (damaged, lost, address issue).
  80: { trackingCode: 'EXCEPTION' },
  999: { trackingCode: 'CANCELLED', shipmentStatus: 'CANCELLED' },
  // No label stands (label-attempt.ts): the announcement failed, a cancel is asked for, it is cancelled.
  1002: { trackingCode: 'EXCEPTION' },
  1999: { trackingCode: 'INFO' },
  2000: { trackingCode: 'CANCELLED', shipmentStatus: 'CANCELLED' },
}

/** The first line that fits counts. The order matters: "not delivered" is no delivery, "cancellation requested" is no cancel. */
const WORDS: ReadonlyArray<[RegExp, ParcelMeaning]> = [
  [/cancel\w* request|submitting cancel|request\w* cancel/, { trackingCode: 'INFO' }],
  [/cancell?ed|annullat|storniert|annulé|anulad|geannuleerd/, { trackingCode: 'CANCELLED', shipmentStatus: 'CANCELLED' }],
  [/return\w* (to|by) sender|returned/, { trackingCode: 'RETURNED_TO_SENDER', shipmentStatus: 'RETURNED' }],
  [/(delivery|deliver) attempt|attempt\w* (to )?deliver|recipient (was )?not (at )?home/, { trackingCode: 'DELIVERY_ATTEMPTED' }],
  [/not collected|not (yet )?picked up|error collecting|announcement failed/, { trackingCode: 'INFO' }],
  [/unable to deliver|undeliverable|not deliver|could not be delivered|damaged|\blost\b|refused|address (is )?(invalid|wrong|incorrect)/, { trackingCode: 'EXCEPTION' }],
  // The buyer or the shop changed something, and the parcel may still lie here: it moves nothing.
  [/(method|date|address|time|slot|point) (was |is |has been )?changed|\bchang\w* (of|the) (delivery|address)/, { trackingCode: 'INFO' }],
  [/exception/, { trackingCode: 'EXCEPTION' }],
  [/ready to send|being announced|\bannounced\b|no label|label (printed|created)/, { trackingCode: 'ANNOUNCED' }],
  [/await\w* (customer )?pick ?up|ready (for|to be) (pick ?up|collect)|at (a |the )?(service|pick ?up) point/, { trackingCode: 'INFO', shipmentStatus: 'IN_TRANSIT' }],
  [/collected by customer|\bdelivered\b/, { trackingCode: 'DELIVERED', shipmentStatus: 'DELIVERED' }],
  [/out for delivery|driver en route|on (the )?delivery (van|vehicle|route)/, { trackingCode: 'OUT_FOR_DELIVERY', shipmentStatus: 'IN_TRANSIT' }],
  [/picked up|collected by (the )?(carrier|driver)|handed over/, { trackingCode: 'PICKED_UP', shipmentStatus: 'SHIPPED' }],
  [/en route|on (its|the) way|in transit|transport|sort(ed|ing)|depot|\bhub\b|customs|delayed/, { trackingCode: 'IN_TRANSIT', shipmentStatus: 'IN_TRANSIT' }],
]
/** Words that say trouble, in the languages of our shops: such a state never says "it left us". */
const TROUBLE = /error|errore|erreur|fehler|exception|eccezion|ausnahme|\bchang|cambia|geänder|modif|fail|fallit|unknown|unbekannt|sconosciut|inconn|problem|\bnot\b|\bnon\b|nicht|unable|impossib|wait|attes|refus|rifiut|lost|smarrit|damage|danneggi|hold|cancel|annul|storn|anul|request|richiest/

const plain = (words: string | null | undefined) => (words ?? '').toLowerCase().replace(/\(mock\)/g, '').replace(/\s+/g, ' ').trim()
export const meaningOfWords = (words: string | null | undefined): ParcelMeaning | null => { const text = plain(words); return text ? WORDS.find(([pattern]) => pattern.test(text))?.[1] ?? null : null }

/** `known: false` = nobody has a word for it: it is told once a day, and kept with Sendcloud's own words. */
export function meaningOf(state: ParcelState | null | undefined): ParcelMeaning & { known: boolean } {
  const byWords = meaningOfWords(state?.message), byNumber = state?.id == null ? undefined : PARCEL_STATUS_MAP[state.id]
  // "En route to sorting center" is on the way, and our number for it says more: the carrier has just taken it.
  if (byWords && !(byWords.shipmentStatus === 'IN_TRANSIT' && byNumber?.shipmentStatus === 'SHIPPED')) return { ...byWords, known: true }
  if (byNumber) return { ...byNumber, known: true }
  const text = plain(state?.message)
  return text && !TROUBLE.test(text) ? { trackingCode: MOVED_UNKNOWN, shipmentStatus: 'SHIPPED', known: false } : { trackingCode: 'INFO', known: false }
}

/** Sendcloud's own list of its states, read with the keys of the business, at most once a day. Only for a message without words. */
const lists = new Map<string, { at: number; words: Map<number, string> }>()
const DAY = 86_400_000
export async function withWords(state: ParcelState | null | undefined, warehouseId: string | null): Promise<ParcelState | null> {
  if (!state || state.id == null || plain(state.message) || PARCEL_STATUS_MAP[state.id]) return state ?? null
  try {
    const { listParcelStatuses, resolveCredentials } = await import('../sendcloud/index.js')
    const credentials = await resolveCredentials(warehouseId)
    let list = lists.get(credentials.publicKey)
    if (!list || Date.now() - list.at > DAY) {
      list = { at: Date.now(), words: new Map((await listParcelStatuses(credentials)).map((s) => [s.id, s.message])) }
      lists.set(credentials.publicKey, list)
    }
    return { id: state.id, message: list.words.get(state.id) ?? null }
  } catch (error) {
    logger.warn('[sendcloud] the list of parcel states could not be read', { error: error instanceof Error ? error.message : String(error) })
    return state
  }
}
