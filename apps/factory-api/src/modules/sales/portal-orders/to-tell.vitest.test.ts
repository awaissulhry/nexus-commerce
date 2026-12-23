import { describe, expect, it } from 'vitest'
import { toTellOf } from './to-tell'

/** What only the customer can still say about a line: nothing is asked that has no answer. */

const facts = { choices: new Set(['many-leathers']), inWork: new Set(['on-the-table']) }
const line = (over: Partial<Parameters<typeof toTellOf>[0]> = {}) => ({ id: 'l1', styleId: null, words: 'Jacket like the last one', garmentType: null, material: null, sizes: null, ...over })

describe('what a line still asks its customer', () => {
  it('own words: the leather and the sizes; a T-shirt has no leather to choose', () => {
    expect(toTellOf(line(), facts)).toEqual(['leather', 'sizes'])
    expect(toTellOf(line({ words: 'Team T-shirt, black' }), facts)).toEqual(['sizes'])
    expect(toTellOf(line({ words: 'Black, with our logo', garmentType: 'T-shirt', sizes: 'M 3' }), facts)).toEqual([])
  })
  it('a product: only when it is offered in more than one; nothing once the factory works on the line', () => {
    expect(toTellOf(line({ styleId: 'many-leathers' }), facts)).toEqual(['leather', 'sizes'])
    expect(toTellOf(line({ styleId: 'one-leather' }), facts)).toEqual(['sizes'])
    expect(toTellOf(line({ id: 'on-the-table' }), facts)).toEqual([])
  })
})
