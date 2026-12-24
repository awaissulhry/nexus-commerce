import { describe, expect, it } from 'vitest'
import { plainField, plainMessage } from './plainMessage'

describe('plainMessage: what the readiness check says, in words', () => {
  it('a missing language names both languages, not their codes', () => {
    expect(plainMessage('en content is missing; showing it fallback.')).toBe('The English text is missing. The Italian one shows instead.')
    expect(plainMessage('Title is required by Master — de content is missing; showing it fallback.')).toBe('The German text is missing. The Italian one shows instead.')
    expect(plainMessage('fr content is missing; showing  fallback.')).toBe('The French text is missing.')
  })
  it('a field with no home and a product without a type say what to do, not what the schema does', () => {
    expect(plainMessage('Color on eBay · DE binds to no attribute of this product type.')).toBe('No eBay · DE field is chosen for Color. Choose one in Variations.')
    expect(plainMessage('Size binds to no attribute of this product type.')).toBe('No field of the channel is chosen for Size. Choose one in Variations.')
    expect(plainMessage('Product type is not set, so no channel schema can be resolved — nothing on this row has been validated')).toBe('No product type yet. Choose one first: then Nexus can check the rest.')
  })
  it('🔴 a channel with one market is named without the code of that market', () => {
    expect(plainMessage('Craft supply is required by Etsy · GLOBAL')).toBe('Craft supply is required by Etsy')
    expect(plainMessage('Color on Shopify · GLOBAL binds to no attribute of this product type.')).toBe('No Shopify field is chosen for Color. Choose one in Variations.')
  })
  it('a field reads as a word, also from a check that is older than the word', () => {
    expect(plainField('bulletPoints')).toBe('Bullet points')
    expect(plainField('Craft supply')).toBe('Craft supply')
    expect(plainField('Color')).toBe('Color')
    expect(plainMessage('brand cannot be edited on an existing Amazon listing. You can save a draft here, but cannot publish this change.')).toMatch(/^Brand cannot be edited /)
    expect(plainMessage('Review the German (de) bulletPoints before publishing.')).toBe('Review the German (de) bullet points before publishing.')
  })
  it('every other sentence, a channel’s own words above all, stays word for word', () => {
    for (const said of ['Required and empty', 'Brand is required by Amazon · IT', "The value for 'size_name' is not allowed: it content is missing; showing nothing"]) expect(plainMessage(said)).toBe(said)
  })
})
