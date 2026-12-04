import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { CATALOGUE, messagesFor, URDU } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { taskProblemOf, type TaskProblem } from '../shared/task-api'
import { floorOverrideReason } from '../shared/view/FloorDoItAnyway'
import { reassign, type Operator } from './api'
import { designScreen } from './fixtures'
import { reassignAnywayOf, reassignHeld, reassignNeedsReason, reassignWarningWords } from './model'
import { LineViewScreen, type LineViewModel } from './view/LineViewScreen'

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C45; design 02-sections-floor.md:1033 Reassign; main's yes of
 * 2026-12-04) — the tablet's Line view › Reassign: a person held by a missing skill alone (`overridable`) is offered (no longer a held tile);
 * the API's 409 `override/NOT_QUALIFIED` opens the floor's "Do it anyway…" sheet with the Line view's own words; its Reassign sends the SAME
 * body under the SAME key with `override`. An authorisation stays a held tile; a WARN keeps its reason as before. Made-up people.
 */

vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const NAMESPACES = ['floor', 'floor-lineview', 'floor-tasks', 'reason-kit', 'ds-words']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const drawUrdu = (element: ReactElement) => renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', NAMESPACES) }, element)))
const lv = (locale: 'en' | 'it', key: string) => CATALOGUE[locale]['floor-lineview']![key]!
const escaped = (words: string) => words.replace(/'/g, '&#x27;')

const KEY = '0192f1a2-7b3c-7d4e-8f50-0000000c4501'
const ROW = { assignmentId: 'assign-1', version: 3 }
const SKILL: Operator = { workerId: 'w-5', name: 'Fabio Demo', levelLabel: null, decision: 'HOLD', overridable: true, words: 'No skill recorded for this operation at the level it asks.' }
const AUTHORISATION: Operator = { workerId: 'w-3', name: 'Dario Demo', levelLabel: null, decision: 'HOLD', overridable: false, words: 'Not authorised on this machine.' }
const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
const problemOf = (outcome: { ok: true } | { ok: false; problem: TaskProblem }): TaskProblem => (outcome.ok ? { kind: 'unavailable' } : outcome.problem)

function office(answers: readonly unknown[]) {
  const writes: { path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  let next = 0
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    writes.push({ path, body: options.body as Record<string, unknown>, key: options.idempotencyKey })
    const value = answers[next++]
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, writes }
}

describe('owr-s5-ov-c4-web (C45) — who the picker offers', () => {
  it('a skill hold is offered (it may be passed); an authorisation stays held with its words; a WARN asks its reason as before', () => {
    expect(reassignHeld(SKILL)).toBeNull()
    expect(reassignNeedsReason(SKILL)).toBe(false) // the sheet asks the reason, after the API's answer
    expect(reassignHeld(AUTHORISATION)).toBe('Not authorised on this machine.')
    expect(reassignHeld({ decision: 'WARN', overridable: true, words: 'x' })).toBeNull()
    expect(reassignNeedsReason({ decision: 'WARN' })).toBe(true)
  })

  it('which answer opens the sheet: override/NOT_QUALIFIED only; an authorisation, a hard stop, another code or a mix: today\'s red line', () => {
    expect(reassignAnywayOf(taskProblemOf(passable(['NOT_QUALIFIED'])))?.map((warning) => warning.code)).toEqual(['NOT_QUALIFIED'])
    const refused = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/NOT_AUTHORISED', message: 'x' }])
    const hard = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'check/NOT_QUALIFIED', message: 'x' }])
    for (const error of [refused, hard, passable(['WRONG_WORK_CENTRE']), passable(['NOT_QUALIFIED', 'WRONG_WORK_CENTRE'])]) expect(reassignAnywayOf(taskProblemOf(error))).toBeNull()
    expect(reassignAnywayOf({ kind: 'offline' })).toBeNull()
  })

  it('the sheet\'s line in the Line view\'s own words (en / it; an Urdu draft), never the API\'s English', () => {
    expect(reassignWarningWords([{ code: 'NOT_QUALIFIED', words: 'API' }], (key) => lv('en', key))).toEqual([{ code: 'NOT_QUALIFIED', words: 'This person has no skill for this work.' }])
    expect(reassignWarningWords([{ code: 'NOT_QUALIFIED', words: 'API' }], (key) => lv('it', key))[0]!.words).toBe(lv('it', 'refusal.NOT_QUALIFIED.message'))
    expect(URDU['floor-lineview']!['refusal.NOT_QUALIFIED.message']).toBeTruthy()
  })
})

