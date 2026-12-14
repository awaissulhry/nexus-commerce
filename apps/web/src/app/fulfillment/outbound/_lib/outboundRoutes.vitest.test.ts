/**
 * Outbound v2 route table (P1 §2b, §2h): the O-01 menu order, "live ⇔ the page is on disk", the boards' crumb trails,
 * and Cmd+K from live rows only.
 */
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  OUTBOUND_ROOT, OUTBOUND_ROUTES, findOutboundRoute, outboundCommands, outboundCrumbTrail, outboundFrame, outboundHref,
  outboundTitle,
} from './outboundRoutes'

const O = OUTBOUND_ROOT
/** apps/web/src/app — this file sits in app/fulfillment/outbound/_lib. */
const APP = join(__dirname, '..', '..', '..')
const pageOnDisk = (path: string) => existsSync(join(APP, ...path.split('/').filter(Boolean), 'page.tsx'))
const trail = (address: string, last?: string) => outboundCrumbTrail(address, last).map(c => `${c.label}${c.current ? '*' : ''}`)

describe('outbound routes — the table', () => {
  it('holds every O-01 row once, in menu order, by group', () => {
    expect(OUTBOUND_ROUTES.map(r => `${r.group}:${r.label}`)).toEqual([
      'work:Ship queue', 'work:Pick lists', 'work:Pack', 'work:Shipments', 'work:End of day', 'work:Tracking to channels',
      'amazon:FBA', 'amazon:FNSKU labels', 'amazon:MCF orders', 'amazon:Removals',
      'insights:Analytics',
      'settings:Shipping rules', 'settings:Carriers', 'settings:Warehouse routing',
    ])
    expect(new Set(OUTBOUND_ROUTES.map(r => r.id)).size).toBe(OUTBOUND_ROUTES.length)
    expect(new Set(OUTBOUND_ROUTES.map(r => r.path)).size).toBe(OUTBOUND_ROUTES.length)
  })

  it('a row is live exactly when its page is on disk', () => {
    for (const route of OUTBOUND_ROUTES) expect([route.id, pageOnDisk(route.path)]).toEqual([route.id, route.live])
  })

  it('a live page shows no "Later" unless its board holds it (Removals); the counts sit on their rows', () => {
    expect(OUTBOUND_ROUTES.filter(r => r.badge === 'later').map(r => r.id)).toEqual(['removals'])
    expect(OUTBOUND_ROUTES.filter(r => r.count).map(r => [r.id, r.count, r.countTone])).toEqual([
      ['shipQueue', 'shipQueue', 'blue'], ['shipments', 'labelToBuy', 'yellow'], ['tracking', 'trackingFailed', 'red'],
    ])
  })

  it('outboundHref keeps only the query parts with a value', () => {
    expect(outboundHref('shipQueue')).toBe(O)
    expect(outboundHref('shipments', { tab: 'label_to_buy', q: undefined, x: '' })).toBe(`${O}/shipments?tab=label_to_buy`)
    expect(outboundHref('routing', { tab: 'log' })).toBe(`${O}/routing?tab=log`)
  })

  it('the frame comes from the row, so the server draws the right one', () => {
    expect(outboundFrame(O)).toBe('sheet')
    expect(outboundFrame(`${O}/analytics?days=30`)).toBe('page')
    expect(outboundFrame(`${O}/fba?view=runs`)).toBe('sheet')
    expect(outboundFrame(`${O}/unknown`)).toBe('page')
  })
})

