/**
 * Words of a line that nobody typed. A line without words of its own gets its product's code and name, and the colour (modules/sales/quotes/lines
 * defaultLineDescription); what comes back is called by the product's name and the colour, with the size behind (sales/returns/returnable). They are
 * kept as they were made, so they can hold a name of another language, or one the product had before. The ONE rule for who asks "did a person
 * write this?": the office's order page (a note, or none), the customer's pages (said again with the name the reader knows) and a change of colour.
 */
export interface LineWordsOf {
  readonly code: string
  readonly colour: string
  /** Every name the product is known by, in any language. */
  readonly names: readonly string[]
}

export interface UnwrittenWords {
  /** What the server puts before them on a line made for a return ("Replacement for return #4 line 10: "): '' on every other line. */
  readonly head: string
  /** They begin with the product's code, or with its name alone. */
  readonly begins: 'CODE' | 'NAME'
  /** The name in them is one the product has now; false: one of before, or a person's words in its place. */
  readonly known: boolean
  /** What a person put behind the product's name ("Jacket, red zip"): '' when nothing. */
  readonly added: string
  /** What stands behind the colour, the server's own words (", made to measure", ", size 50", " - size 60 out of the chart") or a person's: '' when nothing. */
  readonly tail: string
}

/** What the server itself puts before the words of a line made for a return (sales/returns/replacement, sales/fittings/remake), and how its customer reads it in Italian. */
const OWN_HEADS: readonly { readonly en: RegExp; readonly it: RegExp; readonly inItalian: string }[] = [
  { en: /^Replacement for return (\S+) line (\d+): /, it: /^Sostituzione per il reso \S+, riga \d+: /, inItalian: 'Sostituzione per il reso $1, riga $2: ' },
  { en: /^Remake for return (\S+) line (\d+): /, it: /^Rifacimento per il reso \S+, riga \d+: /, inItalian: 'Rifacimento per il reso $1, riga $2: ' },
  { en: /^Size exchange for return (\S+) line (\d+): size ([^,]+) instead of ([^,]+), /, it: /^Cambio di taglia per il reso \S+, riga \d+: taglia [^,]+ invece di [^,]+, /, inItalian: 'Cambio di taglia per il reso $1, riga $2: taglia $3 invece di $4, ' },
]
/** Those words of the server at the beginning, in either language; '' when it wrote none. */
export function ownHeadOf(words: string): string {
  const said = words.trimStart()
  for (const { en, it } of OWN_HEADS) {
    const head = en.exec(said)?.[0] ?? it.exec(said)?.[0]
    if (head !== undefined) return head
  }
  return ''
}
/** The same beginning in the language of its reader (it is kept in English). */
export const ownHeadIn = (head: string, locale: 'it' | 'en'): string => (locale === 'it' ? OWN_HEADS.reduce((said, { en, inItalian }) => said.replace(en, inItalian), head) : head)

/** What the server itself puts behind the colour. */
const OWN_TAIL = /^(?: - size [^,]+ out of the chart)?(?:, size [^,]+)?(?:, made to measure)?$/

/** The longest of the names that the words begin with, as whole words. */
const nameAtStart = (words: string, names: readonly string[]): string | null =>
  names
    .map((name) => name.trim())
    .filter((name) => name !== '' && words.startsWith(name) && !/^[\p{L}\p{N}]/u.test(words.slice(name.length)))
    .sort((a, b) => b.length - a.length)[0] ?? null

/** The words taken apart; null: a person wrote them. A name between the code and the colour that the product does not have now is one of before. */
export function unwrittenWordsOf(words: string, line: LineWordsOf): UnwrittenWords | null {
  const head = ownHeadOf(words)
  const said = words.trim().slice(head.length)
  const ends = (rest: string): boolean => rest === '' || rest.startsWith(', ') || rest.startsWith(' - ')
  const code = `${line.code} `
  const colour = ` - ${line.colour}`
  const at = line.code !== '' && line.colour !== '' && said.startsWith(code) ? said.indexOf(colour, code.length + 1) : -1
  if (at > 0 && ends(said.slice(at + colour.length))) {
    const middle = said.slice(code.length, at)
    const name = nameAtStart(middle, line.names)
    return { head, begins: 'CODE', known: name !== null, added: middle.slice((name ?? middle).length), tail: said.slice(at + colour.length) }
  }
  const name = nameAtStart(said, line.names)
  const short = name === null || line.colour === '' ? null : `${name}, ${line.colour}`
  return short !== null && said.startsWith(short) && ends(said.slice(short.length)) ? { head, begins: 'NAME', known: true, added: '', tail: said.slice(short.length) } : null
}

/**
 * The words of a line that takes another product or another colour: the name and the colour in them are the new ones, and what stands behind them
 * stays. `look`: a person wrote something of it, or all of it, so somebody looks if it is still right. Words that name neither stay as they are.
 */
export function wordsMovedTo(words: string, line: LineWordsOf, to: { readonly code: string; readonly name: string; readonly colour: string }): { readonly words: string; readonly look: boolean } {
  const parts = unwrittenWordsOf(words, line)
  if (parts === null || !parts.known) return { words, look: true }
  return { words: `${parts.head}${parts.begins === 'CODE' ? `${to.code} ${to.name}${parts.added} - ${to.colour}${parts.tail}` : `${to.name}, ${to.colour}${parts.tail}`}`, look: parts.added !== '' || !OWN_TAIL.test(parts.tail) }
}
