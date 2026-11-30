import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { FloorSyncKind } from '@nexus/factory-domain/floor-sync/kinds'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError, networkError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { QueueItem } from '../../queue/model'
import { reportDone } from '../api'
import { CUTTING, STITCHING } from '../fixtures'
import { deptOf } from '../model'
import { doneEntryOf, runDoneUndo, type DoneUndoQueue, type DoneWay } from './done'
import { doneTargetOf, doneUndoSaid, GIVE_UNDO_MS, UndoStore, type DoneEntry } from './store'
import { UndoBar } from './view/UndoBar'

/**
 * owr-s5-10 step 2 (written, run at the end: Owner rule) — a worker's Done gets its Undo (look row W-14: Done went through, but no
 * bar at the foot and no Undo at all). The design: P/core.js:575 done() → remember(b) → P/fsteps.js:113 fundoBar() draws the foot bar
 * "basket · from → to · Undo · ×" (P/floor.js:122 fl-foot); walk 14 "On the home screen press Undo (the bar at the foot): it is back".
 * Taps: Done → home (1), Undo from the home (1) — as the design. The Undo is the scans' own take-back of the report (no second path),
 * inside the same Undo time as a give nobody held (GIVE_UNDO_MS, a few seconds before the server's own end).
 */

const DONE: DoneEntry = { kind: 'done', scanId: 'scan-1', code: 'B-0405', from: deptOf(CUTTING, 'en'), to: deptOf(STITCHING, 'en'), toReady: false }

type Call = { readonly method: HttpMethod; readonly path: string; readonly body: unknown; readonly key: string | undefined }

/** A made-up office: it records each write and answers with `answer(path)` (an Error is thrown, as the client throws). */
function office(answer: (path: string) => unknown) {
  const calls: Call[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    calls.push({ method, path, body: options.body, key: options.idempotencyKey })
    const out = answer(path)
    if (out instanceof Error) throw out
    return (options.schema ? options.schema.parse(out) : out) as T
  }
  const api: ApiClient = {
    request,
    get: (path, options) => request('GET', path, options),
    post: (path, options) => request('POST', path, options),
    bytes: async () => {
      throw new Error('no files here')
    },
  }
  return { api, calls }
}

/** A made-up queue: what the sync recorded so far (`items`), what was kept, and how often it was asked to send. */
function phone(items: Pick<QueueItem, 'clientEventId' | 'state' | 'result'>[] = [], onSync?: (items: Pick<QueueItem, 'clientEventId' | 'state' | 'result'>[]) => void) {
  const kept: { kind: FloorSyncKind; payload: Readonly<Record<string, unknown>>; clientEventId: string | undefined }[] = []
  let syncs = 0
  const queue: DoneUndoQueue = {
    enqueue: async (kind: FloorSyncKind, payload: Readonly<Record<string, unknown>>, clientEventId?: string) => {
      kept.push({ kind, payload, clientEventId })
      return { clientEventId: clientEventId ?? 'kept-1', kind, payload, state: 'waiting', result: null } as unknown as QueueItem
    },
    getSnapshot: () => ({ items }) as unknown as ReturnType<DoneUndoQueue['getSnapshot']>,
    sync: async () => {
      syncs++
      onSync?.(items)
    },
  }
  return { queue, kept, syncs: () => syncs }
}

const refusal = (code: string) => new ApiError('conflict', 409, 'conflict', 'English words', null, [{ path: `refusal/${code}`, message: 'English words' }, { path: 'fix', message: 'Ask a correction instead.' }])
const UNDONE = { scan: { id: 'undo-1' }, replayed: false }

const draw = (element: ReactElement, locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, element))

