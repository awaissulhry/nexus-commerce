import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { catalogueFor, createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import type { ApiClient } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { phoneHead } from '../frame/phone-head'
import { mayBeAtWarehouse } from '../model'
import type { QueueItem } from '../queue/model'
import { readScan } from '../scan/scan-model'
import { WALK } from '../tasks/issue/picklist/fixtures'
import { stopKey, type Walk } from '../tasks/issue/picklist/model'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { BUSY, call, CUTTING, give, NOTHING, phoneFrame } from './fixtures'
import { GiveView, type GiveViewModel } from './give/GiveView'
import { callsInOrder, doneOf, giveLines, giveScan, linesInOrder, leftHere, refusedWords, shownFirst, togetherBody, togetherOf, todoOf, worksToHold } from './model'
import { amount, unitAlone } from './view/parts'
import { DepartmentTiles } from '../basket/home/view/DepartmentPick'
import { warehouseOpen } from './scan-open'
import { WarehouseHomeView, type WarehouseHomeModel } from './view/WarehouseHomeView'

const none: ReadonlySet<string> = new Set()
const draw = (locale: 'en' | 'it' | 'ur', node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(I18nProvider, { locale: locale === 'it' ? 'it' : 'en', messages: messagesFor(locale, [...FLOOR_NAMESPACES]) } as never, createElement(FloorWordsProvider, { locale } as never, node)))
const nothing = () => undefined
const home = (extra: Partial<WarehouseHomeModel> = {}, locale: 'en' | 'it' | 'ur' = 'en') => draw(locale, createElement(WarehouseHomeView, { model: { frame: phoneFrame({ locale }), state: 'ready', home: BUSY, all: true, ...extra }, onAction: nothing }))
const text = (html: string) => html.replaceAll('\u2060', '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('one list, the most urgent first', () => {
  it('material that waits, a delivery, goods on the floor, boxes, a shelf; work of which nothing is here stands last', () => {
    expect(todoOf(BUSY).map((entry) => (entry.kind === 'give' ? entry.row.workOrderId : entry.kind))).toEqual(['w-1', 'w-2', 'delivery', 'comesBack', 'putAway', 'send', 'count', 'w-0'])
    expect(todoOf(NOTHING)).toEqual([])
    // A part the person may not do is null, and not there.
    expect(todoOf({ ...BUSY, give: null, comesIn: null, comesBack: null, putAway: null, send: null, count: null })).toEqual([])
  })

  it('holds the next works ready for a place without network: who waits, then the list; never what is not here', () => {
    expect(worksToHold(BUSY)).toEqual(['w-1', 'w-2'])
    const rows = Array.from({ length: 9 }, (_, at) => give(`n-${at}`))
    expect(worksToHold({ calls: [call('c', { workOrderId: 'n-7' }), call('d', { workOrderId: 'n-8', givenAt: '2026-12-22T09:10:00.000Z' })], give: { rows, more: 0 } })).toEqual(['n-7', 'n-0', 'n-1', 'n-2'])
    expect(worksToHold({ calls: null, give: null })).toEqual([])
  })

  it('who got nothing yet waits first', () => {
    expect(callsInOrder([call('a', { givenAt: '2026-12-22T09:10:00.000Z' }), call('b')]).map((entry) => entry.id)).toEqual(['b', 'a'])
  })

  it('says each thing in words: what, where to, and what is not here', () => {
    const words = text(home())
    for (const said of ['Stitching waits for material', 'zip 60', 'Ran out', '4 minutes', 'Give it', 'Give material: B-0042', 'to Cutting', 'Not here: Lining (2.5 m)', 'A delivery is late', 'Demo Leather', 'Put away 1 thing', 'to B-02', '2 boxes to pack', 'Count shelf C-01', 'Not here: Zip 60 cm red (9 pcs)', '2 deliveries come on another day.']) expect(words, said).toContain(said)
  })

  it('two deliveries of one supplier show their number; what waits for Quality is not "not here"; what came without an order has its door', () => {
    const row = BUSY.comesIn!.rows[0]!
    const busy = { ...BUSY, comesIn: { ...BUSY.comesIn!, rows: [{ ...row, id: 'a', number: 'PO-1' }, { ...row, id: 'b', number: 'PO-2' }] }, give: { rows: [give('w-9', { missing: [{ itemId: 'i-1', name: 'Demo leather', colour: null, quantity: '148.0000', uom: 'FT2', waitsForQuality: true }] })], more: 0 } }
    const words = text(home({ home: busy, all: true }))
    for (const said of ['PO-1', 'PO-2', 'Here, but waits for Quality: Demo leather', 'Something came without an order']) expect(words, said).toContain(said)
    expect(words).not.toContain('Not here')
    expect(words).not.toContain('148')
  })

  it('a call is only read: no "I am coming", no "Solved" at the warehouse', () => {
    const words = text(home({ home: { ...NOTHING, calls: [call('c')] } }))
    expect(words).not.toMatch(/I am coming|Solved|I bring it/i)
    expect(text(home({ home: { ...NOTHING, calls: [call('c', { givenAt: '2026-12-22T09:10:00.000Z' })] } }))).toContain('Given at')
  })

  it('never says "nothing waits" while a part could not be read', () => {
    const words = text(home({ home: { ...NOTHING, unread: ['give'] } }))
    expect(words).toContain('This could not be read now: give material.')
    expect(words).not.toContain('Nothing waits now')
    expect(text(home({ home: NOTHING }))).toContain('Nothing waits now')
  })

  it('Italian and Urdu say it too, with no key on the screen', () => {
    expect(text(home({}, 'it'))).toContain('Dai materiale: B-0042')
    expect(text(home({}, 'ur'))).toContain('سامان دیں: B-0042')
    for (const locale of ['en', 'it', 'ur'] as const) expect(text(home({}, locale))).not.toMatch(/\b(calls|give|delivery|putAway|send|count|part)\.[a-z]/i)
  })
})

