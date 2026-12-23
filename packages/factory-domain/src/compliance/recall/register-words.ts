/**
 * What of the PPE register may go to an authority. An entry says the finding in the factory's own words; what a customer said or typed stands behind a
 * mark of its own (`customerSaid`), whoever opens the entry: a return, a complaint, an NCR raised from one of them. So a draft for an authority can
 * leave it out: the authority reads the finding, not the customer. Pure.
 */

export const customerSaid = (note: string): string => ` The customer: ${note}`

const escaped = (text: string): string => text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
const MARK = /(?:^|\s)The customer: /
/** What may stand behind the customer's words: the inspection's note (entries made before it stayed on the return), the next line, more of the customer's, nothing more. */
const ENDS = '(?=\\s+Condition: |\\s+Line \\d+: |\\s+The customer: |\\s*$)'

/** Does the entry hold words of a customer (a draft for an authority left them out, and perhaps the lines behind them)? */
export const holdsCustomerWords = (description: string): boolean => MARK.test(description)

/** The texts to look for, each once, the longest first (one may begin like another). */
const longestFirst = (texts: readonly (string | null)[]): string[] => [...new Set(texts.flatMap((text) => text?.trim() || []))].sort((one, two) => two.length - one.length)

/** The entry's words without what the customer said. A note that changed since cannot be found: then everything after its mark goes too, and a person writes the rest. */
export function withoutCustomerWords(description: string, notes: readonly (string | null)[]): string {
  const known = longestFirst(notes).reduce((words, note) => words.replace(new RegExp(`${MARK.source}${escaped(note)}${ENDS}`, 'g'), ''), description)
  const left = known.search(MARK)
  return (left < 0 ? known : known.slice(0, left)).trim()
}

// ---- a customer's text inside words of the office ----------------------------------------------------------------------------

interface Token {
  readonly word: string
  readonly start: number
  readonly end: number
}
/** Words and numbers only, without regard to capitals, accents and signs: quotes, brackets, a dash or another kind of apostrophe around them change nothing. */
const tokensOf = (text: string): Token[] =>
  [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((found) => ({ word: found[0].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), start: found.index, end: found.index + found[0].length }))
const sentencesOf = (text: string): string[][] => text.split(/[.!?…\n]+/).map((sentence) => tokensOf(sentence).map((token) => token.word)).filter((words) => words.length > 0)

/** Is every word of the text one of these (a garment said by its codes, its name, its colour and size)? */
export function onlyWordsOf(text: string, words: readonly (string | null | undefined)[]): boolean {
  const known = new Set(words.flatMap((entry) => tokensOf(entry ?? '').map((token) => token.word)))
  return tokensOf(text).every((token) => known.has(token.word))
}

/** So few words may be anybody's ("Torn."): they stay in the finding, unless they are all there is. */
const ANYBODYS = 3
/** What stands around a sentence that is taken out: its quotes and brackets, the sign at its end. */
const BEFORE = /[\s"'“”„«»‘’([\-–—]*$/u
const AFTER = /^[\s"'“”»‘’)\].!?…,;]*/u

/**
 * Words of ours that took in a customer's text (an NCR raised from their complaint), told apart again, sentence by sentence: each of theirs, or some
 * that still stand together, is found by its words alone. A sentence that somebody changed is ours, only that one. The beginning of a sentence at the very
 * end counts as well (a title is cut after so many letters). `theirs`: as it stands in these words.
 */
export function toldApart(words: string, said: readonly (string | null)[]): { readonly ours: string; readonly theirs: readonly string[] } {
  const here = tokensOf(words)
  const taken = new Array<boolean>(here.length).fill(false)
  const take = (from: number, count: number) => taken.fill(true, from, from + count)
  const free = (from: number, count: number) => !taken.slice(from, from + count).includes(true)
  for (const text of longestFirst(said)) {
    const sentences = sentencesOf(text)
    const all = sentences.flat()
    if (all.length > 0 && all.length === here.length && all.every((word, at) => word === here[at]!.word)) take(0, here.length)
    // Every row of whole sentences that stand together, the longest first.
    const rows = sentences.flatMap((_, first) => sentences.slice(first).map((_, more) => sentences.slice(first, first + more + 1).flat())).filter((row) => row.length > ANYBODYS)
    for (const row of rows.sort((one, two) => two.length - one.length)) {
      for (let at = 0; at + row.length <= here.length; at += 1) if (free(at, row.length) && row.every((word, step) => here[at + step]!.word === word)) take(at, row.length)
    }
    // Cut off at the end, perhaps in the middle of a word.
    for (let count = here.length; count > ANYBODYS; count -= 1) {
      const from = here.length - count
      if (!free(from, count)) continue
      const starts = sentences.some((_, first) => {
        const rest = sentences.slice(first).flat()
        return rest.length >= count && here.slice(from).every((token, step) => (step === count - 1 ? rest[step]!.startsWith(token.word) : rest[step] === token.word))
      })
      if (starts) take(from, count)
    }
  }
  if (!taken.includes(true)) return { ours: words.trim(), theirs: [] }

  const theirs: string[] = []
  let ours = ''
  let open = 0
  for (let at = 0; at < here.length; at += 1) {
    if (!taken[at]) continue
    let last = at
    while (taken[last + 1]) last += 1
    const sign = /^[.!?…]+/.exec(words.slice(here[last]!.end))?.[0] ?? ''
    theirs.push(words.slice(here[at]!.start, here[last]!.end + sign.length).replace(/\s+/g, ' '))
    const before = words.slice(open, here[at]!.start).replace(BEFORE, '').replace(/[:,;]$/, '.')
    ours += `${before.trim() ? ` ${before.trim()}` : ''}`
    open = here[last]!.end + AFTER.exec(words.slice(here[last]!.end))![0].length
    at = last
  }
  ours = `${ours} ${words.slice(open)}`.replace(/\s+/g, ' ').trim()
  return { ours: /[\p{L}\p{N}]/u.test(ours) ? ours : '', theirs }
}
