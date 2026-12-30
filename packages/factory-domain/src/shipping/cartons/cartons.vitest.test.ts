import { describe, expect, it } from 'vitest'
import { rowsOfFields, type MarkTemplate, type MarkTemplateRow } from '../packaging/rules'
import { boxLink, cartonMarkCode, cartonMarks, DEFAULT_MARK_ROWS, fewMarks, markGroups, type MarkFacts, type MarkRow } from './marks'
import { databasePackingRefusal, unpackedInItalian } from './refusals'
import { sampleMarkFacts, sampleMarkValues } from './sample'
import { benchProblems, cellsOfPiece, countKnown, labelPrintable, marksCheck, marksCurrent, openCarton, renumbered, sizeGrid, takeInto, takeOutOf, type CartonLine, type CartonParcel, type ScannedPiece } from './rules'

const line = (id: string, values: Partial<CartonLine> = {}): CartonLine => ({
  id,
  cellId: 'c52',
  workOrderId: 'wo1',
  styleId: 'jkt',
  styleCode: 'JKT-01',
  colourwayId: 'blk',
  colourwayCode: 'BLK',
  size: '52',
  quantity: 3,
  parcelId: null,
  scanned: 0,
  serialIds: [],
  serialsInCarton: 0,
  serialTracked: false,
  ...values,
})
const parcel = (id: string, seq: number, values: Partial<CartonParcel> = {}): CartonParcel => ({ id, seq, closed: false, labelled: false, ...values })
const sku = (values: Partial<Extract<ScannedPiece, { kind: 'SKU' }>> = {}): ScannedPiece => ({ kind: 'SKU', code: 'JKT-01-BLK-52', styleId: 'jkt', styleCode: 'JKT-01', colourwayId: 'blk', colourwayCode: 'BLK', size: '52', ...values })
const serial = (values: Partial<Extract<ScannedPiece, { kind: 'SERIAL' }>> = {}): ScannedPiece => ({
  kind: 'SERIAL',
  serialId: 'sn1',
  serial: 'SN-1',
  cellId: 'c52',
  styleId: 'jkt',
  styleCode: 'JKT-01',
  colourwayId: 'blk',
  colourwayCode: 'BLK',
  size: '52',
  status: 'RELEASED',
  forOrder: true,
  shipmentLineId: null,
  onThisShipment: false,
  parcelId: null,
  bundleId: null,
  workOrderId: 'wo1',
  ...values,
})
const noSeq = () => null

describe('what a scanned garment is (LOG-007: refused in words on a wrong style, colour, size)', () => {
  const lines = [line('l1'), line('l2', { cellId: 'c50', size: '50' })]

  it('a SKU names the cells of its style, colour and size on the shipment', () => {
    expect(cellsOfPiece(sku(), lines, noSeq)).toEqual({ ok: true, cellIds: ['c52'] })
    expect(cellsOfPiece(sku({ styleId: 'pants', styleCode: 'PNT-02' }), lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'WRONG_STYLE', message: 'Style PNT-02 is not on this shipment.' } })
    expect(cellsOfPiece(sku({ colourwayId: 'red', colourwayCode: 'RED' }), lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'WRONG_COLOUR', message: 'JKT-01 in RED is not on this shipment.' } })
    expect(cellsOfPiece(sku({ size: '54' }), lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'WRONG_SIZE', message: 'JKT-01 BLK size 54 is not on this shipment.' } })
  })

  it('a serial-tracked style is scanned by its serial (PPE traceability: the serial goes into its carton)', () => {
    const tracked = lines.map((entry) => ({ ...entry, serialTracked: true }))
    expect(cellsOfPiece(sku(), tracked, noSeq)).toMatchObject({ ok: false, refusal: { code: 'SERIAL_NEEDED' } })
    expect(cellsOfPiece({ kind: 'BATCH', code: 'BT-1', workOrderId: 'wo1', cellId: null }, tracked, noSeq)).toMatchObject({ ok: false, refusal: { code: 'SERIAL_NEEDED' } })
    expect(cellsOfPiece(serial(), tracked, noSeq)).toEqual({ ok: true, cellIds: ['c52'] })
  })

  it('a serial: released, for an order, not packed elsewhere or already in a carton', () => {
    expect(cellsOfPiece(serial({ status: 'MADE' }), lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'NOT_RELEASED' } })
    expect(cellsOfPiece(serial({ forOrder: false }), lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'NOT_FOR_ORDER' } })
    expect(cellsOfPiece(serial({ shipmentLineId: 'other', onThisShipment: false }), lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'OTHER_SHIPMENT' } })
    expect(cellsOfPiece(serial({ shipmentLineId: 'l1', onThisShipment: true, parcelId: 'p1' }), lines, () => 2)).toMatchObject({ ok: false, refusal: { code: 'ALREADY_PACKED', message: 'Serial SN-1 is in carton 2 already.' } })
    expect(cellsOfPiece(serial({ cellId: 'c54', size: '54' }), lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'WRONG_SIZE' } })
  })

  it('a batch label names its one cell with garments left, or asks for the colour and size', () => {
    expect(cellsOfPiece({ kind: 'BATCH', code: 'BT-1', workOrderId: 'wo1', cellId: null }, lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'SIZE_NEEDED', message: 'Batch BT-1 has BLK 52, BLK 50 left on this shipment: choose the colour and size.' } })
    expect(cellsOfPiece({ kind: 'BATCH', code: 'BT-1', workOrderId: 'wo1', cellId: 'c50' }, lines, noSeq)).toEqual({ ok: true, cellIds: ['c50'] })
    expect(cellsOfPiece({ kind: 'BATCH', code: 'BT-1', workOrderId: 'wo1', cellId: null }, [line('l1'), line('l2', { cellId: 'c50', size: '50', scanned: 3, parcelId: 'p1' })], noSeq)).toEqual({ ok: true, cellIds: ['c52'] })
    expect(cellsOfPiece({ kind: 'BATCH', code: 'BT-9', workOrderId: 'wo9', cellId: null }, lines, noSeq)).toMatchObject({ ok: false, refusal: { code: 'WRONG_BATCH' } })
  })
})

