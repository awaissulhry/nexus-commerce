/**
 * Outbound v2 — THE status tone map (lead ruling R4, 2026-12-11): one status word, one tone, on every Outbound page and
 * the order popup / order list / order detail. Pages keep their own WORDS (an API status → "To pick"); the TONE of a
 * word comes from here and nowhere else. Pure: Node tests import it.
 *
 *   statusTone(word)   the tone of a status word (case and spaces do not matter); a word not in the map → neutral
 *   statusDot(word)    true for the words a status Pill draws with its dot (board O25: Ready to ship, Shipped, …)
 *
 * The table is the boards' (O02 urgency, O07 order state, O08 parcels, O12 batches, O18 shipments, O23 tracking,
 * O25 FBA, O27 MCF, O28 removals, O32b routing methods, O33 orders) with the ruling where they disagreed: Processing = info (O27; O33 had
 * warning), Shipped = success, Label printed = info (O18), Picked = success (O12's picked batch; lead ruling 12-11:
 * the page's own board wins; O08 drew it neutral), Returned = danger (O18; the order list had neutral).
 */

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export const STATUS_TONES: Readonly<Record<StatusTone, readonly string[]>> = {
  neutral: [
    'Draft', 'To pick', 'Ready to pick', 'Not packed', 'Cancelled', 'Cancelling', 'Closed', 'Pending', 'Awaiting payment',
    'Refunded', 'No shipment yet', 'Not sent yet', 'This week', 'Later', 'No ship-by date', 'Coming later',
    // How routing chose a warehouse (O32bRoutingLog): one tone on the routing page, its log and the order detail.
    'Scored', 'Shared stock', 'Default warehouse', 'Held stock', 'Chosen by hand',
    // The Ship queue's Snoozed tab, as the Orders list says it (lead L6).
    'Snoozed',
  ],
  info: [
    'Packed', 'Label printed', 'Processing', 'Planning', 'Open', 'In progress', 'Sending', 'Sending to Amazon',
    'Pending at Amazon', 'Upload pending', 'Ready to hand over', 'Due tomorrow', 'Queued', 'Creating at Amazon', 'Packing',
    'Sending boxes', 'Getting placement', 'Getting carriers', 'Confirming', 'Getting labels', 'Amazon MCF sends it',
    'Rule match', 'Booked',
    // The FBA automation levels (F02/F07, fix batch V): Off = warning (below), Observe = info, Propose = success.
    'Observe',
  ],
  success: [
    'Picked', 'Shipped', 'In transit', 'Delivered', 'Complete', 'Completed', 'Partly complete', 'At Amazon', 'Ready', 'Label bought',
    'Tracking saved', 'Live', 'Sent', 'Shipped by Amazon', 'Shipped by Amazon (MCF)', 'Active',
    'Propose',
  ],
  warning: [
    'On hold', 'Held', 'Partially shipped', 'Ready to ship', 'New', 'Received', 'Waiting', 'Not sent', 'Picking',
    'Due today', 'Short', 'Not linked', 'Label to buy', 'Tracking to enter', 'Off', 'Needs a carrier', 'Action needed',
    'Pick where it goes', 'Fallback', 'Not booked',
    // The Ship queue's Waiting for stock tab, as the Orders list says it (lead L6).
    'Waiting for stock',
  ],
  danger: ['Failed', 'Stopped', 'Returned', 'Exception', 'Unfulfillable', 'Invalid', 'Overdue', 'Rejected by Amazon', 'Shipped, tracking failed', 'No warehouse'],
}

const key = (word: string) => word.trim().replace(/\s+/g, ' ').toLowerCase()

const TONE_OF = new Map<string, StatusTone>(
  (Object.entries(STATUS_TONES) as Array<[StatusTone, readonly string[]]>).flatMap(([tone, words]) => words.map((w) => [key(w), tone] as const)),
)

/** "Short 2" → Short: a status word followed by its count keeps the word's tone. */
const head = (word: string) => key(word).replace(/\s+\d+$/, '')

/** The one tone of a status word; a word the map does not know is neutral. */
export function statusTone(word: string | null | undefined): StatusTone {
  if (!word) return 'neutral'
  return TONE_OF.get(key(word)) ?? TONE_OF.get(head(word)) ?? 'neutral'
}

const DOT = new Set(['Ready to ship', 'Shipped'].map(key))

/** A status Pill draws its dot on these words (board O25: "Ready to ship", "Shipped"); a page adds its own running states. */
export function statusDot(word: string | null | undefined): boolean {
  return !!word && DOT.has(key(word))
}

/** A page's status words (API status → word) with each word's tone: `{ FAILED: 'Failed' }` → `{ FAILED: { label, tone } }`. */
export function tonedWords<K extends string>(words: Readonly<Record<K, string>>): Record<K, { label: string; tone: StatusTone }> {
  return Object.fromEntries(Object.entries<string>(words).map(([k, label]) => [k, { label, tone: statusTone(label) }])) as Record<K, { label: string; tone: StatusTone }>
}