describe('owr-s5-10: the undo store keeps a Done', () => {
  it('a Done is the bar\'s entry; its Undo time ends with a give\'s (GIVE_UNDO_MS), then the bar keeps it without Undo', () => {
    vi.useFakeTimers()
    try {
      const store = new UndoStore()
      store.put('w1', DONE)
      expect(store.getSnapshot().entry).toMatchObject({ kind: 'done', scanId: 'scan-1', code: 'B-0405', personId: 'w1' })
      vi.advanceTimersByTime(GIVE_UNDO_MS - 1)
      expect(store.getSnapshot().entry).not.toHaveProperty('expired', true)
      vi.advanceTimersByTime(1)
      expect(store.getSnapshot().entry).toMatchObject({ kind: 'done', expired: true })
      // An older Done's end never touches the newer entry.
      store.put('w1', { ...DONE, code: 'B-0406' })
      vi.advanceTimersByTime(GIVE_UNDO_MS - 10)
      store.put('w1', { ...DONE, code: 'B-0407' })
      vi.advanceTimersByTime(20)
      expect(store.getSnapshot().entry).toMatchObject({ kind: 'done', code: 'B-0407' })
      expect(store.getSnapshot().entry).not.toHaveProperty('expired', true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a second Undo does nothing false: after "undone" the bar is gone; "too late" closes it and says so', () => {
    const store = new UndoStore()
    store.put('w1', DONE)
    store.finish('undone')
    expect(store.getSnapshot()).toMatchObject({ entry: null, said: null, changes: 1 })
    store.put('w1', DONE)
    store.finish('doneLate')
    expect(store.getSnapshot()).toMatchObject({ entry: null, said: 'doneLate', changes: 1 })
    // A Done still waiting on the phone keeps the bar for a later Undo (as a move).
    store.put('w1', { ...DONE, scanId: null, kept: 'c1' })
    store.finish('waiting')
    expect(store.getSnapshot()).toMatchObject({ entry: { kind: 'done', kept: 'c1' }, said: 'waiting' })
    // Another person on the phone sees nothing of it.
    store.forget('w2')
    expect(store.getSnapshot().entry).toBeNull()
  })
})

describe('owr-s5-10: the foot bar shows a Done', () => {
  it('the basket, from → to (the departments\' pills), Undo and the cross; Ready to ship when it went there', () => {
    const html = draw(createElement(UndoBar, { model: { entry: DONE, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html).toContain('B-0405')
    expect(html.indexOf('Cutting')).toBeGreaterThan(0)
    expect(html.indexOf('Cutting')).toBeLessThan(html.indexOf('Stitching'))
    expect(html).toContain('>Undo<')
    expect(html).toContain('lucide-rotate-ccw')
    expect(html).toContain('aria-label="Close"')
    const ready = draw(createElement(UndoBar, { model: { entry: { ...DONE, to: null, toReady: true }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(ready).toContain('Ready to ship')
  })

  it('a Done whose Undo time is over: what was done, with only the cross', () => {
    const html = draw(createElement(UndoBar, { model: { entry: { ...DONE, expired: true }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html).toContain('B-0405')
    expect(html).not.toContain('>Undo<')
    expect(html).toContain('aria-label="Close"')
  })

  it('"too late" for a Done says its own words in every language (no key shown)', () => {
    for (const locale of LOCALES) {
      const html = draw(createElement(UndoBar, { model: { entry: null, busy: false, said: 'doneLate' }, onUndo: () => undefined, onClose: () => undefined }), locale)
      const words = messagesFor(locale, ['floor-basket'])['floor-basket']!['undo.doneLate']!
      expect(words.length).toBeGreaterThan(0)
      expect(html).toContain(words.replace(/'/g, '&#x27;'))
      expect(html).not.toContain('undo.doneLate')
    }
    expect(messagesFor('ur', ['floor-basket'])['floor-basket']!['undo.doneLate']).not.toBe(messagesFor('en', ['floor-basket'])['floor-basket']!['undo.doneLate'])
  })
})

describe('owr-s5-10: the Undo of a Done sends the scans\' own take-back', () => {
  it('online: POST /production/scans/:scanId/undo, its client id as the Idempotency-Key → undone', async () => {
    const fake = office(() => UNDONE)
    const { queue, kept } = phone()
    expect(await runDoneUndo(fake.api, queue, true, DONE)).toBe('undone')
    expect(fake.calls).toHaveLength(1)
    const [call] = fake.calls
    expect(call).toMatchObject({ method: 'POST', path: '/production/scans/scan-1/undo' })
    const body = call!.body as { clientScanId: string }
    expect(Object.keys(body)).toEqual(['clientScanId'])
    expect(call!.key).toBe(body.clientScanId)
    expect(kept).toEqual([])
  })

  it('the server\'s refusals: too late → doneLate; the next step took it (or a later report) → moved; else failed', async () => {
    for (const [code, said] of [['UNDO_TOO_LATE', 'doneLate'], ['NEXT_REPORTED', 'moved'], ['VOIDED_ALREADY', 'moved'], ['NOT_LAST', 'moved'], ['NOT_YOURS', 'failed'], ['WORK_ORDER_NOT_OPEN', 'failed']] as const) {
      const fake = office(() => refusal(code))
      expect(await runDoneUndo(fake.api, phone().queue, true, DONE)).toBe(said)
    }
    expect(doneUndoSaid({ kind: 'conflict', message: null })).toBe('moved')
    expect(doneUndoSaid({ kind: 'notFound' })).toBe('moved')
    expect(doneUndoSaid({ kind: 'offline' })).toBe('failed')
  })

  it('an expired Undo sends nothing and says too late', async () => {
    const fake = office(() => UNDONE)
    const { queue, kept } = phone()
    expect(await runDoneUndo(fake.api, queue, true, { ...DONE, expired: true })).toBe('doneLate')
    expect(fake.calls).toEqual([])
    expect(kept).toEqual([])
  })

  it('no network: the Undo is kept on the phone (production.scan.undo with the report), under the try\'s id', async () => {
    const fake = office(() => networkError(new TypeError('Failed to fetch')))
    const { queue, kept } = phone()
    expect(await runDoneUndo(fake.api, queue, true, DONE)).toBe('kept')
    expect(kept).toEqual([{ kind: 'production.scan.undo', payload: { scanId: 'scan-1' }, clientEventId: (fake.calls[0]!.body as { clientScanId: string }).clientScanId }])
    // Offline from the start: no try, kept at once.
    const quiet = office(() => UNDONE)
    const offline = phone()
    expect(await runDoneUndo(quiet.api, offline.queue, false, DONE)).toBe('kept')
    expect(quiet.calls).toEqual([])
    expect(offline.kept.map((one) => one.kind)).toEqual(['production.scan.undo'])
  })

  it('a Done kept on the phone: waits while not sent (sent first when online); once recorded, its report — or a second Done\'s move — is taken back', async () => {
    const keptDone: DoneEntry = { ...DONE, scanId: null, kept: 'c1' }
    // Not sent, and no network: the bar says it waits, nothing goes.
    const none = office(() => UNDONE)
    const waiting = phone([{ clientEventId: 'c1', state: 'waiting', result: null }])
    expect(await runDoneUndo(none.api, waiting.queue, false, keptDone)).toBe('waiting')
    expect(none.calls).toEqual([])
    expect(waiting.syncs()).toBe(0)
    // Online: sent first; the sync records the report, then its Undo goes.
    const fake = office(() => UNDONE)
    const sending = phone([{ clientEventId: 'c1', state: 'waiting', result: null }], (items) => items.splice(0, 1, { clientEventId: 'c1', state: 'recorded', result: { type: 'OperationScan', id: 'scan-9' } }))
    expect(await runDoneUndo(fake.api, sending.queue, true, keptDone)).toBe('undone')
    expect(sending.syncs()).toBe(1)
    expect(fake.calls.map((call) => call.path)).toEqual(['/production/scans/scan-9/undo'])
    // A second Done the sync recorded as a forward move: the move's own Undo.
    const moved = office(() => ({ undone: 1, stay: 0 }))
    expect(await runDoneUndo(moved.api, phone([{ clientEventId: 'c1', state: 'recorded', result: { type: 'BasketMove', id: 'group-3' } }]).queue, true, keptDone)).toBe('undone')
    expect(moved.calls.map((call) => call.path)).toEqual(['/production/baskets/moves/group-3/undo'])
    // Refused by the office: it wrote nothing, there is nothing to take back.
    const refused = office(() => UNDONE)
    expect(await runDoneUndo(refused.api, phone([{ clientEventId: 'c1', state: 'refused', result: null }]).queue, true, keptDone)).toBe('failed')
    expect(refused.calls).toEqual([])
  })

  it('doneTargetOf: the report the office named; else what the sync recorded for the kept Done', () => {
    expect(doneTargetOf({ scanId: 's1' }, [])).toEqual({ kind: 'scan', scanId: 's1' })
    expect(doneTargetOf({ scanId: null, kept: 'c1' }, [{ clientEventId: 'c1', state: 'waiting', result: null }])).toEqual({ kind: 'waiting' })
    expect(doneTargetOf({ scanId: null, kept: 'c1' }, [{ clientEventId: 'c1', state: 'recorded', result: { type: 'OperationScan', id: 's2' } }])).toEqual({ kind: 'scan', scanId: 's2' })
    expect(doneTargetOf({ scanId: null, kept: 'c1' }, [{ clientEventId: 'c1', state: 'recorded', result: { type: 'BasketMove', id: 'g1' } }])).toEqual({ kind: 'move', groupId: 'g1' })
    expect(doneTargetOf({ scanId: null, kept: 'c1' }, [])).toEqual({ kind: 'none' })
    expect(doneTargetOf({ scanId: null }, [])).toEqual({ kind: 'none' })
  })
})

/**
 * owr-s5-11 step 2 (written, run at the end: Owner rule) — a SECOND Done answered online (a hand move put the basket back on a step it
 * was reported at; Done writes a forward move, no report) gets its Undo bar too: the scans' report answer names the move's group
 * (`movedGroupId`), the Done entry keeps it, and its Undo is the move's own move-back (`POST /production/baskets/moves/:groupId/undo`,
 * the move entry's path: no second path). Taps and page length: as a first Done (Done → home, Undo on the foot bar).
 */
describe('owr-s5-11: a second Done answered online gets its Undo bar', () => {
  /** The server's report answers (A/modules/production/scans/contract.ts reportAnswer), every field. */
  const SECOND_DONE = { scan: null, replayed: false, moved: true, to: 'op-qc', movedGroupId: 'group-7' }
  const FIRST_DONE = { scan: { id: 'scan-1', serverTime: '2026-11-30T09:00:00.000Z' }, replayed: false, moved: false, to: null, movedGroupId: null }
  /** The move-back's answer (A/modules/production/baskets/contract.ts undoMovesContract), every field. */
  const MOVED_BACK = { groupId: 'undo-group-1', undone: 1, stay: 0, stayWords: [] }
  const WAY: DoneWay = { code: 'B-0405', from: deptOf(CUTTING, 'en'), to: deptOf(STITCHING, 'en'), toReady: false, pic: null }
  const SECOND: DoneEntry = { kind: 'done', scanId: null, groupId: 'group-7', ...WAY }

  it('the answer\'s zod reads movedGroupId: the group of a second Done, null for a first Done, absent from an older office', async () => {
    const body = { code: 'B-0405', workOrderOperationId: 'op-sew', good: 6 }
    const valueOf = (sent: Awaited<ReturnType<typeof reportDone>>) => (sent.answer && sent.answer.ok ? sent.answer.value : null)
    const second = await reportDone(office(() => SECOND_DONE).api, phone().queue, true, body)
    expect(second.kept).toBeNull()
    expect(valueOf(second)).toMatchObject({ scan: null, moved: true, movedGroupId: 'group-7' })
    const first = await reportDone(office(() => FIRST_DONE).api, phone().queue, true, body)
    expect(valueOf(first)).toMatchObject({ scan: { id: 'scan-1' }, moved: false, movedGroupId: null })
    const older = await reportDone(office(() => ({ scan: { id: 'scan-2', serverTime: '2026-11-30T09:00:00.000Z' }, replayed: false, moved: false })).api, phone().queue, true, body)
    expect(valueOf(older)).toMatchObject({ scan: { id: 'scan-2' }, moved: false })
    expect(valueOf(older)?.movedGroupId).toBeUndefined()
  })

  it('doneEntryOf: a second Done online puts the Done entry with the group; a first Done its report; a kept Done its client id', () => {
    expect(doneEntryOf({ scanId: null, groupId: 'group-7', kept: null }, WAY)).toEqual(SECOND)
    expect(doneEntryOf({ scanId: 'scan-1', groupId: null, kept: null }, WAY)).toEqual({ kind: 'done', scanId: 'scan-1', ...WAY })
    expect(doneEntryOf({ scanId: null, groupId: null, kept: 'c1' }, WAY)).toEqual({ kind: 'done', scanId: null, kept: 'c1', ...WAY })
    // Ready to ship: the bar says so.
    expect(doneEntryOf({ scanId: null, groupId: 'group-7', kept: null }, { ...WAY, to: null, toReady: true })).toMatchObject({ groupId: 'group-7', to: null, toReady: true })
    // Nothing to take back: no entry, no bar.
    expect(doneEntryOf({ scanId: null, groupId: null, kept: null }, WAY)).toBeNull()
  })

  it('the store keeps it; the same foot bar shows code, from → to, Undo and the cross', () => {
    const store = new UndoStore()
    store.put('w1', SECOND)
    expect(store.getSnapshot().entry).toMatchObject({ kind: 'done', scanId: null, groupId: 'group-7', code: 'B-0405', personId: 'w1' })
    const html = draw(createElement(UndoBar, { model: { entry: SECOND, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html).toContain('B-0405')
    expect(html.indexOf('Cutting')).toBeGreaterThan(0)
    expect(html.indexOf('Cutting')).toBeLessThan(html.indexOf('Stitching'))
    expect(html).toContain('>Undo<')
    expect(html).toContain('aria-label="Close"')
  })

  it('its Undo sends the move-back of that group (online, the client id as the Idempotency-Key) → undone; nobody hits the scans\' undo', async () => {
    expect(doneTargetOf(SECOND, [])).toEqual({ kind: 'move', groupId: 'group-7' })
    const fake = office(() => MOVED_BACK)
    const { queue, kept } = phone()
    expect(await runDoneUndo(fake.api, queue, true, SECOND)).toBe('undone')
    expect(fake.calls).toHaveLength(1)
    const [call] = fake.calls
    expect(call).toMatchObject({ method: 'POST', path: '/production/baskets/moves/group-7/undo' })
    const body = call!.body as { clientEventId: string }
    expect(Object.keys(body)).toEqual(['clientEventId'])
    expect(call!.key).toBe(body.clientEventId)
    expect(kept).toEqual([])
  })

  it('somebody moved it since → moved; no network → the move-back is kept (production.baskets.moveUndo with the group); expired → nothing sent', async () => {
    expect(await runDoneUndo(office(() => ({ ...MOVED_BACK, undone: 0, stay: 1, stayWords: ['B-0405: someone moved it since.'] })).api, phone().queue, true, SECOND)).toBe('moved')
    const lost = office(() => networkError(new TypeError('Failed to fetch')))
    const offline = phone()
    expect(await runDoneUndo(lost.api, offline.queue, true, SECOND)).toBe('kept')
    expect(offline.kept).toEqual([{ kind: 'production.baskets.moveUndo', payload: { groupId: 'group-7' }, clientEventId: (lost.calls[0]!.body as { clientEventId: string }).clientEventId }])
    const late = office(() => MOVED_BACK)
    const quiet = phone()
    expect(await runDoneUndo(late.api, quiet.queue, true, { ...SECOND, expired: true })).toBe('doneLate')
    expect(late.calls).toEqual([])
    expect(quiet.kept).toEqual([])
  })
})
