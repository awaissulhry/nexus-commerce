import { afterEach, describe, expect, it, vi } from 'vitest'

import type { FbaPlanShippedAnswer } from '@nexus/shared/fba-send'

import { pressShipped } from './shippedPress'

/** Easy Send slice 5 — the press on Shipped: which Idempotency-Key each press carries, and what its answer means. */

const plan = { id: 'p1', shipments: [], lines: [], steps: [], problems: [], can: {}, status: 'READY_TO_SHIP' } as unknown as FbaPlanShippedAnswer['plan']
const row = (result: 'SHIPPED' | 'FAILED') => ({ id: result, shipmentConfirmationId: 'FBA15', destinationFc: 'MXP5', result, code: null, words: null, missingBoxIds: [] })
const partly: FbaPlanShippedAnswer = { plan, done: false, shipments: [row('SHIPPED'), row('FAILED')], message: '1 of 2 shipments are marked shipped. Still open: FBA15 to MXP5 (count the stock)' }
const done: FbaPlanShippedAnswer = { plan, done: true, shipments: [row('SHIPPED')], message: null }

/** Answers in order; an Error is a request that never came back. Gives the keys the presses sent. */
function answers(...list: Array<[number, unknown] | Error>): string[] {
  const keys: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    keys.push(new Headers(init.headers).get('Idempotency-Key') ?? '')
    const next = list.shift()!
    if (next instanceof Error) throw next
    return new Response(JSON.stringify(next[1]), { status: next[0], headers: { 'content-type': 'application/json' } })
  }))
  return keys
}
afterEach(() => vi.unstubAllGlobals())

describe('the press on Shipped', () => {
  it('a part that failed: the next press carries a NEW key (the old one repeats the old answer)', async () => {
    const keys = answers([200, partly], [200, done])
    expect(await pressShipped('plan-a', {})).toEqual({ kind: 'answer', answer: partly })
    expect(await pressShipped('plan-a', {})).toEqual({ kind: 'answer', answer: done })
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBeTruthy()
    expect(keys[1]).not.toBe(keys[0])
  })

  it('an answer that never came: the next press repeats the SAME key, so nothing leaves the stock twice', async () => {
    const keys = answers(new TypeError('fetch failed'), [502, null], [200, done])
    expect(await pressShipped('plan-b', {})).toEqual({ kind: 'unknown' })
    expect(await pressShipped('plan-b', {})).toEqual({ kind: 'unknown' })
    expect((await pressShipped('plan-b', {})).kind).toBe('answer')
    expect(new Set(keys).size).toBe(1)
  })

  it('a refusal is said in the server\'s words; an answer that is none is not called done', async () => {
    answers([409, { ok: false, code: 'WRONG_STATE', error: 'The plan is not ready to ship.' }], [200, { ok: true }])
    expect(await pressShipped('plan-c', {})).toEqual({ kind: 'refused', words: 'The plan is not ready to ship.' })
    expect((await pressShipped('plan-c', {})).kind).toBe('refused')
  })
})
