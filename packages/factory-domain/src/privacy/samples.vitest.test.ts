import { describe, expect, it } from 'vitest'
import { publishProblems, requiredLanguages, textProblems } from './notices'
import { isSampleText, SAMPLE_LINES, sampleTexts, withoutSampleLine } from './samples'

/** The first texts of a company that has no notice yet: enough to publish, marked as samples, and free of the mark in one step. */
const KINDS = ['PORTAL_TERMS', 'WORKER_FLOOR', 'OFFICE_STAFF', 'PRIVACY_PUBLIC'] as const

describe('the sample texts of a notice', () => {
  it('hold every language that publishing asks for, with the company’s name and nothing left to fill', () => {
    for (const kind of KINDS) {
      const texts = sampleTexts(kind, 'Seed Company')
      expect(publishProblems({ kind, status: 'DRAFT', languages: texts.map(({ locale }) => ({ locale, hasBody: true, hasPdf: false })) }), kind).toEqual([])
      expect(texts.map((text) => text.locale), kind).toEqual(expect.arrayContaining([...requiredLanguages(kind), 'it', 'en']))
      for (const text of texts) {
        expect(textProblems(text), kind).toEqual([])
        expect(text.body).toContain('Seed Company')
        expect(text.body).not.toMatch(/[{}]/)
      }
    }
    expect(sampleTexts('WORKER_FLOOR', 'Seed Company').map((text) => text.locale)).toContain('ur')
    expect(sampleTexts('SAFETY_REPORT', 'Seed Company')).toEqual([])
  })
  it('say in their first line that they are samples; the line goes, the text stays', () => {
    for (const kind of KINDS)
      for (const { locale, body } of sampleTexts(kind, 'Seed Company')) {
        expect(body.startsWith(SAMPLE_LINES[locale])).toBe(true)
        expect(isSampleText(body)).toBe(true)
        const own = withoutSampleLine(body)
        expect(isSampleText(own)).toBe(false)
        expect(own.length).toBe(body.length - SAMPLE_LINES[locale].length - 2)
      }
    expect(isSampleText('Our own text')).toBe(false)
    expect(isSampleText(null)).toBe(false)
    expect(withoutSampleLine('Our own text\nSample. Let your adviser read it before you use it.')).toBe('Our own text\nSample. Let your adviser read it before you use it.')
  })
})
