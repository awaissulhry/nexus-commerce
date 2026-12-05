import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { CATALOGUE, messagesFor, URDU } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { floorStepUp } from '../shared/step-up'
import { taskProblemOf, type TaskProblem } from '../shared/task-api'
import { floorOverrideReason } from '../shared/view/FloorDoItAnyway'
import { approveCorrection, type CorrectionRow } from './api'
import { designScreen } from './fixtures'
import { correctionAnyway, correctionWarningWords, waitingItems } from './model'
import { LineViewScreen, type LineViewModel } from './view/LineViewScreen'

/**
 * owr-s5-pr2b (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C38, a BUG fixed server side by owr-s5-ov-c3): a correction's approval is
 * judged by the site's checks; a STRICT finding (MORE_THAN_PASSED, PREVIOUS_NOT_REPORTED, LESS_THAN_TAKEN) holds it with the override
 * kit's 409 `override/<CODE>`. On the tablet's Line view the team leader now passes it with a reason: the floor's "Do it anyway…" sheet
 * (BASE's FloorDoItAnyway) opens over the correction; its Approve closes the sheet FIRST, then sends the same approval again with
 * `override`; the API's step-up 403 brings the PIN pad as before, and the same body goes once more. The PIN only ever reaches
 * `POST /floor/step-up`. A `refusal/` stop (more than the bundle's garments, four eyes) stays the red line, no sheet. Made-up data.
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const NAMESPACES = ['floor', 'floor-lineview', 'floor-tasks', 'reason-kit', 'ds-words']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const drawUrdu = (element: ReactElement) => renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', NAMESPACES) }, element)))
const lv = (locale: 'en' | 'it', key: string) => CATALOGUE[locale]['floor-lineview']![key]!
/** As a server render writes it (an apostrophe is escaped). */
const escaped = (words: string) => words.replace(/'/g, '&#x27;')

const CODES = ['MORE_THAN_PASSED', 'PREVIOUS_NOT_REPORTED', 'LESS_THAN_TAKEN'] as const
const ROW = { id: 'request-7', version: 3, at: '2026-12-04T08:40:00.000Z', workOrder: { id: 'wo-1', number: 'WO-0041' }, bundle: { id: 'bn-2', code: 'B-000126' }, operation: { seq: 30, name: 'Sleeves' }, station: null, line: null, recorded: { good: 19, scrap: 1, rework: 0, at: '2026-12-04T08:30:00.000Z' }, asked: { good: 20, scrap: 0, rework: 0 }, own: false } satisfies CorrectionRow
const ITEM = waitingItems([], [], [], null, [ROW])[0]!
const KEY = '0192f1a2-7b3c-7d4e-8f50-00000000c238'
const PIN = '482915'

const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
const hard = (code: string) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: `refusal/${code}`, message: 'Refused.' }])
const stepUp = () => new ApiError('step_up', 403, 'forbidden', 'Enter your PIN first (step-up).', null, [{ path: 'stepUp', message: 'Required.' }])

/** A made-up office: it records each write (method, path, body, key) and answers it in turn (an Error is thrown). */
function office(answers: readonly unknown[]) {
  const writes: { method: HttpMethod; path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  let next = 0
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    writes.push({ method, path, body: options.body as Record<string, unknown>, key: options.idempotencyKey })
    const value = answers[next++]
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, writes }
}

const problemOf = (outcome: { ok: true } | { ok: false; problem: TaskProblem }): TaskProblem => (outcome.ok ? { kind: 'unavailable' } : outcome.problem)

