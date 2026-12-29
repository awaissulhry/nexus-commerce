/**
 * The shared area menu (ISR v2 W0-2, lifted from Outbound v2 plan U1), read on the Outbound table: the panel the heading
 * button opens and the crumbs of every page. Business addresses on, as in production: the panel's links keep `/w/<id>`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { WorkspaceNavItem } from '@/design-system/patterns/WorkspaceSubheader'

let nav: typeof import('./areaNav')
let model: typeof import('../outbound/_lib/outboundRoutes')
beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1')
  vi.resetModules()
  nav = await import('./areaNav')
  model = await import('../outbound/_lib/outboundRoutes')
})
const build = (address: string, has?: (p: string) => boolean, counts?: Record<string, number>) =>
  nav.buildAreaNavigation(model.OUTBOUND_AREA, address, has, counts)
afterAll(() => vi.unstubAllEnvs())

const W = '/w/business_a'
const O = '/fulfillment/outbound'
const rows = (address: string, has?: (p: string) => boolean): WorkspaceNavItem[] =>
  build(address, has).flatMap(group => group.items)
const active = (address: string) => rows(address).filter(item => item.active).map(item => item.label)

describe('outbound navigation — the panel', () => {
  it('draws only the pages that exist today, in order, each with an icon', () => {
    const groups = build(`${W}${O}`)
    expect(groups.map(g => [g.id, g.label, !!g.hideLabel])).toEqual([
      ['work', 'Outbound', true], ['amazon', 'Amazon ships', false], ['insights', 'Insights', true], ['settings', 'Settings', false],
    ])
    expect(groups.map(g => g.items.map(i => i.label))).toEqual([
      ['Ship queue', 'Pick lists', 'Pack', 'Shipments', 'End of day', 'Tracking to channels'], ['FBA', 'FNSKU labels', 'MCF orders', 'Removals'], ['Analytics'], ['Shipping rules', 'Carriers', 'Warehouse routing'],
    ])
    expect(groups.flatMap(g => g.items).every(i => i.icon != null)).toBe(true)
  })

  it('keeps the business in native links', () => {
    const r = rows(`${W}${O}/analytics`)
    expect(r.map(i => i.href)).toEqual([
      `${W}${O}`, `${W}${O}/pick-list`, `${W}${O}/pack`, `${W}${O}/shipments`, `${W}${O}/end-of-day`, `${W}${O}/tracking`, `${W}${O}/fba`, `${W}${O}/fba/labels`, `${W}${O}/mcf`, `${W}${O}/removals`, `${W}${O}/analytics`, `${W}${O}/rules`, `${W}${O}/carriers`, `${W}${O}/routing`,
    ])
  })

  it('without a business in the address, the links stay plain', () => {
    expect(rows(`${O}/fba`).find(i => i.label === 'FBA')?.href).toBe(`${O}/fba`)
  })

  it('marks exactly one row as the page', () => {
    expect(active(`${W}${O}`)).toEqual(['Ship queue'])
    expect(active(`${W}${O}?tab=pending&urgency=late`)).toEqual(['Ship queue'])
    expect(active(`${W}${O}?drawer=o1`)).toEqual(['Ship queue'])
    expect(active(`${W}${O}?tab=waiting&urgency=overdue`)).toEqual(['Ship queue'])
    expect(active(`${W}${O}/shipments`)).toEqual(['Shipments'])
    expect(active(`${W}${O}/shipments?search=x&drawer=o1`)).toEqual(['Shipments'])
    expect(active(`${W}${O}/pack`)).toEqual(['Pack'])
    expect(active(`${W}${O}/pack/s1`)).toEqual(['Pack'])
    expect(active(`${W}${O}/pick-list`)).toEqual(['Pick lists'])
    expect(active(`${W}${O}/fba?view=open`)).toEqual(['FBA'])
    expect(active(`${W}${O}/mcf?tab=all&order=o1`)).toEqual(['MCF orders'])
    expect(active(`${W}${O}/fba/labels?plan=pl1`)).toEqual(['FNSKU labels'])
    expect(active(`${W}${O}/fba?view=skus&band=high`)).toEqual(['FBA'])
    expect(active(`${W}${O}/analytics?days=30`)).toEqual(['Analytics'])
    expect(active(`${W}${O}/rules/`)).toEqual(['Shipping rules'])
    expect(active(`${W}${O}/carriers?carrier=SENDCLOUD&tab=pickups`)).toEqual(['Carriers'])
    expect(active(`${W}${O}/routing?tab=log&order=o1`)).toEqual(['Warehouse routing'])
    // A look-alike address and an address outside the rows claim none.
    expect(active(`${W}${O}x`)).toEqual([])
    expect(active(`${W}${O}/unknown`)).toEqual([])
  })

  it('drops a row the person may not open (the API read rule), and a group left empty', () => {
    // MCF orders reads with inventory.view: without it, inbound.manage and fnsku.generate, Amazon ships is empty and goes.
    const noAmazon = (p: string) => p !== 'inbound.manage' && p !== 'fnsku.generate' && p !== 'inventory.view'
    const groups = build(`${W}${O}`, noAmazon)
    expect(groups.map(g => g.id)).toEqual(['work', 'insights', 'settings'])
    // FNSKU labels needs its own permission, not FBA inbound's: it stays without inbound.manage.
    expect(rows(`${W}${O}`, (p: string) => p !== 'inbound.manage').filter(i => i.href.includes('/fba')).map(i => i.label)).toEqual(['FNSKU labels'])

    const inventoryOnly = (p: string) => p === 'pages.fulfillment' || p === 'inventory.view'
    expect(rows(`${W}${O}`, inventoryOnly).map(i => i.label)).toEqual(['Pick lists', 'MCF orders', 'Shipping rules'])

    const outboundOnly = (p: string) => p === 'pages.fulfillment' || p === 'outbound.manage'
    expect(rows(`${W}${O}`, outboundOnly).map(i => i.label)).toEqual(['Ship queue', 'Pack', 'Shipments', 'End of day', 'Tracking to channels', 'Analytics'])
  })

  it("shows a row's count only above 0, in the row's tone", () => {
    const groups = build(`${W}${O}`, undefined, { shipQueue: 12, labelToBuy: 0 })
    const byLabel = Object.fromEntries(groups.flatMap(g => g.items).map(i => [i.label, [i.badge, i.badgeTone]]))
    expect(byLabel['Ship queue']).toEqual([12, 'blue'])
    expect(byLabel.Shipments).toEqual([undefined, undefined])
    expect(byLabel.Analytics).toEqual([undefined, undefined])
  })

  it('no row says "Later": every page of the panel does what it shows (Removals was the last one)', () => {
    const items = build(`${W}${O}`).flatMap(g => g.items)
    expect(items.map(i => i.label)).toContain('Removals')
    expect(items.filter(i => i.badge === 'Later').map(i => i.label)).toEqual([])
  })

  it('needs the Fulfillment page permission for every row', () => {
    const allButPage = (p: string) => p !== 'pages.fulfillment'
    expect(build(`${W}${O}`, allButPage)).toEqual([])
  })

  it('every row names the permission the API checks for its read', () => {
    const perms = Object.fromEntries(nav.areaNavModel(model.OUTBOUND_AREA).groups.flatMap(g => g.items).map(i => [i.label, i.permission]))
    expect(perms).toEqual({
      'Ship queue': 'outbound.manage',
      'Pick lists': 'inventory.view',
      Pack: 'outbound.manage',
      Shipments: 'outbound.manage',
      'End of day': 'outbound.manage',
      'Tracking to channels': 'outbound.manage',
      FBA: 'inbound.manage',
      'FNSKU labels': 'fnsku.generate',
      'MCF orders': 'inventory.view',
      Removals: 'inbound.manage',
      Analytics: 'outbound.manage',
      'Shipping rules': 'inventory.view',
      Carriers: 'carriers.manage',
      'Warehouse routing': 'carriers.manage',
    })
  })
})

describe('outbound navigation — crumbs and titles', () => {
  const trail = (address: string) => model.outboundCrumbTrail(address).map(c => `${c.label}${c.current ? '*' : ''}`)

  it('the boards\' trails: the Ship queue is the area home; Amazon and Settings rows carry their group', () => {
    expect(trail(O)).toEqual(['Fulfillment', 'Outbound*'])
    expect(trail(`${O}/shipments`)).toEqual(['Fulfillment', 'Outbound', 'Shipments*'])
    expect(trail(`${O}?tab=held`)).toEqual(['Fulfillment', 'Outbound*'])
    expect(trail(`${O}/fba`)).toEqual(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA*'])
    expect(trail(`${O}/rules`)).toEqual(['Fulfillment', 'Outbound', 'Settings', 'Shipping rules*'])
    expect(trail(`${O}/fba?view=proposals`)).toEqual(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA*'])
  })

  it('the FBA automation has no row or crumbs of its own: its views live in the FBA home (P2 §A1)', () => {
    expect(trail(`${O}/fba?view=runs`)).toEqual(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA*'])
    expect(trail(`${O}/fba?view=rules&rule=settings`)).toEqual(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA*'])
  })

  it('the pack station ends on Pack (a link) and its parcel', () => {
    const crumbs = model.outboundCrumbTrail(`${O}/pack/s1`)
    expect(crumbs.map(c => [c.label, c.href, c.current])).toEqual([
      ['Fulfillment', O, false], ['Outbound', O, false], ['Pack', `${O}/pack`, false], ['Parcel', `${O}/pack/s1`, true],
    ])
  })

  it('an address no row claims ends on Outbound', () => {
    expect(trail(`${O}/unknown`)).toEqual(['Fulfillment', 'Outbound'])
  })

  it('a page that names no title shows its row', () => {
    expect(model.outboundTitle(O)).toBe('Ship queue')
    expect(model.outboundTitle(`${O}/shipments`)).toBe('Shipments')
    expect(model.outboundTitle(`${O}/pick-list`)).toBe('Pick lists')
    expect(model.outboundTitle(`${O}/pack/s1`)).toBe('Parcel')
    expect(model.outboundTitle(`${O}/unknown`)).toBe('Outbound')
  })
})

describe('area menu counts', () => {
  it('a row shows its count only above 0; an unknown count shows nothing', () => {
    expect(nav.countBadge({ shipQueue: 12 }, 'shipQueue')).toBe(12)
    expect(nav.countBadge({ shipQueue: 0 }, 'shipQueue')).toBeUndefined()
    expect(nav.countBadge({}, 'labelToBuy')).toBeUndefined()
    expect(nav.countBadge({ shipQueue: 3 }, undefined)).toBeUndefined()
  })
})
