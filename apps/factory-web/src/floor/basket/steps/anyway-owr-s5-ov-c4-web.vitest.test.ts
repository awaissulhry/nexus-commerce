import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { CATALOGUE, messagesFor, URDU } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { taskProblemOf, type TaskProblem } from '../../tasks/shared/task-api'
import { floorOverrideReason, FloorDoItAnyway } from '../../tasks/shared/view/FloorDoItAnyway'
import { moveBasketsOnline, type MoveBody } from '../api'
import { route } from '../fixtures'
import { packFirstWarningsOf, planOne, READY_KEY, stepRowsOf } from './model'

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C42; build/notes/owr-s5-ov-c4-web-design.md, main's yes of 2026-12-04)
 * — "Ready to ship anyway" in the phone's Steps window: a team leader (the read's can.route) online taps Ready to ship before the last
 * step is reported; the move goes online only; the API's 409 `override/PACK_FIRST` opens BASE's FloorDoItAnyway with the floor's own
 * "Pack it first" words; its act sends the SAME body under the SAME client id with `override`. A worker, or no network: "Pack it first"
 * as before. Made-up baskets and office.
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const NAMESPACES = ['floor', 'floor-basket', 'floor-tasks', 'reason-kit', 'ds-words']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const drawUrdu = (element: ReactElement) => renderToString(createElement(FloorWordsProvider, { locale: 'ur' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('ur', NAMESPACES) }, element)))
const fb = (locale: 'en' | 'it', key: string) => CATALOGUE[locale]['floor-basket']![key]!
const escaped = (words: string) => words.replace(/'/g, '&#x27;')

const KEY = '0192f1a2-7b3c-7d4e-8f50-0000000c4201'
const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
const problemOf = (outcome: { ok: true } | { ok: false; problem: TaskProblem }): TaskProblem => (outcome.ok ? { kind: 'unavailable' } : outcome.problem)

/** A made-up office: it records each write (path, body, key) and answers it in turn (an Error is thrown). */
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

// The basket at Quality (step 5 of 6): Packing is not reported yet.
const steps = route(4)
const rows = stepRowsOf(steps, 'en')
const ready = rows.find((row) => row.key === READY_KEY)!
const BODY: MoveBody = { bundleIds: ['bnd-0431'], toOperationId: null, kind: 'FORWARD' }

describe('owr-s5-ov-c4-web (C42) — who may send Ready to ship before the last report', () => {
  it('a reader who may pass it (can.route, online): the move goes, marked `packFirst` (online only)', () => {
    expect(planOne(steps, rows, ready, { leader: true, passPackFirst: true })).toEqual({ kind: 'go', move: { kind: 'FORWARD', toOperationId: null }, packFirst: true })
  })

  it('no right, or no network: "Pack it first" as before (no window, nothing sent)', () => {
    expect(planOne(steps, rows, ready, { leader: true, passPackFirst: false })).toEqual({ kind: 'refused', why: 'packFirst' })
    expect(planOne(steps, rows, ready, { leader: false })).toEqual({ kind: 'refused', why: 'packFirst' })
  })

  it('the last step reported (a redo after Packing): an ordinary move — no `packFirst`, online first as before', () => {
    const redo = route(4).map((step, index) => (index === 5 ? { ...step, state: 'DONE' as const } : step))
    const redoRows = stepRowsOf(redo, 'en')
    expect(planOne(redo, redoRows, redoRows.find((row) => row.key === READY_KEY)!, { leader: true, passPackFirst: true })).toEqual({ kind: 'go', move: { kind: 'FORWARD', toOperationId: null } })
  })

  it('the container sets it from the read\'s own right and the network', () => {
    expect(read('./StepsWindow.tsx')).toContain('const plan = planOne(one.route.steps, rows, row, { leader, why, passPackFirst: one.can.route && online })')
  })
})

describe('owr-s5-ov-c4-web (C42) — which answer opens the window', () => {
  it('409 override/COUNT_WAITS: the team leader reads that a new count waits for their yes or no', () => {
    expect(packFirstWarningsOf(taskProblemOf(passable(['COUNT_WAITS'])), (key) => fb('en', key))).toEqual([{ code: 'COUNT_WAITS', words: fb('en', 'steps.countWaits') }])
    expect(fb('it', 'steps.countWaits')).toContain('sì o no')
  })

  it('409 override/PACK_FIRST: one line in the floor\'s own words ("Pack it first"), never the API\'s English', () => {
    const say = (key: string) => fb('en', key)
    expect(packFirstWarningsOf(taskProblemOf(passable(['PACK_FIRST'])), say)).toEqual([{ code: 'PACK_FIRST', words: fb('en', 'steps.packFirst') }])
    expect(packFirstWarningsOf(taskProblemOf(passable(['PACK_FIRST'])), (key) => fb('it', key))).toEqual([{ code: 'PACK_FIRST', words: fb('it', 'steps.packFirst') }])
  })

  it('a hard stop, a refusal, another code, a mix, a 403 or the network: no window (today\'s words)', () => {
    const say = (key: string) => fb('en', key)
    const hard = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'check/PACK_FIRST', message: 'x' }])
    const refused = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/LAST_STAYS', message: 'x' }])
    const forbidden = new ApiError('forbidden', 403, 'forbidden', 'Moving a basket back is the team leader’s.', null, [])
    for (const error of [hard, refused, passable(['SOMETHING_NEW']), passable(['PACK_FIRST', 'SOMETHING_NEW']), forbidden]) expect(packFirstWarningsOf(taskProblemOf(error), say)).toBeNull()
    for (const problem of [{ kind: 'offline' }, { kind: 'unavailable' }, { kind: 'conflict', message: null }] as const) expect(packFirstWarningsOf(problem, say)).toBeNull()
  })
})

