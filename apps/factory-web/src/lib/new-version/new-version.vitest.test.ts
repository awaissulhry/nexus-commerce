import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WordsLine } from '../i18n/WordsLine'
import { footOf, isBar, type Box } from './foot'
import { hearPresses } from './presses'
import { partMissing, watchVersion } from './watch'

/** An open page hears of a new version, says it quietly, and never throws away what somebody typed. */
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const MINUTE = 60_000

describe('an open page asks which version the server serves', () => {
  const watching = (answers: () => string | null) => {
    const said: boolean[] = []
    let asked = 0
    const watch = watchVersion({ running: 'a', ask: async () => (asked++, answers()), say: (is) => void said.push(is) })
    return { watch, said, asked: () => asked }
  }

  it('says it after the second answer: while servers change, an old and a new one answer in turns', async () => {
    let now: string | null = 'b'
    const { watch, said } = watching(() => now)
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(said).toEqual([])
    now = 'a'
    await vi.advanceTimersByTimeAsync(21_000)
    expect(said).toEqual([false])
    now = 'b'
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    await vi.advanceTimersByTimeAsync(21_000)
    expect(said.at(-1)).toBe(true)
    // The server went back to the version of this page: nothing to say any more.
    now = 'a'
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(said.at(-1)).toBe(false)
    watch.stop()
  })

  it('a page that is looked at again asks, but not at every glance; no answer says nothing; a stopped one asks no more', async () => {
    const { watch, said, asked } = watching(() => null)
    watch.glance()
    expect(asked()).toBe(0)
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    watch.glance()
    await vi.advanceTimersByTimeAsync(0)
    watch.glance()
    expect([asked(), said]).toEqual([1, []])
    watch.stop()
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(asked()).toBe(1)
  })

  it('a page nobody looks at asks nothing, and at once when somebody comes back', async () => {
    let away = true
    let count = 0
    const watch = watchVersion({ running: 'a', ask: async () => (count++, 'a'), hidden: () => away, say: () => undefined })
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(count).toBe(0)
    away = false
    watch.glance()
    await vi.advanceTimersByTimeAsync(0)
    expect(count).toBe(1)
    watch.stop()
  })

  it('a part of the old page that is not on the server any more: one answer is enough', async () => {
    const { watch, said } = watching(() => 'b')
    await watch.look(true)
    expect(said).toEqual([true])
    watch.stop()
    expect([new Error('Loading chunk 12 failed.'), Object.assign(new Error('x'), { name: 'ChunkLoadError' }), new TypeError('Failed to fetch dynamically imported module: x')].map(partMissing)).toEqual([true, true, true])
    expect([new Error('Not found'), 'x', undefined].map(partMissing)).toEqual([false, false, false])
  })
})

describe('the presses of the line', () => {
  const on = (what: string) => {
    let stopped = false
    return { event: { target: { closest: (where: string) => (where === what ? {} : null) }, preventDefault: () => void (stopped = true) } as unknown as MouseEvent, loads: () => !stopped }
  }
  const LOAD = '[data-words-load]'
  const line = (loses: () => boolean) => {
    const page: DOMStringMap = {}
    let now = 0
    const { press, stop } = hearPresses(page, loses, () => now)
    const load = () => {
      const { event, loads } = on(LOAD)
      press(event)
      return loads()
    }
    return { page, load, press, stop, wait: (ms: number) => void (now += ms) }
  }

  it('loads at once when nothing would be lost', () => {
    const { page, load } = line(() => false)
    expect([load(), 'asked' in page]).toEqual([true, false])
  })

  it('asks first when something may be lost; the second press of a double click answers nothing, a later one loads', () => {
    const { page, load, wait } = line(() => true)
    expect([load(), 'asked' in page]).toEqual([false, true])
    wait(300)
    expect(load()).toBe(false)
    wait(1000)
    expect(load()).toBe(true)
  })

  it('something else done since asks anew', () => {
    const { page, load, press, wait } = line(() => true)
    load()
    wait(5000)
    press(on('main').event)
    expect('asked' in page).toBe(false)
    expect(load()).toBe(false)
  })

  it('"Later" puts it away for an hour', async () => {
    const { page, press, stop } = line(() => false)
    press(on('[data-words-later]').event)
    expect('later' in page).toBe(true)
    await vi.advanceTimersByTimeAsync(61 * MINUTE)
    expect('later' in page).toBe(false)
    stop()
  })
})

