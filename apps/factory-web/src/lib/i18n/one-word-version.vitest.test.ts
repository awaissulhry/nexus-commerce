import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * One word for a state in time of a product, a rider's measures, an order, a purchase order, a quote or a repair estimate: "version" (it:
 * "versione", ur: "ورژن"). The server's sentences: factory-api product/versions/one-word. Italian "revisione" stays where it means a review.
 */
const MESSAGES = path.resolve(__dirname, '../../../messages')

/** Pages that quote a paper's own word, or tell two things apart. */
const LEFT = [
  /^compliance-techfiles:/, // the risk assessment and the technical file: papers of the law
  /^safety-reports:|^admin:perm\.sales_safety_log$/, // the accident log
  /^purchasing-subcontracting-depth:terms\./, // the signed subcontract terms
  /^piecerates:|^floor-myday:statement\./, // the earnings statement
  /^plant-chemicals:|^plant-risk:/, // a safety data sheet's revision day; "Rev. 5" as a risk document says it
  /^products-techpack:|^portal-samples:pack\./, // a tech pack has versions of its own: "version 3 of revision 2" stays readable
  /^cost-sheets:/, // a cost sheet has versions of its own too
]

type Tree = { readonly [key: string]: string | Tree }
const flat = (tree: Tree, before = ''): [string, string][] => Object.entries(tree).flatMap(([key, value]): [string, string][] => (typeof value === 'string' ? [[before + key, value]] : flat(value, `${before}${key}.`)))
const read = (locale: string) => new Map(readdirSync(path.join(MESSAGES, locale)).filter((name) => name.endsWith('.json')).flatMap((name) => flat(JSON.parse(readFileSync(path.join(MESSAGES, locale, name), 'utf8')) as Tree, `${name.slice(0, -5)}:`)))
const words = (text: string): string => text.replace(/\{\w+/g, '{')
const left = (key: string): boolean => LEFT.some((rule) => rule.test(key))

describe('one word for a version on the pages', () => {
  const en = read('en')

  it('English: no "revision", no "Rev."', () => {
    expect([...en].filter(([key, text]) => !left(key) && /\brevisions?\b|\brev\b/i.test(words(text))).map(([key, text]) => `${key} ${text}`)).toEqual([])
  })

  it('Italian: "revisione" only for a review', () => {
    // The Italian of a page that says neither "review" nor "audit" in English speaks of a version.
    const wrong = [...read('it')].filter(([key, text]) => !left(key) && /\brevision[ei]\b|\brev\b/i.test(words(text)) && !/review|audit/i.test(en.get(key) ?? ''))
    expect(wrong.map(([key, text]) => `${key} ${text}`)).toEqual([])
  })

  it('Urdu: no "نظرثانی" for a version', () => {
    expect([...read('ur')].filter(([key, text]) => !left(key) && /نظر ?ثانی/.test(text) && !/review/i.test(en.get(key) ?? '')).map(([key, text]) => `${key} ${text}`)).toEqual([])
  })
})
