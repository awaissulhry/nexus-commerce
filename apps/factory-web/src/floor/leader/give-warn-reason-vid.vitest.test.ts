import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { CATALOGUE, URDU } from '../../lib/i18n/messages'
import { giveBasketRequest, giveOrderRequest, giveStepRequest, reassignRequest, SKILL_WARN, takeBackRequest, widerOverride } from '../../lib/team-hand/requests'
import { handSkillWarnOf, handWarningWords } from '../../areas/production/hand/model'
import { sendHand } from '../basket/api'
import { taskProblemOf, type TaskProblem } from '../tasks/shared/task-api'
import { floorOverrideReason } from '../tasks/shared/view/FloorDoItAnyway'
import { giveWarningsOf, newWarningsOf } from './give'

/**
 * Video build PR-11 (fault 1, found while scripting the floor videos at 3231b090ce) — a team leader's give to a person WITHOUT the skill at
 * a site whose skills rule is "warn" (the default) sent no reason, the API answered 409 `refusal/OVERRIDE_REASON_NEEDED` (people/skills/
 * check.ts assertAssignable: a WARN assigns only with `overrideReason`, kept on the row with who decided; the office's dispatch board asks it
 * in its Assign dialog), and the phone said the refusal with no way on: a dead end. Only the "hold" rule (409 `override/NOT_QUALIFIED`)
 * opened "Do it anyway". Now the warn opens the same window in the floor's own words and the same give goes again with the window's reason
 * as the API takes a warn's (`overrideReason`). The office's hand acts (basket window, Teams person window) had the same dead end on the
 * same requests. Made-up people.
 */

const fb = (locale: 'en' | 'it', key: string) => CATALOGUE[locale]['floor-basket']![key]!
const say = (key: string) => fb('en', key)

const WARN_WORDS = 'Petra Printer has no skill for Cutting. Give the reason to assign anyway.'
const warned = () => new ApiError('conflict', 409, 'conflict', WARN_WORDS, null, [{ path: 'refusal/OVERRIDE_REASON_NEEDED', message: WARN_WORDS }])
const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
const problemOf = (outcome: { ok: true } | { ok: false; problem: TaskProblem }): TaskProblem => (outcome.ok ? { kind: 'unavailable' } : outcome.problem)

function office(answers: readonly unknown[]) {
  const writes: { path: string; body: Record<string, unknown> }[] = []
  let next = 0
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    writes.push({ path, body: options.body as Record<string, unknown> })
    const value = answers[next++]
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, writes }
}

const GIVEN = { assignment: { id: 'asg-7', version: 1, workerId: 'wrk-petra' } }

