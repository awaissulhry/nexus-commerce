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

describe('a call for help goes first, whoever pressed and whatever waits or fails before it', () => {
  const call = (seq: number, workerId: string): QueueItem => ({ ...item(seq, workerId), kind: 'andon.call.send', payload: { typeId: 'safety' } })
  const step = (seq: number, workerId: string): QueueItem => ({ ...item(seq, workerId), kind: 'andon.call.answer', payload: { callId: 'c', step: 'SOLVED' } })
  const eventsOf = (one: Call) => (one.body as { events: { seq: number; kind: string }[] }).events
  const sends = (calls: readonly Call[]) => calls.filter((one) => one.path === '/floor/sync' && one.method === 'POST').map(eventsOf)
  async function run(items: QueueItem[], answer: (one: Call) => unknown) {
    const made = newQueue(memoryStorage({ items, meta: { ...EMPTY_META, nextSeq: items.length + 1 } }), (one) => (one.path === '/floor/sync' && one.method === 'POST' ? answer(one) : mine))
    await made.queue.start()
    made.queue.setContext({ deviceId: DEVICE, workerId: BEA, numberKinds: [] })
    made.queue.setOnline(true)
    await made.queue.sync()
    return { queue: made.queue, sent: sends(made.calls), stateOf: (seq: number) => made.queue.getSnapshot().items.find((entry) => entry.seq === seq)!.state }
  }

  it('60 actions of an absent person wait; the call they pressed after them is recorded at once, in a send of its own', async () => {
    const { sent, stateOf } = await run([...Array.from({ length: 60 }, (_, index) => item(index + 1, ADA)), call(61, ADA)], (one) => {
      const answer = syncAnswer(one, ADA)
      return { ...answer, events: answer.events.map((event) => (event.kind === 'andon.call.send' ? { ...event, status: 'accepted', serverTime: answer.serverTime, result: { type: 'HelpCall', id: 'call-1' } } : event)) }
    })
    expect(sent[0]!.map((event) => event.seq)).toEqual([61])
    expect(stateOf(61)).toBe('recorded')
    expect([stateOf(1), stateOf(60)]).toEqual(['waiting', 'waiting'])
  })

  it('an older action that makes the office fail each time does not hold the call back', async () => {
    const { queue, sent, stateOf } = await run([item(1, BEA), call(2, ADA)], (one) => (eventsOf(one).some((event) => event.seq === 1) ? new ApiError('internal', 500, 'internal', 'The office failed.') : syncAnswer(one)))
    expect(sent[0]!.map((event) => event.seq)).toEqual([2])
    expect([stateOf(1), stateOf(2)]).toEqual(['waiting', 'recorded'])
    expect(queue.getSnapshot().problem).toBe('unavailable')
  })

  it('a call that fails is kept and holds nothing else back', async () => {
    const { queue, stateOf } = await run([call(1, ADA), item(2, BEA)], (one) => (eventsOf(one).some((event) => event.kind === 'andon.call.send') ? new ApiError('internal', 500, 'internal', 'The office failed.') : syncAnswer(one)))
    expect([stateOf(1), stateOf(2)]).toEqual(['waiting', 'recorded'])
    expect(queue.getSnapshot().problem).toBe('unavailable')
  })

  it('of two calls sent together one fails: the other one is said to be out, and only the failing one stays', async () => {
    const { sent, stateOf } = await run([step(1, ADA), call(2, ADA), call(3, BEA)], (one) => (eventsOf(one).some((event) => event.seq === 2) ? new ApiError('internal', 500, 'internal', 'The office failed.') : syncAnswer(one)))
    expect(sent.slice(0, 4).map((events) => events.map((event) => event.seq))).toEqual([[1, 2, 3], [2], [3], [1]])
    expect([stateOf(1), stateOf(2), stateOf(3)]).toEqual(['recorded', 'waiting', 'recorded'])
  })

  it('the steps of the calls before it go with it, as far as there is room; a step after it goes with the rest', () => {
    const steps = Array.from({ length: 60 }, (_, index) => step(index + 1, ADA))
    const send = nextSend([...steps, call(61, ADA), step(62, BEA)], DEVICE, 50, BEA)
    expect(send).toHaveLength(50)
    expect(send.at(-1)!.seq).toBe(61)
    expect(nextSend([item(1, ADA), step(2, BEA), call(3, ADA), step(4, BEA)], DEVICE, 50, BEA).map((entry) => entry.seq)).toEqual([2, 3])
    expect(nextSend([item(1, ADA), call(2, ADA)], DEVICE, 50, BEA, new Set([item(2, ADA).clientEventId])).map((entry) => entry.seq)).toEqual([1])
  })
})

