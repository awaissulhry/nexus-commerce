import { describe, expect, it } from 'vitest'
import { ALONE_DOORS, ALONE_KINDS, ALONE_LIST, ALONE_WORDS, doorsAfter, doorsUpTo, mayAlone, mayBeAlone, sameName } from './alone'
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
    for (const kind of ['BRAND_OVERRIDE', 'CREDIT_OVERRIDE', 'CREDIT_WITHOUT_RETURN', 'PURCHASE_ORDER_COMPLIANCE', 'NOT_A_KIND']) expect(mayBeAlone(kind), kind).toBe(false)
    for (const kind of Object.keys(ALONE_KINDS)) expect(APPROVAL_TASK_KINDS).toContain(kind)
  })

  it('the yes is to the list that was shown: a door of a later list stays shut until they said yes to that one too', () => {
    expect(mayBeAlone('PURCHASE_ORDER', 1)).toBe(true)
    for (const kind of ['SUPPLIER_BANK_CHANGE', 'MATERIAL_SUBSTITUTION', 'COUNT_VARIANCE']) expect([mayBeAlone(kind, 1), mayBeAlone(kind, 2)], kind).toEqual([false, true])
    expect(mayBeAlone('PURCHASE_ORDER', 0)).toBe(false)
    expect(doorsUpTo(1)).not.toContain('BANK_ACCOUNTS')
    expect(doorsAfter(1)).toContain('BANK_ACCOUNTS')
    expect([...doorsUpTo(1), ...doorsAfter(1)].sort()).toEqual(Object.keys(ALONE_DOORS).sort())
    expect(doorsAfter(ALONE_LIST)).toEqual([])
  })

  it('the words of the record say that one person did both, and never that somebody else looked', () => {
    for (const words of [ALONE_WORDS.record, ALONE_WORDS.made]) {
      expect(words.en).toMatch(/by the same person: nobody else in the company could\.$/)
      expect(words.it).toMatch(/dalla stessa persona: nell’azienda nessun altro poteva\.$/)
    }
  })
})