describe('where the garment goes in the carton (LOG-007, LOG-010)', () => {
  it('counts it on the cell line in the carton while it has garments not scanned', () => {
    const lines = [line('l1', { parcelId: 'p1', scanned: 1 })]
    expect(takeInto(lines, ['c52'], [parcel('p1', 1)], 'p1', { serial: false, serialLineId: null })).toEqual({ ok: true, take: { kind: 'COUNT', lineId: 'l1' } })
  })

  it('else moves one garment from the loose line: a new line in the carton, onto its line there, or the whole line', () => {
    expect(takeInto([line('loose')], ['c52'], [parcel('p1', 1)], 'p1', { serial: false, serialLineId: null })).toEqual({ ok: true, take: { kind: 'MOVE', fromLineId: 'loose', intoLineId: null, whole: false } })
    expect(takeInto([line('loose'), line('in', { parcelId: 'p1', quantity: 2, scanned: 2 })], ['c52'], [parcel('p1', 1)], 'p1', { serial: false, serialLineId: null })).toEqual({ ok: true, take: { kind: 'MOVE', fromLineId: 'loose', intoLineId: 'in', whole: false } })
    expect(takeInto([line('loose', { quantity: 1 })], ['c52'], [parcel('p1', 1)], 'p1', { serial: false, serialLineId: null })).toEqual({ ok: true, take: { kind: 'MOVE', fromLineId: 'loose', intoLineId: null, whole: true } })
  })

  it('never takes a garment out of a closed or labelled carton; an extra piece is refused with the count', () => {
    const closed = [line('l1', { parcelId: 'p1', scanned: 2 })]
    expect(takeInto(closed, ['c52'], [parcel('p1', 1, { closed: true }), parcel('p2', 2)], 'p2', { serial: false, serialLineId: null })).toMatchObject({ ok: false, refusal: { code: 'EXTRA_PIECE' } })
    const full = [line('l1', { parcelId: 'p1', scanned: 3 })]
    expect(takeInto(full, ['c52'], [parcel('p1', 1)], 'p1', { serial: false, serialLineId: null })).toMatchObject({ ok: false, refusal: { code: 'EXTRA_PIECE', message: 'All 3 of JKT-01 BLK size 52 on this shipment are in cartons already: this one is an extra piece.' } })
  })

  it('a serial needs a garment without its serial; a serial already on a line of the shipment brings its garment', () => {
    const withSerials = [line('l1', { parcelId: 'p1', quantity: 2, scanned: 0, serialIds: ['a', 'b'] })]
    expect(takeInto(withSerials, ['c52'], [parcel('p1', 1)], 'p1', { serial: true, serialLineId: null })).toMatchObject({ ok: false, refusal: { code: 'EXTRA_PIECE' } })
    expect(takeInto(withSerials, ['c52'], [parcel('p1', 1)], 'p1', { serial: true, serialLineId: 'l1' })).toEqual({ ok: true, take: { kind: 'COUNT', lineId: 'l1' } })
    // A garment counted in the carton without its serial there: the serial takes the carton, the count stays.
    const countedWithout = [line('l1', { parcelId: 'p1', quantity: 1, scanned: 1, serialIds: ['a'], serialsInCarton: 0 })]
    expect(takeInto(countedWithout, ['c52'], [parcel('p1', 1)], 'p1', { serial: true, serialLineId: 'l1' })).toEqual({ ok: true, take: { kind: 'ATTACH', lineId: 'l1' } })
    expect(takeInto([line('l1', { parcelId: 'p1', quantity: 2, scanned: 1, serialIds: [] })], ['c52'], [parcel('p1', 1)], 'p1', { serial: true, serialLineId: null })).toEqual({ ok: true, take: { kind: 'ATTACH', lineId: 'l1' } })
    const loose = [line('loose', { quantity: 2, serialIds: ['a'] })]
    expect(takeInto(loose, ['c52'], [parcel('p1', 1)], 'p1', { serial: true, serialLineId: 'loose' })).toEqual({ ok: true, take: { kind: 'MOVE', fromLineId: 'loose', intoLineId: null, whole: false } })
  })

  it('takes a garment out of its carton back to the loose line (or as one), only when it is in that carton', () => {
    const lines = [line('in', { parcelId: 'p1', quantity: 2, scanned: 2 }), line('loose', { quantity: 1 })]
    expect(takeOutOf(lines, ['c52'], 'p1', { serialLineId: null, serialParcelId: null }, 'Code X')).toEqual({ ok: true, out: { lineId: 'in', intoLineId: 'loose', whole: false } })
    expect(takeOutOf([line('in', { parcelId: 'p1', quantity: 1, scanned: 1 })], ['c52'], 'p1', { serialLineId: null, serialParcelId: null }, 'Code X')).toEqual({ ok: true, out: { lineId: 'in', intoLineId: null, whole: true } })
    expect(takeOutOf(lines, ['c52'], 'p2', { serialLineId: null, serialParcelId: null }, 'Code X')).toMatchObject({ ok: false, refusal: { code: 'NOT_IN_CARTON', message: 'Code X is not in this carton.' } })
    expect(takeOutOf(lines, ['c52'], 'p1', { serialLineId: 'in', serialParcelId: 'p2' }, 'Serial SN-1')).toMatchObject({ ok: false, refusal: { code: 'NOT_IN_CARTON' } })
  })
})

