import { describe, expect, it } from 'vitest'
import { alterationSheet, measureKind, sheetIsEmpty, type AlterationSheet } from './alteration-sheet'

const SHEET: AlterationSheet = {
  language: 'en',
  date: '2026-12-23' as AlterationSheet['date'],
  company: 'Seed Company A',
  number: 'REP-2026-0001',
  garment: { serial: 'SEED-SN-0001', style: 'DEMO-JKT-01 Jacket', colour: 'Black', size: 'MTM' },
  fittedOn: '2026-12-20' as AlterationSheet['date'],
  points: [{ code: 'chest', name: 'Chest', change: '+2.0 cm', noted: false }, { code: 'sleeve', name: 'Sleeve', change: '-1.0 cm', noted: true }],
  words: null,
  noted: false,
  safetyCheck: false,
}

describe('the alteration sheet', () => {
  it('says what to change on which garment, by its numbers, and stays with it', () => {
    const paper = alterationSheet(SHEET)
    expect(paper.facts.map((fact) => fact.value)).toEqual(['REP-2026-0001', 'SEED-SN-0001', 'DEMO-JKT-01 Jacket', 'Black', 'made to measure', '20 Dec 2026', '23 Dec 2026'])
    // Which measure it is stands beside the change; where the fitter noted something, whoever sews is told to ask, and the note itself is not there.
    expect(paper.sections[0]!.table!.rows).toEqual([
      ['Chest', 'body measure, all around', '+2.0 cm', '[   ]'],
      ['Sleeve', 'body measure, length', '-1.0 cm', '[   ]'],
      ['Sleeve: the fitter noted something here. Ask the office before you cut.', '', '', ''],
    ])
    expect(paper.sections.at(-1)!.lines).toEqual(['This sheet stays with the garment. When the work is done, destroy it.'])
    expect(paper.fileName).toBe('alteration-sheet-rep-2026-0001.pdf')
  })

  it('tells what else whoever sews needs: no number on the garment, a protective garment, a note about the whole', () => {
    const paper = alterationSheet({ ...SHEET, garment: { ...SHEET.garment, serial: null }, noted: true, safetyCheck: true })
    expect(paper.facts[1]!.value).toBe('none: write REP-2026-0001 on the garment')
    expect(paper.sections.at(-1)!.lines).toEqual(['The fitter noted something for the office: ask before you cut.', 'Protective garment: after the work it goes to the safety check.', 'This sheet stays with the garment. When the work is done, destroy it.'])
    expect(['Upper arm', 'inside-leg', 'riding_reach', 'crotch'].map(measureKind)).toEqual(['AROUND', 'LENGTH', 'LENGTH', 'BODY'])
  })

  it('has the words the office wrote for it; with no point to change they are the work itself; with neither there is nothing to print', () => {
    expect(alterationSheet({ ...SHEET, language: 'it', words: 'Solo la fodera.\nNon il cuoio.' }).sections[1]).toMatchObject({ heading: 'Da sapere', lines: ['Solo la fodera.', 'Non il cuoio.'] })
    expect(alterationSheet({ ...SHEET, points: [], words: 'Shorten the lining.' }).sections[0]).toMatchObject({ heading: 'What to change', lines: ['Shorten the lining.'] })
    expect(sheetIsEmpty(SHEET)).toBe(false)
    expect(sheetIsEmpty({ points: [], words: '  ' })).toBe(true)
  })
})
