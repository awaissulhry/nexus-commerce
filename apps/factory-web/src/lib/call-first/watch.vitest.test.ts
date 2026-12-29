import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CALLS_MS, watchCallsFirst } from './watch'

/** A page that asks before it is left, and what is tapped on it. Its listeners are called in the order they came, as a browser calls them for this event. */
function page() {
  const heard: { readonly kind: string; readonly hear: (event: unknown) => void }[] = []
  let now = 1_000
  const window = {
    performance: { now: () => now },
    addEventListener: (kind: string, hear: (event: unknown) => void) => void heard.push({ kind, hear }),
  }
  watchCallsFirst(window as unknown as Window)
  window.addEventListener('beforeunload', (event) => (event as { preventDefault: () => void }).preventDefault())
  const send = (kind: string, event: object) => {
    let stopped = false
    const whole = { ...event, stopImmediatePropagation: () => (stopped = true) }
    for (const one of heard.filter((each) => each.kind === kind)) if (!stopped) one.hear(whole)
  }
  return {
    wait: (ms: number) => (now += ms),
    tap: (href: string | null) => send('click', { target: { closest: (asked: string) => (href !== null && asked.split(', ').some((one) => href.startsWith(/\^="([^"]+)"/.exec(one)![1]!)) ? {} : null) } }),
    asks: (isTrusted = true) => {
      let asked = false
      send('beforeunload', { isTrusted, preventDefault: () => (asked = true) })
      return asked
    },
  }
}

describe('a number to call asks nothing', () => {
  it('nor does the way to Help; any other link, and the page closed or loaded anew, still asks', () => {
    for (const [href, asks] of [
      ['tel:112', false],
      ['tel:+39000000', false],
      ['/floor/help', false],
      ['/floor', true],
      [null, true],
    ] as const) {
      const here = page()
      expect(here.asks(), 'before any tap').toBe(true)
      here.tap(href)
      expect(here.asks(), String(href)).toBe(asks)
    }
  })

  it('only the tap itself: after another tap, or a while later, the page asks again', () => {
    const here = page()
    here.tap('tel:112')
    here.tap('/floor')
    expect(here.asks()).toBe(true)
    here.tap('tel:112')
    here.wait(CALLS_MS)
    expect(here.asks()).toBe(true)
  })

  it('the office that asks by itself whether a move would lose something still hears yes', () => {
    const here = page()
    here.tap('tel:112')
    expect(here.asks(false)).toBe(true)
  })

  it('every page has it, and has it before anything of the page listens: with the program, not when the page is drawn', () => {
    expect(readFileSync(new URL('../../app/layout.tsx', import.meta.url), 'utf8')).toMatch(/<CallFirst \/>/)
    const part = readFileSync(new URL('./CallFirst.tsx', import.meta.url), 'utf8')
    expect(part).toMatch(/^if \(typeof window !== 'undefined'\) watchCallsFirst\(window\)$/m)
    expect(part).not.toContain('useEffect')
  })
})
