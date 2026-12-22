import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { QueueItem } from '../queue/model'
import { FloorQueue } from '../queue/queue'
import { memoryStorage } from '../queue/storage'
import { moveBaskets, reportDone, tickQuality, ticksOf } from './api'
import { QcCard } from './dock/QcCard'
import { atQuality } from './fixtures'
import { qualityOf } from './model'

/**
 * Video build PR-4 (2026-12-20, found while filming the floor): at Quality a tick is kept on the phone and sent by the queue
 * (`POST /floor/sync`), its tile green at once; "Passed" went online at once. A quick worker's Passed reached the office before the ticks
 * and was refused CHECKLIST_OPEN ("This cannot be done now. Ask your team leader."). Now the report follows what the phone kept for the
 * same basket: online, the ticks are sent and answered first; when they cannot go (no network), the report is kept behind them and the
 * queue sends them in order. And the card's "Keep faces out of the picture." stands only where the check has a photo step.
 */

const DEVICE = '0192f1a2-7b3c-7d4e-8f50-0000000000d1'
const ADA = '0192f1a2-7b3c-7d4e-8f50-0000000000a1'
const BEA = '0192f1a2-7b3c-7d4e-8f50-0000000000b2'
const BASKET = 'BN-7K-000431-Q'
const OTHER_BASKET = 'BN-7K-000432-Q'
const OP = '0192f1a2-7b3c-7d4e-8f50-0000000000e5'
const POINTS = ['stitch', 'size', 'clean'] as const
const PASSED = { code: BASKET, workOrderOperationId: OP, good: 6 }
const NOW = '2026-12-20T15:00:00.000Z'

type Event = { readonly clientEventId: string; readonly seq: number; readonly kind: string; readonly workerId: string; readonly payload: Record<string, unknown> }

/**
 * A made-up office with the real gate (scans/hooks/checklist.ts): a report is refused CHECKLIST_OPEN while a point of its basket is not
 * ticked. A tick reaches it only by the floor sync, whose send is on its way for a moment (the office applies it after a timer, as a real
 * send that takes a few hundred ms); a report sent online arrives at once. `log` is what the office recorded, in its order. `down`: the
 * office cannot be reached (no network); `syncFails`: only the floor sync's send fails (a busy office answers 503).
 */
function office() {
  const ticked = new Set<string>()
  const log: string[] = []
  const posts: string[] = []
  const state = { down: false, syncFails: false }
  const gate = (code: unknown): boolean => POINTS.every((point) => ticked.has(`${String(code)}/${point}`))
  const apply = (event: Event) => {
    // Another person's action waits for them (platform/floor-sync: `waiting`, never recorded under another name).
    if (event.workerId !== ADA) return { status: 'waiting', serverTime: null, result: null, refusal: { id: null, code: 'OTHER_WORKER', message: 'words', fix: 'fix', final: false } }
    if (event.kind === 'production.checklist.tick') {
      ticked.add(`${String(event.payload.code)}/${String(event.payload.stepCode)}`)
      log.push(`tick ${String(event.payload.code)} ${String(event.payload.stepCode)}`)
      return { status: 'accepted', serverTime: NOW, result: { type: 'OperationChecklistResult', id: `tick-${event.seq}` }, refusal: null }
    }
    // Fix round 21 Dec (FR-5, R3 #1): a move by hand (the inspector's "Not good: send back") — the office records it as it comes.
    if (event.kind === 'production.baskets.move') {
      log.push(`move ${String((event.payload.bundleIds as string[])[0])} ${String(event.payload.kind)}`)
      return { status: 'accepted', serverTime: NOW, result: { type: 'BasketMoveGroup', id: `group-${event.seq}` }, refusal: null }
    }
    if (!gate(event.payload.code)) {
      log.push(`refused ${String(event.payload.code)} CHECKLIST_OPEN`)
      return { status: 'refused', serverTime: null, result: null, refusal: { id: `refused-${event.seq}`, code: 'CHECKLIST_OPEN', message: 'words', fix: 'fix', final: false } }
    }
    log.push(`report ${String(event.payload.code)}`)
    return { status: 'accepted', serverTime: NOW, result: { type: 'OperationScan', id: `scan-${event.seq}` }, refusal: null }
  }
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (path === '/auth/csrf') return {} as T
    if (state.down) throw new ApiError('unavailable', 0, 'network', 'No answer.')
    let value: unknown
    if (method === 'GET' && path === '/floor/sync') value = { serverTime: NOW, lastRecordedAt: null, subject: 'WORKER', refused: [], othersRefused: 0 }
    else if (method === 'POST' && path === '/floor/sync') {
      posts.push(path)
      if (state.syncFails) throw new ApiError('unavailable', 503, 'unavailable', 'Busy.')
      await new Promise((resolve) => setTimeout(resolve, 25))
      const events = (options.body as { events: Event[] }).events
      value = { serverTime: NOW, clock: null, events: events.map((event) => ({ clientEventId: event.clientEventId, seq: event.seq, kind: event.kind, ...apply(event) })), blocks: null }
    } else if (method === 'POST' && path === '/production/baskets/move') {
      posts.push(path)
      const body = options.body as Record<string, unknown>
      log.push(`move ${String((body.bundleIds as string[])[0])} ${String(body.kind)}`)
      value = { groupId: 'group-online', moved: 1, stay: 0, stayWords: [] }
    } else if (method === 'POST' && path === '/production/scans') {
      posts.push(path)
      const body = options.body as Record<string, unknown>
      if (!gate(body.code)) {
        log.push(`refused ${String(body.code)} CHECKLIST_OPEN`)
        throw new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: 'refusal/CHECKLIST_OPEN', message: 'Refused.' }])
      }
      log.push(`report ${String(body.code)}`)
      value = { scan: { id: 'scan-online', serverTime: NOW }, replayed: false, moved: false }
    } else throw new Error(`no such call: ${method} ${path}`)
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = {
    request,
    get: (path, options) => request('GET', path, options),
    post: (path, options) => request('POST', path, options),
    bytes: async () => {
      throw new Error('no files here')
    },
  }
  /** What the office holds already (ticked before this test's taps). */
  const tickedBefore = (code: string) => POINTS.forEach((point) => ticked.add(`${code}/${point}`))
  return { api, log, posts, state, tickedBefore }
}

