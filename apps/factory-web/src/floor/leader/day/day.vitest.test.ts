import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError, networkError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { basketTeamSchema, type BasketTeam, type LeaderDayRead, type TeamRow } from '../../basket/api'
import { basketHome, STITCHING } from '../../basket/fixtures'
import { basketNameOf } from '../../basket/model'
import { runKeptShareUndo, runGiveUndo, runToldUndo } from '../../basket/undo/hand'
import { UndoStore, type GiveEntry, type ToldEntry } from '../../basket/undo/store'
import { UndoBar } from '../../basket/undo/view/UndoBar'
import type { QueueItem } from '../../queue/model'
import { FloorQueue } from '../../queue/queue'
import { memoryStorage } from '../../queue/storage'
import { handFrom, handPayload, HAND_NS } from '../handover'
import { HandoverBody } from '../view/HandoverWindowView'
import { shareOut } from './api'
import { answersOf, dayWord, forTomorrowOf, freeNow, fromNames, halfDoneOf, handFactsOf, holderKeyNow, holderNow, keptBaskets, lateCardsOf, lateChoicesOf, pressOf, refusedShare, SHARE_KIND, shareCount, sharePeopleOf, shareRowsOf, withPerson, withStops } from './model'
import { countsWaitingOf } from './counts-wait'
import { CountsWaitLines } from './view/CountsWaitLines'
import { DayPart, type DayModel } from './view/DayPart'
import { ToNameLines } from './view/ToNameLines'
import { teamToName } from './to-name'
import { ShareBody } from './view/ShareWindowView'

/** The team leader's day on the phone. Made-up people and baskets. */

const base = basketHome().here[0]!
const row = (id: string, more: Partial<TeamRow> = {}): TeamRow => ({ ...base, bundleId: `b-${id}`, code: `BN-7K-${id}-M`, state: 'WAITING', flags: { first: false, late: false, problem: false }, step: { operationId: 'op', department: STITCHING }, worker: null, size: '52', due: '2026-12-24', since: null, givenTo: null, ...more })
const DAY: LeaderDayRead = {
  moment: 'START',
  shift: { start: '2026-12-22T07:00:00.000Z', end: '2026-12-22T16:00:00.000Z' },
  today: '2026-12-22',
  here: 3,
  missing: 1,
  plan: { done: 4, open: 5 },
  shares: [{ bundleId: 'b-1', key: 'stan' }, { bundleId: 'b-2', key: 'omar' }, { bundleId: 'b-3', key: null }],
  waits: 3,
  offers: [{ key: 'petra', away: true, shares: [{ bundleId: 'b-4', key: 'stan' }] }, { key: 'stan', away: false, shares: [{ bundleId: 'b-5', key: 'omar' }] }],
  toName: [],
  mayBeLate: [{ bundleId: 'b-1', why: 'MAY', then: [] }, { bundleId: 'b-5', why: 'DAY_OVER', then: [] }],
  late: [],
}
const person = (key: string, more: Partial<BasketTeam['people'][number]> = {}): BasketTeam['people'][number] => ({ key, name: `${key[0]!.toUpperCase()}${key.slice(1)} Demo`, holds: null, signedIn: true, ...more })
const team = (day: Partial<LeaderDayRead> = {}): BasketTeam => ({
  team: { id: 't', name: 'Team Tilde' },
  numbers: { working: 1, given: 1, waiting: 3, late: 1, problem: 1 },
  forYou: [],
  orders: [{ salesOrderId: 'so', customerCode: 'SEED-C1', picture: null, baskets: [row('1', { due: '2026-12-22' }), row('2'), row('3', { due: '2026-12-23' }), row('4'), row('5', { state: 'WORKING', worker: { name: 'Stan Demo', mine: false } })] }],
  people: [person('tilde'), person('stan', { holds: { bundleId: 'b-5', code: 'BN-7K-5-M' } }), person('omar'), person('petra', { signedIn: false, given: ['BN-7K-4-M'] })],
  missing: 1,
  missingSet: false,
  ask: null,
  doneToday: 4,
  handover: null,
  day: { ...DAY, ...day },
})
const kept = (more: Partial<QueueItem> = {}): QueueItem => ({ clientEventId: 'evt-1', seq: 1, kind: SHARE_KIND, payload: { gives: [{ workerId: 'stan', bundleIds: ['b-1'] }] }, occurredAt: '2026-12-22T08:00:00.000Z', workerId: 'tilde', deviceId: 'd', state: 'waiting', attempts: 0, refusal: null, recordedAt: null, result: null, numbered: null, ...more })

