import { isAnyFloorAskCode } from '../baskets/signals'
import { isPerPersonCode, maybeShown, type ReaderLocale, type ToldPlace } from './place'
import { hereSince, RING_EVERY_MS, RING_LATER_MS, SHIFT_MS, type Comer } from './ring'
import { isOpenCall, type CallKind } from './rules'

/**
 * How a call for help rings on a phone that sleeps (apps/factory-api modules/production/calls/phone-ring). WHO hears it is never decided here:
 * that is calls/hearers. WHEN everybody must be called anew (a new press, nobody there after two minutes, "I cannot come") is never decided
 * here either: that is calls/ring, and each time it rings, the phones ring once. Here: how it rings while nobody comes at all, when it is
 * quiet, and what the lock screen says. Pure.
 *
 *   HURT   a person is hurt: at once, then again and again while nobody says that they come: every 10 seconds for ten minutes, then in
 *          the rhythm of the screens (calls/ring), at most a shift long; a new press begins anew. Whoever comes, it rings once more each time calls/ring rings
 *   ONCE   any other call for help: once; and once more when nobody came in its minutes
 *   QUIET  a question about a basket: it waits on the screen; it rings once only when nobody took it in its minutes
 *
 * The lock screen is read by whoever sees the phone: it says the kind of help and the place, never a name, a customer, a price, or a
 * word somebody typed. A place is said only when it is one of the factory's own (a department, a line, a station).
 */

export type RingKind = 'HURT' | 'ONCE' | 'QUIET'

export const ringKindOf = (code: string): RingKind => (isPerPersonCode(code) ? 'HURT' : isAnyFloorAskCode(code) ? 'QUIET' : 'ONCE')

const SECOND = 1_000

export const RING = Object.freeze({
  /** A person hurt, while nobody comes: quickly at first. After that as every screen rings (./ring.ts). */
  fastEveryMs: 10 * SECOND,
  fastForMs: 600 * SECOND,
  /** A call that is older than this when its alarm would ring the first time (the server got its keys only now) stays on the screens. */
  startsWithinMs: 600 * SECOND,
  /**
   * Nobody said "I am coming" for this long: whoever called is told what to do now, everybody who may answer is asked, the office's phones ring
   * at night too, and its open pages say it loudly.
   */
  unansweredMs: 30 * SECOND,
  /** How long the push service keeps a ring for a phone it does not reach now: a repeated one is soon replaced, a single one waits longer. */
  repeatedTtlSeconds: 120,
  singleTtlSeconds: 600,
  /** The clock that rings again wakes this often. */
  tickSeconds: 5,
})

/** What the alarm asks of a call. */
export interface RingCallFacts {
  readonly code: string
  readonly status: string
  /** When the person called last (calls/ring hurtNow): a new press rings everybody anew. */
  readonly pressedAt: Date
  readonly arrivedAt: Date
  readonly escalatedAt: Date | null
  /** When everybody was called anew the last time (calls/ring); null: never. */
  readonly rungAt: Date | null
  /** Who comes now: of a person hurt everybody who said so, and since when they are there as far as it counts (calls/ring hereSince); of every other call who took it. */
  readonly comers: readonly Pick<Comer, 'comingAt' | 'hereAt'>[]
  /** It gave way to a newer call of the same person. */
  readonly replaced: boolean
  /** No sign of life for a while (./ring.ts isOldCall): it rings less often. */
  readonly old: boolean
}

/** Why the phones are quiet: somebody comes, somebody is there, it is solved, it was taken back (perhaps by mistake), or a newer call stands in its place. */
export type Quiet = 'COMING' | 'HERE' | 'OVER' | 'TAKEN_BACK' | 'REPLACED'

export interface RingState {
  /** Null: nobody comes, so it rings. */
  readonly quiet: Quiet | null
  /** The newest word of somebody who comes or is there; null: nobody comes, or it is closed. */
  readonly since: Date | null
}

