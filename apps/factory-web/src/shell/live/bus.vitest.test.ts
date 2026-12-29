import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiAnswers, createLiveBus, LIVE_PROBE_TIMEOUT_MS, parseLiveData, type LiveChange, type LiveSource } from './bus'

/** A stand-in for the browser's EventSource: the test fires its events. */
class FakeSource implements LiveSource {
  readyState = 0
  closed = false
  readonly handlers = new Map<string, Set<(event: MessageEvent<string>) => void>>()
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set())
    this.handlers.get(type)!.add(listener)
  }
  removeEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.handlers.get(type)?.delete(listener)
  }
  close() {
    this.closed = true
  }
  fire(type: string, data = '') {
    for (const listener of this.handlers.get(type) ?? []) listener({ data } as MessageEvent<string>)
  }
}

/** gh-b-2: the answers of the API's `probe` settle in a few microtasks. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

function harness(extra: { connectTimeoutMs?: number; reopenMs?: number; api?: { answers: boolean; asked: number } } = {}) {
  const sources: FakeSource[] = []
  const timers = new Map<number, () => void>()
  const every: number[] = []
  const api = extra.api
  let next = 1
  const bus = createLiveBus({
    open: () => {
      const source = new FakeSource()
      sources.push(source)
      return source
    },
    pollMs: 30_000,
    graceMs: 0,
    connectTimeoutMs: extra.connectTimeoutMs ?? 0,
    reopenMs: extra.reopenMs ?? 30_000,
    ...(api
      ? {
          probe: async () => {
            api.asked += 1
            return api.answers
          },
        }
      : {}),
    setInterval: (run, ms) => {
      const id = next++
      timers.set(id, run)
      every.push(ms)
      return id
    },
    clearInterval: (id) => timers.delete(id as number),
  })
  return { bus, sources, timers, every, tick: () => [...timers.values()].forEach((run) => run()) }
}

describe('one live bus per browser tab (B-W2b-05, COL-077)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens ONE connection for every listener of the tab, and closes it with the last', () => {
    const { bus, sources } = harness()
    const seenA: LiveChange[] = []
    const seenB: LiveChange[] = []
    const offA = bus.subscribe({ onChange: (change) => seenA.push(change) })
    const offB = bus.subscribe({ onChange: (change) => seenB.push(change) })
    expect(sources).toHaveLength(1)
    expect(bus.opened()).toBe(1)
    sources[0]!.fire('ready')
    expect(bus.state()).toBe('live')
    sources[0]!.fire('change', JSON.stringify({ type: 'notification.created', companyId: 'c1', siteId: null, fields: { id: 'n1' } }))
    expect(seenA).toEqual([{ type: 'notification.created', companyId: 'c1', siteId: null, fields: { id: 'n1' } }])
    expect(seenB).toEqual(seenA)
    offA()
    expect(sources[0]!.closed).toBe(false)
    offB()
    expect(sources[0]!.closed).toBe(true)
    // A new listener later opens a new connection (one at a time).
    bus.subscribe({})
    expect(sources).toHaveLength(2)
  })

  it('says its state in words and tells every listener to read again after a break (nothing is replayed)', async () => {
    const { bus, sources } = harness({ api: { answers: false, asked: 0 } })
    let resyncs = 0
    const states: string[] = []
    bus.watch(() => states.push(bus.state()))
    bus.subscribe({ onResync: () => (resyncs += 1) })
    expect(bus.state()).toBe('connecting')
    sources[0]!.fire('ready')
    expect(resyncs).toBe(0) // the first `ready` is the first read
    sources[0]!.fire('error')
    expect(bus.state()).toBe('connecting') // down: the API is asked
    await settle()
    expect(bus.state()).toBe('offline') // it does not answer
    sources[0]!.fire('ready')
    expect(resyncs).toBe(1)
    expect(states).toEqual(['live', 'connecting', 'offline', 'live'])
  })

  it('keeps ONE fallback poll for the tab while the stream is down, and stops it when it is live again', () => {
    const { bus, sources, timers, tick } = harness()
    let resyncs = 0
    bus.subscribe({ onResync: () => (resyncs += 1) })
    bus.subscribe({ onResync: () => (resyncs += 1) })
    sources[0]!.fire('ready')
    expect(timers.size).toBe(0)
    sources[0]!.fire('error')
    expect(timers.size).toBe(1)
    tick()
    expect(resyncs).toBe(2) // one poll, each listener reads again
    sources[0]!.fire('ready')
    expect(timers.size).toBe(0)
  })

  it('keeps the connection for a moment after the last listener left, so the next page takes it over', async () => {
    const sources: FakeSource[] = []
    const bus = createLiveBus({ open: () => (sources.push(new FakeSource()), sources[sources.length - 1]!), graceMs: 20 })
    const off = bus.subscribe({})
    off()
    bus.subscribe({})
    expect(sources).toHaveLength(1)
    expect(sources[0]!.closed).toBe(false)
    const off2 = bus.subscribe({})
    off2()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(sources[0]!.closed).toBe(false) // one listener is still there
  })

  // gh-b-2 (glitch hunt 12-07, BASE B1): the own server's quick tunnel has no server-sent events.
  it('gh-b-2: a stream that never connected still polls every pollMs (and is not "offline" while the API answers)', async () => {
    const api = { answers: true, asked: 0 }
    const { bus, sources, timers, every, tick } = harness({ api })
    let resyncs = 0
    bus.subscribe({ onResync: () => (resyncs += 1) })
    sources[0]!.fire('error')
    await settle()
    expect(bus.state()).toBe('connecting')
    expect(timers.size).toBe(1)
    expect(every).toEqual([30_000])
    tick()
    await settle()
    tick()
    await settle()
    expect(resyncs).toBe(2)
    expect(bus.state()).toBe('connecting')
    sources[0]!.fire('error') // the browser's own retries ask the API no more often than the poll
    sources[0]!.fire('error')
    expect(api.asked).toBe(3)
  })

  // gh-b-2 (lead 43): the state is honest — `offline` (the frame's "Updates paused", the portal's "No connection", the actions held)
  // only when the API itself does not answer.
  it('gh-b-2: a lost stream while the API answers is not offline: the poll reads, nothing is held', async () => {
    const { bus, sources, timers, tick } = harness({ api: { answers: true, asked: 0 } })
    let resyncs = 0
    bus.subscribe({ onResync: () => (resyncs += 1) })
    sources[0]!.fire('ready')
    sources[0]!.fire('error')
    await settle()
    expect(bus.state()).toBe('connecting')
    expect(timers.size).toBe(1)
    tick()
    await settle()
    expect(resyncs).toBe(1)
    expect(bus.state()).toBe('connecting')
  })

  it('gh-b-2: the API stops answering while the stream is down → offline at the next poll; answering again → not offline', async () => {
    const api = { answers: true, asked: 0 }
    const { bus, sources, tick } = harness({ api })
    bus.subscribe({})
    sources[0]!.fire('error') // the tunnel: never live
    await settle()
    expect(bus.state()).toBe('connecting')
    api.answers = false
    tick()
    await settle()
    expect(bus.state()).toBe('offline')
    api.answers = true
    tick()
    await settle()
    expect(bus.state()).toBe('connecting')
  })

  it('while the API does not answer nobody is told to read, however long; as soon as it answers all are told, once', async () => {
    const api = { answers: true, asked: 0 }
    const { bus, sources, tick } = harness({ api })
    let reads = 0
    bus.subscribe({ onResync: () => void (reads += 1) })
    sources[0]!.fire('ready')
    api.answers = false
    sources[0]!.fire('error')
    await settle()
    for (let i = 0; i < 10; i += 1) {
      tick()
      await settle()
    }
    expect([bus.state(), reads]).toEqual(['offline', 0])
    api.answers = true
    tick()
    await settle()
    expect([bus.state(), reads]).toEqual(['connecting', 1])
    // The stream itself comes back: read once more, and the turn that was waiting is not made up for.
    api.answers = false
    tick()
    await settle()
    sources[0]!.fire('ready')
    expect([bus.state(), reads]).toEqual(['live', 2])
    api.answers = true
    sources[0]!.fire('error')
    await settle()
    expect([bus.state(), reads]).toEqual(['connecting', 2])
  })

  it('the last page leaves while the turn waits for an answer: the next page is not told to read what it has just read', async () => {
    const api = { answers: false, asked: 0 }
    const { bus, sources, tick } = harness({ api })
    const leave = bus.subscribe({})
    sources[0]!.fire('error')
    await settle()
    tick()
    await settle()
    leave()
    api.answers = true
    let reads = 0
    bus.subscribe({ onResync: () => void (reads += 1) })
    sources.at(-1)!.fire('error')
    await settle()
    expect([bus.state(), reads]).toEqual(['connecting', 0])
  })

  it('the API stops answering between two turns: the turn asks first, so no page reads into the void', async () => {
    const api = { answers: true, asked: 0 }
    const { bus, sources, tick } = harness({ api })
    let reads = 0
    bus.subscribe({ onResync: () => void (reads += 1) })
    sources[0]!.fire('error')
    await settle()
    tick()
    await settle()
    expect(reads).toBe(1)
    api.answers = false
    tick()
    await settle()
    expect([bus.state(), reads]).toEqual(['offline', 1])
  })

  it('gh-b-2: an answer that comes after the last listener left changes nothing', async () => {
    let answer: (answers: boolean) => void = () => {}
    const sources: FakeSource[] = []
    const bus = createLiveBus({
      open: () => (sources.push(new FakeSource()), sources[sources.length - 1]!),
      graceMs: 0,
      connectTimeoutMs: 0,
      probe: () => new Promise<boolean>((resolve) => (answer = resolve)),
      setInterval: () => 1,
      clearInterval: () => {},
    })
    const off = bus.subscribe({})
    sources[0]!.fire('ready')
    sources[0]!.fire('error')
    off()
    answer(false)
    await settle()
    expect(bus.state()).toBe('connecting')
  })

  it('gh-b-2: a stream that never speaks is let go after the connect timeout: the poll, a new try later that reads again on ready', () => {
    vi.useFakeTimers()
    const { bus, sources, timers, tick } = harness({ connectTimeoutMs: 10_000, reopenMs: 30_000 })
    let resyncs = 0
    bus.subscribe({ onResync: () => (resyncs += 1) })
    expect(bus.state()).toBe('connecting')
    vi.advanceTimersByTime(9_999)
    expect(bus.state()).toBe('connecting')
    vi.advanceTimersByTime(1)
    expect(bus.state()).toBe('connecting') // never live: nothing paused, nothing held
    expect(sources[0]!.closed).toBe(true) // it holds no connection of the server's
    expect(timers.size).toBe(1)
    tick()
    expect(resyncs).toBe(1)
    vi.advanceTimersByTime(30_000)
    expect(sources).toHaveLength(2)
    expect(bus.opened()).toBe(2)
    sources[1]!.fire('ready')
    expect(bus.state()).toBe('live')
    expect(timers.size).toBe(0)
    expect(resyncs).toBe(2) // live after a break: every listener reads again
  })

  it('gh-b-2: an open but quiet stream is kept after the connect timeout; the poll runs meanwhile', () => {
    vi.useFakeTimers()
    const { bus, sources, timers } = harness({ connectTimeoutMs: 10_000 })
    bus.subscribe({})
    sources[0]!.readyState = 1
    vi.advanceTimersByTime(10_000)
    expect(sources[0]!.closed).toBe(false)
    expect(timers.size).toBe(1)
    sources[0]!.fire('ready')
    expect(bus.state()).toBe('live')
    expect(timers.size).toBe(0)
  })

  it('gh-b-2: a stream the browser closed for good (an HTTP error) opens again after a growing wait', async () => {
    vi.useFakeTimers()
    const { bus, sources, timers } = harness({ reopenMs: 30_000, api: { answers: false, asked: 0 } })
    let resyncs = 0
    bus.subscribe({ onResync: () => (resyncs += 1) })
    sources[0]!.fire('ready')
    sources[0]!.readyState = 2
    sources[0]!.fire('error')
    await settle()
    expect(bus.state()).toBe('offline') // the web's 502 while the API restarts: the API does not answer
    expect(sources[0]!.closed).toBe(true)
    expect(timers.size).toBe(1) // the poll meanwhile
    vi.advanceTimersByTime(30_000)
    expect(sources).toHaveLength(2)
    sources[1]!.readyState = 2
    sources[1]!.fire('error')
    vi.advanceTimersByTime(30_000)
    expect(sources).toHaveLength(2) // the second wait is longer
    vi.advanceTimersByTime(30_000)
    expect(sources).toHaveLength(3)
    sources[2]!.fire('ready')
    expect(bus.state()).toBe('live')
    expect(resyncs).toBe(1)
  })

  it('gh-b-2: offline (the API does not answer) stays offline through a silent new try — no blink that lifts the holds', async () => {
    vi.useFakeTimers()
    const states: string[] = []
    const { bus, sources, timers } = harness({ connectTimeoutMs: 10_000, reopenMs: 30_000, api: { answers: false, asked: 0 } })
    bus.subscribe({})
    bus.watch(() => states.push(bus.state()))
    sources[0]!.fire('ready')
    sources[0]!.readyState = 2
    sources[0]!.fire('error')
    await settle()
    expect(bus.state()).toBe('offline')
    vi.advanceTimersByTime(30_000)
    expect(sources).toHaveLength(2)
    expect(bus.state()).toBe('offline') // a new try is not an answer
    vi.advanceTimersByTime(10_000)
    expect(sources[1]!.closed).toBe(true) // the new try said nothing: let go again
    expect(bus.state()).toBe('offline')
    expect(timers.size).toBe(1)
    expect(states).toEqual(['live', 'connecting', 'offline'])
  })

  it('stays offline where there is no stream (a server render, an old browser)', () => {
    const bus = createLiveBus({ open: null })
    bus.subscribe({})
    expect(bus.state()).toBe('offline')
    expect(bus.opened()).toBe(0)
  })

  it('gh-b-2: the API answers unless the web cannot reach it (502), a gateway says 503 / 504, or nothing comes in time', async () => {
    const answer = (status: number) => vi.fn(async () => new Response(null, { status }))
    for (const [status, answers] of [[200, true], [401, true], [500, true], [502, false], [503, false], [504, false]] as const) {
      vi.stubGlobal('fetch', answer(status))
      expect(await apiAnswers()).toBe(answers)
    }
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    expect(await apiAnswers()).toBe(false)
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))),
    )
    const late = apiAnswers()
    vi.advanceTimersByTime(LIVE_PROBE_TIMEOUT_MS)
    expect(await late).toBe(false)
    vi.unstubAllGlobals()
  })

  it('gh-b-29: the API check reads its answer to the end (an unread body holds the browser connection)', async () => {
    let read = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ status: 200, arrayBuffer: async () => ((read += 1), new ArrayBuffer(0)) }) as unknown as Response),
    )
    expect(await apiAnswers()).toBe(true)
    expect(read).toBe(1)
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 502, arrayBuffer: async () => Promise.reject(new Error('reset')) }) as unknown as Response))
    expect(await apiAnswers()).toBe(false) // a body that fails to read changes nothing
    vi.unstubAllGlobals()
  })

  it('reads a change message; anything else is not one', () => {
    expect(parseLiveData('{"type":"x"}')).toEqual({ type: 'x', fields: {}, companyId: null, siteId: null })
    expect(parseLiveData('{"fields":{}}')).toBeNull()
    expect(parseLiveData('not json')).toBeNull()
  })
})
