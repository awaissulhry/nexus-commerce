import { describe, expect, it } from 'vitest'
import { apiErrorFrom } from '../../../../lib/api/errors'
import { draftLoadOf, NOT_ON_ORDER_ISSUE, withSalesOf } from './with-sales'

/**
 * FR-10 (fix round 2026-12-21, R2 #2) — the Draft / Sent page's own draft read (GET /sales/order-requests/:id/draft) now answers as the
 * band does (API officeDraftReader `page`: assertSeesPage): a designer not on the order reads 403 with ONE issue `order/notOnIt`. The
 * page draws "This order is with sales." from it and NEVER asks the band (one read, not 404 + 403). A customer out of reach still reads
 * 404 (the brand wall): the band is asked once, and its 404 too keeps "missing" — nothing of the order is learnt.
 * The errors are made from the API's own answer bodies (apiErrorFrom), as the web client makes them. Written, not run (Owner rule).
 */

const notOnIt = () => apiErrorFrom(403, { error: { code: 'forbidden', message: 'This order is with sales.', requestId: 'req-1', issues: [{ path: NOT_ON_ORDER_ISSUE, message: 'This order is with sales.' }] } })
const notFound = () => apiErrorFrom(404, { error: { code: 'not_found', message: 'Order request not found.', requestId: 'req-2' } })

describe('FR-10 R2 #2 — a 403 order/notOnIt from the draft read never asks the page', () => {
  it('the API\'s 403 body is read as "with sales"', () => {
    expect(notOnIt().kind).toBe('forbidden')
    expect(withSalesOf(notOnIt())).toBe(true)
    expect(withSalesOf(notFound())).toBe(false)
    // A plain 403 (no right) is not "with sales".
    expect(withSalesOf(apiErrorFrom(403, { error: { code: 'forbidden', message: 'Forbidden.' } }))).toBe(false)
  })

  it('the draft read says it: "withSales", and the band is never asked', async () => {
    let asked = 0
    const load = await draftLoadOf(notOnIt(), async () => {
      asked += 1
      throw notOnIt()
    })
    expect(load).toBe('withSales')
    expect(asked).toBe(0)
  })

  it('the brand wall: a 404 (another customer, a wrong id) asks the band once; its 404 keeps "missing"', async () => {
    let asked = 0
    const load = await draftLoadOf(notFound(), async () => {
      asked += 1
      throw notFound()
    })
    expect(load).toBe('missing')
    expect(asked).toBe(1)
  })
})
