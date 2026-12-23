import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Call } from '../api'
import { wouldLose } from './leaving'
import { callKeyOf } from './model'
import { guard, shield } from './use-stray'

/** What lies under the page "Someone is hurt" stays as it was: windows, short menus, drawers and typed words. Every name is made up. */

const T = Date.parse('2026-12-23T10:00:00.000Z')
afterEach(() => vi.useRealTimers())

/** The page's listeners on a stand-in of the window; `heard`: what everybody behind them still hears (they listen after). */
function stand() {
  vi.useFakeTimers()
  vi.setSystemTime(T)
  const page = new EventTarget()
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
  const escaped = vi.fn()
  const said: boolean[] = []
  const stop = guard(page as unknown as Window, doc as unknown as Document, { said: (is) => said.push(is), escape: escaped })
  const heard: string[] = []
  for (const kind of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click']) page.addEventListener(kind, (event) => heard.push(`${kind} ${(event as KeyboardEvent).key ?? ''}`.trim()))
  const send = (kind: string, more: object = {}) => {
    const event = Object.assign(new Event(kind, { cancelable: true }), { repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...more })
    page.dispatchEvent(event)
    return event
  }
  const show = (visibilityState: DocumentVisibilityState) => {
    doc.visibilityState = visibilityState
    doc.dispatchEvent(new Event('visibilitychange'))
  }
  return { send, heard, escaped, said, stop, show, later: (ms: number) => vi.setSystemTime(Date.now() + ms) }
}

describe('what lies under the page', () => {
  it('Escape closes the page only: a drawer under it, which listens too, never hears it', () => {
    const { send, heard, escaped, later } = stand()
    send('keydown', { key: 'Escape' })
    expect(escaped).not.toHaveBeenCalled()
    later(3_000)
    expect(send('keydown', { key: 'Escape' }).defaultPrevented).toBe(true)
    send('keyup', { key: 'Escape' })
    expect(escaped).toHaveBeenCalledTimes(1)
    expect(heard).toEqual([])
  })

  it('a press on the page is no press outside for a short menu or a small window under it: only the click itself arrives', () => {
    const { send, heard, later } = stand()
    later(1_500)
    for (const kind of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) send(kind)
    expect(send('click', { detail: 1 }).defaultPrevented).toBe(false)
    expect(heard).toEqual(['click'])
  })

  it('Enter and the arrows do what the browser does with them, and nothing behind hears them; Tab stays with the page', () => {
    const { send, heard, later } = stand()
    later(3_000)
    expect(send('keydown', { key: 'Tab' }).defaultPrevented).toBe(false)
    for (const key of ['ArrowDown', 'Enter', ' ']) {
      expect(send('keydown', { key }).defaultPrevented, key).toBe(false)
      expect(send('keyup', { key }).defaultPrevented, key).toBe(false)
    }
    expect(heard).toEqual(['keydown Tab'])
  })

  it('a click that does not count is said and arrives nowhere; closed, the page listens to nothing any more', () => {
    const { send, heard, said, stop } = stand()
    send('pointerdown')
    expect(send('click', { detail: 1 }).defaultPrevented).toBe(true)
    expect(heard).toEqual([])
    expect(said.at(-1)).toBe(true)
    stop()
    send('keydown', { key: 'Enter' })
    expect(heard).toEqual(['keydown Enter'])
  })
})

it('the small page after "I am coming": its Escape and its presses are its own too, everything else is as in any window', () => {
  const page = new EventTarget()
  const escaped = vi.fn()
  const stop = shield(page as unknown as Window, escaped)
  const heard: string[] = []
  for (const kind of ['keydown', 'mousedown', 'pointerdown', 'click']) page.addEventListener(kind, () => heard.push(kind))
  const send = (kind: string, more: object = {}) => page.dispatchEvent(Object.assign(new Event(kind, { cancelable: true }), { repeat: false, ...more }))
  send('keydown', { key: 'Escape' })
  for (const kind of ['pointerdown', 'mousedown', 'click']) send(kind)
  send('keydown', { key: 'Enter' })
  expect(escaped).toHaveBeenCalledTimes(1)
  expect(heard).toEqual(['click', 'keydown'])
  stop()
  send('keydown', { key: 'Escape' })
  expect(escaped).toHaveBeenCalledTimes(1)
})

it('the time runs only while the page can be seen: a tab that comes back begins anew', () => {
  const { send, show, later, heard } = stand()
  later(500)
  show('hidden')
  later(60_000)
  show('visible')
  send('pointerdown')
  expect(send('click', { detail: 1 }).defaultPrevented).toBe(true)
  expect(send('keydown', { key: 'Tab' }).defaultPrevented).toBe(true)
  later(3_000)
  send('pointerdown')
  expect(send('click', { detail: 1 }).defaultPrevented).toBe(false)
  expect(heard).toEqual(['click'])
})

describe('whether a move to the call would take something away', () => {
  type Part = { ours?: boolean; paging?: boolean; value?: string; textContent?: string; readOnly?: boolean; disabled?: boolean }
  const page = ({ windows = [], fields = [], asks = false }: { windows?: Part[]; fields?: Part[]; asks?: boolean }) => {
    const parts = (all: Part[]) => all.map((part) => ({ readOnly: false, disabled: false, ...part, closest: (which: string) => ((part.ours && which.includes('fw-hurt')) || (part.paging && which.includes('ag-paging-panel')) ? {} : null) }))
    const target = Object.assign(new EventTarget(), { document: { querySelectorAll: (which: string) => (which.includes('aria-modal') ? parts(windows) : parts(fields)) } })
    if (asks) target.addEventListener('beforeunload', (event) => event.preventDefault())
    return target as unknown as Window
  }
  it('a page with nothing open and nothing typed: no', () => {
    expect(wouldLose(page({}))).toBe(false)
    expect(wouldLose(page({ windows: [{ ours: true }], fields: [{ value: '' }, { value: '  ' }, { value: 'kept', readOnly: true }, { value: 'made up', ours: true }] }))).toBe(false)
    // The page number of a list ("1 of 1") is nobody's word.
    expect(wouldLose(page({ fields: [{ value: '1', paging: true }] }))).toBe(false)
  })
  it('another window, words in a field or in a box, or a page that asks before it is left: yes', () => {
    expect(wouldLose(page({ windows: [{ ours: true }, {}] }))).toBe(true)
    expect(wouldLose(page({ fields: [{ value: 'Made-up: half a sen' }] }))).toBe(true)
    expect(wouldLose(page({ fields: [{ textContent: 'Made-up: a message' }] }))).toBe(true)
    expect(wouldLose(page({ asks: true }))).toBe(true)
  })
})

it('the small page after "I am coming" waits while another person who is hurt stands there: both listen to the presses, and theirs come first', () => {
  const screen = readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')
  expect(screen.match(/<ComingView/g)).toHaveLength(1)
  expect(screen).toMatch(/\{alarm \? \(\s*<HurtScreenView[\s\S]*?\/>\s*\) : \(\s*<ComingView/)
})

it("the call's own window opened in a tab of its own does not get the page over it at once; when everybody is called anew it does", () => {
  const call = (count: number, comingAt: string | null = null) => ({ id: 'c1', ring: { count, comingAt } }) as unknown as Call
  expect(callKeyOf(call(1))).toBe(callKeyOf(call(1)))
  expect(callKeyOf(call(2))).not.toBe(callKeyOf(call(1)))
  expect(callKeyOf(call(1, '2026-12-23T10:00:00.000Z'))).not.toBe(callKeyOf(call(1)))
})

it('the page is drawn above menus, drawers, notes and hints, for they are drawn above a usual window', () => {
  const css = readFileSync(new URL('./hurt-screen.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.nds-backdrop:has\(> \.fw-hurt-coming\) \{\s*z-index: var\(--nds-z-tooltip\);/)
  expect(css).toMatch(/\.nds-backdrop:has\(> \.fw-hurt-screen\) \{\s*z-index: calc\(var\(--nds-z-tooltip\) \+ 1\);/)
  // So its own button says "Sending…" itself: a hint would lie under the page.
  expect(readFileSync(new URL('./view/HurtScreenView.tsx', import.meta.url), 'utf8')).toContain("{model.busy ? t('busy') : t('come')}")
})