describe('the report that somebody was hurt waits for nobody either', () => {
  const report = (seq: number, who: string): QueueItem => ({ ...item(seq, who), kind: 'safety.incident.report' })
  const step = (seq: number, who: string): QueueItem => ({ ...item(seq, who), kind: 'andon.call.answer', payload: { callId: 'c', step: 'SOLVED' } })
  const call = (seq: number, who: string): QueueItem => ({ ...item(seq, who), kind: 'andon.call.send', payload: { typeId: 'safety' } })

  it('goes before everything of anybody, behind the calls; the steps of calls go only with a call', () => {
    expect(nextSend([item(1, BEA), report(2, ADA), step(3, BEA), item(4, BEA)], DEVICE, 50, BEA).map((entry) => entry.seq)).toEqual([2])
    expect(nextSend([report(1, ADA), step(2, BEA), item(3, BEA), call(4, ADA)], DEVICE, 50, BEA).map((entry) => entry.seq)).toEqual([1, 2, 4])
    // More than one send holds: the calls take the places first.
    expect(nextSend([report(1, ADA), call(2, BEA), call(3, BEA)], DEVICE, 2, BEA).map((entry) => entry.seq)).toEqual([2, 3])
  })

  const eventsOf = (one: Call) => (one.body as { events: { seq: number; kind: string }[] }).events
  async function run(items: QueueItem[], answer: (one: Call) => unknown) {
    const made = newQueue(memoryStorage({ items, meta: { ...EMPTY_META, nextSeq: items.length + 1 } }), (one) => (one.path === '/floor/sync' && one.method === 'POST' ? answer(one) : mine))
    await made.queue.start()
    made.queue.setContext({ deviceId: DEVICE, workerId: BEA, numberKinds: [] })
    made.queue.setOnline(true)
    await made.queue.sync()
    const sent = made.calls.filter((one) => one.path === '/floor/sync' && one.method === 'POST').map((one) => eventsOf(one).map((event) => event.seq))
    return { sent, stateOf: (seq: number) => made.queue.getSnapshot().items.find((entry) => entry.seq === seq)!.state }
  }
  const scans = [item(2, BEA), item(3, BEA), item(4, BEA)]
  const refusing = (final: boolean) => (one: Call) => {
    const answer = syncAnswer(one)
    return { ...answer, events: answer.events.map((event) => (event.kind === 'safety.incident.report' ? { ...event, status: 'refused', serverTime: null, result: null, refusal: { id: 'r1', code: 'CONFLICT', message: 'Made-up', fix: 'Made-up', final } } : event)) }
  }
  const failing = (seq: number) => (one: Call) => (eventsOf(one).some((event) => event.seq === seq) ? new ApiError('internal', 500, 'internal', 'The office failed.') : syncAnswer(one))

  it.each([['may pass later', false], ['for good', true]] as const)('refused %s: everybody’s scans go right after it', async (_words, final) => {
    const { sent, stateOf } = await run([report(1, ADA), ...scans], refusing(final))
    expect(sent.slice(0, 2)).toEqual([[1], [2, 3, 4]])
    expect([1, 2, 3, 4].map(stateOf)).toEqual(['refused', 'recorded', 'recorded', 'recorded'])
  })

  it('the office fails on it each time: it stays, and the scans go', async () => {
    const { sent, stateOf } = await run([report(1, ADA), ...scans], failing(1))
    expect(sent.slice(0, 2)).toEqual([[1], [2, 3, 4]])
    expect([1, 2, 3, 4].map(stateOf)).toEqual(['waiting', 'recorded', 'recorded', 'recorded'])
  })

  it('it fails beside a call: each goes alone, the call first, then the scans', async () => {
    const { sent, stateOf } = await run([report(1, ADA), ...scans, call(5, ADA)], failing(1))
    expect(sent.slice(0, 4)).toEqual([[1, 5], [5], [1], [2, 3, 4]])
    expect([1, 2, 3, 4, 5].map(stateOf)).toEqual(['waiting', 'recorded', 'recorded', 'recorded', 'recorded'])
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
