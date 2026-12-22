import type { Permission } from '../../core/permissions'

/**
 * The first PIN of a badge. A worker who has no PIN chooses their own at the tablet, right after the badge is scanned: nobody else ever
 * knows it, and no paper carries it. Pure: the API reads the facts (apps/factory-api platform/auth/floor/first-pin.ts) and the tablet
 * asks for the PIN twice.
 *
 *   who      the badge is active, its worker is active and has no PIN. Never by name alone: a name is no proof.
 *            Never either a person whose role signs with the PIN (FLOOR_SIGNING_RIGHTS): a badge can be photographed, and that PIN says a
 *            machine is safe or lets goods go. The office tells them one, and they change it at once.
 *   how long 14 days from the day the badge was made. After "New PIN" one day, from the press: the badge has been about for a while, and
 *            only a badge that was used once is opened again. A card found in a drawer opens nothing: the office prints a new one, and a
 *            new badge is always a new PIN.
 *   where    on a tablet or phone of the worker's own site only (the badge is looked up there), never on a wall screen.
 */

export const FIRST_PIN_DAYS = 14
/** After "New PIN" the badge in the hand chooses once more, for one day. */
export const NEW_PIN_DAYS = 1

/** What a floor worker signs with the PIN for others: goods, machines, other people's work. A role with one of them never chooses by badge alone. */
export const FLOOR_SIGNING_RIGHTS = Object.freeze(['floor.lead', 'plant.signSafe', 'quality.garments.release', 'quality.inspections.record', 'quality.incoming.record', 'quality.inprocess.record'] as const satisfies readonly Permission[])
export const signsOnFloor = (roles: readonly { readonly permissions: readonly string[] }[]): boolean => roles.some((role) => FLOOR_SIGNING_RIGHTS.some((right) => role.permissions.includes(right)))
const DAY_MS = 24 * 60 * 60_000

export interface FirstPinFacts {
  readonly workerActive: boolean
  readonly hasPin: boolean
  readonly badgeActive: boolean
  /** One of the worker's roles signs with the PIN (signsOnFloor). */
  readonly signs: boolean
  readonly badgeIssuedAt: Date
  /** When the office last changed or cleared the PIN; null: the worker never had one. */
  readonly pinChangedAt: Date | null
}

/** Until when the badge may choose the first PIN: a new badge its fourteen days, a PIN the office cleared after it one day. */
export function firstPinUntil(facts: Pick<FirstPinFacts, 'badgeIssuedAt' | 'pinChangedAt'>): Date {
  const cleared = facts.pinChangedAt?.getTime() ?? 0
  const issued = facts.badgeIssuedAt.getTime()
  return new Date(cleared > issued ? cleared + NEW_PIN_DAYS * DAY_MS : issued + FIRST_PIN_DAYS * DAY_MS)
}

/** "New PIN" opens a badge again that was used, or is still in its own days; a paper nobody ever used is replaced by a new badge. */
export const badgeOpensAgain = (badge: { readonly issuedAt: Date; readonly used: boolean }, now: Date): boolean => badge.used || now.getTime() < badge.issuedAt.getTime() + FIRST_PIN_DAYS * DAY_MS

/** True when this badge chooses its worker's PIN now. */
export function choosesFirstPin(facts: FirstPinFacts, now: Date): boolean {
  return facts.workerActive && !facts.hasPin && facts.badgeActive && !facts.signs && now.getTime() < firstPinUntil(facts).getTime()
}
