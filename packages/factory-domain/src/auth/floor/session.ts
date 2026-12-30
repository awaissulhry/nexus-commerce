import { saidAlways, inWords, DomainError, type Issue } from '../../core/errors'
import { BUSINESS_TIME_ZONE, businessDate } from '../../core/time'

/**
 * How long a floor session lives (plan A1 §3.10 "Floor"; feature PLT-060: shared tablets sign out, so work books to
 * the right person). One operator per device; a session ends at the first of:
 *
 *   idle        (a shared device; a person's own phone below) no request for `idleMinutes` (a site setting, 10 by default) and one idle step more (the slack, below);
 *               the idle end slides forward with use, at most every half step (bookkeeping, like office sessions),
 *               never past the shift end;
 *   shift end   the first of the site's shift ends (`HH:MM`, the site's time zone) at least 30 minutes after sign-in,
 *               so signing in just before a change of shift lasts the next shift; never more than 12 hours;
 *   own phone   a phone that only one person may use keeps them signed in until the shift end (12 hours at most): nobody else can sign in
 *               on it, so nothing books to the wrong person. They can switch that off on the phone; then it is as any other device;
 *   an end      sign-out, switch of operator, a revoked device or badge, a deactivated worker, a PIN reset.
 * Pure: the settings and the time come in.
 */

export const FLOOR_SESSION = Object.freeze({
  defaultIdleMinutes: 10,
  minIdleMinutes: 1,
  maxIdleMinutes: 120,
  /** The longest session, also when the site names no shift ends. */
  maxMs: 12 * 60 * 60_000,
  /** A shift end closer than this to the sign-in is skipped (the person works the next shift). */
  shiftEndGraceMs: 30 * 60_000,
  /** The device's last contact is written at most this often; also the longest idle step (`idleStepMs`). */
  slideEveryMs: 60_000,
  /** Most shift ends a site may list. */
  maxShiftEnds: 12,
})

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

/** The site's floor settings as stored (FloorSettings), or the defaults when a site has none. */
export interface FloorTiming {
  readonly idleMinutes: number
  /** `HH:MM` in the site's time zone. */
  readonly shiftEnds: readonly string[]
  readonly timeZone: string
}

export const defaultTiming = (timeZone: string = BUSINESS_TIME_ZONE): FloorTiming => ({ idleMinutes: FLOOR_SESSION.defaultIdleMinutes, shiftEnds: [], timeZone })

/** What decides how long a device keeps its person signed in. */
export interface SignInDevice {
  readonly mode: string
  readonly personalWorkerId: string | null
  /** The person's own switch on their phone. */
  readonly staySignedIn: boolean
}

/** One person's own phone that keeps them signed in until the shift ends. */
export const staysSignedIn = (device: SignInDevice): boolean => device.mode === 'PHONE' && device.personalWorkerId !== null && device.staySignedIn

/** The minutes without a touch after which this device signs its person out: the site's, or the longest session on an own phone. */
export const idleMinutesOn = (device: SignInDevice, siteMinutes: number): number => (staysSignedIn(device) ? FLOOR_SESSION.maxMs / 60_000 : siteMinutes)

/** What is wrong with a site's floor settings (paths name the body fields). */
export function timingProblems(settings: { readonly idleMinutes: number; readonly shiftEnds: readonly string[] }): Issue[] {
  const issues: Issue[] = []
  const { minIdleMinutes, maxIdleMinutes, maxShiftEnds } = FLOOR_SESSION
  if (!Number.isInteger(settings.idleMinutes) || settings.idleMinutes < minIdleMinutes || settings.idleMinutes > maxIdleMinutes) {
    issues.push({ path: 'idleMinutes', ...inWords(`Expected a whole number of minutes from ${minIdleMinutes} to ${maxIdleMinutes}.`, `Serve un numero intero di minuti da ${minIdleMinutes} a ${maxIdleMinutes}.`) })
  }
  if (settings.shiftEnds.length > maxShiftEnds) issues.push({ path: 'shiftEnds', ...inWords(`At most ${maxShiftEnds} shift ends.`, `Al massimo ${maxShiftEnds} fine turno.`) })
  settings.shiftEnds.forEach((end, index) => {
    if (!HHMM.test(end)) issues.push({ path: `shiftEnds/${index}`, ...inWords('Expected a time of day, HH:MM.', 'Serve un orario, HH:MM.') })
  })
  if (new Set(settings.shiftEnds).size !== settings.shiftEnds.length) issues.push({ path: 'shiftEnds', ...inWords('A time is listed twice.', 'Un orario è scritto due volte.') })
  return issues
}

