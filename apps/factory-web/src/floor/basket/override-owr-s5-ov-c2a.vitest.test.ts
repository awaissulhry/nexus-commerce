import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { OVERRIDE_REASONS } from '@nexus/factory-domain/production/guards/rules'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { timingOrKeep } from '../tasks/scans/api'
import { overridableCodes, overrideAfter, overrideOpened, overrideProblemOf, overrideSignOf } from '../tasks/scans/override'
import type { TaskProblem } from '../tasks/shared/task-api'
import { reportDone } from './api'
import { BasketDock, type BasketDockModel } from './dock/BasketDock'
import { basketRead, FRAME, STITCHING } from './fixtures'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf } from './model'
import { heldActOf, sendHeldAct } from './override'
import { enteredOf } from '../tasks/lineview/api'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { refusalWordsOf } from './refusal'
import { STEPS_READY } from './steps'

/**
 * owr-s5-ov-c2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C35, a BUG; C18, C29) — the phone's basket page gets the team leader's
 * override. Before, a Done held by a check before it counts (PREVIOUS_NOT_REPORTED …) or a Start held by a skill (NOT_QUALIFIED) said only
 * "Ask your team leader": the override (PIN and a reason) was the tablet's Operation screen's alone. Now such a refusal keeps the act as it
 * was sent, the dock offers ONE "Override (team leader)", and the tablet's own pop-up sends that act again — the same body, the same client
 * id — to the tablet's endpoints with the team leader's badge (or name), PIN and reason. A hard stop offers nothing; four eyes stays hard.
 */

// fl8's help parts read the floor app: a page drawn alone draws their places empty.
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))
// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const NAMESPACES = ['floor', 'floor-basket', 'floor-scans', 'floor-tasks', 'reason-kit']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const drawUrdu = (element: ReactElement) => renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', NAMESPACES) }, element)))
const tb = (key: string) => CATALOGUE.en['floor-basket']![key]!

const refused = (code: string, others: readonly string[] = []): TaskProblem => ({ kind: 'refused', code, message: 'The server words.', fix: null, ...(others.length > 0 ? { others: others.map((other) => ({ code: other, message: 'x', fix: null })) } : {}) })

const ID = '0192f1a2-7b3c-7d4e-8f50-00000000c235'
const DONE_BODY = { code: 'BN-7K-000431-Q', workOrderOperationId: '0192f1a2-7b3c-7d4e-8f50-0000000000e4', good: 6 }
const START_BODY = { code: 'BN-7K-000431-Q', workOrderOperationId: '0192f1a2-7b3c-7d4e-8f50-0000000000e4' }
const PIN = '482915'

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
  const api: ApiClient = {
    request,
    get: (path, options) => request('GET', path, options),
    post: (path, options) => request('POST', path, options),
    bytes: async () => {
      throw new Error('no files here')
    },
  }
  return { api, writes }
}
const conflict = (code: string) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: `refusal/${code}`, message: 'Refused.' }])
const noQueue = { enqueue: async () => { throw new Error('a refusal is never queued') } }
const TIMING = {
  scan: { serverTime: '2026-12-04T08:00:00.000Z' },
  timing: { state: 'RUNNING', mine: true, startedAt: '2026-12-04T08:00:00.000Z', runningSince: '2026-12-04T08:00:00.000Z', secondsBefore: 0, pausedAt: null, pauseReasonCode: null, pausedAtClockOut: false, piecesSoFar: 0, people: 1, actions: [] },
  qualification: null,
}

