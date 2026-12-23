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
  /** They begin with the product's code, or with its name alone. */
  readonly begins: 'CODE' | 'NAME'
  /** What a person put behind the product's name ("Jacket, red zip"): '' when nothing. */
  readonly added: string
  /** What stands behind the colour, from its comma on (", made to measure"; ", size 50"): '' when nothing. */
  readonly tail: string
}

/** The longest of the names that the words begin with, as whole words. */
const nameAtStart = (words: string, names: readonly string[]): string | null =>
  names
    .map((name) => name.trim())
    .filter((name) => name !== '' && words.startsWith(name) && !/^[\p{L}\p{N}]/u.test(words.slice(name.length)))
    .sort((a, b) => b.length - a.length)[0] ?? null

/** The words taken apart; null: a person wrote them. A name between the code and the colour that the product does not have now is one of before. */
export function unwrittenWordsOf(words: string, line: LineWordsOf): UnwrittenWords | null {
  const said = words.trim()
  const ends = (rest: string): boolean => rest === '' || rest.startsWith(', ')
  const code = `${line.code} `
  const colour = ` - ${line.colour}`
  const at = line.code !== '' && line.colour !== '' && said.startsWith(code) ? said.indexOf(colour, code.length + 1) : -1
  if (at > 0 && ends(said.slice(at + colour.length))) {
    const middle = said.slice(code.length, at)
    return { begins: 'CODE', added: middle.slice((nameAtStart(middle, line.names) ?? middle).length), tail: said.slice(at + colour.length) }
  }
  const name = nameAtStart(said, line.names)
  const short = name === null || line.colour === '' ? null : `${name}, ${line.colour}`
  return short !== null && said.startsWith(short) && ends(said.slice(short.length)) ? { begins: 'NAME', added: '', tail: said.slice(short.length) } : null
}
