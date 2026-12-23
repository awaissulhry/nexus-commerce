import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { accessOutcomeOf, lockFootOf } from './access'
import { basketReadSchema } from './api'
import { basketRead, FRAME, STITCHING } from './fixtures'
import { flag } from './help/fixtures'
import { AskCardView, type AskCardModel } from './help/view/AskCardView'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf, type BasketView } from './model'
import { BasketPageView, type BasketPageAction, type BasketPageViewModel } from './page/view/BasketPageView'
import { STEPS_READY } from './steps'

/**
 * owr-s5-15 (written, run at the end: the Owner's rule) — "Ask the team leader" on a locked basket is ONE tap (design P/floor.js:53;
 * P/core.js:388 ASKS_F `access` "Let me work on this basket"; P/core.js:659 the answer gives the basket; P/fsteps.js:138 Answered only).
 * Floor rule (taps): before = the Ask window + the need + Send (3); after = 1.
 *   the lock's foot    the one big purple button (ONE tap sends it, no window) → the yellow "Asked" chip in its place; a site with no
 *                      such ask: the button opens the Ask window as before; another team's basket keeps "Help: take it"
 *   the tap            told, already told, saved on the phone = asked; no department = the pick's words; a refusal = its words
 *   opens              the page reads again on a call answered or a give changed (the floor's live stream), only while the chip stands
 *   the leader         the ask card of the locked basket's ask: Answered only (no On my way / I take it)
 * Walls: no customer name, no price, no person in what the lock draws.
 */

// fl8's help parts read the floor app: a page drawn alone draws their places empty (the lock's own button and chip are what is held here).
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const TYPE = 'type-access-a1'
const draw = (element: ReactElement, namespaces = ['floor', 'floor-basket']) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', namespaces) }, element))
const pageModel = (read = basketRead(), extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
  const v: BasketView = viewOf(read)!
  const quality = qualityOf(v.quality, v.quality?.steps ?? [])
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality })
  return {
    frame: { ...FRAME, title: 'Basket B-0431' },
    state: 'ready',
    refusal: null,
    read,
    view: v,
    bar: stepBarOf(v, 'en'),
    readAt: 0,
    speechLang: 'en-GB',
    scanned: false,
    leader: false,
    stepsReady: STEPS_READY,
    helpReady: true,
    designWords: null,
    designPending: false,
    elsewhere: elsewhereOf(v),
    dock: { dock, next: deptOf(v.next.department, 'en'), here: deptOf(STITCHING, 'en'), canAsk: true, busy: false, problem: null },
    qc: null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    accessAsked: false,
    ...extra,
  }
}
const locked = (access: { typeId: string | null; asked: boolean } | null) => basketRead({ restricted: 'RESTRICTED', access })
const count = (html: string, word: string) => html.split(word).length - 1

describe('the lock\'s foot (P/floor.js:53)', () => {
  it('one tap while nothing is asked; "Asked" while this person\'s ask waits (the read, or the tap just made); the Ask window at a site without it', () => {
    expect(lockFootOf(locked({ typeId: TYPE, asked: false }), false)).toBe('oneTap')
    expect(lockFootOf(locked({ typeId: TYPE, asked: true }), false)).toBe('asked')
    expect(lockFootOf(locked({ typeId: TYPE, asked: false }), true)).toBe('asked')
    expect(lockFootOf(locked({ typeId: null, asked: false }), false)).toBe('window')
    expect(lockFootOf(locked(null), false)).toBe('window')
    // Another team's basket keeps "Help: take it"; an open basket has no lock.
    expect(lockFootOf(basketRead({ restricted: 'OTHER_TEAM', access: null }), false)).toBeNull()
    expect(lockFootOf(basketRead(), true)).toBeNull()
  })

  it('draws ONE "Ask the team leader" that sends the ask (no window), and no chip', () => {
    const actions: BasketPageAction[] = []
    const html = draw(createElement(BasketPageView, { model: pageModel(locked({ typeId: TYPE, asked: false })), onAction: (action) => actions.push(action) }))
    expect(html).toContain('Only a named worker opens this basket.')
    expect(count(html, 'Ask the team leader')).toBe(1)
    expect(html).not.toContain('fw-bk-asked')
    expect(html).not.toContain('Take it for the other team')
    // Its order: the lock, the number, the words, then the button.
    expect(html.indexOf('B-0431')).toBeLessThan(html.indexOf('Only a named worker opens this basket.'))
    expect(html.indexOf('Only a named worker opens this basket.')).toBeLessThan(html.indexOf('Ask the team leader'))
  })

  it('draws the yellow "Asked" chip in the button\'s place while the ask waits; no button', () => {
    for (const model of [pageModel(locked({ typeId: TYPE, asked: true })), pageModel(locked({ typeId: TYPE, asked: false }), { accessAsked: true })]) {
      const html = draw(createElement(BasketPageView, { model, onAction: () => undefined }))
      expect(html).toContain('fw-bk-asked')
      expect(html).toContain('Asked')
      expect(html).not.toContain('Ask the team leader')
      expect(html).toContain('fw-dept-tone-yellow')
    }
  })

  it('a site without the ask: the button stays and opens the Ask window as before', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(locked({ typeId: null, asked: false })), onAction: () => undefined }))
    expect(count(html, 'Ask the team leader')).toBe(1)
    expect(html).not.toContain('fw-bk-asked')
  })

  it('a refusal of the tap is said under it, in words', () => {
    const model = pageModel(locked({ typeId: TYPE, asked: false }))
    const html = draw(createElement(BasketPageView, { model: { ...model, dock: { ...model.dock, problem: 'This site names nobody on the floor: a basket is not given to a person here.' } }, onAction: () => undefined }))
    expect(html).toContain('This site names nobody on the floor')
  })

  it('walls: the lock draws nothing of the basket\'s work, no customer name, no price', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(locked({ typeId: TYPE, asked: true })), onAction: () => undefined }))
    expect(html).not.toContain('Kangaroo')
    expect(html).not.toMatch(/Seed Customer|price/i)
  })
})

