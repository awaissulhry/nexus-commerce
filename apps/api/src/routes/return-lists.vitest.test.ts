/**
 * The numbers above the returns list, the list, the export and the deadlines (24 December 2026). What was wrong, each red
 * before the repair: a number counted other returns than the list it opens; Amazon's own returns filled "Awaiting
 * inspection" for ever; the export ignored the queue; the 14 days started at "Mark received" and a restocked return left
 * the deadline list although its buyer had no money; four readers of the deadline had three answers.
 *
 * Real SQL (PGlite, production schema) and the real routes. No channel is called.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, returnsApp, returnsShop } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
const { orderReport } = await import('../services/orders/order-report.service.js')
const { scanAndNotifyRefundDeadlines } = await import('../services/return-policies/deadline-tracker.service.js')

let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
const id: Record<string, string> = {}
const ago = (days: number) => new Date(Date.now() - days * 86_400_000)
const idsOf = async (query: string) => (await http.get(`/fulfillment/returns?pageSize=200&${query}`)).body.items.map((r: { id: string }) => r.id).sort()
const some = (...names: string[]) => names.map((name) => id[name]).sort()

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  const shopify = () => shop.order({ channel: 'SHOPIFY' })
  id.asked = await shop.ret(await shop.order(), { status: 'REQUESTED', receivedAt: null, createdAt: ago(1) })
  id.coming = await shop.ret(await shopify(), { status: 'IN_TRANSIT', receivedAt: null, createdAt: ago(3) })
  id.here = await shop.ret(await shopify(), { status: 'RECEIVED', receivedAt: ago(1), createdAt: ago(5) })
  id.graded = await shop.ret(await shopify(), { status: 'INSPECTING', receivedAt: ago(2), inspectedAt: ago(1), createdAt: ago(12), refundCents: 20000 })
  // Back in stock 20 days after the request, and the buyer has no money.
  id.stockNotPaid = await shop.ret(await shopify(), { status: 'RESTOCKED', receivedAt: ago(3), restockedAt: ago(2), createdAt: ago(20) })
  id.paidGoodsComing = await shop.ret(await shopify(), { status: 'REFUNDED', refundStatus: 'REFUNDED', authorizedAt: ago(9), receivedAt: null, createdAt: ago(10) })
  id.done = await shop.ret(await shopify(), { status: 'REFUNDED', refundStatus: 'REFUNDED', receivedAt: ago(30), restockedAt: ago(29), createdAt: ago(40) })
  id.failed = await shop.ret(await shopify(), { status: 'RECEIVED', refundStatus: 'CHANNEL_FAILED', receivedAt: ago(1), createdAt: ago(2) })
  id.rejected = await shop.ret(await shopify(), { status: 'REJECTED', receivedAt: null, createdAt: ago(50) })
  id.amazons = await shop.ret(await shop.order({ channel: 'AMAZON', fulfillmentMethod: 'FBA' }), { status: 'RECEIVED', isFbaReturn: true, marketplace: 'APJ6JRA9NG5V4', createdAt: ago(60), refundCents: 30000 })
  http = await returnsApp()
  app = http.app
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const QUEUES: Record<string, string> = {
  awaitingApproval: 'awaiting-approval', awaitingArrival: 'awaiting-arrival', awaitingInspection: 'awaiting-inspection', inspecting: 'inspecting', toRefund: 'to-refund',
  payOnChannel: 'pay-on-channel', refundUnknown: 'refund-unknown', refundFailed: 'refund-failed', highValue: 'high-value', refundOverdue: 'refund-late', refundApproaching: 'refund-soon',
}

describe('a number and the list it opens', () => {
  it('🔴 are the same returns for every queue, also with a channel and a search', async () => {
    for (const narrowed of ['', 'channel=SHOPIFY', 'q=TEST-SKU', 'channel=EBAY&q=Test%20Buyer']) {
      const { queues } = (await http.get(`/fulfillment/returns/command-center?${narrowed}`)).body
      for (const [name, queue] of Object.entries(QUEUES)) expect(await idsOf(`queue=${queue}&${narrowed}`), `${queue} ${narrowed}`).toHaveLength(queues[name])
    }
  })

  it('🔴 Amazon\'s own returns are in the list, never in a number', async () => {
    expect(await idsOf('')).toHaveLength(10)
    expect(await idsOf('queue=awaiting-inspection')).toEqual(some('here', 'failed'))
    expect(await idsOf('queue=high-value')).toEqual(some('graded'))
    expect(await idsOf('queue=awaiting-inspection&fbaOnly=true')).toEqual([])
    const { queues } = (await http.get('/fulfillment/returns/command-center')).body
    expect(queues.total).toBe(7)
    // asked, here, graded, stockNotPaid, failed: each once, though some are in two queues.
    expect(queues.needAction).toBe(5)
  })

  it('goods that still come after the money went are in "awaiting arrival"; goods in stock without money are in "to refund"', async () => {
    expect(await idsOf('queue=awaiting-arrival')).toEqual(some('coming', 'paidGoodsComing'))
    expect(await idsOf('queue=to-refund')).toEqual(some('graded', 'stockNotPaid'))
    expect(await idsOf('goods=in_stock&money=paid')).toEqual(some('done'))
  })

  it('🔴 the export holds the rows of the list, also with a queue; the amount has its currency', async () => {
    const { text } = await http.get('/fulfillment/returns/export.csv?queue=to-refund')
    const [head, ...lines] = text.trim().split('\n')
    expect(head).toMatch(/^RMA,Order ID,Channel Order ID,Channel,Marketplace,Status,Refund Status,Refund Amount,Currency,/)
    expect(head).toMatch(/Notes,Goods,Money,Due,Buyer Comment$/)
    expect(lines).toHaveLength(2)
  })
})

describe('the deadline', () => {
  it('🔴 starts on the day the buyer told us and runs until the money is paid, whatever the goods do', async () => {
    const list = (await http.get('/fulfillment/returns?pageSize=200')).body.items as Array<{ id: string; due: { at: string; state: string; code: string } | null }>
    const due = (name: string) => list.find((r) => r.id === id[name])!.due
    expect(due('stockNotPaid')).toMatchObject({ code: 'law_refund', state: 'late' })
    expect(due('graded')).toMatchObject({ code: 'law_refund', state: 'soon' })
    expect(Math.round((new Date(due('here')!.at).getTime() - Date.now()) / 86_400_000)).toBe(9)
    for (const name of ['done', 'paidGoodsComing', 'rejected', 'amazons']) expect(due(name), name).toBeNull()
  })

  it('🔴 list, command center, one return, notice and Claude\'s report give one answer', async () => {
    const late = await idsOf('queue=refund-late')
    const soon = await idsOf('queue=refund-soon')
    expect(late).toEqual(some('stockNotPaid'))
    const center = (await http.get('/fulfillment/returns/command-center')).body
    expect(center.deadlineSummary).toMatchObject({ overdue: late.length, approaching: soon.length, overduePreview: [{ id: id.stockNotPaid, daysOverdue: 6, due: { job: 'refund' } }] })
    const report = await inside(() => orderReport('refund-deadlines')) as { overdue: number; dueSoon: number; mostUrgent: Array<{ returnId: string; daysLeft: number; dueBy: string }> }
    expect(report).toMatchObject({ overdue: late.length, dueSoon: soon.length })
    const full = (await http.get(`/fulfillment/returns/${id.stockNotPaid}/full`)).body
    expect(full.policy.deadline).toMatchObject({ status: 'overdue', due: { at: report.mostUrgent[0].dueBy }, goodsArrivedAt: expect.any(String), daysUntilDeadline: report.mostUrgent[0].daysLeft })
    const scan = await inside(() => scanAndNotifyRefundDeadlines({ notifyUserId: 'test-person' }))
    expect(scan).toMatchObject({ overdue: late.length, approaching: soon.length, notificationsFired: late.length + soon.length })
    expect(await inside(() => shop.db.notification.findFirst({ where: { entityId: id.stockNotPaid } }))).toMatchObject({ severity: 'danger', title: expect.stringMatching(/^Refund late: TEST-RMA-/), href: `/fulfillment/returns?drawer=${id.stockNotPaid}` })
  })
})

it('one return: what the order paid, what went back, what is left; why an item stays out of stock', async () => {
  const { body } = await http.get(`/fulfillment/returns/${id.graded}/full`)
  expect(body).toMatchObject({ refundable: { paidCents: 10000, refundedCents: 0, leftCents: 10000, currencyCode: 'EUR' }, return: { goods: 'graded', money: 'open', items: [{ notForStock: null }] }, policy: { window: { inWindow: true } } })
})