describe('owr-s5-pr2b (C38) — which answer opens the sheet', () => {
  it('each of the three STRICT checks of a correction\'s Approve opens it, with every code the 409 names', () => {
    for (const code of CODES) {
      const problem = taskProblemOf(passable([code]))
      expect(correctionAnyway(ITEM, { type: 'approve' }, problem), code).toEqual([{ code, words: `The API's words for ${code}.` }])
    }
    expect(correctionAnyway(ITEM, { type: 'approve' }, taskProblemOf(passable(['MORE_THAN_PASSED', 'LESS_THAN_TAKEN'])))?.map((warning) => warning.code)).toEqual(['MORE_THAN_PASSED', 'LESS_THAN_TAKEN'])
  })

  it('a hard stop opens nothing: more than the bundle\'s garments, four eyes, decided already, a hard stop beside a warning; nor the PIN, the network', () => {
    for (const code of ['MORE_THAN_BUNDLE', 'SELF_APPROVAL', 'DECIDED_ALREADY', 'TARGET_VOIDED']) expect(correctionAnyway(ITEM, { type: 'approve' }, taskProblemOf(hard(code))), code).toBeNull()
    const mixed = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'override/MORE_THAN_PASSED', message: 'a' }, { path: 'refusal/MORE_THAN_BUNDLE', message: 'b' }])
    expect(correctionAnyway(ITEM, { type: 'approve' }, taskProblemOf(mixed))).toBeNull()
    for (const problem of [{ kind: 'stepUp' }, { kind: 'offline' }, { kind: 'unavailable' }, { kind: 'conflict', message: null }] as const) expect(correctionAnyway(ITEM, { type: 'approve' }, problem)).toBeNull()
  })

  it('only a correction\'s Approve: a Reject, a scrap row or a block keeps today\'s line', () => {
    const problem = taskProblemOf(passable(['MORE_THAN_PASSED']))
    expect(correctionAnyway(ITEM, { type: 'reject' }, problem)).toBeNull()
    expect(correctionAnyway({ ...ITEM, kind: 'scrap' } as unknown as typeof ITEM, { type: 'approve' }, problem)).toBeNull()
  })

  it('the warnings in the floor\'s own words for the three codes; an unknown code keeps the API\'s', () => {
    const say = (code: string) => lv('en', `correctionRefusal.${code}.message`)
    expect(correctionWarningWords(CODES.map((code) => ({ code, words: 'API' })), say).map((warning) => warning.words)).toEqual(CODES.map((code) => lv('en', `correctionRefusal.${code}.message`)))
    expect(correctionWarningWords([{ code: 'SOMETHING_NEW', words: 'The API says so.' }], say)).toEqual([{ code: 'SOMETHING_NEW', words: 'The API says so.' }])
  })
})

describe('owr-s5-pr2b (C38) — the same approval again: reason first, then the PIN, the same body and key', () => {
  it('TYPE "Other" words, THEN Approve: 409 → the sheet\'s reason → { version, override } → step-up 403 → PIN → the same body again', async () => {
    const tl = office([passable(['MORE_THAN_PASSED']), stepUp(), { stepUpUntil: '2026-12-04T08:42:00.000Z' }, { id: ROW.id, status: 'APPROVED', correctionScanId: 'scan-9' }])
    // Approve: the API's checks come before the PIN.
    const first = await approveCorrection(tl.api, ROW, KEY)
    const warnings = correctionAnyway(ITEM, { type: 'approve' }, problemOf(first))!
    expect(warnings.map((warning) => warning.code)).toEqual(['MORE_THAN_PASSED'])
    // The lead types the words of "Other" first, then presses the sheet's Approve: the words typed are the reason sent.
    const typed = '  Counted again at the table: 20 good  '
    const reason = floorOverrideReason('OTHER', typed)
    expect(reason).toBe('Other (say why): Counted again at the table: 20 good')
    const override = { reason: reason!, codes: warnings.map((warning) => warning.code) }
    const second = await approveCorrection(tl.api, ROW, KEY, override)
    expect(problemOf(second)).toEqual({ kind: 'stepUp' })
    // The PIN pad: the PIN goes to /floor/step-up only, then the SAME approval (body and key) once more.
    expect(await floorStepUp(tl.api, PIN)).toEqual({ ok: true, until: '2026-12-04T08:42:00.000Z' })
    const third = await approveCorrection(tl.api, ROW, KEY, override)
    expect(third.ok).toBe(true)
    const path = `/production/scans/floor/corrections/${ROW.id}/approve`
    expect(tl.writes.map((write) => [write.path, write.body])).toEqual([
      [path, { version: 3 }],
      [path, { version: 3, override: { reason: 'Other (say why): Counted again at the table: 20 good', codes: ['MORE_THAN_PASSED'] } }],
      ['/floor/step-up', { pin: PIN }],
      [path, { version: 3, override: { reason: 'Other (say why): Counted again at the table: 20 good', codes: ['MORE_THAN_PASSED'] } }],
    ])
    expect(tl.writes.filter((write) => write.path === path).map((write) => write.key)).toEqual([KEY, KEY, KEY])
    // The PIN is in no approval and in no answer.
    expect(JSON.stringify(tl.writes.filter((write) => write.path === path))).not.toContain(PIN)
    expect(JSON.stringify([first, second, third])).not.toContain(PIN)
  })

  it('one tile is a reason at once (two taps: the tile, Approve)', async () => {
    const tl = office([{ id: ROW.id, status: 'APPROVED', correctionScanId: 'scan-9' }])
    await approveCorrection(tl.api, ROW, KEY, { reason: floorOverrideReason('COUNTED_AGAIN', '')!, codes: ['LESS_THAN_TAKEN'] })
    expect(tl.writes[0]!.body).toEqual({ version: 3, override: { reason: 'Counted again: the pieces are here', codes: ['LESS_THAN_TAKEN'] } })
  })
})

