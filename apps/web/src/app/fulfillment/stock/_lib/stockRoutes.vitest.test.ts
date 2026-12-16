/**
 * ISR v2 ST-1 — the Stock route table (board S00): live ⇔ page on disk, menu order and groups, crumbs as the boards
 * draw them, Cmd+K, and the frame switch that keeps old pages as they are during the build.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildAreaNavigation } from '../../_area/areaNav'
import {
  STOCK_AREA, STOCK_FRAMED, STOCK_ROOT, STOCK_ROUTES, stockCommands, stockCrumbTrail, stockFramed, stockTitle,
} from './stockRoutes'

/** apps/web/src/app — this file sits in app/fulfillment/stock/_lib. */
const APP = join(__dirname, '..', '..', '..')
const pageOnDisk = (path: string) => existsSync(join(APP, ...path.split('/').filter(Boolean), 'page.tsx'))
const S = STOCK_ROOT

describe('Stock route table', () => {
  it('a row is live exactly when its page is on disk', () => {
    for (const route of STOCK_ROUTES) expect([route.id, pageOnDisk(route.path)]).toEqual([route.id, route.live])
  })

  it('keeps the S00 menu: 12 rows in order, in 5 groups', () => {
    expect(STOCK_ROUTES.map(r => r.label)).toEqual([
      'Overview', 'Movements', 'Reserved', 'Transfers', 'Counts', 'Lots & recalls',
      'Amazon FBA', 'Valuation', 'Insights', 'Sync control', 'Import / Export', 'Locations',
    ])
    expect(STOCK_AREA.groups.map(g => [g.label, g.hideLabel])).toEqual([
      ['Stock', true], ['Amazon', false], ['Money and insights', false], ['Channels', false], ['Setup', false],
    ])
    expect(new Set(STOCK_ROUTES.map(r => r.id)).size).toBe(STOCK_ROUTES.length)
    for (const r of STOCK_ROUTES) expect([r.id, r.path === S || r.path.startsWith(`${S}/`)]).toEqual([r.id, true])
  })

  it('badges come from the one nav-counts read, in the board tones', () => {
    expect(STOCK_ROUTES.filter(r => r.count).map(r => [r.id, r.count, r.countTone])).toEqual([
      ['reserved', 'reserved', 'blue'], ['transfers', 'transfersInTransit', 'blue'], ['counts', 'countsDue', 'yellow'],
      ['lots', 'recallsOpen', 'red'], ['insights', 'skusOut', 'yellow'], ['syncControl', 'pushFailures', 'red'],
    ])
  })

  it('the menu shows live rows only, with a count only above 0', () => {
    const groups = buildAreaNavigation(STOCK_AREA, `${S}/transfers`, undefined, { transfersInTransit: 2, recallsOpen: 0 })
    const rows = groups.flatMap(g => g.items)
    expect(rows.map(r => r.label)).toEqual(STOCK_ROUTES.filter(r => r.live).map(r => r.label))
    expect(rows.find(r => r.label === 'Transfers')).toMatchObject({ active: true, badge: 2, badgeTone: 'blue' })
    expect(rows.find(r => r.label === 'Lots & recalls')?.badge).toBeUndefined()
  })

  it('S00 sub-lines and the S00P phone bar (Stock · Transfers · Counts · Lots, More opens the menu)', () => {
    expect(STOCK_ROUTES.filter(r => r.description).map(r => [r.id, r.description])).toEqual([
      ['amazonFba', 'Read only'], ['insights', 'Stockouts · slow movers · write-off'], ['syncControl', 'Modes · channel reports · push status'],
    ])
    expect(STOCK_ROUTES.filter(r => r.phoneTab).map(r => r.phoneTab)).toEqual(['Stock', 'Transfers', 'Counts', 'Lots'])
  })

  it('crumbs: "Fulfillment › Stock" on the Overview, "› <row>" elsewhere, no group crumb', () => {
    expect(stockCrumbTrail(S).map(c => c.label)).toEqual(['Fulfillment', 'Stock'])
    expect(stockCrumbTrail(`${S}/transfers`).map(c => c.label)).toEqual(['Fulfillment', 'Stock', 'Transfers'])
    expect(stockCrumbTrail(`${S}/sync-control/product/abc`).map(c => c.label)).toEqual(['Fulfillment', 'Stock', 'Sync control', 'Product'])
    expect(stockCrumbTrail(`${S}/sync-control/product/abc`, 'GALE Touring Jacket').at(-1)).toMatchObject({ label: 'GALE Touring Jacket', current: true })
    expect(stockTitle(`${S}/locations`)).toBe('Locations')
  })

  it('Cmd+K lists live rows only and keeps g s for Stock', () => {
    const commands = stockCommands()
    expect(commands.map(c => c.href)).toEqual(STOCK_ROUTES.filter(r => r.live && r.palette).map(r => r.path))
    expect(commands.find(c => c.href === S)?.chord).toBe('g s')
    expect(new Set(commands.map(c => c.id)).size).toBe(commands.length)
  })

  it('the frame wraps only rebuilt live rows; old pages and unknown addresses keep their own header', () => {
    for (const route of STOCK_ROUTES) expect([route.id, stockFramed(route.path)]).toEqual([route.id, route.live && STOCK_FRAMED.has(route.id)])
    expect(stockFramed(`${S}/cycle-count`)).toBe(false)
    expect(stockFramed(`${S}/reservations`)).toBe(false)
    for (const id of STOCK_FRAMED) expect(STOCK_ROUTES.find(r => r.id === id)?.live).toBe(true)
  })
})
