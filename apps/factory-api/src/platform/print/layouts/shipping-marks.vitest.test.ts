import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { cartonMarks, type MarkContent, type MarkFacts } from '@nexus/factory-domain/shipping/cartons/marks'
import type { MarkFieldRow, MarkOwnRow, MarkTemplate, MarkTemplateRow, ShippingMarkField } from '@nexus/factory-domain/shipping/packaging/rules'
import { markLogoArt, marksPdf, marksStockProblems, marksZpl, type MarkLogoArt } from './shipping-marks'
import { PAGE, placeMarks, QUIET_MODULES, wrapped, type Item, type Pen } from './shipping-marks-layout'
import { logoGraphic } from './shipping-marks-logos'

const STOCK = { dpi: 203, widthMm: 100, heightMm: 150 }

const field = (name: ShippingMarkField, over: Partial<MarkFieldRow> = {}): MarkFieldRow => ({ id: name, kind: 'FIELD', field: name, on: true, name: null, big: false, ...over })
const own = (id: string, over: Partial<MarkOwnRow>): MarkOwnRow => ({ id, kind: 'OWN', on: true, name: '', text: null, perShipment: false, big: false, ...over })
const BOX = field('CARTON_NUMBER', { big: true })
const PIECES = field('QUANTITY', { big: true })
const DELIVER = field('SHIP_TO', { big: true })
const ROWS: readonly MarkTemplateRow[] = [BOX, PIECES, DELIVER, field('STYLE'), field('COLOUR'), field('SIZES'), field('CUSTOMER_ORDER', { name: 'PO' }), own('season', { name: 'Season', perShipment: true }), own('care', { text: 'Keep dry. Max 5 boxes high.' })]

const content = (size: string, quantity: number, over: Partial<MarkContent> = {}): MarkContent => ({ styleCode: 'JKT-02', styleName: 'Racing jacket', colourwayCode: 'BLK', colourwayName: 'Black', size, quantity, batchNumber: null, originCountry: null, ...over })
const JACKET = [content('M', 4), content('L', 6), content('XL', 2)]
const trousers = { styleCode: 'PNT-04', styleName: 'Racing trousers' }

const marksOf = (rows: readonly MarkTemplateRow[], facts: Partial<MarkFacts> = {}, template: Partial<MarkTemplate> = {}) =>
  cartonMarks({ rows, logos: [], showCode: true, language: 'en', ...template }, {
    sender: null,
    shipTo: { name: 'Seed Customer One', line1: 'Via Demo 1', postalCode: '20100', city: 'Milano', country: 'IT' },
    customerOrder: 'SEED-PO-78',
    orderNumber: 'SO-0042',
    shipmentNumber: 'SH-48213',
    cartonNumber: 2,
    cartonCount: 3,
    contents: JACKET,
    grossWeightKg: null,
    netWeightKg: null,
    dimensionsCm: null,
    values: { season: 'SS27' },
    webOrigin: 'https://factory.example',
    ...facts,
  })

/** Half the size a character, as wide as it is anywhere: the layout's rules without a font. */
const pen: Pen = { measure: (text, size) => [...text].length * size * 0.5, qr: (_link, side) => ({ side, modules: 29, slack: 0 }) }
const place = (marks: ReturnType<typeof marksOf>, art?: MarkLogoArt, floor = 0.7): Item[] => placeMarks(pen, marks, art, PAGE, floor)
const texts = (items: readonly Item[]): string[] => items.flatMap((item) => (item.kind === 'text' ? [item.value] : []))
const textOf = (items: readonly Item[], value: string) => {
  const found = items.find((item) => item.kind === 'text' && item.value === value)
  if (found?.kind !== 'text') throw new Error(`No text "${value}" on the label: ${texts(items).join(' | ')}`)
  return found
}
const kindOf = <Kind extends Item['kind']>(items: readonly Item[], kind: Kind) => items.filter((item): item is Extract<Item, { kind: Kind }> => item.kind === kind)
/** How far down the body goes: its last thing above the QR. */
const lowest = (items: readonly Item[]): number => {
  const qr = kindOf(items, 'qr')[0]
  const above = items.slice(0, qr ? items.indexOf(qr) : items.length).concat(qr ? items.slice(items.indexOf(qr) + 1) : [])
  return Math.max(...above.map((item) => (item.kind === 'text' ? item.baseline : item.y + ('height' in item ? item.height : 0))).filter((y) => !qr || y < qr.y))
}

