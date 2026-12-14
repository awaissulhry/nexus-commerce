/**
 * ISR v2 IN-1 — the Inbound route table (board I00): live ⇔ page on disk, menu rows and badges, crumbs as the boards
 * draw them, Cmd+K, and the frame switch that keeps the old page as it is during the build.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildAreaNavigation } from '../../_area/areaNav'
import {
  INBOUND_AREA, INBOUND_FRAMED, INBOUND_ROOT, INBOUND_ROUTES, inboundCommands, inboundCrumbTrail, inboundFramed, inboundTitle,
} from './inboundRoutes'

/** apps/web/src/app — this file sits in app/fulfillment/inbound/_lib. */
const APP = join(__dirname, '..', '..', '..')
const pageOnDisk = (path: string) => existsSync(join(APP, ...path.split('/').filter(Boolean), 'page.tsx'))
const I = INBOUND_ROOT

describe('Inbound route table', () => {
  it('a row is live exactly when its page is on disk', () => {
    for (const route of INBOUND_ROUTES) expect([route.id, pageOnDisk(route.path)]).toEqual([route.id, route.live])
  })

  it('keeps the I00 menu: 4 rows in order, one group with its name off the screen', () => {
    expect(INBOUND_ROUTES.map(r => r.label)).toEqual(['Arrivals', 'Receive', 'Quality check', 'Problems'])
    expect(INBOUND_AREA.groups.map(g => [g.label, g.hideLabel, g.crumb])).toEqual([['Inbound', true, false]])
    expect(INBOUND_AREA.subtitle).toBe('Goods coming in, counted and checked')
    for (const r of INBOUND_ROUTES) expect([r.id, r.path === I || r.path.startsWith(`${I}/`)]).toEqual([r.id, true])
  })

  it('badges on Arrivals, Quality check and Problems, blue as the board draws them', () => {
    expect(INBOUND_ROUTES.filter(r => r.count).map(r => [r.id, r.count, r.countTone])).toEqual([
      ['arrivals', 'arrivals', 'blue'], ['qc', 'qc', 'blue'], ['problems', 'problems', 'blue'],
    ])
  })

  it('the menu shows live rows only, with a count only above 0', () => {
    const rows = buildAreaNavigation(INBOUND_AREA, `${I}?stage=receiving`, undefined, { arrivals: 9, qc: 0 }).flatMap(g => g.items)
    expect(rows.map(r => r.label)).toEqual(INBOUND_ROUTES.filter(r => r.live).map(r => r.label))
    expect(rows.find(r => r.label === 'Arrivals')).toMatchObject({ active: true, badge: 9, badgeTone: 'blue' })
  })

  it('crumbs: "Fulfillment › Inbound" on Arrivals, the window and the old receive page add nothing', () => {
    expect(inboundCrumbTrail(I).map(c => c.label)).toEqual(['Fulfillment', 'Inbound'])
    expect(inboundCrumbTrail(`${I}?shipment=abc&tab=lines`).map(c => c.label)).toEqual(['Fulfillment', 'Inbound'])
    expect(inboundTitle(I)).toBe('Arrivals')
  })

  it('Cmd+K lists live rows only, ids unique; g q stays on Quality check (no clash with app-wide g a / g r / g p)', () => {
    const commands = inboundCommands()
    expect(commands.map(c => c.href)).toEqual(INBOUND_ROUTES.filter(r => r.live && r.palette).map(r => r.path))
    expect(new Set(commands.map(c => c.id)).size).toBe(commands.length)
    expect(INBOUND_ROUTES.flatMap(r => (r.palette?.chord ? [[r.id, r.palette.chord]] : []))).toEqual([['qc', 'g q']])
  })

  it('the frame wraps only rebuilt live rows; old pages keep their own header', () => {
    for (const route of INBOUND_ROUTES) expect([route.id, inboundFramed(route.path)]).toEqual([route.id, route.live && INBOUND_FRAMED.has(route.id)])
    expect(inboundFramed(`${I}/qc-queue`)).toBe(false)
    expect(inboundFramed(`${I}/abc/receive`)).toBe(false)
    for (const id of INBOUND_FRAMED) expect(INBOUND_ROUTES.find(r => r.id === id)?.live).toBe(true)
  })
})
