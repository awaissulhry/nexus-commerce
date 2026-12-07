import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { nextSend, type QueueItem } from './model'
import { FloorQueue, renumberedOf } from './queue'
import { EMPTY_META, memoryStorage, type QueueStorage } from './storage'

/**
 * owr-a-gh3 (glitch hunt 2026-12-07, rows A6, A7, A9, A13) — the floor's offline queue:
 *   A6   another person's waiting actions never fill a send: the signed-in person's go first (the office answers the others `waiting`)
 *   A7   two tabs of the floor app on one device never give one place (seq) or one ticket number twice; an old double is renumbered
 *   A9   an action kept while a send saves its answers stays in the list, and is sent (also where the browser has no Web Locks)
 *   A13  a refused list that cannot be read after a send that landed is no "the office did not answer"
 */

const DEVICE = '0192f1a2-7b3c-7d4e-8f50-0000000000d1'
const ADA = '0192f1a2-7b3c-7d4e-8f50-0000000000a1'
const BEA = '0192f1a2-7b3c-7d4e-8f50-0000000000b2'

const item = (seq: number, workerId: string): QueueItem => ({
  clientEventId: `evt-${String(seq).padStart(8, '0')}`,
  seq,
  kind: 'production.scan.report',
  payload: { code: `BN-7K-${String(seq).padStart(6, '0')}-M`, good: 10 },
  occurredAt: '2026-10-29T08:00:00.000Z',
  workerId,
  deviceId: DEVICE,
  state: 'waiting',
  attempts: 0,
  refusal: null,
  recordedAt: null,
  result: null,
  numbered: null,
})

type Call = { method: HttpMethod; path: string; body: unknown }
function fakeApi(answer: (call: Call) => unknown) {
  const calls: Call[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    const call = { method, path, body: options.body }
    if (path !== '/auth/csrf') calls.push(call)
    const value = answer(call)
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const bytes = async (): Promise<Uint8Array> => {
    throw new Error('the queue reads no files')
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes }
  return { api, calls }
}
const mine = { serverTime: '2026-10-29T08:00:00.000Z', lastRecordedAt: null, subject: 'WORKER', refused: [], othersRefused: 0 }
/** The office's answer to a send: `waiting` for another person's action (a site that names workers), else recorded. */
function syncAnswer(call: Call, waitingFor: string | null = null) {
  const body = call.body as { events: { clientEventId: string; seq: number; kind: string; workerId: string }[] }
  return {
    serverTime: '2026-10-29T08:05:00.000Z',
    clock: { deviceSentAt: '2026-10-29T08:05:00.000Z', skewSeconds: 0, off: false, flagged: false },
    events: body.events.map((event) => {
      const waits = waitingFor !== null && event.workerId === waitingFor
      return { clientEventId: event.clientEventId, seq: event.seq, kind: event.kind, status: waits ? 'waiting' : 'accepted', serverTime: waits ? null : '2026-10-29T08:05:00.000Z', result: waits ? null : { type: 'OperationScan', id: `scan-${event.seq}` }, refusal: null }
    }),
    blocks: null,
  }
}
let ids = 100
type Lock = <T>(work: () => Promise<T>) => Promise<T>
/** No lock at all (a browser without Web Locks). */
const noLock: Lock = (work) => work()
/** One lock for the tabs of one device (the browser's Web Locks, in a test). */
function deviceLock(): Lock {
  let tail: Promise<unknown> = Promise.resolve()
  return <T,>(work: () => Promise<T>) => {
    const run = tail.then(work)
    tail = run.then(() => undefined, () => undefined)
    return run
  }
}
const newQueue = (storage: QueueStorage, answer: (call: Call) => unknown, lock: Lock = deviceLock()) => {
  const fake = fakeApi(answer)
  return { queue: new FloorQueue(storage, fake.api, { now: () => new Date('2026-10-29T08:00:00.000Z'), newId: () => `evt-${String(++ids).padStart(8, '0')}`, lock }), calls: fake.calls }
}
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 200 && !check(); tries++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(check()).toBe(true)
}

describe('A6 — another person\'s waiting actions never hold the signed-in person\'s back', () => {
  it('nextSend: the signed-in person\'s actions first, then the others\', each in queue order; without a person, queue order', () => {
    const items = [...Array.from({ length: 50 }, (_, index) => item(index + 1, ADA)), item(51, BEA)]
    const send = nextSend(items, DEVICE, 50, BEA)
    expect(send).toHaveLength(50)
    expect(send[0]!.seq).toBe(51)
    expect(send.slice(1).map((entry) => entry.seq)).toEqual(Array.from({ length: 49 }, (_, index) => index + 1))
    expect(nextSend(items, DEVICE, 50).map((entry) => entry.seq)).toEqual(Array.from({ length: 50 }, (_, index) => index + 1))
  })

  it('at run time: 50 of Ada\'s wait for her; Bea\'s new action is recorded', async () => {
    const storage = memoryStorage({ items: Array.from({ length: 50 }, (_, index) => item(index + 1, ADA)), meta: { ...EMPTY_META, nextSeq: 51 } })
    const { queue } = newQueue(storage, (call) => (call.path === '/floor/sync' && call.method === 'POST' ? syncAnswer(call, ADA) : mine))
    await queue.start()
    queue.setOnline(false)
    queue.setContext({ deviceId: DEVICE, workerId: BEA, numberKinds: [] })
    const bea = await queue.enqueue('production.scan.report', { code: 'BN-7K-000099-M', good: 4 })
    queue.setOnline(true)
    await queue.sync()
    const items = queue.getSnapshot().items
    expect(items.find((entry) => entry.clientEventId === bea.clientEventId)!.state).toBe('recorded')
    expect(items.filter((entry) => entry.workerId === ADA).every((entry) => entry.state === 'waiting')).toBe(true)
  })
})