describe('who gets which basket', () => {
  it('the proposal as rows; a name changed, one taken out; one press: each person once', () => {
    let rows = shareRowsOf(team(), { kind: 'waiting' })
    expect(rows.map((one) => [one.bundleId, one.to])).toEqual([['b-1', 'stan'], ['b-2', 'omar'], ['b-3', null]])
    expect(shareCount(rows)).toBe(2)
    rows = withPerson(withPerson(rows, 'b-3', 'stan'), 'b-2', 'omar')
    expect(pressOf(rows)).toEqual({ gives: [{ workerId: 'stan', bundleIds: ['b-1', 'b-3'] }], passOn: [] })
  })
  it('who is here first, the leader last of them; a missing person is offered nothing of their own', () => {
    expect(sharePeopleOf(team(), { kind: 'waiting' }, 'tilde').map((one) => one.key)).toEqual(['stan', 'omar', 'tilde', 'petra'])
    expect(sharePeopleOf(team(), { kind: 'away' }, 'tilde').map((one) => one.key)).toEqual(['stan', 'omar', 'tilde'])
  })
  it('the baskets of who is missing are passed on, named; the ones of a person who goes home alone', () => {
    const rows = shareRowsOf(team(), { kind: 'away' })
    expect(pressOf(rows)).toEqual({ gives: [{ workerId: 'stan', bundleIds: ['b-4'] }], passOn: [{ bundleId: 'b-4', workerId: 'petra' }] })
    expect(fromNames(team(), rows)).toEqual(['Petra'])
    expect(shareRowsOf(team(), { kind: 'person', key: 'stan' }).map((one) => one.bundleId)).toEqual(['b-5'])
  })
  it('a stopped basket says why and goes to nobody: the next press gives the others', () => {
    const rows = withStops(shareRowsOf(team(), { kind: 'waiting' }), [{ bundleId: 'b-1', name: 'B-1', stop: 'TAKEN', words: { en: '', it: '' } }])
    expect(rows[0]).toMatchObject({ to: null, stopped: { stop: 'TAKEN' } })
    expect(pressOf(rows).gives).toEqual([{ workerId: 'omar', bundleIds: ['b-2'] }])
  })
  it('who was quicker is named after a stopped press; picked again, the basket is taken from THAT person, not from the one the window showed first', () => {
    const read = team()
    expect(holderNow(read, 'b-5')).toBe('Stan Demo')
    expect(holderNow(read, 'b-1')).toBeNull()
    expect([holderKeyNow(read, 'b-5'), holderKeyNow(read, 'b-4'), holderKeyNow(read, 'b-1')]).toEqual(['stan', 'petra', null])
    const rows = withStops(shareRowsOf(read, { kind: 'away' }), [{ bundleId: 'b-4', name: 'B-4', stop: 'TAKEN', words: { en: '', it: '' } }])
    expect(pressOf(withPerson(rows, 'b-4', 'stan', 'omar')).passOn).toEqual([{ bundleId: 'b-4', workerId: 'omar' }])
    expect(pressOf(withPerson(shareRowsOf(read, { kind: 'away' }), 'b-4', 'omar', 'omar')).passOn).toEqual([{ bundleId: 'b-4', workerId: 'petra' }])
  })
  it('what waits on this phone is not shared out twice; what the office refused is told', () => {
    expect(shareRowsOf(team(), { kind: 'waiting' }, keptBaskets([kept()], 'tilde')).map((one) => one.bundleId)).toEqual(['b-2', 'b-3'])
    expect(keptBaskets([kept({ state: 'recorded' })], 'tilde').size).toBe(0)
    // Another leader's on a shared tablet hide nothing.
    expect(keptBaskets([kept()], 'other').size).toBe(0)
    const refused = kept({ state: 'refused', refusal: { id: 'r', code: 'SHARE_STOPPED', message: `Nothing was given. Somebody has ${basketNameOf('BN-7K-1-M')} now.`, fix: '', final: true } })
    expect(refusedShare([refused], 'tilde', team())).toEqual({ id: 'evt-1', code: 'SHARE_STOPPED', count: 1, names: [basketNameOf('BN-7K-1-M')] })
    expect(refusedShare([refused], 'other', team())).toBeNull()
  })
})