const picture = (colour: { r: number; g: number; b: number; alpha: number }, ground: { r: number; g: number; b: number; alpha: number }) =>
  sharp({ create: { width: 300, height: 100, channels: 4, background: ground } })
    .composite([{ input: { create: { width: 200, height: 60, channels: 4, background: colour } }, left: 50, top: 20 }])
    .png()
    .toBuffer()
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 }
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 }

describe('where the parts of a box label go (design 2)', () => {
  it('one product: the black tile and the pieces on one line, the customer large, one size table, two columns, the framed text, the QR foot', () => {
    const items = place(marksOf(ROWS))
    const [tile] = kindOf(items, 'fill')
    const pieces = textOf(items, '12')
    expect(textOf(items, 'Box')).toMatchObject({ white: true })
    expect(textOf(items, 'of 3')).toMatchObject({ white: true })
    expect(pieces.baseline).toBeGreaterThan(tile!.y)
    expect(pieces.baseline).toBeLessThan(tile!.y + tile!.height)
    expect(pieces.x).toBeGreaterThan(tile!.x + tile!.width)
    expect(textOf(items, 'Deliver to').size).toBeLessThan(textOf(items, 'Seed Customer One').size)
    expect(texts(items)).toEqual(expect.arrayContaining(['Via Demo 1', '20100 Milano', 'ITALY', 'JKT-02 Racing jacket, Black', 'M', '4', 'L', '6', 'XL', 'PO', 'SEED-PO-78', 'Season', 'SS27', 'Keep dry. Max 5 boxes high.']))
    // PO and Season side by side; the default name of Sizes is not printed.
    expect(textOf(items, 'PO').baseline).toBe(textOf(items, 'Season').baseline)
    expect(texts(items)).not.toContain('Sizes')
    // Two frames: the size table and the own text.
    expect(kindOf(items, 'frame')).toHaveLength(2)
    expect(texts(items)).toEqual(expect.arrayContaining(['SH-48213-2']))
    expect(kindOf(items, 'qr')[0]).toMatchObject({ side: 112, link: 'https://factory.example/box/SH-48213-2' })
  })

  it('follows the Owner\'s order, and the pieces alone when the box number is off', () => {
    const items = place(marksOf([field('CUSTOMER_ORDER'), DELIVER, PIECES]))
    expect(textOf(items, 'SEED-PO-78').baseline).toBeLessThan(textOf(items, 'Seed Customer One').baseline)
    expect(textOf(items, 'Seed Customer One').baseline).toBeLessThan(textOf(items, '12').baseline)
    expect(kindOf(items, 'fill')).toHaveLength(0)
  })

  it('no rows at all: the big box number, the pieces and a bigger QR', () => {
    const items = place(marksOf([]))
    expect(textOf(items, '2').size).toBeGreaterThan(100)
    expect(texts(items)).toEqual(expect.arrayContaining(['Box', '2', 'of 3', '12', 'pieces']))
    expect(kindOf(items, 'qr')[0]!.side).toBe(150)
  })

  it('almost everything switched off (the approved picture): the box number very big, the pieces under it, the bigger QR', () => {
    const facts = [field('CUSTOMER_ORDER'), own('season', { name: 'Season', perShipment: true }), own('care', { text: 'Keep dry' })]
    for (const rows of [[BOX, PIECES], [PIECES, BOX], [BOX, PIECES, ...facts]]) {
      const items = place(marksOf(rows))
      const [tile] = kindOf(items, 'fill')
      expect(textOf(items, '2').size).toBeGreaterThanOrEqual(104 * 0.7)
      expect(textOf(items, '12').x).toBe(tile!.x)
      expect(textOf(items, '12').baseline).toBeGreaterThan(tile!.y + tile!.height)
      const qr = kindOf(items, 'qr')[0]!
      expect(qr.side).toBe(150)
      expect(lowest(items)).toBeLessThanOrEqual(qr.y - (QUIET_MODULES * qr.side) / 29 + 0.01)
    }
    // The same as with no rows at all.
    expect(place(marksOf([BOX, PIECES]))).toEqual(place(marksOf([])))
    expect(texts(place(marksOf([BOX, PIECES, ...facts])))).toEqual(expect.arrayContaining(['SEED-PO-78', 'SS27', 'Keep dry']))
  })

  it('an address, the sizes or another large row keeps the normal label; so does a label where the big number would push a row off', () => {
    const normal = (rows: readonly MarkTemplateRow[], floor = 0.7) => {
      const items = place(marksOf(rows), undefined, floor)
      expect(kindOf(items, 'qr')[0]!.side).toBe(112)
      expect(textOf(items, '2').size).toBe(44)
      expect(texts(items)).not.toContain('…')
    }
    for (const row of [DELIVER, field('SIZES'), field('CUSTOMER_ORDER', { big: true })]) normal([BOX, PIECES, row])
    // The smallest stock: nothing may shrink there.
    normal([BOX, PIECES, own('a', { text: 'Keep dry and never put more than five boxes on top of it' }), own('b', { text: 'Keep dry and never put more than five boxes on top of it' })], 1)
  })

  it('a very big box number wider than the label shrinks to it, its name whole', () => {
    const items = place(marksOf([{ ...BOX, name: 'Carton no.' }], { cartonNumber: 112, cartonCount: 120 }))
    const [tile] = kindOf(items, 'fill')
    expect(tile!.x + tile!.width).toBeLessThanOrEqual(PAGE.width - 17 + 0.01)
    expect(textOf(items, 'Carton no.')).toMatchObject({ white: true })
    expect(textOf(items, '112').size).toBeGreaterThan(44)
  })

  it('several products: a table each, with its own heading', () => {
    const items = place(marksOf(ROWS, { contents: [content('M', 4), content('L', 3), content('48', 2, trousers), content('50', 3, trousers)] }))
    expect(texts(items)).toEqual(expect.arrayContaining(['JKT-02 Racing jacket, Black', 'PNT-04 Racing trousers, Black']))
    expect(kindOf(items, 'frame')).toHaveLength(3)
  })

  it('too many products: shrunk to 70 %, then "+ N more products" — never a silent cut, never into the QR', () => {
    const contents = Array.from({ length: 12 }, (_, at) => content('M', 1, { styleCode: `STY-${at}` }))
    const items = place(marksOf(ROWS, { contents }))
    const headings = texts(items).filter((value) => value.startsWith('STY-')).length
    expect(headings).toBeGreaterThan(0)
    expect(texts(items)).toContain(`+ ${12 - headings} more products`)
    expect(textOf(items, 'SEED-PO-78').size).toBeCloseTo(13 * 0.7)
    const qr = kindOf(items, 'qr')[0]!
    expect(qr.side).toBe(112)
    expect(lowest(items)).toBeLessThanOrEqual(qr.y - (QUIET_MODULES * qr.side) / 29 + 0.01)
  })

  it('one product of very many sizes: the ones that do not fit are counted', () => {
    const items = place(marksOf(ROWS, { contents: Array.from({ length: 90 }, (_, at) => content(`Custom ${at}`, 1)) }))
    const shown = texts(items).filter((value) => value.startsWith('Custom ')).length
    expect(shown).toBeLessThan(90)
    expect(texts(items)).toContain(`+ ${90 - shown} more sizes`)
  })

  it('style or colour off leaves the heading; sizes off makes them small rows; an own name of Sizes prints above the tables', () => {
    expect(texts(place(marksOf([field('COLOUR'), field('SIZES')])))).toContain('Black')
    expect(texts(place(marksOf([field('STYLE'), field('COLOUR', { on: false }), field('SIZES')])))).toContain('JKT-02 Racing jacket')
    const bare = texts(place(marksOf([field('SIZES')])))
    expect(bare).toContain('XL')
    expect(bare.some((value) => value.includes('JKT-02'))).toBe(false)
    const noSizes = place(marksOf([field('STYLE'), field('COLOUR')]))
    expect(texts(noSizes)).toEqual(expect.arrayContaining(['Style', 'JKT-02 Racing jacket', 'Colour', 'Black']))
    expect(kindOf(noSizes, 'frame')).toHaveLength(0)
    expect(texts(place(marksOf([field('SIZES', { name: 'What is inside' })])))).toContain('What is inside')
  })

  it('an own row: its name before a fixed text; a typed value as a small row, left out while it is empty', () => {
    const rows = [own('a', { name: 'Care', text: 'Keep dry' }), own('season', { name: 'Season', perShipment: true })]
    expect(texts(place(marksOf(rows)))).toEqual(expect.arrayContaining(['Care: Keep dry', 'Season', 'SS27']))
    expect(texts(place(marksOf(rows, { values: {} })))).not.toContain('Season')
  })

  it('the code switched off: no QR and no code text', () => {
    const items = place(marksOf(ROWS, {}, { showCode: false }))
    expect(kindOf(items, 'qr')).toHaveLength(0)
    expect(texts(items).some((value) => value.includes('SH-48213') || value.startsWith('Scan'))).toBe(false)
  })

  it('a very long text takes three lines and ends in "…"; a word longer than a line is broken', () => {
    const lines = wrapped(pen, 'word '.repeat(200).trim(), 13, false, 296)
    expect(lines).toHaveLength(3)
    expect(lines[2]).toMatch(/…$/)
    expect(wrapped(pen, 'W'.repeat(100), 13, false, 296).every((line) => pen.measure(line, 13, false) <= 296)).toBe(true)
    expect(wrapped(pen, 'short', 13, false, 296)).toEqual(['short'])
    const items = place(marksOf(ROWS, { customerOrder: 'SEED PO '.repeat(60).trim() }))
    expect(texts(items).filter((value) => /^(SEED|PO) /.test(value))).toHaveLength(3)
  })

  describe('the address to deliver to: name, street, place, country, each whole on a line of its own', () => {
    const LONG = { name: 'Seed Motorcycle Clothing and Racing Equipment Trading Company of the Northern Harbour', line1: 'Seed Harbour Industrial Estate, Building 14, Second Entrance, Gate C, Loading Bay 27', line2: 'Care of the Goods Office', postalCode: 'SE12 9XY', city: 'Seedbridge upon the Long River', province: 'SD' }
    const COUNTRIES = [['DE', 'GERMANY'], ['PK', 'PAKISTAN'], ['US', 'UNITED STATES'], ['IT', 'ITALY']] as const
    /** The lines from the address's name down to its country, as they stand. */
    const addressOf = (items: readonly Item[], first: string, country: string) => {
      const all = items.filter((item): item is Extract<Item, { kind: 'text' }> => item.kind === 'text')
      const [from, to] = [all.findIndex((item) => first.startsWith(item.value)), all.findIndex((item) => item.value === country)]
      if (from === -1 || to === -1) throw new Error(`No address on the label: ${texts(items).join(' | ')}`)
      return all.slice(from, to + 1)
    }
    for (const big of [true, false]) {
      it(`${big ? 'a large row' : 'a small row'}: nothing is cut, however long, in any country; what follows stands under it`, () => {
        for (const [country, printed] of COUNTRIES) {
          const items = place(marksOf([BOX, PIECES, field('SHIP_TO', { big }), field('CUSTOMER_ORDER'), field('SIZES')], { shipTo: { ...LONG, country } }))
          const lines = addressOf(items, LONG.name, printed)
          expect(lines.map((line) => line.value).join(' ')).toBe([LONG.name, LONG.line1, LONG.line2, 'SE12 9XY Seedbridge upon the Long River (SD)', printed].join(' '))
          expect(lines.every((line) => line.x === lines[0]!.x && pen.measure(line.value, line.size, line.bold) <= line.width)).toBe(true)
          expect(lines.map((line) => line.baseline)).toEqual([...lines.map((line) => line.baseline)].sort((a, b) => a - b))
          expect(new Set(lines.map((line) => line.baseline)).size).toBe(lines.length)
          expect(textOf(items, 'SEED-PO-78').baseline).toBeGreaterThan(lines.at(-1)!.baseline)
        }
      })
    }
    it('stands larger while there is room, never so large that a line breaks for it; on a full label as before', () => {
      const small = field('SHIP_TO')
      const roomy = place(marksOf([small, field('CUSTOMER_ORDER')]))
      expect(textOf(roomy, 'ITALY').size).toBeGreaterThan(textOf(roomy, 'SEED-PO-78').size)
      expect(texts(roomy)).toContain('20100 Milano')
      const full = place(marksOf([BOX, PIECES, DELIVER, field('SIZES'), ...Array.from({ length: 12 }, (_, at) => own(`own-${at}`, { text: `Own text ${at}` }))]))
      expect(textOf(full, 'ITALY').size).toBeLessThanOrEqual(13)
    })
    it('is never left off, whatever else is on the label', () => {
      const items = place(marksOf([DELIVER, field('SIZES'), ...Array.from({ length: 30 }, (_, at) => own(`own-${at}`, { text: `Own text ${at}` }))], { shipTo: { ...LONG, country: 'PK' } }))
      expect(texts(items)).toEqual(expect.arrayContaining(['…', 'PAKISTAN']))
      expect(addressOf(items, LONG.name, 'PAKISTAN').at(-1)!.value).toBe('PAKISTAN')
    })
    it('on 4 × 6 inch, A6 and the smallest label: on the paper, above the code, no two lines on each other', () => {
      for (const stock of [{ dpi: 203, widthMm: 102, heightMm: 152 }, { dpi: 203, widthMm: 105, heightMm: 148 }, { dpi: 203, widthMm: 76, heightMm: 90 }]) {
        const zpl = marksZpl(marksOf([field('SHIP_TO'), field('CUSTOMER_ORDER', { name: 'PO' }), field('COLOUR'), field('SIZES')], { shipTo: { ...LONG, country: 'DE' } }), stock)
        const written = [...zpl.matchAll(/\^FO(\d+),(\d+)\^A0N,(\d+),\d+[^\n]*\^FD([^\n]*)\^FS/g)].map(([, x, y, height, value]) => ({ x: Number(x), y: Number(y), height: Number(height), value: value! }))
        const from = written.findIndex((entry) => entry.value === 'Seed Motorcycle Clothing and Racing' || LONG.name.startsWith(entry.value))
        const to = written.findIndex((entry) => entry.value === 'GERMANY')
        expect(from, zpl).toBeGreaterThan(-1)
        const lines = written.slice(from, to + 1)
        expect(lines.map((entry) => entry.value).join(' ')).toContain('Loading Bay 27 Care of the Goods Office SE12 9XY Seedbridge')
        lines.forEach((entry, at) => at > 0 && expect(entry.y).toBeGreaterThanOrEqual(lines[at - 1]!.y + lines[at - 1]!.height * 0.95))
        const code = Number(zpl.match(/\^FO\d+,(\d+)\^BQN/)![1])
        expect(lines.at(-1)!.y + lines.at(-1)!.height).toBeLessThan(code)
      }
    })
  })

  it('too many rows: the last ones go, with "…"', () => {
    const rows = [BOX, field('SIZES'), ...Array.from({ length: 20 }, (_, at) => own(`own-${at}`, { text: `Own text ${at}` }))]
    const items = place(marksOf(rows))
    expect(texts(items)).toContain('…')
    expect(texts(items)).toContain('Own text 0')
    expect(texts(items)).not.toContain('Own text 19')
    expect(texts(items)).toContain('XL')
  })

  it('in Italian', () => {
    const items = place(marksOf(ROWS, {}, { language: 'it' }))
    expect(texts(items)).toEqual(expect.arrayContaining(['Collo', 'di 3', 'pezzi', 'Consegnare a']))
    expect(texts(items).join(' ')).toContain('Inquadra il codice')
  })
})

