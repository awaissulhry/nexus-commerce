import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { messagesFor } from '../../../../lib/i18n/messages'
import type { Call } from '../api'
import { putAside, readAside } from './aside'
import { holdBack, OVER_AFTER_MS } from './hold-back'
import { callKeyOf, hurtAlarmOf, isForgotten, waitedOf } from './model'
import { HurtLinesView, MOST_LINES, type HurtLine } from './view/HurtLines'

/** A call for a person hurt that somebody put aside: a red line on every page, and over the page again only when there is something new. Every name is made up. */

const T = Date.parse('2026-12-24T06:00:00.000Z')
const MIN = 60_000
const at = (ms: number) => new Date(T + ms)
interface Over { id?: string; sent?: number; coming?: number | null; here?: boolean; rung?: number; old?: boolean; rings?: boolean; open?: boolean; place?: string | null; who?: string | null }
const call = (over: Over = {}) =>
  ({
    id: over.id ?? 'c1',
    open: over.open ?? true,
    version: 3,
    type: { code: 'SAFETY' },
    sentAt: at(over.sent ?? 0).toISOString(),
    old: over.old ?? false,
    station: { id: 's', code: 'ST-1', name: 'Sewing 1' },
    saidPlace: over.place === undefined ? null : { name: over.place },
    calledBy: over.who ?? 'Made-up Mia',
    ring: { count: over.rung ?? 0, comingAt: over.coming == null ? null : at(over.coming).toISOString(), here: over.here ?? false, rings: over.rings ?? false },
  }) as unknown as Call

/** This browser's own memory, as every page of it finds it. */
const memory = () => {
  const kept = new Map<string, string>()
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), kept }
}
/** A page that is opened: what it shows of these calls to this person. */
const page = (store: ReturnType<typeof memory>, person: string, calls: readonly Call[], now: Date) => {
  const { alarm, lines } = hurtAlarmOf(calls, new Set(Object.keys(readAside(store, person, now.getTime()))), now)
  return { over: alarm?.call.id ?? null, key: alarm?.key ?? '', lines: lines.map((one) => one.call.id) }
}
const escape = (store: ReturnType<typeof memory>, person: string, key: string, now: Date) => void putAside(store, person, {}, key, now.getTime())
afterEach(() => vi.useRealTimers())

