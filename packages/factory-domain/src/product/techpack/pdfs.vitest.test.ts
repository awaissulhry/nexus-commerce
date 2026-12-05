import { describe, expect, it } from 'vitest'
import { changesSince, countsAsChange, historyWords, isSuperseded, newestPerReader, nextLabel, pdfLabels, pdfRows, type HistoryFacts, type PdfFacts } from './pdfs'

/**
 * owr-s4-7s step 3 (round 38 "PDFs made", techNextV, techSuper, techCounts): the PDFs of a style, pure — labels N.x, Superseded,
 * Draft revision, the newest PDF of each reader, and what changed since it (never a cost, an ask, a PDF or a status). Made-up ids.
 */

const pdf = (id: string, revision: number, version: number, audience: PdfFacts['audience'], language: string, createdAt: string, releasedAt: string | null = null): PdfFacts => ({
  id,
  revisionId: `r${revision}`,
  revision,
  version,
  audience,
  language,
  createdAt,
  releasedAt,
})

describe('the labels and the marks', () => {
  const pdfs = [
    pdf('a', 1, 1, 'INTERNAL', 'en', '2026-11-01T10:00:00.000Z', '2026-11-05T09:00:00.000Z'),
    pdf('b', 1, 2, 'INTERNAL', 'en', '2026-11-02T10:00:00.000Z', '2026-11-05T09:00:00.000Z'),
    pdf('c', 1, 3, 'SUBCONTRACTOR', 'it', '2026-11-03T10:00:00.000Z', '2026-11-05T09:00:00.000Z'),
    pdf('d', 1, 4, 'INTERNAL', 'en', '2026-11-06T10:00:00.000Z', '2026-11-05T09:00:00.000Z'),
    pdf('e', 2, 1, 'INTERNAL', 'en', '2026-11-20T10:00:00.000Z'),
  ]

  it('labels 1.0, 1.1 … across readers; a new revision starts at N.0 (walk 131)', () => {
    expect(Object.fromEntries(pdfLabels(pdfs))).toEqual({ a: '1.0', b: '1.1', c: '1.2', d: '1.3', e: '2.0' })
    expect(nextLabel(2, 1)).toBe('2.1')
  })

  it('marks Superseded only by a newer PDF of the same reader and language (any revision); a Workshop PDF supersedes no Factory one', () => {
    const rows = pdfRows(pdfs)
    expect(rows.map((row) => [row.label, row.superseded])).toEqual([
      ['2.0', false],
      ['1.3', true],
      ['1.2', false],
      ['1.1', true],
      ['1.0', true],
    ])
    expect(isSuperseded(pdfs[2]!, pdfs)).toBe(false)
  })

  it('marks a PDF made before its revision\'s release as made on a draft', () => {
    const rows = new Map(pdfRows(pdfs).map((row) => [row.id, row.draft]))
    expect(rows.get('a')).toBe(true)
    expect(rows.get('d')).toBe(false)
    expect(rows.get('e')).toBe(true)
  })

  it('finds the newest PDF of each reader', () => {
    expect(newestPerReader(pdfs).map((entry) => entry.id)).toEqual(['e', 'c'])
  })
})

describe('what changed since a PDF (techCounts)', () => {
  const at = (minute: number) => `2026-11-30T10:${String(minute).padStart(2, '0')}:00.000Z`
  const rows: HistoryFacts[] = [
    { action: 'product.pictures.update', recordType: 'StyleImage', at: at(5), by: 'Dina Designer', after: { pins: { added: [3], moved: [1], changed: [], out: [2], back: [], removed: [] } } },
    { action: 'product.artwork.change', recordType: 'StyleArtwork', at: at(6), by: 'Otto Owner', after: { letter: 'B' } },
    { action: 'product.artwork.takeOut', recordType: 'StyleArtwork', at: at(7), by: 'Otto Owner', after: { name: 'Sponsor patch' } },
    { action: 'costing.keepCost', recordType: 'Style', at: at(8), by: 'Otto Owner', after: { mode: 'KEPT' } },
    { action: 'product.techpack.make', recordType: 'StyleRevision', at: at(9), by: 'Otto Owner', after: {} },
    { action: 'product.pictures.order', recordType: 'StyleImage', at: at(10), by: 'Dina Designer', after: {} },
    { action: 'product.bom.lines.update', recordType: 'StyleRevision', at: at(11), by: null, after: {} },
    { action: 'product.artwork.add', recordType: 'StyleArtwork', at: at(1), by: 'Otto Owner', after: {} },
  ]

  it('counts a pin, a logo row, a material line; never a cost, a PDF, the pictures\' order', () => {
    expect(countsAsChange({ action: 'costing.keepCost' })).toBe(false)
    expect(countsAsChange({ action: 'product.techpack.make' })).toBe(false)
    expect(countsAsChange({ action: 'product.pictures.order' })).toBe(false)
    expect(countsAsChange({ action: 'product.artwork.add' })).toBe(true)
    // owr-s5-f5 (row 8): "It is checked" is no change of a tech pack page; the material list's own rows still are.
    expect(countsAsChange({ action: 'product.bom.ceChecked' })).toBe(false)
    expect(countsAsChange({ action: 'product.bom.removeLine' })).toBe(true)
  })

  it('says each change in words, one line for one thing, newest first, after the PDF only', () => {
    expect(changesSince(rows, at(2)).map((line) => line.text)).toEqual(['Bom lines update', 'Logo taken out · Sponsor patch', 'Logo changed · Logo B', 'Pin added · pin 3', 'Pin moved · pin 1', 'Pin taken out · pin 2'])
    expect(changesSince(rows, at(2))[1]).toMatchObject({ by: 'Otto Owner', at: at(7) })
    expect(historyWords({ action: 'product.pictures.update', recordType: 'StyleImage', at: at(1), by: null, after: { pins: { added: [4, 5] } } })).toEqual(['Pins added · pins 4, 5'])
    expect(historyWords({ action: 'product.pictures.update', recordType: 'StyleImage', at: at(1), by: null, after: { caption: 'x' } })).toEqual(['Picture changed'])
  })

  it('never carries an amount: the words come from the action, not from the audit row\'s values', () => {
    const money = changesSince([{ action: 'product.styles.update', recordType: 'Style', at: at(30), by: null, after: { listPrice: { $money: 'price', value: '420.00' } } }], at(2))
    expect(JSON.stringify(money)).not.toMatch(/420/)
  })
})
