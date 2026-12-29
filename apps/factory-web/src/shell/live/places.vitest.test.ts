import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveSource } from './bus'
import { createLiveBus } from './bus'
import { LIVE_PLACES, placedLine, placesDoor, staffKind, type LiveKind, type PlacesDoor } from './places'

/** The browser's locks, for all tabs together, as the Web Locks standard says them: who waits stands in a queue, `ifAvailable`, `steal`, `shared`, `signal`, `query`. */
class FakeLocks {
  held: { name: string; shared: boolean; end: (stolen: boolean) => void }[] = []
  queue: { name: string; shared: boolean; go: () => void }[] = []
  private free = (name: string, shared: boolean) => this.held.every((one) => one.name !== name || (shared && one.shared))
  private next = () => {
    const first = this.queue.find((one) => this.free(one.name, one.shared))
    if (!first) return
    this.queue = this.queue.filter((one) => one !== first)
    first.go()
    this.next()
  }
  request = (name: string, options: LockOptions, run: (lock: Lock | null) => unknown): Promise<unknown> => {
    const shared = options.mode === 'shared'
    return new Promise((done, broken) => {
      const go = () => {
        const mine = {
          name,
          shared,
          end: (stolen: boolean) => {
            this.held = this.held.filter((one) => one !== mine)
            if (stolen) broken(new DOMException('stolen', 'AbortError'))
            else this.next()
          },
        }
        this.held.push(mine)
        void Promise.resolve()
          .then(() => run({ name, mode: shared ? 'shared' : 'exclusive' }))
          .then((value) => {
            if (this.held.includes(mine)) mine.end(false)
            done(value)
          })
      }
      if (options.steal) {
        this.held.filter((one) => one.name === name).forEach((one) => one.end(true))
        return go()
      }
      if (this.free(name, shared) && !this.queue.some((one) => one.name === name)) return go()
      if (options.ifAvailable) return void Promise.resolve(run(null)).then(done)
      const waits = { name, shared, go }
      this.queue.push(waits)
      options.signal?.addEventListener('abort', () => {
        if (!this.queue.includes(waits)) return
        this.queue = this.queue.filter((one) => one !== waits)
        broken(new DOMException('aborted', 'AbortError'))
      })
    })
  }
  query = async () => ({ held: this.held.map(({ name }) => ({ name })), pending: [] })
}

class FakeLine implements LiveSource {
  static open = 0
  static most = 0
  readyState = 1
  readonly hears = new Map<string, Set<(event: MessageEvent<string>) => void>>()
  constructor() {
    FakeLine.open += 1
    FakeLine.most = Math.max(FakeLine.most, FakeLine.open)
  }
  addEventListener(type: string, hear: (event: MessageEvent<string>) => void) {
    this.hears.set(type, (this.hears.get(type) ?? new Set()).add(hear))
  }
  removeEventListener(type: string, hear: (event: MessageEvent<string>) => void) {
    this.hears.get(type)?.delete(hear)
  }
  close() {
    if (this.readyState !== 2) FakeLine.open -= 1
    this.readyState = 2
  }
  say(type: string, data = '') {
    for (const hear of this.hears.get(type) ?? []) hear({ data } as MessageEvent<string>)
  }
}

/** A tab of the browser: its bus, its line, and whether the person looks at it. */
function tabOf(locks: FakeLocks, front: boolean, kind: LiveKind = 'office') {
  let turn = () => {}
  const lines: FakeLine[] = []
  const heard: string[] = []
  const tab = { front, lines, heard, reads: 0, left: false }
  const door: PlacesDoor = {
    locks: locks as unknown as PlacesDoor['locks'],
    front: () => tab.front,
    onTurn: (run) => {
      turn = run
      return () => (turn = () => {})
    },
  }
  const bus = createLiveBus({
    open: () =>
      placedLine(() => {
        const line = new FakeLine()
        lines.push(line)
        // The server says `ready` as soon as the stream stands.
        setTimeout(() => line.say('ready'), 5)
        return line
      }, door, kind),
    probe: async () => true,
    graceMs: 0,
  })
  const stop = bus.subscribe({ onChange: (change) => heard.push(change.type), onResync: () => (tab.reads += 1) })
  return Object.assign(tab, {
    bus,
    leave: () => {
      tab.left = true
      stop()
    },
    look: (now: boolean) => {
      tab.front = now
      turn()
    },
    has: () => lines.some((line) => line.readyState === 1),
  })
}

