import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { CannotOrderAgain, orderAgain, WHY_NOT } from './order-again'

/** "Order again" on an order that cannot be copied: the page says why and what to do, never "try again in a moment". Made-up data only. */
const line = (addable: boolean, ...codes: string[]) => ({ addable, notices: codes.map((code) => ({ code })) })
const refused = new ApiError('invalid', 400, 'validation_failed', 'No line of this order can be copied today.')

function api(past: unknown, answer: unknown = refused) {
  const calls: string[] = []
  const client = {
    post: vi.fn(async (path: string) => {
      calls.push(`POST ${path}`)
      if (path.endsWith('/reorder')) throw answer
      return { request: { id: 'd1', version: 1 } }
    }),
    get: vi.fn(async (path: string) => {
      calls.push(`GET ${path}`)
      if (past instanceof Error) throw past
      return past
    }),
    request: vi.fn(async (method: string, path: string) => (calls.push(`${method} ${path}`), { discarded: true })),
  }
  return { client: client as unknown as ApiClient, calls }
}
const failureOf = (client: ApiClient): Promise<unknown> => orderAgain(client, { orderId: 'o1' }).then(() => null, (error: unknown) => error)

describe('an order that cannot be ordered again from here', () => {
  it('says why, and leaves no empty draft', async () => {
    const { client, calls } = api({ lines: [line(false, 'MADE_TO_MEASURE'), line(false, 'PRICE_CHANGED', 'MADE_TO_MEASURE')] })
    const error = await failureOf(client)
    expect(error).toBeInstanceOf(CannotOrderAgain)
    expect((error as CannotOrderAgain).why).toBe('MADE_TO_MEASURE')
    expect(calls.filter((call) => call.startsWith('DELETE'))).toHaveLength(1)
  })

  it('lines with different reasons: one sentence that is true for all of them', async () => {
    const error = await failureOf(api({ lines: [line(false, 'MADE_TO_MEASURE'), line(false, 'COLOUR_DISCONTINUED'), line(true, 'PRICE_CHANGED')] }).client)
    expect((error as CannotOrderAgain).why).toBe('SEVERAL')
  })

  it('when the reason cannot be read, or it is another refusal, the first answer is said as before', async () => {
    expect(await failureOf(api(new Error('lost')).client)).toBe(refused)
    const down = new ApiError('unavailable', 503, 'unavailable', 'down')
    const { client, calls } = api({ lines: [line(false, 'MADE_TO_MEASURE')] }, down)
    expect(await failureOf(client)).toBe(down)
    expect(calls.some((call) => call.startsWith('GET'))).toBe(false)
  })

  it('every reason has its sentence in both languages', () => {
    for (const locale of ['it', 'en'] as const) for (const why of [...WHY_NOT, 'SEVERAL']) expect(CATALOGUE[locale]['portal-order-acts']![`said.cannot.${why}`], `${locale} ${why}`).toMatch(/\. .+\.$/)
    // The code says only that it is not in this customer's list: the factory may make it every day.
    expect(CATALOGUE.en['portal-order-acts']!['said.cannot.STYLE_NOT_SOLD']).not.toMatch(/any more|no longer/)
  })
})