describe('the size grid, the cartons and what packing still needs', () => {
  it('counts ordered against packed per style, colour and size', () => {
    const grid = sizeGrid([line('a', { parcelId: 'p1', quantity: 2, scanned: 2 }), line('b', { quantity: 1 }), line('c', { cellId: 'c50', size: '50', quantity: 2, scanned: 1, parcelId: 'p2' })])
    expect(grid).toEqual([{ styleId: 'jkt', colourwayId: 'blk', serialTracked: false, sizes: [{ size: '52', cellIds: ['c52'], ordered: 3, packed: 2 }, { size: '50', cellIds: ['c50'], ordered: 2, packed: 1 }] }])
  })

  it('numbers closed cartons "n of N" by place and count; their marks are current only when printed since', () => {
    const parcels = [
      { id: 'p1', seq: 1, cartonNumber: 1, cartonCount: 1, marksPrinted: true },
      { id: 'p2', seq: 2, cartonNumber: null, cartonCount: null, marksPrinted: false },
    ]
    expect(renumbered(parcels)).toEqual([{ id: 'p1', cartonNumber: 1, cartonCount: 2, labelStays: true }])
    expect(marksCurrent(parcels[0]!, 1)).toBe(true)
    expect(marksCurrent(parcels[0]!, 2)).toBe(false)
    const problems = (status: 'DRAFT' | 'SHIPPED') => benchProblems([line('a', { parcelId: 'p2', scanned: 1, serialIds: ['s'] })], parcels.map((entry) => ({ ...entry, hasContents: true })), status)
    expect(problems('DRAFT')).toEqual(['NOT_SCANNED', 'SERIALS_NOT_IN_CARTONS', 'CARTON_OPEN', 'MARKS_NOT_PRINTED'])
    // The goods left: nothing prints a numbered box's label there.
    expect(problems('SHIPPED')).not.toContain('MARKS_NOT_PRINTED')
  })

  it('a label that says only its own number stays true when boxes are added; one that says a count does not', () => {
    const box = (labelCount: number | null, extra = {}) => ({ id: 'p1', seq: 1, cartonNumber: 1, cartonCount: 1, marksPrinted: true, labelCount, ...extra })
    const second = { id: 'p2', seq: 2, cartonNumber: null, cartonCount: null, marksPrinted: false }
    expect(renumbered([box(null), second])[0]).toMatchObject({ cartonCount: 2, labelStays: true })
    expect(renumbered([box(1), second])[0]).toMatchObject({ cartonCount: 2, labelStays: false })
    expect([marksCurrent(box(null, { cartonCount: 2 }), 2), marksCurrent(box(1, { cartonCount: 2 }), 2), marksCurrent(box(2, { cartonCount: 2 }), 2)]).toEqual([true, false, true])
    // Another number is another label, whatever it says about the count.
    expect(renumbered([box(null, { seq: 2 }), { ...second, seq: 1 }])[0]).toMatchObject({ cartonNumber: 2, labelStays: false })
  })

  it('how many boxes there are is known with the last one: every piece in a closed box, or the shipment packed', () => {
    const closed = { id: 'p1', seq: 1, cartonNumber: 1, cartonCount: 1, marksPrinted: false, hasContents: true }
    const all = [line('a', { parcelId: 'p1', quantity: 1, scanned: 1 })]
    expect(countKnown(all, [closed], 'DRAFT')).toBe(true)
    expect(countKnown([...all, line('b', { quantity: 1, scanned: 0 })], [closed], 'DRAFT')).toBe(false)
    expect(countKnown(all, [closed, { ...closed, id: 'p2', seq: 2, cartonNumber: null, cartonCount: null }], 'DRAFT')).toBe(false)
    // An empty open box is none.
    expect(countKnown(all, [closed, { ...closed, id: 'p2', seq: 2, cartonNumber: null, cartonCount: null, hasContents: false }], 'DRAFT')).toBe(true)
    expect(countKnown([line('b', { quantity: 1, scanned: 0 })], [], 'PACKED')).toBe(true)
  })

  it('a scan without a carton goes into the last open one without a label', () => {
    expect(openCarton([parcel('p1', 1), parcel('p2', 2), parcel('p3', 3, { closed: true })])?.id).toBe('p2')
    expect(openCarton([parcel('p1', 1, { labelled: true })])).toBeNull()
  })
})