describe('give: a scan gives', () => {
  const read = (code: string) => readScan(code, '7K')
  const lot = WALK.stops[2]!

  it('the thing, or its shelf when one thing of the work lies there; a hide only by its own tag', () => {
    expect(giveScan(WALK, none, read(lot.lotCode!))).toEqual({ kind: 'give', stop: lot })
    expect(giveScan(WALK, none, read(lot.location.labelCode!))).toEqual({ kind: 'give', stop: lot })
    expect(giveScan(WALK, none, read(WALK.stops[0]!.location.code))).toEqual({ kind: 'scanTheThing', things: 1 })
  })

  it('what is on hold or on a closed shelf is not given, and says why', () => {
    expect(giveScan(WALK, none, read('LOT-DEMO-0040'))).toEqual({ kind: 'held', why: 'onHold' })
    expect(giveScan(WALK, none, read('A3-DMG-01'))).toEqual({ kind: 'held', why: 'blocked' })
  })

  it('a lot that is not on the list is asked at the office; the same thing scanned again is no second give', () => {
    expect(giveScan(WALK, none, read('LOT-OTHER-9'))).toEqual({ kind: 'other', code: 'LOT-OTHER-9' })
    expect(giveScan(WALK, new Set([stopKey(lot)]), read(lot.lotCode!)).kind).toBe('other')
  })

  it('counts what is here, what is short and why', () => {
    const lines = giveLines(WALK, none)
    const armour = lines.find((line) => line.name.startsWith('Protezione') && line.insteadOf === null)!
    // 80 of its own to pick, on hold; the approved substitute of 40 that lies there has a row of its own.
    expect(armour).toMatchObject({ quantity: 80, short: 80, held: 'onHold', done: false })
    expect(lines.find((line) => line.insteadOf === armour.name)).toMatchObject({ name: 'Protezione spalla EN 1621-1 L2 (demo)', quantity: 40, short: 0, done: false })
    expect(linesInOrder(lines).map((line) => line.stops.length > 0)).toEqual([true, true, true, false])
    const all: Walk = { ...WALK, stops: [], lines: WALK.lines.map((line) => ({ ...line, covered: true, toPick: '0.0000' })) }
    expect(doneOf(giveLines(all, none))).toEqual({ done: 3, all: 3 })
  })

  it('a substitute in another unit is never added to the own material; what is all replaced has only its substitute', () => {
    const sub = WALK.stops.find((stop) => stop.substitutionId !== null)!
    const line = WALK.lines.find((entry) => entry.key === sub.lineKey)!
    const leather = { ...sub, itemName: 'Demo goatskin', baseUom: 'FT2', quantity: '14.0000' }
    const walk = (extra: object): Walk => ({ ...WALK, lines: [{ ...line, itemName: 'Demo lining', baseUom: 'M', toIssue: '2.4000', substituted: '0.0000', toPick: '2.4000', covered: false, substitutes: [{ id: sub.substitutionId!, status: 'APPROVED', baseQuantity: '14.0000' }], ...extra }], stops: [leather] })
    expect(giveLines(walk({}), none).map((row) => [row.name, row.quantity, row.uom, row.insteadOf])).toEqual([['Demo lining', 2.4, 'M', null], ['Demo goatskin', 14, 'FT2', 'Demo lining']])
    const all = giveLines(walk({ substituted: '2.4000', toPick: '0.0000', covered: true }), none)
    expect(all.map((row) => [row.name, row.done])).toEqual([['Demo goatskin', false]])
    expect(giveLines(walk({ substituted: '2.4000', toPick: '0.0000', covered: true }), new Set([stopKey(leather)])).map((row) => row.done)).toEqual([true])
    // Given and read back: the office names it without a stop.
    const given = { ...walk({ substituted: '2.4000', toPick: '0.0000', covered: true, substitutes: [{ id: sub.substitutionId!, status: 'ISSUED', baseQuantity: '14.0000', substitute: { item: { name: 'Demo goatskin', baseUom: 'FT2' }, colour: null } }] }), stops: [] }
    expect(giveLines(given, none).map((row) => [row.name, row.done])).toEqual([['Demo goatskin', true]])
  })

  it('what is here and waits for Quality is said beside what is short', () => {
    const line = WALK.lines[0]!
    const walk: Walk = { ...WALK, stops: [], lines: [{ ...line, covered: false, toPick: '100.0000', substitutes: [], held: [{ reason: 'CR_VI_PENDING', onHand: '315.0000' }, { reason: 'REJECTED', onHand: '9.0000' }] }] }
    expect(giveLines(walk, none)[0]).toMatchObject({ short: 100, waiting: 315 })
  })

  it('what lies at a workshop is no shelf to walk to: it is short, the place by name, and its code is asked at the office', () => {
    const away: Walk = { ...WALK, stops: WALK.stops.map((stop) => (stop === lot ? { ...stop, location: { ...stop.location, kind: 'SUBCONTRACTOR', name: 'Made-up workshop' } } : stop)) }
    const line = giveLines(away, none).find((entry) => entry.key === lot.lineKey)!
    expect(line).toMatchObject({ awayAt: ['Made-up workshop'], short: Number(lot.quantity) })
    expect(line.stops).toEqual([])
    expect(giveScan(away, none, read(lot.lotCode!))).toEqual({ kind: 'other', code: lot.lotCode })
    expect(giveScan(away, none, read(lot.location.code)).kind).toBe('other')
  })

  it('an approved substitute nobody brought yet is still to give, also when the own material is all given', () => {
    const covered: Walk = { ...WALK, lines: WALK.lines.map((line) => ({ ...line, covered: true, toPick: '0.0000' })) }
    const of = (rows: ReturnType<typeof giveLines>) => rows.find((line) => line.insteadOf !== null)!
    expect(of(giveLines(covered, none))).toMatchObject({ quantity: 40, short: 0, done: false })
    const sub = WALK.stops.find((stop) => stop.substitutionId !== null)!
    expect(of(giveLines(covered, new Set([stopKey(sub)]))).done).toBe(true)
  })

  it('a substitute goes in one press, all of it: its hides together, a lot with its whole quantity', () => {
    const sub = WALK.stops.find((stop) => stop.substitutionId !== null)!
    const one = togetherOf(WALK, sub.substitutionId!)!
    expect(one).toMatchObject({ total: 40, hides: false, held: null })
    expect(togetherBody(one)).toEqual({ code: sub.lotCode, quantity: '40.0000', fromLocationId: sub.location.id })
    const with3 = (extra: (at: number) => object): Walk => ({ ...WALK, stops: [...WALK.stops.filter((stop) => stop !== sub), ...[1, 2, 3].map((at) => ({ ...sub, turn: 10 + at, quantity: '10.0000', ...extra(at) }))] })
    const hides = togetherOf(with3((at) => ({ lotId: 'lot-h', hideId: `h-${at}`, hideCode: `HD-${at}`, tracking: 'HIDE' })), sub.substitutionId!)!
    expect(hides).toMatchObject({ total: 30, hides: true, held: null })
    expect(togetherBody(hides)).toEqual({ hideIds: ['h-1', 'h-2', 'h-3'] })
    // On three shelves: from wherever it lies, still one press with all of it.
    const shelves = togetherOf(with3((at) => ({ location: { ...sub.location, id: `p-${at}` } })), sub.substitutionId!)!
    expect(togetherBody(shelves)).toEqual({ code: sub.lotCode, quantity: '30.0000' })
    // Never a part: less than was approved is here, a part is on hold, or it lies in several lots.
    const approved = (walk: Walk, baseQuantity: string): Walk => ({ ...walk, lines: walk.lines.map((line) => (line.key === sub.lineKey ? { ...line, substitutes: [{ id: sub.substitutionId!, status: 'APPROVED', baseQuantity }] } : line)) })
    expect(togetherOf(approved(WALK, '40.0000'), sub.substitutionId!)!.held).toBeNull()
    expect(togetherOf(approved(WALK, '55.0000'), sub.substitutionId!)!.held).toBe('notAll')
    expect(togetherOf(with3((at) => ({ location: { ...sub.location, id: `p-${at}` }, issuable: at !== 2 })), sub.substitutionId!)!.held).toBe('notAll')
    expect(togetherOf(with3((at) => ({ lotId: `lot-${at}` })), sub.substitutionId!)!.held).toBe('lots')
  })

  it('a substitute kept on the phone takes all its shelves from the list', () => {
    const sub = WALK.stops.find((stop) => stop.substitutionId !== null)!
    const walk: Walk = { ...WALK, stops: [...WALK.stops, { ...sub, turn: 20, location: { ...sub.location, id: 'p-2' } }] }
    const kept = { clientEventId: 's', seq: 1, kind: 'inventory.substitute.issue', workerId: 'w', occurredAt: '2026-11-12T09:20:00.000Z', state: 'waiting', refusal: null, result: null, payload: { substitutionId: sub.substitutionId, hideIds: ['h-1'] } } as unknown as QueueItem
    expect(leftHere(walk, [kept]).taken.size).toBe(2)
  })

  it('a part given with no network leaves the rest to give, on the same shelf', () => {
    const part = { clientEventId: 'e', seq: 1, kind: 'inventory.pick.issue', workerId: 'w', occurredAt: '2026-11-12T09:20:00.000Z', state: 'waiting', refusal: null, result: null, payload: { workOrderId: 'wo-1', code: lot.lotCode, fromLocationId: lot.location.id, quantity: '30.0000' } } as unknown as QueueItem
    const one = leftHere(WALK, [part])
    expect([...one.taken]).toEqual([])
    const line = giveLines(one.walk!, one.taken).find((entry) => entry.key === lot.lineKey)!
    expect(line).toMatchObject({ quantity: 66, short: 0, done: false })
    expect(line.stops.map((stop) => stop.quantity)).toEqual(['66.0000'])
    // The rest of it, scanned after: now it is whole.
    const two = leftHere(WALK, [part, { ...part, clientEventId: 'f', payload: { ...part.payload, quantity: '66.0000' } } as QueueItem])
    expect([...two.taken]).toEqual([stopKey(lot)])
  })

  it('a give kept on the phone is taken from the list, also after a reload; a refused one comes back', () => {
    const item = (extra: Partial<QueueItem>) => ({ clientEventId: 'e', seq: 1, kind: 'inventory.pick.issue', workerId: 'w', occurredAt: '2026-11-12T09:20:00.000Z', state: 'waiting', refusal: null, result: null, payload: { workOrderId: 'wo-1', code: lot.lotCode, fromLocationId: lot.location.id, quantity: '96.0000' }, ...extra }) as unknown as QueueItem
    expect([...leftHere(WALK, [item({})]).taken]).toEqual([stopKey(lot)])
    expect([...leftHere(WALK, [item({ state: 'refused' })]).taken]).toEqual([])
    expect([...leftHere(WALK, [item({ payload: { ...item({}).payload, workOrderId: 'wo-2' } })]).taken]).toEqual([])
    // Recorded before the list was read: the list knows it already.
    expect([...leftHere(WALK, [item({ state: 'recorded', occurredAt: '2026-11-12T09:00:00.000Z' })]).taken]).toEqual([])
  })
})

