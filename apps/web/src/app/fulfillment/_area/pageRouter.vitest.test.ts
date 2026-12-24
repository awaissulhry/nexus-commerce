import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { samePage } from './pageRouter'

describe('a press that changes only the query stays in the browser', () => {
  it('the same page with another query is that address', () => {
    expect(samePage('/fulfillment/inbound', '/fulfillment/inbound?shipment=s1&tab=costs', null)).toBe('/fulfillment/inbound?shipment=s1&tab=costs')
    expect(samePage('/fulfillment/inbound', '/fulfillment/inbound', null)).toBe('/fulfillment/inbound')
  })
  it('another page goes through the router', () => {
    expect(samePage('/fulfillment/inbound', '/fulfillment/inbound/receive?line=1', null)).toBeNull()
    expect(samePage('/fulfillment/stock', 'https://example.test/fulfillment/stock', null)).toBeNull()
  })
  it('every Fulfillment screen that rewrites its own query uses it (a plain router asks the server for the page again)', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const screens = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/test|^returns|^replenishment|^_area\/pageRouter/.test(f))
      .filter((f) => /router\.(replace|push)\([^\n]*scroll: false/.test(readFileSync(`${root}/${f}`, 'utf8')))
    expect(screens.length).toBeGreaterThan(15)
    expect(screens.filter((f) => !readFileSync(`${root}/${f}`, 'utf8').includes('usePageRouter'))).toEqual([])
  })
})
