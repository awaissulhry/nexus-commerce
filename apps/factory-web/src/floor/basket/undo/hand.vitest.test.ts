import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError, networkError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { QueueItem } from '../../queue/model'
import type { DoneUndoQueue } from './done'
import { forPersonSaid, runGiveUndo, runStartForUndo, runTakeBackUndo } from './hand'
import { SCAN_UNDO_MS, UndoStore, type GiveEntry, type StartForEntry, type TakeBackEntry, type UndoEntry } from './store'
import { UndoBar, undoFloatWords } from './view/UndoBar'

/**
 * S5 N25 (owner round 2026-12-17: "one Undo for each act") — the Undo of the team leader's hand acts: a give goes back to the person the
 * answer named (or to nobody), a whole order in ONE, a take back gives again, a Start for has its own undo. Made-up people and office.
 */

const GIVE: GiveEntry = { kind: 'give', code: 'B-0405', from: 'Petra Printer', to: 'Omar One', assignment: { id: 'as-1', version: 4 }, bundleId: 'bnd-1', backTo: 'w-1' }
const ORDER: GiveEntry = { kind: 'give', code: null, from: null, to: 'Omar One', group: { id: 'grp-1', count: 3 }, backTo: null }
const BACK: TakeBackEntry = { kind: 'takeBack', code: null, count: 2, from: 'Omar One', workerId: 'w-2', bundleIds: ['bnd-1', 'bnd-2'] }
const START: StartForEntry = { kind: 'startFor', scanId: 'scan-1', code: 'B-0405', to: 'Omar One' }
const ROW = { assignment: { id: 'as-1', version: 5, workerId: 'w-1' }, backTo: null }

function office(answer: (path: string, call: number) => unknown) {
  const calls: { path: string; body: unknown }[] = []
  const keys: (string | undefined)[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    calls.push({ path, body: options.body })
    keys.push(options.idempotencyKey)
    const out = answer(path, calls.length)
    if (out instanceof Error) throw out
    return (options.schema ? options.schema.parse(out) : out) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, calls, keys }
}
const refusal = (code: string) => new ApiError('conflict', 409, 'conflict', 'English words', null, [{ path: `refusal/${code}`, message: 'English words' }])
const queueOf = (items: Pick<QueueItem, 'clientEventId' | 'state' | 'result'>[], onSync?: () => void): DoneUndoQueue => ({ enqueue: async () => ({}) as QueueItem, getSnapshot: () => ({ items }) as unknown as ReturnType<DoneUndoQueue['getSnapshot']>, sync: async () => onSync?.() })

describe('S5 N25 — the Undo of a give', () => {
  it('over a give: back to the person the answer named (reassign); nobody before: taken back (the basket alone)', async () => {
    const over = office(() => ROW)
    expect(await runGiveUndo(over.api, GIVE)).toBe('undone')
    expect(over.calls).toEqual([{ path: '/production/dispatch/assignments/as-1/reassign', body: { version: 4, workerId: 'w-1' } }])
    const free = office(() => ({ removed: 'as-1', assignment: null, takenBack: ['bnd-1'] }))
    expect(await runGiveUndo(free.api, { ...GIVE, backTo: null })).toBe('undone')
    expect(free.calls).toEqual([{ path: '/production/dispatch/assignments/as-1/withdraw', body: { version: 4, bundleIds: ['bnd-1'] } }])
  })

  it('a give passed with "Do it anyway": its Undo touches the same basket and passes the same codes', async () => {
    const passed = { reason: 'Short today', codes: ['BASKET_OTHER_TEAM'] }
    const fake = office(() => ROW)
    await runGiveUndo(fake.api, { ...GIVE, passed })
    expect(fake.calls[0]!.body).toMatchObject({ override: passed })
  })

  it('a whole order: ONE undo of its group; nothing left to undo says somebody changed it', async () => {
    const fake = office(() => ({ undone: [{}, {}], changed: [] }))
    expect(await runGiveUndo(fake.api, ORDER)).toBe('undone')
    expect(fake.calls).toEqual([{ path: '/production/dispatch/give-groups/grp-1/undo', body: {} }])
    expect(await runGiveUndo(office(() => ({ undone: [], changed: [{}] })).api, ORDER)).toBe('moved')
  })

  it('changed meanwhile: "moved"; no network: it did not go, the bar stays', async () => {
    expect(await runGiveUndo(office(() => refusal('NOT_GIVEN')).api, GIVE)).toBe('moved')
    expect(await runGiveUndo(office(() => networkError(new TypeError('Failed to fetch'))).api, GIVE)).toBe('failed')
  })
})