describe('owr-s5-ov-c4-web (C42) — the same move again: the same body, the same client id, with the reason', () => {
  it('TYPE "Other" words, THEN Ready to ship anyway: 409 → { …body, override } under the SAME id', async () => {
    const tl = office([passable(['PACK_FIRST']), { groupId: 'grp-1', moved: 1, stay: 0, stayWords: [] }])
    const first = await moveBasketsOnline(tl.api, BODY, KEY)
    const warnings = packFirstWarningsOf(problemOf(first), (key) => fb('en', key))!
    expect(warnings.map((warning) => warning.code)).toEqual(['PACK_FIRST'])
    // The leader types the words of "Other" first, then presses the window's act: the words typed are the reason sent.
    const typed = '  The customer collects it today, packed by hand  '
    const reason = floorOverrideReason('OTHER', typed)
    expect(reason).toBe('Other (say why): The customer collects it today, packed by hand')
    const second = await moveBasketsOnline(tl.api, BODY, KEY, { reason: reason!, codes: warnings.map((warning) => warning.code) })
    expect(second).toEqual({ ok: true, value: { groupId: 'grp-1', moved: 1, stay: 0, stayWords: [] } })
    expect(tl.writes.map((write) => [write.path, write.body, write.key])).toEqual([
      ['/production/baskets/move', { ...BODY, clientEventId: KEY }, KEY],
      ['/production/baskets/move', { ...BODY, clientEventId: KEY, override: { reason: 'Other (say why): The customer collects it today, packed by hand', codes: ['PACK_FIRST'] } }, KEY],
    ])
  })

  it('a tile is a reason at once (two taps: the tile, the act)', async () => {
    const tl = office([{ groupId: 'grp-2', moved: 1, stay: 0, stayWords: [] }])
    await moveBasketsOnline(tl.api, BODY, KEY, { reason: floorOverrideReason('COUNTED_AGAIN', '')!, codes: ['PACK_FIRST'] })
    expect(tl.writes[0]!.body).toEqual({ ...BODY, clientEventId: KEY, override: { reason: 'Counted again: the pieces are here', codes: ['PACK_FIRST'] } })
  })
})

