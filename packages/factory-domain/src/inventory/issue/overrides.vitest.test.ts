import { describe, expect, it } from 'vitest'
import { heldByQuality, lawWords, lotConcessionCode, lotLawOf, oneCheckPerCode } from './overrides'

/** owr-ov-f (design/finish-audit-2026-12-03 BLOCKS F22, F23, F40): the issue's overrides, pure. */
describe('owr-ov-f: what a lot not released, a held work order and the words say', () => {
  const lot = (qualityStatus: 'RELEASED' | 'QUARANTINE' | 'BLOCKED' | 'REJECTED', crViStatus: 'NOT_REQUIRED' | 'PENDING' | 'PASS' | 'FAIL', requiresCrViTest = crViStatus !== 'NOT_REQUIRED') => ({
    qualityStatus,
    crViStatus,
    requiresCrViTest,
  })

  it('F22: only a plain quarantine or block passes; chromium VI, a PPE part, REJECTED and RELEASED never', () => {
    expect(lotConcessionCode(lot('QUARANTINE', 'NOT_REQUIRED'), false)).toBe('LOT_QUARANTINE')
    expect(lotConcessionCode(lot('BLOCKED', 'PASS'), false)).toBe('LOT_BLOCKED')
    expect(lotConcessionCode(lot('QUARANTINE', 'PENDING'), false)).toBeNull()
    expect(lotConcessionCode(lot('BLOCKED', 'FAIL'), false)).toBeNull()
    expect(lotConcessionCode(lot('QUARANTINE', 'NOT_REQUIRED'), true)).toBeNull()
    expect(lotConcessionCode(lot('REJECTED', 'NOT_REQUIRED'), false)).toBeNull()
    expect(lotConcessionCode(lot('RELEASED', 'PASS'), false)).toBeNull()
  })

  it('F40: the law only where it applies', () => {
    expect(lotLawOf(lot('QUARANTINE', 'PENDING'), true)).toBe('CR_VI')
    expect(lotLawOf(lot('QUARANTINE', 'NOT_REQUIRED'), true)).toBe('PPE')
    expect(lotLawOf(lot('BLOCKED', 'PASS'), false)).toBeNull()
    expect(lawWords('CR_VI')).toBe(' (REACH Annex XVII entry 47: chromium VI)')
    expect(lawWords('PPE')).toBe(' (a PPE part: Reg. (EU) 2016/425)')
    expect(lawWords(null)).toBe('')
  })

  it('F23: a work order a quality hold put on hold from RELEASED or IN_PROGRESS', () => {
    expect(heldByQuality({ holdRecordType: 'QualityHold', heldFromStatus: 'IN_PROGRESS' })).toBe(true)
    expect(heldByQuality({ holdRecordType: 'QualityHold', heldFromStatus: 'DRAFT' })).toBe(false)
    expect(heldByQuality({ holdRecordType: 'ProductionHold', heldFromStatus: 'RELEASED' })).toBe(false)
    expect(heldByQuality({ holdRecordType: null, heldFromStatus: null })).toBe(false)
  })

  it('lists each code once, with each sentence once', () => {
    expect(
      oneCheckPerCode([
        { code: 'QUALITY_HOLD', words: 'Held.', overridable: true },
        { code: 'LOT_QUARANTINE', words: 'Quarantine.', overridable: true },
        { code: 'QUALITY_HOLD', words: 'Held.', overridable: true },
        { code: 'QUALITY_HOLD', words: 'Order held.', overridable: true },
      ]),
    ).toEqual([
      { code: 'QUALITY_HOLD', words: 'Held. Order held.', overridable: true },
      { code: 'LOT_QUARANTINE', words: 'Quarantine.', overridable: true },
    ])
  })
  it('stays a hard stop when one of the two is hard: in both orders, and when both say the same words', () => {
    const soft = { code: 'QUALITY_HOLD', words: 'Held.', overridable: true }
    const hard = { code: 'QUALITY_HOLD', words: 'Order held.', overridable: false }
    expect(oneCheckPerCode([soft, hard]).map((check) => check.overridable)).toEqual([false])
    expect(oneCheckPerCode([hard, soft]).map((check) => check.overridable)).toEqual([false])
    expect(oneCheckPerCode([soft, { ...hard, words: soft.words }])).toEqual([{ ...soft, overridable: false }])
    expect(oneCheckPerCode([{ ...hard, words: soft.words }, soft])).toEqual([{ ...soft, overridable: false }])
  })
})
