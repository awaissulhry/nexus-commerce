import { describe, expect, it } from 'vitest'
import { amazonBlocker, amazonForms, firstForm, formWords, type AmazonForm } from './amazonFile'

const form = (id: string, more: Partial<AmazonForm> = {}): AmazonForm => ({ id, channel: 'AMAZON', marketplace: 'IT', formKind: 'AMAZON_TEMPLATE', formKey: 'COAT+PANTS', status: 'ACTIVE', version: 1, ...more })
describe('Amazon’s own file', () => {
  it('🔴 offers only templates in use, and the one of the country on screen first', () => {
    const forms = amazonForms([form('a'), form('b', { status: 'DRAFT' }), form('c', { channel: 'EBAY', formKind: 'EBAY_WORKBOOK' as never }), form('d', { marketplace: 'DE' })])
    expect(forms.map((f) => f.id)).toEqual(['d', 'a']); expect([firstForm(forms, 'IT'), firstForm(forms, 'FR')]).toEqual(['a', ''])
    expect(formWords(forms[1])).toBe('Amazon IT · Coat, Pants')
  })
  it('says what is missing', () => {
    expect([amazonBlocker(null, '', []), amazonBlocker([], '', ['A']), amazonBlocker([form('a')], '', ['A']), amazonBlocker([form('a')], 'a', []), amazonBlocker([form('a')], 'a', ['A'])]).toEqual(['One moment…', 'Nexus has no template of Amazon yet. Upload it once.', 'Choose the template.', 'Choose at least one product.', null])
  })
})