describe('the one tap\'s outcome', () => {
  it('told, already told, saved on the phone = asked; no department = the pick\'s words; a refusal = its own words', () => {
    expect(accessOutcomeOf({ kind: 'told', callId: 'call-1' }, 'Pick your department first.')).toEqual({ asked: true, problem: null })
    expect(accessOutcomeOf({ kind: 'already', callId: 'call-1', basketCode: 'B-0431' }, 'Pick your department first.')).toEqual({ asked: true, problem: null })
    expect(accessOutcomeOf({ kind: 'saved', clientEventId: 'evt-1' }, 'Pick your department first.')).toEqual({ asked: true, problem: null })
    expect(accessOutcomeOf({ kind: 'department' }, 'Pick your department first.')).toEqual({ asked: false, problem: { kind: 'refused', code: 'NO_STATION', message: 'Pick your department first.', fix: null } })
    const refused = { kind: 'refused' as const, code: 'ACCESS_ASKED', message: 'Someone of your department asked for this basket already: the team leader answers that ask first.', fix: 'Ask your team leader out loud.' }
    expect(accessOutcomeOf({ kind: 'problem', problem: refused }, 'Pick your department first.')).toEqual({ asked: false, problem: refused })
  })

  it('the read keeps `access`; an older answer reads as none', () => {
    expect(basketReadSchema.parse(locked({ typeId: TYPE, asked: true })).access).toEqual({ typeId: TYPE, asked: true })
    const older: Record<string, unknown> = { ...basketRead() }
    delete older.access
    expect(basketReadSchema.parse(older).access).toBeNull()
  })
})

describe('the team leader\'s ask card (P/fsteps.js:138)', () => {
  const card = (typeCode: string): AskCardModel => ({ ask: flag({ callId: 'call-access', typeCode, state: 'SENT' }), answer: null, answers: true, pending: null, speech: 'en-GB' })

  it('the locked basket\'s ask: "Team leader · Let me work on this basket", Asked, and Answered only', () => {
    const html = draw(createElement(AskCardView, { model: card('ASK_ACCESS'), onAnswer: () => undefined }), ['floor-help2'])
    expect(html).toContain('Team leader')
    expect(html).toContain('Let me work on this basket')
    expect(html).toContain('Answered')
    expect(html).not.toContain('On my way')
  })

  it('owr-s5-15 (W-19 (2)): an ask sent to the Team leader names the Team leader and has the leader\'s buttons, whatever its code', () => {
    const sent = draw(createElement(AskCardView, { model: { ...card('ASK_LOGO'), ask: flag({ callId: 'call-logo', typeCode: 'ASK_LOGO', state: 'SENT', to: 'TEAM_LEADER' }) }, onAnswer: () => undefined }), ['floor-help2'])
    expect(sent).toContain('Team leader')
    expect(sent).toContain('On my way')
    // The same need with nobody picked (an older call) goes by its code: the designer's, so no leader buttons.
    const byCode = draw(createElement(AskCardView, { model: card('ASK_LOGO'), onAnswer: () => undefined }), ['floor-help2'])
    expect(byCode).toContain('Designer')
    expect(byCode).not.toContain('On my way')
  })

  it('an answer with a picture: the words, and the picture whole under them; an older server sends none', () => {
    const answer = { callId: 'call-logo', words: 'On the left arm.', at: '2026-11-28T08:00:00Z' }
    const of = (pictures?: readonly { fileId: string; src: string }[]) =>
      draw(createElement(AskCardView, { model: { ...card('ASK_LOGO'), ask: flag({ callId: 'call-logo', typeCode: 'ASK_LOGO', state: 'SOLVED', to: 'DESIGNER' }), answer: { ...answer, ...(pictures ? { pictures } : {}) } }, onAnswer: () => undefined }), ['floor-help2'])
    const html = of([{ fileId: 'file-1', src: 'blob:made-up' }])
    expect(html).toContain('On the left arm.')
    expect(html).toContain('src="blob:made-up"')
    expect(html).toContain('Picture with the answer')
    expect(of()).not.toContain('fw-h2-answer-pics')
  })

  it('every other team leader\'s ask keeps On my way · Answered', () => {
    const html = draw(createElement(AskCardView, { model: card('ASK_OTHER'), onAnswer: () => undefined }), ['floor-help2'])
    expect(html).toContain('On my way')
    expect(html).toContain('Answered')
  })
})
