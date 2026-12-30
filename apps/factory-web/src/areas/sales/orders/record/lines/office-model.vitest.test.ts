import { describe, expect, it } from 'vitest'
import { BRN, canOf, LINE_BLK, LINE_RED, order, STYLE, STYLE_ID } from '../../_demo/fixtures'
import type { RowCells } from '../../../../../lib/lines-grid/model'
import { orderGridLinesOf, sizeKey, type OrderGridLine } from '../../../../../lib/lines-grid/order/model'
import { outStep, rowsWithTyped, stepOf, typedCellsOf, type Typed } from '../../../../../lib/lines-grid/order/typed'
import type { Order, OrderLine } from '../../api'
import { checksOf, closesShort, heldOfOffice, keepsALine, keptPricesOf, leatherOfNew, lostOf, missingOfNew, moneyNowOf, namesText, officeLinesIn, officePricesOf, officeRefusalOf, officeSameOf, piecesNowOf, priceSourceOf, rebaseTyped, sameClash, saveBodyOf, takeOutWayOf, toMakeOf, withoutCell, type OfficeRules } from './office-model'

/**
 * Session 2 PR 4 (O1, O2, D5, D6) — the office's Lines tab, pure: the walls (no price without the price right), what a cell refuses and
 * why, what "Review and save" sends (only what is typed), how a line is taken out, and another person's save under what is
 * typed. Every name and number is made up.
 */

const LEATHERS = [{ id: 'leather-cow', name: 'Cowhide', code: 'COW-12' }, { id: 'leather-kangaroo', name: 'Kangaroo', code: 'KAN-10' }]
const confirmed = order('CONFIRMED')
const black = confirmed.lines.find((line) => line.id === LINE_BLK)!
const changed = (value: Order, lineId: string, over: Partial<OrderLine>): Order => ({ ...value, lines: value.lines.map((line) => (line.id === lineId ? { ...line, ...over } : line)) })
const rowsOf = (value: Order): OrderGridLine[] => [...orderGridLinesOf({ lines: officeLinesIn(value, () => null), asks: [] }).rows]
const typedOn = (value: Order, cells: Readonly<Record<string, RowCells>>): Typed => [stepOf(Object.entries(cells).map(([key, entry]) => ({ key, cells: entry })), rowsOf(value))]
const cellsOn = (value: Order, cells: Readonly<Record<string, RowCells>>) => typedCellsOf(typedOn(value, cells), rowsOf(value), officeSameOf(value))
const pieces = (value: number): RowCells => ({ pieces: { kind: 'number', value } })
const price = (value: number, keep?: boolean): RowCells => ({ 'price:factory': { kind: 'number', value, ...(keep ? { keep } : {}) } })
const words = (text: string) => ({ kind: 'words' as const, text })
const BLK50 = sizeKey(LINE_BLK, '50')
const bodyOf = (value: Order, cells: Readonly<Record<string, RowCells>>, sees = true) => saveBodyOf(value, rowsOf(value), cellsOn(value, cells), () => STYLE, sees, () => LEATHERS)
const newBrown: RowCells = { product: { kind: 'pick', value: STYLE_ID, label: STYLE.name }, colour: { kind: 'pick', value: BRN.id, label: BRN.name }, size: words('50'), ...pieces(2) }

describe('a private customer: the order holds the prices with their VAT, the page reads and types them without', () => {
  const theirs: Order = { ...changed(confirmed, LINE_BLK, { unitPrice: '756.4', sizes: black.sizes.map((size) => ({ ...size, unitPrice: null })) }), priceBasis: 'GROSS', lines: changed(confirmed, LINE_BLK, { unitPrice: '756.4', sizes: black.sizes.map((size) => ({ ...size, unitPrice: null })) }).lines.map((line) => ({ ...line, vatRatePct: '22.00' })) }

  it('the cell says 620, and 620 typed again changes nothing', () => {
    expect(Number(officePricesOf(theirs, null, { sees: true, types: true })!.byLine[LINE_BLK]!.factory)).toBe(620)
    expect(cellsOn(theirs, { [BLK50]: price(620) }).size).toBe(0)
  })
  it('500 typed goes to the order with their VAT; a line nobody typed sends no price', () => {
    expect(bodyOf(theirs, { [BLK50]: price(500) }).lines.find((line) => 'id' in line && line.id === LINE_BLK)).toMatchObject({ unitPrice: '610' })
    expect(bodyOf(theirs, { [BLK50]: pieces(3) }).lines.every((line) => !('unitPrice' in line))).toBe(true)
  })
  it('a business: what is typed is what goes', () => {
    expect(bodyOf(confirmed, { [BLK50]: price(500) }).lines.find((line) => 'id' in line && line.id === LINE_BLK)).toMatchObject({ unitPrice: '500' })
  })
})

