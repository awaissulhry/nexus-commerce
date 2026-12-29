import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import type { FloorLocale } from '../lib/i18n/locales'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { LeavePageView } from './frame/view/LeavePageView'
import { LeavePage, type LostByLeaving } from './leave-page'

// A window is drawn outside the page: here in its place, so that its words can be read.
vi.mock('../lib/i18n/ds-parts', async (original) => ({ ...(await original<typeof import('../lib/i18n/ds-parts')>()), Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', null, title, children) : null) }))

/** A sign-out never leaves a report behind without a word. */

describe('what a sign-out leaves behind', () => {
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

it('only signing out asks, and the end of a crew: never a page, never the badge of somebody else; who the question was for is gone, and so is the question', () => {
  const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
  expect(app.match(/leavePage\.asks\([^\n]*/g)).toEqual(["leavePage.asks(() => void signOut('self'))) return setUi((current) => ({ ...current, menu: false }))", 'leavePage.asks(() => void endTheCrew())) return setUi((current) => ({ ...current, menu: false }))'])
  expect(app).toContain('useEffect(() => leavePage.release, [leavePage, me?.worker.id])')
  // The warning before the idle sign-out has said it: its "Sign out now" asks nothing more.
  expect(app).toContain("if (!idle.warning && leavePage.asks(")
})

it('the question: what stays behind, "Stay here" first, in the language of the floor', () => {
  const draw = (lost: LostByLeaving | null, locale: FloorLocale = 'en') =>
    renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor']) }, createElement(FloorWordsProvider, { locale, children: createElement(LeavePageView, { lost, onStay: () => undefined, onLeave: () => undefined }) }))).replace(/<[^>]+>/g, '')
  expect(draw('report')).toMatch(/not sent yet.*goes when you sign in on this tablet again\..*Stay here.*Sign out/)
  expect(draw('photo')).toMatch(/A photo is not sent yet.*The report itself is safe\..*Stay here.*Sign out/)
  expect(draw('report', 'it')).toMatch(/non è ancora partita.*parte quando accedi di nuovo su questo tablet\..*Resta qui.*Esci/)
  expect(draw('photo', 'ur')).toContain('تصویر')
  expect(draw(null)).toBe('')
})
