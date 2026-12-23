import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { HURT_AGAIN_MS, SEND_LIMIT_MS } from './model'
import { FloorQueue } from './queue'
import { memoryStorage } from './storage'

/**
 * The call for a person hurt waits for nothing: a send that hangs on weak Wi-Fi, a send that fails, a storm of other actions. And no request
 * holds the queue for ever.
 */
type Sent = { readonly seqs: number[]; readonly kinds: string[] }

/** An office that answers, hangs (until it is given up) or fails, as `how` says for each send. */
function office(how: (sent: Sent) => 'answers' | 'hangs' | 'fails' | 'signedOut', reports: () => 'answers' | 'fails' | 'refuses' | Promise<'answers'> = () => 'answers') {
  const sends: Sent[] = []
  /** What the device sent by itself, with no person. */
  const alone: string[] = []
  /** The reports of accidents it sent by itself: whose and from when; `reports` says what the office does with each. */
  const told: { clientEventId: string; workerId: string; occurredAt: string }[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (path === '/production/calls/device/hurt' && method === 'POST') {
      const { clientEventId, sentAt } = options.body as { clientEventId: string; sentAt: string }
      expect(Object.keys(options.body as object).sort()).toEqual(['clientEventId', 'occurredAt', 'sentAt'])
      // The clock of this device now: the office puts a wrong one right.
      expect(sentAt).toBe(new Date().toISOString())
      alone.push(clientEventId)
      return { call: { id: `call-${clientEventId}` } } as T
    }
    if (path === '/floor/sync/device' && method === 'POST') {
      const { event, sentAt } = options.body as { event: { clientEventId: string; seq: number; kind: string; workerId: string; occurredAt: string }; sentAt: string }
      expect([Object.keys(options.body as object).sort(), sentAt, event.kind]).toEqual([['event', 'sentAt'], new Date().toISOString(), 'safety.incident.report'])
      told.push({ clientEventId: event.clientEventId, workerId: event.workerId, occurredAt: event.occurredAt })
      const what = await reports()
      if (what === 'fails') throw new Error('no network')
      const refusal = what === 'refuses' ? { id: 'r1', code: 'CONFLICT', message: 'Made-up', fix: 'Made-up', final: false } : null
      return { serverTime: new Date(0).toISOString(), clock: null, event: { clientEventId: event.clientEventId, seq: event.seq, kind: event.kind, status: refusal ? 'refused' : 'accepted', serverTime: refusal ? null : new Date(0).toISOString(), result: refusal ? null : { type: 'Incident', id: 'i1' }, refusal } } as T
    }
    if (path !== '/floor/sync' || method !== 'POST') return { serverTime: new Date(0).toISOString(), lastRecordedAt: null, subject: 'WORKER', refused: [], othersRefused: 0 } as T
    const events = (options.body as { events: { clientEventId: string; seq: number; kind: string }[] }).events
    const sent = { seqs: events.map((event) => event.seq), kinds: events.map((event) => event.kind) }
    sends.push(sent)
    const what = how(sent)
    if (what === 'hangs') return new Promise<T>((_, reject) => options.signal?.addEventListener('abort', () => reject(options.signal!.reason)))
    if (what === 'fails') throw new Error('no network')
    if (what === 'signedOut') throw new ApiError('signed_out', 401, 'unauthenticated', 'Signed out.')
    return { serverTime: new Date(0).toISOString(), clock: null, events: events.map((event) => ({ ...event, status: 'accepted', serverTime: new Date(0).toISOString(), result: { type: 'X', id: String(event.seq) }, refusal: null })), blocks: null } as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => new Uint8Array() }
  let ids = 0
  const queue = new FloorQueue(memoryStorage(), api, { newId: () => `evt-${String(++ids).padStart(8, '0')}`, lock: (work) => work() })
  return { queue, sends, alone, told, stateOf: (seq: number) => queue.getSnapshot().items.find((item) => item.seq === seq)?.state }
}
const ready = async (queue: FloorQueue) => {
  await queue.start()
  queue.setOnline(true)
  queue.setContext({ deviceId: 'd', workerId: 'w', numberKinds: [] })
}
const settle = () => vi.advanceTimersByTimeAsync(5)
const HURT = { code: 'SAFETY' }

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('the call for a person hurt', () => {
  it('goes at once in a request of its own while another send hangs', async () => {
    const { queue, sends, stateOf } = office((sent) => (sent.kinds.includes('andon.call.send') ? 'answers' : 'hangs'))
    await ready(queue)
    await queue.enqueue('production.scan.report', { code: 'x', good: 1 })
    await settle()
    expect(sends).toHaveLength(1)
    await queue.enqueue('andon.call.send', HURT)
    await settle()
    expect(sends[1]).toEqual({ seqs: [2], kinds: ['andon.call.send'] })
    expect([stateOf(1), stateOf(2)]).toEqual(['waiting', 'recorded'])
  })

  it('that hangs or fails is given up after eight seconds and sent again, until the office has it', async () => {
    let tries = 0
    const { queue, sends, stateOf } = office(() => (++tries === 1 ? 'hangs' : tries < 4 ? 'fails' : 'answers'))
    await ready(queue)
    await queue.enqueue('andon.call.send', HURT)
    await settle()
    expect(stateOf(1)).toBe('waiting')
    await vi.advanceTimersByTimeAsync(SEND_LIMIT_MS + 3 * HURT_AGAIN_MS + 50)
    expect(sends.length).toBeGreaterThanOrEqual(4)
    expect(sends.every((sent) => sent.seqs.length === 1)).toBe(true)
    expect(stateOf(1)).toBe('recorded')
    expect(queue.getSnapshot()).toMatchObject({ sending: false, problem: null })
  })

  it('two people hurt: the call of one that hangs does not hold the other one', async () => {
    const { queue, stateOf } = office((sent) => (sent.seqs.includes(1) ? 'hangs' : 'answers'))
    await ready(queue)
    await queue.enqueue('andon.call.send', HURT)
    await queue.enqueue('andon.call.send', HURT)
    await settle()
    expect([stateOf(1), stateOf(2)]).toEqual(['waiting', 'recorded'])
  })

  it('is sent once at a time: a second beat of the queue does not send it again beside itself', async () => {
    const { queue, sends } = office(() => 'hangs')
    await ready(queue)
    await queue.enqueue('andon.call.send', HURT)
    void queue.sync()
    void queue.sync()
    await settle()
    expect(sends).toHaveLength(1)
  })
})

