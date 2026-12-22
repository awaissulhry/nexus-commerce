import { isOpenCall, type CallStatus } from './rules'

/**
 * A call for a person hurt is never silent while nobody is there. Pure (apps/factory-api production/calls/{comers,ring} apply it; the database
 * keeps the same rows, …_production_help_call_comers_guards):
 *
 *   who comes     several people may; each says "I am coming", then "I am here", and may take it back at any time. The call stays on the screen
 *                 of everybody who hears it, with who comes, until it is solved
 *   ring again    everybody hears it again when the person presses again, when the last one who came takes it back, and every two minutes
 *                 while nobody is there, whoever is on the way
 *   sign of life  the person pressed, or somebody came, saw it or is there. Half an hour without one: it rings no more by itself, and the
 *                 next press is a new call (the old one is closed: "not closed by anybody"). An old call never answers today's press
 */

/** Rings again after this, while nobody is there. Fixed: no setting makes it longer. */
export const RING_EVERY_MS = 2 * 60_000
export const RING_EVERY_MINUTES = RING_EVERY_MS / 60_000
/** Two presses closer than this are one: they ring once. */
export const RING_GAP_MS = 10_000
/** Without a sign of life for this long a call is an old one. */
export const LIFE_MS = 30 * 60_000

export interface Comer {
  readonly personId: string
  readonly comingAt: Date
  readonly hereAt: Date | null
}

export interface HurtCall {
  readonly status: string
  readonly sentAt: Date
  readonly seenAt: Date | null
  readonly pressedAgainAt: Date | null
  readonly rungAt: Date | null
}

const latest = (...times: readonly (Date | null | undefined)[]): number => Math.max(...times.map((at) => at?.getTime() ?? 0))

/** The last sign of life: of the person who called, or of somebody who saw it or comes. A ring of the clock is none. */
export const lifeOf = (call: HurtCall, comers: readonly Comer[]): Date => new Date(latest(call.sentAt, call.seenAt, call.pressedAgainAt, ...comers.flatMap((comer) => [comer.comingAt, comer.hereAt])))

/** Is it an old call at that moment: open, and no sign of life for half an hour? It never answers a press of then. */
export const isOldCall = (call: HurtCall, comers: readonly Comer[], at: Date): boolean => isOpenCall(call.status) && at.getTime() - lifeOf(call, comers).getTime() > LIFE_MS

/** Does a press of the person at that moment ring everybody again? Not the second tap of one press. */
export const pressRings = (call: HurtCall, pressedAt: Date): boolean => isOpenCall(call.status) && pressedAt.getTime() - latest(call.sentAt, call.rungAt) >= RING_GAP_MS

/** Is it time to ring again: nobody is there, and two minutes since it rang and since somebody said that they come? */
export const ringDue = (call: HurtCall, comers: readonly Comer[], now: Date): boolean =>
  isOpenCall(call.status) && !comers.some((comer) => comer.hereAt !== null) && !isOldCall(call, comers, now) && now.getTime() - latest(call.sentAt, call.rungAt, ...comers.map((comer) => comer.comingAt)) >= RING_EVERY_MS

/** How an open call for a person hurt stands, as every screen says it: somebody comes, somebody has seen it, or nobody yet. */
export const hurtStatus = (call: Pick<HurtCall, 'status' | 'seenAt'>, comers: readonly Comer[]): CallStatus =>
  !isOpenCall(call.status) ? (call.status as CallStatus) : comers.length > 0 ? 'ON_THE_WAY' : call.seenAt !== null ? 'SEEN' : 'SENT'
