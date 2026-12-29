import { PLANT_LIMITS } from './rules'

/**
 * What the app itself writes about a machine is kept in the record in English, once for all readers: why it stands, why it is locked, the problem of a job
 * made from a report. The record stays as it was written; who reads it gets the same sentence in their own language here. The words of a list in it (a symptom,
 * a kind of check) are found by their English name and said with the reader's; what a person typed stays as they typed it, and so does a sentence this file
 * does not know.
 *
 * A new sentence of the app about a machine: its writer goes beside these, and its Italian into ITALIAN (the test walks every writer).
 */

/** Why a machine stands after a report; `at`: "09 Nov, 13:15". */
export const downReason = (words: string | null, at: string): string => `Down: ${words ?? 'a problem was reported'} (reported ${at}).`.slice(0, PLANT_LIMITS.note)
export const cancelledJobReason = (jobNumber: string): string => `Down: job ${jobNumber} was cancelled before the machine was handed back.`
export const retiredReason = (typed: string): string => `Retired: ${typed}`.slice(0, PLANT_LIMITS.note)
export const retiredByJobReason = (jobNumber: string): string => `Retired: handed back as retired (job ${jobNumber}).`

/** The word of a list by its English name, in the reader's language; null: no such word. */
export type ListWordIn = (english: string) => string | null

const MONTHS: Readonly<Record<string, string>> = { Jan: 'gen', Feb: 'feb', Mar: 'mar', Apr: 'apr', May: 'mag', Jun: 'giu', Jul: 'lug', Aug: 'ago', Sep: 'set', Sept: 'set', Oct: 'ott', Nov: 'nov', Dec: 'dic' }
/** "09 Nov, 13:15" → "09 nov, 13:15". */
const moment = (at: string): string => at.replace(/\b([A-Z][a-z]{2,3})\b/, (month) => MONTHS[month] ?? month)
/** "2026-11-09" → "09/11/2026". */
const day = (iso: string): string => iso.split('-').reverse().join('/')

type Say = (words: string) => string
/** Each sentence the app writes, and how it is said in Italian: `part` in order, the words of a list said by `say`. */
const ITALIAN: readonly (readonly [RegExp, (part: readonly (string | undefined)[], say: Say) => string])[] = [
  [
    /^Marked unsafe(?:: (.+))? \(reported ([^()]+)\); do not use it until a technician signs it safe\.$/s,
    ([words, at], say) => `Segnata come non sicura${words ? `: ${say(words)}` : ''} (segnalata ${moment(at!)}); non usarla finché un tecnico non la firma sicura.`,
  ],
  [/^Down: a problem was reported \(reported ([^()]+)\)\.$/, ([at]) => `Ferma: è stato segnalato un problema (${moment(at!)}).`],
  [/^Down: job (\S+) was cancelled before the machine was handed back\.$/, ([job]) => `Ferma: il lavoro ${job} è stato annullato prima che la macchina fosse riconsegnata.`],
  [/^Down: (.+) \(reported ([^()]+)\)\.$/s, ([words, at], say) => `Ferma: ${say(words!)} (segnalata ${moment(at!)}).`],
  [/^Retired: handed back as retired \(job (\S+)\)\.$/, ([job]) => `Dismessa: riconsegnata come dismessa (lavoro ${job}).`],
  [/^Retired: (.+)$/s, ([typed]) => `Dismessa: ${typed}`],
  [/^To be retired \(job (\S+)\): (.*)$/s, ([job, typed]) => `Da dismettere (lavoro ${job}): ${typed}`],
  [/^Handed back as do-not-use \(job (\S+)\): (.*)$/s, ([job, typed]) => `Riconsegnata come da non usare (lavoro ${job}): ${typed}`],
  [/^Machine problem reported from the station\.$/, () => 'Problema della macchina segnalato dalla postazione.'],
  [
    /^Locked as unsafe from the office(?: after the report "(.+?)")?(?:: (.*))?$/s,
    ([words, note], say) => `Bloccata come non sicura dall’ufficio${words ? ` dopo la segnalazione “${say(words)}”` : ''}${note ? `: ${note}` : ''}`,
  ],
  [
    /^Locked as unsafe after the failed check "(.+?)" of (\d{4}-\d{2}-\d{2})(.*)$/s,
    ([check, on, rest], say) => `Bloccata come non sicura dopo il controllo non superato “${say(check!)}” del ${day(on!)}${rest}`,
  ],
  [/^Failed check "(.+?)" of (\d{4}-\d{2}-\d{2})(.*)$/s, ([check, on, rest], say) => `Controllo non superato “${say(check!)}” del ${day(on!)}${rest}`],
  [/^Check "(.+?)" of (\d{4}-\d{2}-\d{2}) passed with remarks(.*)$/s, ([check, on, rest], say) => `Controllo “${say(check!)}” del ${day(on!)} superato con osservazioni${rest}`],
]

/** What the record says of a machine, for a reader of this language. In a third language (the floor's Urdu) the words of a list are said, the app's sentences stay. */
export function machineWordsIn(text: string, locale: string, wordIn: ListWordIn): string {
  if (locale === 'en') return text
  const say: Say = (words) => machineWordsIn(words, locale, wordIn)
  if (locale === 'it')
    for (const [sentence, italian] of ITALIAN) {
      const found = sentence.exec(text)
      if (found) return italian(found.slice(1), say)
    }
  const whole = wordIn(text)
  if (whole !== null) return whole
  // "Thread breaks: on heavy leather": the symptom, then what the person typed.
  for (let at = text.indexOf(': '); at > 0; at = text.indexOf(': ', at + 1)) {
    const word = wordIn(text.slice(0, at))
    if (word !== null) return `${word}: ${say(text.slice(at + 2))}`
  }
  return text
}