describe("whether a box's label prints now (box labels, 2026-12-22)", () => {
  const box = (values: Partial<Parameters<typeof labelPrintable>[0]> = {}) => ({ cartonNumber: null, garments: 2, scanned: 0, ...values })
  it('a closed box always; a box the office packed once the shipment is packed, in a DRAFT by the office alone, while nothing is scanned into it', () => {
    expect(labelPrintable(box({ cartonNumber: 1, scanned: 2 }), { status: 'DRAFT', office: false })).toBe(true)
    expect(labelPrintable(box(), { status: 'DRAFT', office: false })).toBe(false)
    expect(labelPrintable(box(), { status: 'DRAFT', office: true })).toBe(true)
    expect(labelPrintable(box({ scanned: 1 }), { status: 'DRAFT', office: true })).toBe(false)
    for (const status of ['PACKED', 'SHIPPED'] as const) expect(labelPrintable(box({ scanned: 1 }), { status, office: false })).toBe(true)
    expect(labelPrintable(box({ garments: 0 }), { status: 'PACKED', office: true })).toBe(false)
  })
})

describe('a label with almost nothing on it (its box number then prints very big)', () => {
  const row = (field: MarkRow['field'], big = false, source: MarkRow['source'] = 'FIELD'): MarkRow => ({ key: field ?? 'own', field, label: '', lines: ['x'], big, source, named: false })
  const hero = [row('CARTON_NUMBER', true), row('QUANTITY', true)]
  const few = (...rows: MarkRow[]) => fewMarks({ rows })
  it('nothing, the box and its pieces, and up to two lines of small rows', () => {
    expect([few(), few(...hero), few(...hero, row('CUSTOMER_ORDER'), row('ORIGIN'), row(null, false, 'TEXT'))]).toEqual([true, true, true])
    expect(few(...hero, row('CUSTOMER_ORDER'), row('ORIGIN'), row('BATCH'), row(null, false, 'TEXT'))).toBe(false)
  })
  it('never with sizes, or an address or another row in large', () => {
    expect([few(...hero, row('SIZES')), few(...hero, row('SHIP_TO', true)), few(...hero, row(null, true, 'TEXT'))]).toEqual([false, false, false])
  })
})