describe('put aside once', () => {
  it('two calls at once: each covers the page until it is put aside; then both are lines on every page that is opened, the longest waiting first', () => {
    const store = memory()
    const calls = [call({ id: 'second', sent: 5 * MIN }), call({ id: 'first' })]
    const first = page(store, 'u1', calls, at(6 * MIN))
    expect(first).toMatchObject({ over: 'first', lines: [] })
    escape(store, 'u1', first.key, at(6 * MIN))
    const second = page(store, 'u1', calls, at(6 * MIN))
    expect(second).toMatchObject({ over: 'second', lines: ['first'] })
    escape(store, 'u1', second.key, at(6 * MIN))
    // Another page, a new tab, the same browser an hour later.
    for (const later of [6, 7, 66]) expect(page(store, 'u1', calls, at(later * MIN)), `${later}`).toMatchObject({ over: null, lines: ['first', 'second'] })
  })

  it('two of yesterday that were put aside never take the place of the one of now: it stands first, though they wait longer', () => {
    const store = memory()
    const calls = [call({ id: 'yesterday 1', old: true }), call({ id: 'yesterday 2', sent: MIN, old: true }), call({ id: 'still rings', sent: 600 * MIN, old: true, rings: true }), call({ id: 'now', sent: 900 * MIN }), call({ id: 'a moment ago', sent: 901 * MIN })]
    for (const one of calls) escape(store, 'u1', callKeyOf(one), at(902 * MIN))
    expect(page(store, 'u1', calls, at(902 * MIN)).lines).toEqual(['now', 'a moment ago', 'still rings', 'yesterday 1', 'yesterday 2'])
  })

  it('it is put aside for this person only: who comes to the same computer next sees it whole', () => {
    const store = memory()
    escape(store, 'u1', callKeyOf(call()), at(MIN))
    expect(page(store, 'u1', [call()], at(MIN))).toMatchObject({ over: null, lines: ['c1'] })
    expect(page(store, 'u2', [call()], at(MIN))).toMatchObject({ over: 'c1', lines: [] })
  })

  it('it covers the page again when everybody is called anew, when somebody said that they come and is not there, and when it says another place or name', () => {
    const store = memory()
    escape(store, 'u1', callKeyOf(call()), at(MIN))
    const again: [string, Call][] = [
      ['rings anew', call({ rung: 1 })],
      ['nobody is there', call({ coming: 2 * MIN })],
      ['another place', call({ place: 'Cutting room' })],
      ['nobody knows where', call({ place: null })],
      ['another name', call({ who: 'Made-up Tom' })],
    ]
    for (const [why, now] of again) {
      const shown = page(store, 'u1', [now], at(5 * MIN))
      expect(shown, why).toMatchObject({ over: 'c1', lines: [] })
      const next = memory()
      escape(next, 'u1', shown.key, at(5 * MIN))
      expect(page(next, 'u1', [now], at(6 * MIN)), why).toMatchObject({ over: null, lines: ['c1'] })
    }
  })

  it('a new call covers the page, whatever was put aside; its first half minute is as before', () => {
    const store = memory()
    escape(store, 'u1', callKeyOf(call()), at(MIN))
    const calls = [call(), call({ id: 'new', sent: 2 * MIN })]
    expect(hurtAlarmOf(calls, new Set([callKeyOf(call())]), at(2 * MIN + 10_000))).toMatchObject({ alarm: null, lookAt: T + 2 * MIN + 30_000 })
    expect(page(store, 'u1', calls, at(2 * MIN + 31_000))).toMatchObject({ over: 'new', lines: ['c1'] })
  })

  it('the line goes when somebody comes, when somebody is there and when it is over, and only then: also a call for which no phone rings any more keeps it', () => {
    const store = memory()
    escape(store, 'u1', callKeyOf(call({ rung: 3 })), at(MIN))
    const lines = (now: Call, later: number) => page(store, 'u1', [now], at(later * MIN)).lines
    expect(lines(call({ rung: 3, coming: 5 * MIN }), 6)).toEqual([])
    expect(lines(call({ rung: 3, coming: 5 * MIN, here: true }), 60)).toEqual([])
    expect(lines(call({ rung: 3, open: false }), 60)).toEqual([])
    expect(lines(call({ rung: 3, old: true }), 586)).toEqual(['c1'])
    // It rang on while no page of theirs was open, and stopped since: no page is covered for it, and it is not forgotten.
    expect(page(store, 'u1', [call({ rung: 40, old: true })], at(586 * MIN))).toMatchObject({ over: null, lines: ['c1'] })
    // Nobody here put it aside: as before it is in the list only.
    expect(page(store, 'u2', [call({ rung: 40, old: true })], at(586 * MIN))).toMatchObject({ over: null, lines: [] })
    // Phones still ring for it: over the page, as before.
    expect(page(store, 'u1', [call({ rung: 40, old: true, rings: true })], at(400 * MIN))).toMatchObject({ over: 'c1', lines: [] })
  })
})

describe('what this browser keeps', () => {
  it('no name and no place; after a week nothing; a broken or a closed memory covers the page and breaks nothing', () => {
    const store = memory()
    escape(store, 'u1', callKeyOf(call({ place: 'Cutting room' })), at(0))
    expect([...store.kept.values()].join()).not.toMatch(/Mia|Cutting/)
    expect(Object.keys(readAside(store, 'u1', T + 8 * 24 * 60 * MIN))).toEqual([])
    store.setItem([...store.kept.keys()][0]!, '{no')
    expect(readAside(store, 'u1', T)).toEqual({})
    const closed = { getItem: () => { throw new Error('closed') }, setItem: () => { throw new Error('closed') } }
    expect(Object.keys(putAside(closed, 'u1', {}, 'c1:first:0:x', T))).toEqual(['c1:first:0:x'])
    expect(putAside(null, 'u1', { 'c0:first:0:x': T }, 'c1:first:0:x', T)).toEqual({ 'c0:first:0:x': T, 'c1:first:0:x': T })
  })

  it('what another tab put aside stays, and never more than a hundred', () => {
    const store = memory()
    escape(store, 'u1', 'a:first:0:x', at(0))
    expect(Object.keys(putAside(store, 'u1', {}, 'b:first:0:x', T + 1)).sort()).toEqual(['a:first:0:x', 'b:first:0:x'])
    for (let i = 0; i < 120; i++) escape(store, 'u1', `n${i}:first:0:x`, at(10 + i))
    const kept = Object.keys(readAside(store, 'u1', T + MIN))
    expect(kept).toHaveLength(100)
    expect(kept).toContain('n119:first:0:x')
  })
})

