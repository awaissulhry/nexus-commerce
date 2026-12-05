import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { taskProblemOf } from '../tasks/shared/task-api'
import { tickNoPhoto, type QualityStep } from './api'
import { QcCard, type QcCardModel } from './dock/QcCard'
import { NO_PHOTO_CODE, noPhotoNext, noPhotoOpened, noPhotoOverride, noPhotoPinProblem, noPhotoStepsOf, noPhotoWarnings } from './no-photo'

/**
 * owr-a-ns5 (no-stops S5; design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/research-BUILD-A.md row 2, plan-BUILD-A.md; BLOCKS
 * C33): "No photo possible" on a photo step of the Quality card — for the team leader the read allows (`can.noPhoto`) and online: the
 * floor's "Do it anyway…" (the reason), then the person's own PIN, then the SAME tick (`POST /production/checklists/tick`, one client id,
 * never the queue). Before, with no photo the basket went on only by a hand move or a skip, which dropped the whole quality check.
 * Made-up data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const NAMESPACES = ['floor', 'floor-basket', 'floor-tasks']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
const tbIt = createTranslator('it', messagesFor('it', ['floor-basket'])['floor-basket']!)

const OP = '0192f1a2-7b3c-7d4e-8f50-00000000a501'
const CODE = 'BN-7K-000431-Q'
const STEPS: QualityStep[] = [
  { code: 'SEAMS', words: 'Check the seams', icon: null, required: true, photo: false, done: true },
  { code: 'PHOTO_FRONT', words: 'Photo of the front', icon: null, required: true, photo: true, done: false },
  { code: 'PHOTO_BACK', words: 'Photo of the back', icon: null, required: true, photo: true, done: true },
]

/** A made-up floor office: it records each write (method, path, body, key) and answers in turn (an Error is thrown). */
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
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => Promise.reject(new Error('no files here')) }
  return { api, writes }
}

describe('owr-a-ns5 — who sees "No photo possible", and where', () => {
  it('only the open photo steps, only with can.noPhoto, only online', () => {
    expect(noPhotoStepsOf(STEPS, { noPhoto: true }, true)).toEqual([{ code: 'PHOTO_FRONT', words: 'Photo of the front' }])
    expect(noPhotoStepsOf(STEPS, { noPhoto: false }, true)).toEqual([])
    expect(noPhotoStepsOf(STEPS, {}, true)).toEqual([])
    expect(noPhotoStepsOf(STEPS, { noPhoto: true }, false)).toEqual([])
  })

  it('the Quality card draws one low line per open photo step, in en and it; none without them', () => {
    const model: QcCardModel = { steps: STEPS, progress: { done: 2, total: 3, complete: false }, back: null, busy: false, noPhoto: [{ code: 'PHOTO_FRONT', words: 'Photo of the front' }] }
    expect(draw(createElement(QcCard, { model, onAction: () => undefined }))).toContain('No photo possible: Photo of the front…')
    expect(draw(createElement(QcCard, { model, onAction: () => undefined }), 'it')).toContain('Foto impossibile: Photo of the front…')
    expect(draw(createElement(QcCard, { model: { ...model, noPhoto: [] }, onAction: () => undefined }))).not.toContain('No photo possible')
  })
})

