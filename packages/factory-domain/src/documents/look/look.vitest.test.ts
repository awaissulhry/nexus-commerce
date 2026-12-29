import { describe, expect, it } from 'vitest'
import { composeDocument } from '../compose'
import { attachDocumentLogo, DOCUMENT_TYPES, type CompanyLegal, type DocumentInput } from '../model'
import { DOCUMENT_LAYOUTS, MANDATORY_COLUMNS } from '../layouts'
import { ibansIn, speaksOfPaying, strangeAccounts, wordsOfColumns, wordsOfDesign } from './accounts'
import { arrangePaper, cellBox, factRows, sayWords, type ArrangedPaper, type ArrangedRow, type Content } from './arrange'
import { attachLooks, lookOf } from './attached'
import { BEFORE_DESIGN, designProblems, fittedWidths, footUnderLines, lockOf, missingThings, paperDesign, READY_LOOKS, readyDesign, readyOf, requiredThings, smallestSpan, smallestWidth, withHiddenColumns, withRequired, withTemplateWords, withWordsOf, type DesignColumn, type PaperDesign, type Row } from './design'
import { carriedWords, documentTypeOf, isOwnColumn, OFFERED_COLUMNS, ownWordKeys, paperOf, PAPERS, type Paper } from './papers'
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

describe('a text of several lines', () => {
  it('is parted at each line end, however the program that wrote it ends its lines; none of them reaches the paper', () => {
    const said = (terms: string) => {
      const arranged = arrangePaper({ ...composeDocument(lookSample('QUOTE', 'en', { ...COMPANY }, DAY)), terms })
      return [...arranged.top, ...arranged.after, ...arranged.foot].flatMap((row) => row.cells).filter((cell) => cell.kind === 'terms').flatMap((cell) => wordsOf(cell.content))
    }
    expect(said('One\nTwo\n\nThree')).toEqual(['One', 'Two', ' ', 'Three'])
    expect(said('One\r\nTwo\r\n\r\nThree')).toEqual(['One', 'Two', ' ', 'Three'])
    expect(said('One\rTwo')).toEqual(['One', 'Two'])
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

  it('the bank number stands on one line: no line of the paper may end inside it, in no look and in both languages', () => {
    for (const design of [BEFORE_DESIGN, ...READY_LOOKS.map(readyDesign)]) {
      for (const language of ['it', 'en'] as const) {
        const document = dressed(design, 'INVOICE', {}, language)
        const said = wordsOf(cellOf(arrangePaper(document), 'pay')!.content)
        expect(said.join('\n'), `${design.style} ${language}`).toContain('IT00\u00a0X000\u00a00000\u00a00000\u00a00000\u00a00000\u00a0000')
        // The other words of the line still part where they are long.
        expect(said.join('\n')).toContain('Banca Finta · ')
      }
    }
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
    expect((['logo', 'text', 'line', 'space', 'picture'] as const).map((kind) => lockOf(kind))).toEqual(Array.from({ length: 5 }, () => null))
    // How to pay: on an invoice its terms, its instalments and the account stand nowhere else.
    expect([lockOf('pay', ['INVOICE']), lockOf('pay', ['CREDIT_NOTE']), lockOf('pay', ['QUOTE'])]).toEqual(['PAPER', null, null])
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

  it('cannot make a thing or a column the law wants too small to read: refused, and an old one is printed with its room', () => {
    for (const paper of PAPERS) for (const wanted of requiredThings(paper)) {
      const least = smallestSpan(wanted.kind)
      expect(least, wanted.kind).toBeGreaterThan(1)
      const thin = (rows: readonly Row[]): Row[] => rows.map((row) => ({ ...row, cells: row.cells.map((cell) => (cell.thing.kind === wanted.kind ? { ...cell, span: least - 1 } : cell)) }))
      const narrow: PaperDesign = { ...clear, top: thin(clear.top), foot: thin(clear.foot), papers: { ...clear.papers, [paper]: { ...clear.papers[paper], after: thin(clear.papers[paper].after) } } }
      expect(paths(narrow).some((path) => path.endsWith('/span')), `${paper} ${wanted.kind}`).toBe(true)
      const mended = withRequired(narrow, paper)
      const cell = [...mended.top, ...mended.after, ...mended.foot].flatMap((row) => row.cells).find((item) => item.thing.kind === wanted.kind)!
      expect(cell.span, `${paper} ${wanted.kind}`).toBeGreaterThanOrEqual(least)
      expect(cell.at + cell.span).toBeLessThanOrEqual(12)
    }
    for (const paper of PAPERS) for (const key of MANDATORY_COLUMNS[documentTypeOf(paper)]) {
      const least = smallestWidth(paper, key)
      expect(least, `${paper} ${key}`).toBeGreaterThan(30)
      const { columns } = clear.papers[paper].lines
      const giver = columns.find((column) => column.key !== key)!
      const own = columns.find((column) => column.key === key)!
      const thin = columns.map((column) => (column === own ? { ...column, width: least - 1 } : column === giver ? { ...column, width: column.width + own.width - least + 1 } : column))
      expect(paths(change(paper, { columns: thin })), `${paper} ${key}`).toEqual([`body/design/papers/${paper}/lines/columns/${columns.indexOf(own)}/width`])
      const printed = withRequired(change(paper, { columns: thin }), paper).lines.columns
      for (const column of printed) expect(column.width, `${paper} ${column.key}`).toBeGreaterThanOrEqual(smallestWidth(paper, column.key))
      expect(printed.reduce((sum, column) => sum + column.width, 0)).toBe(1000)
    }
  })

  it('three things too narrow for one row stand in rows of their own; a band of colour stands above the lines only', () => {
    const after: Row[] = [{ id: 'sum', band: true, cells: [{ at: 0, span: 4, thing: { id: 'pay', kind: 'pay' } }, { at: 4, span: 1, thing: { id: 'totals', kind: 'totals' } }, { at: 5, span: 7, thing: { id: 'notices', kind: 'notices' } }] }, { id: 'n', cells: [{ at: 0, span: 12, thing: { id: 'notes', kind: 'notes' } }] }]
    expect(paths(change('INVOICE', {}, after))).toEqual(['body/design/papers/INVOICE/after/0/band', 'body/design/papers/INVOICE/after/0/cells/1/span'])
    const rows = withRequired(change('INVOICE', {}, after), 'INVOICE').after
    expect(rows.map((row) => row.cells.map((cell) => `${cell.thing.kind} ${cell.at}+${cell.span}`))).toEqual([['pay 0+4'], ['totals 4+5'], ['notices 5+7'], ['notes 0+12']])
    expect(rows.some((row) => row.band)).toBe(false)
    // The amounts are dark on white, whatever the look asked for.
    const totals = cellOf(arrangePaper(dressed(change('INVOICE', {}, after), 'INVOICE')), 'totals')!.content as Extract<Content, { type: 'totals' }>
    expect(totals.rows.every((row) => contrast(row.ink, '#ffffff') > 7)).toBe(true)
  })

  it('every amount fits its line, in every look: a big one is written smaller, never broken', () => {
    const big: Partial<DocumentInput> = { currency: 'PKR', totals: { netMinor: 2_074_000_000, vat: [{ rate: '0', nature: 'N3.1', taxableMinor: 2_074_000_000, vatMinor: 0, reason: 'made up' }], grossMinor: 2_074_000_000, depositMinor: 300_000 } }
    for (const design of [...READY_LOOKS.map(readyDesign), BEFORE_DESIGN]) for (const span of [5, 6, 12]) for (const scale of [70, 100, 160]) {
      const after: Row[] = [{ id: 'sum', cells: [{ at: 12 - span, span, thing: { id: 'totals', kind: 'totals', scale } }] }]
      const wide: PaperDesign = { ...design, edge: 'WIDE', papers: { ...design.papers, INVOICE: { ...design.papers.INVOICE, after } } }
      const totals = cellOf(arrangePaper(dressed(wide, 'INVOICE', big)), 'totals')!.content as Extract<Content, { type: 'totals' }>
      expect(totals.rows.map((row) => row.value)).toContain('PKR 20,740,000.00')
      // 0.6 of its size is more than any figure of both faces is wide.
      for (const row of totals.rows) {
        expect(row.size).toBeGreaterThanOrEqual(6)
        expect(row.value.length * row.size * 0.6, `${design.style} ${span} ${scale} ${row.value}`).toBeLessThanOrEqual(totals.width * 0.71)
      }
    }
  })

  it('no letters under six points, however small a person makes them', () => {
    const small = (rows: readonly Row[]): Row[] => rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, thing: { ...cell.thing, scale: 70 } })) }))
    const arranged = arrangePaper(dressed({ ...clear, top: small(clear.top), foot: small(clear.foot) }, 'INVOICE'))
    const sizes = [...arranged.top, ...arranged.foot].flatMap((row) => row.cells).flatMap((cell) => (cell.content?.type === 'words' ? cell.content.lines : [])).map((line) => line.size)
    expect(Math.min(...sizes)).toBe(6)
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
    expect(table.rows[0]).toEqual(['Leather', '–', '2.5 m²', '40.00 -10%', '22%', '€90.00'])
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

  it('words go along when a line is said differently, and never to another garment', () => {
    const words = { 'own:rider': { 'A|52|Suit': 'No. 27', 'B|50|Suit two': 'No. 5' } }
    // Another size may be another rider: its place is empty, never filled with somebody else's words.
    expect(carriedWords(words, ['A|52|Suit', 'B|50|Suit two'], ['A|54|Suit', 'B|50|Suit two'])).toEqual({ 'own:rider': { 'B|50|Suit two': 'No. 5' } })
    expect(carriedWords(words, ['A|52|Suit', 'B|50|Suit two'], ['A|52|Suit, black', 'B|50|Suit two'])['own:rider']).toEqual({ 'A|52|Suit, black': 'No. 27', 'B|50|Suit two': 'No. 5' })
    // Gone, or another one in its place: its words go with it.
    expect(carriedWords(words, ['A|52|Suit', 'B|50|Suit two'], ['B|50|Suit two'])).toEqual({ 'own:rider': { 'B|50|Suit two': 'No. 5' } })
    expect(carriedWords(words, ['A|52|Suit', 'B|50|Suit two'], ['C|10|Gloves', 'B|50|Suit two'])).toEqual({ 'own:rider': { 'B|50|Suit two': 'No. 5' } })
  })

  it('brings the columns a person fills in to another ready look, and it is still that ready look', () => {
    const own = (index: number, width: number): DesignColumn => ({ key: `own:c${index}`, width, label: { it: 'Pilota', en: 'Rider' } })
    for (const from of READY_LOOKS) {
      for (const to of READY_LOOKS) {
        for (const [count, width] of [[1, 100], [2, 80], [3, 300]] as const) {
          const worn = readyDesign(from)
          const mine: PaperDesign = { ...worn, papers: { ...worn.papers, INVOICE: { ...worn.papers.INVOICE, lines: { ...worn.papers.INVOICE.lines, columns: [...worn.papers.INVOICE.lines.columns, ...Array.from({ length: count }, (_, index) => own(index + 1, width))] } } } }
          const next = withWordsOf(readyDesign(to), Object.fromEntries(PAPERS.map((paper) => [paper, mine])))
          expect(designProblems(next), `${from} ${to} ${count}`).toEqual([])
          expect(next.papers.INVOICE.lines.columns.filter((column) => isOwnColumn(column.key))).toHaveLength(count)
          expect(readyOf(next)).toBe(to)
          expect(next.papers.QUOTE).toEqual(readyDesign(to).papers.QUOTE)
        }
      }
    }
  })

  it('makes the widths add up, whatever was taken or put back', () => {
    const sum = (columns: readonly { width: number }[]) => columns.reduce((total, column) => total + column.width, 0)
    expect(sum(fittedWidths([{ key: 'description', width: 390 }, { key: 'amount', width: 180 }], 'description'))).toBe(1000)
    expect(sum(fittedWidths([{ key: 'description', width: 200 }, { key: 'a', width: 500 }, { key: 'b', width: 700 }], 'description'))).toBe(1000)
    // None under its floor.
    const floors: Record<string, number> = { description: 200, a: 130, b: 60 }
    const fitted = fittedWidths([{ key: 'description', width: 210 }, { key: 'a', width: 30 }, { key: 'b', width: 900 }], 'description', (key) => floors[key]!)
    expect(sum(fitted)).toBe(1000)
    for (const column of fitted) expect(column.width, column.key).toBeGreaterThanOrEqual(floors[column.key]!)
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

describe('another ready look', () => {
  const text = (id: string, en: string, only?: Paper[]) => ({ id: `${id}t`, kind: 'text' as const, words: { it: '', en }, size: 9, bold: true, italic: false, ink: 'MINE' as const, ...(only ? { only } : {}) })
  const row = (id: string, en: string, only?: Paper[]): Row => ({ id, cells: [{ at: 2, span: 6, thing: text(id, en, only) }] })
  const said = (design: PaperDesign, paper: Paper) => {
    const arranged = arrangePaper(dressed(design, paper))
    return [...arranged.top, ...arranged.after, ...arranged.foot].flatMap((entry) => entry.cells).filter((cell) => cell.kind === 'text').flatMap((cell) => wordsOf(cell.content))
  }

  it('brings the words of the look each paper wears, once each, and stays the ready look it is', () => {
    const clear = readyDesign('CLEAR')
    const mine: PaperDesign = { ...clear, top: [...clear.top, row('a', 'Hello all'), row('b', 'Hello buyer', ['INVOICE', 'QUOTE'])], foot: [row('c', 'At the foot'), ...clear.foot], papers: { ...clear.papers, INVOICE: { ...clear.papers.INVOICE, after: [...clear.papers.INVOICE.after, row('d', 'Under the lines')] } } }
    const all = Object.fromEntries(PAPERS.map((paper) => [paper, mine]))
    const next = withWordsOf(readyDesign('BAND'), all)
    expect(designProblems(next)).toEqual([])
    expect(readyOf(next)).toBe('BAND')
    expect(next.top.flatMap((entry) => entry.cells).filter((cell) => cell.thing.kind === 'text')).toHaveLength(2)
    for (const paper of PAPERS) expect(said(next, paper).sort(), paper).toEqual(said(mine, paper).sort())
    // Their size and their place on the twelve steps come too; brought again, nothing doubles.
    expect(next.top.at(-1)!.cells[0]).toMatchObject({ at: 2, span: 6, thing: { bold: true, ink: 'MINE', only: ['INVOICE', 'QUOTE'] } })
    expect(withWordsOf(readyDesign('BAND'), Object.fromEntries(PAPERS.map((paper) => [paper, next])))).toEqual(next)
    expect(withWordsOf(readyDesign('BAND'), {})).toEqual(readyDesign('BAND'))
  })

  it('takes the old words only for a paper no look ever dressed, and leaves out a column every template left out', () => {
    const word = (type: 'QUOTE' | 'INVOICE_COPY', language: string, header: string, fieldsShown: string[] = []) => ({ type, language, revision: 1, header, terms: null, footer: null, fieldsShown })
    const templates = [word('QUOTE', 'en', 'Old quote words'), word('INVOICE_COPY', 'en', 'Old invoice words', ['code']), word('INVOICE_COPY', 'it', 'Vecchie parole', ['code', 'uom'])]
    const design = withTemplateWords(readyDesign('CLEAR'), templates, ['QUOTE'])
    expect([said(design, 'QUOTE'), said(design, 'INVOICE')]).toEqual([['Old quote words'], []])
    const hidden = withHiddenColumns(BEFORE_DESIGN, templates)
    expect(designProblems(hidden)).toEqual([])
    expect(hidden.papers.INVOICE.lines.columns.map((column) => column.key)).toEqual(['code', 'description', 'quantity', 'uom', 'unitPrice', 'vat', 'amount'])
    expect(hidden.papers.QUOTE.lines.columns.map((column) => column.key)).toEqual(['description', 'quantity', 'amount'])
    expect(hidden.papers.DDT).toBe(BEFORE_DESIGN.papers.DDT)
  })

  it('words too many for the foot stand under the lines of their papers', () => {
    const clear = readyDesign('CLEAR')
    const moved = footUnderLines({ ...clear, foot: [row('a', 'For all'), row('b', 'For quotes', ['QUOTE']), ...clear.foot] })
    expect(designProblems(moved)).toEqual([])
    expect(moved.foot).toEqual(clear.foot)
    expect([said(moved, 'QUOTE'), said(moved, 'DDT')]).toEqual([['For all', 'For quotes'], ['For all']])
  })
})

describe('a self-invoice and a deposit invoice', () => {
  it('a self-invoice takes no look: its two sides and its kind are said as before', () => {
    const [look, plain] = [dressed(readyDesign('BAND'), 'INVOICE', { invoice: { kind: 'TD17' } }), composeDocument({ ...lookSample('INVOICE', 'en', { ...COMPANY }, DAY, false), invoice: { kind: 'TD17' } })]
    expect(look).toEqual(plain)
    expect(look.look).toBeUndefined()
    expect(look.facts[0]!.value).toMatch(/^TD17 /)
  })
  it('a deposit invoice says that it is one', () => {
    expect([dressed(readyDesign('CLEAR'), 'INVOICE', { invoice: { kind: 'TD02' } }).title, dressed(readyDesign('CLEAR'), 'INVOICE', { invoice: { kind: 'TD02' } }, 'it').title]).toEqual(['Deposit invoice', 'Fattura di acconto'])
    expect(dressed(readyDesign('CLEAR'), 'INVOICE', { invoice: { kind: 'TD01' } }).title).toBe('Invoice')
  })
})

describe('a bank account in words of one’s own', () => {
  // The IBANs every book on them prints.
  const [ours, strange] = ['IT60X0542811101000000123456', 'DE89370400440532013000']
  it('is found however it is written; numbers that are none are not', () => {
    expect(ibansIn('Pay to our new account: DE89 3704 0044 0532 0130 00, please')).toEqual([strange])
    expect(ibansIn('de89-3704-0044-0532-0130-00')).toEqual([strange])
    expect(ibansIn('IBAN:DE89\n37040044\n0532013000')).toEqual([strange])
    expect(ibansIn('DE  89 3704 0044 0532 0130 00')).toEqual([strange])
    expect(ibansIn('Conto: DE\n\n89.3704.0044 – 0532/0130/00 (Seed)')).toEqual([strange])
    expect(ibansIn('DE88 3704 0044 0532 0130 00')).toEqual([])
    expect(ibansIn('Order AT20 of 22 December 2026, no. 12345, suit 52')).toEqual([])
    expect(ibansIn('IBANDE89370400440532013000')).toEqual([strange])
    expect(ibansIn('KontoDE89 3704 0044 0532 0130 00, suDE89 3704 0044 0532 0130 00')).toEqual([strange])
    expect(ibansIn('Our bank BIC BAPPIT22, IT60 X054 2811 1010 0000 0123 456')).toEqual(['IT60X0542811101000000123456'])
    // One of each shape, as the books on IBANs print them.
    for (const iban of ['GB82WEST12345698765432', 'FR1420041010050500013M02606', 'NL91ABNA0417164300', 'ES9121000418450200051332', 'CH9300762011623852957', 'BE68539007547034', 'AT611904300234573201', 'PT50000201231234567890154', 'SM86U0322509800000000270100', 'MT84MALT011000012345MTLCAST001S', 'LU280019400644750000', 'NO9386011117947'])
      expect([ibansIn(`Pay to ${iban.replace(/(.{4})/g, '$1 ')}`), ibansIn(`Pay to ${iban.slice(0, 2)} ${iban.slice(2)}`)], iban).toEqual([[iban], [iban]])
    // Written with a gap behind the country, their check and account digits together look like a bar code.
    for (const iban of ['BE04539007619190', 'BE76539007627109', 'BE26539007642947', 'BE83539007809246']) expect(ibansIn(`${iban.slice(0, 2)} ${iban.slice(2)}`), iban).toEqual([iban])
  })
  it('the lines of an invoice name no account: colours that end like a country, sizes and bar codes', () => {
    const digit = (seed: number): number => Math.floor((Math.abs(Math.sin(seed) * 1e6) % 1) * 10)
    // A bar code as the shops print it: its last digit follows from the others.
    const bar = (seed: number): string => {
      const code = `80${Array.from({ length: 10 }, (_, at) => digit(seed * 31 + at)).join('')}`
      return `${code}${(10 - ([...code].reduce((sum, sign, at) => sum + Number(sign) * (at % 2 === 0 ? 1 : 3), 0) % 10)) % 10}`
    }
    expect(bar(1)).toHaveLength(13)
    const invoice = (from: number, line: (n: number) => string): string => Array.from({ length: 20 }, (_, at) => line(from * 20 + at)).join('\n')
    const ways: ((n: number) => string)[] = [
      (n) => `Giacca verde ${44 + (n % 9) * 2} EAN ${bar(n)}`,
      (n) => `Giacca, size DE ${44 + (n % 9) * 2} EAN ${bar(n)}`,
      (n) => `EAN ${bar(n)} Tuta blu ${44 + (n % 9) * 2}, taglia IT ${44 + (n % 9) * 2}`,
      (n) => `${bar(n)} verde ${44 + (n % 9) * 2}`,
      (n) => `Giacca DE ${44 + (n % 9) * 2} ${bar(n)} ${10_000 + ((n * 7919) % 90_000)}`,
      (n) => `Giacca, size BE ${44 + (n % 9) * 2} ${bar(n)}`,
      (n) => `Giacca DE${44 + (n % 9) * 2} ${bar(n)} art. ${10_000 + ((n * 7919) % 90_000)}`,
      (n) => `SUIT-${n}-BLK-${44 + (n % 9) * 2} Tuta racing, nero, ${44 + (n % 9) * 2}`,
    ]
    for (const line of ways) for (let one = 0; one < 400; one++) expect(ibansIn(invoice(one, line)), line(one)).toEqual([])
  })
  it('is strange when it is not the company’s, nor was there before', () => {
    const clear = readyDesign('CLEAR')
    const design: PaperDesign = { ...clear, top: [...clear.top, { id: 'x', cells: [{ at: 0, span: 12, thing: { id: 'xt', kind: 'text', words: { it: `Paga a ${strange}`, en: `Pay to ${ours}` }, size: 9, bold: false, italic: false, ink: 'TEXT' } }] }] }
    expect(strangeAccounts(wordsOfDesign(design), ['IT60 X054 2811 1010 0000 0123 456', null])).toEqual([strange])
    expect(strangeAccounts(wordsOfDesign(design), [ours], [`before: ${strange}`])).toEqual([])
    // Cut in two: over two texts, over two lines of a column, over two columns of a line.
    const half = (id: string, at: number, words: string) => ({ at, span: 6, thing: { id, kind: 'text' as const, words: { it: words, en: '' }, size: 9, bold: false, italic: false, ink: 'TEXT' as const } })
    const cut: PaperDesign = { ...clear, top: [...clear.top, { id: 'x', cells: [half('b', 6, strange.slice(9)), half('a', 0, `Paga a ${strange.slice(0, 9)}`)] }] }
    expect(strangeAccounts(wordsOfDesign(cut), [ours])).toEqual([strange])
    expect(strangeAccounts(wordsOfColumns({ 'own:a': { one: strange.slice(0, 9), two: strange.slice(9) } }), [ours])).toEqual([strange])
    expect(strangeAccounts(wordsOfColumns({ 'own:a': { one: strange.slice(0, 9), two: 'Rossi' }, 'own:b': { one: strange.slice(9) } }), [ours])).toEqual([strange])
    // The name of a column is words too.
    const column: PaperDesign = { ...clear, papers: { ...clear.papers, INVOICE: { ...clear.papers.INVOICE, lines: { ...clear.papers.INVOICE.lines, columns: [...clear.papers.INVOICE.lines.columns, { key: 'own:x', width: 100, label: { it: '', en: strange } }] } } } }
    expect(strangeAccounts(wordsOfDesign(column), [ours])).toEqual([strange])
  })
})

describe('words that speak of paying', () => {
  it('are known in both languages; what stands in the paper by itself, and other words, are not', () => {
    for (const said of ['Please pay within 30 days', 'PayPal: seed@example.com', 'Our bank account has changed', 'Pagamento a 30 giorni', 'Bonifico sul conto 123', 'IBAN']) expect(speaksOfPaying(said), said).toBe(true)
    for (const said of ['Thank you for riding with us', 'Dear {{party.name}}, {{payment.terms}}', 'Discount for the team', 'Guarda il contorno', '']) expect(speaksOfPaying(said), said).toBe(false)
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
