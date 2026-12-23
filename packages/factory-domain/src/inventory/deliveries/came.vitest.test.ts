import { describe, expect, it } from 'vitest'
import { claimReasonFor, deliveryWhen, goodAndBad, hidesOfText, sharesOf, troubleText, type TroubleWords } from './came'

/** "It came…": the good and the bad part, leather by the sum or from a list, and what the supplier reads. */
describe('the numbers', () => {
  it('the bad part is taken out of what came, never more than came', () => {
    expect(goodAndBad('60', '12')).toEqual({ good: '48.0000', bad: '12.0000' })
    expect(goodAndBad('60', null)).toEqual({ good: '60.0000', bad: '0.0000' })
    expect(goodAndBad('60', '60')).toEqual({ good: '0.0000', bad: '60.0000' })
    expect(goodAndBad('60', '61')).toBeNull()
    expect(goodAndBad('0', null)).toBeNull()
    expect(goodAndBad('x', null)).toBeNull()
  })

  it('only the sum: so many hides, together exactly the sum', () => {
    expect(sharesOf('58.2', 14)).toHaveLength(14)
    expect(sharesOf('58.2', 14)!.reduce((sum, area) => sum + Math.round(Number(area) * 10_000), 0)).toBe(582_000)
    expect(sharesOf('100', 3)).toEqual(['33.3300', '33.3300', '33.3400'])
    expect(sharesOf('0.01', 3)).toBeNull()
    expect(sharesOf('10', 0)).toBeNull()
  })
})

describe('their list of hides', () => {
  it('reads one hide in a line, with its number and quality, with a comma or a point', () => {
    expect(hidesOfText('Pelle\tm2\tScelta\nT-101\t4,12\tA\nT-102;4.40;b\n 3   3,96\nTotale 12,48\n\n').hides).toEqual([
      { supplierCode: 'T-101', area: '4.12', grade: 'A' },
      { supplierCode: 'T-102', area: '4.40', grade: 'B' },
      { supplierCode: '3', area: '3.96', grade: null },
    ])
  })
  it('counts the lines it could not read', () => {
    expect(hidesOfText('our list\n4,12\nnothing here')).toEqual({ hides: [{ supplierCode: null, area: '4.12', grade: null }], skipped: 2 })
    expect(hidesOfText('')).toEqual({ hides: [], skipped: 0 })
  })
})

describe('when it comes', () => {
  it('late, today or later; a day nobody knows is later', () => {
    expect([deliveryWhen('2026-12-20', '2026-12-22'), deliveryWhen('2026-12-22', '2026-12-22'), deliveryWhen('2026-12-23', '2026-12-22'), deliveryWhen(null, '2026-12-22')]).toEqual(['LATE', 'TODAY', 'NEXT', 'NEXT'])
  })
})

describe('what the supplier reads', () => {
  const words = (over: Partial<TroubleWords> = {}): TroubleWords => ({
    language: 'en',
    orderNumber: 'SEED-PO-0031',
    paper: 'DN 4471',
    notGood: [{ name: 'Zip red, 40 cm', colour: null, code: 'Z-40', quantity: '12.0000', uom: 'PCS', fault: 'BROKEN', word: 'The slider falls off.' }],
    missing: [{ name: 'Puller', colour: 'Red', code: null, quantity: '20.0000', uom: 'PCS' }],
    ask: 'REPLACEMENT',
    word: null,
    ...over,
  })
  it('names our order, their paper, what is wrong and what is missing', () => {
    const text = troubleText(words())!
    for (const part of ['your paper DN 4471', 'our order SEED-PO-0031', '- 12 pcs Zip red, 40 cm (code Z-40): broken or faulty. The slider falls off.', 'Please send us new ones.', '- 20 pcs Puller, Red', 'The order stays open']) expect(text).toContain(part)
    expect(text).not.toMatch(/€|EUR|SO-/)
  })
  it('is Italian for who reads Italian; what is good is not said', () => {
    const text = troubleText(words({ language: 'it', missing: [], ask: 'CREDIT', word: 'Grazie.' }))!
    expect(text).toContain('Vi chiediamo una nota di credito.')
    expect(text).toContain('- 12 pz Zip red, 40 cm')
    expect(text).toContain('Grazie.')
    expect(text).not.toContain('Manca')
  })
  it('nothing is wrong: nobody is written to', () => {
    expect(troubleText(words({ notGood: [], missing: [] }))).toBeNull()
  })
  it('one reason for the whole bad delivery', () => {
    expect(claimReasonFor(['WRONG_THING', 'WRONG_COLOUR'])).toBe('WRONG_ITEM')
    expect(claimReasonFor(['WRONG_THING', 'BROKEN'])).toBe('QUALITY')
  })
})