/** How a call stands for the phones. THE one place where the alarm reads the states of a call. */
export function ringState(call: Pick<RingCallFacts, 'status' | 'comers' | 'replaced'>): RingState {
  if (!isOpenCall(call.status)) return { quiet: call.replaced ? 'REPLACED' : call.status === 'CANCELLED' ? 'TAKEN_BACK' : 'OVER', since: null }
  if (call.comers.length === 0) return { quiet: null, since: null }
  const here = call.comers.flatMap((comer) => comer.hereAt?.getTime() ?? [])
  return here.length > 0 ? { quiet: 'HERE', since: new Date(Math.max(...here)) } : { quiet: 'COMING', since: new Date(Math.max(...call.comers.map((comer) => comer.comingAt.getTime()))) }
}

/**
 * A person hurt whom nobody answered for half a minute, or to whom somebody said that they come and was not there two minutes later: whoever was
 * asked first may have their phone in a drawer. Once it is so it stays so, whoever comes after that: the call never leaves a screen again. A
 * press kept with no network counts from when it reached the office, and "I am here" until the person calls again (./ring.ts).
 */
export function isUnanswered(call: { readonly sentAt: Date; readonly createdAt: Date; readonly pressedAgainAt: Date | null; readonly comers: readonly Pick<Comer, 'comingAt' | 'hereAt'>[] }, now: Date): boolean {
  const from = Math.max(call.sentAt.getTime(), call.createdAt.getTime())
  return now.getTime() - from >= RING.unansweredMs && !call.comers.some((comer) => comer.comingAt.getTime() - from < RING.unansweredMs && (hereSince(call, comer) ?? now).getTime() - comer.comingAt.getTime() < RING_EVERY_MS)
}

export interface AlarmFacts {
  readonly rounds: number
  readonly lastRoundAt: Date | null
  readonly nextRoundAt: Date | null
  /** It is quiet since then. (A ring while somebody is on the way: the moment of that ring.) */
  readonly endedAt: Date | null
}

/**
 * Does it ring at this moment? Read from what is true, never from what somebody asks: so the same moment asked twice is one ring, and one that
 * was missed is made up for by whoever looks next.
 */
export function ringsNow(call: RingCallFacts, alarm: AlarmFacts | null, now: Date): boolean {
  if (!isOpenCall(call.status)) return false
  const kind = ringKindOf(call.code)
  const last = alarm?.lastRoundAt ?? null
  const after = (at: Date | null) => at !== null && (last === null || last.getTime() < at.getTime())
  // Somebody is on the way: only when everybody is called anew, and never once somebody is there (the worker was down when it rang).
  if (call.comers.length > 0) return call.comers.every((comer) => comer.hereAt === null) && after(call.rungAt)
  // Nobody came in its minutes: once more. (A person hurt has a rhythm of its own.)
  if (kind !== 'HURT' && after(call.escalatedAt)) return true
  if (kind === 'QUIET') return alarm !== null && alarm.endedAt !== null
  // Never yet. (One that is old by now stays on the screens: the alarm is of this moment.)
  if (last === null) return now.getTime() - call.arrivedAt.getTime() <= RING.startsWithinMs
  // It was quiet and must ring again, or it was pressed again, or its next ring is due.
  return alarm!.endedAt !== null || after(call.pressedAt) || (alarm!.nextRoundAt !== null && alarm!.nextRoundAt.getTime() <= now.getTime())
}

/**
 * Must the phones be told now, without a sound, that they may be quiet? Once for each new thing: that somebody comes, that somebody is there,
 * that it is over. Who comes besides the first one is not told; after a new ring it is.
 */
export function tellsQuiet(state: RingState, alarm: AlarmFacts | null): boolean {
  if (state.quiet === null || alarm === null || alarm.rounds === 0) return false
  // It rang because nobody came, so any word of somebody is news (never by comparing times: two servers' clocks differ a little).
  if (alarm.endedAt === null) return true
  // It rang once more while somebody was on the way, so what the phones say is that somebody is hurt.
  const rangSince = alarm.lastRoundAt !== null && alarm.lastRoundAt.getTime() >= alarm.endedAt.getTime()
  if (state.since === null) return rangSince
  return state.since.getTime() > alarm.endedAt.getTime() && (state.quiet === 'HERE' || rangSince)
}