describe('the page Give', () => {
  const lines = linesInOrder(giveLines(WALK, none))
  const model = (extra: Partial<GiveViewModel> = {}): GiveViewModel => ({ frame: phoneFrame(), state: 'ready', head: { name: 'B-0042', product: 'Demo jacket', pieces: 12, to: CUTTING }, notOpen: false, lines, progress: doneOf(lines), said: null, scanHeld: false, open: null, other: null, told: {}, online: true, last: null, ...extra })
  const page = (extra: Partial<GiveViewModel> = {}, locale: 'en' | 'it' | 'ur' = 'en') => text(draw(locale, createElement(GiveView, { model: model({ frame: phoneFrame({ locale }), ...extra }), onAction: nothing })))

  it('a substitute is said before it is given, because it does not come back', () => {
    const sub = WALK.stops.find((stop) => stop.substitutionId !== null)!
    expect([shownFirst(sub), shownFirst(WALK.stops[0]!)]).toEqual([true, false])
  })

  it('says how far it is, the shelf of each thing, and at what is short what one can do', () => {
    const words = page()
    for (const said of ['0 of 4', 'instead of Protezione spalla EN 1621-1 L1', 'Bring it to', 'A1-STORE-01', '80 pairs not here.', 'It is on hold', 'Another lot', 'Tell the office', '4 more things']) expect(words, said).toContain(said)
  })

  it('"saved" is not "given": with no network it says so, and Undo waits', () => {
    const words = page({ online: false, last: { words: 'Lining · 96 m', waits: true, busy: false } })
    expect(words).toContain('Saved here:')
    expect(words).toContain('Undo needs the network')
    expect(page({ told: { [lines.find((line) => line.short > 0)!.key]: 'saved' } })).toContain('Saved on this phone, not sent yet')
  })

  it('work that is closed takes nothing: no camera, nothing to press', () => {
    const html = draw('en', createElement(GiveView, { model: model({ notOpen: true }), onAction: nothing }))
    expect(html).not.toContain('fw-bscan-cam')
    expect(text(html)).toContain('This work is closed.')
  })
})

