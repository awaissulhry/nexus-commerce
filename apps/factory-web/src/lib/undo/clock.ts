/**
 * The seconds of the message with "Undo". They stop while a person is at it, the mouse over it or the keyboard in it, and go on after. Never longer than
 * the server waits. Pure: the times are given.
 */
export interface UndoClock {
  /** What is left, counted when it last stood. */
  readonly left: number
  /** Since when it goes; null: it stands. */
  readonly since: number | null
  /** It ends then, whoever is at it. */
  readonly last: number
}

/** The server waits a minute at most, counted from the act: less three seconds for the way of the last press. */
export const ALL_MS = 57_000

/** A message that stands longer by itself (its server has a rule of its own for it) never stands longer than that. */
export const starts = (ms: number, now: number): UndoClock => ({ left: ms, since: now, last: now + Math.max(ms, ALL_MS) })
export const stands = (clock: UndoClock, now: number): UndoClock => (clock.since === null ? clock : { ...clock, left: Math.max(0, clock.left - (now - clock.since)), since: null })
export const goesOn = (clock: UndoClock, now: number): UndoClock => (clock.since === null ? { ...clock, since: now } : clock)
/** Seconds that went while the server was asked, given back when it said that it waits. */
export const givesBack = (clock: UndoClock, ms: number): UndoClock => ({ ...clock, left: clock.left + ms })
/** How long until it is over: its own seconds while it goes, else its last moment. */
export const endsIn = (clock: UndoClock, now: number): number => Math.max(0, Math.min(clock.last - now, clock.since === null ? Number.POSITIVE_INFINITY : clock.left - (now - clock.since)))