describe('S5 N25 — Undo pressed again after a lost answer is the same Undo', () => {
  const lost = () => networkError(new TypeError('Failed to fetch'))

  it('the store gives each entry its key; a give, a whole order and a Start for send it every time', async () => {
    const store = new UndoStore()
    store.put('me', GIVE)
    const first = store.getSnapshot().entry!.actKey
    store.put('me', GIVE)
    expect(first).toBeTruthy()
    expect(store.getSnapshot().entry!.actKey).not.toBe(first)
    const fake = office((_path, call) => (call === 1 ? lost() : ROW))
    expect(await runGiveUndo(fake.api, { ...GIVE, actKey: 'key-00001' })).toBe('failed')
    expect(await runGiveUndo(fake.api, { ...GIVE, actKey: 'key-00001' })).toBe('undone')
    expect(fake.keys).toEqual(['key-00001', 'key-00001'])
    const order = office(() => ({ undone: [{}], changed: [] }))
    await runGiveUndo(order.api, { ...ORDER, actKey: 'key-00002' })
    expect(order.keys).toEqual(['key-00002'])
    const start = office(() => ({ undone: 'scan-2' }))
    await runStartForUndo(start.api, queueOf([]), true, { ...START, actKey: 'key-00003' })
    expect(start.keys).toEqual(['key-00003'])
  })

  it('a take back: it stops at the lost answer and the bar stays; pressed again, each basket keeps its own key', async () => {
    const fake = office((_path, call) => (call === 2 ? lost() : ROW))
    expect(await runTakeBackUndo(fake.api, { ...BACK, actKey: 'key-00004' })).toBe('failed')
    expect(await runTakeBackUndo(fake.api, { ...BACK, actKey: 'key-00004' })).toBe('undone')
    expect(fake.keys).toEqual(['key-00004.bnd-1', 'key-00004.bnd-2', 'key-00004.bnd-1', 'key-00004.bnd-2'])
  })
})

describe('S5 N25 — the Undo of a take back and of a Start for', () => {
  it('a take back: every basket given to the same person again; one that changed stays, the rest counts', async () => {
    const fake = office(() => ROW)
    expect(await runTakeBackUndo(fake.api, BACK)).toBe('undone')
    expect(fake.calls.map((call) => call.body)).toEqual([{ workerId: 'w-2', bundleIds: ['bnd-1'] }, { workerId: 'w-2', bundleIds: ['bnd-2'] }])
    expect(await runTakeBackUndo(office((_path, call) => (call === 1 ? refusal('NOTHING_TO_GIVE') : ROW)).api, BACK)).toBe('undone')
    expect(await runTakeBackUndo(office(() => refusal('NOTHING_TO_GIVE')).api, BACK)).toBe('moved')
  })

  it('a whole step taken back: the whole step again, no basket named; beside single baskets each is its own give with its own key', async () => {
    const fake = office(() => ROW)
    expect(await runTakeBackUndo(fake.api, { ...BACK, bundleIds: ['bnd-1'], wholeSteps: ['op-8'], actKey: 'key-00005' })).toBe('undone')
    expect(fake.calls.map((call) => call.body)).toEqual([{ workerId: 'w-2', bundleIds: ['bnd-1'] }, { workerId: 'w-2', workOrderOperationId: 'op-8' }])
    expect(fake.keys).toEqual(['key-00005.bnd-1', 'key-00005.op-8'])
  })

  it('a take back passed with "Do it anyway": the give back passes the same codes', async () => {
    const passed = { reason: 'Helping another line', codes: ['BASKET_OTHER_TEAM'] }
    const fake = office(() => ROW)
    expect(await runTakeBackUndo(fake.api, { ...BACK, passed })).toBe('undone')
    expect(fake.calls.map((call) => (call.body as { override?: unknown }).override)).toEqual([passed, passed])
  })

  it('a Start for: its own undo; kept on the phone it waits, and is sent first when the network is back; too late in the leader\'s words', async () => {
    const fake = office(() => ({ undone: 'scan-2' }))
    expect(await runStartForUndo(fake.api, queueOf([]), true, START)).toBe('undone')
    expect(fake.calls[0]!.path).toBe('/production/on-behalf/start/scan-1/undo')
    const items: Pick<QueueItem, 'clientEventId' | 'state' | 'result'>[] = [{ clientEventId: 'c1', state: 'waiting', result: null }]
    expect(await runStartForUndo(fake.api, queueOf(items), false, { ...START, scanId: null, kept: 'c1' })).toBe('waiting')
    expect(await runStartForUndo(fake.api, queueOf(items, () => void items.splice(0, 1, { clientEventId: 'c1', state: 'recorded', result: { type: 'OperationScan', id: 'scan-9' } })), true, { ...START, scanId: null, kept: 'c1' })).toBe('undone')
    expect(fake.calls[1]!.path).toBe('/production/on-behalf/start/scan-9/undo')
    expect(await runStartForUndo(fake.api, queueOf([]), true, { ...START, expired: true })).toBe('lateFor')
    expect(await runStartForUndo(office(() => refusal('UNDO_TOO_LATE')).api, queueOf([]), true, START)).toBe('lateFor')
    expect(forPersonSaid('doneLate')).toBe('lateFor')
    expect(forPersonSaid('undone')).toBe('undone')
  })
})