describe('"Warehouse" in the window Department', () => {
  it('stands there only for who gives, receives or moves material, on a phone', () => {
    expect(mayBeAtWarehouse({ device: { mode: 'PHONE' }, permissions: ['inventory.issue'] })).toBe(true)
    expect(mayBeAtWarehouse({ device: { mode: 'PHONE' }, permissions: ['production.scan'] })).toBe(false)
    expect(mayBeAtWarehouse({ device: { mode: 'STATION' }, permissions: ['inventory.issue'] })).toBe(false)
    const tiles = (warehouse?: boolean) => text(draw('en', createElement(DepartmentTiles, { model: { current: null, open: true, departments: [], stations: null, problem: null, busy: false, ...(warehouse === undefined ? {} : { warehouse }) }, onAction: nothing })))
    expect(tiles()).not.toContain('Warehouse')
    expect(tiles(false)).toContain('Warehouse')
  })

  it('a person at the warehouse stands at no department; a department picked ends it', () => {
    phoneHead.reset()
    phoneHead.noteDepartment('w', CUTTING, true)
    phoneHead.noteWarehouse('w', true)
    expect(phoneHead.get()).toMatchObject({ warehouse: true, look: null })
    phoneHead.noteDepartment('w', null)
    expect(phoneHead.get().warehouse).toBe(true)
    phoneHead.noteDepartment('w', CUTTING, true)
    expect(phoneHead.get()).toMatchObject({ warehouse: false, look: CUTTING })
    phoneHead.reset()
  })
})