describe('midday and evening', () => {
  it('a free basket is given from its card, one that somebody has is put first', () => {
    expect(lateCardsOf(team()).map((card) => [card.basket.bundleId, card.free])).toEqual([['b-1', true], ['b-5', false]])
  })
  it('who is here with nothing, only while baskets wait', () => {
    expect(freeNow(team(), 'tilde', 3).map((one) => one.key)).toEqual(['omar'])
    expect(freeNow(team(), 'tilde', 0)).toEqual([])
  })
  it('half done is what somebody began; the rest waits for tomorrow, the first day first', () => {
    expect(halfDoneOf(team()).map((one) => one.bundleId)).toEqual(['b-5'])
    expect(forTomorrowOf(team()).map((one) => one.bundleId)).toEqual(['b-1', 'b-3', 'b-2', 'b-4'])
  })
  it('the days of "Will be late" are never over already; without a day only the number is said', () => {
    expect(lateChoicesOf('2026-12-22', '2026-12-22').map((one) => one.day)).toEqual(['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-27'])
    expect(lateChoicesOf('2026-12-20', '2026-12-22').map((one) => [one.days, one.day])).toEqual([[3, '2026-12-23'], [5, '2026-12-25']])
    expect(lateChoicesOf(null, '2026-12-22')[0]).toEqual({ days: 1, day: null })
    expect(lateChoicesOf('2026-12-01', '2026-12-22')[0]).toEqual({ days: 1, day: null })
  })
  it('the office’s answer stands until it was seen here; one that is open is no answer', () => {
    const late = { id: 'l1', bundleId: 'b-1', whole: false, code: 'x', days: 1, reason: 'MATERIAL' as const, state: 'CHANGED', day: '2026-12-23', toldAt: '2026-12-22T11:00:00.000Z', answeredAt: '2026-12-22T12:32:00.000Z' }
    const read = team({ late: [late, { ...late, id: 'l2', bundleId: 'b-2', state: 'OPEN', answeredAt: null }] })
    expect(answersOf(read, [])).toMatchObject([{ id: 'l1', moved: true, day: '2026-12-23' }])
    expect(answersOf(read, ['ANSWER:b-1:2026-12-22T12:32:00.000Z'])).toEqual([])
  })
  it('the day as the floor says it', () => {
    expect([dayWord('2026-12-22', '2026-12-22'), dayWord('2026-12-20', '2026-12-22'), dayWord(null, '2026-12-22')]).toEqual([{ today: true, over: false, words: '22/12' }, { today: false, over: true, words: '20/12' }, null])
  })
  it('a row says made to measure as yes or no, or with its paper: the read fits both', () => {
    for (const toMeasure of [true, false, null, { paper: true }]) {
      const read = team()
      const [order] = read.orders
      expect(basketTeamSchema.safeParse({ ...read, orders: [{ ...order!, baskets: [{ ...order!.baskets[0]!, toMeasure }] }] }).success, JSON.stringify(toMeasure)).toBe(true)
    }
  })
  it('an older server sends no day: the read still fits', () => {
    const { day: _day, ...older } = team()
    void _day
    expect(basketTeamSchema.parse(older).day).toBeUndefined()
  })
})