describe('owr-s5-ov-c2a (C35) — which refusal offers the override: the tablet\'s rule', () => {
  it('a Done held by a check before it counts offers it (the step before, more than passed, fewer than taken, a basket of another line)', () => {
    expect(overridableCodes('report', refused('PREVIOUS_NOT_REPORTED'))).toEqual(['PREVIOUS_NOT_REPORTED'])
    for (const code of ['MORE_THAN_PASSED', 'LESS_THAN_TAKEN', 'WRONG_BUNDLE']) expect(overridableCodes('report', refused(code)), code).toEqual([code])
    expect(overridableCodes('report', refused('PREVIOUS_NOT_REPORTED', ['MORE_THAN_PASSED']))).toEqual(['PREVIOUS_NOT_REPORTED', 'MORE_THAN_PASSED'])
  })

  it('a Start held by a skill offers it (NOT_QUALIFIED)', () => {
    expect(overridableCodes('start', refused('NOT_QUALIFIED'))).toEqual(['NOT_QUALIFIED'])
  })

  it('a hard stop offers nothing: an authorisation, a hold, another person\'s work, a wall, four eyes, a line no override lifts, no network', () => {
    expect(overridableCodes('start', refused('NOT_AUTHORISED'))).toBeNull()
    expect(overridableCodes('report', refused('NOT_QUALIFIED'))).toBeNull()
    expect(overridableCodes('start', refused('PREVIOUS_NOT_REPORTED'))).toBeNull()
    for (const code of ['ON_HOLD', 'ALREADY_REPORTED', 'OPEN_BY_OTHER', 'COMPONENTS_MISSING', 'MORE_THAN_BUNDLE', 'OVERRIDE_SELF', 'FIRST_PIECE', 'MACHINE_UNSAFE']) {
      expect(overridableCodes('report', refused(code)), code).toBeNull()
      expect(overridableCodes('start', refused(code)), code).toBeNull()
    }
    // Every line held must be one a team leader lifts (the tablet's red screen: `overridable(lines)`).
    expect(overridableCodes('report', refused('PREVIOUS_NOT_REPORTED', ['COMPONENTS_MISSING']))).toBeNull()
    for (const problem of [{ kind: 'forbidden', path: null, message: null }, { kind: 'offline' }, { kind: 'unavailable' }, { kind: 'conflict', message: null }] as const) {
      expect(overridableCodes('report', problem)).toBeNull()
      expect(overridableCodes('start', problem)).toBeNull()
    }
  })

  it('the act is kept as it was sent (body, client id, My record\'s note) only when a team leader may override; a hard stop keeps nothing', () => {
    const note = { fromDept: null, toDept: null }
    expect(heldActOf('report', { clientScanId: ID, body: DONE_BODY, note }, refused('PREVIOUS_NOT_REPORTED'))).toEqual({ target: 'report', clientScanId: ID, body: DONE_BODY, codes: ['PREVIOUS_NOT_REPORTED'], note })
    expect(heldActOf('start', { clientScanId: ID, body: START_BODY }, refused('NOT_QUALIFIED'))).toEqual({ target: 'start', clientScanId: ID, body: START_BODY, codes: ['NOT_QUALIFIED'] })
    expect(heldActOf('start', { clientScanId: ID, body: START_BODY }, refused('NOT_AUTHORISED'))).toBeNull()
    expect(heldActOf('report', { clientScanId: ID, body: DONE_BODY }, refused('ON_HOLD'))).toBeNull()
  })

  it('the page keeps the refused Done and Start it sent (the same body and id), and a new act forgets it', () => {
    const page = readFileSync(new URL('./page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("setHeld(heldActOf('start', { clientScanId, body, note }, sent.answer.problem))")
    expect(page).toContain("const heldAct = heldActOf('report', { clientScanId, body, note }, sent.answer.problem)\n        setHeld(heldAct)")
    // The window names the good garments that were sent, also when one was counted bad.
    expect(page).toContain("{ good: typeof held.body.good === 'number' ? held.body.good : garmentsHere(view.basket) }")
    expect(page).toContain('timingOrKeep(api, queue, online, route, body, note, clientScanId)')
    expect(page).toContain('reportDone(api, queue, online, body, note, clientScanId)')
    expect(page).toContain('    setProblem(null)\n    setHeld(null)\n')
    expect(page).toContain('override: held !== null },')
  })
})

describe('owr-s5-ov-c2a (C35) — the refused try and the override are ONE act: the same body, the same client id', () => {
  it('a Done refused PREVIOUS_NOT_REPORTED went under the page\'s id (not queued); the override sends that body again, PIN and reason, to /production/guards/override', async () => {
    const tried = office(() => conflict('PREVIOUS_NOT_REPORTED'))
    const sent = await reportDone(tried.api, noQueue, true, DONE_BODY, undefined, ID)
    expect(sent.kept).toBeNull()
    expect(tried.writes).toEqual([{ method: 'POST', path: '/production/scans', body: { ...DONE_BODY, clientScanId: ID }, key: ID }])
    const held = heldActOf('report', { clientScanId: ID, body: DONE_BODY }, sent.answer!.ok ? { kind: 'unavailable' } : sent.answer!.problem)!
    expect(held).not.toBeNull()

    const signed = office(() => ({ scan: { id: 'scan-77', serverTime: '2026-12-04T08:00:00.000Z' } }))
    const answer = await sendHeldAct(signed.api, held, { lead: { badgeCode: 'TL-0007' }, pin: PIN, reasonCode: 'EARLIER_LATE' })
    expect(answer).toEqual({ ok: true, value: { scanId: 'scan-77', groupId: null, countAsked: false } })
    expect(signed.writes).toEqual([{ method: 'POST', path: '/production/guards/override', body: { report: { ...DONE_BODY, clientScanId: ID }, lead: { badgeCode: 'TL-0007', pin: PIN }, reasonCode: 'EARLIER_LATE' }, key: ID }])
  })

  it('a Done of a basket that had come back, with the PIN: the office moved it on and wrote no scan — the good end, and the Undo takes that move back', async () => {
    const held = heldActOf('report', { clientScanId: ID, body: DONE_BODY }, refused('PREVIOUS_NOT_REPORTED'))!
    const sign = { lead: { badgeCode: 'TL-0007' }, pin: PIN, reasonCode: 'EARLIER_LATE' }
    const moved = await sendHeldAct(office(() => ({ scan: null, replayed: false, moved: true, to: 'op-30', movedGroupId: 'group-5', countAsked: false, override: null })).api, held, sign)
    expect(moved).toEqual({ ok: true, value: { scanId: null, groupId: 'group-5', countAsked: false } })
    // Something in it was bad: the new count is asked, the basket stays.
    const asked = await sendHeldAct(office(() => ({ scan: null, replayed: false, moved: false, to: null, movedGroupId: null, countAsked: true, override: null })).api, held, sign)
    expect(asked).toEqual({ ok: true, value: { scanId: null, groupId: null, countAsked: true } })
  })

  it('a Done entered for somebody else: with a report its Undo, without one the entry alone', () => {
    expect(enteredOf({ scan: { id: 'scan-9', serverTime: '2026-12-04T08:00:00.000Z' } }, 'client-1')).toEqual({ scanId: 'scan-9', clientScanId: 'client-1' })
    expect(enteredOf({ scan: null, movedGroupId: 'group-5' }, 'client-1')).toBeNull()
  })

  it('a Start refused NOT_QUALIFIED: the same Start again to /production/terminal/start/override, with the name picked, "Other" and its words', async () => {
    const tried = office(() => conflict('NOT_QUALIFIED'))
    const sent = await timingOrKeep(tried.api, noQueue, true, 'start', START_BODY, undefined, ID)
    expect(tried.writes).toEqual([{ method: 'POST', path: '/production/terminal/start', body: { ...START_BODY, clientScanId: ID }, key: ID }])
    const held = heldActOf('start', { clientScanId: ID, body: START_BODY }, sent.answer!.ok ? { kind: 'unavailable' } : sent.answer!.problem)!

    const signed = office(() => TIMING)
    const answer = await sendHeldAct(signed.api, held, { lead: { workerId: 'w-lead-1' }, pin: PIN, reasonCode: 'OTHER', note: 'Covers the line today.' })
    expect(answer).toEqual({ ok: true, value: { scanId: null, groupId: null, countAsked: false } })
    expect(signed.writes).toEqual([{ method: 'POST', path: '/production/terminal/start/override', body: { start: { ...START_BODY, clientScanId: ID }, lead: { workerId: 'w-lead-1', pin: PIN }, reasonCode: 'OTHER', note: 'Covers the line today.' }, key: ID }])
  })

  it('without an id from the screen each act still gets its own (the tablet\'s calls unchanged)', async () => {
    const one = office(() => TIMING)
    await timingOrKeep(one.api, noQueue, true, 'start', START_BODY)
    await timingOrKeep(one.api, noQueue, true, 'start', START_BODY)
    expect(one.writes[0]!.key).toBe(one.writes[0]!.body.clientScanId)
    expect(one.writes[0]!.key).not.toBe(one.writes[1]!.key)
  })

  it('the office\'s no to a signature stays in the pop-up; four eyes stays hard; another rule closes it', async () => {
    const held = heldActOf('report', { clientScanId: ID, body: DONE_BODY }, refused('PREVIOUS_NOT_REPORTED'))!
    const self = office(() => conflict('OVERRIDE_SELF'))
    const answer = await sendHeldAct(self.api, held, { lead: { badgeCode: 'TL-0007' }, pin: PIN, reasonCode: 'COUNTED_AGAIN' })
    expect(answer.ok).toBe(false)
    expect(overrideProblemOf(answer.ok ? { kind: 'unavailable' } : answer.problem)).toBe('self')
    expect(overrideProblemOf(refused('OVERRIDE_PIN_WRONG'))).toBe('wrong')
    expect(overrideProblemOf(refused('OVERRIDE_NOT_LEAD'))).toBe('notLead')
    expect(overrideProblemOf(refused('OVERRIDE_NOTE_MISSING'))).toBe('note')
    expect(overrideProblemOf({ kind: 'rateLimited' })).toBe('locked')
    expect(overrideProblemOf({ kind: 'offline' })).toBe('unavailable')
    expect(overrideProblemOf(refused('ON_HOLD'))).toBeNull()
  })
})

describe('owr-s5-ov-c2a (C35) — the dock: ONE button under the refusal', () => {
  const v = viewOf(basketRead({ work: { state: 'WORKING', mine: true } }))!
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: true, quality: null })
  const said = refusalWordsOf('PREVIOUS_NOT_REPORTED', (key) => tb(key))
  const model = (extra: Partial<BasketDockModel> = {}): BasketDockModel => ({ dock, next: deptOf(STITCHING, 'en'), here: null, canAsk: false, busy: false, problem: said, ...extra })

  it('a refusal a team leader may override: its words, then "Override (team leader)"; the dock\'s own row stays', () => {
    const html = draw(createElement(BasketDock, { model: model({ override: true }), onAction: () => undefined }))
    expect(html).toContain('The step before is not done yet. Ask your team leader.')
    expect(html.split('Override (team leader)').length - 1).toBe(1)
    expect(html.indexOf('Override (team leader)')).toBeGreaterThan(html.indexOf('The step before is not done yet.'))
    expect(html).toContain('>Done<')
    expect(readFileSync(new URL('./dock/BasketDock.tsx', import.meta.url), 'utf8')).toContain("onClick={() => onAction('override')}")
  })

  it('any other refusal, or no refusal: no button (a hard stop offers nothing)', () => {
    expect(draw(createElement(BasketDock, { model: model(), onAction: () => undefined }))).not.toContain('Override (team leader)')
    expect(draw(createElement(BasketDock, { model: model({ problem: null, override: true }), onAction: () => undefined }))).not.toContain('Override (team leader)')
  })

  it('in Italian, and in Urdu (the Urdu word over its small English word)', () => {
    expect(draw(createElement(BasketDock, { model: model({ override: true }), onAction: () => undefined }), 'it')).toContain('Sblocco (capo squadra)')
    const ur = drawUrdu(createElement(BasketDock, { model: model({ override: true }), onAction: () => undefined }))
    expect(ur).toContain(URDU['floor-basket']!['dock.override']!)
    expect(ur).toContain('lang="en" dir="ltr">Override (team leader)<')
  })
})