describe('owr-a-ns5 — the act: one client id, the reason, then the PIN', () => {
  it('the tap holds the tick body under one client id; the window names the step in the floor words', () => {
    const held = noPhotoOpened({ code: 'PHOTO_FRONT', words: 'Photo of the front' }, { code: CODE, workOrderOperationId: OP }, 'np-0001-aaaa')
    expect(held).toEqual({ step: { code: 'PHOTO_FRONT', words: 'Photo of the front' }, body: { code: CODE, workOrderOperationId: OP, stepCode: 'PHOTO_FRONT', clientEventId: 'np-0001-aaaa' }, override: null, stage: 'reason', busy: false, pinProblem: null })
    expect(noPhotoWarnings(held.step, tb)).toEqual([{ code: NO_PHOTO_CODE, words: 'Photo of the front: this step is proved by a photo. No photo possible? Pick why; your PIN signs it.' }])
    expect(noPhotoWarnings(held.step, tbIt)[0]!.words).toContain('Foto impossibile?')
    expect(noPhotoOverride({ reason: 'Camera broken', codes: ['ANYTHING'] })).toEqual({ reason: 'Camera broken', codes: ['NO_PHOTO'] })
  })

  it('Sign sends the tick with the reason ONLINE (its key is the client id); 403 stepUp asks the PIN; then the SAME body goes again and the step is met', async () => {
    const held = noPhotoOpened({ code: 'PHOTO_FRONT', words: 'Photo of the front' }, { code: CODE, workOrderOperationId: OP }, 'np-0002-bbbb')
    const override = { reason: 'Camera broken', codes: ['NO_PHOTO'] }
    const { api, writes } = office([new ApiError('step_up', 403, 'step_up', 'PIN.', null, [{ path: 'stepUp', message: 'PIN.' }]), { tick: { id: OP, stepCode: 'PHOTO_FRONT', outcome: 'NOT_APPLICABLE', at: '2026-12-05T10:00:00.000Z' } }])
    expect(noPhotoNext(await tickNoPhoto(api, held.body, override))).toEqual({ kind: 'stepUp' })
    expect(noPhotoNext(await tickNoPhoto(api, held.body, override))).toEqual({ kind: 'done' })
    expect(writes).toHaveLength(2)
    for (const write of writes) expect(write).toEqual({ method: 'POST', path: '/production/checklists/tick', body: { ...held.body, override }, key: 'np-0002-bbbb' })
  })

  it('a refusal is said as today; a PIN that did not open keeps the PIN step with its problem', () => {
    const refused = taskProblemOf(new ApiError('conflict', 409, 'conflict', 'No.', null, [{ path: 'refusal/CHECKLIST_REPORTED', message: 'Closed.' }]))
    expect(noPhotoNext({ ok: false, problem: refused })).toEqual({ kind: 'failed', problem: refused })
    expect(noPhotoPinProblem({ ok: true, until: '2026-12-05T10:02:00.000Z' })).toBeNull()
    expect(noPhotoPinProblem({ ok: false, problem: 'wrong' })).toBe('wrong')
    expect(noPhotoPinProblem({ ok: false, problem: 'signedOut' })).toBe('signedOut')
  })
})

describe('owr-a-ns5 — words and source', () => {
  it.each(['en', 'it'] as const)('every word is there in %s', (locale) => {
    const words = CATALOGUE[locale]['floor-basket']!
    for (const key of ['qc.noPhoto', 'anyway.NO_PHOTO', 'anyway.act.noPhoto', 'noPhoto.pinTitle', 'noPhoto.pinMeaning', 'noPhoto.cancel']) expect(words[key], `${locale} ${key}`).toBeTruthy()
  })

  it('the page: the line opens the window, Sign sends tickNoPhoto, the PIN is floorStepUp then the same tick — never the queue', () => {
    const page = read('./page/BasketPage.tsx')
    expect(page).toContain('setNoPhoto(noPhotoOpened(step, { code: view.basket.code, workOrderOperationId: operationId }, newIdempotencyKey()))')
    expect(page).toContain('const next = noPhotoNext(await tickNoPhoto(api, held.body, override))')
    expect(page).toContain('const problem = noPhotoPinProblem(await floorStepUp(api, pin))')
    expect(page).toContain('noPhoto: noPhotoStepsOf(steps, view.can, online)')
    const api = read('./api.ts')
    expect(api).toContain("floorWrite(api, 'POST', '/production/checklists/tick', { body: { ...body, override }, schema: z.unknown(), idempotencyKey: body.clientEventId })")
    const view = read('./page/view/BasketPageView.tsx')
    expect(view).toContain("open={model.noPhoto?.stage === 'reason'}")
    expect(view).toContain("<NoPhotoPin model={model.noPhoto?.stage === 'stepUp' ? model.noPhoto : null} onAction={onAction} />")
  })
})