const dayModel = (more: Partial<DayModel> = {}, day: Partial<LeaderDayRead> = {}): DayModel => {
  const read = team(day)
  return { day: read.day!, name: 'Tilde', shares: 3, away: { names: ['Petra'], count: 1 }, keptCount: 0, refused: null, answers: [], told: [], late: lateCardsOf(read), free: freeNow(read, 'tilde', 3), half: halfDoneOf(read), tomorrow: forTomorrowOf(read), problems: 1, total: 5, canGive: true, canHandover: true, handedOver: null, read: null, online: true, busy: null, said: null, readAt: Date.parse('2026-12-22T12:10:00.000Z'), locale: 'en', ...more }
}
const NAMESPACES = ['floor', 'floor-basket', 'floor-board', 'floor-day', 'hand-acts', HAND_NS, 'floor-machine'] as const
const draw = (node: Parameters<typeof renderToString>[0], locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [...NAMESPACES]) }, node)).replace(/<!-- -->/g, '')
const page = (model: DayModel, locale?: (typeof LOCALES)[number]) => draw(createElement(DayPart, { model, onAction: () => undefined }), locale)
const taps = (html: string) => (html.match(/<button/g) ?? []).length

describe('the first screen', () => {
  it('a restricted basket at its check: two rows at most, a button only where somebody can be named; the window gets those people alone', () => {
    const row = (n: number, people: { key: string; name: string }[] = []) => ({ kind: n === 1 ? ('IN_LINE' as const) : ('CHECK' as const), bundleId: `b-${n}`, code: `BN-DEMO-${n}`, operationId: `op-${n}`, people })
    const quinn = { key: 'w-9', name: 'Quinn Demo' }
    for (const locale of LOCALES) {
      const html = draw(createElement(ToNameLines, { rows: [row(1, [quinn]), row(2), row(3, [quinn])], onName: () => undefined }), locale)
      expect(html.match(/<button/g)).toHaveLength(1)
      expect(html).not.toContain('Quinn Demo')
      expect(html).not.toContain('toName.')
    }
    expect(draw(createElement(ToNameLines, { rows: [], onName: () => undefined }))).toBe('')
    expect(draw(createElement(ToNameLines, { rows: [{ ...row(2, [quinn]), away: true }], onName: () => undefined }), 'en')).toContain('not signed in now')
    const pack = draw(createElement(ToNameLines, { rows: [{ ...row(2, [quinn]), kind: 'PACK' as const, operationId: undefined }], onName: () => undefined }), 'en')
    expect(pack).toContain('waits for Packing')
    expect(pack).toContain('no picture and no customer')
    expect(teamToName(team(), row(1, [quinn])).people.map((person) => person.name)).toEqual(['Quinn Demo'])
    // While nothing is cut the row has the work order's number, said as it is.
    expect(draw(createElement(ToNameLines, { rows: [{ ...row(1, [quinn]), code: 'WO-DEMO-7', uncut: true }], onName: () => undefined }))).toContain('WO-DEMO-7')
  })

  it('the number of missing people is a button that leads to where it is set; it names nobody, and the other numbers are none', () => {
    for (const locale of LOCALES) {
      const html = page(dayModel({ away: null }, { moment: 'START', missing: 2 }), locale)
      expect(html.match(/<button[^>]*fw-dy-stat/g)).toHaveLength(1)
      expect(html).toMatch(/<button[^>]*fw-dy-stat[^>]*><b>2<\/b>/)
    }
  })

  it('each moment asks one question and holds at most eight things to tap', () => {
    const start = page(dayModel())
    expect(start).toContain('Good morning, Tilde')
    expect(start).toContain('Share out 3 baskets')
    expect(start).toContain('Petra is not here today')
    // A site that names nobody has no proposal, and says that baskets wait.
    expect(page(dayModel({ shares: 0, away: null }, { waits: 3, shares: [] }))).toContain('3 baskets wait for a person.')
    expect(start).not.toContain('Hand over')
    const middle = page(dayModel({}, { moment: 'MIDDLE' }))
    expect(middle).toContain('4 of 9 are done')
    expect(middle).toContain('Will be late…')
    // Somebody's baskets wait because they are missing: that goes before who is free.
    expect(middle).not.toContain('Omar is free')
    expect(page(dayModel({ away: null }, { moment: 'MIDDLE' }))).toContain('Omar is free')
    // Something waits for an answer above: the page stays at eight things to tap.
    expect(draw(createElement(DayPart, { model: dayModel({ away: null }, { moment: 'MIDDLE' }), onAction: () => undefined, above: true }))).not.toContain('Omar is free')
    const end = page(dayModel({}, { moment: 'END' }))
    expect(end).toContain('Hand over')
    expect(end).toContain('For tomorrow')
    for (const html of [start, middle, end]) expect(taps(html)).toBeLessThanOrEqual(8)
  })
  it('who may not give sees no button that gives', () => {
    for (const moment of ['START', 'MIDDLE'] as const) {
      const html = page(dayModel({ canGive: false, shares: 0 }, { moment }))
      expect(html).not.toContain('Share out')
      expect(html).not.toContain('Give…')
      expect(html).not.toContain('To others…')
    }
  })
  it('kept on this phone is said as not sent; a refused one says that nothing was given', () => {
    expect(page(dayModel({ keptCount: 2 }))).toContain('2 baskets are not sent yet')
    expect(page(dayModel({ refused: { id: 'e', code: 'SHARE_STOPPED', count: 2, names: [] } }))).toContain('2 baskets were not given')
    expect(page(dayModel({ refused: { id: 'e', code: 'SHARE_STOPPED', count: 2, names: ['B-12'] } }))).toContain('2 baskets were not given: somebody changed B-12 first.')
  })
  it('every word stands in every language, and no number of one person is on the page', () => {
    for (const locale of LOCALES)
      for (const moment of ['START', 'MIDDLE', 'END'] as const) {
        const html = page(dayModel({ keptCount: 1 }, { moment }), locale)
        expect(html, locale).not.toMatch(/floor-day|(?:card|share|late|away|free)\.[a-z]+/)
      }
    const rows = shareRowsOf(team(), { kind: 'waiting' })
    const html = draw(createElement(ShareBody, { model: { open: true, title: '', lead: '', rows, people: sharePeopleOf(team(), { kind: 'waiting' }, 'tilde'), picking: 'b-1', count: 2, busy: false, said: null, online: false, today: '2026-12-22', locale: 'en', readAt: 0, holder: () => null, of: (row) => (row.from ? 'Petra' : null) }, onAction: () => undefined }))
    expect(html).toContain('not here')
    expect(html).toContain('It waits on this phone')
    expect(html).not.toMatch(/Stan<\/bdi>[^<]*\d/)
  })
})

