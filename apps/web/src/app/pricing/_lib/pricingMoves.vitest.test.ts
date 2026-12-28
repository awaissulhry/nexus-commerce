/** Every old address of Pricing leads to a page that exists, its old folder is gone, and next.config.js holds it plain and with the business prefix. */
import { afterAll, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { calendarCommands } from '../../marketing/calendar/_lib/calendarRoutes'
import { PRICING_AREA, pricingCommands } from './pricingRoutes'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING_MOVES } = require('./pricingMoves.cjs') as { PRICING_MOVES: Array<{ source: string; destination: string }> }
const APP = join(__dirname, '..', '..'), WEB = join(APP, '..', '..')
const page = (address: string) => existsSync(join(APP, ...address.split(/[?#]/)[0].split('/').filter(Boolean), 'page.tsx'))
interface Redirect { source: string; destination: string; permanent?: boolean }
const configured = async (workspaces: boolean): Promise<Redirect[]> => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0'); /* eslint-disable-next-line @typescript-eslint/no-require-imports */ return (require(join(WEB, 'next.config.js')) as { redirects(): Promise<Redirect[]> }).redirects() }
afterAll(() => vi.unstubAllEnvs())

it('an old address leads to a page that is there; its own page is gone', () => {
  for (const move of PRICING_MOVES) expect([move.source, page(move.source), page(move.destination)]).toEqual([move.source, false, true])
})
it('next.config.js holds each one, plain and under a business; none leads to another redirect', async () => {
  const plain = await configured(false), business = await configured(true), sources = new Set(plain.map((r) => r.source))
  for (const { source, destination } of PRICING_MOVES) {
    expect(plain).toContainEqual({ source, destination, permanent: true })
    expect(business).toContainEqual({ source: `/w/:workspaceId${source}`, destination: `/w/:workspaceId${destination}`, permanent: true })
    expect([destination, sources.has(destination.split('?')[0])]).toEqual([destination, false])
  }
})
it('the three tabs and the Calendar stand on disk, each with its command and its right', () => {
  expect(PRICING_AREA.routes.map((r) => [r.label, r.permission, page(r.path)])).toEqual([['Prices', 'pricing.view', true], ['Sales and offers', 'pricing.view', true], ['Auto-pricing', 'pricing.view', true]])
  for (const r of PRICING_AREA.routes) expect(pricingCommands().some((c) => c.href === r.path)).toBe(true)
  expect(calendarCommands().some((c) => c.href === '/marketing/calendar' && page(c.href))).toBe(true)
})
