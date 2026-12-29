import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { basketReadSchema, type BasketRead } from './api'
import { BasketDock, dockDraws, type BasketDockModel } from './dock/BasketDock'
import { QcCard } from './dock/QcCard'
import { atQuality, basketRead, FRAME, PACKING, STITCHING } from './fixtures'
import { atQualityOf, deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf, type BasketView, type Dock, type DockInput } from './model'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { RowFlags } from './parts'
import { STEPS_READY } from './steps'

/**
 * owr-s5-43 (look16: F5, F2 (2)(3), W-85, S5-12; P/floor.js, P/fplus.js, P v2.css) — written, run at the end (the Owner's rule):
 *   step 1  a held basket's own page (F5): the head with ONE "On hold" chip in the place of the state, the hold's words, and the dock P
 *           draws with its acts HELD in the floor's words (refused.ON_HOLD); Pause stays live (a hold never refuses a pause); a quality
 *           hold or a first piece keeps today's hold dock (pick B)
 *   step 3  another team's card (F2 (2)(3)): the department pill white in light and dark with the department's solid words, P's 34 px
 *           room on a PC too, the big button's glow — DS tokens only
 *   step 4  KEPT (the lead's pick A, 2026-12-02): the Owner's D3 / R56 "a worker moves forward only; the team leader moves back" — no
 *           "Not good: send back" without the server's can.moveBack (a worker never holds production.baskets.route)
 *   step 5  Passed and the send back only at the quality step (W-85 (2)): a check the read sends at another step says Done
 *   step 6  the First chip violet (S5-12), on the rows and the head
 * Made-up data.
 */

// fl8's help parts read the floor app: a page drawn alone draws their places empty (the page's own parts are what is held here).
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const en = CATALOGUE.en['floor-basket']!
const ON_HOLD_WORDS = en['refused.ON_HOLD']!
const view = (read: BasketRead): BasketView => viewOf(read)!
const input = (read: BasketRead, extra: Partial<DockInput> = {}): DockInput => {
  const v = view(read)
  return { view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: qualityOf(v.quality, v.quality?.steps ?? []), ...extra }
}
const draw = (element: ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, element))
const dockModel = (dock: Dock, extra: Partial<BasketDockModel> = {}): BasketDockModel => ({ dock, next: deptOf(PACKING, 'en'), here: null, now: deptOf(STITCHING, 'en'), canAsk: true, busy: false, problem: null, ...extra })
const pageModel = (read: BasketRead, extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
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
    helpReady: false,
    designWords: null,
    designPending: false,
    elsewhere: elsewhereOf(v),
    dock: { dock, next: deptOf(v.next.department, 'en'), here: null, canAsk: false, busy: false, problem: null },
    qc: null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    ...extra,
  }
}

/** A basket whose work order is on hold, as the read answers it now (no refusal; `basket.onHold`; the hold's words). */
const HOLD_WORDS = 'Work order WO-2026-0100 is on hold (made-up: an open question): its bundles are not scanned.'
const held = (extra: Partial<BasketRead> = {}): BasketRead => {
  const base = basketRead(extra)
  return { ...base, hold: { kind: 'HOLD', words: HOLD_WORDS }, basket: { ...base.basket!, onHold: true } }
}
const NO_ACTS: NonNullable<BasketRead['can']> = { start: false, done: false, moveForward: false, moveBack: false, route: false, give: false, flag: false, late: false, takeOver: false }

/** The declarations of the first rule whose selector is exactly `selector`. */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
}
const RAW = /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i