function office(answer: (path: string) => unknown) {
  const calls: { path: string; key?: string }[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (method === 'GET') return {} as T
    calls.push({ path, ...(options.idempotencyKey ? { key: options.idempotencyKey } : {}) })
    const out = answer(path)
    if (out instanceof Error) throw out
    return (options.schema ? options.schema.parse(out) : out) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, calls }
}
const press = { gives: [{ workerId: 'stan', bundleIds: ['b-1'] }], passOn: [] }
const entry: GiveEntry = { kind: 'give', shared: true, code: null, from: null, to: '', backTo: null, group: { id: '', count: 1 } }
async function queueFor(api: ApiClient) {
  const queue = new FloorQueue(memoryStorage(), api)
  await queue.start()
  queue.setOnline(false)
  queue.setContext({ deviceId: 'd', workerId: 'tilde', numberKinds: [] })
  return queue
}

describe('with no network', () => {
  it('the press waits here under its own id; Undo throws it away and nothing is ever sent', async () => {
    const { api, calls } = office(() => ({}))
    const queue = await queueFor(api)
    const sent = await shareOut(api, queue, false, press, 'evt-share-1')
    expect(sent.kept?.clientEventId).toBe('evt-share-1')
    expect(await runKeptShareUndo(api, queue, false, { ...entry, kept: { clientEventId: 'evt-share-1', mayBeThere: false } })).toBe('undone')
    expect(queue.getSnapshot().items).toEqual([])
    expect(calls).toEqual([])
  })
  it('the answer got lost: it may be there, so Undo waits for the office and never says it is undone', async () => {
    const { api, calls } = office(() => networkError(new Error('down')))
    const queue = await queueFor(api)
    const sent = await shareOut(api, queue, true, press, 'evt-share-2')
    expect(calls).toEqual([{ path: '/production/dispatch/give', key: 'evt-share-2' }])
    expect(sent.kept?.clientEventId).toBe('evt-share-2')
    expect(await runKeptShareUndo(api, queue, false, { ...entry, kept: { clientEventId: 'evt-share-2', mayBeThere: true } })).toBe('waiting')
    expect(queue.getSnapshot().items).toHaveLength(1)
  })
  it('the bar stops saying that it waits: written, it is given with its group; refused, it goes', () => {
    const store = new UndoStore()
    const waits: GiveEntry = { ...entry, kept: { clientEventId: 'evt-1', mayBeThere: false } }
    store.put('tilde', waits)
    store.settle('another', 'grp-1')
    expect(store.getSnapshot().entry).toMatchObject({ kept: { clientEventId: 'evt-1' } })
    store.settle('evt-1', 'grp-1')
    expect(store.getSnapshot().entry).toMatchObject({ kind: 'give', shared: true, group: { id: 'grp-1', count: 1 } })
    expect(store.getSnapshot().entry).not.toHaveProperty('kept')
    store.put('tilde', waits)
    store.settle('evt-1', null)
    expect(store.getSnapshot().entry).toBeNull()
  })
  it('one of them stays: the Undo says how many came back and which one did not, never "all"', async () => {
    const group = { id: 'grp-9', count: 2, names: { 'b-1': 'B-1', 'b-2': 'B-2' } }
    const some = await runGiveUndo(office(() => ({ undone: ['b-1'], changed: ['b-2'] })).api, { ...entry, group })
    expect(some).toEqual({ kind: 'part', done: 1, stay: 1, names: ['B-2'] })
    expect(await runGiveUndo(office(() => ({ undone: ['b-1', 'b-2'], changed: [] })).api, { ...entry, group })).toBe('undone')
    const store = new UndoStore()
    store.put('tilde', { ...entry, group })
    store.finish(some as Parameters<UndoStore['finish']>[0])
    expect(store.getSnapshot()).toMatchObject({ entry: null, changes: 1, said: { stay: 1 } })
    for (const locale of LOCALES) {
      const bar = draw(createElement(UndoBar, { model: { entry: null, busy: false, said: store.getSnapshot().said }, onUndo: () => undefined, onClose: () => undefined }), locale)
      expect(bar, locale).toContain('B-2')
    }
    expect(draw(createElement(UndoBar, { model: { entry: null, busy: false, said: some as never }, onUndo: () => undefined, onClose: () => undefined }))).toContain('1 taken back. B-2 stays')
  })
  it('once the office wrote it, Undo takes its group back', async () => {
    const { api, calls } = office(() => ({ undone: ['b-1'], changed: [] }))
    const queue = { takeOut: async () => false, sync: async () => undefined, enqueue: async () => kept(), getSnapshot: () => ({ items: [kept({ state: 'recorded', result: { type: 'GiveGroup', id: 'grp-9' } })] }) as unknown as ReturnType<FloorQueue['getSnapshot']> }
    expect(await runKeptShareUndo(api, queue, true, { ...entry, kept: { clientEventId: 'evt-1', mayBeThere: false } })).toBe('undone')
    expect(calls.map((call) => call.path)).toEqual(['/production/dispatch/give-groups/grp-9/undo'])
  })
})

