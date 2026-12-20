import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { SKILL_WARN, type HandRequest } from '../../../lib/team-hand/requests'
import { HAND_NS, sendUndo, undoAgain, undoOfGive, undoOfTakeBack, type HandUndo } from '../../../areas/production/hand/model'
import { runGiveUndo, runTakeBackUndo } from './hand'
import { UndoStore, type GiveEntry, type TakeBackEntry } from './store'
import { UndoBar, undoAnywayOf, type UndoBarModel } from './view/UndoBar'

/**
 * Video build PR-12 (left open by PR-11) — the Undo of a TAKE BACK gives the baskets back to the person; the Undo of a give over a give
 * gives it back to who had it. Both are gives, and a give checks the person's skills: under the skills rule "hold" (409
 * `override/NOT_QUALIFIED`) and "warn" (409 `refusal/OVERRIDE_REASON_NEEDED`) the Undo of a basket taken back from a person without the
 * skill said "Somebody moved this basket after you" (the phone) or "Somebody changed it after you" (the office) — a dead end. Now both ask
 * "Do it anyway" as the give does (the same window, the same words) and send the same give again with the reason, as the API takes it
 * (the warn's as `overrideReason`, the hold's in `override`). Made-up people.
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const WARN_WORDS = 'Petra Printer has no skill for Cutting. Give the reason to assign anyway.'
const warned = () => new ApiError('conflict', 409, 'conflict', WARN_WORDS, null, [{ path: 'refusal/OVERRIDE_REASON_NEEDED', message: WARN_WORDS }])
const held = (...codes: string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
const refusal = (code: string) => new ApiError('conflict', 409, 'conflict', 'English words', null, [{ path: `refusal/${code}`, message: 'English words' }])
const ROW = { assignment: { id: 'as-9', version: 1, workerId: 'w-petra' }, backTo: null }

/** A fake office: each write answers by the call's number; what was sent is kept. */
function office(answer: (call: number) => unknown) {
  const calls: { path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    calls.push({ path, body: options.body as Record<string, unknown>, key: options.idempotencyKey })
    const out = answer(calls.length)
    if (out instanceof Error) throw out
    return (options.schema ? options.schema.parse(out) : out) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, calls }
}

const BACK: TakeBackEntry = { kind: 'takeBack', code: 'B-0431', count: 1, from: 'Petra Printer', workerId: 'w-petra', bundleIds: ['bnd-0431'] }
const REASON = 'Helping another line'

