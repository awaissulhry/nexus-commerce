import { describe, expect, it } from 'vitest'
import type { AgreedSheet } from '../../../lib/agreed-grid/schema'
import type { ApiClient } from '../../../lib/api/client'
import { LINE_BLK, LINE_RED, order, STYLE_ID } from './_demo/fixtures'
import type { Order, OrderLine } from './api'
import { keepAgreedPrices, keepTargetOf } from './keep-agreed'

/** Session 2 PR 4 (D6) — where a price typed on a line is kept as the customer's agreed one, and its writing. Every name and number is made up. */
const confirmed = order('CONFIRMED')
const changed = (value: Order, lineId: string, over: Partial<OrderLine>): Order => ({ ...value, lines: value.lines.map((line) => (line.id === lineId ? { ...line, ...over } : line)) })
const cell = (stepId: string, price: string | null, version: number | null) => ({ stepId, price, state: price === null ? null : 'AGREED', version })
const sheetWith = (...cells: object[]) =>
  ({
    party: { id: 'p-1', code: 'SR', name: 'Seed Racing' },
    year: 2026,
    currency: 'EUR',
    steps: [{ id: 's1', from: 1, upTo: 9 }, { id: 's10', from: 10, upTo: null }],
    rows: [{ styleId: STYLE_ID, materialValueId: 'leather-1', product: { name: 'x' }, material: 'Leather', cells }],
    choices: [],
  }) as unknown as AgreedSheet
const sheet = sheetWith(cell('s1', '455', 3))
const leather = (value: Order, lineId = LINE_BLK, over: Partial<OrderLine> = {}) => changed(value, lineId, { styleId: STYLE_ID, material: { valueId: 'leather-1', name: 'Leather' }, ...over })
const target = (value: Order, on: AgreedSheet | null = sheet) => keepTargetOf(value, value.lines.find((line) => line.id === LINE_BLK)!, on)
const few = changed(confirmed, LINE_RED, { material: null })

describe('where it is kept', () => {
  it('in the step of all the pieces of this product and material in the order; a line taken out does not count', () => {
    expect(target(leather(few))).toMatchObject({ stepId: 's1', price: '455', state: 'AGREED', version: 3, year: 2026 })
    expect(target(leather(leather(confirmed), LINE_RED))).toMatchObject({ stepId: 's10', price: null, version: null })
    expect(target(leather(leather(confirmed), LINE_RED, { takenOut: true }))).toMatchObject({ stepId: 's1' })
  })

  it('no tick: sheet not read (no right to it), a material in words only, a price with the tax in it, another currency', () => {
    expect(target(leather(confirmed), null)).toBeNull()
    expect(target(changed(confirmed, LINE_BLK, { styleId: STYLE_ID, material: null }))).toBeNull()
    expect(target({ ...leather(confirmed), priceBasis: 'GROSS' })).toBeNull()
    expect(target({ ...leather(confirmed), currency: 'USD' })).toBeNull()
  })
})

describe('its writing', () => {
  const both = leather(leather(confirmed), LINE_RED)
  const door = (answers: (AgreedSheet | Error)[]) => {
    const sent: object[] = []
    const api = {
      request: async (_method: string, _path: string, { body }: { body: object }) => {
        sent.push(body)
        const answer = answers.shift()!
        if (answer instanceof Error) throw answer
        return { sheet: answer }
      },
    } as unknown as ApiClient
    return { api, sent }
  }

  it('goes on the sheet as the write before left it', async () => {
    const { api, sent } = door([sheetWith(cell('s1', '455', 3), cell('s10', '430', 1)), sheet])
    expect(await keepAgreedPrices(api, both, sheet, [{ lineId: LINE_BLK, price: '430' }, { lineId: LINE_RED, price: '425' }])).toEqual([])
    const ref = { styleId: STYLE_ID, materialValueId: 'leather-1' }
    expect(sent).toEqual([
      { partyId: 'p-1', year: 2026, ref, stepId: 's10', price: '430', version: null },
      { partyId: 'p-1', year: 2026, ref, stepId: 's10', price: '425', version: 1 },
    ])
  })

  it('names the lines whose price did not go, and goes on with the next', async () => {
    const { api, sent } = door([new Error('x'), sheet])
    expect(await keepAgreedPrices(api, both, sheet, [{ lineId: 'gone', price: '1' }, { lineId: LINE_BLK, price: '430' }, { lineId: LINE_RED, price: '425' }])).toEqual(['gone', LINE_BLK])
    expect(sent).toHaveLength(2)
    expect(await keepAgreedPrices(api, both, null, [{ lineId: LINE_BLK, price: '430' }])).toEqual([LINE_BLK])
  })
})
