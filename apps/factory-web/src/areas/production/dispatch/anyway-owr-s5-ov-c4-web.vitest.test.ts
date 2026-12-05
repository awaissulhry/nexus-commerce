import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createScopedTranslator, messagesFor } from '../../../lib/i18n/messages'
import { overrideOf, reasonReady, type OverrideWarning } from '../../../lib/window-shell/override'
import { dispatchAnywayWords, withPasses } from './anyway'
import { assignOperator, moveWork, reassignOperator, type MoveBody, type PickedOperator } from './api'
import { DISPATCH_BOARD as BOARD, NOT1 } from './fixtures'
import { assignHeld, checkPhrase, DISPATCH_NAMESPACE, dropHeldOf } from './model'

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C45, C49; main's yes of 2026-12-04, Q3) — the office dispatch board
 * (Production › Dispatch, SCR-138; design dp-assign, dp-move) on the override kit: Assign / Reassign of a person held by a missing skill alone
 * is sent (an authorisation stays held), a card dropped on a station of another work centre is sent ("covering another line"); the API's
 * 409 `override/NOT_QUALIFIED` / `override/WRONG_WORK_CENTRE` opens "Do it anyway…" in the board's words; its act closes the window first
 * and sends the SAME body under the SAME key with `override`. A warned person's reason is asked first, as before. Made-up data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const t = (locale: 'en' | 'it') => createScopedTranslator(locale, messagesFor(locale, [DISPATCH_NAMESPACE]), DISPATCH_NAMESPACE)
const words = (locale: 'en' | 'it', key: string) => CATALOGUE[locale][DISPATCH_NAMESPACE]![key]!

const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
const refused = (code: string) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: `refusal/${code}`, message: 'Refused.' }])

function office(answers: readonly unknown[]) {
  const writes: { path: string; body: unknown; key: string | undefined }[] = []
  let next = 0
  const request = async <T,>(_method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    writes.push({ path, body: options.body, key: options.idempotencyKey })
    const value = answers[next++]
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, writes }
}

const KEY = '0192f1a2-7b3c-7d4e-8f50-0000000c4901'
const MOVE: MoveBody = { date: '2026-12-04', workOrderOperationId: 'wop-1', from: 'card-1', to: { stationId: 'st-qc-01' } }
const MOVED = { moved: { key: 'card-1', bundleIds: [], whole: true, stationId: 'st-qc-01', lineId: 'line-2' }, warnings: [], undo: { ...MOVE, from: 'card-1', to: { stationId: 'st-sew-01' } } }
const ASSIGNED = { assignment: { id: 'asg-1' }, overridden: true }
const REASON = 'Covering line 2 this morning'

/** The window as a test sees it: what it was shown, and the answer it gives (the override, or null: Cancel). */
const windowThat = (answer: (warnings: OverrideWarning[]) => OverrideInput | null) => {
  const shown: OverrideWarning[][] = []
  return { shown, anyway: async (warnings: OverrideWarning[]) => (shown.push(warnings), answer(warnings)) }
}

describe('owr-s5-ov-c4-web (C49, C45) — what the board no longer holds itself', () => {
  it('a drop on a station of another work centre is sent (a draft stays held)', () => {
    expect(dropHeldOf(BOARD, NOT1, { laneId: BOARD.lines[1]!.stations[0]!.id, bucketId: 'day' })).toBeNull()
    expect(read('./model.ts')).not.toContain("phrase('held.workCentre'")
    expect(CATALOGUE.en[DISPATCH_NAMESPACE]!['held.workCentre']).toBeUndefined() // the hold's words left with it
  })

  it('Assign: a hold of a skill alone goes (its banner a warning); an authorisation stays held, as before', () => {
    const skill = { workerId: 'w-9', name: 'Ada Demo', level: null, trainee: false, onBreak: false, decision: 'HOLD', overridable: true } as PickedOperator
    const authorisation = { ...skill, overridable: false } as PickedOperator
    expect(assignHeld(skill, '', false)).toBeNull()
    expect(checkPhrase(skill)?.key).toBe('assign.check.notQualified')
    expect(assignHeld(authorisation, 'covering', false)?.key).toBe('assign.check.notAuthorised')
    expect(read('./view/DispatchDialogs.tsx')).toContain("tone={person?.decision === 'WARN' || (person?.decision === 'HOLD' && person.overridable) ? 'warning' : 'danger'}")
  })
})