describe('PR-12 — the phone: the Undo of a take back to a person without the skill asks "Do it anyway"', () => {
  it('the rule "warn": no more "Somebody moved this basket after you" — the bar asks the warn; the same give goes again with the reason as overrideReason', async () => {
    const tl = office((call) => (call === 1 ? warned() : ROW))
    expect(await runTakeBackUndo(tl.api, { ...BACK, actKey: 'key-00010' })).toEqual({ kind: 'asks', codes: [SKILL_WARN], left: { bundleIds: ['bnd-0431'], wholeSteps: [] }, went: 0 })
    const store = new UndoStore()
    store.put('w-tl', BACK)
    store.ask({ kind: 'asks', codes: [SKILL_WARN], left: { bundleIds: ['bnd-0431'], wholeSteps: [] }, went: 0 })
    expect(store.getSnapshot().asks).toEqual([SKILL_WARN])
    store.pass({ reason: REASON, codes: [SKILL_WARN] })
    const entry = store.getSnapshot().entry as TakeBackEntry & { actKey: string }
    expect(await runTakeBackUndo(tl.api, { ...entry, actKey: 'key-00010' })).toBe('undone')
    expect(tl.calls.map((call) => call.body)).toEqual([
      { workerId: 'w-petra', bundleIds: ['bnd-0431'] },
      { workerId: 'w-petra', bundleIds: ['bnd-0431'], overrideReason: REASON },
    ])
    // the refused give wrote nothing: the same key carries the give with its reason
    expect(tl.calls.map((call) => call.key)).toEqual(['key-00010.bnd-0431', 'key-00010.bnd-0431'])
    store.finish('undone')
    expect(store.getSnapshot()).toMatchObject({ entry: null, asks: null })
  })

  it('the rule "hold": the bar asks NOT_QUALIFIED; the give goes again with the kit\'s override, as the give\'s own "Do it anyway"', async () => {
    const tl = office((call) => (call === 1 ? held('NOT_QUALIFIED') : ROW))
    expect(await runTakeBackUndo(tl.api, BACK)).toEqual({ kind: 'asks', codes: ['NOT_QUALIFIED'], left: { bundleIds: ['bnd-0431'], wholeSteps: [] }, went: 0 })
    expect(await runTakeBackUndo(tl.api, { ...BACK, passed: { reason: REASON, codes: ['NOT_QUALIFIED'] } })).toBe('undone')
    expect(tl.calls[1]!.body).toEqual({ workerId: 'w-petra', bundleIds: ['bnd-0431'], override: { reason: REASON, codes: ['NOT_QUALIFIED'] } })
  })

  it('several baskets: what goes, goes; only the ones that asked are left, ONE window for them; a whole step stays a whole step', async () => {
    const tl = office((call) => (call === 1 ? ROW : warned()))
    const many: TakeBackEntry = { ...BACK, code: null, count: 3, bundleIds: ['bnd-1', 'bnd-2'], wholeSteps: ['op-8'] }
    expect(await runTakeBackUndo(tl.api, many)).toEqual({ kind: 'asks', codes: [SKILL_WARN], left: { bundleIds: ['bnd-2'], wholeSteps: ['op-8'] }, went: 1 })
    const store = new UndoStore()
    store.put('w-tl', many)
    const before = store.getSnapshot().changes
    store.ask({ kind: 'asks', codes: [SKILL_WARN], left: { bundleIds: ['bnd-2'], wholeSteps: ['op-8'] }, went: 1 })
    // the bar now holds what is left (the screens read again: one went)
    expect(store.getSnapshot().entry).toMatchObject({ kind: 'takeBack', bundleIds: ['bnd-2'], wholeSteps: ['op-8'], count: 2, code: null })
    expect(store.getSnapshot().changes).toBe(before + 1)
    // Cancel: nothing more is sent; the bar stays with its Undo for the rest
    store.leaveAsk()
    expect(store.getSnapshot()).toMatchObject({ asks: null, said: null, entry: { bundleIds: ['bnd-2'] } })
  })

  it('a hard stop, a basket changed meanwhile, or someone who started on it since: no window — the bar says it as before', async () => {
    expect(await runTakeBackUndo(office(() => refusal('NOT_AUTHORISED')).api, BACK)).toBe('moved')
    expect(await runTakeBackUndo(office(() => refusal('NOTHING_TO_GIVE')).api, BACK)).toBe('moved')
    // an Undo never pauses a person who started it since (leader/GiveWindow): that one stays the refusal
    expect(await runTakeBackUndo(office(() => held('NOT_QUALIFIED', 'TAKE_OVER_RUNNING')).api, BACK)).toBe('moved')
    // asked once already with this code: never the same window twice
    expect(await runTakeBackUndo(office(() => warned()).api, { ...BACK, passed: { reason: REASON, codes: [SKILL_WARN] } })).toBe('moved')
  })

  it('the Undo of a give over a give (back to who had it) asks the same when THAT person lacks the skill', async () => {
    const GIVE: GiveEntry = { kind: 'give', code: 'B-0431', from: 'Petra Printer', to: 'Omar One', assignment: { id: 'as-1', version: 4 }, bundleId: 'bnd-0431', backTo: 'w-petra' }
    const tl = office((call) => (call === 1 ? warned() : ROW))
    expect(await runGiveUndo(tl.api, GIVE)).toEqual({ kind: 'asks', codes: [SKILL_WARN], went: 0 })
    expect(await runGiveUndo(tl.api, { ...GIVE, passed: { reason: REASON, codes: [SKILL_WARN] } })).toBe('undone')
    expect(tl.calls[1]).toMatchObject({ path: '/production/dispatch/assignments/as-1/reassign', body: { version: 4, workerId: 'w-petra', overrideReason: REASON } })
  })

  it('the window speaks the give\'s own words (en / it): the person lacks a skill, "Give it to Petra Printer"', () => {
    for (const locale of ['en', 'it'] as const) {
      const tb = createTranslator(locale, messagesFor(locale, ['floor-basket'])['floor-basket'] ?? {})
      const fb = CATALOGUE[locale]['floor-basket']!
      for (const code of [SKILL_WARN, 'NOT_QUALIFIED']) expect(undoAnywayOf(BACK, [code], tb).warnings).toEqual([{ code, words: fb['anyway.NOT_QUALIFIED'] }])
      expect(undoAnywayOf(BACK, [SKILL_WARN], tb).words).toBe(fb['anyway.act.give']!.replace('{name}', 'Petra Printer'))
    }
  })

  it('the bar draws the window over itself only while the Undo asks', () => {
    const draw = (model: UndoBarModel, onAnyway?: () => void) =>
      renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-tasks', 'reason-kit', 'ds-words']) }, createElement(UndoBar, { model, onUndo: () => undefined, onClose: () => undefined, onAnyway, onAnywayClose: () => undefined })))
    const asking = draw({ entry: BACK, busy: false, said: null, asks: [SKILL_WARN] }, () => undefined)
    expect(asking).toContain('data-window="open"')
    expect(asking).toContain('This person is not set up for this step yet.')
    expect(asking).toContain('Give it to Petra Printer')
    expect(draw({ entry: BACK, busy: false, said: null, asks: null }, () => undefined)).not.toContain('data-window')
    expect(draw({ entry: BACK, busy: false, said: null })).not.toContain('data-window')
  })
})

