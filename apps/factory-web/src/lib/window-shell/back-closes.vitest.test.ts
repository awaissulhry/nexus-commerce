import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeWindowEntry, guardRouteChanges, leavingCount, openWindowEntry, openWindowIds } from './back-closes'

type Pop = { readonly state: unknown; stopImmediatePropagation(): void }
type Listener = { readonly run: (event: Pop) => void; readonly capture: boolean }
/** A browser's popstate: the window's capture listeners first, then the others; stopImmediatePropagation stops the rest. */
function firePop(listeners: readonly Listener[], state: unknown): void {
  let stopped = false
  const event: Pop = { state, stopImmediatePropagation: () => { stopped = true } }
  for (const listener of [...listeners.filter((l) => l.capture), ...listeners.filter((l) => !l.capture)]) {
    if (stopped) return
    listener.run(event)
  }
}

/** owr-b-60 (FINISH row 3; P nav.js:7 + :19): with a window open, the browser's Back (a phone's swipe) closes the window first. */
class FakeBrowser {
  private readonly entries: { state: unknown }[] = [{ state: { __NA: true, tree: 'page' } }]
  private index = 0
  private readonly listeners: Listener[] = []
  get state(): unknown { return this.entries[this.index]!.state }
  get length(): number { return this.index + 1 }
  pushState(data: unknown): void { this.entries.splice(this.index + 1); this.entries.push({ state: data }); this.index += 1 }
  back(): void { if (this.index === 0) return; this.index -= 1; firePop(this.listeners, this.state) }
  addEventListener(_type: 'popstate', run: (event: Pop) => void, capture?: boolean): void { this.listeners.push({ run, capture: capture === true }) }
}
const now = (run: () => void) => run()

describe('owr-b-60: the browser\'s Back closes an open window first', () => {
  it('a window holds one entry of the same page (Next\'s state kept); Back closes it and the page stays', () => {
    const browser = new FakeBrowser()
    let closed = 0
    openWindowEntry(() => (closed += 1), browser, browser)
    expect(browser.length).toBe(2)
    expect(browser.state).toMatchObject({ __NA: true, tree: 'page' })
    browser.back()
    expect(closed).toBe(1)
    expect(openWindowIds()).toEqual([])
    expect(browser.length).toBe(1)
  })

  it('closed with ×: its entry goes (Back is not pressed for it, the window is not closed twice)', () => {
    const browser = new FakeBrowser()
    let closed = 0
    const id = openWindowEntry(() => (closed += 1), browser, browser)
    closeWindowEntry(id, browser, now)
    expect(browser.length).toBe(1)
    expect(closed).toBe(0)
    expect(openWindowIds()).toEqual([])
  })

  it('a window over a window: Back closes the top one, then the one below; × on the top leaves the one below open', () => {
    const browser = new FakeBrowser()
    const closed: string[] = []
    openWindowEntry(() => closed.push('below'), browser, browser)
    const top = openWindowEntry(() => closed.push('top'), browser, browser)
    browser.back()
    expect(closed).toEqual(['top'])
    browser.back()
    expect(closed).toEqual(['top', 'below'])
    openWindowEntry(() => closed.push('below 2'), browser, browser)
    const top2 = openWindowEntry(() => closed.push('top 2'), browser, browser)
    closeWindowEntry(top2, browser, now)
    expect(closed).toEqual(['top', 'below'])
    expect(openWindowIds()).toHaveLength(1)
    browser.back()
    expect(closed).toEqual(['top', 'below', 'below 2'])
    expect(top).not.toBe(top2)
  })

  it('React\'s double start (development): closed and reopened at once — the new window takes the SAME entry over (no dead entry)', () => {
    const browser = new FakeBrowser()
    const pending: (() => void)[] = []
    let closed = 0
    const first = openWindowEntry(() => (closed += 1), browser, browser)
    closeWindowEntry(first, browser, (run) => pending.push(run))
    const again = openWindowEntry(() => (closed += 1), browser, browser)
    for (const run of pending) run()
    expect(again).toBe(first)
    expect(browser.length).toBe(2)
    expect(leavingCount()).toBe(0)
    expect(closed).toBe(0)
    expect(openWindowIds()).toHaveLength(1)
    // then × and Back: one press goes to the page before (never stuck on the same page)
    closeWindowEntry(again, browser, now)
    expect(browser.length).toBe(1)
    expect(closed).toBe(0)
  })

  it('every window drawn through the shared Modal (WindowShell too) has it (pin)', () => {
    const parts = readFileSync(new URL('../i18n/ds-parts.tsx', import.meta.url), 'utf8')
    expect(parts).toContain('useBackClosesWindow(props.open, props.onClose)')
    expect(readFileSync(new URL('./view/WindowShell.tsx', import.meta.url), 'utf8')).toContain("from '../../i18n/ds-parts'")
  })
})

/** A browser with addresses (the route guard reads the page's path). */
class RoutedBrowser {
  readonly entries: { state: unknown; url: string }[] = [{ state: { __NA: true }, url: 'http://office.test/w/A/sales/orders/o1' }]
  index = 0
  private readonly listeners: Listener[] = []
  readonly history = this
  get location() { return { href: this.entries[this.index]!.url } }
  get state(): unknown { return this.entries[this.index]!.state }
  get length(): number { return this.index + 1 }
  pushState(data: unknown, _unused: string, url?: string | URL | null): void {
    this.entries.splice(this.index + 1)
    this.entries.push({ state: data, url: url ? new URL(String(url), this.location.href).href : this.location.href })
    this.index += 1
  }
  replaceState(data: unknown, _unused: string, url?: string | URL | null): void {
    this.entries[this.index] = { state: data, url: url ? new URL(String(url), this.location.href).href : this.location.href }
  }
  back(): void { if (this.index === 0) return; this.index -= 1; firePop(this.listeners, this.state) }
  addEventListener(_type: 'popstate', run: (event: Pop) => void, capture?: boolean): void { this.listeners.push({ run, capture: capture === true }) }
  path(): string { return new URL(this.location.href).pathname }
}

