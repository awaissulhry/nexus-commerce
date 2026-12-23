/**
 * The words of the customer and of the office on the page of a basket that is made to one person's measures: beside the numbers of a body nobody reads
 * whose they are. Only the NAME goes, never the sentence: a wish that is left out is a wrong suit. In the place of the name stands "…", and the page says
 * that a name was left out.
 *
 *   the full name    first and last name together, in either order, however it is written
 *   the last name    alone, as a whole word of three letters or more, where the text writes it with a capital. The same word written small is a common
 *                    word (black, rosa) and stays; so do the small words of a name (di, la, van), unless the rest of the name follows
 *
 * A first name alone stays, and so do a nickname and initials: no rule can tell them from other words.
 *
 * Asked only where the numbers can open, at a step of Pattern or Cutting: everywhere else a name is read as it was typed, for it can belong ON the garment
 * ("Name on the back: ROSSI 46").
 */
export interface LeftOut {
  readonly text: string
  /** A name was left out of it. */
  readonly left: boolean
}

/** The small words inside a last name: common words of their language when they stand alone. */
const SMALL = new Set(['da', 'dal', 'dalla', 'de', 'dei', 'del', 'dela', 'della', 'delle', 'delli', 'dello', 'den', 'der', 'des', 'di', 'do', 'dos', 'du', 'el', 'il', 'la', 'las', 'le', 'les', 'lo', 'los', 'san', 'santa', 'ten', 'ter', 'van', 'von', 'zu', 'zur'])

interface Word {
  readonly start: number
  readonly end: number
  /** Without capitals and accents. */
  readonly plain: string
  readonly capital: boolean
}

const wordsOf = (text: string): Word[] =>
  [...text.matchAll(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu)].map((match) => {
    // "Rossi's suit" speaks of Rossi.
    const word = match[0].replace(/['’]s$/iu, '')
    const first = [...word][0]!
    return {
      start: match.index,
      end: match.index + word.length,
      plain: word.normalize('NFD').replace(/\p{M}/gu, '').replace(/’/g, "'").toLowerCase(),
      // (A script without capitals has none to look at.)
      capital: first !== first.toLowerCase() || first.toLowerCase() === first.toUpperCase(),
    }
  })

/** The text without this person's name (see the file's head). */
export function withoutName(text: string, name: string): LeftOut {
  // "Rossi, Marco" says itself which is the last name; else the first word is the first name. What stands in brackets is a remark ("junior team").
  const [before, after] = name.replace(/\([^)]*\)/g, ' ').split(',', 2)
  const plain = (part: string) => wordsOf(part).map((word) => word.plain)
  const all = plain(`${before} ${after ?? ''}`)
  const last = after !== undefined && plain(after).length > 0 ? plain(before!) : all.length > 1 ? all.slice(1) : all
  const first = after !== undefined && plain(after).length > 0 ? plain(after) : all.length > 1 ? all.slice(0, 1) : []
  const words = wordsOf(text)
  const gone = new Set<number>()
  const leave = (sequence: readonly string[], asked: (found: readonly Word[]) => boolean) => {
    if (sequence.length === 0) return
    for (let at = 0; at + sequence.length <= words.length; at += 1) {
      const found = words.slice(at, at + sequence.length)
      if (found.every((word, index) => word.plain === sequence[index]) && asked(found)) for (let index = at; index < at + sequence.length; index += 1) gone.add(index)
    }
  }
  if (first.length > 0) for (const whole of [[...first, ...last], [...last, ...first]]) leave(whole, () => true)
  const main = last.filter((word) => word.length > 2 && !SMALL.has(word))
  if (main.length > 0) leave(last, (found) => found.some((word) => word.capital && main.includes(word.plain)))
  for (const word of main) leave([word], ([found]) => found!.capital)
  if (gone.size === 0) return { text, left: false }
  let out = ''
  let upTo = 0
  for (let index = 0; index < words.length; index += 1) {
    if (!gone.has(index)) continue
    let end = index
    // "Bianchi, Rosa" is one name.
    while (gone.has(end + 1) && /^[\s,.-]*$/.test(text.slice(words[end]!.end, words[end + 1]!.start))) end += 1
    out += `${text.slice(upTo, words[index]!.start)}…`
    upTo = words[end]!.end
    index = end
  }
  return { text: out + text.slice(upTo), left: true }
}
