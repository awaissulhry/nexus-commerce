import { describe, expect, it } from 'vitest'
import { ALONE_KINDS, ALONE_WORDS, mayAlone, mayBeAlone, sameName } from './alone'
import { APPROVAL_TASK_KINDS, isOwnRequest } from './rules'

describe('one person alone', () => {
  it('may say yes to their own ask only while it is switched on and nobody else could', () => {
    expect(mayAlone({ on: true, others: false })).toBe(true)
    expect(mayAlone({ on: true, others: true })).toBe(false)
    expect(mayAlone({ on: false, others: false })).toBe(false)
    expect(mayAlone({ on: false, others: true })).toBe(false)
  })

  it('knows two entries of one name as people write them', () => {
    expect(sameName('Ada Sola', ' ada  SOLA ')).toBe(true)
    expect(sameName('Ada Sola', 'Ada Solari')).toBe(false)
  })

  it('leaves the rule of the house as it is, and never opens what two people were promised for', () => {
    expect(isOwnRequest(['u-1'], 'u-1')).toBe(true)
    for (const kind of ['SUPPLIER_BANK_CHANGE', 'BRAND_OVERRIDE', 'CREDIT_OVERRIDE', 'MATERIAL_SUBSTITUTION', 'PURCHASE_ORDER_COMPLIANCE', 'NOT_A_KIND']) expect(mayBeAlone(kind), kind).toBe(false)
    for (const kind of ALONE_KINDS) expect(APPROVAL_TASK_KINDS).toContain(kind)
  })

  it('the words of the record say that one person did both, and never that somebody else looked', () => {
    for (const words of [ALONE_WORDS.record, ALONE_WORDS.made]) {
      expect(words.en).toMatch(/by the same person: nobody else in the company could\.$/)
      expect(words.it).toMatch(/dalla stessa persona: nell’azienda nessun altro poteva\.$/)
    }
  })
})