describe('told, and taken back', () => {
  const told: ToldEntry = { kind: 'told', what: 'late', toldId: 'late-1', code: 'BN-7K-1-M' }
  const queue = (items: QueueItem[] = [], out = false) => ({ takeOut: async () => out, sync: async () => undefined, enqueue: async () => kept(), getSnapshot: () => ({ items }) as unknown as ReturnType<FloorQueue['getSnapshot']> })
  it('each by its own way back: the warning, the note', async () => {
    const { api, calls } = office(() => ({}))
    expect(await runToldUndo(api, queue(), true, told)).toBe('undone')
    expect(await runToldUndo(api, queue(), true, { ...told, what: 'handover', toldId: 'note-1', code: null })).toBe('undone')
    expect(calls.map((call) => call.path)).toEqual(['/production/baskets/late/late-1/take-back', '/production/baskets/team/handover/note-1/take-back'])
  })
  it('too late is said as what happened: the office answered, the next leader read it', async () => {
    const no = (code: string) => office(() => new ApiError('conflict', 409, 'conflict', 'English', null, [{ path: `refusal/${code}`, message: 'English' }])).api
    expect(await runToldUndo(no('LATE_ANSWERED'), queue(), true, told)).toBe('answered')
    expect(await runToldUndo(no('NOTE_READ'), queue(), true, { ...told, what: 'handover' })).toBe('read')
    expect(await runToldUndo(office(() => networkError(new Error('down'))).api, queue(), true, told)).toBe('failed')
  })
  it('kept here: thrown away while it never left; written since: taken back there', async () => {
    const { api, calls } = office(() => ({}))
    const waits: ToldEntry = { ...told, toldId: null, kept: { clientEventId: 'evt-1', mayBeThere: false } }
    expect(await runToldUndo(api, queue([], true), false, waits)).toBe('undone')
    expect(calls).toEqual([])
    expect(await runToldUndo(api, queue([kept({ state: 'recorded', result: { type: 'FloorLateWarning', id: 'late-7' } })]), true, waits)).toBe('undone')
    expect(calls.map((call) => call.path)).toEqual(['/production/baskets/late/late-7/take-back'])
  })
})

