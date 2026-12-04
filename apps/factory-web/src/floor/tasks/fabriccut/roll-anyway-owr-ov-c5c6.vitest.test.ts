import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { createScopedTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../routes'
import { floorStepUp } from '../shared/step-up'
import { addRollAnyway, addRollOrKeep } from './api'
import { designScreen } from './fixtures'
import { rollAnywayOf, rollAnywayWords } from './model'
import { FabricCutView, type FabricCutViewModel, type FabricStep } from './view/FabricCutView'

/**
 * owr-ov-c5c6-web (design/finish-audit-2026-12-03 BLOCKS C61; owr-ov-c6's server): a roll of a lot on hold, rejected or blocked (or one
 * that failed its 4-point check) on the lay, at the table. A signed-in quality inspector or production manager meets the kit's 409
 * `override/<CODE>`: the floor's "Do it anyway…" opens over the roll in the screen's words; its Add roll sends the SAME roll (body, id)
 * with the reason, online only; the office asks the person's PIN (403 stepUp) and, once POST /floor/step-up proved it, the same roll goes
 * again. Whoever may not pass it reads the refusal (`check/<CODE>` = the same words as `refusal/<CODE>`). Made-up data.
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const HELD = "Lot DEMO-LOT-09 of roll DEMO-RL-9103 is on hold: it is not cut."
const stop = (path: string, status = 409, kind: ConstructorParameters<typeof ApiError>[0] = 'conflict') => new ApiError(kind, status, kind, 'Refused.', null, [{ path, message: path === 'stepUp' ? 'Required.' : HELD }])
const LAY = { lay: { id: 'lay-1' }, rolls: [], spread: { plies: 0, rolls: 0, needed: 24, used: '0' } }

/** The office as the tablet meets it: each answer in turn (an error is thrown), every request kept. */
function office(...answers: unknown[]) {
  const sent: { path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  const api = {
    get: async () => ({}),
    request: async (_method: string, path: string, options: { body: Record<string, unknown>; idempotencyKey?: string }) => {
      sent.push({ path, body: options.body, key: options.idempotencyKey })
      const answer = answers.shift()
      if (answer instanceof Error) throw answer
      return answer
    },
  } as unknown as ApiClient
  return { api, sent }
}
const queue = { enqueue: async () => { throw new Error('never kept: the office answered') } } as never

describe('owr-ov-c5c6-web (C61) — a roll under a quality concession at the spread', () => {
  const body = { code: 'DEMO-RL-9103', plies: 4 }

  it('the roll goes online first under its id: the office\'s warnings come back for the window, nothing kept', async () => {
    const { api, sent } = office(stop('override/LOT_HELD'))
    const first = await addRollOrKeep(api, queue, true, 'dev-1', 'lay-1', body, 'evt-roll-0001')
    expect(first.kept).toBeNull()
    const problem = first.answer!.ok ? null : first.answer!.problem
    expect(rollAnywayOf(problem!)).toEqual([{ code: 'LOT_HELD', words: HELD }])
    expect(sent[0]).toEqual({ path: '/production/lays/lay-1/rolls', body, key: 'dev-1.evt-roll-0001' })
  })

  it('Add roll in the window sends the SAME roll with the reason; the PIN asked, it goes again unchanged', async () => {
    const override = { reason: 'Quality accepts the lot for this order', codes: ['LOT_HELD'] }
    const { api, sent } = office(stop('stepUp', 403, 'step_up'), { stepUpUntil: '2026-12-04T10:02:00.000Z' }, LAY)
    const asked = await addRollAnyway(api, 'dev-1', 'lay-1', body, 'evt-roll-0001', override)
    expect(asked).toMatchObject({ ok: false, problem: { kind: 'stepUp' } })
    expect(await floorStepUp(api, '573918')).toMatchObject({ ok: true })
    const again = await addRollAnyway(api, 'dev-1', 'lay-1', body, 'evt-roll-0001', override)
    expect(again.ok).toBe(true)
    expect(sent[0]).toEqual({ path: '/production/lays/lay-1/rolls', body: { ...body, override }, key: 'dev-1.evt-roll-0001' })
    expect(sent[1]!.path).toBe('/floor/step-up')
    expect(sent[2]).toEqual(sent[0])
  })

  it('who may not pass it (`check/<CODE>`) reads the refusal in the same words as `refusal/<CODE>`, and no window opens (lane BUILD-C)', async () => {
    const checked = await addRollOrKeep(office(stop('check/LOT_HELD')).api, queue, true, 'dev-1', 'lay-1', body, 'evt-roll-0002')
    const refused = await addRollOrKeep(office(stop('refusal/LOT_HELD')).api, queue, true, 'dev-1', 'lay-1', body, 'evt-roll-0003')
    const said = (outcome: typeof checked) => (outcome.answer && !outcome.answer.ok ? outcome.answer.problem : null)
    expect(said(checked)).toMatchObject({ kind: 'refused', code: 'LOT_HELD' })
    expect(said(checked)).toEqual(said(refused))
    expect(rollAnywayOf(said(checked)!)).toBeNull()
    expect(said(await addRollOrKeep(office(stop('check/MIXED_SHRINKAGE')).api, queue, true, 'dev-1', 'lay-1', body, 'evt-roll-0004'))).toMatchObject({ kind: 'refused', code: 'MIXED_SHRINKAGE' })
  })

  it('says the warnings in the screen\'s words (en, it); a code it has no words for keeps the office\'s', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createScopedTranslator(locale, messagesFor(locale, ['floor-fabriccut']), 'floor-fabriccut')
      const [held, other] = rollAnywayWords([{ code: 'LOT_HELD', words: HELD }, { code: 'NEW_STOP', words: 'Office words' }], t)
      expect(held!.words).toBe(t('refusal.LOT_HELD.message'))
      expect(held!.words).not.toBe(HELD)
      expect(other).toEqual({ code: 'NEW_STOP', words: 'Office words' })
      const file = JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/floor-fabriccut.json`, import.meta.url), 'utf8')) as { anyway?: Record<string, string> }
      expect(file.anyway?.pinTitle, locale).toBeTruthy()
      expect(file.anyway?.pinMeaning, locale).toContain('{code}')
    }
  })

  const base = designScreen.cases.find((entry) => entry.id === 'spread-roll')!.model as FabricCutViewModel
  const withStep = (extra: Partial<Extract<FabricStep, { kind: 'spread' }>>): FabricCutViewModel => ({ ...base, step: { ...(base.step as Extract<FabricStep, { kind: 'spread' }>), ...extra } })
  const draw = (model: FabricCutViewModel, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, createElement(FabricCutView, { model })))

  it('draws the window over the roll — its lines in the screen\'s words, Add roll its act — and the PIN step after it', () => {
    const window = draw(withStep({ anyway: { warnings: [{ code: 'LOT_HELD', words: HELD }] } }))
    expect(window).toContain('data-window="open"')
    expect(window).toContain('This roll&#x27;s lot is on hold.')
    expect(window).not.toContain(HELD)
    expect(window).toContain('Add roll')
    expect(draw(base)).not.toContain('data-window="open"')
    const pin = draw(withStep({ pin: { problem: null } }))
    expect(pin).toContain('Sign the concession')
    expect(pin).toContain('Roll ')
    expect(draw(withStep({ pin: { problem: 'wrong' } }))).toContain('Wrong PIN. Try again.')
    expect(draw(withStep({ pin: { problem: null } }), 'it')).toContain('Firma la concessione')
  })
})