describe('the line', () => {
  const line = (over: Partial<HurtLine> = {}): HurtLine => ({ key: 'k', id: 'c1', version: 3, place: 'Sewing 1 · ST-1', who: 'Made-up Mia', waited: waitedOf(at(0).toISOString(), T + 586 * MIN), href: '/w/SEED/production/calls?open=c1', nobodyThere: false, old: false, forgotten: false, busy: false, failed: false, ...over })
  const nothing = { onCome: () => undefined, onOpen: () => undefined, onOver: () => undefined, onAll: () => undefined }
  const draw = (lines: readonly HurtLine[], locale: 'en' | 'it' = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['office-hurt-alarm']) }, createElement(HurtLinesView, { lines, callsHref: '/w/SEED/production/calls', actions: nothing })))
  const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((one) => words(one[1]!).trim())

  it('says who, where and how long, and has the buttons; none of them closes it', () => {
    const html = draw([line()])
    expect(words(html)).toContain('Someone is hurt. Where: Sewing 1 · ST-1. Made-up Mia called. Nobody has answered for 9 h 46 min.')
    expect(buttons(html)).toEqual(['I am coming', 'Open the call'])
    expect(html).toMatch(/<a href="\/w\/SEED\/production\/calls\?open=c1">Where: Sewing 1 · ST-1\.<\/a>/)
    expect(html).not.toMatch(/dismiss|aria-label="Close/i)
    expect(words(draw([line({ place: null, who: null })], 'it'))).toContain('Qualcuno si è fatto male. Non si sa ancora dove. Chiedi in reparto. Nessuno risponde da 9 h 46 min.')
  })

  it('a call that rings nowhere any more can be ended there, no other one: an old one still rings, for who called may have fainted; when somebody said that they come and is not there, the call itself says how to go on', () => {
    expect(buttons(draw([line({ old: true })]))).toEqual(['I am coming', 'Open the call'])
    expect(buttons(draw([line({ old: true, forgotten: true })]))).toEqual(['I am coming', 'It is over'])
    expect(buttons(draw([line({ old: true, forgotten: true })], 'it'))).toEqual(['Sto arrivando', 'È finita'])
    expect(buttons(draw([line({ nobodyThere: true })]))).toEqual(['Open the call'])
    expect(buttons(draw([line({ nobodyThere: true, old: true, forgotten: true })]))).toEqual(['It is over', 'Open the call'])
    expect(words(draw([line({ nobodyThere: true })]))).toContain('Somebody said that they come. Nobody is there yet.')
    expect(words(draw([line({ failed: true })]))).toContain('It did not go. Press again.')
  })

  it('many of them never hide the page: two, and the others counted with the way to all', () => {
    const html = draw(['a', 'b', 'c', 'd', 'e'].map((key) => line({ key, id: key })))
    expect(html.match(/<li>/g)).toHaveLength(MOST_LINES)
    expect(html).toMatch(/<a [^>]*href="\/w\/SEED\/production\/calls"[^>]*>3 more calls, new ones too: open the list<\/a>/)
    expect(words(draw(['a', 'b', 'c'].map((key) => line({ key, id: key }))))).toContain('1 more call, a new one: open the list')
    // One of the hidden ones is of now: said, and it stands out.
    expect(html).toContain('class="fw-hurt-lines-more fw-hurt-lines-new"')
    const old = draw(['a', 'b', 'c', 'd'].map((key) => line({ key, id: key, old: key > 'b' })))
    expect(old).toContain('class="fw-hurt-lines-more"')
    expect(words(old)).toContain('2 more calls: open the list')
    expect(draw([])).toBe('')
  })

  it('forgotten is a call without a sign of life for longer than a shift, by the last sign and not by the press', () => {
    const its = (over: object) => ({ old: true, sentAt: at(0).toISOString(), ...over }) as unknown as Call
    expect([isForgotten(its({}), T + 480 * MIN), isForgotten(its({}), T + 481 * MIN)]).toEqual([false, true])
    expect(isForgotten(its({ aliveAt: at(200 * MIN).toISOString() }), T + 481 * MIN)).toBe(false)
    expect(isForgotten(its({ old: false }), T + 481 * MIN)).toBe(false)
  })

  it('says the time in whole minutes, and in hours when there are any', () => {
    const said = (minutes: number) => waitedOf(at(0).toISOString(), T + minutes * MIN)
    expect(said(0.5)).toEqual({ key: 'line.minutes', params: { h: 0, m: 1 } })
    expect(said(59)).toEqual({ key: 'line.minutes', params: { h: 0, m: 59 } })
    expect(said(60)).toEqual({ key: 'line.hours', params: { h: 1, m: 0 } })
  })
})

