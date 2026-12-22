import { isAnyFloorAskCode } from '../baskets/signals'
import { isPerPersonCode, type ReaderLocale, type ToldPlace } from './place'
import { isOpenCall, type CallKind } from './rules'

/**
 * How a call for help rings on a phone that sleeps (apps/factory-api modules/production/calls/phone-ring). WHO hears it is never decided here:
 * that is calls/hearers. Here: does it ring, how often, until when, and what the lock screen says. Pure.
 *
 *   HURT   a person is hurt: at once, then again and again until somebody says that they come (every 10 seconds for two minutes, then every
 *          half minute, ten minutes in all); and again when nobody is there two minutes after that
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
  /** A person hurt: first quickly, then slower, then no more (whoever is not reached in this time needs a call of another kind). */
  fastEveryMs: 10 * SECOND,
  fastForMs: 120 * SECOND,
  slowEveryMs: 30 * SECOND,
  forMs: 600 * SECOND,
  /** "I am coming" keeps the call of a person hurt quiet this long. */
  comingForMs: 120 * SECOND,
  /** Nobody said "I am coming" for this long: whoever called is told what to do now, and the open pages of the office say it loudly. */
  unansweredMs: 30 * SECOND,
  /** How long the push service keeps a ring for a phone it does not reach now: a repeated one is soon replaced, a single one waits longer. */
  repeatedTtlSeconds: 60,
  singleTtlSeconds: 600,
  /** The clock that rings again wakes this often. */
  tickSeconds: 5,
})

/** What the alarm asks of a call. */
export interface RingCallFacts {
  readonly code: string
  readonly status: string
  /** When it was pressed the last time: a new press rings everybody anew. */
  readonly pressedAt: Date
  /** When somebody last said "I am coming"; null: nobody does. */
  readonly comingAt: Date | null
}

export interface MustRing {
  /** Somebody must still be fetched, so it rings. */
  readonly now: boolean
  /** It is quiet, but only until then: somebody said that they come, and nobody has said that they are there. */
  readonly wakesAt: Date | null
  /** Somebody said that they come, that is long ago, and nobody is there. */
  readonly nobodyThere: boolean
}

/**
 * Must this call ring now? THE one place where the alarm reads the states of a call; who asks is told nothing else of them.
 *
 *   waiting              it rings
 *   somebody comes       it is quiet. A person hurt only for two minutes: whoever said it may never arrive (another building, an empty
 *                        battery), so without a word that somebody is there or that it is solved, it rings everybody again
 *   solved, taken back   it is over
 */
export function mustRing(call: RingCallFacts, now: Date): MustRing {
  if (!isOpenCall(call.status)) return { now: false, wakesAt: null, nobodyThere: false }
  if (call.status !== 'ON_THE_WAY' || call.comingAt === null) return { now: true, wakesAt: null, nobodyThere: false }
  if (ringKindOf(call.code) !== 'HURT') return { now: false, wakesAt: null, nobodyThere: false }
  const wakesAt = new Date(call.comingAt.getTime() + RING.comingForMs)
  return wakesAt.getTime() <= now.getTime() ? { now: true, wakesAt: null, nobodyThere: true } : { now: false, wakesAt, nobodyThere: false }
}

export interface AlarmFacts {
  readonly rounds: number
  readonly lastRoundAt: Date | null
  readonly nextRoundAt: Date | null
  /** It is quiet since then. */
  readonly endedAt: Date | null
}

/**
 * Does it ring at this moment, for a call that must ring? Read from what is true, never from what somebody asks: so the same moment asked
 * twice is one ring, and one that was missed is made up for by whoever looks next.
 */
export function ringsNow(call: { readonly code: string; readonly pressedAt: Date; readonly arrivedAt: Date; readonly escalatedAt: Date | null }, alarm: AlarmFacts | null, now: Date): boolean {
  const kind = ringKindOf(call.code)
  const last = alarm?.lastRoundAt ?? null
  // Nobody came in its minutes: once more, whatever its kind.
  if (call.escalatedAt !== null && (last === null || last.getTime() < call.escalatedAt.getTime())) return true
  if (kind === 'QUIET') return alarm !== null && alarm.endedAt !== null
  // Never yet. (One that is old by now stays on the screens: the alarm is of this moment.)
  if (last === null) return now.getTime() - call.arrivedAt.getTime() <= RING.forMs
  // It was quiet and must ring again, or it was pressed again, or its next ring is due.
  return alarm!.endedAt !== null || last.getTime() < call.pressedAt.getTime() || (alarm!.nextRoundAt !== null && alarm!.nextRoundAt.getTime() <= now.getTime())
}

/**
 * When a call that rang now rings again; null: never by itself. Half a beat of the clock early: it looks every 5 seconds, and a ring takes a
 * moment, so a ring that is due in exactly 10 seconds would be missed by a hair each time and come after 15.
 */
export function nextRingAt(kind: RingKind, startedAt: Date, now: Date): Date | null {
  if (kind !== 'HURT') return null
  const since = now.getTime() - startedAt.getTime()
  const next = now.getTime() + (since < RING.fastForMs ? RING.fastEveryMs : RING.slowEveryMs) - (RING.tickSeconds * SECOND) / 2
  return next - startedAt.getTime() > RING.forMs ? null : new Date(next)
}

export const ttlOf = (kind: RingKind): number => (kind === 'HURT' ? RING.repeatedTtlSeconds : RING.singleTtlSeconds)

// ---- what the lock screen says ------------------------------------------------------------------------------------------------------------

