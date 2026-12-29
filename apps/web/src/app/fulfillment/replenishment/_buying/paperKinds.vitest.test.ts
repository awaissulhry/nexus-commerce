/** Buying — the kind of a paper of an order: it decides who may open it. All names are invented. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PAPER_KINDS, isClosedPaper, kindFromName, paperGroups, paperWord } from './paperKinds'

const api = (path: string) => readFileSync(join(process.cwd(), '../api/src', path), 'utf8')
const setIn = (text: string, name: string) => [...new RegExp(`${name} = new Set\\(\\[([^\\]]*)\\]`).exec(text)![1].matchAll(/'([A-Z]+)'/g)].map((m) => m[1]).sort()

describe('🔴 the kind of a file of an order to a supplier', () => {
  it('is one the server takes, and is closed here exactly when the server closes it', () => {
    expect(PAPER_KINDS.map((k) => k.code).sort()).toEqual(setIn(api('routes/fulfillment.routes.ts'), 'ALLOWED_ATTACHMENT_KINDS'))
    const closed = setIn(api('services/buying/order-files.ts'), 'PAPERS_WITH_PRICES')
    expect([...PAPER_KINDS.map((k) => k.code), 'INVOICE', 'PROFORMA', 'PACKING_LIST', 'PHOTO'].filter(isClosedPaper).sort()).toEqual(closed)
  })
  it('is read from the name: a packing list is open, a paper with prices stays closed', () => {
    const read = (...names: string[]) => names.map((n) => kindFromName(n, true))
    expect(read('Packing list 2231.pdf', 'PackingList_T1.pdf', 'packinglist.pdf', 'DDT-88.pdf', 'Lieferschein 4.pdf')).toEqual(Array(5).fill('OTHER'))
    expect(read('Quotation (3).pdf', 'preisliste_2026.xlsx', 'Fattura 12.pdf', 'proforma.pdf', 'Offerta giacche.pdf')).toEqual(Array(5).fill('QUOTE'))
    expect(read('Contract signed.pdf', 'FNSKU labels.pdf', 'etichette.zip')).toEqual(['CONTRACT', 'LABEL', 'LABEL'])
    // Both in one name: the closed one counts.
    expect(read('Invoice and packing list.pdf', 'DDT con prezzi.pdf')).toEqual(['QUOTE', 'QUOTE'])
    // Nothing in the name: the server decides, as before (a PDF is closed).
    expect(read('scan0001.pdf', 'IMG_2231.jpg', 'laboffer.pdf', '')).toEqual([null, null, null, null])
  })
  it('who may not see what we pay: their file stays as the server takes it, and no closed kind is offered', () => {
    expect([kindFromName('Quotation.pdf', false), kindFromName('Packing list.pdf', false)]).toEqual([null, 'OTHER'])
    expect(paperGroups('OTHER', false).flatMap((g) => g.kinds.map((k) => k.code))).toEqual(['OTHER', 'LABEL', 'ART'])
  })
  it('the list says beside the closed kinds who can open them, and keeps the kind of an old file', () => {
    const groups = paperGroups('QUOTE', true)
    expect(groups.map((g) => [g.label, g.kinds.map((k) => k.code)])).toEqual([['Everybody can open it', ['OTHER', 'LABEL', 'ART']], ['Only for people who see what we pay', ['QUOTE', 'CONTRACT', 'EMAIL']]])
    expect(paperGroups('PROFORMA', true)[1].kinds.map((k) => k.code)).toEqual(['QUOTE', 'CONTRACT', 'EMAIL', 'PROFORMA'])
    expect(paperGroups('PACKING_LIST', true)[0].kinds.at(-1)).toEqual({ code: 'PACKING_LIST', word: 'Packing list' })
    expect([paperWord('QUOTE'), paperWord('INVOICE'), paperWord('SOMETHING'), paperWord(undefined)]).toEqual(['Quote or other prices', 'Invoice', 'Paper', 'Paper'])
  })
})
