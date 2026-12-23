import { describe, expect, it } from 'vitest'
import { COUNTRY_CODES } from '../parties/geo'
import { designProblems, readyDesign, type PaperDesign, type Row } from '../documents/look/design'
import { companyCode, companyStart, companyTaxNumber, currenciesFor, freeCompanyCode, freeSiteCode, siteNameOf, TIME_ZONES } from './start'
import { lookForAnotherCompany } from './look'

describe('what a new company starts with', () => {
  it('money of the company beside it, the clock of its country, the language of its country', () => {
    expect(companyStart('PK', { currency: 'EUR', timezone: 'Europe/Rome' })).toEqual({ currency: 'EUR', timezone: 'Asia/Karachi', locale: 'en' })
    expect(companyStart('it', null)).toEqual({ currency: 'EUR', timezone: 'Europe/Rome', locale: 'it' })
    expect(companyStart('ZW', { currency: 'USD', timezone: 'Asia/Karachi' })).toEqual({ currency: 'USD', timezone: 'Asia/Karachi', locale: 'en' })
  })

  it('its own money can be chosen, never the only choice', () => {
    expect(currenciesFor('PK')).toEqual(['EUR', 'PKR', 'USD', 'GBP'])
    expect(currenciesFor('IT')).toEqual(['EUR', 'USD', 'GBP'])
  })

  it('every clock is one this machine knows, of a country the app knows', () => {
    for (const [country, zone] of Object.entries(TIME_ZONES)) {
      expect(COUNTRY_CODES).toContain(country)
      expect(() => new Intl.DateTimeFormat('en', { timeZone: zone }), zone).not.toThrow()
    }
  })

  it('one tax number: a VAT number in the EU, checked; elsewhere the number of its country as it is written', () => {
    expect(companyTaxNumber('IT', ' 12345670009 ')).toEqual({ vatNumber: 'IT12345670009', fiscalCode: null, problem: null })
    expect(companyTaxNumber('IT', '12345670008').problem).toMatch(/check digit/)
    expect(companyTaxNumber('DE', '12345').problem).toMatch(/DE and 9 digits/)
    expect(companyTaxNumber('PK', '1234567-8')).toEqual({ vatNumber: null, fiscalCode: '1234567-8', problem: null })
    expect(companyTaxNumber('GB', 'gb123456789')).toEqual({ vatNumber: 'GB123456789', fiscalCode: null, problem: null })
    expect(companyTaxNumber('IT', '  ')).toEqual({ vatNumber: null, fiscalCode: null, problem: null })
  })

  it('a short code from the name, never asked: the first letters, without the legal form', () => {
    expect(companyCode('Seed B')).toBe('SB')
    expect(companyCode('Seed Leather Works Pvt. Ltd.')).toBe('SLW')
    expect(companyCode('Cuoieria Finta S.r.l.')).toBe('CF')
    expect(companyCode('Motoline')).toBe('MOT')
    expect(companyCode('Città Élite')).toBe('CE')
    expect(companyCode('Seed 2')).toBe('S2')
    expect(companyCode('Ltd')).toBe('LTD')
    expect(companyCode('سیالکوٹ')).toBe('')
  })

  it('the first free code; a code in use gets a number behind it', () => {
    expect(freeCompanyCode('Seed B', new Set())).toBe('SB')
    expect(freeCompanyCode('Seed B', new Set(['SB', 'SB2']))).toBe('SB3')
    expect(freeCompanyCode('سیالکوٹ', new Set(['C']))).toBe('C2')
    expect(freeSiteCode('SB', new Set())).toBe('SB1')
    expect(freeSiteCode('SB', new Set(['SB1']))).toBe('SB2')
    expect(siteNameOf(' Seed B ', ' Sialkot ')).toBe('Seed B, Sialkot')
    expect(siteNameOf('Seed B', '')).toBe('Seed B')
  })
})

describe("another company's papers: the same look, none of its words", () => {
  const row = (id: string, thing: Row['cells'][number]['thing'], beside: Row['cells'] = []): Row => ({ id, cells: [{ at: 0, span: 6, thing }, ...beside] })
  const ready = readyDesign('BAND')
  const own: PaperDesign = {
    ...ready,
    letters: 'BOOK',
    colour: null,
    top: [
      row('o1', { id: 'o1a', kind: 'text', words: { it: 'Via Finta 1, Milano', en: '1 Made-up Street, Milan' }, size: 9, bold: false, italic: false, ink: 'TEXT' }),
      row('o2', { id: 'o2a', kind: 'line', thick: true, mine: true }, [{ at: 6, span: 6, thing: { id: 'o2b', kind: 'picture', fileId: '019a0000-0000-7000-8000-000000000001', height: 20 } }]),
      ...ready.top,
    ],
    papers: { ...ready.papers, INVOICE: { ...ready.papers.INVOICE, after: [row('o3', { id: 'o3a', kind: 'signature', words: { it: 'Il titolare', en: 'The owner' } }), ...ready.papers.INVOICE.after] } },
  }

  it('drops typed words, pictures and signature words; keeps letters, lines, places and the colour as a value', () => {
    const next = lookForAnotherCompany(own, '#7a1f1f')
    const text = JSON.stringify(next)
    expect(text).not.toContain('Finta')
    expect(text).not.toContain('Made-up')
    expect(text).not.toContain('titolare')
    expect(text).not.toContain('fileId')
    expect(next.letters).toBe('BOOK')
    expect(next.colour).toBe('#7a1f1f')
    expect(next.top.find((entry) => entry.id === 'o2')?.cells).toHaveLength(1)
    expect(next.top.some((entry) => entry.id === 'o1')).toBe(false)
    expect(designProblems(next)).toEqual([])
  })

  it('drops a column of their own and a typed name of a column; the sheet stays full and right', () => {
    const lines = own.papers.QUOTE.lines
    const [first, ...others] = lines.columns
    const renamed = [{ ...first!, width: first!.width - 100, label: { it: 'Codice per Marca Finta', en: 'Code for Made-up Brand' } }, ...others, { key: 'own:x1' as const, width: 100, label: { it: 'Nota Finta', en: 'Made-up note' } }]
    const next = lookForAnotherCompany({ ...own, papers: { ...own.papers, QUOTE: { ...own.papers.QUOTE, lines: { ...lines, columns: renamed } } } }, null)
    expect(JSON.stringify(next)).not.toMatch(/Finta|Made-up/)
    expect(next.papers.QUOTE.lines.columns.map((column) => column.key)).toEqual(lines.columns.map((column) => column.key))
    expect(next.papers.QUOTE.lines.columns.reduce((sum, column) => sum + column.width, 0)).toBe(1000)
    expect(designProblems(next)).toEqual([])
  })

  it('a look that no longer says all a paper needs gives the ready look of its style', () => {
    const broken: PaperDesign = { ...own, top: own.top.slice(0, 1) }
    expect(lookForAnotherCompany(broken, null)).toEqual({ ...ready, letters: 'BOOK', colour: null })
    expect(lookForAnotherCompany({ ...broken, style: 'BEFORE' }, null).style).toBe('CLEAR')
  })
})
