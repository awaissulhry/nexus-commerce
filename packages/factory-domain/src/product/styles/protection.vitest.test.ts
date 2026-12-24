import { describe, expect, it } from 'vitest'
import { protectionCheck, protectionLost } from './protection'

describe('a product that loses its protection', () => {
  it('all of it, or the certificate that everything of it needs; never on the way up', () => {
    for (const from of ['CATEGORY_I', 'CATEGORY_II', 'CATEGORY_III'] as const) expect(protectionLost(from, 'NOT_PPE'), from).toBe('ALL')
    for (const from of ['CATEGORY_II', 'CATEGORY_III'] as const) expect(protectionLost(from, 'CATEGORY_I'), from).toBe('CERTIFICATE')
    for (const [from, to] of [['NOT_PPE', 'CATEGORY_II'], ['NOT_PPE', 'NOT_PPE'], ['CATEGORY_I', 'CATEGORY_II'], ['CATEGORY_I', 'CATEGORY_I'], ['CATEGORY_II', 'CATEGORY_III'], ['CATEGORY_III', 'CATEGORY_II']] as const) expect(protectionLost(from, to), `${from} ${to}`).toBeNull()
  })
  it('is passed with a reason by who keeps the declarations, by nobody else; in both languages, and each says what is lost', () => {
    for (const lost of ['ALL', 'CERTIFICATE'] as const) {
      expect([protectionCheck(lost, true).overridable, protectionCheck(lost, false).overridable]).toEqual([true, false])
      for (const may of [true, false]) expect(protectionCheck(lost, may).said).toEqual({ en: protectionCheck(lost, may).words, it: expect.stringMatching(/protettiv/) })
    }
    expect(protectionCheck('CERTIFICATE', true).words).toMatch(/certificate/)
    expect(protectionCheck('ALL', true).words).toMatch(/return/)
  })
})
