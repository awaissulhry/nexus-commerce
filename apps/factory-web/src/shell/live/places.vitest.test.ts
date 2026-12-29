import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveSource } from './bus'
import { createLiveBus } from './bus'
import { LIVE_PLACES, placedLine, placesDoor, type PlacesDoor } from './places'

/** The browser's locks, for all tabs together: `ifAvailable`, `steal`, `shared` and `query`, as the Web Locks standard says them. */
class FakeLocks {
  held: { name: string; shared: boolean; end: (stolen: boolean) => void }[] = []
  request = (name: string, options: LockOptions, run: (lock: Lock | null) => unknown): Promise<unknown> => {
    const shared = options.mode === 'shared'
    const others = this.held.filter((one) => one.name === name && !(shared && one.shared))
    if (others.length > 0) {
      if (options.steal) others.forEach((one) => one.end(true))
      else return Promise.resolve().then(() => run(null))
    }
    return new Promise((done, stolen) => {
      const mine = {
        name,
        shared,
        end: (by: boolean) => {
          this.held = this.held.filter((one) => one !== mine)
          if (by) stolen(new DOMException('stolen', 'AbortError'))
        },
      }
      this.held.push(mine)
      void Promise.resolve()
        .then(() => run({ name, mode: shared ? 'shared' : 'exclusive' }))
        .then((value) => {
          mine.end(false)
          done(value)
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
function tabOf(locks: FakeLocks, front: boolean) {
  let turn = () => {}
  const lines: FakeLine[] = []
  const heard: string[] = []
  const tab = { front, lines, heard, reads: 0 }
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
      }, door),
    probe: async () => true,
    graceMs: 0,
  })
  const leave = bus.subscribe({ onChange: (change) => heard.push(change.type), onResync: () => (tab.reads += 1) })
  return Object.assign(tab, {
    bus,
    leave,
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

  it('ten tabs hold four lines, never more: two are left for what the pages ask', async () => {
    const { tabs } = await browser(10)
    expect(LIVE_PLACES).toBe(4)
    expect(FakeLine.open).toBe(4)
    expect(FakeLine.most).toBeLessThanOrEqual(4)
    expect(tabs.filter((tab) => tab.has())).toHaveLength(4)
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
    expect(FakeLine.open).toBe(4)
  })

  it('also when the browser tells the new tab first and the old one after it', async () => {
    const locks = new FakeLocks()
    const four = Array.from({ length: 4 }, () => tabOf(locks, true))
    await soon()
    expect(four.every((tab) => tab.has())).toBe(true)
    const late = tabOf(locks, true)
    await soon(100)
    expect(late.has()).toBe(false) // four windows side by side: all are looked at
    four[0]!.look(false)
    await soon(700)
    expect(late.has()).toBe(true)
    expect(four[0]!.has()).toBe(false)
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
    const poor = tabs.find((tab) => !tab.has())!
    tabs[4]!.leave() // the tab in front is closed; nobody looks at the others
    await soon(31_000)
    expect(poor.has()).toBe(true)
    expect(FakeLine.open).toBe(4)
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

  it('only where lines are few: over HTTP/2, or in a browser without locks, a tab opens its line as ever', () => {
    const page = (protocol: string, locks: unknown) => ({ performance: { getEntriesByType: () => [{ nextHopProtocol: protocol }] }, navigator: { locks }, document: {} }) as unknown as Window & typeof globalThis
    expect(placesDoor(page('h2', new FakeLocks()))).toBeNull()
    expect(placesDoor(page('h3', new FakeLocks()))).toBeNull()
    expect(placesDoor(page('', new FakeLocks()))).toBeNull()
    expect(placesDoor(page('http/1.1', undefined))).toBeNull()
    expect(placesDoor(page('http/1.1', new FakeLocks()))).not.toBeNull()
  })
})
