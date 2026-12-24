import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type OfficeWorld } from '../orders/testing/office-world'

/**
 * A sent order that the office answered with a quote names the order made from that quote (orders/make.ts nameOrderOnRequests): once, only an order of
 * that very quote, and nothing else of it changes. From then on what hangs on the sent order is read on the order.
 */
vi.setConfig({ testTimeout: 120_000 })

type Json = Record<string, any>
let w: OfficeWorld
let quoteId = ''
const SENT_ROW = newId()

beforeAll(async () => {
  w = await officeWorld('orderofquote')
  quoteId = (await w.admin<{ id: string }>(`SELECT v."quoteId" AS id FROM "SalesOrder" o JOIN "QuoteVersion" v ON v.id = o."quoteVersionId" WHERE o.id = $1`, [w.ids.so1]))[0]!.id
  await w.planted([
    { sql: `UPDATE "PortalOrderRequest" SET status = 'ACCEPTED', "decidedAt" = now(), "decidedById" = $2, "quoteId" = $3 WHERE id = $1`, values: [w.ids.rq1, w.people.sales, quoteId] },
    { sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, now(), 'OFFICE', $4, 'portalOrdering.send', 'PortalOrderRequest', $5, '{}', 'made-up')`, values: [SENT_ROW, w.tenant, w.ids.company, w.people.sales, w.ids.rq1] },
  ])
}, 900_000)
afterAll(async () => {
  await w?.close()
}, 60_000)

const name = (orderId: string | null, more = '') => w.admin(`UPDATE "PortalOrderRequest" SET "salesOrderId" = $2, version = version + 1${more} WHERE id = $1`, [w.ids.rq1, orderId])
const inTheOrdersHistory = async (): Promise<boolean> => ((await w.get('sales', `/sales/orders/${w.ids.so1}/log?limit=100`)).json().rows as Json[]).some((row) => row.id === SENT_ROW)

describe('a sent order answered with a quote', () => {
  it('names only the order of that quote, and nothing else of it changes', async () => {
    expect(quoteId).toBeTruthy()
    expect(await inTheOrdersHistory()).toBe(false)
    await expect(name(w.ids.so2)).rejects.toThrow(/names only the order made from that quote/)
    await expect(name(w.ids.so1, `, note = 'Made-up: another note'`)).rejects.toThrow(/changes only salesOrderId/)
  })

  it('once: named, it never changes again', async () => {
    await name(w.ids.so1)
    expect(await w.admin(`SELECT status::text AS status, "salesOrderId", "quoteId" FROM "PortalOrderRequest" WHERE id = $1`, [w.ids.rq1])).toEqual([{ status: 'ACCEPTED', salesOrderId: w.ids.so1, quoteId }])
    await expect(name(null)).rejects.toThrow(/never changes again/)
    await expect(name(w.ids.so2)).rejects.toThrow(/never changes again/)
  })

  it('what hangs on the sent order is read on the order from now on', async () => {
    expect(await inTheOrdersHistory()).toBe(true)
    const draft = await w.get('sales', `/sales/order-requests/${w.ids.rq1}`)
    expect(draft.json().request).toMatchObject({ status: 'ACCEPTED', salesOrder: { id: w.ids.so1 }, quote: { id: quoteId } })
  })
})