/** RING: come. COMING: somebody comes, no sound. OVER: it is solved or was taken back, no sound. */
export type RingSays = 'RING' | 'COMING' | 'OVER'

interface Words {
  readonly hurt: string
  readonly kinds: Readonly<Record<CallKind, string>>
  readonly question: string
  readonly nobodyCame: string
  readonly nobodyThere: string
  readonly coming: string
  readonly over: string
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
    over: 'It is over',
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
    over: 'È finito',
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
    over: 'معاملہ ختم ہو گیا',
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

const LOCK_MAX = 120
const clip = (text: string): string => (text.length <= LOCK_MAX ? text : `${text.slice(0, LOCK_MAX - 1)}…`)

export function lockWordsOf(facts: RingFacts, locale: ReaderLocale): LockWords {
  const words = WORDS[locale]
  const what = ringKindOf(facts.code) === 'HURT' ? words.hurt : ringKindOf(facts.code) === 'QUIET' ? words.question : words.kinds[facts.kind]
  const where = facts.place ?? words.placeUnknown
  if (facts.says === 'COMING') return { title: clip(words.coming), body: clip(facts.place === null ? what : `${what} · ${facts.place}`) }
  if (facts.says === 'OVER') return { title: clip(words.over), body: clip(facts.place === null ? what : `${what} · ${facts.place}`) }
  return { title: clip(what), body: clip(facts.nobodyThere ? `${where} · ${words.nobodyThere}` : facts.escalated ? `${where} · ${words.nobodyCame}` : where) }
}

/** The office's phones: somebody pressed for help and the call could not go out. It says no name; the bell inside does. */
export const notSentWordsOf = (locale: 'en' | 'it'): LockWords => (locale === 'it' ? { title: 'Una chiamata di aiuto non è partita', body: 'Apri per vedere chi ha chiamato.' } : { title: 'A call for help did not go out', body: 'Open to see who called.' })

export const testWordsOf = (locale: ReaderLocale): LockWords => WORDS[locale].test

/**
 * The place a lock screen may say. The place of a call can be words that somebody typed, and a basket's name leads to a customer: so only a
 * place the factory itself has (`known`: its departments, lines and stations in every language) is said, never anything else.
 */
export function lockPlaceOf(told: ToldPlace, name: string | null, known: readonly string[]): string | null {
  if (name === null || (told !== 'STATION' && told !== 'NEAR')) return null
  if (told === 'STATION') return name
  const plain = (text: string) => text.trim().toLocaleLowerCase('en')
  return known.some((one) => plain(one) === plain(name)) ? name : null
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

/** What became of a ring, as its caller and the office may read it. */
export interface RangFacts {
  /** The phones that this call was sent to and the push service took. */
  readonly sent: number
  /** Of them, those that said themselves that they showed it. */
  readonly shown: number
  /** No phone could be told: none that rings, or none took it. */
  readonly nobody: boolean
}

export const rangOf = (rings: readonly { readonly lastSentAt: Date | null; readonly shownAt: Date | null }[]): RangFacts => {
  const sent = rings.filter((ring) => ring.lastSentAt !== null || ring.shownAt !== null).length
  return { sent, shown: rings.filter((ring) => ring.shownAt !== null).length, nobody: sent === 0 }
}

// ---- can this phone ring ------------------------------------------------------------------------------------------------------------------

/** The states a phone tells of itself when its alarm is not on. */
export const PHONE_TELLS = ['OFF', 'BLOCKED', 'NEEDS_HOME_SCREEN', 'NOT_SUPPORTED'] as const
export type PhoneTells = (typeof PHONE_TELLS)[number]

/**
 * What the office reads of a phone: READY (its alarm is on and the phone itself said that it showed a ring), or why it is not:
 *   NEVER        its person never opened the step          OFF, BLOCKED, NEEDS_HOME_SCREEN, NOT_SUPPORTED   as the phone told
 *   LOST         the push service does not know it any more UNPROVEN     on, but the phone never said that it showed a ring
 *   NOT_REACHED  on, but the last ring did not get through  NOT_SEEN   on, but nobody opened the page on it for three days
 */
export const PHONE_READINESS = ['READY', 'NEVER', ...PHONE_TELLS, 'LOST', 'UNPROVEN', 'NOT_REACHED', 'NOT_SEEN'] as const
export type PhoneReadiness = (typeof PHONE_READINESS)[number]

export interface PhoneAlarmFacts {
  readonly state: 'ON' | 'LOST' | PhoneTells
  readonly workerId: string
  readonly lastSentAt: Date | null
  readonly lastFailedAt: Date | null
  readonly lastShownAt: Date | null
}

/** A phone whose page nobody opened for so long may lie in a drawer. */
export const NOT_SEEN_MS = 3 * 24 * 60 * 60 * SECOND

/** `personId`: whose phone it is now (an alarm of the person before is none); `lastSeenAt`: its last request. */
export function phoneReadiness(alarm: PhoneAlarmFacts | null, personId: string, lastSeenAt: Date | null, now: Date): PhoneReadiness {
  if (alarm === null || alarm.workerId !== personId) return 'NEVER'
  if (alarm.state !== 'ON') return alarm.state
  const good = Math.max(alarm.lastSentAt?.getTime() ?? 0, alarm.lastShownAt?.getTime() ?? 0)
  if (alarm.lastFailedAt !== null && alarm.lastFailedAt.getTime() > good) return 'NOT_REACHED'
  if (alarm.lastShownAt === null) return 'UNPROVEN'
  return lastSeenAt !== null && now.getTime() - lastSeenAt.getTime() > NOT_SEEN_MS ? 'NOT_SEEN' : 'READY'
}