describe('the call for a person hurt when nobody is signed in', () => {
  it('pressed with no network, then signed out by the idle time, then the network is back: the device sends it; it is never recorded before', async () => {
    const { queue, sends, alone, stateOf } = office(() => 'answers')
    await ready(queue)
    queue.setOnline(false)
    const item = await queue.enqueue('andon.call.send', HURT)
    await queue.enqueue('production.scan.report', { code: 'x', good: 1 })
    await settle()
    expect(stateOf(1)).toBe('waiting')
    queue.setContext({ deviceId: 'd', workerId: null, numberKinds: [] })
    await settle()
    expect([stateOf(1), alone.length]).toEqual(['waiting', 0])
    queue.setOnline(true)
    await settle()
    expect(alone).toEqual([item.clientEventId])
    expect(stateOf(1)).toBe('recorded')
    // Nothing else goes without its person.
    expect(sends).toEqual([])
    expect(stateOf(2)).toBe('waiting')
  })

  it('the office ended the session: the same try goes on by the device alone, with the same id', async () => {
    const { queue, alone, stateOf } = office(() => 'signedOut')
    await ready(queue)
    const item = await queue.enqueue('andon.call.send', HURT)
    await settle()
    expect(alone).toEqual([item.clientEventId])
    expect(stateOf(1)).toBe('recorded')
  })

  it('pressed on the sign-in page: kept, sent by the device alone, also when somebody signs in meanwhile', async () => {
    const { queue, sends, alone, stateOf } = office(() => 'answers')
    await queue.start()
    queue.setOnline(false)
    queue.setContext({ deviceId: 'd', workerId: null, numberKinds: [] })
    const item = await queue.keepHurt()
    expect(item.workerId).toBe('')
    queue.setContext({ deviceId: 'd', workerId: 'w', numberKinds: [] })
    queue.setOnline(true)
    await settle()
    expect(alone).toEqual([item.clientEventId])
    expect([stateOf(1), sends.length]).toEqual(['recorded', 0])
  })
})

