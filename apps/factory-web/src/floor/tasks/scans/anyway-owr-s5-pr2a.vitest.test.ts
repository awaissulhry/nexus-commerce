import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { signedInFrame } from '../../frame/fixtures'
import { taskProblemOf } from '../shared/task-api'
import { floorOverrideReason } from '../shared/view/FloorDoItAnyway'
import { offStandardStartOrKeep } from './api'
import { SCANS_ANYWAY_CODES, scansWarningsOf, sendTileAnyway, sendTimingAnyway, tileAnywayOf, timingAnywayOf, type OperationAnyway } from './anyway'
import type { OffStandardTile } from './indirect'
import { OperationView, type CountsStep } from './view/OperationView'

/**
 * owr-s5-pr2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C22; build/notes/owr-s5-pr2a-design.md, main's yes of 2026-12-04) — the
 * tablet's Operation screen: a Start or Resume refused OTHER_RUNNING and an off-standard tile refused BUNDLE_RUNNING ("B-1 runs: pause it
 * and start this?") open BASE's floor "Do it anyway" window in the screen's words; its button sends the SAME act again (body, client id)
 * with `override`. Any other warning or a hard stop stays today's refusal screen. Made-up data. (No DOM in this workspace's tests: the
 * "click" is the window's own reason rule — floorOverrideReason — then the screen's one send.)
 */

vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const NAMESPACES = ['floor', 'floor-scans', 'floor-tasks', 'floor-reasons', 'reason-kit', 'ds-words']
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, element))
const t = createTranslator('en', messagesFor('en', ['floor-scans'])['floor-scans']!)

const ID = '0192f1a2-7b3c-7d4e-8f50-00000000a202'
const BODY = { code: 'BN-7K-000431-Q', workOrderOperationId: '0192f1a2-7b3c-7d4e-8f50-0000000000e4' }
const FROM = { kind: 'counts' } as unknown as CountsStep
const TILE: OffStandardTile = { id: '0192f1a2-7b3c-7d4e-8f50-00000000c0de', code: 'CLEAN', kind: 'INDIRECT', labelIt: 'Pulizia', labelEn: 'Cleaning', labelI18n: {}, icon: null, colour: null }
const TIMING = {
  scan: { serverTime: '2026-12-04T08:00:00.000Z' },
  timing: { state: 'RUNNING', mine: true, startedAt: '2026-12-04T08:00:00.000Z', runningSince: '2026-12-04T08:00:00.000Z', secondsBefore: 0, pausedAt: null, pauseReasonCode: null, pausedAtClockOut: false, piecesSoFar: 0, people: 1, actions: [] },
  qualification: null,
}
const warned = (...codes: string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: code.includes('/') ? code : `override/${code}`, message: `BN-7K-000430-P at Op 30 runs: pause it and start this? (${code})` })))

function office(answer: (path: string) => unknown) {
  const writes: { method: HttpMethod; path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    writes.push({ method, path, body: options.body as Record<string, unknown>, key: options.idempotencyKey })
    const value = answer(path)
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => Promise.reject(new Error('no files here')) }
  return { api, writes }
}