describe('outbound routes — which row an address belongs to', () => {
  const row = (address: string) => findOutboundRoute(address)?.id
  it('finds the longest live claim, query ignored', () => {
    expect(row(O)).toBe('shipQueue')
    expect(row(`${O}?tab=held&order=o1`)).toBe('shipQueue')
    expect(row(`${O}/shipments/`)).toBe('shipments')
    expect(row(`${O}/fba?view=open`)).toBe('fbaShipments')
    expect(row(`${O}x`)).toBeUndefined()
    expect(row(`${O}/unknown`)).toBeUndefined()
  })
  it('Pack home and its station belong to Pack', () => {
    expect(row(`${O}/pack/s1`)).toBe('pack')
    expect(row(`${O}/pack`)).toBe('pack')
  })
  it('End of day is its own row, a page in the work group', () => {
    expect(row(`${O}/end-of-day`)).toBe('endOfDay')
    expect(trail(`${O}/end-of-day`)).toEqual(['Fulfillment', 'Outbound', 'End of day*'])
    expect(outboundTitle(`${O}/end-of-day?order=o1`)).toBe('End of day')
  })
  it('FNSKU labels is its own row, under FBA in the crumbs', () => {
    expect(row(`${O}/fba/labels?plan=pl1`)).toBe('fnskuLabels')
    expect(trail(`${O}/fba/labels`)).toEqual(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA', 'FNSKU labels*'])
  })
})

describe('outbound routes — crumbs as the boards draw them', () => {
  it('the Ship queue is the area home: Fulfillment › Outbound', () => {
    expect(trail(O)).toEqual(['Fulfillment', 'Outbound*'])
    expect(trail(`${O}?tab=waiting`)).toEqual(['Fulfillment', 'Outbound*'])
  })
  it('work rows and Analytics: Fulfillment › Outbound › row (O11, O18, O29)', () => {
    expect(trail(`${O}/pick-list`)).toEqual(['Fulfillment', 'Outbound', 'Pick lists*'])
    expect(trail(`${O}/shipments?tab=in_transit`)).toEqual(['Fulfillment', 'Outbound', 'Shipments*'])
    expect(trail(`${O}/analytics`)).toEqual(['Fulfillment', 'Outbound', 'Analytics*'])
  })
  it('a view opened by its query names its own last crumb; the row links back (O13p "Pick lists › B-0912")', () => {
    expect(trail(`${O}/pick-list?batch=b1`, 'B-0912')).toEqual(['Fulfillment', 'Outbound', 'Pick lists', 'B-0912*'])
    const row = outboundCrumbTrail(`${O}/pick-list?batch=b1`, 'B-0912').find(c => c.label === 'Pick lists')
    expect(row).toMatchObject({ current: false, href: `${O}/pick-list` })
    expect(trail(O, 'B-0912')).toEqual(['Fulfillment', 'Outbound*'])
  })
  it('Amazon and Settings rows carry their group (O25, O30)', () => {
    expect(trail(`${O}/fba`)).toEqual(['Fulfillment', 'Outbound', 'Amazon ships', 'FBA*'])
    expect(trail(`${O}/rules`)).toEqual(['Fulfillment', 'Outbound', 'Settings', 'Shipping rules*'])
    const settings = outboundCrumbTrail(`${O}/rules`).find(c => c.label === 'Settings')
    expect(settings?.href).toBe(`${O}/rules`)
  })
  it('the pack station sits under Pack, and may name itself', () => {
    expect(outboundCrumbTrail(`${O}/pack/s1`).map(c => [c.label, c.href, c.current])).toEqual([
      ['Fulfillment', '/fulfillment', false], ['Outbound', O, false], ['Pack', `${O}/pack`, false], ['Parcel', `${O}/pack/s1`, true],
    ])
    expect(trail(`${O}/pack/s1`, '402-6630112-7781045')).toEqual(['Fulfillment', 'Outbound', 'Pack', '402-6630112-7781045*'])
  })
  it('an address no row claims ends on Outbound', () => {
    expect(trail(`${O}/unknown`)).toEqual(['Fulfillment', 'Outbound'])
  })
})

describe('outbound routes — titles and Cmd+K', () => {
  it('a page that names no title shows its row', () => {
    expect(outboundTitle(O)).toBe('Ship queue')
    expect(outboundTitle(`${O}/shipments`)).toBe('Shipments')
    expect(outboundTitle(`${O}/pick-list`)).toBe('Pick lists')
    expect(outboundTitle(`${O}/pack/s1`)).toBe('Parcel')
    expect(outboundTitle(`${O}/unknown`)).toBe('Outbound')
  })
  it('lists live rows only and keeps the chords people know', () => {
    const commands = outboundCommands()
    const live = OUTBOUND_ROUTES.filter(r => r.live && r.palette)
    // One per live row, plus the views of FBA the automation's words open (its menu row is gone, P2 §A1).
    expect(commands.map(c => c.href)).toEqual(live.flatMap(r => [r.path, ...(r.morePalette ?? []).map(m => `${r.path}?${new URLSearchParams(m.query)}`)]))
    expect(commands.filter(c => c.href.includes('/fba?view=')).map(c => c.href)).toEqual([`${O}/fba?view=proposals`, `${O}/fba?view=rules`, `${O}/fba?view=skus`, `${O}/fba?view=runs`])
    expect(commands.find(c => c.href === O)?.chord).toBe('g f')
    expect(commands.find(c => c.href === `${O}/pick-list`)?.chord).toBe('g k')
    expect(commands.some(c => c.href.endsWith('/end-of-day'))).toBe(true)
    expect(commands.some(c => c.href.endsWith('/routing'))).toBe(true)
    expect(commands.some(c => c.href.endsWith('/carriers'))).toBe(true)
    expect(new Set(commands.map(c => c.id)).size).toBe(commands.length)
  })
})
