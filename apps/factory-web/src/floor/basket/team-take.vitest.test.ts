import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { LeadRow, type RowLook } from '../leader/view/parts'
import { rowLookOf } from '../leader/model'
import { basketReadSchema } from './api'
import { basketHome, basketRead, FRAME, STITCHING } from './fixtures'
import { helpTakeHeld, takesToHelp } from './help-take'
import { BasketCard } from './home/view/BasketCard'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf, type BasketView } from './model'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { STEPS_READY } from './steps'
import { phoneFrame } from '../warehouse/fixtures'

/**
 * owr-s5-6 steps 1 and 4 (written, run at the end: the Owner's rule) — on a phone:
 *   F2  another team's basket (P/floor.js floorBasket `other`, P/teams.js helpTake): the amber card with its number, "This basket is with
 *       another team.", the basket's team chip and ONE "Help: take it" in this department's colour with the department's pill — no "Ask the
 *       team leader"; held with no network or no department; a RESTRICTED basket keeps the lock and "Ask the team leader" (need to know)
 *   F4  "Photos n" in the facts after the person, only when there are photos
 *   F5  "Restricted" in the head (after First, before the state) and on the rows (after Late); "On hold" on the rows in the PLACE of the
 *       state (one chip, no new row)
 * Walls: no customer name, no price, no person id in what the card draws.
 */

// fl8's help parts read the floor app: a page drawn alone draws their places empty (the card's own buttons are what is held here).
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const view = (read = basketRead()): BasketView => viewOf(read)!
const draw = (element: ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, element))
const pageModel = (read = basketRead(), extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
  const v = view(read)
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
    ...extra,
  }
}
const count = (html: string, word: string) => html.split(word).length - 1

describe('F2 — another team\'s basket: team chip + ONE "Help: take it"', () => {
  const other = basketRead({ restricted: 'OTHER_TEAM' })

  it('the card: its number, the words, the team chip, ONE take button with the department\'s pill; no "Ask the team leader"', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(other), onAction: () => undefined }))
    expect(html).toContain('B-0431')
    expect(html).toContain('This basket is with another team.')
    expect(html).toContain('Team Noor')
    expect(count(html, 'Take it for the other team')).toBe(1)
    expect(html).toContain('Stitching')
    expect(html).not.toContain('Ask the team leader')
    // The card draws no basket inside (no facts, no tiles): nothing of the other team's work.
    expect(html).not.toContain('Kangaroo')
    expect(html).not.toMatch(/Seed Customer|price/i)
    // Its order: the number, the words, the chip, then the button.
    expect(html.indexOf('B-0431')).toBeLessThan(html.indexOf('This basket is with another team.'))
    expect(html.indexOf('This basket is with another team.')).toBeLessThan(html.indexOf('Team Noor'))
    expect(html.indexOf('Team Noor')).toBeLessThan(html.indexOf('Take it for the other team'))
  })

  it('held (focusable, its reason said) with no network, while a tap goes, or with no department picked; the server\'s words under it', () => {
    expect(helpTakeHeld({ busy: false, online: true, departmentId: 'dept-4' })).toBeNull()
    expect(helpTakeHeld({ busy: true, online: true, departmentId: 'dept-4' })).toBe('busy')
    expect(helpTakeHeld({ busy: false, online: false, departmentId: 'dept-4' })).toBe('offline')
    expect(helpTakeHeld({ busy: false, online: true, departmentId: null })).toBe('noDepartment')
    const offline = draw(createElement(BasketPageView, { model: pageModel(other, { online: false }), onAction: () => undefined }))
    expect(offline).toMatch(/aria-disabled="true"[^>]*aria-description="[^"]+"/)
    const refused = draw(createElement(BasketPageView, { model: pageModel(other, { dock: { ...pageModel(other).dock, problem: 'Someone of the team has this basket now.' } }), onAction: () => undefined }))
    expect(refused).toContain('Someone of the team has this basket now.')
  })

  it('taken back by hand to a step that was done before: no Start, but its Done, and why', () => {
    const base = basketRead()
    const read = { ...base, work: { ...base.work!, state: 'WAITING' as const, mine: false }, can: { ...base.can!, start: false, done: true } }
    const model = pageModel(read)
    expect(model.dock.dock).toMatchObject({ kind: 'working', main: 'done', pause: false, again: true })
    const html = draw(createElement(BasketPageView, { model, onAction: () => undefined }))
    expect(html).toContain('This step was done before. Done sends the basket on.')
    expect(pageModel({ ...read, can: { ...read.can, done: false } }).dock.dock).toEqual({ kind: 'none' })
  })

  it('sent on with no network: nothing is left to press, and it says when it goes', () => {
    for (const [locale, words] of [['en', 'B-0431: saved here. It goes when the network is back.'], ['it', 'B-0431: salvato qui. Parte quando torna la rete.']] as const) {
      const base = pageModel(basketRead())
      const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, createElement(BasketPageView, { model: { ...base, dock: { ...base.dock, dock: { kind: 'kept', name: 'B-0431' } } }, onAction: () => undefined })))
      expect(html).toContain(words)
      const foot = html.slice(html.indexOf('fw-bk-dock-note'))
      expect(foot).not.toMatch(/fw-bk-big|fw-bk-dept-fill/)
    }
  })

  it('no department said yet: one live button to say it, never two that only say no; a tablet that stands nowhere offers nothing', () => {
    const nowhere = { ...other, here: { ...other.here!, departmentId: null } }
    const at = (phone: boolean) => draw(createElement(BasketPageView, { model: pageModel(nowhere, { frame: phone ? phoneFrame({}) : { ...FRAME, title: 'Basket B-0431' } }), onAction: () => undefined }))
    const onPhone = at(true)
    expect(onPhone).toContain('Pick your department first.')
    expect(onPhone).toMatch(/<button(?![^>]*aria-disabled)[^>]*class="[^"]*fw-bk-big[^"]*"[^>]*>(?:(?!<\/button>)[\s\S])*Pick a department/)
    for (const html of [onPhone, at(false)]) for (const dead of ['Take it for the other team', 'Help this team today']) expect(html).not.toContain(dead)
    expect(at(false)).not.toContain('Pick your department first.')
  })

  it('a RESTRICTED basket stays as it was: the lock, "Ask the team leader", no take', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(basketRead({ restricted: 'RESTRICTED' })), onAction: () => undefined }))
    expect(html).toContain('Only a named worker opens this basket.')
    expect(html).toContain('Ask the team leader')
    expect(html).not.toContain('Take it for the other team')
    expect(takesToHelp({ restricted: 'RESTRICTED', basket: basketRead().basket })).toBe(false)
    expect(takesToHelp({ restricted: 'OTHER_TEAM', basket: basketRead().basket })).toBe(true)
    expect(takesToHelp({ restricted: null, basket: basketRead().basket })).toBe(false)
  })

  it('the read keeps the new fields (restricted, photos on the basket; restricted, onHold on a row) and an older answer reads as none', () => {
    const parsed = basketReadSchema.parse({ ...basketRead(), basket: { ...basketRead().basket!, restricted: true, photos: 2 } })
    expect(parsed.basket).toMatchObject({ restricted: true, photos: 2 })
    expect(basketReadSchema.parse(basketRead()).basket?.photos).toBeUndefined()
  })
})

