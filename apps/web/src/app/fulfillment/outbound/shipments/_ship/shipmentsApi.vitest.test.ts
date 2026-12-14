/**
 * Outbound › Shipments — the keyed label buy (shipmentsApi.buyLabel). One Idempotency-Key per parcel: dropped after a
 * final answer, kept while the outcome is not known, and KEPT after LABEL_BOUGHT_STATE_CHANGED (money moved, the parcel
 * did not record it): the server stored that answer for the key, so a second press replays it and never buys again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.test' }))

const { buyLabel, voidLabel, bulkMarkShipped } = await import('./shipmentsApi')
const { writeUnrecorded } = await import('./unrecordedStore')

const BODY = { source: 'SENDCLOUD', carrier: 'gls', serviceName: 'GLS', priceCents: 620, currencyCode: 'EUR' }

function answers(...list: Array<{ status: number; json?: unknown } | 'no-answer'>) {
  const keys: string[] = []
  let n = 0
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    keys.push((init.headers as Record<string, string>)['Idempotency-Key'])
    const a = list[n++]
    if (a === 'no-answer') throw new TypeError('Failed to fetch')
    return new Response(a.json === undefined ? 'oops' : JSON.stringify(a.json), { status: a.status })
  }))
  return keys
}

afterEach(() => { vi.unstubAllGlobals(); writeUnrecorded({}) })

describe('buyLabel keys', () => {
  it('LABEL_BOUGHT_STATE_CHANGED keeps the key: the second press sends the same one', async () => {
    const moved = { status: 409, json: { code: 'LABEL_BOUGHT_STATE_CHANGED', labelBought: true, error: 'bought, not recorded' } }
    const keys = answers(moved, moved)
    const first = await buyLabel('p-moved', BODY)
    expect(first).toMatchObject({ ok: false, status: 409 })
    await buyLabel('p-moved', BODY)
    expect(keys).toHaveLength(2)
    expect(keys[1]).toBe(keys[0])
  })

  it('a definite refusal (PRICE_CHANGED) drops it: the next press is a new request', async () => {
    const keys = answers({ status: 409, json: { code: 'PRICE_CHANGED', now: { priceCents: 710 } } }, { status: 200, json: { costCents: 710 } })
    await buyLabel('p-price', BODY)
    await buyLabel('p-price', BODY)
    expect(keys[1]).not.toBe(keys[0])
  })

  it('no answer and a gateway keep it; a key is per parcel', async () => {
    const keys = answers('no-answer', { status: 502 }, { status: 200, json: {} }, { status: 200, json: {} })
    expect(await buyLabel('p-net', BODY)).toMatchObject({ ok: false, status: null, body: null })
    await buyLabel('p-net', BODY)
    await buyLabel('p-net', BODY)
    await buyLabel('p-other', BODY)
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).toBe(keys[0])
    expect(keys[3]).not.toBe(keys[0])
  })
})

describe('a parcel marked "bought, not recorded"', () => {
  it('is only resent with the key and body of the buy that got that answer, and a 422 or any later answer never drops it', async () => {
    const bodies: unknown[] = []
    const keys: string[] = []
    const list = [
      { status: 409, json: { code: 'LABEL_BOUGHT_STATE_CHANGED', labelBought: true } },
      { status: 422, json: { error: 'This Idempotency-Key was already used for a different request.' } },
      { status: 409, json: { code: 'PRICE_CHANGED' } },
    ]
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      keys.push((init.headers as Record<string, string>)['Idempotency-Key'])
      bodies.push(JSON.parse(String(init.body)))
      const a = list[n++]
      return new Response(JSON.stringify(a.json), { status: a.status })
    }))
    const first = await buyLabel('p-unrec', BODY)
    writeUnrecorded({ 'p-unrec': { ref: '402-1', orderId: 'o1', key: first.key, body: first.sent } })
    // A re-read rate would make a new body: it is never sent for this parcel.
    await buyLabel('p-unrec', { ...BODY, priceCents: 710 })
    await buyLabel('p-unrec', { ...BODY, priceCents: 710 })
    expect(new Set(keys).size).toBe(1)
    expect(bodies).toEqual([BODY, BODY, BODY])
  })
})

describe('voidLabel keys (one per parcel and label)', () => {
  const label = (trackingNumber = 'GLS1') => ({ id: 'v1', trackingNumber, labelUrl: 'https://l/1.pdf', labelPrintedAt: null })
  it('kept after VOID_STATE_UNKNOWN, no answer and VOIDED_STATE_CHANGED: every resend is the same key', async () => {
    const keys = answers({ status: 502, json: { code: 'VOID_STATE_UNKNOWN' } }, 'no-answer', { status: 409, json: { code: 'VOIDED_STATE_CHANGED' } }, { status: 409, json: { code: 'VOIDED_STATE_CHANGED' } })
    for (let i = 0; i < 4; i++) await voidLabel(label())
    expect(new Set(keys).size).toBe(1)
  })
  it('says when a press re-sends an unknown attempt; a carrier refusal then keeps the key (it may answer the first void)', async () => {
    const keys = answers({ status: 502, json: { code: 'VOID_STATE_UNKNOWN', outcomeUnknown: true } }, { status: 502, json: { code: 'CARRIER_REFUSED', reason: 'already cancelled' } }, { status: 200, json: {} })
    const first = await voidLabel(label('R1'))
    const again = await voidLabel(label('R1'))
    const third = await voidLabel(label('R1'))
    expect([first.resend, again.resend, third.resend]).toEqual([false, true, true])
    expect(new Set(keys).size).toBe(1)
  })
  it('dropped after a done void or a definite refusal; a new label is a new key', async () => {
    const keys = answers({ status: 502, json: { code: 'CARRIER_REFUSED', reason: 'no' } }, { status: 200, json: {} }, { status: 200, json: {} }, { status: 200, json: {} })
    await voidLabel(label('T2'))
    await voidLabel(label('T2'))
    await voidLabel(label('T2'))
    await voidLabel(label('T3'))
    expect(keys[1]).not.toBe(keys[0])
    expect(keys[2]).not.toBe(keys[1])
    expect(new Set(keys).size).toBe(4)
  })
})

describe('bulkMarkShipped keys (one key per set of parcels)', () => {
  function shipAnswers(...list: Array<{ status: number; json?: unknown } | 'no-answer'>) {
    const sent: Array<{ key: string | null; body: unknown }> = []
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: JSON.parse(String(init.body)) })
      const a = list[n++]
      if (a === 'no-answer') throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify(a.json ?? {}), { status: a.status })
    }))
    return sent
  }
  const OK = { status: 200, json: { shipped: 2, skipped: 0, refused: [] } }

  it('no answer keeps the key: the next press of the same parcels (any order) sends the same key', async () => {
    const sent = shipAnswers('no-answer', OK)
    expect(await bulkMarkShipped(['k-b', 'k-a'])).toEqual({ status: null, body: null, conflict: null })
    const second = await bulkMarkShipped(['k-a', 'k-b'])
    expect(second).toMatchObject({ status: 200, conflict: null, body: { shipped: 2 } })
    expect(sent[0].key).toBeTruthy()
    expect(sent[1].key).toBe(sent[0].key)
    expect(sent[1].body).toEqual({ shipmentIds: ['k-a', 'k-b'] })
  })

  it('a final answer drops it; other parcels never share it', async () => {
    const sent = shipAnswers(OK, OK, OK)
    await bulkMarkShipped(['d-a'])
    await bulkMarkShipped(['d-a'])
    await bulkMarkShipped(['d-b'])
    expect(new Set(sent.map((x) => x.key)).size).toBe(3)
  })

  it('the key layer\'s 409 "still running" comes back as conflict running', async () => {
    shipAnswers({ status: 409, json: { error: 'The same request is still running. Try again in a moment.' } })
    const r = await bulkMarkShipped(['r-a'])
    expect(r.status).toBe(409)
    expect(r.conflict).toBe('running')
  })
})
