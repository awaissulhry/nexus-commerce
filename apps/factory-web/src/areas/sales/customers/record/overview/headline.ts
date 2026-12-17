import { OPEN_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import type { OrderBoard } from '../../../orders/api'
import type { Read } from '../use-customer-work'
import { bandOf, workCardAnswerOf } from '../work-band' // owr-s2-32 step 7: "n orders in work" = the Work card's own number
import { dayOf, depth, glanceOf, ov, readyOf, say, text, type OverviewHeadline, type OverviewInput, type Say, type StandingLine } from './model'

/**
 * F-CO-101 (customer page › Overview; 10-design §2.1) — ONE sentence that says where the customer stands.
 * owr-s2-32 step 7 (look C-O10b; prototype rec.js:214 `answer: <b>Active.</b> 3 orders in work, 0 orders to confirm, <b>1 late</b>.
 * Customer since 2023.`) — the design's sentence. The ladder of lead settles S7 / S25 was a lead's settle, never the Owner's
 * (LF2/OWNER-YES.md has no line on it): the design wins. Said in order:
 *
 *   lead     the standing word, bold, with its full stop — Archived · Blocked since <date> · On hold (one hold: its own words after it,
 *            quiet; several: their count) · Prospect · else the status word (Active)
 *   counts   (orders.view, the board read) "<n> orders in work" — the Work card's own number (every group but Delivered and Cancelled:
 *            the six tiles under the sentence add up to it) — and "<n> orders to confirm" (the band's chip: the customer's orders that
 *            wait for our answer; left out without that read), then "<n> late" in bold (only when > 0)
 *   since    "Customer since <year>." (the year the record was made: Customer facts' "Customer since")
 *
 * No quiet line, no "things wait on us", no next promise: Asks & changes and Next dates below say them. Every number is the board's,
 * the page's count read or the record's — nothing is counted from a list; a count whose read is not in is left out, a failed read
 * never shows 0; while the board (or the hold) is still read the sentence is not said at all (a skeleton line).
 */

/** The board's own numbers: every order, the open ones (the domain's open states), the late ones, those that wait for a yes. */
export interface BoardNumbers {
  readonly total: number
  readonly open: number
  readonly late: number
  readonly waitsForYes: number
}

export function boardNumbersOf(board: OrderBoard): BoardNumbers {
  const openStates: readonly string[] = OPEN_STATUSES
  let total = 0
  let open = 0
  for (const entry of board.byStatus) {
    total += entry.count
    if (openStates.includes(entry.status)) open += entry.count
  }
  // N16 (Session 3 PR 2; contract § 9.8): the facts' open orders when the board says them (byStatus counts the step shown, set by hand or not).
  return { total, open: board.open ?? open, late: board.tiles.find((tile) => tile.key === 'late')?.count ?? 0, waitsForYes: board.notSent?.waitsForYes ?? 0 }
}

/** The board for this reader: `off` without orders.view (the read is never made, its number never said). */
export const boardOf = (input: Pick<OverviewInput, 'can' | 'reads'>): Read<OrderBoard> => (input.can.orders ? input.reads.board : { status: 'off' })

/** The next promise from today on, over every company (this customer's row of the joined read); null: none ahead, or not read (Next dates). */
export function nextPromiseOf(input: Pick<OverviewInput, 'standing' | 'today'>): string | null {
  const next = readyOf(input.standing)?.nextPromise ?? null
  return next !== null && next >= input.today ? next : null
}

/** Not said yet: a skeleton line. */
const NOT_YET: OverviewHeadline = { lead: null, why: null, sentence: null, late: null, since: null, line: null }

export function headlineOf(input: OverviewInput): OverviewHeadline {
  const { party } = input
  const status = party.status
  const board = boardOf(input)
  // Not said yet: the board still reads, or (for a customer neither archived nor blocked) whether a hold is in force is not known.
  if (board.status === 'reading' || (input.glance.status === 'loading' && status !== 'ARCHIVED' && status !== 'BLOCKED')) return NOT_YET
  const numbers = board.status === 'ready' ? boardNumbersOf(board.value) : null
  const glance = glanceOf(input.glance)
  // The screen's company (the glance): a hold at another company is not said here.
  const holds = glance?.hold.onHold ? glance.hold.holds : []
  let line: StandingLine
  let lead: Say
  let why: Say | null = null
  if (status === 'ARCHIVED') {
    line = 'ARCHIVED'
    lead = say('status.ARCHIVED')
  } else if (status === 'BLOCKED') {
    line = 'BLOCKED'
    lead = party.blocked ? say('side.blockedSince', { date: dayOf(party.blocked.at) }) : say('status.BLOCKED')
  } else if (holds.length > 0) {
    line = 'ON_HOLD'
    lead = say('customers.band.onHold')
    const words = holds.length === 1 ? holds[0]!.words.trim() : ''
    why = words ? text(words) : holds.length > 1 ? ov('headline.holds', { count: holds.length }) : null
  } else if (status === 'PROSPECT') {
    line = 'PROSPECT'
    lead = say('status.PROSPECT')
  } else {
    // A reader without orders.view, or a board that could not be read: the status word alone (STATUS).
    line = numbers === null ? 'STATUS' : numbers.total === 0 ? 'NO_ORDER' : numbers.open === 0 ? 'NO_OPEN' : 'OPEN'
    lead = say(`status.${status}`)
  }
  const work = numbers ? workCardAnswerOf(bandOf(board)) : null
  const toConfirm = input.counts.counts?.byKind.portalOrders?.TO_ANSWER ?? null
  const counts: Say[] = []
  if (work) {
    counts.push(say('customers.work.card.inWork', { count: work.inWork })) // the Work card's own words for its own number (one word per thing)
    if (toConfirm !== null) counts.push(ov('headline.toConfirm', { count: toConfirm }))
  }
  const late = numbers && numbers.late > 0 ? depth('promises.late', { count: numbers.late }) : null
  return { lead, why, sentence: counts, late, since: ov('headline.since', { year: party.createdAt.slice(0, 4) }), line }
}
