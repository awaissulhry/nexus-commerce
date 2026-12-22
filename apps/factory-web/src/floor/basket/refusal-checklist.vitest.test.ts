import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { FLOOR_REFUSALS, problemWordsOf, refusalWordsOf } from './refusal'

/**
 * Fix round 21 Dec (FR-4, R3 #2): a Done or Passed while a quality point is still open was refused CHECKLIST_OPEN, and the floor said
 * its one sentence for codes it does not know ("This cannot be done now. Ask your team leader.") — untrue: the person only had a point
 * left to tick. The quality check's three refusals (CHECKLIST_OPEN, CHECKLIST_REPORTED, CHECKLIST_STEP_UNKNOWN) now say what happened
 * and what to do, in en, it and ur — never the office's English, a bundle code or the code.
 */
const CODES = ['CHECKLIST_OPEN', 'CHECKLIST_REPORTED', 'CHECKLIST_STEP_UNKNOWN', 'NOTHING_TO_CHECK'] as const
const RAW = 'Bundle BN-EX-0001J2-2: 2 steps are not ticked yet (Seams, Zip).'
const translators = (['en', 'it', 'ur'] as const).map((locale) => [locale, createTranslator(locale === 'ur' ? 'en' : locale, messagesFor(locale, ['floor-basket'])['floor-basket']!)] as const)

describe('FR-4 R3 #2 — the quality check\'s refusals in the floor\'s own words', () => {
  it('the codes are floor refusals', () => {
    for (const code of CODES) expect(FLOOR_REFUSALS, code).toContain(code)
  })

  it('each says its own sentence, not the one for unknown codes, in en, it and ur', () => {
    for (const [locale, tb] of translators) {
      for (const code of CODES) {
        const words = refusalWordsOf(code, tb)
        expect(words, `${locale} ${code}`).toBeTruthy()
        expect(words, `${locale} ${code}`).not.toBe(tb('refused.other'))
        expect(words, `${locale} ${code}`).not.toBe(`refused.${code}`)
        expect(words, `${locale} ${code}`).not.toMatch(/BN-|Op \d|[A-Z]{3,}_[A-Z]/)
      }
    }
  })

  it('Urdu has its own words (not the English fallback)', () => {
    const en = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
    const ur = createTranslator('en', messagesFor('ur', ['floor-basket'])['floor-basket']!)
    for (const code of CODES) expect(refusalWordsOf(code, ur), code).not.toBe(refusalWordsOf(code, en))
  })

  it('CHECKLIST_OPEN tells the person to tick the points, then tap again (true for Done and for Passed)', () => {
    const [, tb] = translators[0]!
    const words = problemWordsOf({ kind: 'refused', code: 'CHECKLIST_OPEN', message: RAW, fix: 'Tick the steps, then Finish.' }, tb)
    expect(words).toBe('A quality point is not ticked yet. Tick every point and take every photo, then tap again.')
    expect(words).not.toContain('Passed')
    const [, tbIt] = translators[1]!
    expect(refusalWordsOf('CHECKLIST_OPEN', tbIt)).toContain('spunta')
    expect(refusalWordsOf('CHECKLIST_REPORTED', tbIt)).toContain('capo squadra')
  })
})