/**
 * When a call that rang now rings again; null: never by itself. Half a beat of the clock early: it looks every 5 seconds, and a ring takes a
 * moment, so a ring that is due in exactly 10 seconds would be missed by a hair each time and come after 15. After the first minutes phones and
 * screens have one rhythm (./ring.ts), and one end: a shift after the person called last the office's list alone has it. A phone that rings all
 * night for a call somebody forgot to close is switched off for ever.
 */
export function nextRingAt(kind: RingKind, startedAt: Date, call: Pick<RingCallFacts, 'pressedAt' | 'old'>, now: Date): Date | null {
  if (kind !== 'HURT') return null
  const since = now.getTime() - startedAt.getTime()
  const every = since < RING.fastForMs ? RING.fastEveryMs : call.old ? RING_LATER_MS : RING_EVERY_MS
  const next = now.getTime() + every - (RING.tickSeconds * SECOND) / 2
  return next - call.pressedAt.getTime() <= SHIFT_MS ? new Date(next) : null
}

/**
 * A round that reached no phone at all (the push service is down, or nothing went out) is no ring: it goes again after 5 seconds, then 10, then every 20,
 * never only at the next round of its rhythm. Null: it is over (a shift after the person called last; ten minutes for every other kind), or this
 * kind makes no sound. `before`: the round before this one reached nobody either, and how long ago it was; null: it did reach somebody, or there was none.
 */
export function lostRingAgainAt(kind: RingKind, call: Pick<RingCallFacts, 'pressedAt' | 'arrivedAt'>, before: { readonly msAgo: number } | null, now: Date): Date | null {
  if (kind === 'QUIET') return null
  const wait = before === null ? 5 : before.msAgo <= 7.5 * SECOND ? 10 : 20
  // Half a beat of the clock early, as every ring.
  const next = now.getTime() + wait * SECOND - (RING.tickSeconds * SECOND) / 2
  const until = kind === 'HURT' ? call.pressedAt.getTime() + SHIFT_MS : call.arrivedAt.getTime() + RING.startsWithinMs
  return next <= until ? new Date(next) : null
}

export const ttlOf = (kind: RingKind): number => (kind === 'HURT' ? RING.repeatedTtlSeconds : RING.singleTtlSeconds)

// ---- what the lock screen says ------------------------------------------------------------------------------------------------------------

/** RING: come. The others make no sound: somebody comes, somebody is there, it is solved, it was taken back. A call that gave way to another one of the same person says nothing: that one speaks. */
export type RingSays = 'RING' | Exclude<Quiet, 'REPLACED'>

interface Words {
  readonly hurt: string
  readonly kinds: Readonly<Record<CallKind, string>>
  readonly question: string
  readonly nobodyCame: string
  readonly nobodyThere: string
  readonly coming: string
  readonly here: string
  readonly over: string
  readonly takenBack: string
  readonly placeUnknown: string
  readonly test: { readonly title: string; readonly body: string }
}

