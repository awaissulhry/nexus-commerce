import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { HURT_AGAIN_MS, SEND_LIMIT_MS } from './model'
import { FloorQueue } from './queue'
import { memoryStorage } from './storage'

/**
 * The call for a person hurt waits for nothing: a send that hangs on weak Wi-Fi, a send that fails, a storm of other actions. And no request
 * holds the queue for ever.
 */
type Sent = { readonly seqs: number[]; readonly kinds: string[] }

/** An office that answers, hangs (until it is given up) or fails, as `how` says for each send. */
function office(how: (sent: Sent) => 'answers' | 'hangs' | 'fails') {
  const sends: Sent[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (path !== '/floor/sync' || method !== 'POST') return { serverTime: new Date(0).toISOString(), lastRecordedAt: null, subject: 'WORKER', refused: [], othersRefused: 0 } as T
    const events = (options.body as { events: { clientEventId: string; seq: number; kind: string }[] }).events
    const sent = { seqs: events.map((event) => event.seq), kinds: events.map((event) => event.kind) }
    sends.push(sent)
    const what = how(sent)
    if (what === 'hangs') return new Promise<T>((_, reject) => options.signal?.addEventListener('abort', () => reject(options.signal!.reason)))
    if (what === 'fails') throw new Error('no network')
    return { serverTime: new Date(0).toISOString(), clock: null, events: events.map((event) => ({ ...event, status: 'accepted', serverTime: new Date(0).toISOString(), result: { type: 'X', id: String(event.seq) }, refusal: null })), blocks: null } as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => new Uint8Array() }
  let ids = 0
  const queue = new FloorQueue(memoryStorage(), api, { newId: () => `evt-${String(++ids).padStart(8, '0')}`, lock: (work) => work() })
  return { queue, sends, stateOf: (seq: number) => queue.getSnapshot().items.find((item) => item.seq === seq)?.state }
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
