/**
 * FBA v3 FW-12 — Outbound › FBA › SKUs gets the supply status (board X11): the row as the supply hook reads it, the OWN
 * cover only on line 1, the flag under the cell, and the cell drawn in the column (server markup, Node).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { FBA_SEND_DEFAULTS, fbaSendQty } from '@nexus/shared/fba-send-qty'
import { SUPPLY_SAMPLES } from '@/design-system/viz/supply/supplySamples'

vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { flagPills } = await import('./skusModel')
const { SUPPLY_COPY, fbaCoverText, ownCoverText, supplyFlag, supplyRowOf } = await import('./skusSupply')
const { SupplyStatusCell } = await import('../../../../_area/supply/StockSupplyParts')
const { rowSupplyView } = await import('../../../../_area/supply/stockSupplyModel')

const decode = (s: string) => s.replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

describe('the row the supply hook reads', () => {
  it('one product, never a family; the row id stays the FBA row id (SKU × market)', () => {
    expect(supplyRowOf({ id: 'IT:p1', productId: 'p1', sku: 'GALE-JKT-BLK-M' }))
      .toEqual({ id: 'IT:p1', kind: 'single', productId: 'p1', sku: 'GALE-JKT-BLK-M', sizes: 0, shared: null, tags: [] })
  })
})

describe('line 1: the OWN cover only (Cover already shows Amazon)', () => {
  it('Out both → "own 0", never the FBA days', () => {
    expect(ownCoverText(SUPPLY_SAMPLES.outBoth)).toBe('own 0')
  })
  it('Low at Amazon, own fine → "own 30 d"', () => {
    expect(ownCoverText(SUPPLY_SAMPLES.lowFba)).toBe('own 30 d')
  })
  it('an own lane with no sales keeps the unit fallback', () => {
    expect(ownCoverText(SUPPLY_SAMPLES.lowNoSales)).toBe('3 u · no sales')
  })
  it('the status itself is left as it was (the cell still says the SKU as a whole)', () => {
    const before = JSON.stringify(SUPPLY_SAMPLES.outBoth)
    ownCoverText(SUPPLY_SAMPLES.outBoth)
    expect(JSON.stringify(SUPPLY_SAMPLES.outBoth)).toBe(before)
  })
})

describe('the flag under the S cell', () => {
  const settings = { ...FBA_SEND_DEFAULTS, daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, packMode: 'CASE_AND_LOOSE' as const, rounding: 'UP' as const }
  const sku = (fromAvailable: number) => ({
    ...fbaSendQty({
      fbaAvailable: 8, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 2.6,
      ownChannelsPerDay: 0, fromAvailable, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false, settings,
    }),
    productId: 'p1', sku: 'GALE-JKT-BLK-M', name: null, amazonSays: null, sendQty: null,
  })

  it('nothing free: "Capped · own stock 0" (X11), some free: "Capped · n free" as before', () => {
    const none = flagPills(sku(0), 'IT-MAIN')
    expect(none[0]).toMatchObject({ key: 'WAREHOUSE', label: 'Capped · own stock 0', tone: 'warning' })
    const some = flagPills(sku(24), 'IT-MAIN')
    expect(some[0].label).toBe('Capped · 24 free')
  })

  it('the first flag, the rest counted, every flag’s words as the title; none → null', () => {
    expect(supplyFlag([])).toBeNull()
    const f = supplyFlag([
      { key: 'A', label: 'Inbound old', tone: 'warning', words: 'older than 48 h' },
      { key: 'B', label: 'FBA + FBM', tone: 'warning', words: 'sold both ways' },
    ])
    expect(f).toMatchObject({ first: { label: 'Inbound old' }, more: 1, title: 'older than 48 h · sold both ways' })
  })
})

describe('line 1 on a row of another Amazon market', () => {
  const both = SUPPLY_SAMPLES.outBoth
  const judgedIt = { ...both, where: { ...both.where, fba: { ...both.where.fba!, level: 'OUT' as const, units: 0, coverDays: 0, pool: { code: 'AMAZON-IT-FBA', market: 'IT' } } } }
  it('the judged market: "FBA 0"; another: its own cover first, then the judged one', () => {
    expect(fbaCoverText(judgedIt, { market: 'IT', marketCover: '0' })).toBe('FBA 0')
    expect(fbaCoverText(judgedIt, { market: 'DE', marketCover: '6 d' })).toBe('DE 6 d · IT 0')
    expect(fbaCoverText({ ...SUPPLY_SAMPLES.okOwn, where: { ...SUPPLY_SAMPLES.okOwn.where, fbaNotRead: 'Amazon number not read' } })).toBe('FBA not known · own 41 d')
  })
})

describe('the cell in the column', () => {
  const row = supplyRowOf({ id: 'IT:prod-GALE-JKT-BLK-M', productId: 'prod-GALE-JKT-BLK-M', sku: 'GALE-JKT-BLK-M' })
  const storeOf = (statuses: Map<string, typeof SUPPLY_SAMPLES.outBoth>, loading = false) => {
    const read = { statuses, families: {}, loading, failed: false }
    return { subscribe: () => () => {}, version: () => 1, view: (r: typeof row) => rowSupplyView(r, read) }
  }

  it('Out · own 0 · the pipeline dots · its one link to the page that acts', () => {
    const store = storeOf(new Map([[row.productId, SUPPLY_SAMPLES.outBoth]]))
    const out = decode(renderToStaticMarkup(createElement(SupplyStatusCell, { store, row, coverOf: ownCoverText })))
    expect(out).toContain('Out')
    expect(out).toContain('own 0')
    expect(out).not.toContain('FBA 4 d')
    expect(out).toContain('role="img"')
    expect(out).toMatch(/<a href="[^"]+"/)
  })

  it('while read: the skeleton; not judged: the neutral word', () => {
    expect(renderToStaticMarkup(createElement(SupplyStatusCell, { store: storeOf(new Map(), true), row, coverOf: ownCoverText }))).toContain('aria-busy="true"')
    expect(decode(renderToStaticMarkup(createElement(SupplyStatusCell, { store: storeOf(new Map()), row, coverOf: ownCoverText })))).toContain('Not judged')
  })

  it('the grid: v3 (F39) names the column "Supply", the S cell owns its keys; nothing writes', () => {
    const src = readFileSync(path.join(__dirname, 'SkusGrid.tsx'), 'utf8')
    expect(SUPPLY_COPY.header).toBe('Supply')
    expect(src).toMatch(/colId: 'supply', headerName: SUPPLY_COPY\.header/)
    expect(src).toContain('coverOf={(status) => fbaCoverText(status, data)}')
    expect(src).toContain('suppressKeyboardEvent: rendererOwnsKeyboard')
    expect(src).not.toMatch(/headerName: 'Flag'/)
    const view = readFileSync(path.join(__dirname, '..', 'SkusView.tsx'), 'utf8')
    expect(view).toMatch(/useStockSupply\(\{[^}]*stream: 'outbound', counts: false/)
    expect(view).not.toMatch(/method: '(POST|PUT|PATCH|DELETE)'/)
  })
})