describe('owr-s5-ov-c4-web (C45, C49) — the window\'s lines and its act', () => {
  it('the board\'s own words for the two codes (en, it); any other code keeps the API\'s', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(dispatchAnywayWords([{ code: 'WRONG_WORK_CENTRE', words: 'API (QC-01)' }, { code: 'NOT_QUALIFIED', words: 'API' }, { code: 'SOMETHING_NEW', words: 'The API says so.' }], t(locale))).toEqual([
        { code: 'WRONG_WORK_CENTRE', words: words(locale, 'refusal.WRONG_WORK_CENTRE') },
        { code: 'NOT_QUALIFIED', words: words(locale, 'refusal.NOT_QUALIFIED') },
        { code: 'SOMETHING_NEW', words: 'The API says so.' },
      ])
    }
  })

  it('the act\'s own words: "Move it" for a board move (en, it); Assign / Reassign / Move n bundles reused', () => {
    expect(words('en', 'anyway.move')).toBe('Move it')
    expect(words('it', 'anyway.move')).toBe('Spostalo')
    const page = read('./DispatchPage.tsx')
    expect(page).toContain("anyway: (warnings) => askAnyway(warnings, act ?? t('anyway.move'))")
    expect(page).toContain("const act = target.kind === 'reassign' ? t('assign.doReassign') : t('assign.do')")
    expect(page).toContain("t('move.do', { count: open.picked.length })")
  })
})

describe('owr-s5-ov-c4-web (C49) — a move again: the same body, the same key, with the reason', () => {
  it('TYPE the reason, THEN Move it: 409 WRONG_WORK_CENTRE → the window → { …body, override } under the SAME key', async () => {
    const desk = office([passable(['WRONG_WORK_CENTRE']), MOVED])
    const typed = '  Covering line 2 this morning  '
    expect(reasonReady(typed)).toBe(true)
    const window = windowThat((warnings) => overrideOf(warnings, typed))
    const answer = await withPasses((passes) => moveWork(desk.api, { ...MOVE, ...passes }, KEY), { reason: async () => null, anyway: window.anyway })
    expect(answer).toEqual(MOVED)
    expect(window.shown.map((warnings) => warnings.map((warning) => warning.code))).toEqual([['WRONG_WORK_CENTRE']])
    expect(desk.writes).toEqual([
      { path: '/production/dispatch/moves', body: MOVE, key: KEY },
      { path: '/production/dispatch/moves', body: { ...MOVE, override: { reason: REASON, codes: ['WRONG_WORK_CENTRE'] } }, key: KEY },
    ])
  })

  it('a warned person first (its reason, as before), then the kit: both go on the last try', async () => {
    const desk = office([refused('OVERRIDE_REASON_NEEDED'), passable(['NOT_QUALIFIED', 'WRONG_WORK_CENTRE']), MOVED])
    const answer = await withPasses((passes) => moveWork(desk.api, { ...MOVE, ...passes }, KEY), { reason: async () => 'Below level, I watch her', anyway: async (warnings) => overrideOf(warnings, REASON) })
    expect(answer).toEqual(MOVED)
    expect(desk.writes.map((write) => write.body)).toEqual([
      MOVE,
      { ...MOVE, overrideReason: 'Below level, I watch her' },
      { ...MOVE, overrideReason: 'Below level, I watch her', override: { reason: REASON, codes: ['NOT_QUALIFIED', 'WRONG_WORK_CENTRE'] } },
    ])
    expect(new Set(desk.writes.map((write) => write.key))).toEqual(new Set([KEY]))
  })

  it('Cancel: nothing more is sent (null: the card goes back)', async () => {
    const desk = office([passable(['WRONG_WORK_CENTRE'])])
    expect(await withPasses((passes) => moveWork(desk.api, { ...MOVE, ...passes }, KEY), { anyway: async () => null })).toBeNull()
    expect(desk.writes).toHaveLength(1)
  })

  it('an inactive station, an authorisation, a hard stop: no window, the refusal as before (thrown); the window opens once only', async () => {
    for (const error of [refused('STATION_INACTIVE'), refused('NOT_AUTHORISED'), new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'check/WRONG_WORK_CENTRE', message: 'x' }])]) {
      const window = windowThat(() => ({ reason: REASON, codes: ['X'] }))
      await expect(withPasses(() => Promise.reject(error), { anyway: window.anyway })).rejects.toBe(error)
      expect(window.shown).toHaveLength(0)
    }
    const again = passable(['WRONG_WORK_CENTRE'])
    const window = windowThat((warnings) => overrideOf(warnings, REASON))
    await expect(withPasses(() => Promise.reject(again), { anyway: window.anyway })).rejects.toBe(again)
    expect(window.shown).toHaveLength(1)
  })
})