describe('the one line of the page', () => {
  it('says it in every language with one press, and asks who typed something once more', () => {
    const html = renderToStaticMarkup(createElement(WordsLine))
    for (const words of ['There is a new version of this page. Save your work first.', 'Is your work on this page saved? What is not saved is lost.', 'Load it all the same', 'Ricarica lo stesso']) expect(html).toContain(words)
    expect(html.match(/data-words-load/g)).toHaveLength(6)
  })

  it('on the floor it stands under the row of the head, where the red Help is, whatever it says; in the office over the bar with Save', () => {
    const css = readFileSync(new URL('../../shell/base.css', import.meta.url), 'utf8')
    expect(css).toContain("html[data-density='floor'][data-words] .fw-words-line {\n  inset: calc(var(--nds-density-control-h) + 3 * var(--nds-space-8)) var(--nds-space-8) auto;\n  z-index: var(--nds-z-sticky);\n}")
    // The row of the head is as high as its buttons and a little: the line begins under it.
    const head = readFileSync(new URL('../../../../../packages/ui/src/floor/floor.css', import.meta.url), 'utf8')
    expect(head).toContain('min-height: calc(var(--nds-density-control-h) + 2 * var(--nds-space-8));')
    // Over a bar with Save of two lines too: its height is measured, in each state of the line.
    expect(css).toMatch(/html\[data-words='new'\]:not\(\[data-density='floor'\]\) \.fw-words-line \{\s*bottom: max\(calc\(5rem[^;]*var\(--fw-words-foot, 0px\)/)
    expect(css).toMatch(/html\[data-words\] \.fw-words-line \{[^}]*inset: auto var\(--nds-space-8\) max\([^;]*var\(--fw-words-foot, 0px\)/)
  })

  it('a bar is wide and low, never a panel at the side or a window', () => {
    const view = { width: 1024, height: 768 }
    expect(isBar({ top: 688, bottom: 768, width: 958, height: 80 }, view)).toBe(true)
    expect(isBar({ top: 56, bottom: 768, width: 360, height: 712 }, view)).toBe(false)
    expect(isBar({ top: 200, bottom: 600, width: 720, height: 400 }, view)).toBe(false)
  })

  it('stands over what is where it would stand: a bar at the edge, one that floats, one over a phone’s menu, one of two lines; never over one far above', () => {
    const bar = (top: number, bottom: number, width: number): Box => ({ top, bottom, width, height: bottom - top })
    const foot = (view: { width: number; height: number }, line: number, ...bars: Box[]) => footOf(view, 80, line, (y) => bars.find((one) => one.top <= y && y < one.bottom) ?? null)
    const pc = { width: 1024, height: 768 }
    const phone = { width: 390, height: 844 }
    expect(foot(pc, 46)).toBe(0)
    expect(foot(pc, 46, bar(701, 756, 898))).toBe(67)
    // The page ends above the edge, so its bar with Save does too: the line lay on "Undo the changes".
    expect(foot(pc, 46, bar(659, 713, 898))).toBe(109)
    expect(foot(phone, 84, bar(787, 844, 390), bar(690, 775, 358))).toBe(154)
    expect(foot(pc, 46, bar(400, 454, 898))).toBe(0)
  })

  it('stands under a window, a message, a call for help and the alarm; it is one for the office, the portal and the floor', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    const css = read('../../shell/base.css')
    expect(css).toMatch(/html\[data-words='new'\] \.fw-words-line \{\s*z-index: var\(--nds-z-topbar\);/)
    // On the floor in every state, also when the words do not come: that line has no "Later". Nothing else gives it another layer there.
    expect(css.match(/html\[data-density='floor'\][^{]*\.fw-words-line \{[^}]*z-index[^}]*\}/g)).toHaveLength(1)
    expect(read('../../app/layout.tsx')).toContain('<NewVersion version={floorAppVersion()} />')
    expect(read('../../floor/FloorApp.tsx')).toContain('sayNewVersion(tellVersion)')
  })
})