describe('logos in black and white', () => {
  it('none, one on the left, two at both ends; a missing or undecodable one is left off', async () => {
    const png = await picture({ r: 0, g: 0, b: 0, alpha: 1 }, WHITE)
    const art = await markLogoArt(new Map([['one', png], ['two', png], ['broken', Buffer.from('not a picture')]]))
    expect([...art.keys()]).toEqual(['one', 'two'])
    const logos = (...ids: string[]) => kindOf(place(marksOf(ROWS, {}, { logos: ids.map((fileId) => ({ fileId })) }), art), 'logo')
    expect(logos()).toHaveLength(0)
    expect(logos('one')).toMatchObject([{ x: 17 }])
    const [left, right] = logos('one', 'two')
    expect(right!.x + right!.width).toBeCloseTo(PAGE.width - 17)
    expect(left!.x + left!.width).toBeLessThan(right!.x)
    expect(logos('broken', 'gone')).toHaveLength(0)
    // Without a logo the body starts where the band was.
    expect(kindOf(place(marksOf(ROWS)), 'fill')[0]!.y).toBeLessThan(kindOf(place(marksOf(ROWS, {}, { logos: [{ fileId: 'one' }] }), art), 'fill')[0]!.y)
  })

  it('a pale logo prints black, a white one on a clear ground prints by its shape, an empty picture is left off', async () => {
    const art = await markLogoArt(new Map([
      ['yellow', await picture({ r: 255, g: 230, b: 60, alpha: 1 }, WHITE)],
      ['white', await picture(WHITE, CLEAR)],
      ['empty', await picture(WHITE, WHITE)],
      ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')],
    ]))
    expect([...art.keys()]).toEqual(['yellow', 'white'])
    for (const logo of art.values()) {
      expect(logo.grey[Math.floor(logo.height / 2) * logo.width + Math.floor(logo.width / 2)]).toBeLessThan(60)
      // Bounded whatever was uploaded.
      expect(logo.height).toBeLessThanOrEqual(201)
      expect(logo.width).toBeLessThanOrEqual(2119)
    }
  })

  it('as ^GFA: the byte counts of the drawn size, ink as ones', () => {
    const graphic = logoGraphic({ width: 2, height: 2, grey: new Uint8Array([0, 255, 0, 255]), png: Buffer.alloc(0) }, 16, 2)
    expect(graphic).toBe('^GFA,4,4,2,FF,:')
  })
})

