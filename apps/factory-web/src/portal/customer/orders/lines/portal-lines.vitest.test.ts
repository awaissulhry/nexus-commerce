import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { GRID_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { asksOf, askRefusalOf } from '../../../../lib/lines-grid/order/asks'
import { copiedCellsOf, ownWordsOf } from '../../../../lib/lines-grid/order/cells'
import { orderGridLinesOf } from '../../../../lib/lines-grid/order/model'
import { rowsWithTyped, typedCellsOf, type Typed, type TypedLine } from '../../../../lib/lines-grid/order/typed'
import type { ModelStyle } from '../../../../lib/order-lines/model'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { scanText } from '../../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../../lib/testing/two-brands'
import { orderLineSchema, rulesSchema, type ChangeRequest, type OrderLine, type OrderRecord } from '../api'
import { askPartsOf } from '../ask-parts'
import { FREE, mtmRecord, orderRecord, requestsOf, rulesOf, withoutPrices } from '../design-data'
import { askStoriesOf } from '../view/AsksChangesWindow'
import { lineAsksSchema, type LineAsksRead } from './api'
import { linesHostOf, typedPieces } from './design-data'
import { knownOf } from '../../../../lib/lines-grid/order/schema'
import { askRulesOf, heldOfCell, OWN_COLOUR, portalAsksIn, portalLinesIn, portalPricesOf, refusedAsk, someFixed, type HeldContext } from './model'
import { PortalLines, type PortalLinesHost } from './PortalLines'
import { readFirst, sendAsks } from './send-asks'
import { newLineProducts } from './use-product-materials'

const asksPrices = vi.hoisted(() => ({ on: false }))
vi.mock('../../prices/agreed/use-price-ask', () => ({ usePriceAsk: (_api: unknown, on: boolean) => ((asksPrices.on = on), null) }))

/** Session 2 PR 4 (N10, O1; design 3 and 7) — the customer's Lines tab of a confirmed order: its rows, what may be asked, the walls, the two
 * requests of "Ask the factory". Made-up data only. */

const t = (key: string, params?: Record<string, string | number>) => `${key}${params ? ` ${Object.values(params).join(' ')}` : ''}`
const said = (en: string) => ({ en, it: en })
const styles: ModelStyle[] = [{ id: 'st-1', code: 'RS27', name: 'Race suit No. 27', ownLabel: true, colours: [{ id: 'c-red', name: 'Red' }], sizes: ['48', '50'], productType: 'SUIT', kindName: 'Race suit', picture: 'https://files.example.com/p.webp' }]
const known = knownOf(styles)
const lineOf = (over: Partial<OrderLine> = {}): OrderLine => ({ ...orderRecord().lines[0]!, id: 'L1', seq: 1, kind: 'SIZE_GRID', measurement: null, style: { id: 'st-1', code: 'RS27', name: 'Race suit No. 27' }, colourway: { code: 'RED', name: 'Red' }, material: { name: 'Kangaroo' }, sizes: [{ ...orderRecord().lines[0]!.sizes[0]!, size: '48', ordered: 2 }], quantity: 2, description: null, ...over }) as OrderLine
const rowsOf = (lines: OrderLine[], typed: Typed = []): TypedLine[] => {
  const { rows } = orderGridLinesOf({ lines: portalLinesIn({ lines }, known), asks: [] })
  return rowsWithTyped(rows, typedCellsOf(typed, rows), 'NOT_ASKED', () => null)
}
const COLUMNS = ['product', 'material', 'colour', 'size', 'pieces', 'note', 'deliver'] as const
/** Everything the grid says of the order's lines. */
const saidOf = (lines: OrderLine[]): string => rowsOf(lines).flatMap((row) => [...COLUMNS.map((cell) => ownWordsOf(row, cell, t)), row.product?.code ?? '', row.person ?? '', row.reason ?? '']).join(' | ')

describe('the order’s lines as the customer reads them', () => {
  it('its product with its picture and its kind, its leather, its colour, its size, its pieces', () => {
    expect(rowsOf([lineOf()])[0]).toMatchObject({ lineId: 'L1', state: 'CONFIRMED', product: { name: 'Race suit No. 27', own: true }, kindName: 'Race suit', picture: 'https://files.example.com/p.webp', material: 'Kangaroo', colour: { id: OWN_COLOUR, name: 'Red' }, size: '48', pieces: 2, note: null })
    // The leather never stands in for the colour, nor the colour for the leather (owr-b-83, F16).
    expect(rowsOf([lineOf({ material: null })])[0]).toMatchObject({ material: null, colour: { name: 'Red' } })
  })
  it('the read keeps the product’s id: its colours, sizes and picture are found by it; an older answer without it still reads', () => {
    const read = orderLineSchema.parse(lineOf())
    expect(read.style?.id).toBe('st-1')
    expect(rowsOf([read])[0]).toMatchObject({ product: { id: 'st-1', own: true }, kindName: 'Race suit' })
    const older = orderLineSchema.parse({ ...lineOf(), style: { code: 'RS27', name: 'Race suit No. 27' } })
    expect(rowsOf([older])[0]).toMatchObject({ product: { id: null, name: 'Race suit No. 27' }, kindName: null })
  })
  it('a line in the customer’s own words; a charge is no line', () => {
    expect(rowsOf([lineOf({ style: null, colourway: null, description: 'Two race suits as the photo' })])[0]).toMatchObject({ product: null, words: 'Two race suits as the photo', note: null })
    expect(rowsOf([lineOf({ id: 'F', kind: 'FEE', description: 'Rush fee' } as Partial<OrderLine>)])).toEqual([])
  })
  it('its note is the customer’s own: the new one, else an older line’s words', () => {
    expect(rowsOf([lineOf({ description: ' Logo on the left sleeve. ' })])[0]!.note).toBe('Logo on the left sleeve.')
    // The factory's own name for a line is no word of the customer's.
    expect(rowsOf([lineOf({ description: 'RS27 Race suit No. 27 - Red' })])[0]!.note).toBeNull()
    expect(rowsOf([lineOf({ description: 'RS27 Race suit No. 27 - Red, made to measure' })])[0]!.note).toBeNull()
    // Made for a return: the page says so, without the product behind it.
    expect(rowsOf([lineOf({ description: 'Sostituzione per il reso #4, riga 10: RS27 Race suit No. 27 - Red' })])[0]!.note).toBe('Sostituzione per il reso #4, riga 10')
    expect(rowsOf([lineOf({ description: 'Replacement for return #4 line 10: For the Rome shop' })])[0]!.note).toBe('Replacement for return #4 line 10: For the Rome shop')
    expect(rowsOf([lineOf({ description: 'Old words', customerNote: 'Logo back' } as Partial<OrderLine>)])[0]!.note).toBe('Logo back')
  })
  it('a made-to-measure line says whose it is', () => {
    const record = mtmRecord()
    const row = orderGridLinesOf({ lines: portalLinesIn(record, known), asks: [] }).rows.find((entry) => entry.madeToMeasure)!
    expect(row.person).toBe(record.lines.find((line) => line.measurement)!.measurement!.riderName)
  })
})

describe('the walls', () => {
  const FLOOR = 'For the floor: stitch the cuffs twice'
  it('the floor’s note never reaches a row: the read does not know it', () => {
    expect(Object.keys(orderLineSchema.shape)).not.toContain('note')
    const parsed = orderLineSchema.parse({ ...lineOf(), note: FLOOR })
    expect(JSON.stringify(rowsOf([parsed]))).not.toContain(FLOOR)
    // The change rules say whether a note may be asked to change: a verdict, never the floor's words.
    const rules = rulesSchema.parse({ ...rulesOf(), lines: rulesOf().lines.map((line) => ({ ...line, note: FLOOR })) })
    expect(JSON.stringify(rules)).not.toContain(FLOOR)
    expect(rules.lines[0]!.note).toBeUndefined()
  })
  it('no row holds a price; without the price right there are no price columns at all, whatever the read carries', () => {
    const record = orderRecord()
    expect(JSON.stringify(portalLinesIn(record, known))).not.toMatch(/unitPrice|netAmount|vatAmount|price/i)
    expect(portalPricesOf({ ...record, seesPrices: false }, { lines: [] }, true)).toBeNull()
    expect(portalPricesOf(withoutPrices(record), null, false)).toBeNull()
  })
  it('no office series and nothing of another customer in what the grid says', () => {
    const beta = lineOf({ style: { id: 'st-b', code: BRAND_BETA.numbers.style, name: 'Beta jacket' }, customerNote: BRAND_BETA.message, number: 'SEED-SO-0101' } as Partial<OrderLine>)
    const text = saidOf([beta])
    expect(text).toContain('Beta jacket')
    expect(text).toContain(BRAND_BETA.message)
    expect(scanText(text, BRAND_ALPHA)).toEqual([])
    expect(JSON.stringify(rowsOf([beta]))).not.toMatch(/\b(SO|RQ|SH)-/)
  })
  it('an address the reader is not told is not "as the order"', () => {
    expect(ownWordsOf(rowsOf([lineOf({ shipTo: undefined })])[0]!, 'deliver', t)).toBe('')
    expect(ownWordsOf(rowsOf([lineOf({ shipTo: null })])[0]!, 'deliver', t)).toBe('deliver.asOrder')
  })
})

describe('the customer’s own price beside the factory’s', () => {
  it('both per line; only who may give it types it', () => {
    const record = orderRecord()
    const line = record.lines.find((entry) => entry.kind !== 'FEE')!
    const check = { lines: [{ lineId: line.id, row: { unitPrice: '545.000000' } }] } as unknown as Parameters<typeof portalPricesOf>[1]
    expect(portalPricesOf(record, check, true)).toMatchObject({ currency: record.order.currency, typesBrand: true, typesFactory: false })
    expect(portalPricesOf(record, check, true)!.byLine[line.id]).toEqual({ brand: '545.000000', factory: line.unitPrice ?? null })
    expect(portalPricesOf(record, null, false)!.byLine[line.id]!.brand).toBeNull()
  })
})

describe('what may be asked of a line', () => {
  const no = (en: string) => ({ possible: false, code: 'CUT' as const, day: null, words: said(en) })
  const rule = { ...rulesOf().lines[0]!, lineId: 'L1', change: FREE, colourway: { code: 'RED', name: 'Red' }, colourways: [{ id: 'c-navy', code: 'NVY', name: 'Navy', sizes: [] }], sizes: [{ size: '48', quantity: 2, offered: true }, { size: '50', quantity: 0, offered: true }, { size: 'XXL', quantity: 0, offered: false }] } as ReturnType<typeof rulesOf>['lines'][number]
  const context = (over: Partial<HeldContext> = {}): HeldContext => ({ askHeld: null, ownHeld: null, priceHeld: null, rules: { change: FREE, lines: [rule] }, reading: 'reading', newHeld: null, locale: 'en', t, ...over })
  const row = rowsOf([lineOf()])[0]!

  it('the product’s own colour first, then the others; the sizes it is made in', () => {
    expect(askRulesOf(rule)).toEqual({ sizes: ['48', '50'], colours: [{ id: OWN_COLOUR, name: 'Red' }, { id: 'c-navy', name: 'Navy' }] })
    expect(askRulesOf(undefined)).toBeNull()
  })
  it('each cell by its own verdict, in the server’s words', () => {
    const closed = context({ rules: { change: FREE, lines: [{ ...rule, change: no('The cutting started.'), note: FREE, address: no('It is packed.') }] } })
    expect(['pieces', 'size', 'colour', 'note', 'deliver', 'material'].map((cell) => heldOfCell(row, cell, closed))).toEqual(['The cutting started.', 'The cutting started.', 'The cutting started.', null, 'It is packed.', 'The cutting started.'])
  })
  it('a size that is fixed says which part and why in its cell, before anything is typed; the others of the line stay open', () => {
    const words = said('This size cannot change any more: cutting started')
    const cut = { ...rule, frozen: [{ size: '48', freeze: { state: 'BLOCKED' as const, words } }, { size: '50', freeze: { state: 'CHANGE_REQUEST' as const, words: said('A price may apply') } }] }
    const rules = { change: FREE, lines: [cut] }
    const of = (size: string, cell: string) => heldOfCell({ ...row, size }, cell, context({ rules }))
    expect([of('48', 'pieces'), of('48', 'size'), of('48', 'note'), of('50', 'pieces')]).toEqual([words.en, words.en, null, null])
    // Another row of the line cannot be moved into it either.
    expect(askRefusalOf({ size: { kind: 'words', text: '48' } }, { ...row, size: '50' }, [], askRulesOf(cut), { door: 'portal', own: [], materials: [], otherMaterial: 'Other' })).toMatchObject({ cell: 'size', words })
    expect([someFixed(rules), someFixed({ lines: [rule] }), someFixed(null)]).toEqual([true, false, false])
  })
  it('who may not ask, and while the rules are read; the own columns and the own price have their own right', () => {
    expect(heldOfCell(row, 'pieces', context({ askHeld: 'Only buyers ask.' }))).toBe('Only buyers ask.')
    expect(heldOfCell(row, 'own:c1', context({ askHeld: 'Only buyers ask.' }))).toBeNull()
    expect(heldOfCell(row, 'price:brand', context({ askHeld: 'Only buyers ask.', priceHeld: 'Closed.' }))).toBe('Closed.')
    expect(heldOfCell(row, 'pieces', context({ rules: null }))).toBe('reading')
  })
  it('a made-to-measure line keeps its size and its one piece; its note may be asked', () => {
    const mtm = { ...row, madeToMeasure: true }
    expect([heldOfCell(mtm, 'size', context()), heldOfCell(mtm, 'note', context())]).toEqual(['order.mtmStays', null])
  })
  it('a new line may be typed; a refused one stays as it is, with the way on', () => {
    const typed = rowsOf([lineOf()], [[{ key: 'r-1', cells: { product: { kind: 'words', text: 'A tag' } } }]]).at(-1)!
    expect(heldOfCell(typed, 'pieces', context({ newHeld: 'It left the factory.' }))).toBeNull()
    expect(heldOfCell({ ...typed, id: 'A1', state: 'REFUSED' }, 'pieces', context())).toBe('order.refusedStays')
    expect(heldOfCell({ ...typed, id: 'A1', state: 'NEW' }, 'pieces', context({ newHeld: 'It left the factory.' }))).toBe('It left the factory.')
  })
  it('a copied line takes its colour along by its name (the order read has no id of it)', () => {
    expect(copiedCellsOf(row, t).colour).toEqual({ kind: 'pick', value: OWN_COLOUR, label: 'Red' })
  })
})

// ---- "Ask the factory" -----------------------------------------------------------------------------------------------------------------------
const askRow = (over: Record<string, unknown> = {}) => ({ id: 'A1', clientKey: 'r-1', version: 1, status: 'ASKED', words: said('New, waits'), kind: 'TEXT', style: null, colourway: null, description: 'A tag', garmentType: null, colourText: null, size: 'XS', pieces: 5, sizeText: null, madeToMeasure: false, note: null, shipTo: null, shipToAddressId: null, choices: [], ownValues: [], filesCount: 0, files: [], removedFiles: [], missing: [], lineId: null, againOfId: null, canAskAgain: false, refuseReason: null, createdAt: '2026-12-17T10:00:00Z', answeredAt: null, withdrawnAt: null, mine: true, ...over })
const listOf = (asks: unknown[] = []): LineAsksRead => ({ asOf: '2026-12-17T10:00:00Z', orderId: 'O1', newLines: { possible: true, words: null }, asks }) as unknown as LineAsksRead

describe('what a change means is read before it goes', () => {
  it('a part that is fixed or has a price opens the window; so does a change nobody could read; anything else goes at once', () => {
    const free = { frozen: [], blocked: false, priced: false }
    const part = { field: 'sizes', lineId: 'L1', line: '1', size: '48', state: 'CHANGE_REQUEST' as const, words: said('A price may apply') }
    expect([free, { ...free, priced: true }, { ...free, frozen: [part] }, { ...free, blocked: true }, null].map(readFirst)).toEqual([false, true, true, true, true])
  })
})

describe('"Ask the factory": the change of the order’s lines, then the new lines', () => {
  const typed: Typed = [[{ key: 'L1~48', cells: { pieces: { kind: 'number', value: 5 } } }], [{ key: 'r-1', cells: { product: { kind: 'words', text: 'A tag' }, size: { kind: 'words', text: 'One size' }, pieces: { kind: 'number', value: 50 } } }, { key: 'r-2', cells: { product: { kind: 'words', text: 'A bag' } } }]]
  const read = orderGridLinesOf({ lines: portalLinesIn({ lines: [lineOf()] }, known), asks: [] }).rows
  const asked = asksOf(read, typedCellsOf(typed, read), { door: 'portal', own: [], materials: [], otherMaterial: 'Other' })
  type Call = { readonly method: string; readonly path: string; readonly body: Record<string, unknown>; readonly key?: string }
  const apiOf = (answers: { change?: () => unknown; rows?: (body: { rows: { key: string }[] }) => unknown }) => {
    const calls: Call[] = []
    const api = {
      post: async (path: string, options: { body: Record<string, unknown>; idempotencyKey?: string }) => {
        calls.push({ method: 'POST', path, body: options.body, key: options.idempotencyKey })
        return answers.change?.() ?? { request: { id: 'cr-1', version: 1 } }
      },
      request: async (method: string, path: string, options: { body: Record<string, unknown>; idempotencyKey?: string }) => {
        calls.push({ method, path, body: options.body, key: options.idempotencyKey })
        const body = options.body as unknown as { rows: { key: string }[] }
        return answers.rows?.(body) ?? { ...listOf(), rows: body.rows.map((row) => ({ key: row.key, ok: true, askId: `A-${row.key}` })) }
      },
    } as unknown as ApiClient
    return { api, calls }
  }
  const keyFor = (body: unknown) => JSON.stringify(body).slice(0, 12)

  it('one change request with the pieces and the why, one batch with the new lines; no price in either', async () => {
    const { api, calls } = apiOf({})
    const sent = await sendAsks(api, 'O1', asked, '  The customer added a rider ', keyFor, 'en')
    expect(calls.map((call) => [call.method, call.path])).toEqual([['POST', expect.stringContaining('change-requests')], ['PUT', '/portal/sales-orders/O1/line-asks/rows']])
    expect(calls[0]!.body).toEqual({ kind: 'CHANGE', cells: [{ lineId: 'L1', size: '48', quantity: 5 }], note: 'The customer added a rider' })
    expect(calls[0]!.key).toBe(keyFor(calls[0]!.body))
    expect(JSON.stringify(calls)).not.toMatch(/price/i)
    expect(sent).toMatchObject({ changed: true, gone: ['r-1', 'r-2'], left: [], problem: null, stale: false })
    // What Undo takes back: the change as the factory has it.
    expect(sent.request).toMatchObject({ id: 'cr-1', version: 1 })
  })
  it('a change that is refused stops everything: the new lines do not go, and it says why', async () => {
    const { api, calls } = apiOf({ change: () => Promise.reject(new ApiError('conflict', 409, 'CONFLICT', 'changed', null, [])) })
    const sent = await sendAsks(api, 'O1', asked, '', keyFor, 'en')
    expect(calls).toHaveLength(1)
    expect(sent).toMatchObject({ changed: false, gone: [] })
    expect(sent.problem).toHaveProperty('key')
  })
  it('a new line that is refused stays alone, with the server’s words in its cell; the others are asked', async () => {
    const { api } = apiOf({ rows: (body) => ({ ...listOf([askRow()]), rows: body.rows.map((row) => (row.key === 'r-2' ? { key: 'r-2', ok: false, askId: null, code: 'SIZE_NEEDS_PIECES', words: said('How many pieces?'), issues: [{ path: 'pieces', message: 'x' }] } : { key: row.key, ok: true, askId: 'A1' })) }) })
    const sent = await sendAsks(api, 'O1', asked, '', keyFor, 'en')
    expect(sent.gone).toEqual(['r-1'])
    expect(sent.left).toEqual([{ key: 'r-2', cell: 'pieces', words: 'How many pieces?' }])
    expect(sent.problem).toBeNull()
  })
  it('a lost answer after the change went says so: the change is out of the page, the new lines stay typed', async () => {
    const { api } = apiOf({ rows: () => Promise.reject(new Error('network')) })
    expect(await sendAsks(api, 'O1', asked, '', keyFor, 'en')).toMatchObject({ changed: true, gone: [], problem: { words: null }, stale: true })
  })
  it('many new lines go in batches the server takes', async () => {
    const rows = Array.from({ length: GRID_LIMITS.rowsPerWrite + 1 }, (_, index) => ({ key: `r-${index}` })) as unknown as typeof asked.rows
    const { api, calls } = apiOf({})
    const sent = await sendAsks(api, 'O1', { change: null, rows }, '', keyFor, 'en')
    expect(calls.map((call) => (call.body.rows as unknown[]).length)).toEqual([GRID_LIMITS.rowsPerWrite, 1])
    expect(sent.gone).toHaveLength(rows.length)
  })
  it('the server’s answer reads as the new lines’ rows', () => {
    const asks = lineAsksSchema.parse(listOf([askRow({ status: 'REFUSED', refuseReason: 'XS is not made.', canAskAgain: true, answeredAt: '2026-12-17T15:05:00Z' })])).asks
    expect(orderGridLinesOf({ lines: [], asks: portalAsksIn(asks, known) }).rows[0]).toMatchObject({ state: 'REFUSED', reason: 'XS is not made.', words: 'A tag', size: 'XS', pieces: 5 })
  })
  it('a refusal finds its cell by the issue, else by its code, else the product', () => {
    const verdict = (over: object) => ({ key: 'r-1', ok: false as const, askId: null, code: 'NOPE', words: said('No.'), issues: [], ...over })
    expect(refusedAsk(verdict({ code: 'SIZE_NEEDS_PIECES' }), {}, 'en')).toMatchObject({ cell: 'pieces' })
    expect(refusedAsk(verdict({}), {}, 'en')).toMatchObject({ cell: 'product', words: 'No.' })
  })
  it('a size the product is not made in is said at once, in its cell', () => {
    const rules = { sizes: ['48'], colours: [] }
    expect(askRefusalOf({ size: { kind: 'words', text: 'XXL' } }, read[0]!, read, rules, { door: 'portal', own: [], materials: [], otherMaterial: 'Other' })).toMatchObject({ cell: 'size', key: 'order.sizeNotMade' })
  })
})

describe('what a change asked, said back in Asks & changes', () => {
  const cell = requestsOf()[0]!.cells[0]!
  const askedOf = (over: Partial<ChangeRequest>): ChangeRequest => ({ ...requestsOf()[0]!, cells: [], ...over })
  const line = { lineId: 'L1', seq: 3, note: null, materialText: null, shipTo: null }
  it('a change of a note, a material, an address or a colour alone says what it is, never "no pieces"', () => {
    expect(askPartsOf(askedOf({ lineFields: [{ ...line, note: { now: null, asked: 'Logo back' }, materialText: { now: 'Kangaroo', asked: 'Cordura' }, shipTo: { now: null, asked: { line1: 'Via Roma 12', postalCode: '20121', city: 'Milano', country: 'IT' }, addressId: null } }] }))).toEqual([
      { kind: 'NOTE', seq: 3, from: null, to: 'Logo back' },
      { kind: 'MATERIAL', seq: 3, from: 'Kangaroo', to: 'Cordura' },
      { kind: 'DELIVER', seq: 3, from: null, to: 'Via Roma 12' },
    ])
    expect(askPartsOf(askedOf({ cells: [{ ...cell, seq: 1, before: 2, asked: 2, colourway: { code: 'RED', name: 'Red' }, askedColourway: { code: 'NVY', name: 'Navy' } }] }))).toEqual([{ kind: 'COLOUR', seq: 1, from: 'Red', to: 'Navy' }])
  })
  it('its story holds the line and the words before → asked', () => {
    expect(askStoriesOf([askedOf({ lineFields: [{ ...line, note: { now: 'Old', asked: 'Logo back' } }] })], 'en')[0]).toMatchObject({ subject: { kind: 'LINE', label: '3' }, from: { kind: 'TEXT', text: 'Old' }, to: { kind: 'TEXT', text: 'Logo back' } })
  })
})

describe('G3: the materials of a new line', () => {
  it('are read for the products of new lines only, each once; a line of the order keeps its material in words', () => {
    const product = { kind: 'pick' as const, value: 'st-2', label: 'Jacket' }
    const rows = rowsOf([lineOf()], [[{ key: 'r-1', cells: { product } }, { key: 'r-2', cells: { product } }, { key: 'r-3', cells: { product: { kind: 'words', text: 'Lanyards' } } }]])
    expect(newLineProducts(rows)).toEqual(['st-2'])
  })
})

/** The rows themselves are drawn in the browser only: what they say is checked above, the words round them here. */
describe('the tab itself', () => {
  const draw = (record: OrderRecord, over: Partial<PortalLinesHost> = {}, locale: 'en' | 'it' = 'en') => textOf(render(createElement(PortalLines, linesHostOf(record, over)), locale))

  it('says that a change is an ask, how much is confirmed, and shows no bar while nothing is typed', () => {
    const text = draw(orderRecord())
    expect(text).toContain('Each new line and each change is an ask (amber): the factory confirms it before anything changes.')
    expect(text).toMatch(/\d+ confirmed · \d+ pieces/)
    expect(text).not.toContain('Ask the factory')
    expect(draw(orderRecord(), {}, 'it')).toContain('Ogni riga nuova e ogni modifica è una richiesta (ambra)')
  })
  it('"Ask for a price" is for a person with the price right who may ask, while the order is open', () => {
    const on = (record: OrderRecord, over: Partial<PortalLinesHost> = {}) => (draw(record, over), asksPrices.on)
    const open = orderRecord()
    expect(on(open)).toBe(true)
    expect(on(withoutPrices(open))).toBe(false)
    expect(on(open, { may: { ask: false, own: true } })).toBe(false)
    expect(on(open, { stopped: 'Offline.' })).toBe(false)
    expect(on({ ...open, order: { ...open.order, status: 'SHIPPED' } })).toBe(false)
  })
  it('what is typed waits in the bar: the one change in words, put back or asked with one press', () => {
    const text = draw(orderRecord(), { typed: typedPieces(orderRecord()) })
    expect(text).toMatch(/1 change: .+ → .+/)
    expect(text).toContain('Put it back')
    expect(text).toContain('Ask the factory')
  })
  it('a change that joins the one that waits is looked at first: taking it back takes back both', () => {
    const rules = { ...rulesOf(), addsTo: { requestId: 'waits-1', words: { it: 'Si aggiunge.', en: 'It joins the change that waits.' } } }
    const text = draw(orderRecord(), { typed: typedPieces(orderRecord()), rules: { state: 'ready', read: rules } })
    expect(text).toContain('Review and ask…')
    expect(text).not.toContain('Ask the factory')
  })
  it('a reader (the customer’s designer) reads who may change it; no money anywhere', () => {
    const text = draw({ ...withoutPrices(orderRecord()), seesPrices: false }, { may: { ask: false, own: false } })
    expect(text).toContain('You can read these lines. Prices and changes are for the buyers of Seed Racing.')
    expect(text).not.toMatch(/€|EUR|Your price|Factory price|Same\?|Total/)
    expect(text).not.toContain('Add lines')
  })
  it('a shipped order says that a change now is a return', () => {
    expect(draw(orderRecord({ status: 'SHIPPED' }))).toContain('It left the factory. A change now is a return.')
  })
  it('every word of the tab is there in en and it', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['lines.strip.asks', 'lines.strip.ask', 'lines.strip.ownPrice', 'lines.strip.reads', 'lines.strip.readsPrices', 'lines.strip.shipped', 'lines.newFailed', 'lines.again', 'lines.notAsked_one', 'lines.notAsked_other', 'review.what', 'review.newLine', 'review.newLineNone', 'review.note', 'review.notePlain']) expect(CATALOGUE[locale]['portal-order-page']![key], `${locale} ${key}`).toBeTruthy()
      for (const key of ['notice.asked', 'notice.askedAgain', 'notice.lineTakenBack']) expect(CATALOGUE[locale]['portal-orders']![key], `${locale} ${key}`).toBeTruthy()
    }
  })
})
