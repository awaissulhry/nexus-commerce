import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type OfficeWorld } from '../orders/testing/office-world'

/**
 * FR-10 (fix round 2026-12-21, R2 #2): the Draft / Sent page's own read, GET /sales/order-requests/:id/draft, answers as the band
 * and the order page do (orders/access.ts assertSeesPage). Before, a Factory designer (orders.view.own) who opened a Sent request she
 * is not on read 404 here and then 403 on the band: two wrong reads for one page. Now the draft read says it once.
 * On the office world (../orders/testing/office-world.ts: SEED-RQ-0001 is a SENT request of customer P1, SEED-RQ-0003 a REFUSED one).
 * Written, not run (Owner rule: checks at the end). Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/portal-ordering/fr21-draft-not-on-it`.
 *
 *   DN-1  Sales (orders.view) reads the draft: 200
 *   DN-2  the designer not on it: 403, ONE issue `order/notOnIt` ("This order is with sales."), no field of the order
 *   DN-3  the designer once on it (a follower): 200
 *   DN-4  the brand wall: a person limited to ANOTHER customer (P4) reads 404 "Order request not found.", the very answer of an
 *         unknown id — never 403, never a word of the request (a malformed id stops at the route's own contract, 400, as before)
 *   DN-5  the other reads keep their 404: the files' previews of a request the designer is not on (assertSees)
 *   DN-6  neither orders right: 403 (the route's own reader check, as before)
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

beforeAll(async () => {
  w = await officeWorld('fr21dn')
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const draft = (who: Parameters<OfficeWorld['get']>[0], requestId: string) => w.get(who, `/sales/order-requests/${requestId}/draft`)

/** No field of the request: its number, its customer, its subject or its lines' words. */
const noFieldOf = (body: string) => {
  expect(body).not.toContain('SEED-RQ')
  expect(body).not.toContain(w.ids.p1)
  expect(body).not.toMatch(/"lines"|"subject"|"party"/)
}

describe('FR-10 DN — the office draft read answers like the order page', () => {
  it('DN-1 Sales reads a Sent request of P1', async () => {
    const read = await draft('sales', w.ids.rq1)
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
  })

  it('DN-2 the designer not on it: 403 order/notOnIt, existence only', async () => {
    const answer = await draft('designer', w.ids.rq3)
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(403)
    expect(answer.json().error.issues).toMatchObject([{ path: 'order/notOnIt', message: 'This order is with sales.' }])
    noFieldOf(answer.body)
  })

  it('DN-3 the designer once on it reads it', async () => {
    await w.planted([{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'PortalOrderRequest', $3, $4, 'CHOSE')`, values: [newId(), w.tenant, w.ids.rq1, w.people.designer] }])
    const read = await draft('designer', w.ids.rq1)
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
    expect(read.json().request).toMatchObject({ id: w.ids.rq1 })
  })

  it('DN-4 the brand wall: another customer\'s person reads 404, exactly as an unknown id', async () => {
    const walled = await draft('onlyP4', w.ids.rq1)
    const unknown = await draft('sales', newId())
    for (const [what, answer] of [['another customer', walled], ['unknown id', unknown]] as const) {
      expect(answer.statusCode, `${what}: ${answer.body.slice(0, 200)}`).toBe(404)
      expect(answer.json().error.message, what).toBe('Order request not found.')
      expect(JSON.stringify(answer.json().error.issues ?? []), what).not.toContain('order/notOnIt')
      noFieldOf(answer.body)
    }
    // The same answer, whoever asks: the walled person cannot tell P1's request from a wrong id.
    expect(walled.json().error.message).toBe(unknown.json().error.message)
    // Also P1's ACCEPTED and REFUSED requests: 404 for the walled person (no life of P1's requests leaks).
    for (const requestId of [w.ids.rq2, w.ids.rq3]) {
      const answer = await draft('onlyP4', requestId)
      expect(answer.statusCode, answer.body.slice(0, 200)).toBe(404)
      noFieldOf(answer.body)
    }
  })

  it('DN-5 the files\' previews of a request the designer is not on keep their 404 (only the page read says "with sales")', async () => {
    const previews = await w.post('designer', `/sales/order-requests/${w.ids.rq3}/files/previews`, { fileIds: [newId()] })
    expect(previews.statusCode, previews.body.slice(0, 300)).toBe(404)
    expect(previews.json().error.message).toBe('Order request not found.')
    noFieldOf(previews.body)
  })

  it('DN-6 neither orders right: 403, as before', async () => {
    expect((await draft('nobody', w.ids.rq1)).statusCode).toBe(403)
  })
})