describe('A7 — two tabs of the floor app on one device', () => {
  const META = { ...EMPTY_META, numbers: { scanTag: '7K', blocks: [{ id: 'b1', kind: 'BUNDLE' as const, fromRef: 1, toRef: 200, highestUsedRef: null, status: 'ACTIVE' as const }], taken: {} } }
  const make = { workOrderId: 'wo', cells: [{ workOrderSizeId: 'c', quantities: [10] }] }

  it('never give one place or one ticket number twice (each write reads the stored meta under the device\'s lock)', async () => {
    const storage = memoryStorage({ meta: META })
    const lock = deviceLock()
    const answer = () => mine
    const one = newQueue(storage, answer, lock).queue
    const two = newQueue(storage, answer, lock).queue
    for (const tab of [one, two]) {
      await tab.start()
      tab.setOnline(false)
      tab.setContext({ deviceId: DEVICE, workerId: ADA, numberKinds: ['BUNDLE'] })
    }
    const made = [await one.enqueue('production.bundles.make', make), await two.enqueue('production.bundles.make', make), await one.enqueue('production.bundles.make', make)]
    expect(made.map((entry) => entry.seq)).toEqual([1, 2, 3])
    expect(made.map((entry) => entry.numbered?.ref)).toEqual([1, 2, 3])
    expect(new Set(made.map((entry) => entry.payload.ticketCode)).size).toBe(3)
    const stored = await storage.load()
    expect(stored.meta.nextSeq).toBe(4)
    expect(stored.meta.numbers.taken).toEqual({ b1: 3 })
  })

  it('an old double place is renumbered on start: the earlier action keeps it, the send names each place once', async () => {
    const twin = { ...item(1, ADA), clientEventId: 'evt-twin-0001', occurredAt: '2026-10-29T08:01:00.000Z' }
    const storage = memoryStorage({ items: [item(1, ADA), twin], meta: { ...EMPTY_META, nextSeq: 2 } })
    const { queue, calls } = newQueue(storage, (call) => (call.path === '/floor/sync' && call.method === 'POST' ? syncAnswer(call) : mine))
    await queue.start()
    expect(queue.getSnapshot().items.map((entry) => [entry.clientEventId, entry.seq])).toEqual([[item(1, ADA).clientEventId, 1], ['evt-twin-0001', 2]])
    expect((await storage.load()).meta.nextSeq).toBe(3)
    queue.setContext({ deviceId: DEVICE, workerId: ADA, numberKinds: [] })
    await queue.sync()
    const send = calls.find((call) => call.path === '/floor/sync' && call.method === 'POST')!
    expect((send.body as { events: { seq: number }[] }).events.map((event) => event.seq)).toEqual([1, 2])
    expect(renumberedOf([item(5, ADA)], 1).changed).toEqual([])
  })
})

describe('A9 — an action kept while a send saves stays in the list, and goes', () => {
  it('the kept action\'s save ends first, the send\'s after: both are in the list, and the kept one is recorded', async () => {
    const inner = memoryStorage()
    let gated = false
    const pending: (() => void)[] = []
    const storage: QueueStorage = {
      durable: false,
      load: () => inner.load(),
      remove: (gone) => inner.remove(gone),
      save: async (changed, meta) => {
        if (gated) await new Promise<void>((resolve) => pending.push(resolve))
        await inner.save(changed, meta)
      },
    }
    const { queue } = newQueue(storage, (call) => (call.path === '/floor/sync' && call.method === 'POST' ? syncAnswer(call) : mine), noLock)
    await queue.start()
    queue.setOnline(false)
    queue.setContext({ deviceId: DEVICE, workerId: ADA, numberKinds: [] })
    const first = await queue.enqueue('production.scan.report', { code: 'BN-7K-000001-M', good: 1 })
    gated = true
    queue.setOnline(true) // the send starts; its answers' save waits
    await until(() => pending.length === 1)
    const kept = queue.enqueue('production.scan.report', { code: 'BN-7K-000002-M', good: 2 }) // kept during the send's save
    await until(() => pending.length === 2)
    gated = false
    pending[1]!() // the kept action's save ends first …
    const second = await kept
    pending[0]!() // … then the send's
    await queue.sync()
    const items = queue.getSnapshot().items
    expect(items.map((entry) => entry.clientEventId)).toEqual([first.clientEventId, second.clientEventId])
    expect(items.map((entry) => entry.state)).toEqual(['recorded', 'recorded'])
  })
})

describe('A13 — the refused list that cannot be read after a send that landed', () => {
  it('the send is recorded and the queue says nothing went wrong', async () => {
    const { queue } = newQueue(memoryStorage(), (call) => {
      if (call.path === '/floor/sync' && call.method === 'POST') return syncAnswer(call)
      if (call.path === '/floor/sync' && call.method === 'GET') return new ApiError('unavailable', 503, 'not_ready', 'Try again in a moment.')
      return mine
    })
    await queue.start()
    queue.setContext({ deviceId: DEVICE, workerId: ADA, numberKinds: [] })
    await queue.enqueue('production.scan.report', { code: 'BN-7K-000003-M', good: 3 })
    await queue.sync()
    expect(queue.getSnapshot()).toMatchObject({ problem: null, sending: false })
    expect(queue.getSnapshot().items[0]!.state).toBe('recorded')
  })
})
