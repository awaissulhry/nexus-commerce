/**
 * eBay gives at most 200 orders in one answer. Until 25 December 2026 the sync read one answer of its 7 days: a shop with more
 * orders lost the others without a word. Every page is read now; a later page that fails does not hold back the orders before it.
 */
import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ orders: 0, broken: null as number | null, asked: [] as string[] }))
vi.mock('../db.js', () => ({ default: {} }))
vi.mock('./outbound-api-call-log.service.js', () => ({ recordApiCall: (_what: unknown, work: () => unknown) => work() }))
vi.mock('./gateway/ebay.js', async (original) => ({ ...(await original<object>()), ebaySend: async (_account: string, url: string) => {
  h.asked.push(url)
  const offset = Number(new URL(url).searchParams.get('offset') ?? 0)
  if (offset === h.broken) return new Response('busy', { status: 500 })
  return Response.json({ orders: Array.from({ length: Math.min(200, Math.max(0, h.orders - offset)) }, (_, i) => ({ orderId: `E-${offset + i}` })) })
} }))
const { EbayOrdersService } = await import('./ebay-orders.service.js') as any

const read = () => new EbayOrdersService().fetchEbayOrders('token', 7, 'acc') as Promise<Array<{ orderId: string }>>
beforeEach(() => { Object.assign(h, { orders: 0, broken: null, asked: [] }) })

it.each([[0, 1], [199, 1], [200, 2], [450, 3]])('🔴 %i orders in 7 days: all of them, in %i answers', async (orders, answers) => {
  h.orders = orders
  expect([new Set((await read()).map((o) => o.orderId)).size, h.asked.length]).toEqual([orders, answers])
})
it('a later page fails: the orders before it are kept; the first page fails: the run fails', async () => {
  Object.assign(h, { orders: 450, broken: 200 })
  expect(await read()).toHaveLength(200)
  h.broken = 0
  await expect(read()).rejects.toThrow('eBay API error 500')
})
