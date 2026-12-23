import { describe, expect, it } from 'vitest'
import { alterationSheet, sheetIsEmpty, type AlterationSheet } from './alteration-sheet'

const SHEET: AlterationSheet = {
  language: 'en',
  date: '2026-12-23' as AlterationSheet['date'],
  company: 'Seed Company A',
  number: 'REP-2026-0001',
  garment: { serial: 'SEED-SN-0001', style: 'DEMO-JKT-01 Jacket', colour: 'Black', size: 'MTM' },
  fittedOn: '2026-12-20' as AlterationSheet['date'],
  points: [{ name: 'Chest', change: '+2.0 cm' }, { name: 'Sleeve', change: '-1.0 cm' }],
  words: null,
}

describe('the alteration sheet', () => {
  it('says what to change on which garment, by its numbers, and stays with it', () => {
    const paper = alterationSheet(SHEET)
    expect(paper.facts.map((fact) => fact.value)).toEqual(['REP-2026-0001', 'SEED-SN-0001', 'DEMO-JKT-01 Jacket', 'Black', 'made to measure', '20 Dec 2026', '23 Dec 2026'])
    expect(paper.sections[0]).toMatchObject({ heading: 'What to change', table: { rows: [['Chest', '+2.0 cm', '[   ]'], ['Sleeve', '-1.0 cm', '[   ]']] } })
    expect(paper.sections.at(-1)!.lines).toEqual(['This sheet stays with the garment. When the work is done, destroy it.'])
    expect(paper.fileName).toBe('alteration-sheet-rep-2026-0001.pdf')
  })

  it('has the words the office wrote for it; with no point to change they are the work itself; with neither there is nothing to print', () => {
    expect(alterationSheet({ ...SHEET, language: 'it', words: 'Solo la fodera.\nNon il cuoio.' }).sections[1]).toMatchObject({ heading: 'Da sapere', lines: ['Solo la fodera.', 'Non il cuoio.'] })
    expect(alterationSheet({ ...SHEET, points: [], words: 'Shorten the lining.' }).sections[0]).toMatchObject({ heading: 'What to change', lines: ['Shorten the lining.'] })
    expect(sheetIsEmpty(SHEET)).toBe(false)
    expect(sheetIsEmpty({ points: [], words: '  ' })).toBe(true)
  })
})