describe('owr-s5-pr2b (C38) — the tablet\'s Line view', () => {
  const anyway = designScreen.cases.find((entry) => entry.id === 'correction-anyway')!.model
  const closed: LineViewModel = { ...anyway, step: { ...(anyway.step as Extract<LineViewModel['step'], { kind: 'decide' }>), anyway: null } }

  it('the design case: the sheet over the correction — the floor\'s words of the check, the reason tiles, Approve, Cancel', () => {
    const html = draw(createElement(LineViewScreen, { model: anyway }))
    expect(html).toContain('data-window="open"')
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.title']!)
    expect(html).toContain(lv('en', 'correctionRefusal.MORE_THAN_PASSED.message'))
    expect(html).toContain('Counted again: the pieces are here')
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.cancel']!)
    expect(html.split(`>${lv('en', 'action.approve')}<`).length - 1).toBeGreaterThanOrEqual(2) // the sheet's own Approve (and the bar's)
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.pickFirst']!) // held until a reason
  })

  it('in Italian, and in Urdu (the window\'s words and the three drafts)', () => {
    const italian = draw(createElement(LineViewScreen, { model: anyway }), 'it')
    expect(italian).toContain(CATALOGUE.it['floor-tasks']!['override.title']!)
    expect(italian).toContain(escaped(lv('it', 'correctionRefusal.MORE_THAN_PASSED.message')))
    const ur = drawUrdu(createElement(LineViewScreen, { model: anyway }))
    expect(ur).toContain(URDU['floor-lineview']!['correctionRefusal.MORE_THAN_PASSED.message']!)
    for (const code of CODES) expect(URDU['floor-lineview']![`correctionRefusal.${code}.message`], code).toBeTruthy()
  })

  it('closed (Cancel): no sheet, the red line of today stays', () => {
    const html = draw(createElement(LineViewScreen, { model: closed }))
    expect(html).not.toContain('data-window="open"')
    expect(html).toContain(lv('en', 'correctionRefusal.MORE_THAN_PASSED.message'))
  })
})

describe('owr-s5-pr2b (C38) — the container (pins)', () => {
  const container = read('./LineView.tsx')

  it('the sheet closes FIRST, then the same Approve goes again with the reason; Cancel and Back send nothing', () => {
    expect(container).toContain("        setStep({ ...shown, anyway: null })\n        return void act(shown.item, { type: 'approve', override: action.override })")
    // owr-s5-ov-c4-web (pin moved; C45): the same Cancel closes the Reassign's sheet too (it sends nothing either).
    expect(container).toContain("      case 'anywayClose':\n        if (shown.kind === 'decide' || shown.kind === 'reassign') setStep({ ...shown, anyway: null })\n        return\n")
    expect(container).toContain('        if (shown.anyway) return setStep({ ...shown, anyway: null })\n')
    expect(container).toContain('await approveCorrection(api, item.row, key, what.override)')
    expect(container).toContain('const key = keyFor(`${what.type}:${waitingKey(item)}`)')
  })

  it('the reason waits through the PIN pad in the act; the 409 opens the sheet only for what correctionAnyway allows', () => {
    expect(container).toContain("if (done.problem.kind === 'stepUp') return setStep({ ...shown, busy: false, stage: 'pin', act: what, pinProblem: null, anyway: null })")
    expect(container).toContain('const anyway = correctionAnyway(item, what, done.problem)')
    expect(container).toContain('return act(shown.item, shown.act, true)')
  })

  it('the PIN goes only to floorStepUp: never into a step, storage, a log or a design case', () => {
    const decide = container.slice(container.indexOf('  const pin = async (value: string) => {'), container.indexOf("    if (shown.kind === 'behalf' && shown.stage === 'override') {"))
    expect(decide.match(/\bvalue\b/g)).toHaveLength(2) // the parameter, and floorStepUp(api, value)
    expect(decide).toContain('const proved = await floorStepUp(api, value)')
    expect(container).not.toMatch(/localStorage|sessionStorage|console\.|indexedDB/)
    expect(read('./view/LineViewScreen.tsx')).not.toMatch(/readonly pin\??:/)
    expect(JSON.stringify(designScreen.cases)).not.toMatch(/"pin"\s*:\s*"\d{4,}"/)
  })
})