describe("a carton's shipping marks (LOG-013)", () => {
  const facts: MarkFacts = {
    sender: { name: 'Demo Pelle', line1: 'Via Uno 1', postalCode: '20100', city: 'Milano', country: 'IT' },
    shipTo: { name: 'Demo Brand GmbH', line1: 'Weg 2', postalCode: '10115', city: 'Berlin', country: 'DE' },
    customerOrder: 'PO-778',
    orderNumber: 'SO-0042',
    shipmentNumber: 'SH-00012',
    cartonNumber: 2,
    cartonCount: 3,
    contents: [
      { styleCode: 'JKT-01', styleName: 'Giacca', colourwayCode: 'BLK', colourwayName: 'Nero', size: '50', quantity: 2, batchNumber: 'BT-41', originCountry: 'IT' },
      { styleCode: 'JKT-01', styleName: 'Giacca', colourwayCode: 'BLK', colourwayName: 'Nero', size: '52', quantity: 3, batchNumber: 'BT-41', originCountry: 'IT' },
    ],
    grossWeightKg: '12.4000',
    netWeightKg: '11.6000',
    dimensionsCm: { length: '60.00', width: '40.00', height: '40.00' },
    values: {},
    webOrigin: 'https://factory.example',
  }
  const template = (rows: readonly MarkTemplateRow[], values: Partial<MarkTemplate> = {}): MarkTemplate => ({ rows, logos: [], showCode: true, language: 'en', ...values })
  const own = (values: Partial<Extract<MarkTemplateRow, { kind: 'OWN' }>> = {}): MarkTemplateRow => ({ id: 'r1', kind: 'OWN', on: true, name: 'Season', text: null, perShipment: true, big: false, ...values })

  it("prints an old template's fields in order and in its language, from codes, not big, with their default words", () => {
    const marks = cartonMarks(template(rowsOfFields(['CARTON_NUMBER', 'CUSTOMER_ORDER', 'SIZES', 'QUANTITY', 'GROSS_WEIGHT', 'SHIP_TO', 'ORIGIN', 'CUSTOMER_STYLE']), { language: 'it' }), facts)
    expect(marks).toMatchObject({ language: 'it', code: 'SH-00012-2', link: 'https://factory.example/box/SH-00012-2', logos: [], box: { number: 2, count: 3 }, pieces: 5 })
    expect(marks.rows.map(({ key, label, lines }) => [key, label, lines])).toEqual([
      ['CARTON_NUMBER', 'Collo', ['2 / 3']],
      ['CUSTOMER_ORDER', 'PO', ['PO-778']],
      ['SIZES', 'Taglie', ['50 × 2 · 52 × 3']],
      ['QUANTITY', 'Pezzi', ['5']],
      ['GROSS_WEIGHT', 'Peso lordo', ['12,4 kg']],
      ['SHIP_TO', 'Consegnare a', ['Demo Brand GmbH', 'Weg 2', '10115 Berlin', 'GERMANIA']],
      // As recorded for customs, never a "Made in Italy" claim.
      ['ORIGIN', 'Paese di origine', ['Italia']],
    ])
    expect(marks.rows.every((row) => row.field === row.key && !row.big && !row.named && row.source === 'FIELD')).toBe(true)
  })

  it('prints in English for any other language; a field with nothing to show is left out; no template: box, pieces and address big', () => {
    const marks = cartonMarks(template(DEFAULT_MARK_ROWS, { language: 'de' }), { ...facts, customerOrder: null })
    expect(marks.language).toBe('en')
    expect(marks.rows.map((row) => row.key)).toEqual(['CARTON_NUMBER', 'QUANTITY', 'SHIP_TO', 'COLOUR', 'SIZES', 'BATCH'])
    expect(marks.rows.filter((row) => row.big).map((row) => row.label)).toEqual(['Box', 'Pieces', 'Deliver to'])
    expect(marks.rows.find((row) => row.field === 'BATCH')?.lines).toEqual(['BT-41'])
    expect(cartonMarkCode('SH 00012', 1)).toBe('SH00012-1')
  })

  it("prints the Owner's names, order and big rows; a row switched off is left out", () => {
    const marks = cartonMarks(
      template([
        { id: 'a', kind: 'FIELD', field: 'CUSTOMER_ORDER', on: true, name: 'PO', big: true },
        { id: 'b', kind: 'FIELD', field: 'SHIP_TO', on: false, name: null, big: true },
        { id: 'c', kind: 'FIELD', field: 'COLOUR', on: true, name: null, big: false },
      ]),
      facts,
    )
    expect(marks.rows).toEqual([
      { key: 'CUSTOMER_ORDER', field: 'CUSTOMER_ORDER', label: 'PO', lines: ['PO-778'], big: true, source: 'FIELD', named: true },
      { key: 'COLOUR', field: 'COLOUR', label: 'Colour', lines: ['Nero'], big: false, source: 'FIELD', named: false },
    ])
  })

  it('own rows: a fixed text on every box (whole, also without a name), the value typed on the shipment, nothing typed left off', () => {
    const long = 'x'.repeat(120)
    const rows = [own({ id: 'care', name: '', text: long, perShipment: false }), own(), own({ id: 'r2', name: 'Pallet' }), own({ id: 'r3', name: 'Off', on: false })]
    const marks = cartonMarks(template(rows), { ...facts, values: { r1: 'SS27', r3: 'never', gone: 'never' } })
    expect(marks.rows).toEqual([
      { key: 'care', field: null, label: '', lines: [long], big: false, source: 'TEXT', named: false },
      { key: 'r1', field: null, label: 'Season', lines: ['SS27'], big: false, source: 'SHIPMENT', named: true },
    ])
  })

  it('without any row, logo or code it still says which box it is and what is inside; the logos keep their order', () => {
    expect(cartonMarks(template([], { showCode: false }), facts)).toMatchObject({ link: null, code: 'SH-00012-2', logos: [], box: { number: 2, count: 3 }, pieces: 5, rows: [] })
    expect(cartonMarks(template([], { logos: [{ fileId: 'left' }, { fileId: 'right' }] }), facts).logos).toEqual([{ fileId: 'left' }, { fileId: 'right' }])
    expect(boxLink('https://factory.example/', 'SH/1-2')).toBe('https://factory.example/box/SH%2F1-2')
  })

  it('the default words are those of the approved picture, in both languages; a name the Owner gave wins', () => {
    const words = (language: string, name: string | null = null) =>
      cartonMarks(template(rowsOfFields(['SHIP_TO', 'CUSTOMER_ORDER', 'DIMENSIONS']).map((row) => ({ ...row, name })), { language }), facts).rows.map((row) => row.label)
    expect(words('en')).toEqual(['Deliver to', 'PO', 'Box size'])
    expect(words('it')).toEqual(['Consegnare a', 'PO', 'Misure del collo'])
    expect(words('en', 'Own')).toEqual(['Own', 'Own', 'Own'])
  })

  it('an address ends with its country, by name and in capitals, wherever it is', () => {
    const last = (country: string, language: string) => cartonMarks(template(rowsOfFields(['SHIP_TO']), { language }), { ...facts, shipTo: { ...facts.shipTo, country } }).rows[0]!.lines.at(-1)
    expect(['DE', 'PK', 'US', 'TR'].map((country) => last(country, 'en'))).toEqual(['GERMANY', 'PAKISTAN', 'UNITED STATES', expect.stringMatching(/^T[UÜ]RK/)])
    expect(['PK', 'JP'].map((country) => last(country, 'it'))).toEqual(['PAKISTAN', 'GIAPPONE'])
    expect(last('??', 'en')).toBe('??')
  })

  it('the link names the portal to sign in to, each part encoded', () => {
    expect(boxLink('https://factory.example', 'SH-1-2', { tenant: 'seed', company: 'SEED A&B' })).toBe('https://factory.example/box/SH-1-2?p=seed~SEED%20A%26B')
    expect(cartonMarks(template([]), { ...facts, signIn: { tenant: 'seed', company: 'A' } }).link).toBe('https://factory.example/box/SH-00012-2?p=seed~A')
  })

  it("the sizes stand in the style's own order, on the tables and in words; a size it does not name comes last", () => {
    const [jacket] = facts.contents
    const of = (size: string, quantity: number, range?: readonly string[]) => ({ ...jacket!, size, quantity, ...(range ? { range } : {}) })
    const range = ['S', 'M', 'L', 'XL']
    const contents = [of('60', 1, range), of('XL', 2, range), of('7', 1, range), of('S', 1, range), of('M', 4, range)]
    expect(markGroups(contents)[0]!.sizes.map((entry) => entry.size)).toEqual(['S', 'M', 'XL', '7', '60'])
    expect(cartonMarks(template(rowsOfFields(['SIZES'])), { ...facts, contents }).rows[0]!.lines).toEqual(['S × 1 · M × 4 · XL × 2 · 7 × 1 · 60 × 1'])
    // A garment made to measure: in the label's language, in the sentence and in the table.
    const measured = (language: string) => cartonMarks(template(rowsOfFields(['SIZES']), { language }), { ...facts, contents: [{ ...jacket!, size: 'MTM', quantity: 1 }] })
    expect([measured('it').rows[0]!.lines, measured('en').rows[0]!.lines, measured('it').groups[0]!.sizes]).toEqual([['su misura × 1'], ['made to measure × 1'], [{ size: 'su misura', quantity: 1 }]])
    // Without the range: by name, numbers as numbers.
    expect(markGroups([of('52', 1), of('50', 1), of('8', 1)])[0]!.sizes.map((entry) => entry.size)).toEqual(['8', '50', '52'])
  })

  it("the sample box: this customer's name or the seed's, a season for a season's row, the page's word for another", () => {
    const rows = [own({ id: 's', name: 'Stagione' }), own({ id: 'd', name: 'Drop' }), own({ id: 't', name: '', text: 'Fixed', perShipment: false })]
    const values = sampleMarkValues(rows, 'Sample')
    expect(values).toEqual({ s: 'SS27', d: 'Sample' })
    const marks = cartonMarks(template(rowsOfFields(['SHIP_TO', 'CUSTOMER_ORDER', 'GROSS_WEIGHT'])), sampleMarkFacts({ customer: 'Seed Racing', values }))
    expect(marks).toMatchObject({ code: 'SH-48213-2', pieces: 12, box: { number: 2, count: 3 } })
    expect(marks.rows.map((row) => row.lines[0])).toEqual(['Seed Racing', 'SEED-PO-78, PO-81', '14.5 kg'])
    expect(sampleMarkFacts({ customer: null, values }).shipTo.name).toBe('Seed Customer One')
  })

  it('nobody chose the product: no name and no code of it stands anywhere on the label, also with two products in the box', () => {
    const [first, second] = facts.contents
    const trousers = { ...first!, styleCode: 'PNT-04', styleName: 'Pantalone', size: '50', quantity: 1 }
    const red = { ...first!, styleCode: 'GLV-09', styleName: 'Guanto', colourwayCode: 'RED', colourwayName: 'Rosso', size: 'M', quantity: 4 }
    const contents = [{ ...first!, range: ['50', '52'] }, trousers, { ...second!, range: ['50', '52'] }, red]
    const marks = cartonMarks(template(DEFAULT_MARK_ROWS), { ...facts, contents })
    expect(JSON.stringify(marks)).not.toMatch(/JKT|PNT|GLV|Giacca|Pantalone|Guanto/)
    // What it can not tell apart is one table: every piece is counted, no two tables look the same.
    expect(marks.groups).toEqual([
      { style: '', colour: 'Nero', sizes: [{ size: '50', quantity: 3 }, { size: '52', quantity: 3 }] },
      { style: '', colour: 'Rosso', sizes: [{ size: 'M', quantity: 4 }] },
    ])
    expect(marks.rows.find((row) => row.field === 'SIZES')?.lines).toEqual(['Nero: 50 × 3 · 52 × 3', 'Rosso: M × 4'])
    expect(cartonMarks(template(rowsOfFields(['SIZES'])), { ...facts, contents }).groups).toEqual([{ style: '', colour: '', sizes: [{ size: '50', quantity: 3 }, { size: '52', quantity: 3 }, { size: 'M', quantity: 4 }] }])
    // Chosen, it stays: by its row, on; a row that is switched off says nothing.
    const chosen = rowsOfFields(['STYLE', 'COLOUR', 'SIZES'])
    expect(cartonMarks(template(chosen), { ...facts, contents }).groups.map((group) => group.style)).toEqual(['JKT-01 Giacca', 'PNT-04 Pantalone', 'GLV-09 Guanto'])
    expect(JSON.stringify(cartonMarks(template(chosen.map((row) => (row.id === 'STYLE' ? { ...row, on: false } : row))), { ...facts, contents }))).not.toContain('Giacca')
  })

  it("groups the box by style and colour in the box's order; two batches of a size add up", () => {
    const [first, second] = facts.contents
    const trousers = { ...first!, styleCode: 'PNT-04', styleName: 'Pantalone', size: '48', quantity: 1 }
    const contents = [first!, trousers, second!, { ...second!, batchNumber: 'BT-42', quantity: 1 }]
    expect(markGroups(contents)).toEqual([
      { style: 'JKT-01 Giacca', colour: 'Nero', sizes: [{ size: '50', quantity: 2 }, { size: '52', quantity: 4 }] },
      { style: 'PNT-04 Pantalone', colour: 'Nero', sizes: [{ size: '48', quantity: 1 }] },
    ])
    const marks = cartonMarks(template(rowsOfFields(['STYLE', 'COLOUR', 'SIZES'])), { ...facts, contents })
    expect(marks.pieces).toBe(7)
    expect(marks.rows.at(-1)!.lines).toEqual(['JKT-01 Giacca, Nero: 50 × 2 · 52 × 4', 'PNT-04 Pantalone, Nero: 48 × 1'])
    expect(cartonMarks(template([]), { ...facts, contents: [] })).toMatchObject({ groups: [], pieces: 0 })
  })
})