describe('the label as ZPL', () => {
  it('the tile reversed on a filled box, the size cells, the QR as ^BQ with the link, the copies', () => {
    const zpl = marksZpl(marksOf(ROWS), STOCK, 2)
    expect(zpl.startsWith('^XA\n^CI28\n^PW799\n^LL1199')).toBe(true)
    expect(zpl).toMatch(/\^GB\d+,(\d+),\1,B,\d\^FS/)
    expect(zpl).toMatch(/\^FR\^FH\^FDBox\^FS/)
    expect(zpl).toMatch(/\^BQN,2,\d+\^FH\^FDMA,https:\/\/factory\.example\/box\/SH-48213-2\^FS/)
    expect(zpl).not.toContain('^BCN')
    expect(zpl).toContain('^FDXL^FS')
    expect(zpl).toContain('^PQ2')
    expect(zpl.trimEnd().endsWith('^XZ')).toBe(true)
  })

  it('a QR too big for ^BQ (300 and 600 dpi) is drawn as boxes of its real size', () => {
    for (const dpi of [300, 600]) {
      const zpl = marksZpl(marksOf(ROWS), { ...STOCK, dpi })
      expect(zpl).not.toContain('^BQN')
      expect(zpl.match(/\^GB/g)!.length).toBeGreaterThan(200)
    }
  })

  it('every value is escaped: an own row never starts a ZPL command', () => {
    const nasty = 'A^XZ^XA~JR _5E back\\slash'
    const rows = [own('t', { name: 'x^FS', text: nasty }), own('v', { name: 'Typed~', perShipment: true }), field('STYLE', { name: '^GB9' }), field('CUSTOMER_ORDER', { big: true })]
    const zpl = marksZpl(marksOf(rows, { values: { v: nasty }, customerOrder: nasty }), STOCK)
    expect(zpl.match(/\^XA/g)).toHaveLength(1)
    expect(zpl.match(/\^XZ/g)).toHaveLength(1)
    expect(zpl).not.toContain('~')
    expect(zpl).toContain('_5EXZ')
    expect(zpl).toContain('_7EJR')
    // A backslash is a command inside ^FB: a text with one is centred without it.
    for (const line of zpl.split('\n').filter((entry) => entry.includes('\\'))) expect(line).not.toContain('^FB')
  })

  it('Italian letters go as UTF-8 bytes', () => {
    expect(marksZpl(marksOf([own('t', { text: 'Società' })]), STOCK)).toContain('Societ_C3_A0')
  })

  it('logos as ^GF, and none without their art', async () => {
    const art = await markLogoArt(new Map([['one', await picture({ r: 0, g: 0, b: 0, alpha: 1 }, WHITE)]]))
    const marks = marksOf(ROWS, {}, { logos: [{ fileId: 'one' }] })
    expect(marksZpl(marks, STOCK, 1, art)).toContain('^GFA,')
    expect(marksZpl(marks, STOCK)).not.toContain('^GFA,')
  })

  it('a smaller stock gets the label scaled down to 60 %; under that it is refused in words', () => {
    const marks = marksOf(ROWS)
    expect(marksStockProblems(marks, STOCK)).toEqual([])
    expect(marksStockProblems(marks, { ...STOCK, widthMm: 76, heightMm: 90 })).toEqual([])
    expect(marksZpl(marks, { ...STOCK, widthMm: 76, heightMm: 90 })).toContain('SH-48213-2')
    expect(marksStockProblems(marks, { ...STOCK, heightMm: 89 })[0]?.message).toMatch(/^These marks need a label at least 76 mm wide and 90 mm high/)
    expect(marksStockProblems(marks, { ...STOCK, widthMm: 75 })).toHaveLength(1)
    expect(marksStockProblems(marks, { ...STOCK, dpi: 150 })).toHaveLength(1)
    expect(() => marksZpl(marks, { ...STOCK, heightMm: 50 })).toThrow(RangeError)
    // The link with the portal to sign in to still fits the smallest label.
    const signed = marksOf(ROWS, { webOrigin: 'https://factory.seed-company.example', signIn: { tenant: 'seed-leather', company: 'SEEDA' } })
    expect(marksStockProblems(signed, { ...STOCK, widthMm: 76, heightMm: 90 })).toEqual([])
    expect(marksZpl(signed, STOCK)).toContain('/box/SH-48213-2?p=seed-leather_7ESEEDA^FS')
    // A long link needs a finer QR, so a bigger label.
    const long = marksOf(ROWS, { webOrigin: `https://${'long.'.repeat(60)}example` })
    expect(marksStockProblems(long, { ...STOCK, widthMm: 76, heightMm: 90 })).toHaveLength(1)
  })

  it('everything stays on the stock', () => {
    for (const [rows, stock] of [ROWS, [BOX, PIECES]].flatMap((rows) => [STOCK, { dpi: 203, widthMm: 76, heightMm: 90 }, { dpi: 300, widthMm: 76, heightMm: 90 }, { dpi: 203, widthMm: 102, heightMm: 152 }].map((stock) => [rows, stock] as const))) {
      const width = Math.round((stock.widthMm * stock.dpi) / 25.4)
      const height = Math.round((stock.heightMm * stock.dpi) / 25.4)
      for (const match of marksZpl(marksOf(rows), stock).matchAll(/\^FO(\d+),(\d+)(?:\^GB(\d+),(\d+))?/g)) {
        expect(Number(match[1]) + Number(match[3] ?? 0)).toBeLessThanOrEqual(width)
        expect(Number(match[2]) + Number(match[4] ?? 0)).toBeLessThanOrEqual(height)
      }
    }
  })

  it('refuses a copy count out of range', () => {
    expect(() => marksZpl(marksOf(ROWS), STOCK, 0)).toThrow(RangeError)
  })
})