describe('owr-s5-ov-c2a (C35) — the tablet\'s pop-up over the basket page', () => {
  const read = basketRead({ work: { state: 'WORKING', mine: true } })
  const v = viewOf(read)!
  const quality = qualityOf(v.quality, v.quality?.steps ?? [])
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality })
  const now = stepBarOf(v, 'en').now!
  const opened = overrideOpened({ subject: { code: 'B-0431', step: now.dept?.name ?? now.name, good: 6 }, lines: [{ code: 'PREVIOUS_NOT_REPORTED', message: refusalWordsOf('PREVIOUS_NOT_REPORTED', (key) => tb(key)) }], reasons: OVERRIDE_REASONS, people: [], online: true })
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
    dock: { dock, next: deptOf(v.next.department, 'en'), here: null, canAsk: true, busy: false, problem: null, override: true },
    qc: null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    ...extra,
  })

  it('opens the SAME dialog: what is signed in the phone\'s words (the basket\'s name, its step, never an Op number), why, the reason tiles', () => {
    const html = draw(createElement(BasketPageView, { model: page({ override: opened }), onAction: () => undefined }))
    expect(html).toContain('data-window="open"')
    expect(html).toContain('Team leader override')
    expect(html).toContain('B-0431')
    expect(html).toContain(`· ${now.dept?.name ?? now.name}`)
    expect(html).toContain('6 good')
    expect(html).not.toMatch(/Op \d/)
    expect(html).toContain('The step before is not done yet. Ask your team leader.')
    expect(html).toContain('Why does it count anyway?')
    expect(html).toContain('Counted again: the pieces are here')
    // Closed: no window.
    expect(draw(createElement(BasketPageView, { model: page(), onAction: () => undefined }))).not.toContain('data-window="open"')
  })

  it('the reason picked: the badge (no name list on a phone: its roster is its one person), then the PIN pad once a team leader is read', () => {
    const reason = overrideAfter(opened, { type: 'overrideReason', code: 'EARLIER_LATE' })
    const badge = draw(createElement(BasketPageView, { model: page({ override: reason }), onAction: () => undefined }))
    expect(badge).toContain('Team leader: scan your badge')
    expect(badge).not.toContain('No badge: pick my name')
    expect(badge).not.toContain('Or pick your name.')
    const signing = draw(createElement(BasketPageView, { model: page({ override: overrideAfter(reason, { type: 'overrideBadge', code: 'TL-0007' }) }), onAction: () => undefined }))
    expect(signing).toContain('Badge read. Sign with your PIN.')
    expect(signing).toContain("Team leader&#x27;s PIN")
  })

  it('the pop-up\'s own words in Italian, and Urdu drafts for the phone (a key Urdu lacks shows in English)', () => {
    expect(draw(createElement(BasketPageView, { model: page({ override: opened }), onAction: () => undefined }), 'it')).toContain('Sblocco del capo squadra')
    for (const key of ['override.title', 'override.reason', 'override.badge', 'override.pin', 'override.offline', 'override.cancel', 'override.problem.wrong', 'override.problem.self', 'count.good_other']) {
      expect(URDU['floor-scans']![key], key).toBeTruthy()
    }
  })
})

