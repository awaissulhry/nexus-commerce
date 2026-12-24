/**
 * Outbound › Pack station — the end after "Pack + print label · €" (board O15bPackPrint): what the end says, which
 * parcel is next, and when it opens by itself. Pure (no React, no fetch); the page reads and navigates.
 *
 *   nextParcel       the next picked parcel: the Picked read Pack home's "Next to pack" uses (GET /pick-list?status=
 *                    PICKED, oldest first, held ones and ones that wait left out), this parcel skipped
 *   autoNextStatus   whether the next parcel opens in 3 s, and the line that says so ("Opening it in 3 seconds…",
 *                    "Staying on this parcel.", none picked, the read failed)
 *   boughtHead       "Packed, label printed" body: "<ref> · <service> via <via> · €5.92 · tracking"
 *   nextFacts        the "Next parcel" block: Order · For
 *   refusedBody      the carrier's own words; no money spent; the parcel stays packed; nothing opens by itself
 */
import type { PickListAnswer } from '../_pick/pickModel'
import { moneyWords } from '../../_lib/money'
import { nextToPack, unitWord, whoWords, type PackRow, type RateRead } from './packHomeModel'

/** How long the end shows before the next parcel opens (board: "Opening it in 3 seconds…"). */
export const AUTO_NEXT_MS = 3000

export type NextRead =
  | { state: 'reading' }
  | { state: 'found'; row: PackRow }
  | { state: 'none' }
  | { state: 'failed'; why: string }

/** The oldest picked parcel that is not this one (the read may still hold this parcel when it raced the pack). */
export function nextParcel(answer: PickListAnswer | null, currentId: string): NextRead {
  // A parcel that waits gets no label: nobody is sent to it by itself.
  const row = nextToPack(answer).find((r) => r.id !== currentId && !r.waits)
  return row ? { state: 'found', row } : { state: 'none' }
}

/** The end after a buy: bought, refused (no money moved), or an answer that leaves money unclear. */
export type PackEnd =
  | { kind: 'bought'; service: string; via: string; paid: string | null; tracking: string | null; labelUrl: string | null }
  | { kind: 'refused'; title: string; body: string; rereadRate: boolean }
  | { kind: 'unclear'; tone: 'danger' | 'warning'; title: string; body: string }

/** Only a bought end with a next parcel, not stopped, opens it by itself; a refusal or an unclear answer never does. */
export function autoNextStatus(end: PackEnd, next: NextRead, stay: boolean): { going: boolean; words: string } {
  if (end.kind !== 'bought') return { going: false, words: '' }
  if (next.state === 'reading') return { going: false, words: 'Finding the next picked parcel…' }
  if (next.state === 'failed') return { going: false, words: `The next parcel could not be read: ${next.why.replace(/[.!?]+$/, '')}. Choose one on Pack home.` }
  if (next.state === 'none') return { going: false, words: 'Nothing else is picked: no parcel opens by itself.' }
  if (stay) return { going: false, words: 'Staying on this parcel.' }
  return { going: true, words: `Opening it in ${AUTO_NEXT_MS / 1000} seconds…` }
}

/** Why "Open the next parcel now" waits. */
export function openNextHeld(next: NextRead): string | null {
  if (next.state === 'reading') return 'Finding the next picked parcel…'
  if (next.state === 'none') return 'Nothing else is picked'
  if (next.state === 'failed') return 'The next parcel could not be read'
  return null
}

/** "305-7712004-6620138 · Poste Italiane Crono via Amazon Buy Shipping · €5.92 · tracking" (the number follows, mono). */
export function boughtHead(ref: string, end: Extract<PackEnd, { kind: 'bought' }>): string {
  return [ref, `${end.service} via ${end.via}`, end.paid, end.tracking ? 'tracking' : null].filter(Boolean).join(' · ')
}

/** The "Next parcel" facts: Order, and For "Shopify · Léa Rochat · 2 units". */
export function nextFacts(row: PackRow): Array<{ label: string; value: string }> {
  return [
    { label: 'Order', value: row.orderRef },
    { label: 'For', value: [whoWords(row), `${row.units} ${unitWord(row.units)}`].filter(Boolean).join(' · ') },
  ]
}

const NO_NEXT = 'The parcel stays packed; the next parcel does not open by itself.'

/** A refused buy: the carrier's own words when it gave some, else the refusal's title and line. Nothing was bought. */
export function refusedBody(via: string, error: string | null | undefined, title: string, desc: string): string {
  const said = error?.trim()
  const first = said ? `${via} answered: "${said.replace(/[.!?]+$/, '')}."` : [title.replace(/[.!?]+$/, '') + '.', desc].filter(Boolean).join(' ')
  return `${first} No money was spent. ${NO_NEXT}`
}

/** An answer that leaves money unclear (bought but not recorded, no answer): its own words, and nothing opens. */
export function unclearBody(desc: string): string {
  return `${desc.trim()} The parcel is packed; the next parcel does not open by itself.`
}

/** "Try again · €5.92" (the price of the rate on screen; none → no amount, and the button waits). */
export function tryAgainWord(rate: RateRead | undefined): string {
  return rate?.state === 'ok' ? `Try again · ${moneyWords(rate.rate.priceEur, 'EUR')}` : 'Try again'
}

export const REPRINT_WORDS = {
  opened: 'Label PDF opened again (Reprint)',
  blocked: 'The browser blocked the tab: allow pop-ups for Nexus and press Reprint label again.',
  noLabel: 'This parcel has no label to open.',
} as const
