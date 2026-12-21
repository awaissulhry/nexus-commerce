import { describe, expect, it } from 'vitest'
import { gridRowWords, invalidRowWords } from './grid'
import { CONFIRM_WORDS } from './office'

/**
 * PR-25 (faults found while filming, office side): a refused row of the lines grid says WHY — never only "This row is not valid." — in both
 * languages and in its door's voice; and the office's Confirm says "not in this customer's catalogue", never "no longer" (the office may
 * name a style of our range this customer was never offered). Written, not run (Owner rule: the end check runs it).
 */
describe('PR-25: the words of an INVALID row name its reason', () => {
  it('a product the customer may not order: "your catalogue" in the portal, "this customer" in the office (no other customer named)', () => {
    expect(invalidRowWords({ path: 'body/rows/0/styleId', message: 'Not a style of your catalogue.' }, 'portal')).toEqual({
      it: 'Questo prodotto non è nel vostro catalogo: sceglietene uno dall’elenco, o scrivetelo con parole vostre.',
      en: 'This product is not in your catalogue: pick one from the list, or write it in your own words.',
    })
    expect(invalidRowWords({ path: 'body/rows/3/styleId', message: 'Not a style of your catalogue.' }, 'office')).toEqual({
      it: 'Questo cliente non può ordinare questo prodotto: scegline uno dall’elenco, o scrivilo a parole.',
      en: 'This customer cannot order this product: pick one from the list, or write it in words.',
    })
  })
  it('a colour the product does not have, and a garment type the factory does not make, are said as such', () => {
    expect(invalidRowWords({ path: 'body/rows/1/colourwayId', message: 'Not an available colour of ST-0011.' }, 'portal').en).toBe('This colour is not available for this product: pick another, or write the colour in words.')
    expect(invalidRowWords({ path: 'body/rows/1/colourwayId', message: 'Not an available colour of ST-0011.' }, 'office').it).toBe('Questo colore non è disponibile per questo prodotto: scegline un altro, o scrivi il colore a parole.')
    expect(invalidRowWords({ path: 'body/rows/2/garmentType', message: 'Not a garment type we make.' }, 'portal').en).toBe('The factory does not make this garment type: pick one from the list.')
  })
  it('any other issue is said as the server says it, after "This row is not valid:"; no issue at all keeps the plain words', () => {
    expect(invalidRowWords({ path: 'body/rows/0/note', message: "A line's note is at most 500 characters." }, 'office')).toEqual({
      it: "Questa riga non è valida: A line's note is at most 500 characters.",
      en: "This row is not valid: A line's note is at most 500 characters.",
    })
    expect(invalidRowWords(undefined, 'portal')).toEqual(gridRowWords('INVALID'))
    expect(invalidRowWords({ path: 'body/rows/0', message: '  ' }, 'portal')).toEqual(gridRowWords('INVALID'))
  })
  it('never leaves a placeholder in its words', () => {
    for (const door of ['portal', 'office'] as const)
      for (const field of ['styleId', 'colourwayId', 'garmentType', 'note'])
        for (const words of Object.values(invalidRowWords({ path: `body/rows/0/${field}`, message: 'x' }, door))) expect(words).not.toMatch(/[{}]/)
  })
})

describe('PR-25: the office’s Confirm about a style the catalogue does not offer', () => {
  it('says "not in this customer’s catalogue" (true for a style never offered and for one taken off), never "no longer"', () => {
    expect(CONFIRM_WORDS.STYLE_NOT_SOLD([2])).toBe("Line 2: the style is not in this customer's catalogue.")
    expect(CONFIRM_WORDS.STYLE_NOT_SOLD([1, 3])).not.toContain('no longer')
  })
})
