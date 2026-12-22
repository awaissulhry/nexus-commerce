import { describe, expect, it } from 'vitest'
import { composeDocument } from '../compose'
import { attachDocumentLogo, DOCUMENT_TYPES, type CompanyLegal, type DocumentInput } from '../model'
import { DOCUMENT_LAYOUTS, MANDATORY_COLUMNS } from '../layouts'
import { arrangePaper, cellBox, factRows, sayWords, type ArrangedPaper, type ArrangedRow, type Content } from './arrange'
import { attachLooks, lookOf } from './attached'
import { BEFORE_DESIGN, designProblems, fittedWidths, lockOf, missingThings, paperDesign, READY_LOOKS, readyDesign, requiredThings, withRequired, withTemplateWords, type PaperDesign, type Row } from './design'
import { documentTypeOf, OFFERED_COLUMNS, ownWordKeys, paperOf, PAPERS, type Paper } from './papers'
import { lookSample } from './sample'
import { contrast, inkOn, readableOnWhite } from './theme'

// Every company, person, number and address here is made up.
const COMPANY: CompanyLegal = {
  legalName: 'Pelletteria Fittizia S.r.l.',
  address: { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' },
  vatNumber: 'IT12345670009',
  fiscalCode: '12345670009',
  reaOffice: 'MI',
  reaNumber: '0000001',
  shareCapital: '10000.00',
  currency: 'EUR',
  documentFooter: 'Made up for tests',
}
const DAY = '2026-12-22'

const dressed = (design: PaperDesign, paper: Paper, change: Partial<DocumentInput> = {}, language: 'it' | 'en' = 'en') => {
  const company = attachLooks({ ...COMPANY }, { [paper]: { id: null, revision: 3, design, colour: null } })
  return composeDocument({ ...lookSample(paper, language, company, DAY, false), ...change })
}
const wordsOf = (content: Content | null): string[] => {
  if (!content) return []
  if (content.type === 'words') return content.lines.map((line) => (line.value === undefined ? line.text : `${line.text} ${line.value}`))
  if (content.type === 'boxes') return content.blocks.flatMap((lines) => lines.map((line) => line.text))
  if (content.type === 'facts') return content.rows.flat().map((fact) => `${fact.label.text}=${fact.value.text}`)
  if (content.type === 'totals') return content.rows.map((row) => `${row.label}=${row.value}`)
  if (content.type === 'notices') return content.notices.map((notice) => notice.text)
  return content.type === 'signatures' ? content.captions.map((caption) => caption.text) : []
}
const kinds = (rows: readonly ArrangedRow[]): string[] => rows.map((row) => row.cells.filter((cell) => cell.content).map((cell) => cell.kind).join('+'))
const cellOf = (arranged: ArrangedPaper, kind: string) => [...arranged.top, ...arranged.after, ...arranged.foot].flatMap((row) => row.cells).find((cell) => cell.kind === kind)

describe('the nine papers', () => {
  it('are the document types, with the credit note apart from the invoice', () => {
    expect(new Set(PAPERS.map(documentTypeOf))).toEqual(new Set(DOCUMENT_TYPES))
    expect(PAPERS).toHaveLength(DOCUMENT_TYPES.length + 1)
    expect(paperOf({ type: 'INVOICE_COPY', invoice: { kind: 'TD04' } })).toBe('CREDIT_NOTE')
    expect((['TD01', 'TD02', 'TD05', 'TD24'] as const).map((kind) => paperOf({ type: 'INVOICE_COPY', invoice: { kind } }))).toEqual(['INVOICE', 'INVOICE', 'INVOICE', 'INVOICE'])
  })
  it('offer every column their own layout has, the wanted ones among them', () => {
    for (const paper of PAPERS) for (const column of DOCUMENT_LAYOUTS[documentTypeOf(paper)].columns) expect(OFFERED_COLUMNS[paper], paper).toContain(column.key)
  })
})

describe('a paper without a look', () => {
  // What stands where, for each of the nine: the paper everybody had before there were looks.
  const AFTER: Readonly<Record<Paper, string[]>> = {
    INVOICE: ['pay+totals', 'notes', 'notices'],
    CREDIT_NOTE: ['totals', 'notes', 'notices'],
    PROFORMA: ['totals', 'notes', 'notices'],
    QUOTE: ['totals', 'notes'],
    ORDER_CONFIRMATION: ['totals', 'notes'],
    DDT: ['notes', 'signatures'],
    PACKING_LIST: ['notes'],
    COMMERCIAL_INVOICE: ['totals', 'notes', 'notices'],
    PURCHASE_ORDER: ['totals', 'notes', 'notices'],
  }
  it.each(PAPERS)('%s prints as before: its parts in their order, the columns of its layout, in the old sizes', (paper) => {
    const document = composeDocument({ ...lookSample(paper, 'it', { ...COMPANY }, DAY), notes: 'Una nota' })
    const arranged = arrangePaper(document)
    expect(arranged.style).toBe('BEFORE')
    expect(kinds(arranged.top)).toEqual(['company+title', 'parties', 'facts'])
    expect(kinds(arranged.after)).toEqual(AFTER[paper])
    expect(kinds(arranged.foot)).toEqual(['legal+page'])
    expect(arranged.sheet.columns.map((column) => [column.key, column.width])).toEqual(DOCUMENT_LAYOUTS[documentTypeOf(paper)].columns.map((column) => [column.key, column.width]))
    // Every word of the composition stands on it, none is added.
    expect(wordsOf(cellOf(arranged, 'company')!.content)).toEqual([document.issuer.heading.toUpperCase(), document.issuer.name, ...document.issuer.lines])
    expect(wordsOf(cellOf(arranged, 'title')!.content)).toEqual([document.title, ...document.identity.map((fact) => `${fact.label}: ${fact.value}`)])
    expect(wordsOf(cellOf(arranged, 'parties')!.content)).toEqual(document.blocks.flatMap((block) => [block.heading.toUpperCase(), ...block.lines]))
    expect(wordsOf(cellOf(arranged, 'facts')!.content)).toEqual(document.facts.map((fact) => `${fact.label}=${fact.value}`))
    expect(wordsOf(cellOf(arranged, 'notes')!.content)).toEqual(['Note: Una nota'])
    expect(document.look).toBeUndefined()
  })
  it('keeps the room under an empty row of facts, as the old page did', () => {
    const quote = composeDocument({ ...lookSample('QUOTE', 'en', { ...COMPANY }, DAY), validUntil: null, paymentTerms: null })
    expect(arrangePaper(quote).top.map((row) => row.gapAfter)).toEqual([10, 8, 10])
  })
})

describe('the ready looks', () => {
  it.each(READY_LOOKS)('%s has the right shape, no problem, and everything the law wants on each paper', (style) => {
    const design = readyDesign(style)
    expect(paperDesign.parse(JSON.parse(JSON.stringify(design)))).toEqual(design)
    expect(designProblems(design)).toEqual([])
    for (const paper of PAPERS) {
      expect(missingThings(design, paper), paper).toEqual([])
      for (const language of ['it', 'en'] as const) {
        const document = dressed(design, paper, { notes: 'A note' }, language)
        const arranged = arrangePaper(document)
        const said = [...arranged.top, ...arranged.after, ...arranged.foot].flatMap((row) => row.cells.flatMap((cell) => wordsOf(cell.content))).join('\n')
        for (const text of [document.issuer.name, ...document.issuer.lines, document.title, ...document.blocks.flatMap((block) => block.lines), ...document.facts.map((fact) => fact.value), ...document.totals.map((total) => total.value), ...document.notices, ...document.signatures, 'A note', document.footer.legal, 'Made up for tests']) expect(said, `${paper} ${language}: ${text}`).toContain(text)
        for (const key of MANDATORY_COLUMNS[documentTypeOf(paper)]) expect(arranged.sheet.columns.map((column) => column.key), paper).toContain(key)
      }
    }
  })
  it('the as-before design is a good design too', () => expect(designProblems(BEFORE_DESIGN)).toEqual([]))

  it('a look says an invoice is an invoice, and keeps "courtesy copy" in its box', () => {
    const invoice = dressed(readyDesign('CLEAR'), 'INVOICE')
    expect(invoice.title).toBe('Invoice')
    expect(invoice.notices[0]).toMatch(/^Courtesy copy/)
    expect(dressed(readyDesign('CLEAR'), 'CREDIT_NOTE', {}, 'it').title).toBe('Nota di credito')
    expect(invoice.layout).toBe('INVOICE_COPY/2+l3')
    expect(invoice.pay!.lines).toEqual(['Banca Finta · IT00 X000 0000 0000 0000 0000 000', 'Account holder: Pelletteria Fittizia S.r.l.', 'Please write: INV-0046', 'Bank transfer'])
    expect(invoice.facts.map((fact) => fact.label)).toEqual(['Your order', 'Our order', 'Delivery note', 'Pay by'])
  })

  it('without a logo the name of the company stands in its place, once; with one the picture does', () => {
    const plain = arrangePaper(dressed(readyDesign('BAND'), 'QUOTE'))
    expect(wordsOf(cellOf(plain, 'logo')!.content)).toEqual([COMPANY.legalName])
    expect(wordsOf(cellOf(plain, 'company')!.content)).not.toContain(COMPANY.legalName)
    const company = attachLooks(attachDocumentLogo({ ...COMPANY }, { fileId: 'x', load: async () => null }), { QUOTE: { id: null, revision: 1, design: readyDesign('BAND'), colour: null } })
    const logo = arrangePaper(composeDocument(lookSample('QUOTE', 'en', company, DAY)))
    expect(cellOf(logo, 'logo')!.content).toMatchObject({ type: 'picture', picture: { source: 'LOGO', plate: true } })
    expect(wordsOf(cellOf(logo, 'company')!.content)).toContain(COMPANY.legalName)
  })
})

describe('what a look may and may not do', () => {
  const clear = readyDesign('CLEAR')
  const change = (paper: Paper, lines: Partial<PaperDesign['papers'][Paper]['lines']>, after?: Row[]): PaperDesign => ({ ...clear, papers: { ...clear.papers, [paper]: { lines: { ...clear.papers[paper].lines, ...lines }, after: after ?? clear.papers[paper].after } } })
  const paths = (design: PaperDesign) => designProblems(design).map((problem) => problem.path)

  it('cannot lose a thing the law wants: the look is refused, and an old one prints it at its usual place', () => {
    for (const paper of PAPERS) for (const wanted of requiredThings(paper)) {
      const drop = (rows: readonly Row[]): Row[] => rows.map((row) => ({ ...row, cells: row.cells.filter((cell) => cell.thing.kind !== wanted.kind) })).filter((row) => row.cells.length > 0)
      const broken: PaperDesign = { ...clear, top: drop(clear.top), foot: drop(clear.foot), papers: { ...clear.papers, [paper]: { ...clear.papers[paper], after: drop(clear.papers[paper].after) } } }
      expect(paths(broken), `${paper} ${wanted.kind}`).toContain(`body/design/papers/${paper}/required/${wanted.kind}`)
      const mended = withRequired(broken, paper)
      expect(missingThings({ ...broken, top: mended.top, foot: mended.foot, papers: { ...broken.papers, [paper]: { lines: mended.lines, after: mended.after } } }, paper)).toEqual([])
    }
    expect((['company', 'title', 'party', 'places', 'totals', 'notices', 'signatures', 'legal'] as const).map((kind) => lockOf(kind))).toEqual(Array.from({ length: 8 }, () => 'LAW'))
    expect((['logo', 'text', 'line', 'space', 'pay', 'picture'] as const).map((kind) => lockOf(kind))).toEqual(Array.from({ length: 6 }, () => null))
  })

  it('cannot lose, rename or repeat a column the law wants; can order, widen and leave out the others', () => {
    const without = clear.papers.INVOICE.lines.columns.filter((column) => column.key !== 'vat').map((column) => (column.key === 'description' ? { ...column, width: column.width + 90 } : column))
    expect(paths(change('INVOICE', { columns: without }))).toEqual(['body/design/papers/INVOICE/lines/columns/required/vat'])
    expect(withRequired(change('INVOICE', { columns: without }), 'INVOICE').lines.columns.map((column) => column.key)).toContain('vat')
    expect(paths(change('INVOICE', { columns: clear.papers.INVOICE.lines.columns.map((column) => (column.key === 'amount' ? { ...column, label: { it: 'Sconto', en: 'Discount' } } : column)) }))).toEqual(['body/design/papers/INVOICE/lines/columns/5/label'])
    const turned = [...clear.papers.INVOICE.lines.columns].reverse()
    expect(paths(change('INVOICE', { columns: turned }))).toEqual([])
    expect(dressed(change('INVOICE', { columns: turned }), 'INVOICE').table.columns.map((column) => column.key)).toEqual(['amount', 'vat', 'unitPrice', 'quantity', 'size', 'description'])
    expect(paths(change('QUOTE', { sums: ['ORDER'] }))).toEqual(['body/design/papers/QUOTE/lines/sums'])
    expect(paths(change('DDT', { columns: [...clear.papers.DDT.lines.columns.map((column) => (column.key === 'goods' ? { ...column, width: 510 } : column)), { key: 'amount', width: 100 }] }))).toEqual(['body/design/papers/DDT/lines/columns/4/key'])
  })

  it('cannot put two things on one place, or a thing where it may not stand', () => {
    const two: PaperDesign = { ...clear, top: [{ id: 'x', cells: [{ at: 0, span: 7, thing: { id: 'l1', kind: 'logo', height: 10 } }, { at: 6, span: 6, thing: { id: 'title', kind: 'title' } }] }, ...clear.top.slice(1)] }
    expect(paths(two)).toEqual(['body/design/top/0/cells/1'])
    expect(paths({ ...clear, foot: [...clear.foot, { id: 'z', cells: [{ at: 0, span: 6, thing: { id: 'n2', kind: 'notes' } }] }] })).toContain('body/design/foot/1/cells/0/thing')
  })

  it('adds words, never numbers: a value it names is the document’s; a name nobody has is refused; a line without its value is left out', () => {
    const text = (en: string, only?: Paper[]): Row => ({ id: 'tr', cells: [{ at: 0, span: 12, thing: { id: 'tx', kind: 'text', words: { it: '', en }, size: 9, bold: false, italic: false, ink: 'TEXT', ...(only ? { only } : {}) } }] })
    const design: PaperDesign = { ...clear, top: [...clear.top, text('Dear {{party.name}},\nsent on {{shipping.day}} with {{shipping.courier}}.', ['INVOICE'])] }
    expect(designProblems(design)).toEqual([])
    const printed = (more: Partial<DocumentInput> = {}) => wordsOf(cellOf(arrangePaper(dressed(design, 'INVOICE', more)), 'text')?.content ?? null)
    expect(printed()).toEqual(['Dear Example Racing S.r.l.,', 'sent on 22 Dec 2026 with Example Express.'])
    expect(printed({ sent: null })).toEqual(['Dear Example Racing S.r.l.,'])
    // It stands on the invoice only, and says nothing in a language it has no words in.
    expect(cellOf(arrangePaper(dressed(design, 'QUOTE')), 'text')).toBeUndefined()
    expect(cellOf(arrangePaper(dressed(design, 'INVOICE', {}, 'it')), 'text')).toBeUndefined()
    // The courier is a value of a bill: on every paper it is refused, as is a total.
    expect(paths({ ...clear, top: [...clear.top, text('{{shipping.courier}}')] })).toEqual(['body/design/top/4/cells/0/thing/words/en'])
    expect(paths({ ...clear, top: [...clear.top, text('{{document.total}}', ['INVOICE'])] })).toEqual(['body/design/top/4/cells/0/thing/words/en'])
    expect(sayWords('  ', {})).toBeNull()
  })

  it('every amount on a dressed paper is the document’s own', () => {
    const plain = composeDocument(lookSample('INVOICE', 'en', { ...COMPANY }, DAY, false))
    for (const style of READY_LOOKS) {
      const paper = dressed(readyDesign(style), 'INVOICE')
      expect(paper.totals.map((row) => row.value)).toEqual(plain.totals.map((row) => row.value))
      const amounts = (document: typeof plain) => document.table.rows.map((row) => row[document.table.columns.findIndex((column) => column.key === 'amount')])
      expect(amounts(paper)).toEqual(amounts(plain))
    }
  })
})

describe('the sheet of a look', () => {
  const clear = readyDesign('CLEAR')
  const sheet = (lines: Partial<PaperDesign['papers']['INVOICE']['lines']>, change: Partial<DocumentInput> = {}) =>
    dressed({ ...clear, papers: { ...clear.papers, INVOICE: { ...clear.papers.INVOICE, lines: { ...clear.papers.INVOICE.lines, ...lines } } } }, 'INVOICE', change).table

  it('says beside a number what a column left out would say: a unit that is no piece, a discount', () => {
    const lines = [{ code: 'A', description: 'Leather', quantity: '2.5', uom: 'M2', unitPrice: '40', discountPercent: '10', amountMinor: 9000, vatRate: '22' }]
    const table = sheet({}, { lines, totals: { netMinor: 9000, vat: [{ rate: '22', taxableMinor: 9000, vatMinor: 1980 }], grossMinor: 10980 }, payment: null })
    expect(table.columns.find((column) => column.key === 'quantity')!.label).toBe('Quantity')
    expect(table.rows[0]).toEqual(['Leather', '–', '2.5 M2', '40.00 -10%', '22%', '€90.00'])
  })

  it('sums each order and each delivery note after its last line, and counts the goods, not the charges', () => {
    const table = sheet({ sums: ['DDT'], count: true })
    expect(table.sums).toEqual([{ after: 1, label: 'Total of delivery note DDT-0019', value: '€1,800.00' }, { after: 3, label: 'Total of delivery note DDT-0020', value: '€240.00' }])
    expect(table.count).toEqual({ label: 'All pieces', value: '7' })
    const lines = lookSample('INVOICE', 'en', { ...COMPANY }, DAY).lines.map((line, index) => (index === 3 ? { ...line, counts: false } : line))
    expect(sheet({ count: true }, { lines }).count!.value).toBe('5')
  })

  it('prints a column of a person’s own words, and leaves its place blank where nobody wrote', () => {
    const columns = [...clear.papers.INVOICE.lines.columns.map((column) => (column.key === 'description' ? { ...column, width: 290 } : column)), { key: 'own:rider', width: 100, label: { it: 'Pilota', en: '' } }]
    const lines = lookSample('INVOICE', 'en', { ...COMPANY }, DAY).lines.map((line, index) => (index === 0 ? { ...line, own: { 'own:rider': 'No. 27' } } : line))
    const table = sheet({ columns }, { lines })
    expect(table.columns.at(-1)).toMatchObject({ key: 'own:rider', label: 'Pilota' })
    expect(table.rows.map((row) => row.at(-1))).toEqual(['No. 27', '', '', ''])
    expect(designProblems({ ...clear, papers: { ...clear.papers, DDT: { ...clear.papers.DDT, lines: { ...clear.papers.DDT.lines, columns: [...clear.papers.DDT.lines.columns.map((column) => (column.key === 'goods' ? { ...column, width: 510 } : column)), { key: 'own:rider', width: 100, label: { it: 'P', en: 'R' } }] } } } }).map((problem) => problem.path)).toEqual(['body/design/papers/DDT/lines/columns/4/key'])
  })

  it('knows a line again by what it bills, not by its place', () => {
    const keys = ownWordKeys([{ code: 'A', description: 'Suit', size: '52' }, { code: 'A', description: 'Suit', size: '52' }, { code: null, description: 'Freight', size: null }])
    expect(keys).toEqual(['A|52|Suit', 'A|52|Suit|#2', '||Freight'])
  })

  it('makes the widths add up, whatever was taken or put back', () => {
    const sum = (columns: readonly { width: number }[]) => columns.reduce((total, column) => total + column.width, 0)
    expect(sum(fittedWidths([{ key: 'description', width: 390 }, { key: 'amount', width: 180 }], 'description'))).toBe(1000)
    expect(sum(fittedWidths([{ key: 'description', width: 200 }, { key: 'a', width: 500 }, { key: 'b', width: 700 }], 'description'))).toBe(1000)
  })
})

describe('words written before there were looks', () => {
  it('come along: each on its own paper, in its own language', () => {
    const word = (type: 'QUOTE' | 'DDT', language: string, change: { header?: string; terms?: string; footer?: string }) => ({ type, language, revision: 1, header: change.header ?? null, terms: change.terms ?? null, footer: change.footer ?? null, fieldsShown: [] })
    const design = withTemplateWords(readyDesign('CLEAR'), [word('QUOTE', 'it', { header: 'Gentile {{party.name}},' }), word('QUOTE', 'en', { terms: 'Our terms' }), word('DDT', 'it', { footer: 'Piede' })])
    expect(designProblems(design)).toEqual([])
    const said = (paper: Paper, language: 'it' | 'en') => {
      const arranged = arrangePaper(dressed(design, paper, {}, language))
      return [...arranged.top, ...arranged.after, ...arranged.foot].flatMap((row) => row.cells).filter((cell) => cell.kind === 'text').flatMap((cell) => wordsOf(cell.content))
    }
    expect(said('QUOTE', 'it')).toEqual(['Gentile Example Customer S.r.l.,'])
    expect(said('QUOTE', 'en')).toEqual(['Our terms'])
    expect(said('DDT', 'it')).toEqual(['Piede'])
    expect(said('INVOICE', 'it')).toEqual([])
    // Long terms go into as many texts as they need; not a word is lost.
    const long = Array.from({ length: 120 }, (_, index) => `${index}. ${'x'.repeat(45)}`).join('\n')
    const cut = withTemplateWords(readyDesign('CLEAR'), [word('QUOTE', 'en', { terms: long })])
    expect(designProblems(cut)).toEqual([])
    expect(cut.papers.QUOTE.after.flatMap((row) => row.cells).flatMap((cell) => (cell.thing.kind === 'text' ? [cell.thing.words.en] : [])).join('\n')).toBe(long)
    expect(withTemplateWords(readyDesign('CLEAR'), [])).toEqual(readyDesign('CLEAR'))
  })
})

describe('places and colours', () => {
  it('puts twelve steps side by side with the gap between them, never over each other', () => {
    const boxes = [0, 4, 8].map((at) => cellBox({ at, span: 4 }, 500, 16, false))
    expect(boxes[0]!.left).toBe(0)
    for (const [index, box] of boxes.entries()) if (index > 0) expect(box.left - (boxes[index - 1]!.left + boxes[index - 1]!.width)).toBeCloseTo(16, 6)
    expect(boxes[2]!.left + boxes[2]!.width).toBeCloseTo(500, 6)
    expect(factRows([1, 2, 3, 4, 5], 4, true)).toEqual([[1, 2, 3], [4, 5]])
    expect(factRows([1, 2, 3, 4, 5], 3, false)).toEqual([[1, 2, 3], [4, 5]])
  })
  it('writes in a colour only when it can be read', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1)
    expect([inkOn('#134da3', '#111a26'), inkOn('#ffe066', '#111a26')]).toEqual(['#ffffff', '#111a26'])
    expect([readableOnWhite('#134da3', '#111a26'), readableOnWhite('#ffe066', '#111a26')]).toEqual(['#134da3', '#111a26'])
  })
  it('a look belongs to one paper of one company and is no data of it', () => {
    const company = attachLooks({ ...COMPANY }, { INVOICE: { id: 'l', revision: 1, design: readyDesign('CLEAR'), colour: null } })
    expect(JSON.stringify(company)).toBe(JSON.stringify(COMPANY))
    expect([lookOf(company, 'INVOICE')?.id, lookOf(company, 'QUOTE'), lookOf({ ...company }, 'INVOICE')]).toEqual(['l', null, null])
  })
})
