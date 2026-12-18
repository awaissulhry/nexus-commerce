import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { giveBasketRequest, giveOrderRequest, takeBackOrderRequest, widerOverride } from '../../lib/team-hand/requests'
import { sendHand } from '../basket/api'
import { problemWordsOf } from '../basket/refusal'
import { taskProblemOf, type TaskProblem } from '../tasks/shared/task-api'
import { floorOverrideReason, FloorDoItAnyway } from '../tasks/shared/view/FloorDoItAnyway'
import { giveWarningsOf, newWarningsOf } from './give'

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C45; P/fsteps.js:149-151 ftoModal, P/fplus.js:168 fgive; main's yes of
 * 2026-12-04) — Give to… on the phone: a give the API holds because the person lacks a skill (409 `override/NOT_QUALIFIED`) opens BASE's
 * FloorDoItAnyway in the window's place; "Give it to ‹name›" sends the SAME give again with `override`. An authorisation stays the refusal.
 * Made-up people and office.
 */

vi.mock('../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const NAMESPACES = ['floor', 'floor-basket', 'floor-tasks', 'reason-kit', 'ds-words']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const drawUrdu = (element: ReactElement) => renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', NAMESPACES) }, element)))
const fb = (locale: 'en' | 'it', key: string) => CATALOGUE[locale]['floor-basket']![key]!
const escaped = (words: string) => words.replace(/'/g, '&#x27;')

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

describe('owr-s5-ov-c4-web (C45) — which answer opens the window', () => {
  it('409 override/NOT_QUALIFIED: one line in the floor\'s own words (en / it / ur), never the API\'s English', () => {
    expect(giveWarningsOf(taskProblemOf(passable(['NOT_QUALIFIED'])), (key) => fb('en', key))).toEqual([{ code: 'NOT_QUALIFIED', words: 'This person is not set up for this step yet.' }])
    expect(giveWarningsOf(taskProblemOf(passable(['NOT_QUALIFIED'])), (key) => fb('it', key))).toEqual([{ code: 'NOT_QUALIFIED', words: fb('it', 'anyway.NOT_QUALIFIED') }])
    expect(URDU['floor-basket']!['anyway.NOT_QUALIFIED']).toBeTruthy()
  })

  it('an authorisation (refusal/NOT_AUTHORISED), a hard stop, another code, a mix, a 403: no window (today\'s refusal words)', () => {
    const say = (key: string) => fb('en', key)
    const refused = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/NOT_AUTHORISED', message: 'x' }])
    const hard = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'check/NOT_QUALIFIED', message: 'x' }])
    const forbidden = new ApiError('forbidden', 403, 'forbidden', 'x', null, [])
    for (const error of [refused, hard, passable(['WRONG_WORK_CENTRE']), passable(['NOT_QUALIFIED', 'WRONG_WORK_CENTRE']), forbidden]) expect(giveWarningsOf(taskProblemOf(error), say)).toBeNull()
    expect(giveWarningsOf({ kind: 'offline' }, say)).toBeNull()
  })
})

