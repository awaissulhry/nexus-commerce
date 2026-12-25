/**
 * ISR v2 RE-1 — the Replenishment route table (board R00): live ⇔ page on disk, menu order and groups, crumbs as the
 * boards draw them, Cmd+K, and the frame switch that keeps the old page as it is during the build.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildAreaNavigation } from '../../_area/areaNav'
import {
  REPL_AREA, REPL_MENU_LINKS, REPL_ROOT, REPL_ROUTES, replCommands, replCrumbTrail, replTitle,
} from './replRoutes'

/** apps/web/src/app — this file sits in app/fulfillment/replenishment/_lib. */
const APP = join(__dirname, '..', '..', '..')
const pageOnDisk = (path: string) => existsSync(join(APP, ...path.split('/').filter(Boolean), 'page.tsx'))
const R = REPL_ROOT

describe('Replenishment route table', () => {
  it('a row is live exactly when its page is on disk', () => {
    for (const route of REPL_ROUTES) expect([route.id, pageOnDisk(route.path)]).toEqual([route.id, route.live])
  })

  it('Suggestions, then the two buying pages, then the rest: 8 rows in order, in 3 groups', () => {
    expect(REPL_ROUTES.map(r => r.label)).toEqual(['Suggestions', 'Purchase orders', 'Suppliers', 'Supply desk', 'Plan', 'Rules', 'Health', 'Insights'])
    expect(REPL_ROUTES.find(r => r.id === 'supplyDesk')).toMatchObject({ path: `${R}/supply-desk`, group: 'work', frame: 'sheet' })
    expect(REPL_AREA.groups.map(g => [g.label, g.hideLabel])).toEqual([
      ['Replenishment', true], ['Plan and rules', false], ['How it runs', false],
    ])
    expect(new Set(REPL_ROUTES.map(r => r.id)).size).toBe(REPL_ROUTES.length)
    for (const r of REPL_ROUTES) expect([r.id, r.path === R || r.path.startsWith(`${R}/`)]).toEqual([r.id, true])
  })

  it('badges: Suggestions = To decide (red), Purchase orders = to send, Suppliers = with something to order, Supply desk = Out + Critical (red), Health = late jobs (yellow)', () => {
    expect(REPL_ROUTES.filter(r => r.count).map(r => [r.id, r.count, r.countTone])).toEqual([
      ['suggestions', 'toDecide', 'red'], ['purchaseOrders', 'toSend', undefined], ['suppliers', 'suppliers', undefined], ['supplyDesk', 'supplyDesk', 'red'], ['health', 'healthLate', 'yellow'],
    ])
  })

  it('the menu shows live rows only, with a count only above 0', () => {
    const groups = buildAreaNavigation(REPL_AREA, R, undefined, { toDecide: 47, suppliers: 0 })
    const rows = groups.filter(g => g.label !== 'Amazon' && g.label !== 'Elsewhere in Nexus').flatMap(g => g.items)
    expect(rows.map(r => r.label)).toEqual(REPL_ROUTES.filter(r => r.live).map(r => r.label))
    // R00: the outside groups come after the area's own, never current.
    const elsewhere = groups.find(g => g.label === 'Elsewhere in Nexus')
    expect(elsewhere?.items.map(i => i.label)).toEqual(['Stock › Insights'])
    expect(elsewhere?.items.some(i => i.active)).toBe(false)
    expect(rows.find(r => r.label === 'Suggestions')).toMatchObject({ active: true, badge: 47, badgeTone: 'red' })
  })

  it('crumbs: "Fulfillment › Replenishment" on Suggestions, "› <row>" elsewhere', () => {
    expect(replCrumbTrail(R).map(c => c.label)).toEqual(['Fulfillment', 'Replenishment'])
    expect(replTitle(R)).toBe('Suggestions')
  })

  it('Ctrl+K has g e (g r is Pricing) and the Critical / Order now views; no hash rows', () => {
    const commands = replCommands()
    const home = commands.find(c => c.href === R)
    expect(home?.chord).toBe('g e')
    expect(commands.map(c => c.href)).toEqual(expect.arrayContaining([`${R}?supply=${encodeURIComponent('OUT,CRITICAL')}`, `${R}?filter=NEEDS_REORDER`]))
    expect(commands.some(c => c.href.includes('#'))).toBe(false)
    expect(commands.map(c => c.href)).toContain(`${R}/supply-desk`)
    expect(new Set(commands.map(c => c.id)).size).toBe(commands.length)
    expect(commands.map(c => c.href)).toEqual(expect.arrayContaining([`${R}/purchase-orders?view=late`, `${R}/suppliers?view=new`]))
  })

  it('RE-8: every menu row is a live, rebuilt page (the old page is gone)', () => {
    for (const route of REPL_ROUTES) expect([route.id, route.live]).toEqual([route.id, true])
  })

  it('each page asks the right that its own read needs: Finance sees orders and suppliers without Replenishment', () => {
    expect(Object.fromEntries(REPL_ROUTES.map(r => [r.id, r.permission]))).toMatchObject({ suggestions: 'replenishment.view', purchaseOrders: 'po.view', suppliers: 'suppliers.view' })
  })

  it('menu links out of the area land on pages that exist', () => {
    const hrefs = [REPL_MENU_LINKS.sendToFba.href, ...REPL_MENU_LINKS.elsewhere.rows.map(r => r.href)]
    // Stock › Stockouts lands on Stock insights once K builds it (ST-12); today the old stockouts page answers.
    for (const href of hrefs.filter(h => !h.startsWith('/fulfillment/stock/insights'))) expect([href, pageOnDisk(href.split('?')[0])]).toEqual([href, true])
  })
})