describe('"It is over" on the line', () => {
  it('goes ten seconds after the press; taken back, or when the line goes before, it never goes', () => {
    vi.useFakeTimers()
    const over = vi.fn()
    holdBack(over, OVER_AFTER_MS)
    vi.advanceTimersByTime(OVER_AFTER_MS - 1)
    expect(over).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(over).toHaveBeenCalledTimes(1)
    holdBack(over, OVER_AFTER_MS)()
    vi.advanceTimersByTime(OVER_AFTER_MS * 2)
    expect(over).toHaveBeenCalledTimes(1)
  })

  it('it is wired: with the version of the press, one line for one key, and never at once', () => {
    const view = readFileSync(new URL('./view/HurtLines.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<Line key={line.key}')
    expect(view).toMatch(/holdBack\(\(\) => \{\s*setEnds\(null\)\s*over\.current\(line\.id, ends\)\s*\}, OVER_AFTER_MS\)/)
    expect(view.match(/onOver/g)).toHaveLength(3)
    // The way to all of them is the page's own too: no press by mistake, and no new page over typed words.
    expect(view).toContain('onClick={here(meant(actions.onAll))}')
    const screen = readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')
    expect(screen).toContain('await solveCall(api, { id, version }, {})')
    expect(screen).toMatch(/const openAll = \(\) => \(wouldLose\(made\.current\) \? void window\.open\(/)
  })
})

it('the lines stand in the strip of the shell, under the bar and before the page, in the office and in a window page; Escape, "Close here" and "Open the call" put aside', () => {
  const shell = readFileSync(new URL('../../../../shell/office/view/OfficeShellView.tsx', import.meta.url), 'utf8')
  const strips = [...shell.matchAll(/<div ref=\{setTopLines\} className="fw-top-lines" \/>/g)].map((one) => one.index)
  const pages = [...shell.matchAll(/<main id="main-content" tabIndex/g)].map((one) => one.index)
  expect([strips.length, pages.length, shell.match(/<TopLinesContext\.Provider value=\{topLines\}>/g)?.length]).toEqual([2, 2, 2])
  expect(strips[0]!).toBeLessThan(pages[0]!)
  expect(pages[0]!).toBeLessThan(strips[1]!)
  expect(strips[1]!).toBeLessThan(pages[1]!)
  const screen = readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')
  expect(screen).toMatch(/createPortal\(<HurtLinesView [^]*?, topLines\)/)
  expect(screen).toContain('onClose: () => close(alarm)')
  expect(screen.match(/close\(one\)/g)).toHaveLength(2)
  expect(screen).toContain('const close = (one: HurtAlarm) => aside.put(one.key)')
})