/** Shift ends sorted, once each (what is stored). */
export const normalizeShiftEnds = (ends: readonly string[]): string[] => [...new Set(ends)].sort()

const formatters = new Map<string, Intl.DateTimeFormat>()
function offsetMs(instant: number, timeZone: string): number {
  let format = formatters.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formatters.set(timeZone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((part) => [part.type, Number.parseInt(part.value, 10)]))
  const wall = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!)
  return wall - (instant - (((instant % 1000) + 1000) % 1000))
}

/** The instant a wall-clock time of a calendar day falls on in a time zone (a time skipped by a clock change moves on). */
export function zonedInstant(date: string, time: string, timeZone: string): Date {
  const match = HHMM.exec(time)
  if (!match) throw new RangeError(`not a time of day: ${time}`)
  const [year, month, day] = date.split('-').map((part) => Number.parseInt(part, 10)) as [number, number, number]
  const wall = Date.UTC(year, month - 1, day, Number(match[1]), Number(match[2]))
  let instant = wall - offsetMs(wall, timeZone)
  const second = wall - offsetMs(instant, timeZone)
  if (second !== instant) instant = second
  return new Date(instant)
}

/** When a session started at `startedAt` ends at the latest (its shift end, or the 12-hour cap). */
export function sessionEndsAt(startedAt: Date, timing: Pick<FloorTiming, 'shiftEnds' | 'timeZone'>): Date {
  const cap = startedAt.getTime() + FLOOR_SESSION.maxMs
  const earliest = startedAt.getTime() + FLOOR_SESSION.shiftEndGraceMs
  let best = cap
  const ends = timing.shiftEnds.filter((end) => HHMM.test(end))
  if (ends.length > 0) {
    const today = businessDate(startedAt, timing.timeZone)
    const days = [today, businessDate(new Date(startedAt.getTime() + 24 * 60 * 60_000), timing.timeZone)]
    for (const day of days) {
      for (const end of ends) {
        const at = zonedInstant(day, end, timing.timeZone).getTime()
        if (at >= earliest && at < best) best = at
      }
    }
  }
  return new Date(best)
}

/**
 * Fix round 21 Dec (FR-8, R3 #10): the idle step of a site — min(60 s, idle / 4); 15 s for 1 minute, 60 s from 4 minutes.
 *
 * The tablet's screen signs out `idleMinutes` after its last touch (apps/factory-web floor/model.ts `idleWarnAfterMs` + the
 * 30-second countdown). The server sees requests, not touches, so three numbers tie the two together:
 *   the slack        the idle end is the last move + `idleMinutes` + ONE step (`idleEndAt`);
 *   the slide        a request moves the idle end when HALF a step passed since the last move (`idleSlideEveryMs`);
 *   the heartbeat    a touched screen asks GET /floor/me when HALF a step passed since it last asked (the floor app).
 * Half + half = the slack, so the server's end always falls after the screen's own sign-out: it never ends a session the
 * screen still holds.
 *
 * The screen is the guard, the server a backstop. Every floor request moves the end, a person's or not: the open pages re-read
 * every 20–60 s, the live stream and the queue re-read too. So while a floor page is open the server never ends the session by
 * itself; only the screen's own sign-out does. The end comes at most idle + one step after the last request only once the page
 * is closed or frozen and sends nothing. A reload resumes the last person (GET /floor/me moves the end again), and a failed
 * sign-out leaves the session up to idle + one step. Letting only requests a person caused move the end is its own task.
 */
