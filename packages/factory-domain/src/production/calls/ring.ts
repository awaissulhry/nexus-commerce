import { isOpenCall, type CallStatus } from './rules'

/**
 * A call for a person hurt is never silent while nobody is there. Pure (apps/factory-api production/calls/{comers,ring} apply it; the database
 * keeps the same rows, …_production_help_call_comers_guards):
 *
 *   who comes     several people may; each says "I am coming", then "I am here", and may take it back at any time. The call stays on the screen
 *                 of everybody who hears it, with who comes, until it is solved
 *   I am there    counts until the person calls again: a press after it says that nobody is there after all, so it rings on until somebody says
 *                 it anew
 *   ring again    everybody hears it again when the person presses again, when the last one who came takes it back, and every two minutes
 *                 while nobody is there, whoever is on the way
 *   sign of life  the person pressed (a press kept with no network counts from when it reached the office), or somebody came, saw it or is
 *                 there. Half an hour without one makes it an old call: it never answers today's press (the next one is a new call), and it
 *                 stays open and rings on every ten minutes, for a shift, because the person may have fainted. While somebody is there no
 *                 call is old
 *   no press closes a call   who calls is often not who is hurt, so a new press, or another place of who called, says nothing about the person of
 *                 the call before. Only a person closes it: who called, who is there, or the office (./press.ts)
 */

/** Rings again after this, while nobody is there. Fixed: no setting makes it longer. */
export const RING_EVERY_MS = 2 * 60_000
export const RING_EVERY_MINUTES = RING_EVERY_MS / 60_000
/** Presses closer than this ring once: the second tap of one press, and a button somebody plays with. */
export const RING_GAP_MS = 30_000
/** Without a sign of life for this long a call is an old one. */
export const LIFE_MS = 30 * 60_000
/** An old call that nobody is at rings on, less often: the person may have fainted, and nobody reached them. */
export const RING_LATER_MS = 10 * 60_000
/** A shift: no call rings, and none that somebody is at counts as alive, longer than this after its last sign of life. */
export const SHIFT_MS = 8 * 60 * 60_000

export interface Comer {
  readonly personId: string
  readonly comingAt: Date
  readonly hereAt: Date | null
}

export interface HurtCall {
  readonly status: string
  /** When it was pressed, and when it reached the office. */
  readonly sentAt: Date
  readonly createdAt: Date
  readonly seenAt: Date | null
  readonly pressedAgainAt: Date | null
  readonly rungAt: Date | null
  /** When somebody who came or was there took it back last (leftAtOf). Absent: nobody did. */
  readonly leftAt?: Date | null
}

const latest = (...times: readonly (Date | null | undefined)[]): number => Math.max(...times.map((at) => at?.getTime() ?? 0))

/** Since when somebody is with the person, as far as the call knows; null: not (yet), or the person called again since they said it. */
export const hereSince = (call: Pick<HurtCall, 'pressedAgainAt'>, comer: Pick<Comer, 'hereAt'>): Date | null =>
  comer.hereAt !== null && (call.pressedAgainAt === null || comer.hereAt >= call.pressedAgainAt) ? comer.hereAt : null

/**
 * Since when a person who is not there is waited for: since they said that they come. Somebody was there before the last press ("I am here" of before it
 * counts no more): then since that press, for each of them. While somebody was there nobody waited, neither for them nor for the others.
 */
export const comingSince = (call: Pick<HurtCall, 'pressedAgainAt'>, comers: readonly Pick<Comer, 'comingAt' | 'hereAt'>[], comer: Pick<Comer, 'comingAt'>): Date =>
  comers.some((one) => one.hereAt !== null && hereSince(call, one) === null) && comer.comingAt < call.pressedAgainAt! ? call.pressedAgainAt! : comer.comingAt

/** Seen, by the same measure as a word taken back (leftAtOf): "I am coming" writes that the call was seen, and that stays when it is taken back. */
const seenInTime = (call: HurtCall): Date | null => (call.seenAt !== null && call.seenAt.getTime() - latest(call.sentAt, call.createdAt, call.pressedAgainAt) <= SHIFT_MS ? call.seenAt : null)

/** A word that somebody took back: when they said that they come, and when they went, or said that they do not come after all. */
export interface TakenBack {
  readonly comingAt: Date
  readonly endedAt: Date
}

/**
 * When somebody went last, as far as that is a sign of life of the call: their word was said within a shift of the last press. Who presses "I am coming" on a
 * call of yesterday, to see what it is, and takes it back wakes nobody: it would ring for hours again, for days if somebody does so every morning.
 */
export const leftAtOf = (call: Pick<HurtCall, 'sentAt' | 'createdAt' | 'pressedAgainAt'>, left: readonly TakenBack[]): Date | null => {
  const pressed = latest(call.sentAt, call.createdAt, call.pressedAgainAt)
  const went = left.filter((one) => one.comingAt.getTime() - pressed <= SHIFT_MS).map((one) => one.endedAt.getTime())
  return went.length === 0 ? null : new Date(Math.max(...went))
}

/**
 * The last sign of life: of the person who called, or of somebody who saw it, comes, or goes: who was there for an hour and leaves takes their own words with
 * them, and without this the call would be an old one in that second. A ring of the clock is none.
 */