describe('owr-s5-pr2a (C22) — which refusal opens the window on the Operation screen', () => {
  it('OTHER_RUNNING (a Start, a Resume) and BUNDLE_RUNNING (a tile): the screen\'s own words, in en, it and ur', () => {
    for (const code of SCANS_ANYWAY_CODES) {
      expect(scansWarningsOf(taskProblemOf(warned(code)), t)).toEqual([{ code, words: t(`anyway.${code}`) }])
      for (const words of [CATALOGUE.en['floor-scans']![`anyway.${code}`], CATALOGUE.it['floor-scans']![`anyway.${code}`], URDU['floor-scans']![`anyway.${code}`]]) expect(words, code).toBeTruthy()
    }
  })

  it('no window: a take over (no Start on another\'s work here), a code it has no words for, a hard stop among them, today\'s refusal/', () => {
    expect(scansWarningsOf(taskProblemOf(warned('TAKE_OVER_OTHER_TEAM')), t)).toBeNull()
    expect(scansWarningsOf(taskProblemOf(warned('SOMETHING_NEW')), t)).toBeNull()
    expect(scansWarningsOf(taskProblemOf(warned('OTHER_RUNNING', 'check/NOT_AUTHORISED')), t)).toBeNull()
    expect(scansWarningsOf(taskProblemOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/OTHER_RUNNING', message: 'x' }])), t)).toBeNull()
  })

  it('the act kept: a Start or a Resume as sent (never a Pause, Pieces so far or a hand back); a tile with its client id', () => {
    const problem = taskProblemOf(warned('OTHER_RUNNING'))
    expect(timingAnywayOf(problem, { route: 'start', from: FROM, body: BODY, clientScanId: ID }, t)).toEqual({ kind: 'timing', route: 'start', from: FROM, body: BODY, clientScanId: ID, warnings: [{ code: 'OTHER_RUNNING', words: t('anyway.OTHER_RUNNING') }] })
    expect(timingAnywayOf(problem, { route: 'resume', from: FROM, body: BODY, clientScanId: ID }, t)).toMatchObject({ route: 'resume' })
    for (const route of ['pause', 'partial', 'handBack']) expect(timingAnywayOf(problem, { route, from: FROM, body: BODY, clientScanId: ID }, t), route).toBeNull()
    expect(tileAnywayOf(taskProblemOf(warned('BUNDLE_RUNNING')), TILE, ID, t)).toEqual({ kind: 'tile', tile: TILE, clientEventId: ID, warnings: [{ code: 'BUNDLE_RUNNING', words: t('anyway.BUNDLE_RUNNING') }] })
  })
})

describe('owr-s5-pr2a (C22) — the button sends the SAME act again with the reason', () => {
  it('a Start and a Resume: the same body and client id (body and key), with `override`', async () => {
    for (const route of ['start', 'resume'] as const) {
      const held: Extract<OperationAnyway, { kind: 'timing' }> = { kind: 'timing', route, from: FROM, body: BODY, clientScanId: ID, warnings: [{ code: 'OTHER_RUNNING', words: '' }] }
      const { api, writes } = office(() => TIMING)
      const override = { reason: 'Helping another line', codes: ['OTHER_RUNNING'] }
      expect((await sendTimingAnyway(api, held, override)).ok).toBe(true)
      expect(writes).toEqual([{ method: 'POST', path: `/production/terminal/${route}`, body: { ...BODY, override, clientScanId: ID }, key: ID }])
    }
  })

  it('a tile: its client id (body and key), its code, with `override`; the first try used the same id', async () => {
    const tried = office(() => warned('BUNDLE_RUNNING'))
    const first = await offStandardStartOrKeep(tried.api, { enqueue: async () => Promise.reject(new Error('a refusal is never queued')) }, true, TILE.id, ID)
    expect(first.answer?.ok).toBe(false)
    expect(tried.writes).toEqual([{ method: 'POST', path: '/production/offstandard/floor/start', body: { clientEventId: ID, codeId: TILE.id }, key: ID }])
    const held = tileAnywayOf(first.answer && !first.answer.ok ? first.answer.problem : { kind: 'unavailable' }, TILE, ID, t)
    expect(held?.kind).toBe('tile')
    const { api, writes } = office(() => ({ block: { id: 'blk-1', code: TILE, startedAt: '2026-12-04T08:00:00.000Z' } }))
    const override = { reason: 'Helping another line', codes: ['BUNDLE_RUNNING'] }
    expect((await sendTileAnyway(api, held as Extract<OperationAnyway, { kind: 'tile' }>, override)).ok).toBe(true)
    expect(writes).toEqual([{ method: 'POST', path: '/production/offstandard/floor/start', body: { clientEventId: ID, codeId: TILE.id, override }, key: ID }])
  })

  it('TYPE the reason ("Other"), THEN the button: the typed words go with the act', async () => {
    const reason = floorOverrideReason('OTHER', 'B-1 waits for its thread')
    expect(reason).toBe('Other (say why): B-1 waits for its thread')
    const held: Extract<OperationAnyway, { kind: 'timing' }> = { kind: 'timing', route: 'start', from: FROM, body: BODY, clientScanId: ID, warnings: [{ code: 'OTHER_RUNNING', words: '' }] }
    const { api, writes } = office(() => TIMING)
    await sendTimingAnyway(api, held, { reason: reason!, codes: ['OTHER_RUNNING'] })
    expect(writes[0]!.body.override).toEqual({ reason: 'Other (say why): B-1 waits for its thread', codes: ['OTHER_RUNNING'] })
  })

  it('the screen: one client id per act (made before the try), the window on the refusal, Cancel sends nothing, the window closes first', () => {
    const screen = readFileSync(new URL('./Operation.tsx', import.meta.url), 'utf8')
    expect(screen).toContain('const sent = await timingOrKeep(api, queue, online, route, body, undefined, clientScanId)')
    expect(screen).toContain("timingRefused(from, sent.answer.problem, route === 'start' ? 'start' : null, { route, body, clientScanId })")
    expect(screen).toContain('const sent = await offStandardStartOrKeep(api, queue, online, tile.id, clientEventId)')
    expect(screen).toContain("case 'anywayClose':\n        return anywayBusy ? undefined : setAnyway(null)")
    expect(screen).toContain('      setAnywayBusy(false)\n      // BASE owr-b-66: the window closes first, then the screen moves on.\n      setAnyway(null)\n      if (!answer.ok) return timingRefused(held.from, answer.problem, null)')
    // The scanner rests while the window is open.
    expect(screen).toContain('&& override === null && anyway === null)')
  })
})

describe('owr-s5-pr2a (C22) — the window over the Operation screen', () => {
  const model = (anyway: { readonly warnings: { readonly code: string; readonly words: string }[]; readonly words: string; readonly busy: boolean } | null) => ({ frame: signedInFrame('tile.operation'), step: { kind: 'scan' as const }, online: true, anyway })

  it('"Do it anyway?", the screen\'s line, the reason tiles, the act\'s own button; closed: nothing', () => {
    const html = draw(createElement(OperationView, { model: model({ warnings: [{ code: 'OTHER_RUNNING', words: t('anyway.OTHER_RUNNING') }], words: 'Start', busy: false }) }))
    expect(html).toContain('data-window="open"')
    expect(html).toContain('Do it anyway?')
    expect(html).toContain('Another bundle runs on your name: it is paused first.')
    expect(html).toContain('The other basket has to wait')
    expect(html).toContain('>Start<')
    expect(draw(createElement(OperationView, { model: model(null) }))).not.toContain('Do it anyway?')
    expect(draw(createElement(OperationView, { model: model({ warnings: [{ code: 'BUNDLE_RUNNING', words: 'x' }], words: 'Pulizia', busy: false }) }), 'it')).toContain('Procedere comunque?')
  })
})