describe('the handover', () => {
  const problem = { kind: 'PROBLEM' as const, bundleId: 'b-2', code: 'BN-7K-2-M', words: 'Machine', at: '2026-12-22T10:00:00.000Z' }
  const facts = handFactsOf({ ...team(), forYou: [problem] }, 0, () => 'Machine is broken')
  it('is filled in with what lies there; the note saved before keeps its words', () => {
    expect(handFrom(facts, null)).toEqual({ topics: ['PROBLEMS', 'HALF_DONE_BUNDLES'], text: '', voice: null })
    expect(handFrom(facts, { topics: ['MACHINES'], text: 'Needle 3 is slow.' })).toMatchObject({ topics: ['PROBLEMS', 'HALF_DONE_BUNDLES', 'MACHINES'], text: 'Needle 3 is slow.' })
    // Nothing lies there: said in words the leader may change, so one press is still enough.
    expect(handFrom({ half: [], problems: [], readAt: 0 }, null, 'Nothing is open.')).toEqual({ topics: [], text: 'Nothing is open.', voice: null })
  })
  it('a team without a line names none; a line is named as before', () => {
    expect(handPayload(null, handFrom(facts, null))).toEqual({ topics: ['PROBLEMS', 'HALF_DONE_BUNDLES'], text: null })
    expect(handPayload('line-1', handFrom(facts, null))).toMatchObject({ lineId: 'line-1' })
  })
  it('the window lists the baskets and the problem, and one press hands over', () => {
    const html = draw(createElement(HandoverBody, { draft: handFrom(facts, null), step: { recording: false, busy: false, failed: null }, online: true, facts, onAction: () => undefined }))
    expect(html).toContain('The next leader sees it first.')
    expect(html).toContain('Stan Demo')
    expect(html).toContain('Machine is broken')
    expect(html).toContain('Hand over')
  })
  it('the card says when it was handed over and when it was read, never by whom', () => {
    const note = { id: 'n', shiftDate: '2026-12-22', shiftLabel: 'Day', topics: [], text: null, writtenAt: '2026-12-22T17:02:00.000Z', voice: null, team: null, mine: true, seenAt: null }
    expect(page(dayModel({ handedOver: note }, { moment: 'END' }))).toContain('Not read yet.')
    expect(page(dayModel({ handedOver: { ...note, seenAt: '2026-12-22T21:05:00.000Z' } }, { moment: 'END' }))).toContain('Your note was read at 22:05.')
    expect(page(dayModel({ read: '2026-12-22T05:05:00.000Z' }))).toContain('Your note was read at 06:05.')
  })
})

