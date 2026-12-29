import type { Words } from '../change-requests/rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * s2-lines-tabs (session 2 PR 3, the lead's decision of 2026-12-17): a design the customer started in its portal ("New…") is a DRAFT with no
 * colour and no sizes, and its line could not be confirmed by a person who may not manage the products. The Confirm — of a draft, and of the
 * new lines asked after it — completes that ONE design: the colour of its rows only when it has no colour at all, the sizes they ask only when
 * its size range is empty. It stays a draft. The warning says first what is added, under its own code (the API: apps/factory-api
 * sales/other-products/own-design). Pure, and of nothing else (every page's "Do it anyway…" window reads it).
 */
export const OWN_DESIGN_COMPLETED = 'OWN_DESIGN_COMPLETED'

/** The colour of a row that says none, in the customer's language. */
export const DESIGN_COLOUR_AS_ASKED: Words = Object.freeze({ it: 'Come richiesto', en: 'As asked' })

/** What a Confirm adds to one design; nothing in one of them: it is not touched. */
export interface DesignAdds {
  /** The design's code. */
  readonly code: string
  readonly colours: readonly string[]
  readonly sizes: readonly string[]
}

/** A colour's name between its quotes (its own quotes never end them). */
const quoted = (name: string): string => `“${name.replace(/[“”]/g, "'")}”`
const listOf = (values: readonly string[], singular: string, plural: string): string[] => (values.length === 0 ? [] : [`${values.length === 1 ? singular : plural} ${values.join(', ')}`])

/** What going on adds, said first; one sentence for each design. */
export function ownDesignWords(designs: readonly DesignAdds[]): Words {
  const said = (design: DesignAdds, words: { readonly colour: string; readonly colours: string; readonly size: string; readonly sizes: string; readonly and: string }): string =>
    [...listOf(design.colours.map(quoted), words.colour, words.colours), ...listOf(design.sizes.map((size) => sizeShown(size)), words.size, words.sizes)].join(` ${words.and} `)
  return {
    it: designs.map((design) => `Andando avanti si aggiunge a ${design.code}, un design di questo cliente ancora in bozza: ${said(design, { colour: 'colore', colours: 'colori', size: 'taglia', sizes: 'taglie', and: 'e' })}. Resta una bozza.`).join(' '),
    en: designs.map((design) => `Going on adds to ${design.code}, this customer’s own draft design: ${said(design, { colour: 'colour', colours: 'colours', size: 'size', sizes: 'sizes', and: 'and' })}. It stays a draft.`).join(' '),
  }
}

const SAID = /Going on adds to (.+?), this customer’s own draft design: (?:colours? (“[^“”]*”(?:, “[^“”]*”)*))?(?: and )?(?:sizes? (.+?))?\. It stays a draft\./g

/** The API says a warning in English: the same in the reader's language; null: not this warning. */
export function ownDesignIn(words: string, locale: 'it' | 'en'): string | null {
  const designs = [...words.matchAll(SAID)].map((found): DesignAdds => ({
    code: found[1]!,
    colours: [...(found[2] ?? '').matchAll(/“([^“”]*)”/g)].map((colour) => colour[1]!),
    sizes: found[3]?.split(', ') ?? [],
  }))
  return designs.length === 0 ? null : ownDesignWords(designs)[locale]
}

/**
 * The names of the colours a design without any gets, one for each row in its order: the row's own words, else the colour "as asked". Words
 * that differ only in their case or spaces are one colour (the first row's words).
 */
export function designColours(rows: readonly (string | null)[], locale: 'it' | 'en', maxLength: number): string[] {
  const keyOf = (name: string): string => name.toLocaleLowerCase('en').replace(/\s+/g, ' ')
  const first = new Map<string, string>()
  return rows.map((words) => {
    const name = (words?.trim() ?? '').slice(0, maxLength).trim() || DESIGN_COLOUR_AS_ASKED[locale]
    const seen = first.get(keyOf(name))
    if (seen !== undefined) return seen
    first.set(keyOf(name), name)
    return name
  })
}
