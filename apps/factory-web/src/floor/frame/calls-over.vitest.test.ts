import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { CallForMe } from '../calls/api'
import { comerOf, followSizes, isSmall, nextSmallIn, sizedBy, WHOLE_MS } from './call-size'
import { asksPin, callsOver, isWriting, topWindow, watchPin, watchTopWindow } from './calls-over'

/** A call while a window is open. Made-up calls. */
const call = (id: string, more: Partial<CallForMe> = {}) => ({ id, hurt: false, mine: false, here: false, closed: null, group: 'HELP', comers: [], ...more }) as unknown as CallForMe
const sent = (step: string, ticks = 'recorded') => ({ step, ticks }) as never
const ids = (calls: readonly CallForMe[]) => calls.map((one) => one.id)

describe('callsOver', () => {
  it('a call nobody of this phone answered stands in the window; one answered before the window opened does not', () => {
    expect(ids(callsOver([call('a'), call('b', { mine: true })], {}, {}, new Set()))).toEqual(['a'])
    expect(ids(callsOver([call('a')], { a: sent('ON_THE_WAY') }, {}, new Set()))).toEqual([])
  })
  it('answered inside the window it stays, so the answer is read; solved, it goes', () => {
    expect(ids(callsOver([call('a')], { a: sent('ON_THE_WAY') }, {}, new Set(['a'])))).toEqual(['a'])
    expect(ids(callsOver([call('a')], { a: sent('SOLVED') }, {}, new Set(['a'])))).toEqual([])
  })
  it('two calls at once: the person hurt stands first', () => {
    expect(ids(callsOver([call('a'), call('b', { hurt: true }), call('c')], {}, {}, new Set()))).toEqual(['b', 'a', 'c'])
  })
  it('a person hurt always stands there, also when this person is coming already', () => {
    expect(ids(callsOver([call('a', { hurt: true, mine: true })], {}, {}, new Set()))).toEqual(['a'])
  })
})

it('the window on top: the last one opened; one under another is still, and is not it', () => {
  const dialog = (name: string, inert: boolean) => ({ name, closest: () => (inert ? {} : null) })
  const page = (list: unknown[]) => ({ querySelectorAll: () => list }) as unknown as Document
  expect(topWindow(page([]))).toBeNull()
  expect(topWindow(page([dialog('under', true), dialog('top', false)]))).toMatchObject({ name: 'top' })
})

