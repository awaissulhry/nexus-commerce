/** Outbound v2 cross links (P1 §2f): every target is a page on disk, with the board's words. */
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { CROSS_LINKS, crossLinkHref, type CrossLinkId } from './outboundLinks'

const APP = join(__dirname, '..', '..', '..')

/** The page a workspace-free address lands on; a dynamic segment `[x]` stands for any value. */
function pageExists(address: string): boolean {
  const parts = address.split(/[?#]/)[0].split('/').filter(Boolean)
  let dir = APP
  for (const part of parts) {
    const exact = join(dir, part)
    if (existsSync(exact)) { dir = exact; continue }
    const dyn = ['[id]'].map(d => join(dir, d)).find(existsSync)
    if (!dyn) return false
    dir = dyn
  }
  return existsSync(join(dir, 'page.tsx'))
}

describe('outbound cross links', () => {
  it('every target is a page on disk', () => {
    for (const id of Object.keys(CROSS_LINKS) as CrossLinkId[]) {
      const href = crossLinkHref(id, 'sample-1')
      expect([id, href, pageExists(href)]).toEqual([id, href, true])
    }
    expect(pageExists('/fulfillment/no-such-page')).toBe(false)
  })

  it('lands where the boards point', () => {
    expect(crossLinkHref('stockHolds')).toBe('/fulfillment/stock/reservations')
    expect(crossLinkHref('stockProduct', 'GALE-JKT M/BLK')).toBe('/fulfillment/stock?search=GALE-JKT%20M%2FBLK')
    expect(crossLinkHref('stockFba')).toBe('/fulfillment/stock/fba-pan-eu')
    expect(crossLinkHref('replenishFba')).toBe('/fulfillment/replenishment')
    expect(crossLinkHref('order', 'o1')).toBe('/orders/o1')
    expect(crossLinkHref('returns')).toBe('/fulfillment/returns')
    expect(crossLinkHref('returns', 'r1')).toBe('/fulfillment/returns?id=r1')
    expect(crossLinkHref('ordersTrash')).toBe('/orders?showDeleted=true')
  })

  it('outside links say they open in Nexus', () => {
    for (const link of Object.values(CROSS_LINKS)) {
      if (link.board === 'outside (R-9)') expect(link.words).toMatch(/^Opens .+ in Nexus$/)
    }
  })
})