describe('owr-s5-ov-c4-web (C45) — the same give again, with the reason', () => {
  it('TYPE "Other" words, THEN Give it to Petra: the first give, then the SAME body + override with the typed words', async () => {
    const tl = office([passable(['NOT_QUALIFIED']), GIVEN])
    const first = await sendHand(tl.api, giveBasketRequest('wrk-petra', ['bnd-0431']))
    const warnings = giveWarningsOf(problemOf(first), (key) => fb('en', key))!
    const typed = '  She covers cutting this morning, I watch her  '
    const reason = floorOverrideReason('OTHER', typed)!
    expect(reason).toBe('Other (say why): She covers cutting this morning, I watch her')
    const second = await sendHand(tl.api, giveBasketRequest('wrk-petra', ['bnd-0431'], { reason, codes: warnings.map((warning) => warning.code) }))
    expect(second).toEqual({ ok: true, value: GIVEN })
    expect(tl.writes).toEqual([
      { path: '/production/dispatch/assignments', body: { workerId: 'wrk-petra', bundleIds: ['bnd-0431'] } },
      { path: '/production/dispatch/assignments', body: { workerId: 'wrk-petra', bundleIds: ['bnd-0431'], override: { reason: 'Other (say why): She covers cutting this morning, I watch her', codes: ['NOT_QUALIFIED'] } } },
    ])
  })

  it('a tile is a reason at once: "Helping another line"', async () => {
    const tl = office([GIVEN])
    await sendHand(tl.api, giveBasketRequest('wrk-petra', ['bnd-0431'], { reason: floorOverrideReason('COVERING_LINE', '')!, codes: ['NOT_QUALIFIED'] }))
    expect(tl.writes[0]!.body).toEqual({ workerId: 'wrk-petra', bundleIds: ['bnd-0431'], override: { reason: 'Helping another line', codes: ['NOT_QUALIFIED'] } })
  })

  it('S5 N25: someone works on it, another team\'s basket or person — each in the floor\'s words; a restricted order stays a refusal', () => {
    const codes = ['TAKE_OVER_RUNNING', 'BASKET_OTHER_TEAM', 'PERSON_OTHER_TEAM']
    expect(giveWarningsOf(taskProblemOf(passable(codes)), (key) => fb('en', key))!.map((warning) => warning.words)).toEqual(codes.map((code) => fb('en', `anyway.${code}`)))
    const restricted = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/RESTRICTED_OTHER_TEAM', message: 'x' }])
    expect(giveWarningsOf(taskProblemOf(restricted), (key) => fb('en', key))).toBeNull()
  })

  it('S5 N25: a whole order asks its warnings step by step — only the new ones, the codes grow; the same one twice opens no window', async () => {
    const DONE = { groupId: 'grp-1', gives: [{ bundleIds: ['b-1', 'b-2'] }], ready: [], already: [] }
    const tl = office([passable(['NOT_QUALIFIED']), passable(['NOT_QUALIFIED', 'TAKE_OVER_RUNNING']), DONE])
    const say = (key: string) => fb('en', key)
    const first = newWarningsOf(giveWarningsOf(problemOf(await sendHand(tl.api, giveOrderRequest('so-1', 'wrk-petra'))), say)!, [])
    const passed = widerOverride(null, first.map((one) => one.code), 'Helping another line')
    const second = newWarningsOf(giveWarningsOf(problemOf(await sendHand(tl.api, giveOrderRequest('so-1', 'wrk-petra', passed))), say)!, passed.codes)
    expect(second.map((one) => one.code)).toEqual(['TAKE_OVER_RUNNING'])
    const answer = await sendHand(tl.api, giveOrderRequest('so-1', 'wrk-petra', widerOverride(passed, second.map((one) => one.code), passed.reason)))
    // S5 end check: an answer that names no basket left out reads as none left out.
    expect(answer).toEqual({ ok: true, value: { ...DONE, doneHere: [] } })
    expect(tl.writes[2]).toEqual({ path: '/production/dispatch/orders/so-1/give', body: { workerId: 'wrk-petra', override: { reason: 'Helping another line', codes: ['NOT_QUALIFIED', 'TAKE_OVER_RUNNING'] } } })
    expect(newWarningsOf([{ code: 'NOT_QUALIFIED', words: 'x' }], ['NOT_QUALIFIED'])).toEqual([])
  })
})

describe('S5 N25 — the two refusals of a whole order', () => {
  const refused = (code: string) => new ApiError('conflict', 409, 'conflict', 'English words', null, [{ path: `refusal/${code}`, message: 'English words' }])
  const inWords = (locale: 'en' | 'it' | 'ur') => createTranslator(locale === 'ur' ? 'en' : locale, messagesFor(locale, ['floor-basket'])['floor-basket']!)

  it('no team to lead (give), a whole step shared with another order (take back): no window, the floor\'s own words in en / it / ur', async () => {
    const noTeam = problemOf(await sendHand(office([refused('NO_TEAM')]).api, giveOrderRequest('so-1', 'wrk-petra')))
    const shared = problemOf(await sendHand(office([refused('WHOLE_STEP_SHARED')]).api, takeBackOrderRequest('so-1', 'wrk-petra')))
    expect(giveWarningsOf(noTeam, inWords('en'))).toBeNull()
    expect(giveWarningsOf(shared, inWords('en'))).toBeNull()
    expect(problemWordsOf(noTeam, inWords('en'))).toBe('You lead no team here. Ask the office to set it.')
    expect(problemWordsOf(shared, inWords('en'))).toBe('This person was given a whole step that also holds another order. Take that one back by itself.')
    for (const problem of [noTeam, shared]) {
      const said = (['en', 'it', 'ur'] as const).map((locale) => problemWordsOf(problem, inWords(locale)))
      expect(new Set(said).size).toBe(3)
      for (const words of said) expect(words).not.toMatch(/English words|refused\./)
    }
  })

  it('a whole order taken back in part: the answer names the gives that stay', async () => {
    const answer = await sendHand(office([{ groupId: 'grp-2', takenBack: ['b-1'], removed: ['asg-7'], left: ['asg-9'] }]).api, takeBackOrderRequest('so-1', 'wrk-petra'))
    expect(answer).toMatchObject({ ok: true, value: { takenBack: ['b-1'], left: ['asg-9'] } })
  })
})

