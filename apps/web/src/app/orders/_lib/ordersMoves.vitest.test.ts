/** Every old address of Orders, Customers and the old start page leads to a page that exists, and shows the same rows there. */
import { afterAll, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ORDERS_AREA, ordersCommands } from './ordersRoutes'
import { TODAY_AREA, todayCommands } from '../../_today/todayRoutes'

interface Move { source: string; destination: string; has?: Array<{ type: string; key: string; value?: string }>; permanent?: boolean }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ORDERS_MOVES } = require('./ordersMoves.cjs') as { ORDERS_MOVES: Move[] }
const APP = join(__dirname, '..', '..'), WEB = join(APP, '..', '..')
const page = (address: string) => existsSync(join(APP, ...address.split(/[?#]/)[0].split('/').filter(Boolean), 'page.tsx'))
const configured = async (workspaces: boolean): Promise<Move[]> => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', workspaces ? '1' : '0'); /* eslint-disable-next-line @typescript-eslint/no-require-imports */ return (require(join(WEB, 'next.config.js')) as { redirects(): Promise<Move[]> }).redirects() }
afterAll(() => vi.unstubAllEnvs())

it('an old address leads to a page that is there; its own page is gone', () => {
  for (const { destination } of ORDERS_MOVES) expect([destination, page(destination)]).toEqual([destination, true])
  for (const source of ['/customers', '/customers/risk-queue', '/customers/analytics', '/dashboard', '/dashboard/overview', '/command-matrix']) expect([source, page(source)]).toEqual([source, false])
  expect([existsSync(join(APP, 'orders', '[id]')), existsSync(join(APP, 'customers', '[id]'))]).toEqual([false, false])
  // The groups for campaigns stay.
  expect(page('/customers/segments')).toBe(true)
})
it('next.config.js holds each one, plain and under a business; Today is `/w/<business>`', async () => {
  const plain = await configured(false), business = await configured(true)
  for (const move of ORDERS_MOVES) {
    expect(plain).toContainEqual({ ...move, permanent: true })
    expect(business).toContainEqual({ ...move, source: `/w/:workspaceId${move.source}`, destination: `/w/:workspaceId${move.destination === '/' ? '' : move.destination}`, permanent: true })
  }
  const sources = new Set(plain.map((r) => r.source))
  for (const { destination } of ORDERS_MOVES) expect([destination, sources.has(destination.split('?')[0]) && destination !== '/']).toEqual([destination, false])
})
it('one order is never read as "All orders" or "Buyers", nor one buyer as the groups', () => {
  const pattern = (source: string) => new RegExp(`^${source.replace(/:id/g, '')}$`)
  const order = ORDERS_MOVES.find((m) => m.destination === '/orders/all?order=:id')!, buyer = ORDERS_MOVES.find((m) => m.destination === '/orders/buyers?buyer=:id')!
  expect(['/orders/cmy1', '/orders/all', '/orders/buyers', '/orders/allday', '/orders'].map((a) => pattern(order.source).test(a))).toEqual([true, false, false, true, false])
  expect(['/customers/cust_1', '/customers/segments', '/customers/risk-queue', '/customers'].map((a) => pattern(buyer.source).test(a))).toEqual([true, false, false, false])
})
it('every page and every door of Orders and Today stands on disk, and has a command', () => {
  const links = [...ORDERS_AREA.menuExtras!, ...TODAY_AREA.menuExtras!].flatMap((x) => x.links ?? [])
  for (const { href } of [...links, ...ORDERS_AREA.routes.map((r) => ({ href: r.path })), { href: '/' }]) expect([href, page(href)]).toEqual([href, true])
  for (const route of ORDERS_AREA.routes) expect(ordersCommands().some((c) => c.href === route.path)).toBe(true)
  expect(ordersCommands().find((c) => c.href === '/orders')!.chord).toBe('g o')
  expect(todayCommands().map((c) => c.href)).toEqual(['/'])
})