describe('S5 N25 — the bar', () => {
  const draw = (entry: UndoEntry, locale: (typeof LOCALES)[number] = 'en', said: 'lateFor' | null = null) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, createElement(UndoBar, { model: { entry, busy: false, said }, onUndo: () => undefined, onClose: () => undefined })))
  const DONE: UndoEntry = { kind: 'done', scanId: 's-1', code: 'B-0405', from: null, to: null, toReady: false, forPerson: 'Omar One' }

  it('says the act and whose it is, with ONE Undo', () => {
    expect(draw(ORDER)).toContain('3 baskets')
    expect(draw(BACK)).toContain('Taken back')
    expect(draw(START)).toContain('Started for')
    expect(draw(DONE)).toContain('Done for')
    for (const entry of [GIVE, ORDER, BACK, START, DONE]) {
      const html = draw(entry)
      expect(html.match(/>Undo</g)).toHaveLength(1)
      expect(html).toContain('Omar')
      for (const locale of LOCALES) expect(draw(entry, locale)).not.toMatch(/undo\.(way|float)/)
    }
  })

  it('the short floating line', () => {
    const tb = (key: string, params?: Readonly<Record<string, string | number>>) => `${key} ${JSON.stringify(params ?? {})}`
    expect(undoFloatWords(DONE, tb)).toContain('undo.float.doneFor')
    expect(undoFloatWords(START, tb)).toContain('undo.float.startedFor')
    expect(undoFloatWords(BACK, tb)).toContain('undo.float.takenBack')
    // Kept on the phone (no network): the line says so.
    expect(undoFloatWords({ ...START, scanId: null, kept: 'c1' }, tb)).toContain('homePage.flash.saved')
    expect(undoFloatWords({ ...(DONE as Extract<UndoEntry, { kind: 'done' }>), scanId: null, kept: 'c1' }, tb)).toContain('homePage.flash.saved')
  })

  it('Start for and Done for lose their Undo after the Undo time; a give and a take back keep it', () => {
    vi.useFakeTimers()
    try {
      const store = new UndoStore()
      for (const entry of [START, DONE, GIVE, ORDER, BACK]) {
        store.put('w-me', entry)
        vi.advanceTimersByTime(SCAN_UNDO_MS)
        const shown = store.getSnapshot().entry!
        expect('expired' in shown && shown.expired === true).toBe(entry.kind === 'startFor' || entry.kind === 'done')
        expect(draw(shown).includes('>Undo<')).toBe(entry.kind !== 'startFor' && entry.kind !== 'done')
      }
    } finally {
      vi.useRealTimers()
    }
  })
})