describe('step 1 (F5) — a held basket\'s own page: the basket, "On hold", the dock P draws with its acts held', () => {
  it('the dock: waiting → Start held; worked on → Pause (live) beside Done held; at Quality Passed; the last step Packed', () => {
    expect(dockOf(input(held({ can: NO_ACTS })))).toEqual({ kind: 'onHold', hold: 'HOLD', main: 'start', pause: false })
    expect(dockOf(input(held({ work: { state: 'WORKING', mine: true }, can: NO_ACTS })))).toEqual({ kind: 'onHold', hold: 'HOLD', main: 'done', pause: true })
    const quality = atQuality(8, { can: NO_ACTS })
    expect(dockOf(input({ ...quality, hold: { kind: 'HOLD', words: HOLD_WORDS }, basket: { ...quality.basket!, onHold: true } }))).toMatchObject({ kind: 'onHold', main: 'passed', pause: true })
    expect(dockOf(input(held({ work: { state: 'WORKING', mine: true }, next: { operationId: null, department: null }, can: NO_ACTS })))).toMatchObject({ kind: 'onHold', main: 'packed' })
  })

  it('another worker\'s basket: a worker gets no act (as today); the team leader Pause beside the held Done, or the held Start', () => {
    expect(dockOf(input(held({ work: { state: 'PAUSED', mine: false }, can: NO_ACTS })))).toEqual({ kind: 'onHold', hold: 'HOLD', main: null, pause: false })
    expect(dockOf(input(held({ work: { state: 'PAUSED', mine: false }, can: NO_ACTS }), { leader: true }))).toMatchObject({ kind: 'onHold', main: 'start' })
    expect(dockOf(input(held({ work: { state: 'WORKING', mine: false }, can: NO_ACTS })))).toMatchObject({ kind: 'onHold', main: 'done', pause: false })
    expect(dockOf(input(held({ work: { state: 'WORKING', mine: false }, can: NO_ACTS }), { leader: true }))).toMatchObject({ kind: 'onHold', main: 'done', pause: true })
  })

  it('unchanged: a quality hold or a first piece (no work order on hold) keeps today\'s hold dock (pick B: why + Ask your team leader)', () => {
    expect(dockOf(input(basketRead({ hold: { kind: 'QUALITY_HOLD', words: 'Made-up NCR.' } })))).toEqual({ kind: 'hold', hold: 'QUALITY_HOLD', words: 'Made-up NCR.' })
    expect(dockOf(input(basketRead({ hold: { kind: 'HOLD', words: HOLD_WORDS } })))).toMatchObject({ kind: 'hold' })
  })

  it('the dock draws the acts HELD (the DS held button: focusable, says why, sends nothing) and the floor\'s words on screen', () => {
    const start = draw(createElement(BasketDock, { model: dockModel({ kind: 'onHold', hold: 'HOLD', main: 'start', pause: false }), onAction: () => undefined }))
    expect(start).toContain(ON_HOLD_WORDS)
    expect(start).toContain('>Start<')
    expect(start).toMatch(/aria-disabled="true"[^>]*aria-description="[^"]*on hold/)
    expect(start).not.toContain('Ask your team leader')
    const working = draw(createElement(BasketDock, { model: dockModel({ kind: 'onHold', hold: 'HOLD', main: 'done', pause: true }), onAction: () => undefined }))
    expect(working).toContain('Pause')
    expect(working).toContain('Done')
    // ONE held act (Done); Pause is live.
    expect(working.match(/aria-disabled="true"/g)).toHaveLength(1)
    expect(working).toContain('fw-bk-dock-row is-two')
    expect(dockDraws({ dock: { kind: 'onHold', hold: 'HOLD', main: null, pause: false }, canAsk: false, problem: null })).toBe(true)
  })

  it('the page: the head with the basket\'s number and ONE "On hold" chip in the place of the state; no refusal card', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(held({ can: NO_ACTS })), onAction: () => undefined }))
    expect(html).toContain('<bdi>B-0431</bdi>')
    expect(html).toMatch(/class="fw-bk-flag fw-bk-flag-tone fw-dept-tone-yellow"><span aria-hidden="true"><svg[^]*?<\/span>On hold<\/span>/)
    expect(html).not.toContain('>Waiting<')
    // owr-s5-f4 (pin moved; row N8): P fplus.js:94 — the "On hold" chip only, never the server's English sentence (its work order number).
    expect(html).not.toContain(HOLD_WORDS)
    expect(html).toContain(ON_HOLD_WORDS)
    expect(html).not.toContain(en['refused.WORK_ORDER_NOT_OPEN']!)
    // The facts are there (the basket is answered), never the customer's name or a price.
    expect(html).toContain('SEED-C1')
    expect(html).not.toMatch(/Seed Customer|price/i)
  })

  it('the read keeps `basket.onHold`; an older answer reads as not on hold; the page sends nothing but Pause from a held dock', () => {
    expect(basketReadSchema.parse(held()).basket?.onHold).toBe(true)
    expect(basketReadSchema.parse(basketRead()).basket?.onHold).toBeUndefined()
    const page = readFileSync(new URL('./page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("if (dock.kind === 'onHold' && action !== 'pause') return")
  })
})

