import { describe, expect, it } from 'vitest'

import { isRichText } from './richText'

describe('which long text is edited as HTML', () => {
  it('a description is; a title, keywords and care instructions are plain text', () => {
    for (const key of ['description', 'product_description', 'rich_description']) expect(isRichText(key, 'x')).toBe(true)
    for (const key of ['name', 'keywords', 'care_instructions', 'fabric_type']) expect(isRichText(key, 'Pants & gloves, 3 < 4')).toBe(false)
  })
  it('a field that holds markup already is shown as markup', () => {
    expect(isRichText('care_instructions', '<p>30 degrees</p>')).toBe(true)
    expect(isRichText('care_instructions', null)).toBe(false)
  })
})