describe("the database's packing refusals in words (B-W2b-364's guards)", () => {
  it('words the ones a route can reach, and every other one in fixed words', () => {
    expect(databasePackingRefusal('packing: shipment x is PACKED with the contents of its cartons adding up to each line they hold (2 line(s) do not)')).toMatchObject({ path: 'packing/CONTENTS_DO_NOT_ADD_UP' })
    expect(databasePackingRefusal('packing: shipment x is PACKED with its numbered cartons each a different n, of N = its 3 carton(s) (reprint the marks)')).toMatchObject({ path: 'packing/MARKS_OUT_OF_DATE', message: 'The cartons\' marks do not say "n of 3" for each of the shipment\'s 3 carton(s): print the marks again.' })
    expect(databasePackingRefusal('packing: parcel x holds carton contents or packed serials; take them out first')).toMatchObject({ path: 'packing/PARCEL_HAS_CONTENTS' })
    expect(databasePackingRefusal('packing: shipment line x has carton contents; take them out first')).toMatchObject({ path: 'packing/LINE_HAS_CONTENTS' })
    expect(databasePackingRefusal("packing: shipment x is PACKED; its cartons' contents change only while it is a DRAFT")).toMatchObject({ path: 'packing/NOT_DRAFT' })
    expect(databasePackingRefusal('packing: TRUNCATE on "ParcelLine" is refused')).toMatchObject({ path: 'packing/REFUSED', message: 'The packing rules refuse this change.' })
    expect(databasePackingRefusal('carriers: shipment x has a tracking number typed by hand')).toBeNull()
  })
})