let ids = 0
async function phone(the: ReturnType<typeof office>, seed: QueueItem[] = []) {
  const queue = new FloorQueue(memoryStorage({ items: seed }), the.api, { now: () => new Date(NOW), newId: () => `evt-${String(++ids).padStart(8, '0')}` })
  await queue.start()
  queue.setContext({ deviceId: DEVICE, workerId: ADA, numberKinds: [] })
  await queue.sync()
  the.log.length = 0
  the.posts.length = 0
  return queue
}

/** The worker ticks the points: each tile turns green once its tick is kept on the phone (BasketPage onQc → tickQuality). */
const tickAll = async (queue: FloorQueue, code = BASKET) => {
  for (const stepCode of POINTS) await tickQuality(queue, { code, workOrderOperationId: OP, stepCode })
}

const kept = (queue: FloorQueue) => queue.getSnapshot().items.map((item) => [item.seq, item.kind, item.payload.code, item.state])

describe('video PR-4 — the ticks reach the office before "Passed"', () => {
  it('a quick Passed right after the last tick: the ticks are answered first, then the report goes online and is taken (no CHECKLIST_OPEN)', async () => {
    const the = office()
    const queue = await phone(the)
    await tickAll(queue)
    // The tiles are green, but the ticks are still on their way to the office.
    expect(the.log).toEqual([])
    const sent = await reportDone(the.api, queue, true, PASSED)
    expect(sent.kept).toBeNull()
    expect(sent.answer).toEqual({ ok: true, value: { scan: { id: 'scan-online', serverTime: NOW }, replayed: false, moved: false } })
    // The order the office saw: every tick answered before the report.
    expect(the.log).toEqual([`tick ${BASKET} stitch`, `tick ${BASKET} size`, `tick ${BASKET} clean`, `report ${BASKET}`])
    expect(the.posts.at(-1)).toBe('/production/scans')
    expect(kept(queue).every(([, , , state]) => state === 'recorded')).toBe(true)
  })

  it('the office out of reach while Passed is pressed: the report is kept on the phone BEHIND the ticks, then sent with them in order', async () => {
    const the = office()
    const queue = await phone(the)
    the.state.down = true
    await tickAll(queue)
    const sent = await reportDone(the.api, queue, true, PASSED)
    // "No network? Keep working": saved on the phone, never sent ahead of the ticks.
    expect(sent.answer).toBeNull()
    expect(sent.kept).toMatchObject({ kind: 'production.scan.report', payload: PASSED, state: 'waiting' })
    expect(the.posts).not.toContain('/production/scans')
    expect(kept(queue)).toEqual([
      [1, 'production.checklist.tick', BASKET, 'waiting'],
      [2, 'production.checklist.tick', BASKET, 'waiting'],
      [3, 'production.checklist.tick', BASKET, 'waiting'],
      [4, 'production.scan.report', BASKET, 'waiting'],
    ])
    the.state.down = false
    await queue.sync()
    expect(the.log).toEqual([`tick ${BASKET} stitch`, `tick ${BASKET} size`, `tick ${BASKET} clean`, `report ${BASKET}`])
    expect(kept(queue).map(([, , , state]) => state)).toEqual(['recorded', 'recorded', 'recorded', 'recorded'])
  })

  it('the ticks\' send fails while the report\'s route would answer: the report is still kept behind them, never sent ahead', async () => {
    const the = office()
    const queue = await phone(the)
    the.state.syncFails = true
    await tickAll(queue)
    const sent = await reportDone(the.api, queue, true, PASSED)
    expect(sent.answer).toBeNull()
    expect(sent.kept?.seq).toBe(4)
    expect(the.posts).not.toContain('/production/scans')
    expect(the.log).toEqual([])
    the.state.syncFails = false
    await queue.sync()
    expect(the.log).toEqual([`tick ${BASKET} stitch`, `tick ${BASKET} size`, `tick ${BASKET} clean`, `report ${BASKET}`])
  })

  it('offline: the report joins the queue behind the ticks (as before), nothing is sent', async () => {
    const the = office()
    const queue = await phone(the)
    queue.setOnline(false)
    await tickAll(queue)
    const sent = await reportDone(the.api, queue, false, PASSED)
    expect(sent.kept?.seq).toBe(4)
    expect(the.posts).toEqual([])
    queue.setOnline(true)
    await queue.sync()
    expect(the.log).toEqual([`tick ${BASKET} stitch`, `tick ${BASKET} size`, `tick ${BASKET} clean`, `report ${BASKET}`])
  })

  it('nothing of THIS basket waits (another basket\'s ticks kept, or nothing): Passed goes online at once, no send first', async () => {
    const the = office()
    the.tickedBefore(BASKET)
    const queue = await phone(the)
    queue.setOnline(false)
    await tickAll(queue, OTHER_BASKET)
    const sent = await reportDone(the.api, queue, true, PASSED)
    expect(sent.answer?.ok).toBe(true)
    expect(the.posts).toEqual(['/production/scans'])
    expect(the.log).toEqual([`report ${BASKET}`])
    expect(kept(queue).map(([, , code, state]) => [code, state])).toEqual([
      [OTHER_BASKET, 'waiting'],
      [OTHER_BASKET, 'waiting'],
      [OTHER_BASKET, 'waiting'],
    ])
  })

  it('a tick the office answered "waiting" for another person holds nothing: it was answered (it waits until they sign in again)', async () => {
    const the = office()
    the.tickedBefore(BASKET)
    const beas: QueueItem = { clientEventId: 'evt-bea-1', seq: 1, kind: 'production.checklist.tick', payload: { code: BASKET, workOrderOperationId: OP, stepCode: 'stitch' }, occurredAt: NOW, workerId: BEA, deviceId: DEVICE, state: 'waiting', attempts: 0, refusal: null, recordedAt: null, result: null, numbered: null }
    const queue = await phone(the, [beas])
    // The sign-in's send asked the office, which answered it waiting for Bea.
    expect(queue.getSnapshot().items[0]).toMatchObject({ state: 'waiting', refusal: { code: 'OTHER_WORKER' } })
    const sent = await reportDone(the.api, queue, true, PASSED)
    expect(sent.answer?.ok).toBe(true)
    expect(the.posts).toEqual(['/production/scans'])
  })
})