const WORDS: Readonly<Record<ReaderLocale, Words>> = Object.freeze({
  en: {
    hurt: 'Someone is hurt',
    kinds: { MACHINE: 'A machine needs you', MATERIAL: 'Material is missing', QUALITY: 'A quality question', SUPERVISOR: 'A team leader is needed', MAINTENANCE: 'A repair is needed', OTHER: 'Someone needs help' },
    question: 'A question waits for you',
    nobodyCame: 'Nobody came yet',
    nobodyThere: 'Nobody is there yet',
    coming: 'Someone is coming',
    here: 'Someone is there',
    over: 'It is over',
    takenBack: 'The call was taken back',
    placeUnknown: 'Open to see where',
    test: { title: 'This phone rings', body: 'It will ring like this when somebody needs help.' },
  },
  it: {
    hurt: 'Qualcuno si è fatto male',
    kinds: { MACHINE: 'Una macchina ha bisogno di te', MATERIAL: 'Manca del materiale', QUALITY: 'Una domanda sulla qualità', SUPERVISOR: 'Serve un caposquadra', MAINTENANCE: 'Serve una riparazione', OTHER: 'Qualcuno ha bisogno di aiuto' },
    question: 'Una domanda ti aspetta',
    nobodyCame: 'Non è ancora venuto nessuno',
    nobodyThere: 'Non c’è ancora nessuno',
    coming: 'Qualcuno sta arrivando',
    here: 'C’è già qualcuno',
    over: 'È finito',
    takenBack: 'La chiamata è stata ritirata',
    placeUnknown: 'Apri per vedere dove',
    test: { title: 'Questo telefono suona', body: 'Suonerà così quando qualcuno ha bisogno di aiuto.' },
  },
  // Draft words: a native reader checks them.
  ur: {
    hurt: 'کوئی زخمی ہے',
    kinds: { MACHINE: 'مشین کو آپ کی ضرورت ہے', MATERIAL: 'سامان کم ہے', QUALITY: 'کوالٹی کا سوال ہے', SUPERVISOR: 'ٹیم لیڈر کی ضرورت ہے', MAINTENANCE: 'مرمت کی ضرورت ہے', OTHER: 'کسی کو مدد چاہیے' },
    question: 'ایک سوال آپ کا انتظار کر رہا ہے',
    nobodyCame: 'ابھی تک کوئی نہیں آیا',
    nobodyThere: 'وہاں ابھی کوئی نہیں ہے',
    coming: 'کوئی آ رہا ہے',
    here: 'وہاں کوئی پہنچ گیا ہے',
    over: 'معاملہ ختم ہو گیا',
    takenBack: 'کال واپس لے لی گئی',
    placeUnknown: 'جگہ دیکھنے کے لیے کھولیں',
    test: { title: 'یہ فون بجتا ہے', body: 'جب کسی کو مدد چاہیے ہو گی تو یہ ایسے ہی بجے گا۔' },
  },
})

export interface RingFacts {
  readonly code: string
  readonly kind: CallKind
  readonly says: RingSays
  /** Nobody came in its minutes. */
  readonly escalated: boolean
  /** Somebody said that they come, and nobody is there. */
  readonly nobodyThere: boolean
  /** One of the factory's own places in the reader's language (lockPlaceOf); null: not known, or not to be said here. */
  readonly place: string | null
}

export interface LockWords {
  readonly title: string
  readonly body: string
}

const TITLE_MAX = 120
/** What the page's worker shows of a push (sw/push.ts): two places stand there whole. */
const BODY_MAX = 480
const clip = (text: string, max: number = TITLE_MAX): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

export function lockWordsOf(facts: RingFacts, locale: ReaderLocale): LockWords {
  const words = WORDS[locale]
  const what = ringKindOf(facts.code) === 'HURT' ? words.hurt : ringKindOf(facts.code) === 'QUIET' ? words.question : words.kinds[facts.kind]
  const where = facts.place ?? words.placeUnknown
  // A place of two lines: what is said after it has a line of its own too.
  const then = where.includes('\n') ? '\n' : ' · '
  if (facts.says !== 'RING') return { title: clip({ COMING: words.coming, HERE: words.here, OVER: words.over, TAKEN_BACK: words.takenBack }[facts.says]), body: clip(facts.place === null ? what : `${what} · ${facts.place}`, BODY_MAX) }
  return { title: clip(what), body: clip(facts.nobodyThere ? `${where}${then}${words.nobodyThere}` : facts.escalated ? `${where}${then}${words.nobodyCame}` : where, BODY_MAX) }
}

/** The office's phones: somebody pressed for help and the call could not go out. It says no name; the bell inside does. */
export const notSentWordsOf = (locale: 'en' | 'it'): LockWords => (locale === 'it' ? { title: 'Una chiamata di aiuto non è partita', body: 'Apri per vedere chi ha chiamato.' } : { title: 'A call for help did not go out', body: 'Open to see who called.' })