describe('owr-ov-d (BLOCKS D27): pack anyway when the customer needs no marks', () => {
  it('warns when the cartons\' "n of N" are no longer each a different n of the shipment\'s N, as the packing check counts', () => {
    expect(marksCheck([{ cartonNumber: 1, cartonCount: 2 }, { cartonNumber: 2, cartonCount: 2 }])).toBeNull()
    expect(marksCheck([{ cartonNumber: null, cartonCount: null }])).toBeNull()
    expect(marksCheck([{ cartonNumber: 1, cartonCount: 1 }, { cartonNumber: null, cartonCount: null }])).toMatchObject({ code: 'PACK_MARKS_NOT_CURRENT', overridable: true })
    expect(marksCheck([{ cartonNumber: 1, cartonCount: 2 }, { cartonNumber: 1, cartonCount: 2 }])?.words).toBe('The carton marks are not current: their "n of N" no longer matches the shipment\'s 2 carton(s). Reprint the marks, or pack anyway when the customer needs no marks.')
  })
})

describe('a garment that is not packed, in Italian', () => {
  it('a cancelled serial and one that left never read as one that waits for Quality', () => {
    expect(unpackedInItalian('La matricola X-1', 'VOID')).toBe('La matricola X-1 è annullata: non si imballa.')
    expect(unpackedInItalian('La matricola X-1', 'SHIPPED')).toBe('La matricola X-1 è già partita.')
    expect(unpackedInItalian('Questa matricola', 'MADE')).toMatch(/^Questa matricola non è ancora rilasciata dalla qualità/)
    expect(databasePackingRefusal('packing: serial 0f is VOID; only a RELEASED serial goes into a carton')).toMatchObject({ words: { it: 'Questa matricola è annullata: non si imballa.' } })
  })
})
