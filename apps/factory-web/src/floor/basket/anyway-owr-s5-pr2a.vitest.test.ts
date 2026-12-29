import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { taskProblemOf } from '../tasks/shared/task-api'
import { floorOverrideReason } from '../tasks/shared/view/FloorDoItAnyway'
import { passBasket } from './api'
import { anywayActWords, BASKET_ANYWAY_CODES, basketWarningsOf, passAnywayOf, passedOf, passOpenerOf, passReasonWords, sendBasketAnyway, timingActOf, timingAnywayOf, type BasketAnyway } from './anyway'
import { BasketDock, type BasketDockModel } from './dock/BasketDock'
import { basketRead, FRAME } from './fixtures'
import { deptOf, dockOf, elsewhereOf, stepBarOf, viewOf } from './model'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { problemWordsOf } from './refusal'
import { STEPS_READY } from './steps'

/**
 * owr-s5-pr2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19, C20, C22; build/notes/owr-s5-pr2a-design.md, main's yes
 * of 2026-12-04) — the basket page's "Do it anyway" (BASE's FloorDoItAnyway): the pass of a hold for who may pass it (the read's
 * `passes.may`), the team leader's take over (TAKE_OVER_OTHER_TEAM / TAKE_OVER_RUNNING) and "pause it and start this" (OTHER_RUNNING). Each
 * code opens the window in the floor's own words and its button sends the SAME act again (body, client id) with `override`; no right or a
 * customer's pause draws nothing new; Cancel sends nothing; a reason TYPED and then the button carries the typed words. Made-up data.
 * (No DOM in this workspace's tests: the "click" is the window's own reason rule — floorOverrideReason, what its button reads — then the
 * page's one send, sendBasketAnyway.)
 */

vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))
// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const NAMESPACES = ['floor', 'floor-basket', 'floor-scans', 'floor-tasks', 'reason-kit', 'ds-words']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const drawUrdu = (element: ReactElement) => renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', NAMESPACES) }, element)))
const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
const tbIt = createTranslator('it', messagesFor('it', ['floor-basket'])['floor-basket']!)

const ID = '0192f1a2-7b3c-7d4e-8f50-00000000a201'
const START_BODY = { code: 'BN-7K-000431-Q', workOrderOperationId: '0192f1a2-7b3c-7d4e-8f50-0000000000e4' }
const OVERRIDE = { reason: 'Helping another line', codes: ['OTHER_RUNNING'] }
const TIMING = {
  scan: { serverTime: '2026-12-04T08:00:00.000Z' },
  timing: { state: 'RUNNING', mine: true, startedAt: '2026-12-04T08:00:00.000Z', runningSince: '2026-12-04T08:00:00.000Z', secondsBefore: 0, pausedAt: null, pauseReasonCode: null, pausedAtClockOut: false, piecesSoFar: 0, people: 1, actions: [] },
  qualification: null,
}

/** The API's 409 of the override kit (`override/<CODE>`), and its hard stop (`check/<CODE>`). */
const warned = (...codes: string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: code.includes('/') ? code : `override/${code}`, message: `You run bundle BN-7K-000430-P at Op 30 Stitching (${code}).` })))

/** A made-up office: it records each write (method, path, body, key) and answers it (an Error is thrown). */
function office(answer: (path: string) => unknown) {
  const writes: { method: HttpMethod; path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    writes.push({ method, path, body: options.body as Record<string, unknown>, key: options.idempotencyKey })
    const value = answer(path)
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => Promise.reject(new Error('no files here')) }
  return { api, writes }
}