it('a window that asks for a PIN, also one step later: every call is one line until a tap, and the keys keep the height of the phone', () => {
  let pin: object | null = null
  const window = { querySelector: () => pin } as unknown as HTMLElement
  let look = () => undefined as void
  const Observer = class { constructor(again: () => void) { look = again } observe() {} disconnect() {} } as unknown as typeof MutationObserver
  const said: boolean[] = []
  watchPin(window, (asks) => said.push(asks), Observer)
  pin = {}
  look()
  expect([said, asksPin(window), asksPin(null)]).toEqual([[false, true], true, false])
  const here = readFileSync(fileURLToPath(new URL('./CallsHere.tsx', import.meta.url)), 'utf8')
  // A new ring opens nothing there, and the tap opens all of them.
  expect(here).toMatch(/if \(inWindow && \(pin \|\| [^\n]*\{[^]*if \(first && !tapped\) return <CallLine [^\n]*more=\{more\.length\}[^\n]*setTappedIn\(host\)/)
})

it('on a phone the small card is one row, what and where, so that the number somebody types stays in sight; the words for a person hurt are never cut; a window keeps every line', () => {
  const css = readFileSync(fileURLToPath(new URL('./calls-over.css', import.meta.url)), 'utf8')
  const phone = css.slice(css.indexOf('@media (max-width: 479.98px)')).split('\n}\n')[0]!
  const rules = [...phone.matchAll(/^ {2}(\.[^{]+) \{([^}]*)\}/gm)].map((found) => ({ of: found[1]!, says: found[2]! }))
  expect(rules.length).toBeGreaterThan(8)
  // In a window only the word "Open" gives its room to the words of the call: the arrow says it.
  expect(rules.filter((rule) => !rule.of.startsWith('.fw-calls-page')).map((rule) => rule.of)).toEqual(['.fw-call-line .fw-call-line-open'])
  const hurt = rules.filter((rule) => rule.of.includes('hurt'))
  expect(hurt.length).toBeGreaterThan(3)
  expect(hurt.filter((rule) => /ellipsis|nowrap/.test(rule.says))).toEqual([])
  const line = readFileSync(fileURLToPath(new URL('./view/CallLine.tsx', import.meta.url)), 'utf8')
  expect(line).toContain('{call.hurt ? null : <span className="fw-call-line-what">')
  // Who called is still read aloud, once: the short words are for the eye.
  expect(line).toContain('<span className="fw-call-line-hurt" aria-hidden>')
})

it('the upper window closes by itself while a call waits: the card moves to the window that is left', () => {
  const lower = { name: 'lower', still: true }
  let open: { name: string; still: boolean }[] = [lower, { name: 'upper', still: false }]
  const page = { body: {}, querySelectorAll: () => open.map((one) => ({ name: one.name, closest: () => (one.still ? {} : null) })) } as unknown as Document
  const watched: { look: () => void; options?: MutationObserverInit; ended?: boolean }[] = []
  class Observer {
    private readonly own: (typeof watched)[number]
    constructor(look: () => void) {
      this.own = { look }
      watched.push(this.own)
    }
    observe(_: unknown, options: MutationObserverInit) {
      this.own.options = options
    }
    disconnect() {
      this.own.ended = true
    }
  }
  const tops: (string | null)[] = []
  const end = watchTopWindow(page, (top) => tops.push((top as unknown as { name: string } | null)?.name ?? null), Observer as unknown as typeof MutationObserver)
  const tell = (which: (options: MutationObserverInit) => unknown) => watched.filter((one) => which(one.options!)).forEach((one) => one.look())
  // First the upper one is gone and the lower one is still; a moment later the lower one takes presses again.
  open = [lower]
  tell((options) => options.childList)
  lower.still = false
  tell((options) => options.attributeFilter?.includes('inert') && options.subtree)
  expect(tops).toEqual(['upper', null, 'lower'])
  end()
  expect(watched.every((one) => one.ended)).toBe(true)
})

it('the frame of every page draws it', () => {
  const frame = readFileSync(fileURLToPath(new URL('./view/FloorFrameView.tsx', import.meta.url)), 'utf8')
  expect(frame).toContain('<CallsHere strip={strip}')
  // The cover of "Are you still there?" while it is up, not only that there is one.
  expect(frame).toContain('covered={frame.idle?.warning ?? false}')
})

it('on the page the card stays in sight while a call waits, also scrolled down; answered, it scrolls away with the page', () => {
  expect(readFileSync(fileURLToPath(new URL('./view/FloorFrameView.tsx', import.meta.url)), 'utf8')).toContain('<CallsHere')
  expect(readFileSync(fileURLToPath(new URL('./calls-over.css', import.meta.url)), 'utf8')).toMatch(/\.fw-calls-page\[data-waits='true'\] \{[^}]*position: sticky/)
})

it('the focus is left with somebody who writes, in a field or a list of choices; on a PIN pad; a button or a tick box is no writing', () => {
  const at = (matches: boolean, pad = false) => ({ matches: () => matches, closest: () => (pad ? ({} as Element) : null) }) as unknown as Element
  expect([isWriting(null), isWriting(at(true)), isWriting(at(false)), isWriting(at(false, true))]).toEqual([false, true, false, true])
})

describe('how big a call stands', () => {
  const at = 1_000_000
  const open = (more: Partial<CallForMe> = {}) => call('a', { hurt: true, status: 'SENT', rung: 0, escalated: false, ...more })
  const start = followSizes({}, [open()], at)
  it('whole when it comes; one line after half a minute without a press', () => {
    expect(isSmall(start['a'], open(), at + WHOLE_MS - 1)).toBe(false)
    expect(isSmall(start['a'], open(), at + WHOLE_MS)).toBe(true)
    expect(nextSmallIn(start, at + 10_000)).toBe(20_000)
    expect(nextSmallIn(start, at + WHOLE_MS)).toBeNull()
  })
  it('one line as soon as somebody else comes; a tap opens it again for its half minute', () => {
    const others = open({ comers: [{ name: 'Ann Demo', office: false, minutes: 0, here: false }] })
    expect(isSmall(start['a'], others, at + 1_000)).toBe(true)
    const opened = sizedBy(start, 'a', 'open', at + 2_000)
    expect(isSmall(opened['a'], others, at + 3_000)).toBe(false)
    expect(isSmall(opened['a'], others, at + 2_000 + WHOLE_MS)).toBe(true)
  })
  it('"Make it small" at once; each new ring makes it whole again, also when somebody comes who is not there yet; not when somebody is there', () => {
    const small = sizedBy(start, 'a', 'small', at + 1_000)
    expect(isSmall(small['a'], open(), at + 1_001)).toBe(true)
    const rung = open({ rung: 1 })
    expect(isSmall(followSizes(small, [rung], at + 90_000)['a'], rung, at + 90_001)).toBe(false)
    const nobody = open({ escalated: true })
    expect(isSmall(followSizes(small, [nobody], at + 90_000)['a'], nobody, at + 90_001)).toBe(false)
    const notThere = open({ rung: 1, comers: [{ name: 'Ann Demo', office: false, minutes: 4, here: false }] })
    const grown = followSizes(small, [notThere], at + 90_000)['a']
    expect([isSmall(grown, notThere, at + 90_001), isSmall(grown, notThere, at + 90_000 + WHOLE_MS)]).toEqual([false, true])
    const there = open({ rung: 1, comers: [{ name: 'Ann Demo', office: false, minutes: 4, here: true }] })
    expect(isSmall(followSizes(small, [there], at + 90_000)['a'], there, at + 90_001)).toBe(true)
  })
  it('an answer that did not go is never small', () => {
    expect([isSmall(start['a'], open(), at + WHOLE_MS, { ticks: 'refused' }), isSmall(start['a'], open(), at + WHOLE_MS, { ticks: 'recorded' })]).toEqual([false, true])
  })
  it('the line tells of one who is there, else of who said it last', () => {
    const [far, near, there] = [{ name: 'Ann Demo', office: false, minutes: 9, here: false }, { name: 'Bo Demo', office: false, minutes: 1, here: false }, { name: 'Cy Demo', office: false, minutes: 5, here: true }]
    expect([comerOf({ comers: [] }), comerOf({ comers: [far, near] }), comerOf({ comers: [far, near, there] })]).toEqual([null, near, there])
  })
  it('a second person hurt is whole while the first stands small; nothing new: the same sizes', () => {
    const small = sizedBy(start, 'a', 'small', at)
    const two = [open(), call('b', { hurt: true, status: 'SENT', rung: 0, escalated: false })]
    const both = followSizes(small, two, at + 5_000)
    expect([isSmall(both['a'], two[0]!, at + 5_001), isSmall(both['b'], two[1]!, at + 5_001)]).toEqual([true, false])
    expect(followSizes(both, two, at + 6_000)).toBe(both)
    expect(Object.keys(followSizes(both, [two[1]!], at + 7_000))).toEqual(['b'])
  })
  it('small is no answer: the line only opens the card, and the button only makes it small', () => {
    const here = readFileSync(fileURLToPath(new URL('./CallsHere.tsx', import.meta.url)), 'utf8')
    expect(here).toContain("<MakeSmall onPress={() => (setTappedIn(null), shrinks.forEach((call) => by(call.id, 'small')))} />")
    expect(here).toContain("<CallLine key={call.id} call={call} sent={strip.sent[call.id]} onOpen={() => by(call.id, 'open')} />")
    // The half minute counts from the moment itself, not from a page opened hours ago.
    expect(here).toContain('nextSmallIn(followed, Date.now())')
    // The one place where something is said to the office is the card's own press.
    expect(here.match(/strip\.onPress\(/g)).toHaveLength(1)
  })
})

it('the card of a call is drawn at ONE place of the floor, on the page or in the open window: a second one would say the same call twice', () => {
  const floor = fileURLToPath(new URL('../', import.meta.url))
  const files = readdirSync(floor, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx'))
  expect(files.length).toBeGreaterThan(100)
  expect(files.filter((file) => readFileSync(`${floor}${file}`, 'utf8').includes('<CallsStrip'))).toEqual(['frame/CallsHere.tsx'])
})
