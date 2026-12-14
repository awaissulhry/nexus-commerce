import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandKey } from '@/lib/command-key'
import { batchListPath, batchPath, cancelBatch, markBatchPicked, patchBatch, readPickers, removeFromBatch } from './batchApi'

describe('batchListPath', () => {
  it('is the batch list read with its query', () => {
    expect(batchListPath('limit=1')).toBe('/api/fulfillment/pick-batches?limit=1')
  })
  it('one batch', () => {
    expect(batchPath('b 1')).toBe('/api/fulfillment/pick-batches/b%201')
  })
})

describe('keyed batch writes', () => {
  afterEach(() => vi.unstubAllGlobals())

  function answers(...statuses: number[]) {
    const sent: { url: string; key: string | null; body: unknown }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, key: new Headers(init.headers).get('Idempotency-Key'), body: JSON.parse(String(init.body)) })
      const status = statuses[sent.length - 1] ?? 200
      return new Response(status === 503 ? 'Service Unavailable' : JSON.stringify({ ok: status < 300 }), { status })
    }))
    return sent
  }

  it('an unknown outcome keeps the key AND the body: pressing again resends the same request (even after a re-read moved the version)', async () => {
    const sent = answers(503, 200, 200)
    const slot = new CommandKey(() => `k${Math.random()}`)
    await markBatchPicked(slot, 'b1', 3)
    await markBatchPicked(slot, 'b1', 4)
    expect(sent[1]!.key).toBe(sent[0]!.key)
    expect(sent[1]!.body).toEqual({ version: 3 })
    expect(sent[1]!.url).toMatch(/\/api\/fulfillment\/pick-batches\/b1\/picked$/)
    // Settled: the next press is a new request with what is on screen now.
    await markBatchPicked(slot, 'b1', 5)
    expect(sent[2]!.key).not.toBe(sent[0]!.key)
    expect(sent[2]!.body).toEqual({ version: 5 })
  })

  it('no answer at all keeps them too', async () => {
    const sent: unknown[] = []
    let fail = true
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)))
      if (fail) { fail = false; throw new TypeError('Failed to fetch') }
      return new Response('{"ok":true}', { status: 200 })
    }))
    const slot = new CommandKey(() => 'k1')
    await expect(cancelBatch(slot, 'b1', 2)).rejects.toThrow('Failed to fetch')
    await cancelBatch(slot, 'b1', 7)
    expect(sent).toEqual([{ version: 2 }, { version: 2 }])
  })

  it('a refusal lets them go; remove names the shipments', async () => {
    const sent = answers(409, 200)
    const slot = new CommandKey(() => `k${Math.random()}`)
    await removeFromBatch(slot, 'b1', ['s1'], 3)
    await removeFromBatch(slot, 'b1', ['s1'], 4)
    expect(sent.map((x) => x.body)).toEqual([{ shipmentIds: ['s1'], version: 3 }, { shipmentIds: ['s1'], version: 4 }])
    expect(sent[1]!.key).not.toBe(sent[0]!.key)
  })
})

describe('the picker read and the notes PATCH', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads GET …/pickers; no answer is a failure, not an empty list', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      return new Response(JSON.stringify({ ok: true, pickers: [{ userId: 'u1', name: 'Marco R.' }], total: 1 }), { status: 200 })
    }))
    expect(await readPickers()).toEqual({ kind: 'ready', pickers: [{ userId: 'u1', name: 'Marco R.' }], total: 1 })
    expect(urls[0]).toMatch(/\/api\/fulfillment\/pick-batches\/pickers$/)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(await readPickers()).toEqual({ kind: 'failed', error: 'No answer reached Nexus.', shortList: false })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Bad Gateway', { status: 502 })))
    expect(await readPickers()).toEqual({ kind: 'failed', error: 'Nexus answered 502.', shortList: false })
  })

  it('PATCH carries the version and the notes', async () => {
    const sent: { method?: string; body: unknown }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent.push({ method: init.method, body: JSON.parse(String(init.body)) })
      return new Response('{"ok":true}', { status: 200 })
    }))
    await patchBatch('b1', { version: 4, notes: '' })
    expect(sent).toEqual([{ method: 'PATCH', body: { version: 4, notes: '' } }])
  })
})
