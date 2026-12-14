/**
 * Outbound v2 cross-page links (P1 §2f, R5 §2, board O99Links): every target of the ONE map is a page on disk, every O99
 * row has a live address, and no Outbound file writes a cross-page address, a `#` link or a canvas URL by hand.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseCarrierParams } from '../carriers/_carriers/carrierWindowModel'
import { CARRIER_METRICS_HREF, CROSS_LINKS, crossLinkHref, O99_LINKS, orderOutboundHref, returnsSearchHref, stageWhere, STAGE_WHERE, type CrossLinkId, type OutboundStage } from './outboundLinks'
import { parseShipParams } from '../shipments/_ship/shipmentsModel'
import { parseTrackingParams } from '../tracking/_tracking/trackingModel'
import { parseMcfTab } from '../mcf/_mcf/mcfModel'

const APP = join(__dirname, '..', '..', '..')
const OUTBOUND = join(__dirname, '..')

/** The page a workspace-free address lands on; a dynamic folder `[x]` stands for any one segment. */
function pageExists(address: string): boolean {
  const parts = address.split(/[?#]/)[0].split('/').filter(Boolean)
  let dir = APP
  for (const part of parts) {
    const exact = join(dir, part)
    if (existsSync(exact) && statSync(exact).isDirectory()) { dir = exact; continue }
    const dyn = readdirSync(dir).find(name => /^\[[^.\]]+\]$/.test(name))
    if (!dyn) return false
    dir = join(dir, dyn)
  }
  return existsSync(join(dir, 'page.tsx'))
}

describe('crossPageLinks: the one map', () => {
  it('every target is a page on disk (and a missing page is caught)', () => {
    for (const id of Object.keys(CROSS_LINKS) as CrossLinkId[]) {
      const href = crossLinkHref(id, 'sample-1')
      expect([id, href, pageExists(href)]).toEqual([id, href, true])
    }
    // Positive control: the check can fail.
    expect(pageExists('/fulfillment/no-such-page')).toBe(false)
    expect(pageExists('/fulfillment/outbound/no-such-page')).toBe(false)
    expect(pageExists('/fulfillment/outbound/pack/sample-1')).toBe(true)
  })

  it('lands where the boards point', () => {
    expect(crossLinkHref('stockHolds')).toBe('/fulfillment/stock/reservations')
    expect(crossLinkHref('stockProduct', 'GALE-JKT M/BLK')).toBe('/fulfillment/stock?search=GALE-JKT%20M%2FBLK')
    expect(crossLinkHref('stockFba')).toBe('/fulfillment/stock/fba-pan-eu')
    expect(crossLinkHref('replenishFba')).toBe('/fulfillment/replenishment')
    expect(crossLinkHref('order', 'o1')).toBe('/orders/o1')
    expect(crossLinkHref('product', 'p 1')).toBe('/products/p%201')
    expect(crossLinkHref('returns')).toBe('/fulfillment/returns')
    // One return or order: the Returns page's own search (it reads no `?id=`).
    expect(returnsSearchHref('RMA 1/2')).toBe('/fulfillment/returns?q=RMA%201%2F2')
    expect(returnsSearchHref(null)).toBe('/fulfillment/returns')
    expect(crossLinkHref('ordersTrash')).toBe('/orders?showDeleted=true')
  })

  it('outside links say they open in Nexus', () => {
    for (const link of Object.values(CROSS_LINKS)) {
      if (link.board === 'outside (R-9)') expect(link.words).toMatch(/^Opens .+ in Nexus$/)
    }
  })
})

describe('crossPageLinks: board O99Links', () => {
  it('has the board’s 28 rows, each at a live page, none a `#` or a canvas URL', () => {
    expect(O99_LINKS).toHaveLength(28)
    for (const row of O99_LINKS) {
      expect([row.to, row.href, pageExists(row.href)]).toEqual([row.to, row.href, true])
      expect(row.href).toMatch(/^\/[a-z]/)
      expect(row.href).not.toMatch(/#|claude\.ai|\.dc\.html/)
    }
  })

  it('the canvas and Nexus rows use the map', () => {
    const map = new Set(Object.keys(CROSS_LINKS).map(id => crossLinkHref(id as CrossLinkId, 'sample-1')))
    for (const row of O99_LINKS.filter(r => r.kind === 'nexus')) expect([row.to, map.has(row.href)]).toEqual([row.to, true])
    expect(O99_LINKS.find(r => r.to === 'Stock · S05Holds')?.href).toBe(crossLinkHref('stockHolds'))
    expect(O99_LINKS.find(r => r.to === 'Stock · S09AmazonFba')?.href).toBe(crossLinkHref('stockFba'))
    expect(O99_LINKS.find(r => r.to === 'Replenishment · R08FbaSend')?.href).toBe(crossLinkHref('replenishFba'))
  })

  it('O31c: Analytics › "Settings › Carriers › Metrics" opens one carrier on its Metrics tab, never the carriers list', () => {
    expect(CARRIER_METRICS_HREF).toBe('/fulfillment/outbound/carriers?carrier=SENDCLOUD&tab=metrics')
    expect(O99_LINKS.find(r => r.to === 'O31cCarrierMetrics')?.href).toBe(CARRIER_METRICS_HREF)
    // The carriers page reads the address as that carrier's window on Metrics (a tab it does not have would be Connect).
    expect(parseCarrierParams(CARRIER_METRICS_HREF.split('?')[1]!)).toEqual({ carrier: 'SENDCLOUD', tab: 'metrics' })
  })
})

describe('Open in Outbound: each order stage opens its own page (O33 / O35, O99 O07 O18 O19c O23 O24 O27)', () => {
  const o = { id: 'ord 1', no: '402-88/1' }
  const at = (stage: OutboundStage) => orderOutboundHref(o, stage)!
  const query = (href: string) => href.split('?')[1] ?? ''

  it('lands on the page and tab of the stage, searched for the order number, and the page reads it so', () => {
    const ship: Array<[OutboundStage, string]> = [
      ['labelToBuy', 'label_to_buy'], ['labelPrinted', 'label_printed'], ['inTransit', 'in_transit'], ['returned', 'exceptions'], ['exceptions', 'exceptions'], ['delivered', 'delivered'],
    ]
    for (const [stage, tab] of ship) {
      expect(at(stage).split('?')[0]).toBe('/fulfillment/outbound/shipments')
      expect(parseShipParams(query(at(stage)))).toMatchObject({ tab, q: o.no })
    }
    expect(at('trackingFailed').split('?')[0]).toBe('/fulfillment/outbound/tracking')
    expect(parseTrackingParams(query(at('trackingFailed')))).toMatchObject({ tab: 'failed', q: o.no })
    expect(parseTrackingParams(query(at('trackingMissing')))).toMatchObject({ tab: 'missing', q: o.no })
    expect(at('mcf')).toBe('/fulfillment/outbound/mcf?tab=all&order=ord+1')
    expect(parseMcfTab(query(at('mcf')))).toBe('all')
    expect(at('shipQueue')).toBe('/fulfillment/outbound?order=ord%201')
    for (const stage of Object.keys(STAGE_WHERE) as OutboundStage[]) if (stage !== 'amazon') expect([stage, pageExists(at(stage))]).toEqual([stage, true])
  })

  it('FBA has none; an unknown or missing stage (an older API) keeps the Ship queue popup', () => {
    expect(orderOutboundHref(o, 'amazon')).toBeNull()
    expect(orderOutboundHref(o, undefined)).toBe('/fulfillment/outbound?order=ord%201')
    expect(orderOutboundHref(o, 'something-new')).toBe('/fulfillment/outbound?order=ord%201')
    expect(stageWhere('trackingFailed')).toBe('Tracking failed')
    expect(stageWhere(null)).toBe('Ship queue')
  })

  it('the O99 rows of the five states are five different pages', () => {
    const rows = ['O07OrderOverview', 'O18LabelToBuy', 'O19cInTransit', 'O23TrackingFailed', 'O24TrackingMissing', 'O27McfOrders']
    const hrefs = rows.map((to) => O99_LINKS.find((r) => r.to === to)?.href)
    expect(new Set(hrefs).size).toBe(rows.length)
    expect(hrefs[1]).toMatch(/^\/fulfillment\/outbound\/shipments\?/)
    expect(hrefs[3]).toMatch(/^\/fulfillment\/outbound\/tracking\?tab=failed/)
    expect(hrefs[4]).toMatch(/^\/fulfillment\/outbound\/tracking\?tab=missing/)
    expect(hrefs[5]).toMatch(/^\/fulfillment\/outbound\/mcf\?/)
  })
})

/** Every source file under the Outbound area; tests, this map and the redirect table (old addresses) left out. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(tsx?|cjs)$/.test(name) && !/\.vitest\.test\.ts$/.test(name) && !/(outboundLinks\.ts|outboundMoves\.cjs)$/.test(name) ? [path] : []
  })
}

/**
 * A quoted page address of another area: '/orders/…', '/products/…', '/fulfillment/<not outbound>…'. API helpers name
 * some of the same paths without /api (`send('DELETE', '/orders/…')`), so a line that calls one is left out.
 */
const OTHER_PAGE = /['"`]\/(orders|products|fulfillment\/(?!outbound|shipments|carriers\/tracking|pick-list|pick-batches|warehouses))[^'"`]*['"`]?/
const API_CALL = /\b(fetch|api|call|post|send|readJson|sendCommand|get)\s*(<[^>]*>)?\(|\/api\/|notesPath|path:/

/** Code lines only: a line that is part of a comment is left out. */
function codeLines(text: string): string[] {
  return text.split('\n').filter(line => !/^\s*(\*|\/\/|\/\*)/.test(line))
}

describe('crossPageLinks: the Outbound files', () => {
  const files = sources(OUTBOUND).map(path => ({ path: relative(OUTBOUND, path), lines: codeLines(readFileSync(path, 'utf8')) }))

  it('no `#` link and no canvas URL', () => {
    const bad = files.flatMap(f => f.lines.filter(l => /href=["'{`]*#|href:\s*['"`]#|claude\.ai\/|\.dc\.html/.test(l)).map(l => `${f.path}: ${l.trim()}`))
    expect(bad).toEqual([])
  })

  it('no hand-written address of a page outside Outbound (the map builds them)', () => {
    const bad = files.flatMap(f => f.lines.filter(l => OTHER_PAGE.test(l) && !API_CALL.test(l)).map(l => `${f.path}: ${l.trim()}`))
    expect(bad).toEqual([])
  })

  it('the guard catches a hand-written cross-page link (positive control)', () => {
    expect(OTHER_PAGE.test('<Link href="/fulfillment/stock/reservations">')).toBe(true)
    expect(OTHER_PAGE.test('const ordersHref = `/orders/${id}`')).toBe(true)
    expect(OTHER_PAGE.test("outboundHref('carriers')")).toBe(false)
    expect(API_CALL.test("const r = await send('DELETE', `/orders/${id}/ship-to`)")).toBe(true)
  })
})