describe('the label as PDF', () => {
  const pages = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0
  const pictures = (pdf: Buffer) => pdf.toString('latin1').match(/\/Subtype \/Image\b/g)?.length ?? 0

  it('a page of 100 × 150 mm per box and copy, the same bytes each time', async () => {
    const pdf = await marksPdf([marksOf(ROWS), marksOf([])], 2)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pages(pdf)).toBe(4)
    expect(pdf.toString('latin1')).toMatch(/\/MediaBox \[0 0 283\.4\d* 425\.1\d*\]/)
    expect(await marksPdf([marksOf(ROWS), marksOf([])], 2)).toEqual(pdf)
  })

  it('every kind of label is made: no code, many products, Italian, long texts', async () => {
    const all = [
      marksOf(ROWS, {}, { showCode: false }),
      marksOf(ROWS, { contents: Array.from({ length: 12 }, (_, at) => content('M', 1, { styleCode: `STY-${at}` })) }),
      marksOf(ROWS, {}, { language: 'it' }),
      marksOf([own('t', { name: 'Name', text: 'long text '.repeat(12).trim(), big: true })]),
    ]
    expect(pages(await marksPdf(all))).toBe(4)
  })

  it('holds a logo once, however many labels carry it; without its art none', async () => {
    const art = await markLogoArt(new Map([['one', await picture({ r: 0, g: 0, b: 0, alpha: 1 }, WHITE)]]))
    const marks = marksOf(ROWS, {}, { logos: [{ fileId: 'one' }] })
    expect(pictures(await marksPdf([marks, marks], 2, art))).toBe(1)
    expect(pictures(await marksPdf([marks]))).toBe(0)
  })
})
