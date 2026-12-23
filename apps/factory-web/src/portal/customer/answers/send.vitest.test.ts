import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import type { Answer } from './api'
import { sendOnce } from './send'

/** One press whose answer is lost on the way: what the page says is only what the server knows. */
const answers: Answer[] = [{ requestId: 'r1', version: 1, decision: 'APPROVED', answer: null }]
const kept = { holdId: 'h1', requestId: 'r1', decision: 'APPROVED', mine: true, finalAt: '2026-12-22T10:00:09.000Z', undoSeconds: 6 }
const lost = () => Promise.reject(new TypeError('fetch failed'))
function api(post: () => Promise<unknown>, get: () => Promise<unknown>): { client: ApiClient; keys: string[] } {
  const keys: string[] = []
  return { keys, client: { post: (_path: string, options: { idempotencyKey: string }) => (keys.push(options.idempotencyKey), post()), get } as unknown as ApiClient }
}

describe('a press whose answer is lost', () => {
  it('the server kept it: it went, with the Undo that is left', async () => {
    expect(await sendOnce(api(lost, async () => ({ asOf: '', items: [kept] })).client, answers, 'k')).toEqual({ state: 'went', holds: [{ requestId: 'r1', holdId: 'h1' }], seconds: 6, why: null, failed: 0 })
  })
  it('the server has none of them: only then "it did not go"; a colleague’s answer is not this one', async () => {
    expect(await sendOnce(api(lost, async () => ({ asOf: '', items: [{ ...kept, mine: false }] })).client, answers, 'k')).toEqual({ state: 'not' })
  })
  it('the server cannot be asked either: nobody knows, and the page says so', async () => {
    expect(await sendOnce(api(lost, lost).client, answers, 'k')).toEqual({ state: 'unknown' })
  })
})

describe('a press that was answered', () => {
  it('some went, one did not: how many, and why', async () => {
    const read = { rows: [{ requestId: 'r1', holdId: 'h1', held: true, refusal: null }, { requestId: 'r2', holdId: null, held: false, refusal: { code: 'x', message: 'It changed.' } }], notFound: 0, undoSeconds: 10 }
    expect(await sendOnce(api(async () => read, lost).client, [...answers, { ...answers[0]!, requestId: 'r2' }], 'k')).toMatchObject({ state: 'went', why: 'It changed.', failed: 1, seconds: 10 })
  })
  it('a no of the server is a no', async () => {
    const no = () => Promise.reject(new ApiError('forbidden', 403, 'forbidden', 'Not your right.'))
    expect(await sendOnce(api(no, lost).client, answers, 'k')).toEqual({ state: 'no', why: 'Not your right.' })
  })
})
