import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { getOrderSite } from './api'

/**
 * owr-s3-26 (found in the data pass on the look copy): the order page with "All sites" in the top bar opened the teams window with
 * "The teams could not be read." — the board is one site's (GET /production/teams/board?siteId= needs it). The window now reads the
 * board for the ORDER's site: its work orders' site, else its lines'.
 */
const apiAnswering = (answer: unknown, asked: string[] = []): ApiClient =>
  ({ get: (path: string, options?: { schema?: { parse: (value: unknown) => unknown } }) => (asked.push(path), Promise.resolve(options?.schema ? options.schema.parse(answer) : answer)) }) as unknown as ApiClient

describe('owr-s3-26 — the teams window reads the board of the order\'s site', () => {
  it('the work orders\' site first, else a line\'s, else none', async () => {
    const asked: string[] = []
    await expect(getOrderSite(apiAnswering({ order: { chain: { workOrders: [{ siteId: 'a1' }] }, lines: [{ siteId: 'b1' }] } }, asked), 'o 1')).resolves.toBe('a1')
    expect(asked).toEqual(['/sales/orders/o%201'])
    await expect(getOrderSite(apiAnswering({ order: { chain: { workOrders: [] }, lines: [{ siteId: null }, { siteId: 'b1' }] } }), 'o')).resolves.toBe('b1')
    await expect(getOrderSite(apiAnswering({ order: { lines: [{ siteId: null }] } }), 'o')).resolves.toBeNull()
  })
  it('the window asks the order\'s site only when the page holds no board and the top bar no site', () => {
    const hook = readFileSync(new URL('./use-give.ts', import.meta.url), 'utf8')
    expect(hook).toContain('(latest.current.siteId ? Promise.resolve(latest.current.siteId) : getOrderSite(api, orderId))')
    // owr-b-44 moved this pin with its code: the board the page holds also clears the "no site" line.
    expect(hook).toContain('if (given) setState((current) => ({ ...current, board: given, boardFailed: false, noSite: false }))')
  })
})
