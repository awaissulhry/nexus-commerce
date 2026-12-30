import { placeLocaleOf, readerLocaleOf } from '@nexus/factory-domain/production/calls/place'
import { reasonLabel, type ReasonWords } from '@nexus/factory-domain/reasons/rules'
import { machineWordsIn, type ListWordIn } from '@nexus/factory-domain/plant/said'
import type { CommandTx } from '../../core/command'
import type { ListWords } from '../../platform/notifications/reader-words'
import { ownLocaleOf } from '../production/calls/place-words'
import type { PlantContext } from './access'

/**
 * What the app wrote of a machine (why it stands, the problem of a job made from a report) is one English text in the record. Here each reader gets it in
 * their own language: the sentence from factory-domain plant/said, the symptom and the kind of check in it from the factory's own lists. The record, the
 * audit and the history in the database stay as they were written.
 */

type SymptomReader = Pick<CommandTx, 'machineSymptom'>
type CheckReader = Pick<CommandTx, 'machineCheckType'>
interface Labels {
  readonly labelIt: string
  readonly labelEn: string
  readonly labelI18n: unknown
}
const LABELS = { labelIt: true, labelEn: true, labelI18n: true } as const

/** The factory's words by their English name. Two rows of one English name that differ in the language asked are left in English: which was meant is not known. */
function wordsBy(rows: readonly Labels[], locale: string): ListWordIn {
  const words = new Map<string, string | null>()
  for (const row of rows) {
    const word = reasonLabel({ labelIt: row.labelIt, labelEn: row.labelEn, labelI18n: row.labelI18n as ReasonWords | null }, locale)
    words.set(row.labelEn, words.has(row.labelEn) && words.get(row.labelEn) !== word ? null : word)
  }
  return (english) => words.get(english) ?? null
}

const SAID = new WeakMap<PlantContext, Promise<(text: string) => string>>()

/** The app's own words of a machine as this caller reads them. Read once for a request; an English reader needs no list. */
export function machineWordsFor(db: SymptomReader & Parameters<typeof ownLocaleOf>[0], context: PlantContext): Promise<(text: string) => string> {
  let said = SAID.get(context)
  if (!said) {
    said = (async () => {
      const locale = readerLocaleOf(await ownLocaleOf(db, context), placeLocaleOf(null))
      if (locale === 'en') return (text: string) => text
      const symptoms = await db.machineSymptom.findMany({ select: LABELS })
      // The kinds of the lawful checks are the office's list: the floor does not read them.
      const checks = context.audience === 'office' ? await (db as unknown as CheckReader).machineCheckType.findMany({ select: LABELS }) : []
      const word = wordsBy([...symptoms, ...checks], locale)
      return (text: string) => machineWordsIn(text, locale, word)
    })()
    SAID.set(context, said)
    said.catch(() => SAID.delete(context))
  }
  return said
}

/** The same for a notice, which goes to several people: the text in each language it may be read in. */
export async function machineListWords(tx: SymptomReader & CheckReader, text: string): Promise<ListWords> {
  const rows = [...(await tx.machineSymptom.findMany({ select: LABELS })), ...(await tx.machineCheckType.findMany({ select: LABELS }))]
  return { en: text, it: machineWordsIn(text, 'it', wordsBy(rows, 'it')), more: { ur: machineWordsIn(text, 'ur', wordsBy(rows, 'ur')) } }
}