describe('what the office says no to', () => {
  const refuse = async (issues: { path: string; message: string; label?: string }[]) => {
    const { api } = office(() => new ApiError('conflict', 409, 'conflict', 'English', null, issues))
    const sent = await shareOut(api, await queueFor(api), true, press, 'evt-share-3')
    return sent.answer && !sent.answer.ok ? sent.answer : null
  }
  it('a basket somebody took is named; a warning names its person and may be passed; a hard stop may not', async () => {
    expect((await refuse([{ path: 'basket/TAKEN/b-1', message: 'x', label: 'B-1' }]))?.stopped).toMatchObject([{ bundleId: 'b-1', stop: 'TAKEN' }])
    const asks = await refuse([{ path: 'override/NOT_QUALIFIED', message: 'x', label: 'Stan Demo' }])
    expect(asks?.warnings((key) => key)?.[0]?.words).toMatch(/^Stan Demo: /)
    const both = await refuse([{ path: 'override/NOT_QUALIFIED', message: 'x', label: 'Stan Demo' }, { path: 'override/NOT_QUALIFIED', message: 'x', label: 'Omar Demo' }])
    expect(both?.warnings((key) => key)).toEqual([{ code: 'NOT_QUALIFIED', words: 'Stan Demo, Omar Demo: anyway.NOT_QUALIFIED' }])
    expect((await refuse([{ path: 'refusal/RESTRICTED_OTHER_TEAM', message: 'x' }]))?.warnings((key) => key)).toBeNull()
  })
})

describe('a new count waits for a yes', () => {
  const ask = (id: string, own: boolean, good = 38) => ({ id, version: 1, at: '2026-12-22T09:00:00.000Z', workOrder: { id: 'wo', number: 'WO-1' }, bundle: { id: `b-${id}`, code: `BN-7K-${id}-M` }, operation: { seq: 10, name: 'Stitching' }, station: null, line: null, recorded: { good: 40, scrap: 0, rework: 0, at: '2026-12-22T08:00:00.000Z' }, asked: { good, scrap: 40 - good, rework: 0 }, own })
  const drawn = (rows: Parameters<typeof countsWaitingOf>[0], locale: (typeof LOCALES)[number] = 'en') => draw(createElement(CountsWaitLines, { rows: countsWaitingOf(rows), onOpen: () => undefined }), locale)
  it('those this leader can answer stand first; their own is said without the press', () => {
    expect(countsWaitingOf([ask('1', true), ask('2', false), ask('3', false, 40)])).toEqual([
      { id: '2', code: 'BN-7K-2-M', pieces: { was: 40, now: 38 }, own: false },
      { id: '3', code: 'BN-7K-3-M', pieces: null, own: false },
      { id: '1', code: 'BN-7K-1-M', pieces: { was: 40, now: 38 }, own: true },
    ])
    expect(drawn([ask('2', false)], 'en')).toContain('A new count waits for your yes')
    expect(drawn([ask('2', false)], 'en').match(/<button/g)).toHaveLength(1)
    expect(drawn([ask('1', true)], 'en')).not.toContain('<button')
  })
  it('two rows at most, the others are counted; nothing waits: nothing is drawn', () => {
    for (const locale of LOCALES) expect(drawn(['1', '2', '3', '4'].map((id) => ask(id, false)), locale).match(/<button/g)).toHaveLength(2)
    expect(drawn(['1', '2', '3', '4'].map((id) => ask(id, false)), 'en')).toContain('2 more wait after these')
    expect(drawn([], 'en')).toBe('')
  })
})
