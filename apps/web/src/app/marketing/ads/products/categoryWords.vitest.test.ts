import { describe, expect, it } from 'vitest'
import { categoryWords } from './categoryWords'

describe('the category of a product', () => {
  it('says the code of Amazon in words', () => { expect(categoryWords('CAMPING_CHAIR')).toBe('Camping chair'); expect(categoryWords('OUTERWEAR')).toBe('Outerwear') })
  it('leaves what a person wrote', () => { for (const x of ['Camping chairs', 'TV', 'Zelte & Planen', '']) expect(categoryWords(x)).toBe(x) })
})