describe('PR-12 — the office\'s hand acts: the Undo of a take back asks the same way', () => {
  const t = createTranslator('en', messagesFor('en', [HAND_NS])[HAND_NS] ?? {})
  /** Sends as the office's engine does, through a fake that answers by the call's number. */
  const sender = (answer: (call: number) => unknown) => {
    const sent: HandRequest<unknown>[] = []
    const send = async (step: HandRequest<unknown>) => {
      sent.push(step)
      const out = answer(sent.length)
      if (out instanceof Error) throw out
      return out
    }
    return { sent, send }
  }

  it('the rule "warn": the give back is held with the warn (in the office\'s words), not said as "changed"; again: overrideReason', async () => {
    const undo: HandUndo = undoOfTakeBack('w-petra', [{ bundleIds: ['bnd-0431'], wholeSteps: [] }])
    const fake = sender((call) => (call === 1 ? warned() : ROW))
    const first = await sendUndo(undo, fake.send)
    expect(first.went).toBe(0)
    expect(first.held.map((one) => one.warnings.map((warning) => warning.code))).toEqual([[SKILL_WARN]])
    expect(t('anyway.NOT_QUALIFIED')).toBe('This person is not set up for this step yet.')
    const again = undoAgain(first.held, { reason: REASON, codes: [SKILL_WARN] })
    expect(again.map((step) => step.body)).toEqual([{ workerId: 'w-petra', bundleIds: ['bnd-0431'], overrideReason: REASON }])
    const second = await sendUndo(again, fake.send)
    expect(second).toMatchObject({ went: 1, held: [], lost: false })
  })

  it('the rule "hold", a whole step beside a basket: what went stays went; only the held ones go again, with the kit\'s override', async () => {
    const undo = undoOfTakeBack('w-petra', [{ bundleIds: ['bnd-1'], wholeSteps: ['op-8'] }])
    const fake = sender((call) => (call === 1 ? ROW : held('NOT_QUALIFIED')))
    const first = await sendUndo(undo, fake.send)
    expect(first.went).toBe(1)
    const again = undoAgain(first.held, { reason: REASON, codes: ['NOT_QUALIFIED'] })
    expect(again.map((step) => step.body)).toEqual([{ workerId: 'w-petra', workOrderOperationId: 'op-8', override: { reason: REASON, codes: ['NOT_QUALIFIED'] } }])
  })

  it('the Undo of a give over a give: its give back asks the same; the take back of a give to nobody, a hard stop, a running person: no window', async () => {
    const answer = { assignment: { id: 'as-1', version: 4, workerId: 'w-omar' }, backTo: 'w-petra' }
    const back = await sendUndo(undoOfGive(answer, 'bnd-0431'), sender(() => warned()).send)
    expect(back.held).toHaveLength(1)
    expect(undoAgain(back.held, { reason: REASON, codes: [SKILL_WARN] })[0]!.body).toEqual({ version: 4, workerId: 'w-petra', overrideReason: REASON })
    expect((await sendUndo(undoOfGive({ ...answer, backTo: null }, 'bnd-0431'), sender(() => held('BASKET_OTHER_TEAM')).send)).held).toEqual([])
    for (const error of [refusal('NOT_AUTHORISED'), held('NOT_QUALIFIED', 'TAKE_OVER_RUNNING')]) {
      const sent = await sendUndo(undoOfTakeBack('w-petra', [{ bundleIds: ['bnd-0431'], wholeSteps: [] }]), sender(() => error).send)
      expect(sent).toMatchObject({ went: 0, held: [], error })
    }
  })
})
