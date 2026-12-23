import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../lib/i18n/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { basketRead, STITCHING } from './fixtures'
import { BasketDock } from './dock/BasketDock'
import { HelpsTeamLine } from './HelpsTeamLine'
import { deptOf, dockOf, viewOf, type Dock } from './model'

/** Made-up baskets: one that waits for a final inspection on a page of its own, and one of a team this person helps today. */
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, element))
const dock = (read: Parameters<typeof viewOf>[0], leader = false): Dock => dockOf({ view: viewOf(read)!, scanned: false, leader, designPending: false, stepsReady: true, quality: null })
const drawDock = (now: Dock, inspects: boolean, locale: 'en' | 'it' = 'en') => draw(createElement(BasketDock, { model: { dock: now, next: null, here: deptOf(STITCHING, 'en'), canAsk: true, inspects, busy: false, problem: null }, onAction: vi.fn() }), locale)

describe('a basket that waits for its final inspection', () => {
  it('has the inspection as its one big button: no Start, no Done; who works on it may pause', () => {
    const waits = dock(basketRead({ inspection: 'WAITS' }))
    expect(waits).toEqual({ kind: 'inspection', pause: false })
    expect(dock(basketRead({ inspection: 'WAITS', work: { state: 'WORKING', mine: true } }))).toEqual({ kind: 'inspection', pause: true })
    const html = drawDock(waits, true)
    expect(html).toContain('Check: final inspection')
    expect(html).not.toMatch(/>Start<|>Done<|>Passed</)
    expect(drawDock(waits, true, 'it')).toContain('Controlla: Collaudo finale')
  })

  it('who may not inspect reads that it waits, and has no button to a page they cannot open', () => {
    const html = drawDock(dock(basketRead({ inspection: 'WAITS' })), false)
    expect(html).toContain('Waits for its final inspection')
    expect(html).not.toContain('Check: final inspection')
  })

  it('carried past it, Packing has no button for it; checked or never due, the dock is as ever', () => {
    expect(dock(basketRead({ inspection: 'NOT_CHECKED' }))).toEqual({ kind: 'none' })
    expect(dock(basketRead({ inspection: null }))).toEqual({ kind: 'start' })
    expect(dock(basketRead())).toEqual({ kind: 'start' })
  })
})

describe('a basket where nothing is to be done here', () => {
  it('no good piece is left in it: said, with the team leader as the way on; no Start and no Done', () => {
    const none = dock(basketRead({ basket: { ...basketRead().basket!, quantity: 2, atStep: 0 } }))
    expect(none).toEqual({ kind: 'stop', why: 'noGoodPiece', pause: false })
    const html = drawDock(none, false)
    expect(html).toContain('No good piece is left in this basket')
    expect(html).toContain('Ask your team leader')
    expect(html).not.toMatch(/>Start<|>Done</)
  })

  it('it came back to the check and this person may not sign it: said who does; the clock can still be stopped', () => {
    const signs = dock(basketRead({ inspection: 'SIGN', work: { state: 'WORKING', mine: true } }))
    expect(signs).toEqual({ kind: 'stop', why: 'signAgain', pause: true })
    const html = drawDock(signs, false, 'it')
    expect(html).toContain('Chi lo controlla firma di nuovo')
    expect(html).toContain('Pausa')
    expect(html).not.toMatch(/Superato|Chiedi al capo/)
  })

  it('work that this person paused says "Go on", as their list does', () => {
    const paused = { dock: { kind: 'start' } as const, again: true, next: null, here: deptOf(STITCHING, 'en'), canAsk: true, busy: false, problem: null }
    expect(draw(createElement(BasketDock, { model: paused, onAction: vi.fn() }))).toContain('Go on')
  })
})

describe('"You help Team Noor today"', () => {
  it('says the team and has the way back; with no network the button says why it waits', () => {
    const html = draw(createElement(HelpsTeamLine, { team: 'Team Noor', held: null, onStop: vi.fn() }))
    expect(html).toContain('You help Team Noor today')
    expect(html).toContain('Stop helping')
    expect(draw(createElement(HelpsTeamLine, { team: 'Team Noor', held: 'Needs the network', onStop: vi.fn() }))).toContain('Needs the network')
  })
})