describe('owr-b-60: a route change from an open window leaves no dead entry (the lead\'s case 4)', () => {
  it('an act in a window opens another page: the new page TAKES the window\'s entry; one Back lands on the page before, without the window', () => {
    const browser = new RoutedBrowser()
    guardRouteChanges(browser)
    let closed = 0
    const id = openWindowEntry(() => (closed += 1), browser.history, browser)
    expect(browser.length).toBe(2)
    browser.history.pushState({ __NA: true }, '', '/w/A/sales/orders/o2') // Next.js commits the navigation
    expect(browser.length).toBe(2)
    expect(browser.path()).toBe('/w/A/sales/orders/o2')
    closeWindowEntry(id, browser.history, now) // the old page (and its window) unmounts
    expect(browser.path()).toBe('/w/A/sales/orders/o2')
    browser.back()
    expect(browser.path()).toBe('/w/A/sales/orders/o1')
    expect(browser.length).toBe(1)
    expect(closed).toBe(0)
  })

  it('a change of query only (?tab=) while a window is open is pushed as before; without a window nothing changes', () => {
    const browser = new RoutedBrowser()
    guardRouteChanges(browser)
    const id = openWindowEntry(() => undefined, browser.history, browser)
    browser.history.pushState({ __NA: true }, '', '/w/A/sales/orders/o1?tab=lines')
    expect(browser.length).toBe(3)
    closeWindowEntry(id, browser.history, now)
    browser.history.pushState({ __NA: true }, '', '/w/A/home/today')
    expect(browser.length).toBe(4)
  })
})

/** owr-b-66: the look-copy walk of case 4 — ⌘K search, pick "Customers": the window closed, the page STAYED (the move was lost). */
describe('owr-b-66: a window that closes AND opens a page keeps the page move', () => {
  afterEach(() => vi.useRealTimers())

  /** Next.js's router: it listens to popstate as the app starts (BEFORE any window) and traverses — a traverse cancels a pending move. */
  function withRouter(): { browser: RoutedBrowser; traverses: () => number } {
    const browser = new RoutedBrowser()
    let traverses = 0
    browser.addEventListener('popstate', () => (traverses += 1))
    guardRouteChanges(browser)
    browser.history.pushState({ __NA: true }, '', '/w/A/home/today') // the orders sheet, then Today
    return { browser, traverses: () => traverses }
  }

  it('closed first, the page arrives later (⌘K pick; Create → the new record): our Back never reaches the router; Back, Back = Today, then the page before', () => {
    const { browser, traverses } = withRouter()
    const id = openWindowEntry(() => undefined, browser.history, browser)
    closeWindowEntry(id, browser.history, now) // the window closes; the router's move still loads
    expect(traverses()).toBe(0) // the router never heard our Back: its move goes on
    expect(browser.path()).toBe('/w/A/home/today')
    browser.history.pushState({ __NA: true }, '', '/w/A/sales/customers') // the move commits
    expect(browser.length).toBe(3)
    browser.back()
    expect(browser.path()).toBe('/w/A/home/today')
    browser.back()
    expect(browser.path()).toBe('/w/A/sales/orders/o1')
    expect(traverses()).toBe(2) // a person's Backs DO reach the router
  })

  it('the page arrives before the closed window\'s entry is taken away: the page takes that entry (no dead entry), no Back is sent', () => {
    const { browser, traverses } = withRouter()
    const id = openWindowEntry(() => undefined, browser.history, browser)
    let takeAway: (() => void) | null = null
    closeWindowEntry(id, browser.history, (run) => { takeAway = run })
    browser.history.pushState({ __NA: true }, '', '/w/A/sales/customers') // the move commits first
    expect(browser.length).toBe(3)
    takeAway!()
    expect(browser.path()).toBe('/w/A/sales/customers')
    expect(leavingCount()).toBe(0)
    browser.back()
    expect(browser.path()).toBe('/w/A/home/today')
    browser.back()
    expect(browser.path()).toBe('/w/A/sales/orders/o1')
    expect(traverses()).toBe(2)
  })

  it('a person\'s Back with a window open still reaches the router (and closes the window); an own Back that never came is forgotten after 2 s', () => {
    const { browser, traverses } = withRouter()
    let closed = 0
    openWindowEntry(() => (closed += 1), browser.history, browser)
    browser.back()
    expect(closed).toBe(1)
    expect(traverses()).toBe(1)
    // an own Back that is sent but lands nowhere (a browser that dropped it): a person's Back 2 s later is not swallowed
    vi.useFakeTimers()
    const lost = { state: null as unknown, back: () => undefined, pushState(data: unknown) { lost.state = data } }
    const second = openWindowEntry(() => undefined, lost, browser)
    closeWindowEntry(second, lost, now)
    vi.advanceTimersByTime(2001)
    browser.back()
    expect(traverses()).toBe(2)
  })

  it('the guard listens first: a capture listener, added on the window as the module loads (pin)', () => {
    const source = readFileSync(new URL('./back-closes.ts', import.meta.url), 'utf8')
    expect(source).toContain("target.addEventListener('popstate', ownBackGuard, true)")
    expect(source).toContain("if (typeof window !== 'undefined') installOwnBackGuard(window)")
  })
})