describe('owr-s5-ov-c2a (C35) — ONE model with the tablet; the PIN is never kept', () => {
  const opened = overrideOpened({ subject: { code: 'BN-1', seq: 30 }, lines: [], reasons: OVERRIDE_REASONS, people: [{ id: 'w-lead-1', name: 'Ada Example' }], online: true })

  it('the steps the tablet took inline, now shared: a reason, a badge or a name, Back, Change', () => {
    expect(opened).toMatchObject({ reasonCode: null, words: '', lead: null, picking: false, busy: false, problem: null, offline: false })
    const other = overrideAfter(opened, { type: 'overrideReason', code: 'OTHER' })
    const words = overrideAfter(other, { type: 'overrideWords', words: '  Covers the line.  ' })
    const named = overrideAfter(overrideAfter(words, { type: 'overrideNames', open: true }), { type: 'overrideName', workerId: 'w-lead-1', name: 'Ada Example' })
    expect(named).toMatchObject({ reasonCode: 'OTHER', picking: false, lead: { kind: 'name', workerId: 'w-lead-1', name: 'Ada Example' } })
    expect(overrideSignOf(named, PIN)).toEqual({ lead: { workerId: 'w-lead-1' }, pin: PIN, reasonCode: 'OTHER', note: 'Covers the line.' })
    expect(overrideAfter(named, { type: 'overrideLeadBack' }).lead).toBeNull()
    // Change: the reason, its words and who signs start again.
    expect(overrideAfter(named, { type: 'overrideReason', code: null })).toMatchObject({ reasonCode: null, words: '', lead: null })
    const badge = overrideAfter(overrideAfter(opened, { type: 'overrideReason', code: 'COUNTED_AGAIN' }), { type: 'overrideBadge', code: 'TL-0007' })
    expect(overrideSignOf(badge, PIN)).toEqual({ lead: { badgeCode: 'TL-0007' }, pin: PIN, reasonCode: 'COUNTED_AGAIN' })
    expect(overrideSignOf(opened, PIN)).toBeNull()
  })

  it('the PIN never enters the model (a sign or Cancel leave it as it is); the page sends it in the body only, and keeps it nowhere', () => {
    const signing = overrideAfter(overrideAfter(opened, { type: 'overrideReason', code: 'COUNTED_AGAIN' }), { type: 'overrideBadge', code: 'TL-0007' })
    expect(overrideAfter(signing, { type: 'overrideSign', pin: PIN })).toBe(signing)
    expect(overrideAfter(signing, { type: 'overrideClose' })).toBe(signing)
    expect(JSON.stringify(signing)).not.toContain(PIN)
    const page = readFileSync(new URL('./page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const answer = await sendHeldAct(api, held, sign)')
    expect(page).not.toMatch(/localStorage|sessionStorage|console\./)
    // The pad hands it over (signOverride(action.action.pin)), the sign takes it (overrideSignOf(override, pin)): nothing else holds it.
    // owr-a-ns5 (no-stops S5): + "No photo possible"'s own PIN path — the pad hands it over (pinNoPhoto(action.pin)), the step-up takes it
    // (floorStepUp(api, pin)) and nothing keeps it: 3 + 3 (the line below still refuses any set…(…pin…)).
    // + the same three of "Passed and release": the pad hands it over (pinSign(action.pin)), the step-up takes it, nothing keeps it.
    expect(page.match(/\bpin\b/g)).toHaveLength(9)
    expect(page.match(/noPhotoPinProblem\(await floorStepUp\(api, pin\)\)/g)).toHaveLength(2)
    expect(page).toContain('const problem = noPhotoPinProblem(await floorStepUp(api, pin))')
    expect(page).not.toMatch(/set\w*\([^\n]*\bpin\b/)
  })

  it('the tablet\'s Operation screen steps the same model (its own inline copies are gone)', () => {
    const operation = readFileSync(new URL('../tasks/scans/Operation.tsx', import.meta.url), 'utf8')
    expect(operation).toContain('return setOverride((now) => (now ? overrideAfter(now, action) : now))')
    expect(operation).toContain('overrideSignOf(override, pin)')
    expect(operation).toContain('const problem = overrideProblemOf(found)')
    expect(operation).toContain('...overrideOpened({ subject, lines, reasons: check?.overrideReasons ?? [],')
    expect(operation).not.toContain("OVERRIDE_PIN_WRONG: 'wrong'")
    // The tablet still sends its held report, Start and stack row through the same calls.
    expect(operation).toContain('await overrideStart(api, work.clientScanId, work.body, sign)')
    expect(operation).toContain('await overrideReport(api, work.clientScanId, work.body, sign)')
  })
})
