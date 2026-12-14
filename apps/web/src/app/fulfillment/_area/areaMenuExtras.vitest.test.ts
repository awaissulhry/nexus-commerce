/**
 * ISR v2 W0-6 (lanes K + R NEED): what the shared area frame takes from an area table besides its rows — a row's menu
 * sub-line (S00), the groups after the area's own (R00: a link card, outside links), and the phone bottom bar (S00P).
 * Read on a small test area so it holds for every area. Business addresses on, as in production.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { FileText, Layers, LayoutList, Lock, Repeat, Users } from 'lucide-react'
import type { AreaDef } from './areaRoutes'

let nav: typeof import('./areaNav')
let shell: typeof import('./AreaShell')
beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1')
  vi.resetModules()
  nav = await import('./areaNav')
  shell = await import('./AreaShell')
})
afterAll(() => vi.unstubAllEnvs())

const S = '/fulfillment/stock'
const W = '/w/business_a'
const route = (id: string, path: string, extra: object = {}) => ({
  id, label: id[0].toUpperCase() + id.slice(1), path, group: 'work', icon: LayoutList, frame: 'page' as const,
  permission: 'inventory.view', live: true, ...extra,
})
const AREA: AreaDef = {
  key: 'test', root: S, title: 'Stock', subtitle: 'What we have',
  groups: [{ id: 'work', label: 'Stock', hideLabel: true, crumb: false }],
  routes: [
    route('overview', S, { exact: true, phoneTab: 'Stock' }),
    route('movements', `${S}/movements`),
    route('transfers', `${S}/transfers`, { icon: Repeat, phoneTab: 'Transfers', count: 'transfers' }),
    route('lots', `${S}/lots`, { icon: Layers, phoneTab: 'Lots' }),
    route('fba', `${S}/fba`, { icon: Lock, description: 'Read only' }),
    route('later', `${S}/later`, { live: false, phoneTab: 'Later' }),
  ],
  menuExtras: [
    { id: 'amazon', label: 'Amazon', card: { title: 'Send to FBA', words: 'Lives in Outbound.', action: 'Open Outbound › FBA', href: '/fulfillment/outbound/fba?view=skus' } },
    { id: 'elsewhere', label: 'Elsewhere in Nexus', links: [
      { label: 'Purchase orders', href: '/fulfillment/purchase-orders', icon: FileText },
      { label: 'Suppliers', href: '/fulfillment/suppliers', icon: Users },
      { label: 'Listings', href: '/listings' },
    ] },
  ],
}

describe('area menu — sub-lines and outside groups', () => {
  it('a row carries its description to the menu; others draw none', () => {
    const rows = nav.buildAreaNavigation(AREA, `${W}${S}`).flatMap(g => g.items)
    expect(rows.find(r => r.label === 'Fba')?.description).toBe('Read only')
    expect(rows.find(r => r.label === 'Movements')).not.toHaveProperty('description')
  })

  it('outside groups come after the area\'s own, with the business kept and never current', () => {
    const groups = nav.buildAreaNavigation(AREA, `${W}${S}/fulfillment`, undefined, {}, card => createElement('i', null, card.title))
    expect(groups.map(g => g.label)).toEqual(['Stock', 'Amazon', 'Elsewhere in Nexus'])
    const elsewhere = groups[2]
    expect(elsewhere.items.map(i => [i.label, i.href, i.active ?? false])).toEqual([
      ['Purchase orders', `${W}/fulfillment/purchase-orders`, false], ['Suppliers', `${W}/fulfillment/suppliers`, false],
      ['Listings', `${W}/listings`, false],
    ])
    expect(elsewhere.items.map(i => i.icon != null)).toEqual([true, true, false])
    expect(groups[1].items).toEqual([])
    expect(groups[1].content).toBeTruthy()
  })

  it('without a card renderer the card group (no links) is left out', () => {
    expect(nav.buildAreaNavigation(AREA, `${W}${S}`).map(g => g.label)).toEqual(['Stock', 'Elsewhere in Nexus'])
  })

  it('a link or card the person may not open is dropped', () => {
    const fulfillment = (p: string) => p === 'inventory.view' || p === 'pages.fulfillment'
    const kept = nav.buildAreaNavigation(AREA, `${W}${S}`, fulfillment, {}, () => 'card')
    // Listings needs pages.listings (nav-permissions): dropped; the fulfillment links and the card stay.
    expect(kept.map(g => [g.label, g.items.map(i => i.label), g.content ?? null])).toEqual([
      ['Stock', ['Overview', 'Movements', 'Transfers', 'Lots', 'Fba'], null],
      ['Amazon', [], 'card'],
      ['Elsewhere in Nexus', ['Purchase orders', 'Suppliers'], null],
    ])
    const listingsOnly = (p: string) => p === 'pages.listings'
    expect(nav.buildAreaNavigation(AREA, `${W}${S}`, listingsOnly, {}, () => 'card').map(g => [g.label, g.items.map(i => i.label)]))
      .toEqual([['Elsewhere in Nexus', ['Listings']]])
  })
})

describe('area phone bottom bar', () => {
  it('the live phoneTab rows in menu order, with their words, counts and exact home', () => {
    const phone = shell.areaPhoneNav(AREA)!
    const items = phone.areas[0].sections![0].items
    expect(items.map(i => [i.id, i.label, i.href, i.phone, i.exact ?? false, i.badge ?? null])).toEqual([
      ['overview', 'Stock', S, 'tab', true, null],
      ['transfers', 'Transfers', `${S}/transfers`, 'tab', false, 'transfers'],
      ['lots', 'Lots', `${S}/lots`, 'tab', false, null],
    ])
    expect(items.map(i => i.ariaLabel)).toEqual(['Overview', 'Transfers', 'Lots'])
  })

  it('no row with a phoneTab: no bar (Outbound today)', () => {
    expect(shell.areaPhoneNav({ ...AREA, routes: AREA.routes.map(r => ({ ...r, phoneTab: undefined })) })).toBeUndefined()
  })
})
