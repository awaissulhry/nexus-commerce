import type { CheckResult } from '../../core/overrides'
import type { Words } from '../change-requests/rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * s2-lines-tabs (session 2 PR 3, the lead's decision of 2026-12-17): a size in own words that names NO size of the product ("as the sample"), at
 * the office's Confirm. The line is made in the product's base size and keeps the words — but that size is nobody's choice, so it is asked
 * first, in the Confirm's ONE 409 with the order's other warnings: one press goes on, or the office types the size. Words that name a size
 * ("54 long" → 54) are no question: the size is said beside the order made (rules.ts sizeInWordsWarning). Pure, and of nothing else (every
 * page's "Do it anyway…" window reads it).
 */
export const SIZE_NOT_NAMED = 'SIZE_NOT_NAMED'

export interface SizeNotNamed {
  /** The line as the person reads it: "Line 2", or the words of a new line asked. */
  readonly line: string
  /** The customer's words. */
  readonly words: string
  /** The size going on makes it in, and why that one: the product's base size, or the first of its range when it has none. */
  readonly size: string
  readonly guessed: 'BASE' | 'FIRST'
}

const WHY = Object.freeze({
  BASE: { it: 'la taglia base', en: 'the base size' },
  FIRST: { it: 'la prima taglia del prodotto', en: 'the product’s first size' },
})
/** A name or words between quotes: their own quotes never end them. */
const plain = (text: string): string => text.replace(/[“”]/g, "'")

/** A line's name in the reader's language: "Line 2" and "New line 2" are ours; the words of a line are its own. */
export const lineNameIn = (line: string, locale: 'it' | 'en'): string => (locale === 'it' ? line.replace(/^Line (\d+)$/, 'Riga $1').replace(/^New line (\d+)$/, 'Nuova riga $1') : line)

const numberOf = (line: string): string | null => /^Line (\d+)$/.exec(line)?.[1] ?? null
/** "Line 2", "Lines 2, 5"; a line that has a name: its name. */
function linesSaid(lines: readonly string[], locale: 'it' | 'en'): string {
  const numbers = lines.flatMap((line) => numberOf(line) ?? [])
  if (numbers.length === 0) return lineNameIn(lines[0]!, locale)
  const word = locale === 'it' ? (numbers.length === 1 ? 'Riga' : 'Righe') : numbers.length === 1 ? 'Line' : 'Lines'
  return `${word} ${numbers.join(', ')}`
}

/** What going on does, said first: one sentence for each words and size, with all its numbered lines; a line that has a name has its own. */
export function sizeNotNamedWords(rows: readonly SizeNotNamed[]): Words {
  const groups = new Map<string, { readonly row: SizeNotNamed; readonly lines: string[] }>()
  for (const row of rows) {
    const key = JSON.stringify([row.words, row.size, row.guessed, numberOf(row.line) === null ? row.line : null])
    const lines = groups.get(key)?.lines ?? []
    if (!lines.includes(plain(row.line))) lines.push(plain(row.line))
    groups.set(key, { row, lines })
  }
  const said = (locale: 'it' | 'en', sentence: (lines: string, words: string, size: string, one: boolean) => string): string =>
    [...groups.values()].map(({ row, lines }) => sentence(linesSaid(lines, locale), plain(row.words), `${sizeShown(row.size)} (${WHY[row.guessed][locale]})`, lines.length === 1)).join(' ')
  return {
    it: said('it', (lines, words, size, one) => `${lines}: “${words}” non indica nessuna taglia. Andando avanti si ${one ? 'fa' : 'fanno'} in ${sizeShown(size, 'it')} e le parole restano ${one ? 'sulla riga' : 'sulle righe'}.`),
    en: said('en', (lines, words, size, one) => `${lines}: “${words}” names no size. Going on makes ${one ? 'it' : 'them'} in ${sizeShown(size, 'en')} and keeps the words on the ${one ? 'line' : 'lines'}.`),
  }
}

/** The check of new lines asked after Confirm; null: every size is one of the product, or is named by its words. */
export const sizeNotNamedCheck = (rows: readonly SizeNotNamed[]): CheckResult | null => (rows.length === 0 ? null : { code: SIZE_NOT_NAMED, words: sizeNotNamedWords(rows).en, said: sizeNotNamedWords(rows), overridable: true })

/** "Line 2: “M” is not one of our sizes. Pick the size." — the Confirm of an order never guesses: nobody passes it, the size is picked. */
export function sizeToPickWords(rows: readonly SizeNotNamed[]): Words {
  const said = (locale: 'it' | 'en') =>
    [...new Map(rows.map((row) => [JSON.stringify([row.line, row.words]), row])).values()]
      .map((row) => (locale === 'it' ? `${lineNameIn(plain(row.line), 'it')}: “${plain(row.words)}” non è una delle nostre taglie. Scegliete la taglia.` : `${plain(row.line)}: “${plain(row.words)}” is not one of our sizes. Pick the size.`))
      .join(' ')
  return { it: said('it'), en: said('en') }
}
export const sizeToPickCheck = (rows: readonly SizeNotNamed[]): CheckResult | null => (rows.length === 0 ? null : { code: SIZE_NOT_NAMED, words: sizeToPickWords(rows).en, overridable: false })

const SAID = /(.+?): “([^“”]*)” names no size\. Going on makes (?:it|them) in (.+?) \((the base size|the product’s first size)\) and keeps the words on the lines?\.(?: |$)/gs

/** The API says a warning in English: the same in the reader's language; null: not this warning. */
export function sizeNotNamedIn(words: string, locale: 'it' | 'en'): string | null {
  const rows = [...words.matchAll(SAID)].flatMap((found): SizeNotNamed[] => {
    const numbers = /^Lines (\d+(?:, \d+)*)$/.exec(found[1]!)?.[1]?.split(', ').map((number) => `Line ${number}`)
    return (numbers ?? [found[1]!]).map((line) => ({ line, words: found[2]!, size: found[3]!, guessed: found[4] === WHY.BASE.en ? 'BASE' : 'FIRST' }))
  })
  return rows.length === 0 ? null : sizeNotNamedWords(rows)[locale]
}
