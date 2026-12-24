import type { CardMessage } from '../card/model'
import { pageTimeZone } from '../../i18n/clock'
import { dayOf } from '../parts/time'

/**
 * tw- W1.1 (10-design §3 "Sides and runs", D1, D3; R5): where a message sits and whether it starts a run.
 *
 *   side    mine = written by the reader (the API's own rule: a user AND the reader) → right, no tile, no name; everyone else left
 *   run     the same sender key + the same reader (the customer, the office, the floor's basket) + the same company day + nothing between (a day pill,
 *           a step, the unread band): one run — the tile and the name once, the tail on the first bubble, 2 px apart; 12 between runs
 *   name    on a run's first bubble of someone else, once (a picture or a voice message in the middle of a run repeats nobody)
 *   reader  who reads it ("Office only", "For the floor · B-0405"), on the first message after another reader's: the colour says it on every one,
 *           the words once
 *   R5      a message without a sender key (a floor writer the site's gate keeps back, the system) never joins a run: each of them is
 *           a run of its own with the "?" tile, whoever wrote it — never keyed on an id
 * Pure: the feed's rows carry the answer. (owr-b-27: the paper mode went with the thread print.)
 */

export interface RunPlace {
  readonly side: 'mine' | 'others'
  /** The run's first bubble: the tile, the tail, 12 px above it. */
  readonly first: boolean
  /** The run's last bubble. */
  readonly last: boolean
  /** The name line: someone else's run start. */
  readonly showName: boolean
  /** The message before it had another reader: its label says who reads this one. Absent: said (a message drawn alone). */
  readonly showReader?: boolean
}

export type RunMessage = Pick<CardMessage, 'kind' | 'at' | 'senderKey' | 'mine'> & Partial<Pick<CardMessage, 'forFloor' | 'floor' | 'room'>>

export const sideOf = (message: Pick<CardMessage, 'mine'>): 'mine' | 'others' => (message.mine ? 'mine' : 'others')

/** Two messages next to each other (nothing between) are one run. */
export function sameRun(previous: RunMessage | null | undefined, next: RunMessage, timeZone: string = pageTimeZone()): boolean {
  if (!previous || !previous.senderKey || !next.senderKey) return false
  return previous.senderKey === next.senderKey && readerOf(previous) === readerOf(next) && dayOf(previous.at, timeZone) === dayOf(next.at, timeZone)
}

/** Who reads a message, as one key: the customer, the office alone, the floor (which basket), a room of the floor (everybody in it). */
export function readerOf(message: RunMessage): string {
  if (message.room) return 'room'
  if (message.floor) return `floor:${message.floor.basketCode ?? message.floor.workOrderId}`
  if (message.kind === 'floor' || message.forFloor) return 'floor'
  return message.kind === 'note' ? 'office' : 'customer'
}

/** The place of `message` between its neighbours in the feed (null: a row that is not a message, or none). */
export function runPlace(previous: RunMessage | null, message: RunMessage, next: RunMessage | null, options: { readonly timeZone?: string } = {}): RunPlace {
  const timeZone = options.timeZone ?? pageTimeZone()
  const side = sideOf(message)
  const first = !sameRun(previous, message, timeZone)
  const last = next === null || !sameRun(message, next, timeZone)
  return { side, first, last, showName: side === 'others' && first, showReader: !previous || readerOf(previous) !== readerOf(message) }
}
