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
/** Is every word of the text one of these (a garment said by its codes, its name, its colour and size)? */
export function onlyWordsOf(text: string, words: readonly (string | null | undefined)[]): boolean {
  const known = new Set(words.flatMap((entry) => tokensOf(entry ?? '').map((token) => token.word)))
  return tokensOf(text).every((token) => known.has(token.word))
}

/** So few words may be anybody's ("Torn."): they stay in the finding, unless they are all there is or more of the same text stands there. */
const ANYBODYS = 3
/** What stands around a sentence that is taken out: its quotes and brackets, the sign at its end. */
const BEFORE = /[\s"'“”„«»‘’([\-–—]*$/u
const AFTER = /^[\s"'“”»‘’)\].!?…,;]*/u

/** Between two words of one: an apostrophe, a hyphen, the point of a number. */
const INSIDE = /^['’.,\-–]$/u
/** Before a sentence that stands by itself: the end of another, a line break, a colon, a quote, a bracket, a dash. */
const OPENS = /[.!?…\n:;"'“”„«»‘’()[\]–—]|\s-\s/u
/** Behind it: any sign. */
const CLOSES = /[.!?…\n:;,"'“”„«»‘’()[\]–—]|\s-\s/u

/** Their words, with the places where a sentence of theirs begins and ends. */
interface Said {
  readonly words: readonly string[]
  readonly starts: readonly boolean[]
  readonly ends: readonly boolean[]
}
function saidOf(text: string): Said {
  const sentences = text.split(/[!?…\n]+|\.+(?!\d)/u).map((sentence) => tokensOf(sentence).map((token) => token.word))
  return {
    words: sentences.flat(),
    starts: sentences.flatMap((sentence) => sentence.map((_, at) => at === 0)),
    ends: sentences.flatMap((sentence) => sentence.map((_, at) => at === sentence.length - 1)),
  }
}

/**
 * From each word of ours that may begin a sentence: how many words from there are whole sentences of theirs that stand together, up to a place where a
 * sentence of ours may end (0: none). One walk through the table of our words and theirs, from the end: the time grows with their product, never more.
 */
function runsOf(here: readonly Token[], opens: readonly boolean[], closes: readonly boolean[], cut: boolean, said: Said): number[] {
  const count = said.words.length
  const numbers = new Map(here.map((token, at) => [token.word, at]))
  const ours = here.map((token) => numbers.get(token.word)!)
  const theirs = Int32Array.from(said.words, (word) => numbers.get(word) ?? -1)
  const starts = Uint8Array.from(said.starts, Number)
  const ends = Uint8Array.from(said.ends, Number)
  const longest = new Array<number>(here.length).fill(0)
  // Of the word behind this one: the run of whole sentences from there, and whether it goes on to the end of ours.
  let behind = new Int32Array(count + 1)
  let onBehind = new Uint8Array(count + 1)
  let row = new Int32Array(count + 1)
  let on = new Uint8Array(count + 1)
  for (let at = here.length - 1; at >= 0; at -= 1) {
    const word = ours[at]!
    const closed = closes[at] ? 1 : 0
    const last = at === here.length - 1
    let most = 0
    for (let of = 0; of < count; of += 1) {
      const same = theirs[of] === word
      const run = !same ? 0 : behind[of + 1]! > 0 ? behind[of + 1]! + 1 : closed & ends[of]!
      row[of] = run
      // Ours was cut off here (a title takes so many letters), perhaps in the middle of a word: the beginning of their sentence counts as well.
      const goesOn = cut && (last ? said.words[of]!.startsWith(here[at]!.word) : same && onBehind[of + 1] === 1)
      on[of] = goesOn ? 1 : 0
      if (starts[of] === 1) {
        if (run > most) most = run
        if (goesOn && here.length - at > most) most = here.length - at
      }
    }
    if (opens[at]) longest[at] = most
    ;[behind, row] = [row, behind]
    ;[onBehind, on] = [on, onBehind]
  }
  return longest
}

/**
 * Words of ours that took in a customer's text (an NCR raised from their complaint), told apart again, sentence by sentence: each of theirs, or some
 * that still stand together, is found by its words alone, but only where it stands by itself. Behind a plain word of ours it is part of our sentence
 * ("It is not true that …") and stays, and so does a sentence that somebody changed, only that one. `theirs`: as it stands in these words.
 */
export function toldApart(words: string, said: readonly (string | null)[]): { readonly ours: string; readonly theirs: readonly string[] } {
  const here = tokensOf(words)
  const between = here.map((token, at) => words.slice(token.end, here[at + 1]?.start ?? words.length))
  const opens = here.map((_, at) => at === 0 || (!INSIDE.test(between[at - 1]!) && OPENS.test(between[at - 1]!)))
  const closes = here.map((_, at) => at === here.length - 1 || (!INSIDE.test(between[at]!) && CLOSES.test(between[at]!)))
  const cut = here.length > 0 && /^\s*…?\s*$/u.test(between[here.length - 1]!)
  const taken = new Array<boolean>(here.length).fill(false)
  const texts = longestFirst(said).map((text) => {
    const their = saidOf(text)
    const all = their.words.length === here.length && here.length > 0 && their.words.every((word, at) => word === here[at]!.word)
    return { runs: their.words.length === 0 ? [] : runsOf(here, opens, closes, cut, their), found: all, all }
  })
  if (texts.some((text) => text.all)) taken.fill(true)
  // First what is surely theirs; then, of a text that was found, its short sentences too.
  for (const least of [ANYBODYS + 1, 1]) {
    for (const text of texts) {
      if (least === 1 && !text.found) continue
      for (let at = 0; at < here.length; at += 1) {
        const count = text.runs[at] ?? 0
        if (count < least || taken.slice(at, at + count).includes(true)) continue
        taken.fill(true, at, at + count)
        text.found = true
        at += count - 1
      }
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
