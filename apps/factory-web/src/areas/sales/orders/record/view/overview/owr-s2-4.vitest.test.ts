import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../../flow-words'
import { personChipsOf } from '../../overview/people'
import { deliveryWayOf, orderPiecesOf } from '../../overview/facts'
import { cardChangedOf, sizesLineOf } from '../../lines-table'
import { EMPTY_DRAFT } from '../../lines-draft'
import { mockPagesOf, pageSizeWordsOf } from '../../overview/mockup'

/**
 * owr-s2-4 (the office order page; LF2 look/S2 rows S2-11 … S2-18, re-shoot M-2, M-3, M-46, M-48, M-86) — the prototype's face of the
 * order page: the mockup viewer, People as faces, the six facts + More facts, ONE Sizes cell, the Production and Money bodies, the
 * six-second Undo, the Confirm picture, the Draft / Sent tabs and faces, "This order is with sales." Written, not run (the Owner's rule).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const has = (key: string) => {
  for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
}

describe('owr-s2-4 step 2 (O8): People = ONE section of face chips (prototype rec.js peopleRow)', () => {
  const people = [
    { id: 'u-sam', name: 'Sam Esempio' },
    { id: 'u-dina', name: 'Dina Esempio' },
  ]
  const read2 = { supervisor: { id: 'u-bea', name: 'Bea Esempio', active: true, from: 'ORDER' as const, me: false }, backup: { id: 'u-sam', name: 'Sam Esempio', active: true }, answersCustomer: { id: 'u-bea', name: 'Bea Esempio', active: true }, places: [] }
  it('the supervisor first with its roles together, the backup said under its name, then the others; one chip a person', () => {
    expect(personChipsOf(people, read2)).toEqual([
      { id: 'u-bea', name: 'Bea Esempio', roles: ['supervisor', 'answers'] },
      { id: 'u-sam', name: 'Sam Esempio', roles: ['backup'] },
      { id: 'u-dina', name: 'Dina Esempio', roles: [] },
    ])
  })
  it('before the production read (or withheld): the people on the order only, no role made up', () => {
    expect(personChipsOf(people, null).map((chip) => chip.roles)).toEqual([[], []])
    expect(personChipsOf([], null)).toEqual([])
  })
  it('never a place, never a worker: the chips carry names and roles only', () => {
    const withPlace = { ...read2, places: [{ site: { code: 'A1', name: 'Plant A1' }, line: null, team: null, workshop: null }] }
    expect(JSON.stringify(personChipsOf(people, withPlace))).not.toContain('Plant A1')
  })
  it('the card draws FlowPeople on the real page: faces, the roles under the name, Add people + the designer in the head', () => {
    const card = read('./PeopleCard.tsx')
    expect(card).toContain('if (model.flow) return <FlowPeople chips={personChipsOf(order.people, ')
    expect(card).toContain("{person.roles.length > 0 ? <small>{person.roles.map((role) => f(`owr.people.${role}`)).join(' · ')}</small> : null}")
    expect(card).toContain("answer={chips.length > 0 ? null : f('lm.people.nobody')}")
    // the old rows (Supervisor / Backup / Answers / Where made) are not drawn with the flow's reads
    const flow = card.slice(card.indexOf('function FlowPeople'))
    expect(flow).not.toContain('<RowList>')
    for (const key of ['owr.people.supervisor', 'owr.people.backup', 'owr.people.answers']) has(key)
  })
})

describe('owr-s2-4 step 2 (O9): the six facts first, today\'s rows under "More facts" (prototype rec.js "Order facts")', () => {
  it('the delivery way comes from the records only: a warehouse leg, a shared shipment, a lone one, none yet', () => {
    expect(deliveryWayOf({ chain: { shipments: [] } }, [{}])).toBe('WAREHOUSE')
    expect(deliveryWayOf({ chain: { shipments: [{ orders: [{ id: 'a' }, { id: 'b' }] }] } }, null)).toBe('TOGETHER')
    expect(deliveryWayOf({ chain: { shipments: [{ orders: [{ id: 'a' }] }] } }, [])).toBe('ALONE')
    expect(deliveryWayOf({ chain: { shipments: [{}] } }, undefined)).toBe('ALONE')
    expect(deliveryWayOf({ chain: { shipments: [] } }, null)).toBeNull()
  })
  it('the pieces are the lines\' pieces; a charge line is not a piece', () => {
    expect(orderPiecesOf({ lines: [{ quantity: 8 }, { quantity: 4 }, { quantity: 1, feeKind: 'DEVELOPMENT' }] })).toBe(12)
  })
  it('the card: Order · Customer · Pieces · Material · Delivery, then On the floor, then ONE More facts fold with today\'s rows', () => {
    const card = read('./FactsCard.tsx')
    const flow = card.slice(card.indexOf('if (model.flow) {'))
    const order = ["f('owr.facts.order')", "f('owr.facts.customer')", "f('lm.facts.pieces')", "f('owr.facts.material')", "f('owr.facts.delivery')", '<FloorFact ', "<Disclosure className=\"fw-flow-morefacts\" summary={f('owr.facts.more')}>"].map((part) => flow.indexOf(part))
    expect(order.every((at) => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(flow).toContain('{today}')
    // the Incoterm and the payment terms stay readable (legal documents print them): inside today's rows
    const today = card.slice(card.indexOf('const today = ('), card.indexOf('if (model.flow) {'))
    expect(today).toContain("label={q('terms.incoterm')}")
    expect(today).toContain("label={t('facts.payment')}")
    for (const key of ['owr.facts.order', 'owr.facts.customer', 'owr.facts.material', 'owr.facts.delivery', 'owr.facts.more', 'owr.facts.way.WAREHOUSE', 'owr.facts.way.TOGETHER', 'owr.facts.way.ALONE', 'owr.facts.way.NONE']) has(key)
  })
})

describe('owr-s2-4 step 3 (O10): ONE Sizes cell per line (prototype rec.js linesTable "Sizes")', () => {
  const line = { kind: 'line' as const, key: 'l1', removed: false, typeable: true, line: { id: 'l1', kind: 'SIZE_GRID', baseSize: null, quantity: 6, sizes: [{ size: 'S', quantity: 2 }, { size: 'M', quantity: 3 }, { size: 'L', quantity: 1 }, { size: 'XL', quantity: 0 }] } } as never
  it('reads "S 2 · M 3 · L 1": each size with pieces, in the card\'s order; a size with none is left out', () => {
    expect(sizesLineOf(line, ['S', 'M', 'L', 'XL'], EMPTY_DRAFT)).toBe('S 2 · M 3 · L 1')
  })
  it('a typed size shows as typed; a line with no piece says nothing (the cell draws "–")', () => {
    const typed = { ...EMPTY_DRAFT, lines: { l1: { sizes: { M: 5 } } } } as never
    expect(sizesLineOf(line, ['S', 'M', 'L'], typed)).toBe('S 2 · M 5 · L 1')
    expect(cardChangedOf({ rows: [line], sizes: ['S', 'M', 'L'] }, typed)).toBe(true)
    expect(cardChangedOf({ rows: [line], sizes: ['S', 'M', 'L'] }, EMPTY_DRAFT)).toBe(false)
  })
  it('the table: one Sizes column on the real page, the per-size editor after a press (its first box focused) or with a change', () => {
    const table = read('../lines/StyleTable.tsx')
    expect(table).toContain('const oneSizes = !!model.flow && perSize === null && !cardChangedOf(card, ctx.draft)')
    expect(table).toContain('const columns = columnsOf(reader, card.sizes, ctx.readyBy, oneSizes)')
    expect(table).toContain("if (column.key === 'sizes') return <SizesCell key=\"sizes\" row={row} card={card} ctx={ctx} mtm={mtm} onOpen={onPerSize} />")
    expect(table).toContain('onPerSize={() => setPerSize(row.key)}')
    for (const key of ['owr.lines.sizes', 'owr.lines.sizesOpen']) has(key)
  })
})

describe('owr-s2-4 step 1 (O7): the mockup viewer (prototype ui.js mockViewer)', () => {
  const pages = [
    { salesOrderLineId: 'l2', label: 'Line 2 · Race suit', fileId: 'f2', contentType: 'application/pdf' },
    { salesOrderLineId: 'l1', label: 'Line 1 · Jacket', fileId: 'f1', contentType: 'image/png' },
  ]
  const lines = [
    { id: 'l1', artwork: [{ fileId: 'f1', name: 'Jacket-mockup-1.png' }] },
    { id: 'l2', artwork: [] },
  ]
  it('one page a line, in the order\'s line order; the file name from the line\'s artwork, else the line\'s label (never made up)', () => {
    expect(mockPagesOf({ pages }, lines)).toEqual([
      { salesOrderLineId: 'l1', label: 'Line 1 · Jacket', fileId: 'f1', contentType: 'image/png', name: 'Jacket-mockup-1.png' },
      { salesOrderLineId: 'l2', label: 'Line 2 · Race suit', fileId: 'f2', contentType: 'application/pdf', name: 'Line 2 · Race suit' },
    ])
    expect(mockPagesOf({ pages: [] }, lines)).toEqual([])
  })
  it('the page\'s size in words: A4 (upright or across, ±3 mm, and while it draws), else its millimetres', () => {
    const f = ((key: string, params?: Record<string, unknown>) => (key === 'owr.mock.a4' ? 'A4' : `${String(params?.w)} × ${String(params?.h)} mm`)) as never
    expect(pageSizeWordsOf(null, f)).toBe('A4')
    expect(pageSizeWordsOf({ widthMm: 297, heightMm: 210 }, f)).toBe('A4')
    expect(pageSizeWordsOf({ widthMm: 211.5, heightMm: 296 }, f)).toBe('A4')
    expect(pageSizeWordsOf({ widthMm: 200, heightMm: 280 }, f)).toBe('200 × 280 mm')
  })
  it('the viewer reads S3\'s print read; a reader without it (403 / 404) or no design page keeps the order\'s ONE picture', () => {
    const viewer = read('./MockupPages.tsx')
    expect(viewer).toContain('readPlacements(api, props.orderId)')
    expect(viewer).toContain("if (pages.length === 0 || answer === null || answer === 'none') return <MockupViewer ")
    expect(viewer).toContain("{pages.length > 1 ? <Pill tone=\"neutral\">{f('owr.mock.of', { i: index + 1, n: pages.length })}</Pill> : null}")
    expect(viewer).toContain("{code.by ? f('owr.mock.placedBy', { name: code.by }) : f('owr.mock.usual')}")
    expect(viewer).toContain('atPiece={page.salesOrderLineId}')
    expect(read('./WhereCard.tsx')).toContain('mockup={/* owr-s2-4 step 1 (O7)')
    expect(read('./FlowParts.tsx')).toContain('{mockup ?? <MockupViewer orderId={orderId} number={number} read={read} source={source} />}')
    for (const key of ['owr.mock.openBig', 'owr.mock.openBigShort', 'owr.mock.page', 'owr.mock.a4', 'owr.mock.mm', 'owr.mock.of', 'owr.mock.code', 'owr.mock.placedBy', 'owr.mock.usual', 'owr.mock.place', 'owr.mock.strip', 'owr.mock.thumb', 'owr.mock.close', 'owr.mock.drawing', 'owr.mock.failed', 'owr.mock.region.TOP_RIGHT', 'owr.mock.region.BOTTOM_LEFT']) has(key)
  })
})
