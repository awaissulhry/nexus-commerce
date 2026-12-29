import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import type { FloorLocale } from '../lib/i18n/locales'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { LeavePageView } from './frame/view/LeavePageView'
import { LeavePage, type LostByLeaving } from './leave-page'
import { FloorMoves } from './moves'

// A window is drawn outside the page: here in its place, so that its words can be read.
vi.mock('../lib/i18n/ds-parts', async (original) => ({ ...(await original<typeof import('../lib/i18n/ds-parts')>()), Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', null, title, children) : null) }))

/** A page that alone still holds something is never taken away without a word. */

describe('what only this page holds', () => {
  it('nothing: a tap goes at once; something: the person is asked, and it goes or stays as they say', () => {
    const page = new LeavePage()
    const go = vi.fn()
    expect(page.asks(go)).toBe(false)
    page.holds('report')
    expect(page.asks(go)).toBe(true)
    expect(page.getSnapshot()?.lost).toBe('report')
    page.stay()
    expect([page.getSnapshot(), go.mock.calls.length]).toEqual([null, 0])
    page.asks(go)
    page.leave()
    expect([page.getSnapshot(), go.mock.calls.length]).toEqual([null, 1])
    // They left: the next tap asks nothing.
    expect(page.asks(go)).toBe(false)
  })

  it('it reaches the office while the question stands there: nothing is lost any more, and they go; the page is gone: nobody goes anywhere', () => {
    const page = new LeavePage()
    const go = vi.fn()
    page.holds('photo')
    page.asks(go)
    page.holds('photo')
    expect(go).not.toHaveBeenCalled()
    page.holds(null)
    expect([page.getSnapshot(), go.mock.calls.length]).toEqual([null, 1])
    page.holds('photo')
    page.asks(go)
    page.release()
    page.holds(null)
    expect([page.getSnapshot(), go.mock.calls.length]).toEqual([null, 1])
  })
})

describe('the moves of the floor ask it', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('for the person\'s own tap; never for a move of the app itself (a sign-in that ended)', () => {
    const page = new LeavePage()
    const went: string[] = []
    const moves = new FloorMoves({ push: (path) => void went.push(`push ${path}`), replace: (path) => void went.push(`replace ${path}`), at: () => '/floor/incident', reachable: async () => true, held: () => undefined, asks: (go) => page.asks(go) })
    page.holds('report')
    moves.push('/floor')
    expect(went).toEqual([])
    moves.replace('/floor/sign-in')
    expect(went).toEqual(['replace /floor/sign-in'])
    page.leave()
    expect(went).toEqual(['replace /floor/sign-in', 'push /floor'])
  })

  it('the floor wires it: not for the page itself nor for Help; signing out and "report another" ask too; the report page says what it holds', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/asks: \(go, to\) => to\.split\('\?'\)\[0\] !== window\.location\.pathname && !ABOUT_HELP\.has\(to\.split\('\?'\)\[0\]!\) && leavePage\.asks\(go\)/)
    expect(app).toMatch(/case 'sign-out':\s+if \(leavePage\.asks\(\(\) => void signOut\('self'\)\)\)/)
    const report = readFileSync(new URL('./tasks/incident/Incident.tsx', import.meta.url), 'utf8')
    for (const said of [/useEffect\(\(\) => leavePage\.holds\(lost\)/, /useEffect\(\(\) => leavePage\.release/, /leavePage\.asks\(begin\) \|\| begin\(\)/, /'beforeunload', ask/]) expect(report).toMatch(said)
  })
})

it('the question: what is lost, "Stay here" first, in the language of the floor', () => {
  const draw = (lost: LostByLeaving | null, locale: FloorLocale = 'en') =>
    renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor']) }, createElement(FloorWordsProvider, { locale, children: createElement(LeavePageView, { lost, onStay: () => undefined, onLeave: () => undefined }) }))).replace(/<[^>]+>/g, '')
  expect(draw('report')).toMatch(/Not sent yet.*it is lost\..*Stay here.*Leave, do not send it/)
  expect(draw('photo')).toMatch(/A photo is not sent yet.*the photo is lost\. The report itself goes\..*Stay here.*Leave without the photo/)
  expect(draw('report', 'it')).toMatch(/Non ancora mandata.*si perde\..*Resta qui.*Esci, non mandarla/)
  expect(draw('photo', 'ur')).toContain('تصویر')
  expect(draw(null)).toBe('')
})