describe('the report of an accident when nobody is signed in', () => {
  const REPORT = { kind: 'INJURY', place: 'Made-up hall', people: [{ who: 'ME', involvement: 'INJURED' }] }
  /** Reported with no network, then the person's session ended. */
  const kept = async (made: ReturnType<typeof office>) => {
    await ready(made.queue)
    made.queue.setOnline(false)
    const item = await made.queue.enqueue('safety.incident.report', REPORT)
    await made.queue.enqueue('production.scan.report', { code: 'x', good: 1 })
    made.queue.setContext({ deviceId: 'd', workerId: null, numberKinds: [] })
    await settle()
    expect([made.told, made.stateOf(1)]).toEqual([[], 'waiting'])
    return item
  }

  it('the network is back: the device sends it by itself, with who pressed it and when; nothing else goes without its person', async () => {
    const made = office(() => 'answers')
    const item = await kept(made)
    await vi.advanceTimersByTimeAsync(60_000)
    made.queue.setOnline(true)
    await settle()
    expect(made.told).toEqual([{ clientEventId: item.clientEventId, workerId: 'w', occurredAt: item.occurredAt }])
    expect([made.stateOf(1), made.stateOf(2), made.sends.length]).toEqual(['recorded', 'waiting', 0])
  })

  it('no answer: it stays on the device and is tried again until the office has it; refused: it stays too, and is no longer pushed', async () => {
    let answers = false
    const made = office(() => 'answers', () => (answers ? 'answers' : 'fails'))
    await kept(made)
    made.queue.setOnline(true)
    await settle()
    expect([made.stateOf(1), made.told.length, made.queue.getSnapshot().problem]).toEqual(['waiting', 1, 'unavailable'])
    answers = true
    await vi.advanceTimersByTimeAsync(HURT_AGAIN_MS + 5)
    expect([made.stateOf(1), made.told.length, made.queue.getSnapshot().problem]).toEqual(['recorded', 2, null])

    const refused = office(() => 'answers', () => 'refuses')
    await kept(refused)
    refused.queue.setOnline(true)
    await vi.advanceTimersByTimeAsync(3 * HURT_AGAIN_MS)
    expect([refused.stateOf(1), refused.told.length]).toEqual(['refused', 1])
  })

  it('somebody signs in while it is on its way: the queue does not send it a second time', async () => {
    let done: (what: 'answers') => void = () => undefined
    const made = office(() => 'answers', () => new Promise((resolve) => (done = resolve)))
    await kept(made)
    made.queue.setOnline(true)
    await settle()
    made.queue.setContext({ deviceId: 'd', workerId: 'w', numberKinds: [] })
    await settle()
    expect(made.sends.flatMap((sent) => sent.kinds)).toEqual(['production.scan.report'])
    done('answers')
    await settle()
    expect([made.stateOf(1), made.told.length]).toEqual(['recorded', 1])
  })

  it('the office ended the session: it goes on by the device alone', async () => {
    const made = office(() => 'signedOut')
    await ready(made.queue)
    await made.queue.enqueue('safety.incident.report', REPORT)
    await settle()
    expect([made.told.length, made.stateOf(1), made.queue.getSnapshot().problem]).toEqual([1, 'recorded', 'signedOut'])
  })

  it('with somebody signed in it goes with the queue, not alone', async () => {
    const made = office(() => 'answers')
    await ready(made.queue)
    await made.queue.enqueue('safety.incident.report', REPORT)
    await settle()
    expect([made.told, made.stateOf(1)]).toEqual([[], 'recorded'])
  })
})

describe('every other send', () => {
  it('that hangs is given up, and the queue goes on with the next beat', async () => {
    let first = true
    const { queue, sends, stateOf } = office(() => (first ? ((first = false), 'hangs') : 'answers'))
    await ready(queue)
    await queue.enqueue('production.scan.report', { code: 'x', good: 1 })
    await vi.advanceTimersByTimeAsync(SEND_LIMIT_MS + 50)
    expect(queue.getSnapshot()).toMatchObject({ sending: false, problem: 'unavailable' })
    void queue.sync()
    await settle()
    expect(sends).toHaveLength(2)
    expect(stateOf(1)).toBe('recorded')
  })
})