describe('owr-s5-pr2a — which refusal opens the window, in the floor\'s own words', () => {
  it('each code the page knows opens it with the floor\'s words — never the server\'s English (no card code, no Op number)', () => {
    for (const code of ['OTHER_RUNNING', 'TAKE_OVER_OTHER_TEAM', 'TAKE_OVER_RUNNING']) {
      const warnings = basketWarningsOf(taskProblemOf(warned(code)), tb)
      expect(warnings, code).toEqual([{ code, words: tb(`anyway.${code}`) }])
      expect(warnings![0]!.words).not.toMatch(/BN-|Op \d/)
    }
    expect(basketWarningsOf(taskProblemOf(warned('TAKE_OVER_OTHER_TEAM', 'TAKE_OVER_RUNNING')), tb)?.map((warning) => warning.code)).toEqual(['TAKE_OVER_OTHER_TEAM', 'TAKE_OVER_RUNNING'])
    for (const code of BASKET_ANYWAY_CODES) for (const words of [CATALOGUE.en['floor-basket']![`anyway.${code}`], CATALOGUE.it['floor-basket']![`anyway.${code}`], URDU['floor-basket']![`anyway.${code}`]]) expect(words, code).toBeTruthy()
  })

  it('no window: a code the page has no words for, a hard stop among them, a refusal of today (refusal/), no warnings at all', () => {
    expect(basketWarningsOf(taskProblemOf(warned('SOMETHING_NEW')), tb)).toBeNull()
    expect(basketWarningsOf(taskProblemOf(warned('OTHER_RUNNING', 'SOMETHING_NEW')), tb)).toBeNull()
    expect(basketWarningsOf(taskProblemOf(warned('OTHER_RUNNING', 'check/CUSTOMER_PAUSE')), tb)).toBeNull()
    expect(basketWarningsOf(taskProblemOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/OTHER_RUNNING', message: 'x' }])), tb)).toBeNull()
    expect(basketWarningsOf({ kind: 'offline' }, tb)).toBeNull()
  })

  it('the act the window holds: a Start or a Resume as it was sent (body, client id, My record\'s note); a Pause never', () => {
    const note = { atDept: null }
    const problem = taskProblemOf(warned('OTHER_RUNNING'))
    expect(timingAnywayOf(problem, { route: 'start', body: START_BODY, clientScanId: ID, note }, tb)).toEqual({ kind: 'timing', route: 'start', body: START_BODY, clientScanId: ID, note, warnings: [{ code: 'OTHER_RUNNING', words: tb('anyway.OTHER_RUNNING') }], act: 'start' })
    expect(timingAnywayOf(problem, { route: 'resume', body: START_BODY, clientScanId: ID }, tb)).toMatchObject({ route: 'resume', act: 'start' })
    expect(timingAnywayOf(problem, { route: 'pause', body: START_BODY, clientScanId: ID }, tb)).toBeNull()
  })

  it('the button: "Start" (C22), "Take over" (another team\'s basket), "Pause for them and take over" (running work) — en and it', () => {
    expect(timingActOf([{ code: 'OTHER_RUNNING', words: '' }])).toBe('start')
    expect(timingActOf([{ code: 'TAKE_OVER_OTHER_TEAM', words: '' }])).toBe('takeOver')
    expect(timingActOf([{ code: 'TAKE_OVER_OTHER_TEAM', words: '' }, { code: 'TAKE_OVER_RUNNING', words: '' }])).toBe('takeOverRunning')
    expect(anywayActWords('start', tb)).toBe('Start')
    expect(anywayActWords('takeOver', tb)).toBe('Take over')
    expect(anywayActWords('takeOverRunning', tb)).toBe('Pause for them and take over')
    expect(anywayActWords('pass', tb)).toBe('Work on it anyway')
    expect(anywayActWords('runOn', tb)).toBe('Run on')
    expect(anywayActWords('takeOver', tbIt)).toBe('Prendilo tu')
  })
})

describe('owr-s5-pr2a — C12 / C13 / C19: the pass of a hold, for who may pass it', () => {
  const held = (may: string[], extra: Parameters<typeof basketRead>[0] = {}) => viewOf(basketRead({ hold: { kind: 'QUALITY_HOLD', words: 'Bundle BN-7K-000431-Q is on hold.' }, passes: { given: [], may }, can: { start: false, done: false, moveForward: false, moveBack: false, route: false, give: false, flag: false, late: false }, ...extra }))!

  it('who the read lets pass gets ONE opener: a quality or production hold "Work on this basket anyway…", a first piece alone "Run on…"', () => {
    expect(passOpenerOf(held(['QUALITY_HOLD']), true)).toBe('pass')
    expect(passOpenerOf(held(['WORK_ORDER_ON_HOLD', 'FIRST_PIECE_PENDING']), true)).toBe('pass')
    expect(passOpenerOf(held(['FIRST_PIECE_PENDING']), true)).toBe('runOn')
  })

  it('nothing new: no right ([] — a worker), a customer\'s pause only, no network, an older server (no `passes`), a restricted basket', () => {
    expect(passOpenerOf(held([]), true)).toBeNull()
    expect(passOpenerOf(held(['CUSTOMER_PAUSE']), true)).toBeNull()
    expect(passOpenerOf(held(['QUALITY_HOLD']), false)).toBeNull()
    expect(passOpenerOf(viewOf(basketRead({ hold: { kind: 'HOLD', words: 'x' } }))!, true)).toBeNull()
    expect(passOpenerOf({ ...held(['QUALITY_HOLD']), restricted: 'OTHER_TEAM' }, true)).toBeNull()
  })

  it('the window holds the pass: the read\'s codes in the floor\'s words, ONE client id; its button "Work on it anyway" / "Run on"', () => {
    expect(passAnywayOf(held(['QUALITY_HOLD', 'WORK_ORDER_ON_HOLD']), ID, tb)).toEqual({
      kind: 'pass',
      bundleId: 'bnd-0431',
      clientEventId: ID,
      warnings: [
        { code: 'QUALITY_HOLD', words: 'This basket is on quality hold.' },
        { code: 'WORK_ORDER_ON_HOLD', words: 'The office put the work of this basket on hold.' },
      ],
      act: 'pass',
    })
    expect(passAnywayOf(held(['FIRST_PIECE_PENDING']), ID, tb)).toMatchObject({ act: 'runOn', warnings: [{ code: 'FIRST_PIECE_PENDING', words: 'The first piece waits for its check.' }] })
    expect(passAnywayOf(held([]), ID, tb)).toBeNull()
  })

  it('the dock: the opener under the hold\'s note in the place of Ask your team leader; above the held acts of a work order on hold', () => {
    const v = held(['QUALITY_HOLD'])
    const dock = dockOf({ view: v, scanned: false, leader: true, designPending: false, stepsReady: true, quality: null })
    expect(dock.kind).toBe('hold')
    const model = (extra: Partial<BasketDockModel> = {}): BasketDockModel => ({ dock, next: null, here: null, canAsk: true, busy: false, problem: null, ...extra })
    const html = draw(createElement(BasketDock, { model: model({ pass: 'pass' }), onAction: () => undefined }))
    expect(html).toContain('Work on this basket anyway…')
    expect(html).not.toContain('Ask your team leader')
    expect(draw(createElement(BasketDock, { model: model({ pass: 'runOn' }), onAction: () => undefined }))).toContain('Run on, first piece pending…')
    // No right: today's Ask your team leader, no opener.
    const today = draw(createElement(BasketDock, { model: model({ pass: null }), onAction: () => undefined }))
    expect(today).toContain('Ask your team leader')
    expect(today).not.toContain('anyway…')
    // A work order on hold: the held Start stays drawn (held), the opener above it.
    const onHold = viewOf(basketRead({ basket: { ...basketRead().basket!, onHold: true }, hold: { kind: 'HOLD', words: 'x' }, passes: { given: [], may: ['WORK_ORDER_ON_HOLD'] } }))!
    const onHoldDock = dockOf({ view: onHold, scanned: false, leader: true, designPending: false, stepsReady: true, quality: null })
    expect(onHoldDock.kind).toBe('onHold')
    const drawn = draw(createElement(BasketDock, { model: { ...model({ pass: 'pass' }), dock: onHoldDock }, onAction: () => undefined }))
    expect(drawn.indexOf('Work on this basket anyway…')).toBeGreaterThan(-1)
    expect(drawn.indexOf('Work on this basket anyway…')).toBeLessThan(drawn.indexOf('>Start<'))
    // Never on another dock (a basket that may be worked: no hold).
    const free = dockOf({ view: viewOf(basketRead())!, scanned: false, leader: true, designPending: false, stepsReady: true, quality: null })
    expect(draw(createElement(BasketDock, { model: { ...model({ pass: 'pass' }), dock: free }, onAction: () => undefined }))).not.toContain('anyway…')
    expect(readFileSync(new URL('./dock/BasketDock.tsx', import.meta.url), 'utf8')).toContain("onClick={() => onAction('pass')}")
  })

  it('in Italian and in Urdu (the Urdu word over its small English word)', () => {
    const v = held(['QUALITY_HOLD'])
    const dock = dockOf({ view: v, scanned: false, leader: true, designPending: false, stepsReady: true, quality: null })
    const model: BasketDockModel = { dock, next: null, here: null, canAsk: true, busy: false, problem: null, pass: 'pass' }
    expect(draw(createElement(BasketDock, { model, onAction: () => undefined }), 'it')).toContain('Lavora comunque questo cesto…')
    const ur = drawUrdu(createElement(BasketDock, { model, onAction: () => undefined }))
    expect(ur).toContain(URDU['floor-basket']!['dock.pass']!)
    expect(ur).toContain('lang="en" dir="ltr">Work on this basket anyway…<')
  })

  it('a customer\'s pause met by the pass (the kit\'s hard stop): the floor\'s words, never a window', async () => {
    const { api } = office(() => new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'override/QUALITY_HOLD', message: 'x' }, { path: 'check/CUSTOMER_PAUSE', message: 'The customer asked to pause.' }]))
    const answer = await passBasket(api, 'bnd-0431', { clientEventId: ID, override: { reason: 'Helping another line', codes: ['QUALITY_HOLD'] } })
    expect(answer.ok).toBe(false)
    const problem = answer.ok ? null : answer.problem
    expect(problem).toEqual({ kind: 'refused', code: 'CUSTOMER_PAUSE', message: '', fix: null })
    expect(problemWordsOf(problem!, tb)).toBe('The customer paused this order. Ask your team leader.')
    expect(basketWarningsOf(problem!, tb)).toBeNull()
  })

  it('"Passed: ‹reason›" in the reader\'s language: a tile\'s words in it / ur; "Other" the words typed; the office\'s words as written', () => {
    expect(passReasonWords('Helping another line', 'it')).toBe('Aiuto un\'altra linea')
    expect(passReasonWords('Helping another line', 'en')).toBe('Helping another line')
    expect(passReasonWords('Other (say why): The lining for this one came', 'it')).toBe('The lining for this one came')
    expect(passReasonWords('Counted again: the pieces are here: twice', 'it')).toBe('Ricontati: i pezzi ci sono: twice')
    expect(passReasonWords('Looked at it in the office.', 'ur')).toBe('Looked at it in the office.')
    expect(passReasonWords('Quality is on the way', 'it')).toBe('La Qualità sta arrivando')
    const v = viewOf(basketRead({ passes: { given: [{ code: 'QUALITY_HOLD', reason: 'Other (say why): Seams checked again', at: '2026-12-04T09:00:00.000Z' }, { code: 'WORK_ORDER_ON_HOLD', reason: 'Helping another line', at: '2026-12-04T09:01:00.000Z' }], may: [] } }))!
    expect(passedOf(v, 'it')).toEqual([
      { key: 'QUALITY_HOLD:2026-12-04T09:00:00.000Z', kind: 'QUALITY_HOLD', reason: 'Seams checked again' },
      { key: 'WORK_ORDER_ON_HOLD:2026-12-04T09:01:00.000Z', kind: 'HOLD', reason: 'Aiuto un\'altra linea' },
    ])
  })
})