export const testWordsOf = (locale: ReaderLocale): LockWords => WORDS[locale].test

/**
 * The place a lock screen may say. The place of a call can be words that somebody typed, and a basket's name leads to a customer: so only a
 * place the factory itself has (`known`: its departments, lines and stations in every language) is said, never anything else. Who called for a
 * person hurt may be in another place since (`maybe`): both are said, the second one on a line of its own; it alone while the place is not known.
 */
export function lockPlaceOf(told: ToldPlace, name: string | null, known: readonly string[], maybe: { readonly place: string | null; readonly locale: ReaderLocale } | null = null): string | null {
  const plain = (text: string) => text.trim().toLocaleLowerCase('en')
  const ours = (place: string | null | undefined): string | null => (place != null && known.some((one) => plain(one) === plain(place)) ? place : null)
  const first = told === 'STATION' ? name : told === 'NEAR' ? ours(name) : null
  const second = maybe ? maybeShown(ours(maybe.place), maybe.locale) : null
  return first !== null && second !== null ? `${first}\n${second}` : (first ?? second)
}

// ---- when the office is left alone --------------------------------------------------------------------------------------------------------

/**
 * A person of the office has no shift in the app, so their phone is quiet at night and on days off: outside the hours the company keeps for
 * the day in its calendar (`hours`: from its first shift to the end of its last one), or, when it keeps none, outside these hours of its own
 * clock; and on a day it does not work. (The floor's phones ring only in their person's shift.)
 */
export const OFFICE_HOURS = Object.freeze({ from: 7, to: 20 })

/**
 * The hours of the office on a day, from the shifts that the company's calendar keeps for it: the start of the first to the end of the last. A
 * shift that runs over midnight is the floor's, never the office's. Null: it keeps none.
 */
export function officeHoursOf(shifts: readonly { readonly start: Date; readonly end: Date }[], dayEnd: Date): { readonly start: Date; readonly end: Date } | null {
  const own = shifts.filter((shift) => shift.end.getTime() <= dayEnd.getTime())
  if (own.length === 0) return null
  return { start: new Date(Math.min(...own.map((shift) => shift.start.getTime()))), end: new Date(Math.max(...own.map((shift) => shift.end.getTime()))) }
}

export function officeIsQuiet(now: Date, timeZone: string, worksToday: boolean, hours: { readonly start: Date; readonly end: Date } | null = null): boolean {
  if (hours) return now.getTime() < hours.start.getTime() || now.getTime() >= hours.end.getTime()
  if (!worksToday) return true
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now))
  return hour < OFFICE_HOURS.from || hour >= OFFICE_HOURS.to
}

// ---- what really happened -----------------------------------------------------------------------------------------------------------------

/** What became of a ring, as its caller and the office may read it: phones of the floor, and devices of the office, each for itself. */
export interface RangFacts {
  /** The phones of the floor that this call was sent to and the push service took. That proves nothing yet: one may lie in a drawer. */
  readonly sent: number
  /** Of them, those that said themselves that they showed it. */
  readonly shown: number
  /** The devices of the office that said that they showed it: a phone, or a computer in a room that may be empty. */
  readonly office: number
  /** Nobody could be told: no phone of the floor took it, and no device of the office showed it; or the last round reached nobody, whatever was before. */
  readonly nobody: boolean
}

/** One phone or device of a ring. `phoneAlarmId`: null for a device of the office. */
export interface RingRow {
  readonly phoneAlarmId: string | null
  readonly lastSentAt: Date | null
  readonly shownAt: Date | null
  /** What became of the last ring on it. */
  readonly outcome?: 'SENT' | 'FAILED' | 'GONE'
}

/** The last round reached nobody: no push service took it for any phone. */
export const reachedNobody = (rings: readonly Pick<RingRow, 'outcome'>[]): boolean => rings.length > 0 && rings.every((ring) => ring.outcome === 'FAILED' || ring.outcome === 'GONE')

