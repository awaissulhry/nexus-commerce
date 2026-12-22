import { describe, expect, it } from 'vitest'
import { publishProblems, requiredLanguages, textProblems } from './notices'
import { isSampleText, sampleDpiaPaper, SAMPLE_LINES, sampleTexts, stillSample, withoutSampleLine } from './samples'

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
  it('are still samples without the line while nobody changed a word, whatever the company is called', () => {
    for (const kind of KINDS)
      for (const { body } of sampleTexts(kind, 'Seed (Company) & Sons S.p.A.')) {
        const bare = withoutSampleLine(body)
        expect(stillSample(kind, body)).toBe(true)
        expect(stillSample(kind, bare)).toBe(true)
        expect(stillSample(kind, `${bare}\n\nAnd one rule of our own.`)).toBe(false)
        expect(stillSample(kind, bare.replace(/\d/, '9'))).toBe(false)
      }
    expect(stillSample('PORTAL_TERMS', 'Our own rules')).toBe(false)
    expect(stillSample('SAFETY_REPORT', 'Our own rules')).toBe(false)
    expect(stillSample('PORTAL_TERMS', null)).toBe(false)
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

describe('the paper on work data', () => {
  it('is a text to print and sign, a sample by its first line, with lines for what only the company knows', () => {
    for (const locale of ['it', 'en'] as const) {
      const paper = sampleDpiaPaper(locale, 'Seed Company')
      expect(paper.line).toBe(SAMPLE_LINES[locale])
      expect(paper.title).toContain('Seed Company')
      expect(paper.parts).toHaveLength(6)
      expect(paper.sign).toHaveLength(4)
      expect(JSON.stringify(paper)).not.toContain('{company}')
      expect(paper.sign.every((line) => line.endsWith('____'))).toBe(true)
    }
  })
})
