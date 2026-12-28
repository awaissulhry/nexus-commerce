/** Every old address of Insights leads to a page that exists, its old folder is gone, and next.config.js holds it plain and with the business prefix. */
import { afterAll, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { INSIGHTS_AREA, insightsCommands } from './insightsRoutes'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { INSIGHTS_MOVES } = require('./insightsMoves.cjs') as { INSIGHTS_MOVES: Array<{ source: string; destination: string }> }
const APP = join(__dirname, '..', '..'), WEB = join(APP, '..', '..')
const page = (address: string) => existsSync(join(APP, ...address.split(/[?#]/)[0].split('/').filter(Boolean).map((seg) => (seg.startsWith(':') ? `[${seg.slice(1)}]` : seg)), 'page.tsx'))
interface Redirect { source: string; destination: string; permanent?: boolean }
const configured = async (workspaces: boolean): Promise<Redirect[]> => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0'); /* eslint-disable-next-line @typescript-eslint/no-require-imports */ return (require(join(WEB, 'next.config.js')) as { redirects(): Promise<Redirect[]> }).redirects() }
afterAll(() => vi.unstubAllEnvs())

it('an old address leads to a page that is there; its own page is gone', () => {
  // The start page of the ads is not ours: its folder has its own way in.
  for (const move of INSIGHTS_MOVES.filter((m) => m.destination !== '/marketing/ads')) expect([move.destination, page(move.destination)]).toEqual([move.destination, true])
  for (const move of INSIGHTS_MOVES) expect([move.source, page(move.source)]).toEqual([move.source, false])
})
it('next.config.js holds each one, plain and under a business; none leads to another redirect', async () => {
  const plain = await configured(false), business = await configured(true)
  for (const { source, destination } of INSIGHTS_MOVES) { expect(plain).toContainEqual({ source, destination, permanent: true }); expect(business).toContainEqual({ source: `/w/:workspaceId${source}`, destination: `/w/:workspaceId${destination}`, permanent: true }) }
  const sources = new Set(plain.map((r) => r.source))
  for (const { destination } of INSIGHTS_MOVES.filter((m) => m.destination !== '/marketing/ads')) expect([destination, sources.has(destination.split('?')[0])]).toEqual([destination, false])
})
it('the four tabs stand on disk, each has a command, and money pages need the right for money', () => {
  expect(INSIGHTS_AREA.routes.map((r) => [r.label, r.permission])).toEqual([['Overview', 'insights.view'], ['Sales', 'insights.view'], ['Profit', 'financials.view'], ['Tax', 'financials.view']])
  for (const r of INSIGHTS_AREA.routes) expect([r.path, page(r.path)]).toEqual([r.path, true])
  const commands = insightsCommands()
  for (const r of INSIGHTS_AREA.routes) expect(commands.some((c) => c.href === r.path)).toBe(true)
})
it('every door in the menu leads to a page', () => {
  for (const link of INSIGHTS_AREA.menuExtras!.flatMap((x) => x.links ?? []).filter((l) => l.href !== '/marketing/ads')) expect([link.href, page(link.href)]).toEqual([link.href, true])
})
