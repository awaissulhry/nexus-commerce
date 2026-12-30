import { inWords, type Issue } from '../../core/errors'

/**
 * A customer's account on hold (B-W2b-290; SAL-023; design sales.customers record › Tax & terms › "Hold"; the order workflow
 * design's hold window P/rec.js:476-479 "Put <name> on hold? · for new orders … Running orders go on."), pure. The rows are
 * factory-db's PartyHold (B-W2b-279): placed with a reason and words, released once with words; never edited or removed: the
 * history is the rows. At most one in force per party, company (or every company) and reason.
 *
 * What a hold in force does, for the company it names (null: every company):
 *
 *   QUOTE     a new or open quote shows a warning (quotes go on: the customer may still ask)
 *   ORDER     a new order waits: the office's typed order and a portal request's are refused in words; the order of an
 *             accepted quote is not made until the hold is released (the acceptance stays), then the office makes it
 *
 * owr-s2-21 (the Owner, 2026-11-30 13:02, "Follow the design"): a hold stops only NEW orders and the office's Confirm. Running
 * orders go on and ship: no SHIPMENT stage any more (a new shipment, a shipment leaving, a join, a recording made elsewhere and the
 * system's shipment holds no longer read it). The credit check (over the limit, overridable with a reason) is not a hold of this
 * file and stays as it is (sales/credit).
 *
 * B-W2b-281's PENDING_APPROVAL order status (not on main yet) turns "waits" into an order that waits for a yes; until then a
 * hold refuses in words, and the office makes the order after the release.
 */

export const HOLD_REASONS = ['CREDIT', 'LEGAL', 'QUALITY_DISPUTE', 'DATA_MISSING', 'OTHER'] as const
export type HoldReason = (typeof HOLD_REASONS)[number]

export const HOLD_LIMITS = Object.freeze({ words: 2000 })

export const HOLD_STAGES = ['QUOTE', 'ORDER'] as const
export type HoldStage = (typeof HOLD_STAGES)[number]

/** What a hold does at each stage. */
export const HOLD_EFFECT: Readonly<Record<HoldStage, 'WARN' | 'WAIT'>> = Object.freeze({ QUOTE: 'WARN', ORDER: 'WAIT' })

export const REASON_WORDS: Readonly<Record<HoldReason, { readonly en: string; readonly it: string }>> = Object.freeze({
  CREDIT: { en: 'credit', it: 'credito' },
  LEGAL: { en: 'legal', it: 'legale' },
  QUALITY_DISPUTE: { en: 'quality dispute', it: 'contestazione qualità' },
  DATA_MISSING: { en: 'data missing', it: 'dati mancanti' },
  OTHER: { en: 'other', it: 'altro' },
})

/** The words of a placement or a release: 1 to 2000 characters. */
export function holdWordsProblem(words: string | null | undefined, what: 'place' | 'release'): Issue | null {
  const text = (words ?? '').trim()
  if (text === '') return { path: 'words', ...inWords(what === 'place' ? 'Say why the account goes on hold.' : 'Say why the hold is lifted.', what === 'place' ? 'Scrivi perché lo blocchi.' : 'Scrivi perché togli il blocco.') }
  if (text.length > HOLD_LIMITS.words) return { path: 'words', ...inWords(`At most ${HOLD_LIMITS.words} characters.`, `Al massimo ${HOLD_LIMITS.words} caratteri.`) }
  return null
}

export interface HoldFacts {
  readonly companyId: string | null
  readonly reason: HoldReason
  readonly words: string
  readonly releasedAt: Date | null
}

/** The holds in force for a record of `companyId` (a hold of every company, or of that company). */
export function holdsInForceFor<Hold extends HoldFacts>(holds: readonly Hold[], companyId: string): Hold[] {
  return holds.filter((hold) => hold.releasedAt === null && (hold.companyId === null || hold.companyId === companyId))
}

const ORDER_STOP = 'New orders wait until it is released (an accepted quote keeps its acceptance; the order is made after the release). Running orders go on.'

/** The words of a hold where it stops (or warns): "SEED-C1 is on hold (credit): two invoices overdue. New orders wait …". */
export function holdStopWords(code: string, holds: readonly Pick<HoldFacts, 'reason' | 'words'>[], stage: HoldStage): string {
  const why = holds.map((hold) => `${REASON_WORDS[hold.reason].en}: ${hold.words.trim()}`).join('; ')
  const head = `${code} is on hold (${why}).`
  if (stage === 'QUOTE') return `${head} The quote may go on; new orders wait until the hold is released.`
  return `${head} ${ORDER_STOP}`
}
