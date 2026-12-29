import type { ReaderLocale } from './place'
import { RING, ringState, testWordsOf, type LockWords, type Quiet } from './phone-ring'
import { comingSince, hereSince, hurtNow, isOldCall, nobodyCameFrom, RING_EVERY_MS, type Comer, type HurtCall } from './ring'
import { isOpenCall } from './rules'

/**
 * The own phone of who called for a person hurt. On an open page they read what to do when nobody comes (apps/factory-web floor/calls/what-now); but they
 * kneel beside somebody, and their phone lies there with a dark screen. So it rings at the moment that page turns red, and says the same words:
 *
 *   UNANSWERED    nobody says "I am coming" for half a minute (./phone-ring RING.unansweredMs), or the last one takes it back later
 *   NOBODY_CAME   somebody said it, and two minutes later nobody is there (./ring nobodyCameFrom: of those who come the first one counts)
 *
 *   once          each time the page turns red anew, one ring; while it stays red none. Another try only while no push service took it: after 5, 10, then
 *                 every 20 seconds
 *   who left      somebody was there, or was still awaited, and takes it back: from that moment the page is red anew. Their going is a sign of life too
 *   a new press   they hold the phone in their hand: both begin anew with it, however long somebody was awaited before
 *   never         when somebody is there, when it is closed, or for a call that nobody gave a sign of life for (./ring isOldCall): the alarm is of this moment
 *   after it      somebody else comes, somebody is there, or it is over: the same line says so without a sound, or it would go on telling them to shout
 *
 * They are no hearer of their own call: their phone is in no count of the phones that show it. Pure (apps/factory-api calls/phone-ring/caller applies it).
 */
export type CallerSays = 'UNANSWERED' | 'NOBODY_CAME'

export interface CallerMoment {
  readonly says: CallerSays
  /** From this moment on their page says it. */
  readonly at: Date
}

/** Who took it back: they said that they come, or were there, and do not any more. */
export interface Left extends Comer {
  readonly endedAt: Date
}

/** From when on these are awaited in vain; null: nobody comes, or somebody is there. */
const inVainFrom = (call: HurtCall, comers: readonly Comer[]): number | null => nobodyCameFrom(comers.map((comer) => ({ at: comingSince(call, comers, comer).getTime(), here: hereSince(call, comer) !== null })))

/**
 * What the page of who called says of this call, and since when it is red without a break (it may still be to come); null: nothing but wait, somebody is
 * there, or it is over.
 *
 * Its colour is looked at from the last press on, at every moment it can change: somebody says that they come, is there, or takes it back, and the end of
 * the half minute and of the two minutes. Somebody who takes it back a second after it turned red, before any clock looked, changes nothing of when that was.
 */
export function callerMomentOf(call: HurtCall, comers: readonly Comer[], left: readonly Left[] = []): CallerMoment | null {
  if (!isOpenCall(call.status)) return null
  const called = hurtNow(call, comers).calledAt.getTime()
  const people = [...comers.map((comer) => ({ ...comer, endedAt: null })), ...left]
  const redAt = (at: number): boolean => {
    const then = people
      .filter((one) => one.comingAt.getTime() <= at && (one.endedAt === null || one.endedAt.getTime() > at))
      .map((one) => ({ ...one, hereAt: one.hereAt !== null && one.hereAt.getTime() <= at ? one.hereAt : null }))
    if (then.length === 0) return at >= called + RING.unansweredMs
    const from = inVainFrom(call, then)
    return from !== null && at >= Math.max(from, called + RING_EVERY_MS)
  }
  const changes = people.flatMap((one) => [one.comingAt, one.hereAt, one.endedAt, new Date(one.comingAt.getTime() + RING_EVERY_MS)].flatMap((at) => at?.getTime() ?? []))
  let since: number | null = null
  for (const at of [called, called + RING.unansweredMs, called + RING_EVERY_MS, ...changes].filter((at) => at >= called).sort((a, b) => a - b)) since = redAt(at) ? (since ?? at) : null
  return since === null ? null : { says: comers.length === 0 ? 'UNANSWERED' : 'NOBODY_CAME', at: new Date(since) }
}

/** What is written down of this phone for this call. */
export interface CallerLine {
  /** The last ring that its push service took; null: none. */
  readonly lastSentAt: Date | null
  /** The last try, whatever became of it; while its push service has not answered yet: until when that is waited for (CALLER_ANSWER_MS). */
  readonly triedAt: Date
}