const signOf = (call: HurtCall, comers: readonly Comer[]): number => latest(call.sentAt, call.createdAt, seenInTime(call), call.pressedAgainAt, call.leftAt, ...comers.flatMap((comer) => [comer.comingAt, comer.hereAt]))
/** The call is alive until half an hour after this: its last sign of life. While somebody is there (they wait for the ambulance) for a shift. */
export const lifeOf = (call: HurtCall, comers: readonly Comer[]): Date => new Date(signOf(call, comers) + (hurtNow(call, comers).here.length > 0 ? SHIFT_MS - LIFE_MS : 0))

/** Is it an old call at that moment: open, and no sign of life for half an hour? It never answers a press of then. */
export const isOldCall = (call: HurtCall, comers: readonly Comer[], at: Date): boolean => isOpenCall(call.status) && at.getTime() - lifeOf(call, comers).getTime() > LIFE_MS

/** Open, and no sign of life for longer than a shift: it rings nowhere any more, and nobody closed it. The safety people read it on their list. */
export const isForgotten = (call: HurtCall, comers: readonly Comer[], at: Date): boolean => isOpenCall(call.status) && at.getTime() - signOf(call, comers) > SHIFT_MS

/** When an end of a call ("Solved", "By mistake") was said, and which press the screen it was said on knew last. Absent or null: not known. */
export interface EndSaid {
  readonly at?: Date | null | undefined
  readonly sawPressAt?: Date | null | undefined
}
/**
 * Did the person call again after an end of the call was said, or before it without that screen knowing? Such an end speaks of before: it was kept on a
 * phone with no network, or the screen was a moment old. It ends nothing, or somebody lies there and nobody hears it any more.
 */
export const calledAgainSince = (call: Pick<HurtCall, 'pressedAgainAt'>, said: EndSaid): boolean =>
  call.pressedAgainAt !== null && [said.at, said.sawPressAt].some((time) => time != null && time.getTime() < call.pressedAgainAt!.getTime())

/**
 * Does a press of the person at that moment ring everybody again? Not the second tap of one press; but always when somebody said "I am here" before it.
 * A ring of the clock a moment before is no press: the call must know that they pressed, or a "Solved" of before would end it.
 */
export const pressRings = (call: HurtCall, comers: readonly Comer[], pressedAt: Date): boolean =>
  isOpenCall(call.status) &&
  (pressedAt.getTime() - latest(call.sentAt, call.pressedAgainAt) >= RING_GAP_MS || comers.some((comer) => (hereSince(call, comer)?.getTime() ?? Infinity) < pressedAt.getTime()))

/** Does an old call ring again beside the new one that a press of that moment makes? Its person may still lie there; after a shift it is silent. */
export const ringsBeside = (call: HurtCall, comers: readonly Comer[], at: Date): boolean =>
  isOldCall(call, comers, at) && at.getTime() - signOf(call, comers) <= SHIFT_MS && at.getTime() - latest(call.sentAt, call.rungAt) >= RING_GAP_MS

/**
 * Is it time to ring again: nobody is there, and two minutes since it rang and since somebody said that they come? Half an hour after the last
 * sign of life every ten minutes, for a shift.
 */
export const ringDue = (call: HurtCall, comers: readonly Comer[], now: Date): boolean =>
  isOpenCall(call.status) &&
  hurtNow(call, comers).here.length === 0 &&
  now.getTime() - signOf(call, comers) <= SHIFT_MS &&
  now.getTime() - latest(call.sentAt, call.createdAt, call.rungAt, ...comers.map((comer) => comer.comingAt)) >= (isOldCall(call, comers, now) ? RING_LATER_MS : RING_EVERY_MS)

/**
 * From this moment on whoever waits beside the person must read that nobody has come: two minutes after the first of those who come said so. Null:
 * nobody said it, or somebody is there. The first one counts, not the last: with each new "I am coming" the wait would begin anew. (The ring counts from
 * the last one: a helper who has only just said it needs no new ring.) `at`: any clock, in milliseconds.
 */
export const nobodyCameFrom = (comers: readonly { readonly at: number; readonly here: boolean }[]): number | null =>
  comers.length === 0 || comers.some((comer) => comer.here) ? null : Math.min(...comers.map((comer) => comer.at)) + RING_EVERY_MS

/** What whatever rings for it must know of an open call for a person hurt. */
export interface HurtNow {
  /** When it called last: the press, a press after it, or the moment a press kept with no network reached the office. Never a ring of the clock. */
  readonly calledAt: Date
  /** Who said that they come (also who is there), and who is with the person since it called last. Somebody there: quiet. */
  readonly coming: readonly string[]
  readonly here: readonly string[]
}
export const hurtNow = (call: HurtCall, comers: readonly Comer[]): HurtNow => ({
  calledAt: new Date(latest(call.sentAt, call.createdAt, call.pressedAgainAt)),
  coming: comers.map((comer) => comer.personId),
  here: comers.filter((comer) => hereSince(call, comer) !== null).map((comer) => comer.personId),
})

/** How an open call for a person hurt stands, as every screen says it: somebody comes, somebody has seen it, or nobody yet. */
export const hurtStatus = (call: Pick<HurtCall, 'status' | 'seenAt'>, comers: readonly Comer[]): CallStatus =>
  !isOpenCall(call.status) ? (call.status as CallStatus) : comers.length > 0 ? 'ON_THE_WAY' : call.seenAt !== null ? 'SEEN' : 'SENT'
