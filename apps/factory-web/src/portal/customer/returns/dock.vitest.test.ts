import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { bandThreadOf } from '../../shell/record/model'
import { PortalRecordFrame } from '../../shell/record/PortalRecordFrame'
import { designScreen as recordScreen } from './record/fixtures'

/**
 * owb-f1d — the portal record frame's dock (B-TH-275, F-SA-264, pp-w1), moved here from the customer's order page: the order page docks
 * no conversation since owb-po6.4 (lead decision, design § 5d — the band's Chat opens the top bar's panel), and a return keeps its dock.
 * The same rules as before, on SCR-187-record: ONE docked conversation, named; narrower than 1280 px the band's "Chat · 2 new" opens it
 * full width; the head row's widths and Hide; hidden, the body takes the whole width and the band brings it back.
 */

const screen = recordScreen as unknown as DesignScreen<unknown>
const draw = (id: string, locale: 'it' | 'en' = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, Object.keys(CATALOGUE[locale])) }, createElement(screen.view, { model: screen.cases.find((item) => item.id === id)!.model })))
const docks = (html: string) => html.match(/<aside[^>]*class="fw-prf-dock"/g)?.length ?? 0

describe('B-TH-275 — the docked conversation (moved from the order page)', () => {
  it('docked: ONE conversation beside the body, named, `#messages` for "Ask a question"; no Messages tab', () => {
    const html = draw('approved')
    expect(docks(html)).toBe(1)
    expect(html).toContain('id="messages"')
    expect(html).toContain('aria-label="Messages about return R-2026-0031"')
    expect(html).toContain('data-mode="docked"')
    expect(html).not.toContain('tab=messages')
  })

  it('under 1280 px: the band’s "Chat · 2 new" (ONE button, no body row) opens the conversation full width', () => {
    const html = draw('th-275-narrow')
    expect(html).toContain('data-mode="stacked"')
    expect(html).toContain('data-view="body"')
    expect(html).not.toContain('fw-prf-bar')
    expect(textOf(html).match(/Chat · 2 new/g)?.length).toBe(1)
    expect(html).toContain('aria-label="Chat, 2 new messages"')
    const open = draw('th-275-narrow-open')
    expect(open).toContain('data-view="thread"')
    expect(open).not.toContain('fw-pband-thread')
  })
})

describe('F-SA-264 / pp-w1 — ONE head row, the widths, Hide / Show (moved from the order page)', () => {
  it('docked: the frame draws no tools row and no door; the chosen width sets the columns', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw('th-275-half', locale)
      expect(html).not.toContain('fw-prf-tools')
      expect(html).not.toContain('fw-prf-door')
      expect(html).toContain('data-width="half"')
      expect(html).toContain('--fw-prf-cols:minmax(0, 1fr) minmax(0, 1fr)')
      expect(html).not.toContain('is-hidden')
    }
    // The thread (PortalThread live) receives `width` + `choose`: its head's ⋯ draws a third · 40 % · half, Hide, Default.
    const handed: Array<{ width?: unknown; choose?: unknown }> = []
    function Probe(props: { width?: unknown; choose?: unknown }) {
      handed.push(props)
      return null
    }
    const frameOf = (design: { mode: 'docked' | 'stacked'; width?: 'third' | 'forty' | 'half'; hidden?: boolean }) =>
      render(createElement(PortalRecordFrame, { thread: createElement(Probe), threadLabel: 'Messages about return R-2026-0031', design, children: createElement('p', null, 'body') }))
    frameOf({ mode: 'docked', width: 'third' })
    expect(handed.at(-1)?.width).toEqual({ widths: ['third', 'forty', 'half'], current: 'third' })
    expect(typeof handed.at(-1)?.choose).toBe('function')
    // Off screen (hidden, or narrower), nothing to choose: no rows.
    frameOf({ mode: 'docked', width: 'third', hidden: true })
    expect(handed.at(-1)?.width).toBeUndefined()
    frameOf({ mode: 'stacked' })
    expect(handed.at(-1)?.choose).toBeUndefined()
  })

  it('hidden: the body takes the whole width, the band’s Chat brings it back (no lone row); the conversation stays mounted', () => {
    const html = draw('th-275-hidden')
    expect(html).toContain('class="fw-prf has-thread is-hidden"')
    expect(html).toContain('fw-pband-thread')
    expect(textOf(html)).toContain('Chat · 2 new')
    expect(docks(html)).toBe(1)
    expect(html.indexOf('fw-pband-thread')).toBeLessThan(html.indexOf('id="main-content"'))
    expect(textOf(draw('th-275-hidden', 'it'))).toContain('Chat · 2 nuovi')
    expect(bandThreadOf({ hasThread: true, mode: 'docked', hidden: true, viewOpen: false, count: 3 })).toEqual({ count: 3 })
    expect(bandThreadOf({ hasThread: true, mode: 'docked', hidden: false, viewOpen: false, count: 3 })).toBeNull()
    expect(bandThreadOf({ hasThread: true, mode: 'stacked', hidden: false, viewOpen: false, count: 0 })).toEqual({ count: 0 })
    expect(bandThreadOf({ hasThread: true, mode: 'stacked', hidden: false, viewOpen: true, count: 2 })).toBeNull()
    expect(bandThreadOf({ hasThread: false, mode: 'stacked', hidden: false, viewOpen: false, count: 2 })).toBeNull()
    // A hidden docked conversation marks nothing read (it is not on screen).
    const frame = readFileSync(new URL('../../shell/record/PortalRecordFrame.tsx', import.meta.url), 'utf8')
    expect(frame).toContain("const onScreen = (mode === 'docked' && !dockHidden) || viewOpen")
  })
})
