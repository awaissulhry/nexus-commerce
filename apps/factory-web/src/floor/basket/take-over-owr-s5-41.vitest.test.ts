import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../../lib/i18n/messages'
import { basketReadSchema, type BasketRead } from './api'
import { dockDraws } from './dock/BasketDock'
import { basketRead } from './fixtures'
import { dockOf, qualityOf, startRouteOf, viewOf, type DockInput } from './model'
import { PHONE_REFUSALS, problemWordsOf, takeOverProblemOf } from './refusal'
import { STEPS_READY } from './steps'
import type { TaskProblem } from '../tasks/shared/task-api'

/**
 * owr-s5-41 (full list plan row 5, the Owner's yes of 2026-12-02; design walk 6, look W-6 `otherpaused`; P/fplus.js:137 floorDock draws
 * Start on a paused basket, P/core.js:573 start() makes it the one who tapped) — the team leader opens a basket another worker PAUSED and
 * taps Start: the basket is the leader's now. ONE tap, as P (no window: P has none). The dock shows Start there only when the server says
 * the reader may take it over (can.takeOver: the team leader of the basket's team, terminal/take-over.ts); that Start sends a START (never
 * a Resume of someone else's time). A worker, or a leader of another team, sees no Start there (the server refuses them: no dead button).
 * Made-up data. Written, not run (Owner rule: the checks at the end).
 */

const input = (read: BasketRead, extra: Partial<DockInput> = {}): DockInput => {
  const view = viewOf(read)!
  return { view, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: qualityOf(view.quality, view.quality?.steps ?? []), ...extra }
}
const can = (takeOver: boolean | undefined): NonNullable<BasketRead['can']> => ({ ...basketRead().can!, ...(takeOver === undefined ? {} : { takeOver }) })
/** Another worker paused it (mine false); `takeOver`: the server's word for this reader. */
const pausedByOther = (takeOver: boolean | undefined) => basketRead({ work: { state: 'PAUSED', mine: false }, can: can(takeOver) })
const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)

describe('the dock: Start on another worker\'s paused basket for the team leader of its team only', () => {
  it('the team leader the server lets take it over: Start (the dock draws it) — one tap, as the prototype', () => {
    const dock = dockOf(input(pausedByOther(true), { leader: true }))
    expect(dock).toEqual({ kind: 'start' })
    expect(dockDraws({ dock, canAsk: true, problem: null })).toBe(true)
    // In front of the leader (a scan), the same.
    expect(dockOf(input(pausedByOther(true), { leader: true, scanned: true }))).toEqual({ kind: 'start' })
  })

  it('a leader of another team, a basket of no team (can.takeOver false) and an older server (absent): no dock (no dead button)', () => {
    expect(dockOf(input(pausedByOther(false), { leader: true }))).toEqual({ kind: 'none' })
    expect(dockOf(input(pausedByOther(undefined), { leader: true }))).toEqual({ kind: 'none' })
  })

  it('a worker on another person\'s paused basket: no dock (the server gives a worker no take over)', () => {
    expect(dockOf(input(pausedByOther(false)))).toEqual({ kind: 'none' })
    expect(dockDraws({ dock: dockOf(input(pausedByOther(false))), canAsk: true, problem: null })).toBe(false)
  })

  it('a changed design not looked at asks "I saw the new design" before the take over\'s Start too', () => {
    expect(dockOf(input(pausedByOther(true), { leader: true, designPending: true }))).toEqual({ kind: 'sawDesign' })
  })

  it('unchanged: the own paused basket keeps Start (a Resume); a waiting one keeps Start; running work keeps Pause beside Done', () => {
    expect(dockOf(input(basketRead({ work: { state: 'PAUSED', mine: true } }), { leader: true }))).toEqual({ kind: 'start' })
    expect(dockOf(input(basketRead(), { leader: true }))).toEqual({ kind: 'start' })
    expect(dockOf(input(basketRead({ work: { state: 'WORKING', mine: true } })))).toMatchObject({ kind: 'working', pause: true })
  })
})