describe('owr-s5-ov-c4-web (C45) — Assign / Reassign again with the reason', () => {
  it('Assign: 409 NOT_QUALIFIED → the window → the SAME body + override under the SAME key', async () => {
    const desk = office([passable(['NOT_QUALIFIED']), ASSIGNED])
    const body = { date: '2026-12-04', workerId: 'w-9', workOrderOperationId: 'wop-1', stationId: 'st-sew-01' }
    await withPasses((passes) => assignOperator(desk.api, { ...body, ...passes }, KEY), { anyway: async (warnings) => overrideOf(warnings, REASON) })
    expect(desk.writes).toEqual([
      { path: '/production/dispatch/assignments', body, key: KEY },
      { path: '/production/dispatch/assignments', body: { ...body, override: { reason: REASON, codes: ['NOT_QUALIFIED'] } }, key: KEY },
    ])
  })

  it('Reassign: the same, with its version', async () => {
    const desk = office([passable(['NOT_QUALIFIED']), ASSIGNED])
    await withPasses((passes) => reassignOperator(desk.api, { id: 'asg-1', version: 4 }, { workerId: 'w-9', ...passes }, KEY), { anyway: async (warnings) => overrideOf(warnings, REASON) })
    expect(desk.writes.map((write) => [write.path, write.body, write.key])).toEqual([
      ['/production/dispatch/assignments/asg-1/reassign', { version: 4, workerId: 'w-9' }, KEY],
      ['/production/dispatch/assignments/asg-1/reassign', { version: 4, workerId: 'w-9', override: { reason: REASON, codes: ['NOT_QUALIFIED'] } }, KEY],
    ])
  })
})

describe('owr-s5-ov-c4-web (C45, C49) — the page (pins)', () => {
  const page = read('./DispatchPage.tsx')

  it('every board move and the Assign dialog go through the ONE retry, under ONE key per act', () => {
    expect(page).toContain('return withPasses((passes) => moveWork(api, { ...body, ...passes }, key), { reason: () => askReason(label), anyway: (warnings) => askAnyway(warnings, act ?? t(\'anyway.move\')) })')
    expect(page.match(/const key = newIdempotencyKey\(\)/g)).toHaveLength(2)
    expect(page).toContain('{ anyway: (warnings) => askAnyway(warnings, act) },')
    // Cancel in the window keeps the Assign dialog as it was.
    expect(page).toContain('if (sent === null) return\n      setDialog(null)')
  })

  it('the window closes FIRST, then its answer lets the act go again; the window draws the board\'s words', () => {
    expect(page).toContain('    setAnyway(null)\n    anywayAnswer.current?.(override)')
    expect(page).toContain('setAnyway({ warnings: dispatchAnywayWords(warnings, t), act })')
    expect(read('./view/DispatchDialogs.tsx')).toContain('<DoItAnywayWindow open={Boolean(model.anyway)} onClose={() => actions?.onAnyway?.(null)} warnings={model.anyway?.warnings ?? []} act={{ words: model.anyway?.act ?? \'\', run: (override) => actions?.onAnyway?.(override) }} />')
  })
})