describe('the places of the live line, where a browser has six lines for all tabs', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    FakeLine.open = 0
    FakeLine.most = 0
  })
  afterEach(() => vi.useRealTimers())
  const soon = (ms = 400) => vi.advanceTimersByTimeAsync(ms)

  /** `count` tabs opened one after another: each new one is in front, the one before goes to the back. */
  const browser = async (count: number) => {
    const locks = new FakeLocks()
    const tabs: ReturnType<typeof tabOf>[] = []
    for (let i = 0; i < count; i += 1) {
      tabs.at(-1)?.look(false)
      tabs.push(tabOf(locks, true))
      await soon()
    }
    return { locks, tabs }
  }

  it('ten tabs of the office, three of the floor and three of the portal hold four lines, never more: two are left for what the pages ask', async () => {
    const { locks, tabs } = await browser(10)
    expect(LIVE_PLACES.office + LIVE_PLACES.floor + LIVE_PLACES.portal).toBe(4)
    expect(FakeLine.open).toBe(2)
    expect(tabs.filter((tab) => tab.has())).toHaveLength(2)
    for (const kind of ['floor', 'portal'] as const) {
      const others = []
      for (let i = 0; i < 3; i += 1) {
        others.at(-1)?.look(false)
        others.push(tabOf(locks, true, kind))
        await soon()
      }
      expect(others.map((tab) => tab.has())).toEqual([false, false, true])
    }
    expect(tabs.filter((tab) => tab.has())).toHaveLength(2) // the floor and the portal take nothing from the office
    expect(FakeLine.most).toBe(4)
  })

  it('a call for help: while an office tab is open one of them holds a line, also when all are at the back and those that held one are closed', async () => {
    const { locks, tabs } = await browser(6)
    tabs[5]!.look(false) // the person works in another program
    tabOf(locks, true, 'portal')
    for (let i = 0; i < 4; i += 1) tabOf(locks, true, 'floor')
    await soon()
    for (const tab of tabs.filter((one) => one.has())) tab.leave()
    await soon(20)
    const left = tabs.filter((tab) => tab.has())
    expect(left.length).toBeGreaterThanOrEqual(1) // at once, not at the next beat
    left[0]!.lines.at(-1)!.say('change', JSON.stringify({ type: 'help_call.raised' }))
    expect(left[0]!.heard).toEqual(['help_call.raised'])
    // And to the very last one.
    for (let open = tabs.filter((one) => one.has()); open.length > 0 && tabs.some((one) => !one.has() && !one.left); open = tabs.filter((one) => one.has())) {
      open.forEach((tab) => tab.leave())
      await soon(20)
      expect(tabs.some((tab) => tab.has())).toBe(true)
    }
  })

  it('the tab in front of the person always has one: when it is opened, and when they come back to it', async () => {
    const { tabs } = await browser(7)
    expect(tabs[6]!.has()).toBe(true)
    expect(tabs[6]!.bus.state()).toBe('live')
    const poor = tabs.findIndex((tab) => !tab.has())
    tabs[6]!.look(false)
    tabs[poor]!.look(true)
    await soon()
    expect(tabs[poor]!.has()).toBe(true)
    expect(tabs[poor]!.bus.state()).toBe('live')
    expect(FakeLine.open).toBe(2)
  })

  it('also when the browser tells the new tab first and the old one after it', async () => {
    const locks = new FakeLocks()
    const two = Array.from({ length: 2 }, () => tabOf(locks, true))
    await soon()
    expect(two.every((tab) => tab.has())).toBe(true)
    const late = tabOf(locks, true)
    await soon(100)
    expect(late.has()).toBe(false) // two windows side by side: all are looked at
    two[0]!.look(false)
    await soon(700)
    expect(late.has()).toBe(true)
    expect(two[0]!.has()).toBe(false)
  })

  it('a tab without a place reads every 30 seconds, says no trouble, and reads again when it gets its line', async () => {
    const { tabs } = await browser(5)
    const poor = tabs.find((tab) => !tab.has())!
    expect(poor.bus.state()).toBe('connecting') // never "offline": nothing is held
    const before = poor.reads
    await soon(60_000)
    expect(poor.reads - before).toBe(2)
    tabs[4]!.look(false)
    const at = poor.reads
    poor.look(true)
    await soon()
    expect(poor.bus.state()).toBe('live')
    expect(poor.reads - at).toBe(1)
  })

  it('a place that gets free is taken by the next', async () => {
    const { tabs } = await browser(5)
    tabs[4]!.leave() // the tab in front is closed; nobody looks at the others
    await soon(31_000)
    expect(tabs.filter((tab) => tab.has())).toHaveLength(2)
    expect(FakeLine.open).toBe(2)
  })

  it('what the server says reaches a tab with a place at once, and a tab that lost its place hears nothing twice', async () => {
    const { tabs } = await browser(5)
    const rich = tabs.filter((tab) => tab.has())
    for (const tab of rich) tab.lines.at(-1)!.say('change', JSON.stringify({ type: 'call.raised' }))
    expect(rich.every((tab) => tab.heard.join() === 'call.raised')).toBe(true)
    const poor = tabs.find((tab) => !tab.has())!
    for (const line of poor.lines) line.say('change', JSON.stringify({ type: 'call.raised' }))
    expect(poor.heard).toEqual([])
  })

  it('the address says whether a tab is of the floor or of the office', () => {
    for (const path of ['/floor', '/floor/calls', '/floor/']) expect(staffKind(path)).toBe('floor')
    for (const path of ['/w/SCA/production/floor', '/floors', '/', '/w/SCA/home/today']) expect(staffKind(path)).toBe('office')
  })

  it('only where lines are few: over HTTP/2, or in a browser without locks, a tab opens its line as ever', () => {
    const page = (protocol: string, locks: unknown) => ({ performance: { getEntriesByType: () => [{ nextHopProtocol: protocol }] }, navigator: { locks }, document: {} }) as unknown as Window & typeof globalThis
    expect(placesDoor(page('h2', new FakeLocks()))).toBeNull()
    expect(placesDoor(page('h3', new FakeLocks()))).toBeNull()
    expect(placesDoor(page('', new FakeLocks()))).toBeNull()
    expect(placesDoor(page('http/1.1', undefined))).toBeNull()
    expect(placesDoor(page('http/1.1', new FakeLocks()))).not.toBeNull()
  })
})