describe('owr-s5-ov-c4-web (C45) — the window', () => {
  it('"Give it to ‹name›" in English, Italian and Urdu, held until a reason; Cancel', () => {
    const act = (words: string) => ({ words, run: () => undefined })
    const html = draw(createElement(FloorDoItAnyway, { open: true, onClose: () => undefined, warnings: [{ code: 'NOT_QUALIFIED', words: fb('en', 'anyway.NOT_QUALIFIED') }], act: act('Give it to Petra') }))
    expect(fb('en', 'anyway.act.give')).toBe('Give it to {name}')
    expect(html).toContain('Give it to Petra')
    expect(html).toContain('This person is not set up for this step yet.')
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.pickFirst']!)
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.cancel']!)
    const italian = draw(createElement(FloorDoItAnyway, { open: true, onClose: () => undefined, warnings: [{ code: 'NOT_QUALIFIED', words: fb('it', 'anyway.NOT_QUALIFIED') }], act: act(fb('it', 'anyway.act.give').replace('{name}', 'Petra')) }), 'it')
    expect(italian).toContain(escaped(fb('it', 'anyway.NOT_QUALIFIED')))
    expect(italian).toContain('Dallo a Petra')
    const ur = drawUrdu(createElement(FloorDoItAnyway, { open: true, onClose: () => undefined, warnings: [{ code: 'NOT_QUALIFIED', words: URDU['floor-basket']!['anyway.NOT_QUALIFIED']! }], act: act(URDU['floor-basket']!['anyway.act.give']!.replace('{name}', 'Petra')) }))
    expect(ur).toContain(URDU['floor-basket']!['anyway.NOT_QUALIFIED']!)
  })
})

describe('owr-s5-ov-c4-web (C45) — the container (pins)', () => {
  const container = read('./GiveWindow.tsx')

  it('the window takes Give to…\'s place; Cancel only closes it; the act is the only give with an override', () => {
    expect(container).toContain('open: open && anyway === null,')
    expect(container).toContain('open={open && anyway !== null}')
    expect(container).toContain('onClose={() => setAnyway(null)}')
    // S5 N25 (pins moved): one way for a basket and a whole order; the window asks only what it did not ask yet, and keeps what it passed.
    expect(container).toContain('const warnings = newWarningsOf(giveWarningsOf(failed, tb) ?? [], override?.codes ?? [])')
    expect(container.match(/giveBasketRequest\(give\.personKey, \[give\.bundleId\], override\)/g)).toHaveLength(1)
    expect(container.match(/giveOrderRequest\(give\.salesOrderId, give\.personKey, override\)/g)).toHaveLength(1)
    expect(container).toContain('widerOverride(anyway.passed, override.codes, override.reason)')
  })

  it('S5 N25: the Undo gives it back to who had it, also to a person who took it themselves; it never pauses who started it since', () => {
    expect(container).toContain('const backTo = answer.value.backTo ?? (holder && holder.key !== person.key ? holder.key : null)')
    expect(container).toContain('.filter((one) => one !== TAKE_OVER_RUNNING)')
  })

  it('the act: online only, the window closes before the give ends as every give does (My record, Undo bar, read again, close)', () => {
    const send = container.slice(container.indexOf('  const send = async'), container.indexOf('  /** The give went through'))
    expect(send).toContain("return setSaid(tb('dock.needsNetwork'))")
    expect(send.lastIndexOf('setAnyway(null)')).toBeLessThan(send.indexOf('afterGive('))
    const given = container.slice(container.indexOf('  const afterGive = '), container.indexOf('  const afterOrder = '))
    expect(given).toContain('addSent(sentEntryOf(FLOOR_GIVE_KIND')
    expect(given).toContain("kind: 'give',")
    expect(given).toContain('onChanged()\n    onClose()')
  })
})