export const rangOf = (rings: readonly RingRow[]): RangFacts => {
  const floor = rings.filter((ring) => ring.phoneAlarmId !== null)
  const sent = floor.filter((ring) => ring.lastSentAt !== null || ring.shownAt !== null).length
  const office = rings.filter((ring) => ring.phoneAlarmId === null && ring.shownAt !== null).length
  return { sent, shown: floor.filter((ring) => ring.shownAt !== null).length, office, nobody: (sent === 0 && office === 0) || reachedNobody(rings) }
}

// ---- can this phone ring ------------------------------------------------------------------------------------------------------------------

/** The states a phone tells of itself when its alarm is not on. */
export const PHONE_TELLS = ['OFF', 'BLOCKED', 'NEEDS_HOME_SCREEN', 'NOT_SUPPORTED'] as const
export type PhoneTells = (typeof PHONE_TELLS)[number]

/**
 * What the office reads of a phone: READY (its alarm is on and the phone itself said that it showed a ring), or why it is not:
 *   NEVER        its person never opened the step          OFF, BLOCKED, NEEDS_HOME_SCREEN, NOT_SUPPORTED   as the phone told
 *   LOST         the push service does not know it any more UNPROVEN     on, but the phone never said that it showed a ring
 *   NOT_REACHED  on, but the push service refused the last ring, or did not answer
 *   NOT_SHOWN    on, the push service took the last ring, and the phone did not say within a minute that it showed it
 *   NOT_SEEN     on, but nobody opened the page on it for three days
 *   NEW_KEY      on, but the server has another push key since: it rings again by itself once its page was opened
 */
export const PHONE_READINESS = ['READY', 'NEVER', ...PHONE_TELLS, 'LOST', 'UNPROVEN', 'NOT_REACHED', 'NOT_SHOWN', 'NOT_SEEN', 'NEW_KEY'] as const
export type PhoneReadiness = (typeof PHONE_READINESS)[number]

export interface PhoneAlarmFacts {
  readonly state: 'ON' | 'LOST' | PhoneTells
  readonly workerId: string
  readonly lastSentAt: Date | null
  readonly lastFailedAt: Date | null
  readonly lastShownAt: Date | null
  readonly keyPrint: string | null
}

/** A phone whose page nobody opened for so long may lie in a drawer. */
export const NOT_SEEN_MS = 3 * 24 * 60 * 60 * SECOND

/** A phone that got a ring says so in a second or two; after this it did not get it. */
export const SHOWN_WITHIN_MS = 60 * SECOND

/** `personId`: whose phone it is now (an alarm of the person before is none); `lastSeenAt`: its last request; `keyPrint`: of the server's push key now (null: it has none). */
export function phoneReadiness(alarm: PhoneAlarmFacts | null, personId: string, lastSeenAt: Date | null, now: Date, keyPrint: string | null): PhoneReadiness {
  if (alarm === null || alarm.workerId !== personId) return 'NEVER'
  if (alarm.state !== 'ON') return alarm.state
  if (keyPrint !== null && alarm.keyPrint !== keyPrint) return 'NEW_KEY'
  const good = Math.max(alarm.lastSentAt?.getTime() ?? 0, alarm.lastShownAt?.getTime() ?? 0)
  if (alarm.lastFailedAt !== null && alarm.lastFailedAt.getTime() > good) return 'NOT_REACHED'
  // The phone was off or had no network, or its settings hide the notices of the page.
  if (alarm.lastSentAt !== null && alarm.lastSentAt.getTime() > (alarm.lastShownAt?.getTime() ?? 0) + SHOWN_WITHIN_MS && now.getTime() - alarm.lastSentAt.getTime() > SHOWN_WITHIN_MS) return 'NOT_SHOWN'
  if (alarm.lastShownAt === null) return 'UNPROVEN'
  return lastSeenAt !== null && now.getTime() - lastSeenAt.getTime() > NOT_SEEN_MS ? 'NOT_SEEN' : 'READY'
}