describe('the money wall', () => {
  it('without the price right there are no prices at all, whatever the order read carries; no sum and no check either', () => {
    const none = officePricesOf(confirmed, [{ lineId: LINE_BLK, row: { unitPrice: '410' } }], { sees: false, types: false })
    expect(none).toBeNull()
    const rows = rowsOf(confirmed).map((row) => ({ ...row, typed: {}, isTyped: false })) as never
    expect(moneyNowOf(rows, none)).toBeNull()
    expect(checksOf(rows, none)).toEqual([])
  })

  it('no row of the grid holds a price', () => {
    expect(JSON.stringify(rowsOf(confirmed))).not.toMatch(/unitPrice|netAmount|"price/i)
  })

  it('a price typed is sent only with the price right', () => {
    expect(bodyOf(confirmed, { [BLK50]: price(460) }).lines[0]).toEqual({ id: LINE_BLK, unitPrice: '460' })
    expect(JSON.stringify(bodyOf(confirmed, { [BLK50]: price(460), 'r-1': { ...newBrown, ...price(400) } }, false))).not.toMatch(/price/i)
  })

  it('with it: the factory\'s price of each line beside the customer\'s own; a size priced apart says its own; one to follow has none', () => {
    const apart = changed(confirmed, LINE_BLK, { sizes: black.sizes.map((size) => (size.size === '54' ? { ...size, unitPrice: '600' } : size)) })
    const prices = officePricesOf(apart, [{ lineId: LINE_BLK, row: { unitPrice: '410' } }], { sees: true, types: true })!
    expect(prices.byLine[LINE_BLK]).toEqual({ brand: '410', factory: '450' })
    expect(prices.byLine[sizeKey(LINE_BLK, '54')]).toEqual({ brand: '410', factory: '600' })
    expect(prices.byLine[LINE_RED]).toEqual({ brand: null, factory: '440' })
    expect(officePricesOf(changed(confirmed, LINE_BLK, { priceToFollow: true }), null, { sees: true, types: true })!.byLine[LINE_BLK]!.factory).toBeNull()
  })
})

describe('what "Review and save" sends: only what is typed', () => {
  it('a line nobody touched goes as { id }; the sizes of a line go together', () => {
    const body = bodyOf(confirmed, { [BLK50]: pieces(3) })
    expect(body.lines).toEqual([{ id: LINE_BLK, sizes: expect.arrayContaining([{ size: '50', quantity: 3 }]) }, { id: LINE_RED }])
    expect((body.lines[0] as { sizes: unknown[] }).sizes).toHaveLength(black.sizes.length)
    expect(body.of).toEqual([LINE_BLK, LINE_RED])
  })

  it('a size changed for another on its row: the old one goes, the pieces stay', () => {
    const line = bodyOf(confirmed, { [BLK50]: { size: words('60') } }).lines[0] as { sizes: { size: string; quantity: number }[] }
    expect(line.sizes.find((size) => size.size === '50')).toBeUndefined()
    expect(line.sizes.find((size) => size.size === '60')?.quantity).toBe(2)
  })

  it('every size at 0: the line is left out; with nothing left the order keeps no line', () => {
    const none = (lineId: string) => Object.fromEntries(confirmed.lines.find((line) => line.id === lineId)!.sizes.map((size) => [sizeKey(lineId, size.size!), pieces(0)]))
    expect(bodyOf(confirmed, none(LINE_RED)).lines).toEqual([{ id: LINE_BLK }])
    expect(keepsALine(bodyOf(confirmed, none(LINE_RED)), confirmed)).toBe(true)
    expect(keepsALine(bodyOf(confirmed, { ...none(LINE_RED), ...none(LINE_BLK) }), confirmed)).toBe(false)
  })

  it('the customer\'s note, the material, where it goes: details of the line; the two texts: the line\'s own', () => {
    const body = bodyOf(confirmed, { [BLK50]: { note: words('soft collar'), material: words('Kangaroo'), deliver: { kind: 'pick', value: 'address-1', label: 'Magazzino Esempio' }, 'text:floor': words('double stitch') } })
    expect(body.lineDetails).toEqual([{ lineId: LINE_BLK, customerNote: 'soft collar', materialText: 'Kangaroo', shipToAddressId: 'address-1' }])
    expect(body.lines[0]).toEqual({ id: LINE_BLK, note: 'double stitch' })
  })

  it('a new row goes when it is complete, after the order\'s lines; one that misses something stays on the page', () => {
    const body = bodyOf(confirmed, { 'r-1': { ...newBrown, note: words('as agreed') }, 'r-2': { product: newBrown.product! } })
    expect(body.lines.at(-1)).toEqual({ styleId: STYLE_ID, colourwayId: BRN.id, sizes: [{ size: '50', quantity: 2 }] })
    expect(body.lines).toHaveLength(3)
    expect(body.added).toEqual(['r-1'])
    expect(body.of.at(-1)).toBe('r-1')
    expect(body.lineDetails).toEqual([{ newLine: 2, customerNote: 'as agreed' }])
    expect(missingOfNew({ product: newBrown.product! }, STYLE)).toContain('pieces')
    expect(missingOfNew({}, null)).toEqual(['product', 'pieces'])
    expect(missingOfNew(newBrown, STYLE)).toEqual([])
  })

  it('G3: the leather of a new line goes as the product\'s own option (it decides the agreed price), own words as words; a saved line keeps its words', () => {
    const sent = (material: RowCells[string]) => {
      const body = bodyOf(confirmed, { 'r-1': { ...newBrown, material } })
      return [body.lines.at(-1), body.lineDetails]
    }
    const leather = [expect.objectContaining({ styleId: STYLE_ID, options: [{ valueId: 'leather-kangaroo' }] }), []]
    expect(sent({ kind: 'pick', value: 'leather-kangaroo', label: 'Kangaroo' })).toEqual(leather)
    // Typed, pasted, or copied from a line of the order: its name is enough.
    expect(sent(words(' kangaroo '))).toEqual(leather)
    expect(sent(words('Cordura'))).toEqual([{ styleId: STYLE_ID, colourwayId: BRN.id, sizes: [{ size: '50', quantity: 2 }] }, [{ newLine: 2, materialText: 'Cordura' }]])
    expect(bodyOf(confirmed, { [BLK50]: { material: words('Kangaroo') } })).toMatchObject({ lines: [{ id: LINE_BLK }, { id: LINE_RED }], lineDetails: [{ lineId: LINE_BLK, materialText: 'Kangaroo' }] })
  })
  it('G3: a product of one leather needs no pick; a leather of the product picked before, or a name two have, is never guessed', () => {
    const [cow] = LEATHERS
    expect(leatherOfNew({}, [cow!])).toBe(cow)
    expect(leatherOfNew({}, LEATHERS)).toBeNull()
    expect(leatherOfNew({ material: words('Cordura') }, [cow!])).toBeNull()
    expect(leatherOfNew({ material: { kind: 'pick', value: 'of-another', label: 'Buffalo' } }, LEATHERS)).toBeNull()
    expect(leatherOfNew({ material: words('Cowhide') }, [...LEATHERS, { ...cow!, id: 'leather-cow-2' }])).toBeNull()
    expect(leatherOfNew({ material: { kind: 'pick', value: 'leather-cow-2', label: 'Cowhide' } }, [...LEATHERS, { ...cow!, id: 'leather-cow-2' }])?.id).toBe('leather-cow-2')
  })

  it('a cell typed back to what the line says is no change; a ticked price is one, also at the same amount', () => {
    expect(cellsOn(confirmed, { [BLK50]: pieces(2) }).size).toBe(0)
    expect(cellsOn(confirmed, { [BLK50]: price(450) }).size).toBe(0)
    const kept = cellsOn(confirmed, { [BLK50]: price(450, true) })
    expect(kept.size).toBeGreaterThan(0)
    expect(keptPricesOf(rowsOf(confirmed), kept)).toEqual([{ lineId: LINE_BLK, price: '450' }])
    expect(saveBodyOf(confirmed, rowsOf(confirmed), kept, () => STYLE, true, () => []).lines[0]).toEqual({ id: LINE_BLK })
  })

  it('what is lost with it, each line once: for the question before the page is left', () => {
    const rows = rowsOf(confirmed)
    expect(lostOf(rows, cellsOn(confirmed, { [BLK50]: pieces(3), [sizeKey(LINE_BLK, '52')]: pieces(3), 'r-1': newBrown })).map((row) => row.seq)).toEqual([10, null])
  })

  it('the pieces of the order move with what is typed and with a new row', () => {
    const cells = cellsOn(confirmed, { [BLK50]: pieces(3), 'r-1': newBrown })
    const typed = rowsWithTyped(rowsOf(confirmed), cells, 'NOT_SAVED', () => null)
    expect(piecesNowOf(confirmed, typed)).toBe(14 + 1 + 2)
  })
})

describe('what a cell takes, and why not', () => {
  const t = (key: string) => key
  const open = { change: null, own: null, t }
  const row = (value: Order, id = BLK50) => rowsOf(value).find((entry) => entry.id === id || entry.lineId === id)!
  const rules = (value: Order, floors: OfficeRules['floors'] = {}): OfficeRules => ({ order: value, rows: rowsOf(value), styleOf: () => STYLE, floors, context: { door: 'office', own: [], materials: [], otherMaterial: '' } })

  it('the order\'s own hold is said on every cell; the customer\'s own columns have theirs', () => {
    expect(heldOfOffice(row(confirmed), 'pieces', confirmed, { ...open, change: 'It left the factory' })).toBe('It left the factory')
    expect(heldOfOffice(row(confirmed), 'own:c1', confirmed, { ...open, change: 'It left the factory' })).toBeNull()
    expect(heldOfOffice(row(confirmed), 'own:c1', confirmed, { ...open, own: 'no right' })).toBe('no right')
    expect(heldOfOffice(row(confirmed), 'pieces', confirmed, open)).toBeNull()
  })

  it('made to measure and closed lines say why, the words of a made-to-measure line may be typed', () => {
    const measured = changed(confirmed, LINE_BLK, { kind: 'MADE_TO_MEASURE', sizes: [], quantity: 1 })
    // Its price touches neither body nor cloth: it is typed like any other line's.
    expect(heldOfOffice(row(measured, LINE_BLK), 'price:factory', measured, open)).toBeNull()
    for (const cell of ['size', 'pieces', 'colour']) expect(heldOfOffice(row(measured, LINE_BLK), cell, measured, open), cell).toBe('order.mtmStays')
    expect(heldOfOffice(row(measured, LINE_BLK), 'note', measured, open)).toBeNull()
    const closed = changed(confirmed, LINE_BLK, { closedShort: { quantity: 1, at: null, byId: null, reason: null, reasonCode: null } })
    expect(heldOfOffice(row(closed), 'pieces', closed, open)).toBe('order.closedStays')
  })

  it('pieces already shipped hold their size, the rest goes: never under what left', () => {
    const floors = { [LINE_BLK]: { '50': { cut: 2, shipped: 1 } } }
    expect(officeRefusalOf(pieces(0), row(confirmed), rules(confirmed, floors))).toEqual({ cell: 'pieces', key: 'order.shipped', params: { count: 1 } })
    expect(officeRefusalOf(pieces(1), row(confirmed), rules(confirmed, floors))).toBeNull()
    expect(officeRefusalOf({ size: words('54 long') }, row(confirmed), rules(confirmed, floors))?.cell).toBe('size')
  })

  it('0 typed on an order\'s row takes the size out; a new row needs a piece', () => {
    expect(officeRefusalOf(pieces(0), row(confirmed), rules(confirmed))).toBeNull()
    expect(officeRefusalOf({ ...newBrown, ...pieces(0) }, null, rules(confirmed))).toMatchObject({ cell: 'pieces', key: 'draft.pieces' })
    expect(officeRefusalOf(pieces(-1), row(confirmed), rules(confirmed))).toMatchObject({ cell: 'pieces', key: 'draft.pieces' })
  })

  it('a size the line has already, or the product is not made in; a price emptied; another product', () => {
    expect(officeRefusalOf({ size: words('52') }, row(confirmed), rules(confirmed))?.cell).toBe('size')
    expect(officeRefusalOf({ size: words('99') }, row(confirmed), rules(confirmed))).toMatchObject({ cell: 'size', key: 'order.sizeNotMade' })
    expect(officeRefusalOf({ 'price:factory': { kind: 'number', value: null } }, row(confirmed), rules(confirmed))).toEqual({ cell: 'price:factory', key: 'order.priceStays' })
    expect(officeRefusalOf({ product: newBrown.product! }, row(confirmed), rules(confirmed))?.cell).toBe('product')
  })

  it('for whom a line is stands in its Person cell; of a whole team the first ones', () => {
    expect([namesText({ names: ['Made-up Sette'], count: 1 }), namesText({ names: ['Anna', 'Bo', 'Cleo'], count: 11 }), namesText(null), namesText(undefined)]).toEqual(['Made-up Sette', 'Anna, Bo, Cleo +8', null, null])
  })

  it('one garment made to measure is one person’s: no second piece on its row', () => {
    const measured = { ...row(confirmed), size: 'MTM', pieces: 1 } as OrderGridLine
    expect(officeRefusalOf(pieces(2), measured, rules(confirmed))).toMatchObject({ cell: 'pieces', words: { en: 'Made to measure, one row for each person: type 1 and add a row for each of the others.' } })
    expect([officeRefusalOf(pieces(1), measured, rules(confirmed)), officeRefusalOf(pieces(0), measured, rules(confirmed))]).toEqual([null, null])
  })

  it('a new line is a product of the list, in a size: free words and made to measure say the way on', () => {
    expect(officeRefusalOf({ product: words('a belt') }, null, rules(confirmed))).toEqual({ cell: 'product', key: 'order.newFromList' })
    expect(officeRefusalOf(newBrown, null, rules(confirmed))).toBeNull()
  })
})

describe('taking a line out', () => {
  it('typed as 0 for the same Review; with pieces gone, or made to measure, it is closed with the pieces it has', () => {
    expect(takeOutWayOf(confirmed, LINE_BLK, {}, canOf('owner'))).toEqual({ way: 'type' })
    const production = order('IN_PRODUCTION')
    expect(takeOutWayOf(production, LINE_BLK, { [LINE_BLK]: { '50': { cut: 2, shipped: 1 } } }, canOf('owner')).way).toBe('close')
    expect(takeOutWayOf(changed(production, LINE_BLK, { kind: 'MADE_TO_MEASURE' }), LINE_BLK, {}, canOf('owner')).way).toBe('close')
  })

  it('never silent: no right, or closed already, says why', () => {
    expect(takeOutWayOf(confirmed, LINE_BLK, {}, canOf('manager'))).toMatchObject({ way: 'held', why: { key: 'held.noManage' } })
    const closed = changed(confirmed, LINE_BLK, { closedShort: { quantity: 1, at: null, byId: null, reason: null, reasonCode: null } })
    expect(takeOutWayOf(closed, LINE_BLK, {}, canOf('owner'))).toMatchObject({ way: 'held', why: { key: 'lineMenu.held.removeClosed' } })
  })
})

describe('lost words of the old table (the parity list: G6, G7)', () => {
  const shown = (value: Order, cells: Readonly<Record<string, RowCells>>) => rowsWithTyped(rowsOf(value), cellsOn(value, cells), 'NOT_SAVED', () => null)
  const none = Object.fromEntries(black.sizes.map((size) => [sizeKey(LINE_BLK, size.size!), pieces(0)]))
  it('a line taken out whole while work orders make it closes with fewer pieces; one size of it, or a line nobody makes, goes', () => {
    const made = changed(confirmed, LINE_BLK, { progress: { ...black.progress, inWorkOrders: 3 } })
    const at = (rows: ReturnType<typeof shown>) => rows.find((entry) => entry.id === BLK50)!
    expect(closesShort(made, shown(made, none), at(shown(made, none)))).toBe(true)
    expect(closesShort(made, shown(made, { [BLK50]: pieces(0) }), at(shown(made, { [BLK50]: pieces(0) })))).toBe(false)
    const free = changed(confirmed, LINE_BLK, { progress: { ...black.progress, inWorkOrders: 0 } })
    expect(closesShort(free, shown(free, none), at(shown(free, none)))).toBe(false)
  })
  it('a line closed with fewer pieces: how many each size is still made in; an open line says nothing', () => {
    const closed = changed(confirmed, LINE_BLK, {
      closedShort: { quantity: 3, at: null, byId: null, reason: null, reasonCode: null },
      sizes: black.sizes.map((size) => ({ ...size, progress: { ...size.progress, closedShort: size.size === '50' ? 2 : size.size === '52' ? 1 : 0 } })),
    })
    const made = (value: Order) => Object.fromEntries(rowsOf(value).filter((row) => row.lineId === LINE_BLK).map((row) => [row.size, toMakeOf(value, row)]))
    expect(made(closed)).toEqual({ '48': 2, '50': 0, '52': 1, '54': 2 })
    expect(Object.values(made(confirmed))).toEqual([null, null, null, null])
    // A line whose sizes come later has one row: the line's own figure.
    const unsized = changed(closed, LINE_BLK, { sizes: [], quantity: 8 })
    expect(rowsOf(unsized).filter((row) => row.lineId === LINE_BLK).map((row) => toMakeOf(unsized, row))).toEqual([5])
  })
  it('Take theirs on another cell of it keeps a new row taken out', () => {
    expect(withoutCell([outStep(['r-1'])], { rowId: BLK50, cell: 'note' }, rowsOf(confirmed))).toEqual([outStep(['r-1'])])
  })
})

describe('the words under a price (D6)', () => {
  it('where a price comes from: agreed, typed by hand, else nothing', () => {
    expect(priceSourceOf({ ...black, priceSource: 'AGREED' })).toBe('agreed')
    expect(priceSourceOf({ ...black, priceSource: 'HAND' })).toBe('hand')
    expect(priceSourceOf({ ...black, priceSource: null })).toBeNull()
    expect(priceSourceOf({ ...black, priceSource: 'AGREED', priceToFollow: true })).toBeNull()
  })
})

describe('two people: another person saved while I typed', () => {
  const theirs = (over: Partial<OrderLine>) => changed({ ...confirmed, version: confirmed.version + 1 }, LINE_BLK, over)
  const sized = (size: string, quantity: number) => ({ sizes: black.sizes.map((entry) => (entry.size === size ? { ...entry, quantity } : entry)) })
  const at = (value: Order) => ({ order: value, rows: rowsOf(value) })
  const typed = typedOn(confirmed, { [BLK50]: pieces(4) })

  it('their other cell is no clash: the line is named as moved, mine stays', () => {
    expect(rebaseTyped(typed, at(confirmed), at(theirs(sized('52', 7))))).toEqual({ clashes: [], moved: [LINE_BLK], gone: [] })
  })

  it('the same cell to another value waits for Keep mine or Take theirs; to my value it is no change of mine any more', () => {
    const { clashes } = rebaseTyped(typed, at(confirmed), at(theirs(sized('50', 5))))
    expect(clashes).toEqual([{ rowId: BLK50, cell: 'pieces' }])
    expect(sameClash(clashes[0]!, { rowId: BLK50, cell: 'pieces' })).toBe(true)
    expect(withoutCell(typed, clashes[0]!, rowsOf(confirmed))).toEqual([])
    expect(rebaseTyped(typed, at(confirmed), at(theirs(sized('50', 4)))).clashes).toEqual([])
  })

  it('a size they took out: what I typed on it went with it, and that is counted', () => {
    const without = theirs({ sizes: black.sizes.filter((size) => size.size !== '50') })
    expect(rebaseTyped(typed, at(confirmed), at(without)).gone).toEqual([BLK50])
  })
})