describe('video PR-4 — "Keep faces out of the picture." only where the check has a photo step', () => {
  const draw = (locale: 'en' | 'it', photos: boolean) => {
    const read = atQuality(0)
    const steps = (read.quality?.steps ?? []).filter((step) => photos || !step.photo)
    const progress = qualityOf(read.quality, steps)!
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, createElement(QcCard, { model: { steps, progress, back: null, busy: false }, onAction: () => undefined })))
  }

  it('a check with photo steps says it (words unchanged, English and Italian)', () => {
    expect(CATALOGUE.en['floor-basket']!['qc.noFace']).toBe('Keep faces out of the picture.')
    expect(CATALOGUE.it['floor-basket']!['qc.noFace']).toBe('Niente volti nella foto.')
    expect(draw('en', true)).toContain('<span>Keep faces out of the picture.</span>')
    expect(draw('it', true)).toContain('<span>Niente volti nella foto.</span>')
  })

  it('a check of points only (no photo step) does not', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw(locale, false)
      expect(html, locale).toContain('Measurements')
      expect(html, locale).not.toContain(CATALOGUE[locale]['floor-basket']!['qc.noFace']!)
      expect(html, locale).not.toContain('fw-bk-qc-note')
    }
  })
})

/**
 * Fix round 21 Dec (FR-5, R3 #1 — PR-4a): Quality's "Not good: send back" went online at once, so it could reach the office ahead of the
 * basket's ticks still on their way (the ticks then landed on a basket already sent back). Now the send back follows the basket's ticks kept
 * on the phone, as Passed: online they are sent and answered first; with the sync down the move is kept BEHIND them, sent in order.
 */