export function idleStepMs(idleMinutes: number): number {
  return Math.min(FLOOR_SESSION.slideEveryMs, (idleMinutes * 60_000) / 4)
}

/** FR-8: how long after the last move a request moves the idle end again (half a step; see `idleStepMs`). */
export const idleSlideEveryMs = (idleMinutes: number): number => idleStepMs(idleMinutes) / 2

/**
 * The idle end after a request at `now`: `idleMinutes` and one idle step later (FR-8: the slack, see `idleStepMs`), never
 * after the session's end. Every writer of a floor session's idle end takes it from here: a sign-in, the authenticator's
 * slide (and the crew's, which follows it), a crew arrival.
 */
export function idleEndAt(now: Date, idleMinutes: number, endsAt: Date): Date {
  return new Date(Math.min(now.getTime() + idleMinutes * 60_000 + idleStepMs(idleMinutes), endsAt.getTime()))
}

/**
 * The authenticator's slide (FR-8): the new idle end for a request at `now`, or null when the end stays. It moves when half a
 * step passed since the last move — or, FR-8b (review R3), when the move would put the end at least half a step later. With the
 * same minutes the second adds nothing (every writer stores `lastSeenAt` with `idleEndAt` of it, so the end would move on by
 * the time since the last move, or not at all at the shift end). After the office RAISED the site's minutes it moves the end at
 * once: the stored end still has the old minutes and their shorter step, and the new, longer half step must not keep it there
 * while the screen (which keeps the old minutes until the next sign-in) is touched. Lowered minutes move it as before.
 */
export function idleSlide(
  session: { readonly lastSeenAt: Date; readonly idleExpiresAt: Date; readonly endsAt: Date },
  now: Date,
  idleMinutes: number,
): Date | null {
  const half = idleSlideEveryMs(idleMinutes)
  const next = idleEndAt(now, idleMinutes, session.endsAt)
  const sinceMove = now.getTime() - session.lastSeenAt.getTime()
  return sinceMove >= half || next.getTime() - session.idleExpiresAt.getTime() >= half ? next : null
}

/**
 * FR-8 (R3 F4): the issue a floor request's 401 carries when its session ran out by idle time — the floor screen then says
 * the idle words ("signed out after a time without use"), not "shift end, or the office". The API's own words are for logs.
 */
export const FLOOR_IDLE_ISSUE = 'session/IDLE'
const IDLE_WORDS = saidAlways('Your sign-in ended after a time without use. Sign in again.', 'Il tuo accesso è finito dopo un po’ di tempo senza uso. Entra di nuovo.')

/** FR-8: the 401 of a request whose floor session ran out by idle time (the authenticator throws it). */
export const floorIdleEnded = (): DomainError => new DomainError('unauthenticated', IDLE_WORDS, [{ path: FLOOR_IDLE_ISSUE, message: IDLE_WORDS }])

/** The issue of a 403 on an own phone: this act passes a stop, so the PIN comes first; the app asks it and sends the act again. */
export const OWN_PHONE_PIN_ISSUE = 'phone/PIN'

export type FloorSessionState = 'live' | 'ended' | 'idle' | 'shift_end'

/** Where a session stands at `now`. */
export function sessionState(
  session: { readonly endedAt: Date | null; readonly idleExpiresAt: Date; readonly endsAt: Date },
  now: Date,
): FloorSessionState {
  if (session.endedAt !== null) return 'ended'
  if (session.endsAt.getTime() <= now.getTime()) return 'shift_end'
  if (session.idleExpiresAt.getTime() <= now.getTime()) return 'idle'
  return 'live'
}