describe('step 3 (F2 (2)(3)) — another team\'s card as P', () => {
  const css = readFileSync(new URL('./basket.css', import.meta.url), 'utf8')

  it('the department pill on a button in a department\'s colour: white in light AND dark, the department\'s solid words (P `.bigbtn .nx`)', () => {
    const rule = ruleOf(css, '.fw-bk-dept-fill .fw-bk-nx')
    expect(rule).toContain('background: var(--nds-white);')
    expect(rule).toContain('color: var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(rule).not.toMatch(RAW)
    // One rule for both themes, never a dark-only copy.
    expect(css).not.toContain(':root.dark .fw-bk-dept-fill .fw-bk-nx')
    // "Help: take it" carries the pill inside the department-coloured big button.
    const html = draw(createElement(BasketPageView, { model: pageModel(basketRead({ restricted: 'OTHER_TEAM' }), { dock: { ...pageModel(basketRead()).dock, here: deptOf(STITCHING, 'en') } }), onAction: () => undefined }))
    expect(html).toMatch(/class="[^"]*fw-bk-big fw-bk-dept-fill[^"]*"[^]*?class="fw-bk-nx /)
  })

  it('the card keeps P\'s 34 px 18 px on a PC too: one class above the PC\'s 16 px card rule', () => {
    expect(ruleOf(css, '.fw-bk-card.fw-bk-lock')).toContain('padding: 2.125rem var(--nds-space-18);')
    expect(css).not.toMatch(/\n\.fw-bk-lock \{/)
  })

  it('the big button\'s glow in its own colour (34 %) and its thin light top line (20 %), DS tokens only (P v2.css:629)', () => {
    const rule = ruleOf(css, '.nds-floor-btn.nds-floor-btn.fw-bk-big')
    expect(rule).toContain('0 8px 22px color-mix(in srgb, var(--fw-dept-solid, var(--fw-dept-fg, var(--nds-grid-tone-purple-fg))) 34%, transparent)')
    expect(rule).toContain('inset 0 1px 0 color-mix(in srgb, var(--fw-dept-on, var(--nds-white)) 20%, transparent)')
    expect(rule).not.toMatch(RAW)
    // Unchanged: the size the earlier rounds pinned.
    expect(rule).toContain('min-height: 5rem;')
    expect(rule).toContain('font-size: 1.3125rem;')
  })
})

describe('step 4 (W-85 (1)) — KEPT: the Owner\'s D3 / R56, "a worker moves forward only; the team leader moves back"', () => {
  it('a worker at Quality (no can.moveBack: a worker never holds production.baskets.route) gets no "Not good: send back"', () => {
    const worker = atQuality(8, { can: { start: true, done: true, moveForward: true, moveBack: false, route: false, give: false, flag: false, late: false } })
    const dock = dockOf(input(worker))
    expect(dock).toMatchObject({ kind: 'working', main: 'passed', back: null })
    const v = view(worker)
    const card = draw(createElement(QcCard, { model: { steps: v.quality?.steps ?? [], progress: qualityOf(v.quality, v.quality?.steps ?? [])!, back: null, busy: false }, onAction: () => undefined }))
    expect(card).not.toContain('Not good')
  })

  it('the team leader (can.moveBack) keeps it, to the step before', () => {
    expect(dockOf(input(atQuality(8)))).toMatchObject({ kind: 'working', main: 'passed', back: { operationId: 'op-4' } })
  })
})

describe('step 5 (W-85 (2)) — Passed and the send back only at the quality step', () => {
  /** A check the read sends at ANOTHER step (its own required steps hold the Done): `atQuality` false. */
  const elsewhere = (done: number): BasketRead => {
    const read = atQuality(done)
    return { ...read, quality: { ...read.quality!, atQuality: false } }
  }

  it('atQualityOf: the read\'s `atQuality`; an older read with none sent its check at Quality only; no check: not at Quality', () => {
    expect(atQualityOf(view(atQuality(8)))).toBe(true)
    expect(atQualityOf(view(elsewhere(8)))).toBe(false)
    expect(atQualityOf(view(basketRead()))).toBe(false)
  })

  it('at another step: Done (never Passed), no send back; a check not complete still holds the Done and says what is left', () => {
    expect(dockOf(input(elsewhere(8)))).toEqual({ kind: 'working', main: 'done', pause: true, held: false, back: null })
    expect(dockOf(input(elsewhere(7)))).toEqual({ kind: 'working', main: 'done', pause: true, held: true, back: null })
    const html = draw(createElement(BasketDock, { model: dockModel({ kind: 'working', main: 'done', pause: true, held: true, back: null }, { said: 'First tick the 6 points and take the 2 photos.' }), onAction: () => undefined }))
    expect(html).toContain('role="status" aria-live="polite">First tick the 6 points and take the 2 photos.</p>')
    expect(html).not.toContain('Passed')
  })

  it('at the quality step: Passed as before', () => {
    expect(dockOf(input(atQuality(7)))).toMatchObject({ kind: 'working', main: 'passed', held: true })
  })

  it('the read keeps `quality.atQuality`; an older answer has none', () => {
    expect(basketReadSchema.parse(elsewhere(8)).quality?.atQuality).toBe(false)
    expect(basketReadSchema.parse(atQuality(8)).quality?.atQuality).toBeUndefined()
  })
})

describe('step 6 (S5-12) — the First chip violet as P (`.fstate.t-violet`, the arrow up to a line)', () => {
  it('on a row and in the head: the violet group tone, never the primary blue', () => {
    const chip = draw(createElement(RowFlags, { first: true }))
    expect(chip).toMatch(/class="fw-bk-flag fw-bk-flag-tone fw-dept-tone-violet"><span aria-hidden="true"><svg[^]*?<\/span>First<\/span>/)
    expect(chip).not.toContain('data-tone="primary"')
    const head = draw(createElement(BasketPageView, { model: pageModel(basketRead({ flags: { ...basketRead().flags!, first: true } })), onAction: () => undefined }))
    expect(head).toMatch(/fw-dept-tone-violet"><span aria-hidden="true"><svg[^]*?<\/span>First<\/span>/)
  })

  it('the primary flag rule had no other user and is gone', () => {
    expect(readFileSync(new URL('./basket.css', import.meta.url), 'utf8')).not.toContain(".fw-bk-flag[data-tone='primary']")
  })
})