describe('a scan at the warehouse opens what is done with the thing there', () => {
  const api = (known: Readonly<Record<string, unknown>>) =>
    ({ get: async (path: string, options?: { query?: { code?: string } }) => { const key = `${path}${options?.query?.code ? `?${options.query.code}` : ''}`; if (key in known) return known[key]; throw new ApiError('not_found', 404, 'not_found', 'Not found') } }) as unknown as ApiClient
  const both = { give: true, move: true }

  it('a hide or a lot is in the hands: the next scan is its shelf; without the right to move it is only told what it is', async () => {
    const hide = readScan(WALK.stops[0]!.hideCode!, tenantTag('0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10'))
    expect(hide).toMatchObject({ kind: 'label', type: 'hide' })
    expect(await warehouseOpen(api({}), hide, both)).toEqual({ page: '/floor/move', code: WALK.stops[0]!.hideCode })
    expect(await warehouseOpen(api({}), hide, { give: true, move: false })).toBeNull()
  })

  it('what nobody knows, a badge and a label of another factory open nothing', async () => {
    expect(await warehouseOpen(api({}), readScan('NOBODY-1', '7K'), both)).toBeNull()
    expect(await warehouseOpen(api({}), { kind: 'badge', code: 'X' }, both)).toBeNull()
    expect(await warehouseOpen(api({}), { kind: 'otherFactory', code: 'X' }, both)).toBeNull()
  })
})

