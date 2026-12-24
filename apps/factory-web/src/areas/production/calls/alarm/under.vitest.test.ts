import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Call } from '../api'
import { watchMade, wouldLose } from './leaving'
import { callKeyOf, goingNow, READ_MS, stillComing, stillOpen } from './model'
import { guard, rest, shield } from './use-stray'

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
  return { page, send, heard, escaped, said, stop, show, later: (ms: number) => vi.setSystemTime(Date.now() + ms) }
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

  it('on the answer and on the number a press counts sooner than on the rest: the page asks what lies under the finger', () => {
    const on = (what: string) => ({ target: { closest: (where: string) => (where.split(', ').includes(what) ? {} : null) } })
    for (const [what, counts] of [['.fw-hurt-come', true], ['a[href^="tel:"]', true], ['.nds-btn', false]] as const) {
      const { page, later, stop } = stand()
      const send = (kind: string, more: object = {}) => {
        const event = Object.assign(new Event(kind, { cancelable: true }), more)
        Object.defineProperty(event, 'target', { value: on(what).target })
        page.dispatchEvent(event)
        return event
      }
      later(3_200)
      send('pointerdown')
      later(300)
      send('pointerdown')
      expect(send('click', { detail: 1 }).defaultPrevented, what).toBe(!counts)
      stop()
    }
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
  const page = ({ windows = [], asks = false }: { windows?: { ours?: boolean }[]; asks?: boolean } = {}) => {
    const target = Object.assign(new EventTarget(), { document: { querySelectorAll: () => windows.map((part) => ({ closest: () => (part.ours ? {} : null) })) } })
    if (asks) target.addEventListener('beforeunload', (event) => event.preventDefault())
    return target as unknown as Window
  }
  it('a page with nothing open and nothing made: no; the page itself is no other window', () => {
    expect(wouldLose(false, page())).toBe(false)
    expect(wouldLose(false, page({ windows: [{ ours: true }] }))).toBe(false)
  })
  it('another window, something the person made here, or a page that asks before it is left: yes', () => {
    expect(wouldLose(false, page({ windows: [{ ours: true }, {}] }))).toBe(true)
    expect(wouldLose(true, page())).toBe(true)
    expect(wouldLose(false, page({ asks: true }))).toBe(true)
  })
})

describe('what a person makes on a page', () => {
  /** An act of the person on a part of the page; `inside`: what it lies in, by its selector. */
  const act = (kind: string, inside: string[]) => {
    const target = new EventTarget()
    let made = 0
    const stop = watchMade(target as unknown as Window, () => void (made += 1))
    const event = new Event(kind)
    Object.defineProperty(event, 'target', { value: { closest: (which: string) => (inside.some((part) => which.split(',').some((one) => one.trim() === part)) ? {} : null) } })
    target.dispatchEvent(event)
    stop()
    target.dispatchEvent(event)
    return made
  }
  it('words, dates, a file, a choice of a list, a tick, a file that is dropped: each of them counts', () => {
    expect(act('input', [])).toBe(1)
    expect(act('change', [])).toBe(1)
    expect(act('drop', [])).toBe(1)
    for (const role of ['option', 'radio', 'checkbox', 'switch', 'menuitemradio', 'menuitemcheckbox']) expect(act('click', [`[role="${role}"]`]), role).toBe(1)
    // A number made with + and − or on the pad: the parts of the kit that they name are still called so.
    for (const [part, file] of [['nds-nstep', 'primitives/NumberStepper.tsx'], ['nds-floor-qty', 'floor/QuantityPad/QuantityPad.tsx']] as const) {
      expect(act('click', [`.${part} button`]), part).toBe(1)
      expect(readFileSync(new URL(`../../../../../../../packages/ui/src/${file}`, import.meta.url), 'utf8')).toMatch(new RegExp(`['"]${part}['"]`))
    }
  })
  it('a usual click, the page number of a list, and an act on the page itself: nothing', () => {
    expect(act('click', [])).toBe(0)
    expect(act('input', ['.ag-paging-panel'])).toBe(0)
    expect(act('click', ['[role="option"]', '.fw-hurt-screen'])).toBe(0)
    expect(act('input', ['.fw-hurt-coming'])).toBe(0)
  })
})

