import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { routeTilesOf, type OrderBasketsBoard } from '../../../../lib/production/baskets-board'
import { departmentOfAnswer } from '../../../../lib/department/model'
import { DeptStrip } from '../../../../lib/department/view/DeptStrip'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { basketPicturesOf } from './view/basket-pictures'

/**
 * owr-s2-tiles (BUILD-A's Production walk on SEED-SO-0100, lead 43, 2026-12-05) — the order's department tiles as the prototype draws them
 * (P rec.js:438 deptStrip over core.js:50 orderStages: "the departments of THIS order's routes", each with `basketPic(b, 30)`): the board
 * names the floor's six and every route in use; the page keeps only the order's own routes' departments (its line routes, the Production
 * tab's own read) and any department a basket of the order stands in; Production now's tiles carry the baskets' pictures as Overview's.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const look = (number: number, shortName: string) => ({ id: `dept-${number}`, number, name: shortName, shortName, tone: 'blue', icon: 'scissors' })
const card = (bundleId: string, src: string | null) => ({ bundleId, picture: src === null ? null : { fileId: `file-${bundleId}`, src } })
// SEED-SO-0100 on the look copy: the board's eight columns (the six + Design 7 + Molding 8); both lines' route is 7 > 8 > 5 > 6.
const BOARD: OrderBasketsBoard = {
  columns: [
    { department: look(7, 'Design'), baskets: [card('b-1', '/api/files/one')] },
    { department: look(1, 'Pattern'), baskets: [] },
    { department: look(2, 'Cutting'), baskets: [] },
    { department: look(8, 'Molding'), baskets: [card('b-2', null)] },
    { department: look(3, 'Patch & print'), baskets: [] },
    { department: look(4, 'Stitching'), baskets: [] },
    { department: look(5, 'Quality'), baskets: [] },
    { department: look(6, 'Packing'), baskets: [] },
  ],
  readyToShip: [],
  elsewhere: [],
}
const ROUTE = new Set(['dept-7', 'dept-8', 'dept-5', 'dept-6'])
const names = (tiles: readonly { readonly dept: { readonly shortName: string }; readonly count: number }[]) => tiles.map((tile) => `${tile.dept.shortName} ${tile.count}`)

describe('the order’s tiles: only its routes’ departments (P core.js:50 orderStages)', () => {
  it('keeps the route’s departments in the board’s order, an empty one too', () => {
    expect(names(routeTilesOf(BOARD, ROUTE, 'en'))).toEqual(['Design 1', 'Molding 1', 'Quality 0', 'Packing 0'])
  })
  it('never hides a basket: a department off the routes stays while a basket of the order stands in it', () => {
    expect(names(routeTilesOf(BOARD, new Set(['dept-5', 'dept-6']), 'en'))).toEqual(['Design 1', 'Molding 1', 'Quality 0', 'Packing 0'])
  })
  it('no route read (or no step in it): every column, as before', () => {
    expect(routeTilesOf(BOARD, null, 'en')).toHaveLength(8)
    expect(routeTilesOf(BOARD, new Set(), 'en')).toHaveLength(8)
  })
  it('the page reads the line routes beside the board; a failed route read keeps every column', () => {
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('Promise.all([readOrderBaskets(api, orderId, abort.signal), readLineRoutes(api, orderId, abort.signal).catch(() => null)])')
    expect(flow).toContain('setDepartments(routeTilesOf(board, routes ? new Set(routes.lines.flatMap((line) => line.steps.map((step) => step.departmentId))) : null, locale))')
  })
})

describe('Production now’s tiles carry the baskets’ pictures (P rec.js:438 `basketPic(b, 30)`)', () => {
  it('a tile with baskets draws their pictures (a basket with none: the garment tile); an empty tile its "—"', () => {
    const baskets = [
      { card: card('b-1', '/api/files/one'), dept: departmentOfAnswer(look(7, 'Design'), 'en') },
      { card: card('b-2', null), dept: departmentOfAnswer(look(8, 'Molding'), 'en') },
    ]
    const tiles = routeTilesOf(BOARD, ROUTE, 'en').map((tile) => ({ ...tile, pictures: basketPicturesOf(baskets, tile.dept.no) }))
    const html = render(createElement(DeptStrip, { tiles, kind: 'baskets' }))
    expect(html).toContain('<img src="/api/files/one" alt="" loading="lazy"/>')
    expect(html.match(/class="fw-dept-pic"/g)).toHaveLength(2)
    expect(html.match(/class="fw-dept-tile-none"/g)).toHaveLength(2)
    expect(textOf(html)).toContain('Design')
    expect(textOf(html)).not.toContain('Stitching')
  })
  it('both tabs use the ONE picture helper', () => {
    expect(read('./view/production/FlowNow.tsx')).toContain("import { basketPicturesOf } from '../basket-pictures'")
    expect(read('./view/overview/WhereCard.tsx')).toContain("import { basketPicturesOf } from '../basket-pictures'")
  })
})
