/**
 * The first PIN of a badge. A worker who has no PIN chooses their own at the tablet, right after the badge is scanned: nobody else ever
 * knows it, and no paper carries it. Pure: the API reads the facts (apps/factory-api platform/auth/floor/first-pin.ts) and the tablet
 * asks for the PIN twice.
 *
 *   who      the badge is active, its worker is active and has no PIN. Never by name alone: a name is no proof.
 *   how long 14 days, from the later of the day the badge was made and the day the office cleared the PIN. A badge nobody used in that
 *            time chooses nothing any more (a card found in a drawer opens nothing): the office prints a new one.
 *   where    on a tablet or phone of the worker's own site only (the badge is looked up there), never on a wall screen.
 */

export const FIRST_PIN_DAYS = 14
const DAY_MS = 24 * 60 * 60_000

export interface FirstPinFacts {
  readonly workerActive: boolean
  readonly hasPin: boolean
  readonly badgeActive: boolean
  readonly badgeIssuedAt: Date
  /** When the office last changed or cleared the PIN; null: the worker never had one. */
  readonly pinChangedAt: Date | null
}

/** Until when the badge may choose the first PIN. */
export function firstPinUntil(facts: Pick<FirstPinFacts, 'badgeIssuedAt' | 'pinChangedAt'>): Date {
  const from = Math.max(facts.badgeIssuedAt.getTime(), facts.pinChangedAt?.getTime() ?? 0)
  return new Date(from + FIRST_PIN_DAYS * DAY_MS)
}

/** True when this badge chooses its worker's PIN now. */
export function choosesFirstPin(facts: FirstPinFacts, now: Date): boolean {
  return facts.workerActive && !facts.hasPin && facts.badgeActive && now.getTime() < firstPinUntil(facts).getTime()
}