it('the small page goes when the call is over, and only then', () => {
  const one = (id: string) => ({ id, place: null, who: null, number: '112', href: '#' })
  const calls = [{ id: 'a', open: true }, { id: 'b', open: false }] as Call[]
  const all = [one('a'), one('b'), one('c')]
  expect(stillOpen(all, calls)).toEqual([all[0]])
  // Nothing went: the same list, so the page is not drawn again.
  const kept = [one('a')]
  expect(stillOpen(kept, calls)).toBe(kept)
})

it('on a low screen the page can be moved, and the number stands before the buttons', () => {
  const css = readFileSync(new URL('./hurt-screen.css', import.meta.url), 'utf8')
  expect(css.match(/\n\.fw-hurt \{[^}]*\}/)?.[0]).toMatch(/align-content: safe center;[\s\S]*overflow-y: auto;/)
  const view = readFileSync(new URL('./view/HurtScreenView.tsx', import.meta.url), 'utf8')
  expect(view.indexOf('<EmergencyLine')).toBeGreaterThan(0)
  // New browsers answer scrollIntoView with a promise: given back from an effect it breaks the whole page at the next press.
  expect(view).toContain('if (model.failed) void failed.current?.scrollIntoView(')
  expect(view.indexOf('<EmergencyLine')).toBeLessThan(view.indexOf('className="fw-hurt-touch"'))
})

