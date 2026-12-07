import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveBus, parseLiveData, type LiveChange, type LiveSource } from './bus'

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

function harness(extra: { connectTimeoutMs?: number; reopenMs?: number } = {}) {
  const sources: FakeSource[] = []
  const timers = new Map<number, () => void>()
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
    setInterval: (run) => {
      const id = next++
      timers.set(id, run)
      return id
    },
    clearInterval: (id) => timers.delete(id as number),
  })
  return { bus, sources, timers, tick: () => [...timers.values()].forEach((run) => run()) }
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

  it('says its state in words and tells every listener to read again after a break (nothing is replayed)', () => {
    const { bus, sources } = harness()
    let resyncs = 0
    const states: string[] = []
    bus.watch(() => states.push(bus.state()))
    bus.subscribe({ onResync: () => (resyncs += 1) })
    expect(bus.state()).toBe('connecting')
    sources[0]!.fire('ready')
    expect(resyncs).toBe(0) // the first `ready` is the first read
    sources[0]!.fire('error')
    expect(bus.state()).toBe('offline')
    sources[0]!.fire('ready')
    expect(resyncs).toBe(1)
    expect(states).toEqual(['live', 'offline', 'live'])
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
  it('gh-b-2: an error before any ready still starts the fallback poll (and is not "offline": nothing was lost)', () => {
    const { bus, sources, timers, tick } = harness()
    let resyncs = 0
    bus.subscribe({ onResync: () => (resyncs += 1) })
    sources[0]!.fire('error')
    expect(bus.state()).toBe('connecting')
    expect(timers.size).toBe(1)
    tick()
    expect(resyncs).toBe(1)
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

  it('gh-b-2: a stream the browser closed for good (an HTTP error) opens again after a growing wait', () => {
    vi.useFakeTimers()
    const { bus, sources, timers } = harness({ reopenMs: 30_000 })
    let resyncs = 0
    bus.subscribe({ onResync: () => (resyncs += 1) })
    sources[0]!.fire('ready')
    sources[0]!.readyState = 2
    sources[0]!.fire('error')
    expect(bus.state()).toBe('offline')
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

  it('gh-b-2: a stream that was live and is lost stays offline through a silent new try', () => {
    vi.useFakeTimers()
    const { bus, sources, timers } = harness({ connectTimeoutMs: 10_000, reopenMs: 30_000 })
    bus.subscribe({})
    sources[0]!.fire('ready')
    sources[0]!.readyState = 2
    sources[0]!.fire('error')
    expect(bus.state()).toBe('offline')
    vi.advanceTimersByTime(30_000)
    expect(sources).toHaveLength(2)
    expect(bus.state()).toBe('connecting') // trying again
    vi.advanceTimersByTime(10_000)
    expect(bus.state()).toBe('offline') // the new try said nothing: still lost
    expect(timers.size).toBe(1)
  })

  it('stays offline where there is no stream (a server render, an old browser)', () => {
    const bus = createLiveBus({ open: null })
    bus.subscribe({})
    expect(bus.state()).toBe('offline')
    expect(bus.opened()).toBe(0)
  })

  it('reads a change message; anything else is not one', () => {
    expect(parseLiveData('{"type":"x"}')).toEqual({ type: 'x', fields: {}, companyId: null, siteId: null })
    expect(parseLiveData('{"fields":{}}')).toBeNull()
    expect(parseLiveData('not json')).toBeNull()
  })
})
