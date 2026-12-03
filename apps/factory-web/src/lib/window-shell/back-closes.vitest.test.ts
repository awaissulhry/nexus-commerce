import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { closeWindowEntry, leavingCount, openWindowEntry, openWindowIds } from './back-closes'

/** owr-b-60 (FINISH row 3; P nav.js:7 + :19): with a window open, the browser's Back (a phone's swipe) closes the window first. */
class FakeBrowser {
  private readonly entries: { state: unknown }[] = [{ state: { __NA: true, tree: 'page' } }]
  private index = 0
  private readonly listeners: ((event: { readonly state: unknown }) => void)[] = []
  get state(): unknown { return this.entries[this.index]!.state }
  get length(): number { return this.index + 1 }
  pushState(data: unknown): void { this.entries.splice(this.index + 1); this.entries.push({ state: data }); this.index += 1 }
  back(): void { if (this.index === 0) return; this.index -= 1; for (const listener of this.listeners) listener({ state: this.state }) }
  addEventListener(_type: 'popstate', listener: (event: { readonly state: unknown }) => void): void { this.listeners.push(listener) }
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