describe('owr-s5-pr2a — the window\'s button sends the SAME act again with the reason (online only)', () => {
  const timing = (route: 'start' | 'resume', codes: string[]): BasketAnyway => ({ kind: 'timing', route, body: START_BODY, clientScanId: ID, warnings: codes.map((code) => ({ code, words: tb(`anyway.${code}`) })), act: timingActOf(codes.map((code) => ({ code, words: '' }))) })

  it('C22 OTHER_RUNNING: the Start (and a Resume) again — the same body, the same client id (body and key), with `override`', async () => {
    for (const route of ['start', 'resume'] as const) {
      const { api, writes } = office(() => TIMING)
      const answer = await sendBasketAnyway(api, timing(route, ['OTHER_RUNNING']), OVERRIDE)
      expect(answer.ok).toBe(true)
      expect(writes).toEqual([{ method: 'POST', path: `/production/terminal/${route}`, body: { ...START_BODY, override: OVERRIDE, clientScanId: ID }, key: ID }])
    }
  })

  it('C20 TAKE_OVER_OTHER_TEAM / TAKE_OVER_RUNNING: the leader\'s Start again with the reason naming every code', async () => {
    for (const codes of [['TAKE_OVER_OTHER_TEAM'], ['TAKE_OVER_RUNNING'], ['TAKE_OVER_OTHER_TEAM', 'TAKE_OVER_RUNNING']]) {
      const { api, writes } = office(() => TIMING)
      const override = { reason: 'Other (say why): Line Two has no team leader today', codes }
      await sendBasketAnyway(api, timing('start', codes), override)
      expect(writes).toEqual([{ method: 'POST', path: '/production/terminal/start', body: { ...START_BODY, override, clientScanId: ID }, key: ID }])
    }
  })

  it('C12 / C13 / C19: the pass — ONE client id (body and key), the codes the read named, no step (the one it stands at)', async () => {
    const v = viewOf(basketRead({ hold: { kind: 'FIRST_PIECE', words: 'x' }, passes: { given: [], may: ['FIRST_PIECE_PENDING'] } }))!
    const held = passAnywayOf(v, ID, tb)!
    const { api, writes } = office(() => ({ bundleId: 'bnd-0431', passes: [{ code: 'FIRST_PIECE_PENDING', reason: 'Helping another line' }] }))
    const override = { reason: 'Helping another line', codes: held.warnings.map((warning) => warning.code) }
    const answer = await sendBasketAnyway(api, held, override)
    expect(answer.ok).toBe(true)
    expect(writes).toEqual([{ method: 'POST', path: '/production/baskets/bnd-0431/pass', body: { clientEventId: ID, override: { reason: 'Helping another line', codes: ['FIRST_PIECE_PENDING'] } }, key: ID }])
  })

  it('TYPE the reason ("Other"), THEN the button: the typed words go with the act (the window\'s own reason rule, then the page\'s send)', async () => {
    const typed = '  The lining for this one is here  '
    // What the window's button reads at the click: the tile picked and the words typed just before it.
    expect(floorOverrideReason('OTHER', '')).toBeNull()
    const reason = floorOverrideReason('OTHER', typed)
    expect(reason).toBe('Other (say why): The lining for this one is here')
    const held = timing('start', ['OTHER_RUNNING'])
    const { api, writes } = office(() => TIMING)
    await sendBasketAnyway(api, held, { reason: reason!, codes: held.warnings.map((warning) => warning.code) })
    expect(writes[0]!.body.override).toEqual({ reason: 'Other (say why): The lining for this one is here', codes: ['OTHER_RUNNING'] })
    expect(writes[0]!.key).toBe(ID)
  })

  it('the page: Cancel sends nothing (it closes the window, the act is dropped); the window closes FIRST, then the basket reads again', () => {
    const page = readFileSync(new URL('./page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("case 'anywayClose':\n        return anywayBusy ? undefined : setAnyway(null)")
    expect(page).toContain('const answer = await sendBasketAnyway(api, held, override)')
    // BASE owr-b-66: the window closes first, then the page moves on.
    expect(page.indexOf('    setAnyway(null)\n    if (!answer.ok) {')).toBeGreaterThan(-1)
    expect(page.indexOf('    setAnyway(null)\n    if (!answer.ok) {')).toBeLessThan(page.indexOf('    await read(scanned)\n  }\n\n  /** All departments: the person goes to the basket'))
    // A refused Start or Resume keeps the SAME act (body, client id) for the window; offline: the queue as today.
    expect(page).toContain('timingAnywayOf(sent.answer.problem, { route, body, clientScanId, note }, tb)')
    expect(page).toContain("if (!online) {\n      setAnyway(null)")
    // The pass opens with a fresh client id, once (its try again is the window's button).
    expect(page).toContain('passAnywayOf(view, newIdempotencyKey(), tb)')
  })
})

describe('owr-s5-pr2a — the window and "Passed" on the page', () => {
  const read = basketRead({ passes: { given: [{ code: 'QUALITY_HOLD', reason: 'Other (say why): Seams checked again', at: '2026-12-04T09:00:00.000Z' }], may: [] } })
  const v = viewOf(read)!
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: null })
  const page = (extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => ({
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
    dock: { dock, next: deptOf(v.next.department, 'en'), here: null, canAsk: true, busy: false, problem: null },
    qc: null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    ...extra,
  })

  it('the window: "Do it anyway?", the floor\'s lines, the reason tiles, the act\'s own button; closed: nothing', () => {
    const html = draw(createElement(BasketPageView, { model: page({ anyway: { warnings: [{ code: 'OTHER_RUNNING', words: tb('anyway.OTHER_RUNNING') }], act: 'start', busy: false } }), onAction: () => undefined }))
    expect(html).toContain('data-window="open"')
    expect(html).toContain('Do it anyway?')
    expect(html).toContain('You are working on another basket: it is paused first.')
    expect(html).toContain('The other basket has to wait')
    expect(html).not.toContain('Helping another line')
    expect(html).toContain('>Start<')
    expect(html).not.toMatch(/BN-|Op \d/)
    const take = draw(createElement(BasketPageView, { model: page({ anyway: { warnings: [{ code: 'TAKE_OVER_RUNNING', words: tb('anyway.TAKE_OVER_RUNNING') }], act: 'takeOverRunning', busy: false } }), onAction: () => undefined }), 'it')
    expect(take).toContain('Metti in pausa il suo lavoro e prendilo tu')
    expect(draw(createElement(BasketPageView, { model: page(), onAction: () => undefined }))).not.toContain('data-window="open"')
  })

  it('"Passed: ‹reason›" as a card at the hold card\'s place (the hold\'s kind as its title), in the reader\'s words', () => {
    const html = draw(createElement(BasketPageView, { model: page({ passed: passedOf(v, 'en') }), onAction: () => undefined }))
    expect(html).toContain('Quality hold')
    expect(html).toContain('Passed: Seams checked again')
    expect(draw(createElement(BasketPageView, { model: page({ passed: passedOf(v, 'it') }), onAction: () => undefined }), 'it')).toContain('Fatto passare: Seams checked again')
    expect(draw(createElement(BasketPageView, { model: page({ passed: [] }), onAction: () => undefined }))).not.toContain('Passed:')
  })
})
