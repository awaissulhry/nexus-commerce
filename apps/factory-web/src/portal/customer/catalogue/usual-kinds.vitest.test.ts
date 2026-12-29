import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { NEW_DESIGN_KINDS } from './model'

/** A new factory has no kinds of goods of its own. "New product" said then that they cannot be read now: untrue, and a dead end for ever. */
describe('a customer’s new product in a factory with no kinds of its own', () => {
  it('offers the usual six, which the server takes by their word, each with a word in both languages', () => {
    const source = readFileSync(new URL('./use-model-styles.ts', import.meta.url), 'utf8')
    expect(source).toContain('if (kinds.length > 0) return kinds.map(')
    expect(source).toContain('return NEW_DESIGN_KINDS.map(')
    // The window opens from the pages of the orders, which do not carry the catalogue page's words: they are read by name.
    expect(source).toContain('readsLists(KIND_WORDS)')
    expect(source).not.toContain("useT('portal-product')")
    expect(source).toContain('kindId.startsWith(USUAL) ? { kind: kindId.slice(USUAL.length) } : { productTypeId: kindId }')
    for (const locale of ['it', 'en'] as const) for (const kind of NEW_DESIGN_KINDS) expect(CATALOGUE[locale]['portal-product']![`newDesign.kind.${kind}`], `${locale} ${kind}`).toBeTruthy()
  })
})
