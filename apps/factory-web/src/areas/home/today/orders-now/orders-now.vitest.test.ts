import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONFIRMED_ROW, PRODUCTION_ROW, TILES, readRow } from '../../../sales/orders/list/office-sheet/fixtures'
import { basketsByDepartmentOf, lastChangedOf, mergedChangesOf, needsOf, piecesByDepartmentOf, rowHrefOf, rowToneOf, sheetHrefOf, showsTodayList, todayTilesOf } from './model'
import { TILE_LOOK } from '../../../sales/orders/list/office-sheet/tile-look'

describe('owb-of4 step 2 — Today’s six tiles are the Orders sheet’s, each a door to the sheet’s filter', () => {
  it('each tile’s door = the sheet filter id (the same six as the sheet, the same counts)', () => {
    const tiles = todayTilesOf(TILES, '/w/demo')
    expect(tiles.map((tile) => [tile.id, tile.count, tile.href])).toEqual([
      ['incoming', 3, '/w/demo/sales/orders?life=incoming'],
      ['waitingForPrint', 2, '/w/demo/sales/orders?life=confirmed'],
      ['inProduction', 7, '/w/demo/sales/orders?life=production'],
      ['problems', 1, '/w/demo/sales/orders?life=production'],
      ['late', 4, '/w/demo/sales/orders?life=production'],
      ['readyToShip', 5, '/w/demo/sales/orders?life=ready'],
    ])
    expect(sheetHrefOf('/w/demo', 'all')).toBe('/w/demo/sales/orders')
  })

  it('"The factory now": pieces of the orders in production by department (their stage); none in production → null, never a made-up number', () => {
    const rows = [PRODUCTION_ROW, readRow({ id: 'order-3', life: 'IN_PRODUCTION', where: { stage: 'SEWING', health: null, held: false }, pieces: 4 }), readRow({ id: 'order-4', life: 'IN_PRODUCTION', where: { stage: 'CUTTING', health: null, held: false }, pieces: 10 }), CONFIRMED_ROW]
    expect([...(piecesByDepartmentOf(rows) ?? new Map())]).toEqual([
      [4, PRODUCTION_ROW.pieces + 4],
      [2, 10],
    ])
    expect(piecesByDepartmentOf([CONFIRMED_ROW])).toBeNull()
  })

  it('"Last changes": the orders changed last, the read’s own order, five at most; each a door to its page', () => {
    const rows = Array.from({ length: 7 }, (_, index) => readRow({ id: `order-${index}` }))
    expect(lastChangedOf(rows).map((row) => row.id)).toEqual(['order-0', 'order-1', 'order-2', 'order-3', 'order-4'])
    expect(rowHrefOf('/w/demo', { kind: 'REQUEST', id: 'r 1' })).toBe('/w/demo/sales/orders/new?draft=r%201')
    expect(rowHrefOf('/w/demo', { kind: 'ORDER', id: 'o1' })).toBe('/w/demo/sales/orders/o1')
  })

  it('Today is the prototype’s for every person with home.view; today’s list only by its deep links (owb-of-lm11, pin moved)', () => {
    const today = readFileSync(new URL('../Today.tsx', import.meta.url), 'utf8')
    expect(today).toContain("if (!session.permissions.includes('home.view') || showsTodayList(search)) return <TodayLists />")
    expect(today).toContain('return <OrdersNow />')
    // the orders' parts only for a reader of every order (the designer's orders.view.own has the Design desk)
    const part = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(part).toContain("const orders = session.permissions.includes('orders.view')")
  })
})

describe('owb-of-lm1 — Today is the prototype’s (office.js officeToday): tiles, The factory now, Needs you, Last changes', () => {
  it('the six tiles carry the prototype’s icon tiles and tones (blue · violet · orange · red · red · emerald)', () => {
    expect(todayTilesOf(TILES, '/w/demo').map((tile) => TILE_LOOK[tile.id].tone)).toEqual(['blue', 'violet', 'orange', 'red', 'red', 'emerald'])
  })
  it('"Needs you": all to confirm, then to print, the problems, to ship, the labels — the read’s order inside', () => {
    const sent = readRow({ id: 's1', life: 'SENT' })
    const ready = readRow({ id: 'r1', life: 'READY_TO_SHIP' })
    const confirmed = readRow({ id: 'c1', life: 'CONFIRMED' })
    const trouble = readRow({ id: 'p1', life: 'IN_PRODUCTION', news: { ...PRODUCTION_ROW.news, problems: 2 } })
    const warehouse = readRow({ id: 'w1', life: 'AT_OUR_WAREHOUSE', news: { ...PRODUCTION_ROW.news, problems: 0, label: 'RECEIVED' } })
    expect(needsOf([ready, trouble, warehouse, confirmed, sent]).map((need) => `${need.kind}:${need.row.id}`)).toEqual(['confirm:s1', 'print:c1', 'problem:p1', 'ship:r1', 'labelHere:w1'])
    expect(needsOf([readRow({ id: 'd1', life: 'DELIVERED' })])).toEqual([])
  })
  it('"The factory now": every basket of the board by department; "Last changes": the merged logs, newest first, seven at most', () => {
    const by = basketsByDepartmentOf([{ department: { number: 2 }, baskets: [{ bundleId: 'b1', salesOrderId: 'o1' }] }, { department: { number: 4 }, baskets: [] }])
    expect(by.get(2)).toEqual([{ bundleId: 'b1', salesOrderId: 'o1' }])
    expect(by.get(4)).toEqual([])
    const at = (minute: number) => ({ at: `2026-11-28T10:${String(minute).padStart(2, '0')}:00Z` })
    expect(mergedChangesOf([[at(1), at(5)], [at(3)], Array.from({ length: 6 }, (_, index) => at(10 + index))]).map((row) => row.at.slice(14, 16))).toEqual(['15', '14', '13', '12', '11', '10', '05'])
  })
  it('owb-of-lm11: today’s list opens only by ?open= / ?kind= / ?tile=; a row’s tone by its severity; My projects is off Today', () => {
    const at = (query: string) => showsTodayList(new URLSearchParams(query))
    expect([at(''), at('open=k1'), at('kind=QUOTE_APPROVAL'), at('tile=ALERT'), at('q=x')]).toEqual([false, true, true, true, false])
    expect([rowToneOf('HIGH'), rowToneOf('MEDIUM'), rowToneOf('LOW')]).toEqual(['red', 'yellow', 'slate'])
    const view = readFileSync(new URL('../view/TodayView.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('MyProjects')
    expect(view).not.toContain('{top')
    const close = readFileSync(new URL('../../../../../tests/golden-flow/16-close.ts', import.meta.url), 'utf8')
    expect(close).toContain("page.getByRole('region', { name: 'Needs you' })")
  })
})