describe('owr-s5-ov-c4-web (C42) — the window', () => {
  const act = (words: string) => ({ words, run: () => undefined })
  const lines = [{ code: 'PACK_FIRST', words: fb('en', 'steps.packFirst') }]

  it('in English, Italian and Urdu: the floor\'s Pack it first line, the tiles, "Ready to ship anyway" (held until a reason), Cancel', () => {
    const html = draw(createElement(FloorDoItAnyway, { open: true, onClose: () => undefined, warnings: lines, act: act(fb('en', 'anyway.act.readyToShip')) }))
    expect(html).toContain('data-window="open"')
    expect(fb('en', 'anyway.act.readyToShip')).toBe('Ready to ship anyway')
    expect(html).toContain('Ready to ship anyway')
    expect(html).toContain(fb('en', 'steps.packFirst'))
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.pickFirst']!)
    expect(html).toContain(CATALOGUE.en['floor-tasks']!['override.cancel']!)
    const italian = draw(createElement(FloorDoItAnyway, { open: true, onClose: () => undefined, warnings: [{ code: 'PACK_FIRST', words: fb('it', 'steps.packFirst') }], act: act(fb('it', 'anyway.act.readyToShip')) }), 'it')
    expect(italian).toContain(escaped(fb('it', 'anyway.act.readyToShip')))
    expect(italian).toContain(escaped(fb('it', 'steps.packFirst')))
    expect(URDU['floor-basket']!['anyway.act.readyToShip']).toBeTruthy()
    const ur = drawUrdu(createElement(FloorDoItAnyway, { open: true, onClose: () => undefined, warnings: [{ code: 'PACK_FIRST', words: URDU['floor-basket']!['steps.packFirst']! }], act: act(URDU['floor-basket']!['anyway.act.readyToShip']!) }))
    expect(ur).toContain(URDU['floor-basket']!['anyway.act.readyToShip']!)
  })

  it('closed: nothing drawn', () => {
    expect(draw(createElement(FloorDoItAnyway, { open: false, onClose: () => undefined, warnings: lines, act: act('x') }))).not.toContain('data-window="open"')
  })
})

describe('owr-s5-ov-c4-web (C42) — the container (pins)', () => {
  const container = read('./StepsWindow.tsx')

  it('the window takes the Steps window\'s place (never a sheet over a sheet); Cancel only closes it (nothing sent)', () => {
    expect(container).toContain('open: open && anyway === null,')
    expect(container).toContain('open={open && anyway !== null}')
    expect(container).toContain('onClose={() => setAnyway(null)}')
    expect(container.match(/moveBasketsOnline\(/g)).toHaveLength(2) // the first try, and the window's act — nothing else sends
  })

  it('the first try is online only, under a client id made here; the act sends the SAME body and id with the reason, the window closes first', () => {
    expect(container).toContain('const answer = await moveBasketsOnline(api, body, clientEventId)')
    expect(container).toContain('setAnyway({ body, clientEventId, note, row, from: from ?? null, warnings })')
    const send = container.slice(container.indexOf('  const sendAnyway = async'), container.indexOf('  const moveMany ='))
    expect(send).toContain('const answer = await moveBasketsOnline(api, held.body, held.clientEventId, override)')
    expect(send.indexOf('setAnyway(null)', send.indexOf('moveBasketsOnline'))).toBeLessThan(send.indexOf('movedOnline('))
    expect(send).toContain("return setSaid(tb('dock.needsNetwork'))") // no network: never queued
  })

  it('Change all (many baskets) never passes it: a group the API answers with Pack it first stays, counted, as the API\'s stay before', () => {
    const many = container.slice(container.indexOf('  const moveMany ='), container.indexOf('  const routeTarget ='))
    expect(many).toContain('if (packFirstWarningsOf(sent.answer.problem, tb)) {\n            stay += group.bundleIds.length\n            continue\n          }')
    expect(many).not.toContain('moveBasketsOnline')
  })

  it('done, it ends as a move does: My record (the queue\'s own kind), the Undo bar, read again, close', () => {
    const done = container.slice(container.indexOf('  const movedOnline ='), container.indexOf('  const sendAnyway = async'))
    expect(done).toContain("queue.remember?.('production.baskets.move', sent.body, sent.clientEventId, movedNoteOf({ ok: true, value: answer }, sent.note))")
    expect(done).toContain('putUndoOne(sent.row, sent.from, answer.groupId, null)')
    expect(done).toContain('onChanged()\n    onClose()')
  })
})