it('the small page after "I am coming" waits while another person who is hurt stands there: both listen to the presses, and theirs come first', () => {
  const screen = readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')
  expect(screen.match(/<ComingView/g)).toHaveLength(1)
  expect(screen).toMatch(/\{alarm \? \(\s*<HurtScreenView[\s\S]*?\/>\s*\) : coming\.length > 0 \? \(\s*<ComingView/)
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

describe('right after "I am coming"', () => {
  /** The rest on a stand-in of the window; `reached`: what the page under it and the call's own window still get. */
  const after = () => {
    vi.useFakeTimers()
    vi.setSystemTime(T)
    const page = new EventTarget()
    const waits: boolean[] = []
    const end = rest(page as unknown as Window, (is) => waits.push(is))
    const reached: string[] = []
    for (const kind of ['keydown', 'keyup', 'pointerdown', 'mousedown', 'click']) page.addEventListener(kind, (event) => reached.push(kind + ((event as { key?: string }).key ?? '')))
    const send = (kind: string, more: object = {}) => {
      const event = Object.assign(new Event(kind, { cancelable: true }), { repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...more })
      page.dispatchEvent(event)
      return event
    }
    const tap = () => ['pointerdown', 'pointerup', 'mousedown', 'mouseup'].map((kind) => send(kind)).concat(send('click', { detail: 1 }))
    return { page, end, reached, send, tap, waits }
  }

  it('the taps of a person who types on reach neither a menu nor "I cannot come"; the first one after a pause does', () => {
    const { reached, tap, waits } = after()
    for (let taps = 0; taps < 9; taps++) {
      const events = tap()
      expect(events.at(-1)!.defaultPrevented).toBe(true)
      // No field takes the cursor, so no keyboard comes up.
      expect(events[2]!.defaultPrevented).toBe(true)
      vi.advanceTimersByTime(300)
    }
    expect(reached).toEqual([])
    // It is said while the taps wait, and no longer.
    expect(waits.at(-1)).toBe(true)
    vi.advanceTimersByTime(700)
    expect(waits.at(-1)).toBe(false)
    expect(tap().at(-1)!.defaultPrevented).toBe(false)
    expect(reached).toEqual(['pointerdown', 'mousedown', 'click'])
  })

  it('a finger that went down in it and up after it presses nothing; the click of a press on the page as it went neither', () => {
    const { reached, send } = after()
    expect(send('click', { detail: 1 }).defaultPrevented).toBe(true)
    vi.advanceTimersByTime(1_000)
    send('pointerdown')
    vi.advanceTimersByTime(3_000)
    expect(send('click', { detail: 1 }).defaultPrevented).toBe(true)
    expect(reached).toEqual([])
  })

  it('keys too, but never those of the browser; over, it listens to nothing any more', () => {
    const { reached, send, end } = after()
    for (const key of ['a', 'Enter', 'Tab']) expect(send('keydown', { key }).defaultPrevented, key).toBe(true)
    send('keyup', { key: 'a' })
    expect(send('keydown', { key: 'c', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(reached).toEqual(['keydownc'])
    end()
    send('keydown', { key: 'Enter' })
    expect(reached).toEqual(['keydownc', 'keydownEnter'])
  })

  it('the page of a second person stands there before the answer about the first one is back: the next press on it counts, and nothing rests', () => {
    // As it runs in the browser: the second page has its own guard; the answer comes, and no rest begins over it.
    const { send, heard, later } = stand()
    later(1_100)
    send('pointerdown')
    expect(send('click', { detail: 1 }).defaultPrevented).toBe(false)
    expect(heard).toEqual(['click'])
    // With a rest over it that press was lost.
    const other = stand()
    rest(other.page as unknown as Window)
    other.later(1_100)
    other.send('pointerdown')
    expect(other.send('click', { detail: 1 }).defaultPrevented).toBe(true)
    const screen = readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')
    expect(screen).toMatch(/showing\.current = alarm\?\.call\.id \?\? null/)
    expect(screen).toMatch(/await comeToCall\(api, call\)[^]{0,300}if \(showing\.current === null \|\| showing\.current === call\.id\) resting\.current = rest\(window, setWaits\)/)
  })

  it('it is wired: it begins before the page goes, for "I am coming" and "Open the call", and ends when another person is hurt', () => {
    const screen = readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')
    expect(screen.match(/resting\.current = rest\(window, setWaits\)\n\s+close\(one\)/g)).toHaveLength(2)
    expect(screen).toContain('{waits ? <RestLine /> : null}')
    expect(screen).toMatch(/if \(page !== null\) resting\.current\?\.\(\)/)
    // The small page opens after the browser's step back, which would close it (seen in a browser).
    expect(screen).toMatch(/if \(where !== 'UNREAD'\) return[^]{0,250}window\.setTimeout\(\(\) => \(stillComing\(/)
  })

  it('where they are on their way to the call: away again at once, also back to where they came from, is not read', () => {
    const going = { from: '/w/A/home', since: null }
    const there = { from: '/w/A/home', since: T }
    expect(goingNow(going, '/w/A/home', '/w/A/calls', T)).toBe('NOT_YET')
    expect(goingNow(going, '/w/A/calls', '/w/A/calls', T)).toBe('THERE')
    expect(goingNow(going, '/w/A/shipping', '/w/A/calls', T)).toBe('UNREAD')
    for (const path of ['/w/A/home', '/w/A/shipping']) expect([goingNow(there, path, '/w/A/calls', T + READ_MS - 1), goingNow(there, path, '/w/A/calls', T + READ_MS)], path).toEqual(['UNREAD', 'READ'])
  })

  it('who left the call\'s own window before anybody could read it reads it again: while the call is open, nobody is there, and they did not take it back', () => {
    const its = (over: object) => [{ id: 'c1', open: true, ring: { count: 0, comingAt: '2026-12-23T10:00:00.000Z', here: false }, ...over }] as unknown as Call[]
    expect(stillComing(its({}), 'c1')).toBe(true)
    expect([stillComing(its({ open: false }), 'c1'), stillComing(its({ ring: { count: 0, comingAt: null, here: false } }), 'c1'), stillComing(its({ ring: { count: 0, comingAt: '2026-12-23T10:00:00.000Z', here: true } }), 'c1'), stillComing([], 'c1')]).toEqual([false, false, false, false])
  })
})
