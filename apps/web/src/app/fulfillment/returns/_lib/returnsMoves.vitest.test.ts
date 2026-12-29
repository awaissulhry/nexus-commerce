/** Every old address of Returns leads to a page that exists, shows the same rows there, and its own page is gone. */
import { afterAll, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { RETURNS_AREA, returnsCommands } from './returnsRoutes'
import { oldList, readState, writeState } from './allQuery'

interface Move { source: string; destination: string; has?: Array<{ type: string; key: string; value?: string }>; permanent?: boolean }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { RETURNS_MOVES } = require('./returnsMoves.cjs') as { RETURNS_MOVES: Move[] }
const APP = join(__dirname, '..', '..', '..'), WEB = join(APP, '..', '..')
const page = (address: string) => existsSync(join(APP, ...address.split(/[?#]/)[0].split('/').filter(Boolean), 'page.tsx'))
const configured = async (workspaces: boolean): Promise<Move[]> => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0'); /* eslint-disable-next-line @typescript-eslint/no-require-imports */ return (require(join(WEB, 'next.config.js')) as { redirects(): Promise<Move[]> }).redirects() }
afterAll(() => vi.unstubAllEnvs())

it('an old address leads to a page that is there; its own page is gone', () => {
  for (const { destination } of RETURNS_MOVES) expect([destination, page(destination)]).toEqual([destination, true])
  for (const old of ['analytics', 'automation', 'policies']) expect([old, page(`/fulfillment/returns/${old}`)]).toEqual([old, false])
  expect(existsSync(join(APP, 'fulfillment', 'returns', '[id]'))).toBe(false)
})
it('next.config.js holds each one, plain and under a business, and none leads in a circle', async () => {
  const plain = await configured(false), business = await configured(true)
  for (const move of RETURNS_MOVES) {
    expect(plain).toContainEqual({ ...move, permanent: true })
    expect(business).toContainEqual({ ...move, source: `/w/:workspaceId${move.source}`, destination: `/w/:workspaceId${move.destination}`, permanent: true })
  }
  const sources = new Set(RETURNS_MOVES.map((m) => m.source))
  for (const { destination } of RETURNS_MOVES) expect(sources.has(destination.split('?')[0])).toBe(false)
})
it('a link of the older list shows the same returns', () => {
  const read = (query: string) => writeState(readState(new URLSearchParams(query)))
  expect(read('q=RMA-26-0878')).toEqual({ search: 'RMA-26-0878' })
  expect(read('status=REFUNDED&channel=EBAY')).toEqual({ view: 'paid', channel: 'EBAY' })
  expect(read('queue=awaiting_receive')).toEqual({ view: 'open' })
  expect(read('tab=FBA')).toEqual({ ships: 'AMAZON' })
  expect(read('sortBy=createdAt&sortDir=asc')).toEqual({ sort: 'oldest' })
  expect(oldList(new URLSearchParams('view=open'))).toBeNull()
  // Its own words stay as they are, and a word that is none falls away.
  expect(read('view=size&reason=small&sort=clock&page=2')).toEqual({ view: 'size', reason: 'small', sort: 'clock', page: '2' })
  expect(read('view=nothing&sort=x&pageSize=7')).toEqual({})
})
it('every page and every door of Returns stands on disk, and has a command', () => {
  const links = RETURNS_AREA.menuExtras!.flatMap((x) => x.links ?? [])
  for (const { href } of [...links, ...RETURNS_AREA.routes.map((r) => ({ href: r.path }))]) expect([href, page(href)]).toEqual([href, true])
  for (const route of RETURNS_AREA.routes) expect(returnsCommands().some((c) => c.href === route.path)).toBe(true)
  expect(returnsCommands().find((c) => c.href === '/fulfillment/returns')!.chord).toBe('g t')
})