describe('owr-s5-ov-c4-web (C45) — the same reassign again, the same key', () => {
  it('TYPE "Other" words, THEN Reassign: { version, workerId } → 409 → the SAME body + override under the SAME key', async () => {
    const tl = office([passable(['NOT_QUALIFIED']), { assignment: { id: 'assign-1' }, overridden: true }])
    const first = await reassign(tl.api, ROW, SKILL.workerId, null, KEY)
    const warnings = reassignAnywayOf(problemOf(first))!
    const reason = floorOverrideReason('OTHER', '  Bruna is off sick; Fabio is watched by me  ')!
    await reassign(tl.api, ROW, SKILL.workerId, null, KEY, { reason, codes: warnings.map((warning) => warning.code) })
    const path = '/production/dispatch/assignments/assign-1/reassign'
    expect(tl.writes).toEqual([
      { path, body: { version: 3, workerId: 'w-5' }, key: KEY },
      { path, body: { version: 3, workerId: 'w-5', override: { reason: 'Other (say why): Bruna is off sick; Fabio is watched by me', codes: ['NOT_QUALIFIED'] } }, key: KEY },
    ])
  })
})

describe('owr-s5-ov-c4-web (C45) — the tablet\'s Reassign', () => {
  const base = designScreen.cases.find((entry) => entry.id === 'reassign')!.model
  const step = base.step as Extract<LineViewModel['step'], { kind: 'reassign' }>
  const people = { ...step.people!, operators: [...step.people!.operators, SKILL] }
  const offered: LineViewModel = { ...base, step: { ...step, people } }
  const sheet: LineViewModel = { ...base, step: { ...step, people, anyway: { workerId: SKILL.workerId, warnings: [{ code: 'NOT_QUALIFIED', words: 'The API says so.' }] } } }

  it('the picker: the skill hold\'s tile is live with its words; the authorisation\'s tile stays held', () => {
    const html = draw(createElement(LineViewScreen, { model: offered }))
    expect(html).toContain('Fabio Demo')
    expect(html).toContain(SKILL.words!)
    expect(html).toContain('Not authorised on this machine.')
    expect(html).not.toContain('data-window="open"')
  })

  it('the sheet: the floor\'s title, the Line view\'s words for the hold, the tiles, its own Reassign (held until a reason), Cancel', () => {
    const html = draw(createElement(LineViewScreen, { model: sheet }))
    expect(html).toContain('data-window="open"')
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.title']!)
    expect(html).toContain(lv('en', 'refusal.NOT_QUALIFIED.message'))
    expect(html).not.toContain('The API says so.')
    expect(html).toContain(`>${lv('en', 'action.reassign')}<`)
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.pickFirst']!)
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.cancel']!)
    const italian = draw(createElement(LineViewScreen, { model: sheet }), 'it')
    expect(italian).toContain(escaped(lv('it', 'refusal.NOT_QUALIFIED.message')))
    const ur = drawUrdu(createElement(LineViewScreen, { model: sheet }))
    expect(ur).toContain(URDU['floor-lineview']!['refusal.NOT_QUALIFIED.message']!)
  })
})

describe('owr-s5-ov-c4-web (C45) — the container (pins)', () => {
  const container = read('./LineView.tsx')

  it('the sheet closes FIRST as the reassign goes again with the reason, under the same key; Cancel and Back send nothing', () => {
    expect(container).toContain('setStep({ ...shown, busy: true, problem: null, anyway: null })')
    expect(container).toContain('const done = await reassign(api, shown.row, workerId, reason, keyFor(`reassign:${shown.row.assignmentId}:${workerId}`), override)')
    expect(container).toContain("if (shown.kind === 'reassign' && shown.anyway) void sendReassign(shown.anyway.workerId, null, action.override)")
    expect(container).toContain("if (shown.kind === 'decide' || shown.kind === 'reassign') setStep({ ...shown, anyway: null })")
    expect(container).toContain('if (shown.anyway) return setStep({ ...shown, anyway: null })\n        return shown.chosen')
  })

  it('the 409 opens the sheet only once (never again on the try with the reason)', () => {
    expect(container).toContain('const warnings = override ? null : reassignAnywayOf(done.problem)')
  })
})