describe('PR-11 — the phone: a give under the skills rule "warn" opens "Do it anyway", as the hold does', () => {
  it('409 refusal/OVERRIDE_REASON_NEEDED: one line in the floor\'s own words (en / it / ur), never the API\'s English', () => {
    expect(SKILL_WARN).toBe('OVERRIDE_REASON_NEEDED')
    expect(giveWarningsOf(taskProblemOf(warned()), say)).toEqual([{ code: SKILL_WARN, words: 'This person is not set up for this step yet.' }])
    expect(giveWarningsOf(taskProblemOf(warned()), (key) => fb('it', key))).toEqual([{ code: SKILL_WARN, words: fb('it', 'anyway.NOT_QUALIFIED') }])
    expect(giveWarningsOf(taskProblemOf(warned()), (key) => URDU['floor-basket']![key]!)).toEqual([{ code: SKILL_WARN, words: URDU['floor-basket']!['anyway.NOT_QUALIFIED']! }])
  })

  it('the hold stays as it was; an authorisation, a warn beside another refusal, a 403: no window (today\'s refusal words)', () => {
    expect(giveWarningsOf(taskProblemOf(passable(['NOT_QUALIFIED'])), say)).toEqual([{ code: 'NOT_QUALIFIED', words: say('anyway.NOT_QUALIFIED') }])
    const authorisation = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/NOT_AUTHORISED', message: 'x' }])
    const mixed = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/OVERRIDE_REASON_NEEDED', message: 'x' }, { path: 'refusal/NOT_AUTHORISED', message: 'x' }])
    const forbidden = new ApiError('forbidden', 403, 'forbidden', 'x', null, [{ path: 'refusal/OVERRIDE_REASON_NEEDED', message: 'x' }])
    for (const error of [authorisation, mixed, forbidden]) expect(giveWarningsOf(taskProblemOf(error), say)).toBeNull()
  })

  it('the same give again carries the window\'s reason as the API takes a warn\'s: overrideReason, no kit override when nothing else was passed', async () => {
    const tl = office([warned(), GIVEN])
    const first = await sendHand(tl.api, giveBasketRequest('wrk-petra', ['bnd-0431']))
    const warnings = giveWarningsOf(problemOf(first), say)!
    const reason = floorOverrideReason('COVERING_LINE', '')!
    const second = await sendHand(tl.api, giveBasketRequest('wrk-petra', ['bnd-0431'], widerOverride(null, warnings.map((one) => one.code), reason)))
    expect(second).toEqual({ ok: true, value: GIVEN })
    expect(tl.writes).toEqual([
      { path: '/production/dispatch/assignments', body: { workerId: 'wrk-petra', bundleIds: ['bnd-0431'] } },
      { path: '/production/dispatch/assignments', body: { workerId: 'wrk-petra', bundleIds: ['bnd-0431'], overrideReason: 'Helping another line' } },
    ])
  })

  it('a whole order: the warn first, then someone\'s running work — the reason stays, the codes grow; the last try sends both', async () => {
    const DONE = { groupId: 'grp-1', gives: [{ bundleIds: ['b-1', 'b-2'] }], ready: [], already: [] }
    const tl = office([warned(), passable(['TAKE_OVER_RUNNING']), DONE])
    const first = newWarningsOf(giveWarningsOf(problemOf(await sendHand(tl.api, giveOrderRequest('so-1', 'wrk-petra'))), say)!, [])
    const passed = widerOverride(null, first.map((one) => one.code), 'Helping another line')
    const second = newWarningsOf(giveWarningsOf(problemOf(await sendHand(tl.api, giveOrderRequest('so-1', 'wrk-petra', passed))), say)!, passed.codes)
    expect(second.map((one) => one.code)).toEqual(['TAKE_OVER_RUNNING'])
    await sendHand(tl.api, giveOrderRequest('so-1', 'wrk-petra', widerOverride(passed, second.map((one) => one.code), passed.reason)))
    expect(tl.writes.map((write) => write.body)).toEqual([
      { workerId: 'wrk-petra' },
      { workerId: 'wrk-petra', overrideReason: 'Helping another line' },
      { workerId: 'wrk-petra', overrideReason: 'Helping another line', override: { reason: 'Helping another line', codes: ['TAKE_OVER_RUNNING'] } },
    ])
  })

  it('the Undo of such a give (back to who had it) carries the same reason, as a hold\'s Undo carries its code; a take back sends none', () => {
    const passed = { reason: 'Helping another line', codes: [SKILL_WARN, 'NOT_QUALIFIED'] }
    expect(reassignRequest({ id: 'asg-7', version: 2 }, 'wrk-omar', passed).body).toEqual({ version: 2, workerId: 'wrk-omar', overrideReason: 'Helping another line', override: { reason: 'Helping another line', codes: ['NOT_QUALIFIED'] } })
    expect(giveStepRequest('wrk-omar', 'woo-1', { reason: 'Helping another line', codes: [SKILL_WARN] }).body).toEqual({ workerId: 'wrk-omar', workOrderOperationId: 'woo-1', overrideReason: 'Helping another line' })
    // The take back checks no skill and takes no overrideReason (its contract is strict): the kit's override only, as before.
    expect(takeBackRequest({ assignmentId: 'asg-7', version: 2, bundleIds: null }, { reason: 'Helping another line', codes: ['BASKET_OTHER_TEAM'] }).body).toEqual({ version: 2, override: { reason: 'Helping another line', codes: ['BASKET_OTHER_TEAM'] } })
  })
})

describe('PR-11 — the office\'s hand acts (basket window, Teams person window): the same warn, the same way on', () => {
  const t = (locale: 'en' | 'it') => (key: string) => CATALOGUE[locale]['production-hand']![key]!

  it('the warn is a warning of "Do it anyway…" in the office\'s own words (en / it); a refusal of another kind is not', () => {
    expect(handSkillWarnOf(warned())).toEqual([{ code: SKILL_WARN, words: WARN_WORDS }])
    expect(handWarningWords(handSkillWarnOf(warned())!, t('en'))).toEqual([{ code: SKILL_WARN, words: 'This person is not set up for this step yet.' }])
    expect(handWarningWords(handSkillWarnOf(warned())!, t('it'))).toEqual([{ code: SKILL_WARN, words: t('it')('anyway.NOT_QUALIFIED') }])
    const authorisation = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/NOT_AUTHORISED', message: 'x' }])
    for (const error of [authorisation, passable(['NOT_QUALIFIED']), new Error('x')]) expect(handSkillWarnOf(error)).toBeNull()
  })

  it('the engine asks the warn as it asks the kit\'s warnings (pin)', () => {
    const engine = readFileSync(new URL('../../areas/production/hand/use-hand-acts.tsx', import.meta.url), 'utf8')
    expect(engine).toContain('askedNow(overrideWarningsOf(error) ?? handSkillWarnOf(error) ?? [], before.passed?.codes ?? [])')
  })
})