const SECOND = 1_000
/** A push service may take its time, and is asked twice: a try is not repeated while the one before may still arrive. */
export const CALLER_ANSWER_MS = 10 * SECOND
/** The clock looks every few seconds, and a try takes a moment: half a beat early, or each one would come a beat late (./phone-ring nextRingAt). */
const HALF_A_BEAT_MS = (RING.tickSeconds * SECOND) / 2

/** Must this phone ring now, and what does it say? `line`: null when it was never tried. */
export function callerRings(call: HurtCall, comers: readonly Comer[], left: readonly Left[], line: CallerLine | null, now: Date): CallerSays | null {
  const moment = callerMomentOf(call, comers, left)
  if (moment === null || now.getTime() < moment.at.getTime()) return null
  // Who was there for an hour and went a moment ago: the call is not old (./ring signOf).
  const leftAt = left.length === 0 ? null : new Date(Math.max(...left.map((one) => one.endedAt.getTime())))
  if (isOldCall({ ...call, leftAt }, comers, now)) return null
  if (line === null || line.triedAt.getTime() < moment.at.getTime()) return moment.says
  // It was told since. (Taken for the moment before this one it says nothing of now.)
  if (line.lastSentAt !== null && line.lastSentAt.getTime() >= moment.at.getTime()) return null
  const tried = line.triedAt.getTime() - moment.at.getTime()
  const wait = tried < 5 * SECOND - HALF_A_BEAT_MS ? 5 : tried < 15 * SECOND - HALF_A_BEAT_MS ? 10 : 20
  return now.getTime() - line.triedAt.getTime() >= wait * SECOND - HALF_A_BEAT_MS ? moment.says : null
}

/** It rang, and now it is otherwise: what the line on their phone says instead, without a sound. Null: what it says is still true. */
export function callerCalm(call: HurtCall & { readonly replaced: boolean }, comers: readonly Comer[], line: Pick<CallerLine, 'lastSentAt'> | null): Quiet | null {
  if (line === null || line.lastSentAt === null) return null
  const { quiet } = ringState({ status: call.status, comers: comers.map((comer) => ({ comingAt: comer.comingAt, hereAt: hereSince(call, comer) })), replaced: call.replaced })
  if (quiet !== 'COMING') return quiet
  // "Somebody is coming" is no news of those whom they waited for in vain when it rang; of others it is.
  return inVainFrom(call, comers)! > line.lastSentAt.getTime() ? quiet : null
}

const WORDS: Readonly<Record<ReaderLocale, { readonly title: Readonly<Record<CallerSays, string>>; readonly body: (number: string) => string }>> = Object.freeze({
  en: { title: { UNANSWERED: 'Nobody has answered yet', NOBODY_CAME: 'Nobody has come yet' }, body: (number) => `Shout for help now, and call ${number}.` },
  it: { title: { UNANSWERED: 'Nessuno ha ancora risposto', NOBODY_CAME: 'Non è ancora arrivato nessuno' }, body: (number) => `Chiama aiuto a voce adesso e chiama il ${number}.` },
  // Draft words: a native reader checks them.
  ur: { title: { UNANSWERED: 'ابھی تک کسی نے جواب نہیں دیا', NOBODY_CAME: 'ابھی تک کوئی نہیں پہنچا' }, body: (number) => `ابھی زور سے مدد کے لیے پکاریں اور ${number} پر کال کریں۔` },
})

/** The words of their page (messages floor-calls heard.unanswered and heard.nobodyCame), as a title and what to do. No name and no place: a lock screen is read by whoever sees it. `number`: of the site. */
export const callerWordsOf = (says: CallerSays, number: string, locale: ReaderLocale): LockWords => ({ title: WORDS[locale].title[says], body: WORDS[locale].body(number) })

const TEST: Readonly<Record<ReaderLocale, string>> = Object.freeze({
  en: 'It will ring like this when you called for help and nobody comes.',
  it: 'Suonerà così quando hai chiamato aiuto e non arriva nessuno.',
  ur: 'جب آپ نے مدد کے لیے کال کی ہو اور کوئی نہ آئے تو یہ ایسے بجے گا۔',
})
/** The test ring on the phone of who answers no call: it rings for their own call only. */
export const callerTestWordsOf = (locale: ReaderLocale): LockWords => ({ ...testWordsOf(locale), body: TEST[locale] })