describe('fix round 21 Dec (FR-5) — "Not good: send back" never goes ahead of the ticks', () => {
  const BUNDLE = 'bnd-0431'
  const BACK = { bundleIds: [BUNDLE], toOperationId: 'op-4', kind: 'BACK' as const, reason: 'REDO' as const }
  const NOTE = { code: BASKET, fromDept: null, toDept: null }

  it('online: tick, tick, then send back — the office logs both ticks before the move', async () => {
    const the = office()
    const queue = await phone(the)
    await tickQuality(queue, { code: BASKET, workOrderOperationId: OP, stepCode: 'stitch' })
    await tickQuality(queue, { code: BASKET, workOrderOperationId: OP, stepCode: 'size' })
    // The tiles are green, the ticks still on their way.
    expect(the.log).toEqual([])
    const sent = await moveBaskets(the.api, queue, true, BACK, NOTE, ticksOf(BASKET))
    expect(sent.kept).toBeNull()
    expect(sent.answer).toEqual({ ok: true, value: { groupId: 'group-online', moved: 1, stay: 0, stayWords: [] } })
    expect(the.log).toEqual([`tick ${BASKET} stitch`, `tick ${BASKET} size`, `move ${BUNDLE} BACK`])
    expect(the.posts.at(-1)).toBe('/production/baskets/move')
  })

  it('the sync down (the office out of reach): the move is kept on the phone BEHIND the ticks, then sent with them in order', async () => {
    const the = office()
    const queue = await phone(the)
    the.state.down = true
    await tickQuality(queue, { code: BASKET, workOrderOperationId: OP, stepCode: 'stitch' })
    await tickQuality(queue, { code: BASKET, workOrderOperationId: OP, stepCode: 'size' })
    const sent = await moveBaskets(the.api, queue, true, BACK, NOTE, ticksOf(BASKET))
    expect(sent.answer).toBeNull()
    expect(sent.kept).toMatchObject({ kind: 'production.baskets.move', payload: BACK, state: 'waiting', seq: 3 })
    expect(the.posts).not.toContain('/production/baskets/move')
    expect(kept(queue).map(([seq, kind]) => [seq, kind])).toEqual([
      [1, 'production.checklist.tick'],
      [2, 'production.checklist.tick'],
      [3, 'production.baskets.move'],
    ])
    the.state.down = false
    await queue.sync()
    expect(the.log).toEqual([`tick ${BASKET} stitch`, `tick ${BASKET} size`, `move ${BUNDLE} BACK`])
    expect(kept(queue).map(([, , , state]) => state)).toEqual(['recorded', 'recorded', 'recorded'])
  })

  it('only the ticks\' send fails (a busy office) while the move\'s route would answer: the move is still kept behind them', async () => {
    const the = office()
    const queue = await phone(the)
    the.state.syncFails = true
    await tickQuality(queue, { code: BASKET, workOrderOperationId: OP, stepCode: 'stitch' })
    const sent = await moveBaskets(the.api, queue, true, BACK, NOTE, ticksOf(BASKET))
    expect(sent.answer).toBeNull()
    expect(sent.kept?.seq).toBe(2)
    expect(the.posts).not.toContain('/production/baskets/move')
    the.state.syncFails = false
    await queue.sync()
    expect(the.log).toEqual([`tick ${BASKET} stitch`, `move ${BUNDLE} BACK`])
  })

  it('another basket\'s ticks hold nothing: the send back goes online at once (no send first)', async () => {
    const the = office()
    const queue = await phone(the)
    queue.setOnline(false)
    await tickAll(queue, OTHER_BASKET)
    const sent = await moveBaskets(the.api, queue, true, BACK, NOTE, ticksOf(BASKET))
    expect(sent.answer?.ok).toBe(true)
    expect(the.posts).toEqual(['/production/baskets/move'])
    expect(the.log).toEqual([`move ${BUNDLE} BACK`])
  })

  it('what the send back follows is the basket\'s ticks only (not its other kept acts), and the page passes it for BACK only', () => {
    const item = (kind: QueueItem['kind'], code: string): QueueItem => ({ clientEventId: `evt-${kind}`, seq: 1, kind, payload: { code }, occurredAt: NOW, workerId: ADA, deviceId: DEVICE, state: 'waiting', attempts: 0, refusal: null, recordedAt: null, result: null, numbered: null })
    expect(ticksOf(BASKET)(item('production.checklist.tick', BASKET))).toBe(true)
    expect(ticksOf(BASKET)(item('production.checklist.tick', OTHER_BASKET))).toBe(false)
    expect(ticksOf(BASKET)(item('production.scan.start', BASKET))).toBe(false)
    const page = readFileSync(new URL('./page/BasketPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("const after = kind === 'BACK' ? ticksOf(view.basket.code) : undefined")
    expect(page).toContain('toDept: recordDeptOf(to) }, after)')
  })
})