describe('what the Start sends', () => {
  it('Resume only for one\'s own paused work; another worker\'s paused basket and a waiting one send a START (the take over is a START)', () => {
    expect(startRouteOf({ work: { state: 'PAUSED', mine: true } })).toBe('resume')
    expect(startRouteOf({ work: { state: 'PAUSED', mine: false } })).toBe('start')
    expect(startRouteOf({ work: { state: 'WAITING', mine: false } })).toBe('start')
  })

  it('the basket page sends the route of startRouteOf, and says a refused take over in a leader\'s words', () => {
    const page = readFileSync(new URL('./page/BasketPage.tsx', import.meta.url), 'utf8')
    // One start for the dock's button and for the first point of the check at Quality.
    expect(page.match(/timing\(startRouteOf\(view\), then\)/g)).toHaveLength(1)
    expect(page).not.toContain("timing(view.work.state === 'PAUSED' ? 'resume' : 'start')")
    expect(page).toContain("const takeOver = route === 'start' && view.work.state === 'PAUSED' && !view.work.mine")
    expect(page).toContain('if (!sent.answer.ok) return takeOver ? takeOverProblemOf(sent.answer.problem, tb) : sent.answer.problem')
    // Unchanged: the one send of a Start / Pause (owr-s5-26's My record note).
    // owr-s5-ov-c2a (pin moved; C35): the body is made first, the call names the client id (a refused Start is sent again under it).
    expect(page).toContain('const body = { code: view.basket.code, workOrderOperationId: operationId, ...kindReasonFor(operationId, route) }')
    expect(page).toContain('timingOrKeep(api, queue, online, route, body, note, clientScanId)')
  })

  it('the read takes can.takeOver when the server sends it, and none from an older server', () => {
    const read = basketRead({ work: { state: 'PAUSED', mine: false }, can: can(true) })
    expect(basketReadSchema.parse(read).can?.takeOver).toBe(true)
    expect(basketReadSchema.parse(basketRead()).can?.takeOver).toBeUndefined()
  })
})

describe('a refused take over (the worker came back first, or the basket went to another team): the floor\'s words for a team leader', () => {
  it('OPEN_BY_OTHER becomes the phone\'s own TAKE_OVER words, never "Ask your team leader"; anything else stays as it is', () => {
    const refused = takeOverProblemOf({ kind: 'refused', code: 'OPEN_BY_OTHER', message: 'Another person works on it: bundle BN-EX-1-1 at Op 20 Sew is running.', fix: 'Wait.' }, tb)
    expect(refused).toEqual({ kind: 'refused', code: 'TAKE_OVER', message: 'You cannot take over this basket now. Someone works on it, or it is with another team.', fix: null })
    expect(PHONE_REFUSALS).toContain('TAKE_OVER')
    expect(problemWordsOf(refused, tb)).toBe('You cannot take over this basket now. Someone works on it, or it is with another team.')
    expect(problemWordsOf(refused, tb)).not.toContain('Ask your team leader')
    const onHold: TaskProblem = { kind: 'refused', code: 'ON_HOLD', message: 'Raw words.', fix: null }
    expect(takeOverProblemOf(onHold, tb)).toBe(onHold)
    const offline: TaskProblem = { kind: 'offline' }
    expect(takeOverProblemOf(offline, tb)).toBe(offline)
  })

  it('the words in English, Italian (basket = "cesto") and Urdu (a draft); no code, card code or Op number', () => {
    const en = CATALOGUE.en['floor-basket']!['refused.takeOver']
    const it = CATALOGUE.it['floor-basket']!['refused.takeOver']
    const ur = URDU['floor-basket']!['refused.takeOver']
    for (const [locale, words] of [['en', en], ['it', it], ['ur', ur]] as const) {
      expect(words, locale).toBeTruthy()
      expect(words, locale).not.toMatch(/BN-|Op \d|[A-Z]{3,}_[A-Z]/)
    }
    expect(it).toContain('cesto')
    expect(it).not.toMatch(/\bbasket\b|\bbundle\b/i)
  })
})