describe('"I am at the warehouse", the office\'s word after a new start of the app', () => {
  it('counts also when nothing else of the head was read yet; a pick made meanwhile is newer', () => {
    phoneHead.reset()
    phoneHead.answerWarehouse('worker-1', true, phoneHead.get().picks)
    expect(phoneHead.get()).toMatchObject({ person: 'worker-1', warehouse: true })
    phoneHead.reset()
    const asked = phoneHead.get().picks
    phoneHead.noteDepartment('worker-1', null, true)
    phoneHead.answerWarehouse('worker-1', true, asked)
    expect(phoneHead.get().warehouse).toBe(false)
    // Another person took the phone while the question was on its way.
    phoneHead.reset()
    phoneHead.noteDepartment('worker-2', null)
    phoneHead.answerWarehouse('worker-1', true, 0)
    expect(phoneHead.get()).toMatchObject({ person: 'worker-2', warehouse: false })
    phoneHead.reset()
  })

  it('a refusal is said in the language of the phone, never with the server\'s sentence', () => {
    for (const locale of ['en', 'it'] as const) {
      const [own, issue] = (['floor-warehouse', 'floor-issue'] as const).map((name) => createTranslator(locale, catalogueFor(locale, name, 'office')))
      for (const code of ['invalid', 'NOT_IN_WORK_ORDER', 'OTHER_COLOUR', 'QUALITY_HOLD', 'OVER_ISSUE', 'MORE_THAN_ON_HAND']) expect(refusedWords(code, own!, issue!), code).not.toBe(own!('refused.other'))
      expect(refusedWords('SOMETHING_NEW', own!, issue!)).toBe(own!('refused.other'))
    }
  })

  it('stood there last time: the list is open, the head names no place, and the page asks once', () => {
    phoneHead.reset()
    phoneHead.answerWarehouse('worker-1', true, 0, true)
    expect(phoneHead.get()).toMatchObject({ warehouse: true, warehouseAsks: true })
    expect(text(home({ asks: true }))).toContain('At the warehouse today?')
    expect(text(home())).not.toContain('At the warehouse today?')
    phoneHead.noteWarehouse('worker-1', true)
    expect(phoneHead.get()).toMatchObject({ warehouse: true, warehouseAsks: false })
    phoneHead.reset()
  })

  it('one pair, one set; two pairs', () => {
    const tu = createTranslator('en', catalogueFor('en', 'floor-issue', 'office'))
    expect([amount(tu, '1.0000', 'PAIR', 'en'), amount(tu, 2, 'PAIR', 'en'), amount(tu, 1, 'SET', 'en'), amount(tu, 1, 'PCS', 'en')]).toEqual(['1 pair', '2 pairs', '1 set', '1 pcs'])
    expect(amount(tu, '2.4000', 'M', 'ur')).toBe('\u20682.4 m\u2069')
    for (const locale of ['en', 'ur']) expect(unitAlone(tu, 200, 'PCS', locale)).toBe('pcs')
  })
})