describe('F4 — "Photos n" in the facts', () => {
  it('after the person, only when there are photos', () => {
    const withPhotos = draw(createElement(BasketPageView, { model: pageModel(basketRead({ basket: { ...basketRead().basket!, photos: 3, worker: { name: 'Omar', mine: false } } })), onAction: () => undefined }))
    expect(withPhotos).toMatch(/Photos(?:<!-- -->)? <bdi>3<\/bdi>/)
    expect(withPhotos.indexOf('Omar')).toBeLessThan(withPhotos.indexOf('Photos'))
    const none = draw(createElement(BasketPageView, { model: pageModel(basketRead({ basket: { ...basketRead().basket!, photos: 0 } })), onAction: () => undefined }))
    expect(none).not.toContain('Photos')
  })
})

describe('F5 — "Restricted" and "On hold" chips', () => {
  it('the head: "Restricted" after First, before the state', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(basketRead({ basket: { ...basketRead().basket!, restricted: true }, flags: { first: true, late: null, problem: null, ask: null, answer: null } })), onAction: () => undefined }))
    const head = html.slice(html.indexOf('fw-bk-head-flags'), html.indexOf('fw-bk-head-flags') + 2000)
    expect(head.indexOf('First')).toBeLessThan(head.indexOf('Restricted'))
    expect(head.indexOf('Restricted')).toBeLessThan(head.indexOf('Waiting'))
    expect(draw(createElement(BasketPageView, { model: pageModel(), onAction: () => undefined }))).not.toContain('Restricted')
  })

  it('a home row: "On hold" in the place of the state (one chip), "Restricted" after Late', () => {
    const row = { ...basketHome().here[0]!, flags: { first: false, late: true, problem: false }, onHold: true, restricted: true }
    const html = draw(createElement(BasketCard, { row, locale: 'en', now: 0, newDesign: false, onOpen: () => undefined }))
    expect(html).toContain('On hold')
    expect(html).not.toContain('Waiting')
    expect(html.indexOf('Late')).toBeLessThan(html.indexOf('Restricted'))
    const plain = draw(createElement(BasketCard, { row: basketHome().here[0]!, locale: 'en', now: 0, newDesign: false, onOpen: () => undefined }))
    expect(plain).toContain('Waiting')
    expect(plain).not.toMatch(/On hold|Restricted/)
  })

  it('a leader row: "On hold" in the place of the state, "Restricted" before the person (P/fsteps.js lbRow)', () => {
    const look: RowLook = { ...rowLookOf({ ...basketHome().here[0]!, onHold: true, restricted: true }, 'en', 'Omar') }
    expect(look).toMatchObject({ onHold: true, restricted: true })
    const html = draw(createElement(LeadRow, { look, now: 0, stepLabel: 'Change the step', readyWord: 'Ready to ship', onOpen: () => undefined }))
    expect(html).toContain('On hold')
    expect(html).not.toContain('Waiting')
    expect(html.indexOf('Restricted')).toBeLessThan(html.indexOf('Omar'))
  })
})
