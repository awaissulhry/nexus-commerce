import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { draftLoadOf, NOT_ON_ORDER_ISSUE } from '../record/with-sales'

/**
 * owr-s2-36 step 1 (look round 6, S2-18 BUG; D11 / O16) — Diana (a designer NOT on the order) opening the office Sent page of an order
 * read "Something went wrong on our side": the draft read answers 404 to every caller out of reach. The page now asks its band read
 * (the order PAGE read, assertSeesPage — the SAME way the sales order page decides): its 403 `order/notOnIt` draws "This order is with
 * sales."; a 404 there too (a customer out of reach, a wrong id) stays "missing" — existence only, nothing else is learnt.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const notFound = () => new ApiError('not_found', 404, 'NOT_FOUND', 'Order request not found.', 'req-1', [])
const notOnIt = () => new ApiError('forbidden', 403, 'FORBIDDEN', 'This order is with sales.', 'req-2', [{ path: NOT_ON_ORDER_ISSUE, message: 'This order is with sales.' }])

describe('the Draft / Sent page after a failed draft read', () => {
  it('a 404 and the page read says order/notOnIt → "with sales" (the designer not on the order)', async () => {
    let asked = 0
    const load = await draftLoadOf(notFound(), async () => {
      asked += 1
      throw notOnIt()
    })
    expect(load).toBe('withSales')
    expect(asked).toBe(1)
  })

  it('a 404 and the page read 404s too → "missing" (out of reach: a customer B, a wrong id — nothing more than the draft read told)', async () => {
    expect(await draftLoadOf(notFound(), async () => Promise.reject(notFound()))).toBe('missing')
  })

  it('a 404 and the page read answers (a race: it exists for this reader after all) → "missing", never a page drawn from the band', async () => {
    expect(await draftLoadOf(notFound(), async () => ({ id: 'x' }))).toBe('missing')
  })

  it('a 404 and another 403 on the page read (no ONE issue) → "missing", not "with sales"', async () => {
    expect(await draftLoadOf(notFound(), async () => Promise.reject(new ApiError('forbidden', 403, 'FORBIDDEN', 'Forbidden.', 'req-3', [])))).toBe('missing')
  })

  it('the draft read itself says order/notOnIt → "with sales" without a second read', async () => {
    let asked = 0
    expect(
      await draftLoadOf(notOnIt(), async () => {
        asked += 1
      }),
    ).toBe('withSales')
    expect(asked).toBe(0)
  })

  it('any other failure (offline, a 500) → "error", without a second read', async () => {
    let asked = 0
    const ask = async () => {
      asked += 1
    }
    expect(await draftLoadOf(new ApiError('unavailable', 503, 'unavailable', 'offline'), ask)).toBe('error')
    expect(await draftLoadOf(new ApiError('internal', 500, 'internal', 'boom'), ask)).toBe('error')
    expect(await draftLoadOf(new Error('boom'), ask)).toBe('error')
    expect(asked).toBe(0)
  })

  it('the page uses it with its band read (the order PAGE read), and the view draws the with-sales face for it', () => {
    const page = src('./OfficeDraftPage.tsx')
    expect(page).toContain('setLoad(await draftLoadOf(error, () => readRequestBand(api, draftId)))')
    expect(page).not.toContain("kindOf(error) === 'not_found' ? 'missing' : 'error'")
    expect(src('./view/OfficeDraftView.tsx')).toContain("if (model.load === 'withSales') {")
  })
})
