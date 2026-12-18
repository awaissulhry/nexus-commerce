import { describe, expect, it } from 'vitest'
import { AMOUNT_REFUSAL_WORDS } from '@nexus/factory-domain/sales/returns/amounts'
import { FACTORY_TOOK_OUT_WORDS } from '@nexus/factory-domain/sales/portal-returns/rules'
import type { ApiClient, HttpMethod, RequestOptions } from '../api/client'
import { ApiError, networkError } from '../api/errors'
import { catalogueFor } from '../i18n/messages'
import {
  amountRequest,
  NO_PICTURES,
  OFFICE_STATUS,
  officeGridSchema,
  officeHistoryOf,
  officeMayOf,
  officeNextOf,
  officeSheetOf,
  photoIdsIn,
  photoActRequest,
  photoOrderRequest,
  PICTURES_MAX,
  picturesLacking,
  picturesWanted,
  portalGridSchema,
  portalSheetOf,
  readHistory,
  readOfficeGrid,
  readPictures,
  readPortalGrid,
  readReasons,
  rowRequest,
  withMoney,
  withPhotoOrder,
  type Grid,
  type MoneyCell,
  type OfficeCan,
  type PortalGrid,
} from './api'
import { movedPhoto, type RowAt } from './model'
import { CHANGED_MEANWHILE, CHANGED_NOT_READ, FINAL_HELD, HELD, PORTAL_HELD, refusalWordsOf } from './refusals'
import { changedKeysOf, returnsActsOf, touchesReturns } from './use-returns-grid'

/** s4 (N28 · N30) — the data half of the returns sheet, pure: no network (a fake api), made-up people and amounts. */

const YES = { allowed: true, held: null }
const no = (en: string, it: string) => ({ allowed: false, held: { en, it } })
const w = (en: string, it = en) => ({ en, it })
const PRICE_FIELDS = new Set(['money', 'sums', 'notEqualCount', 'creditAmount'])
/** What the API does for a person without the price right: the money fields are not there at all. */
const stripped = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(stripped) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !PRICE_FIELDS.has(key)).map(([key, item]) => [key, stripped(item)])) as T
}

const money = (brandAmount: number | null, factoryAmount: number | null, over: Partial<MoneyCell> = {}): MoneyCell => ({
  currency: 'EUR',
  lineValue: 50_000,
  brandAmount,
  factoryAmount,
  amountMatch: brandAmount === null || factoryAmount === null ? 'NONE' : brandAmount === factoryAmount ? 'EQUAL' : 'NOT_EQUAL',
  amountDiff: brandAmount === null || factoryAmount === null ? null : factoryAmount - brandAmount,
  agreedAmount: null,
  aboveValue: false,
  brandAt: null,
  factoryAt: null,
  ...over,
})
const SUMS = { currency: 'EUR', lineValue: 50_000, brandTotal: 48_000, factoryTotal: 44_000, agreedTotal: null, rowsNotEqual: 1 }

const rowBase = (id: string, seq: number) => ({
  id,
  seq,
  kind: 'SOLD' as const,
  pieces: 2,
  reason: { code: 'DEFECT', words: w('Defect', 'Difetto') },
  reasonNote: null as string | null,
  serial: null,
  wish: { code: 'REPLACE' as const, words: w('Replace', 'Sostituzione') },
  state: w('Asked', 'Richiesta'),
  version: 1,
})
const portalRow = (id: string, seq: number, over: Record<string, unknown> = {}) => ({
  ...rowBase(id, seq),
  item: { description: 'Touring jacket, black, 52', order: { id: 'o13', yourNumber: { seq: 13, words: w('Your order 13', 'Il vostro ordine 13') }, yourRef: 'PO-9' }, style: { code: 'TJ', name: 'Touring jacket' }, colourway: { code: 'BLK', name: 'Black' }, size: '52' },
  photos: [{ id: `${id}-p1` }],
  removed: null,
  money: money(48_000, 44_000),
  may: { change: YES, putBack: null, amount: YES },
  ...over,
})
const portalAnswer = (over: Record<string, unknown> = {}, caseOver: Record<string, unknown> = {}) => ({
  tab: 'OPEN',
  tabs: [{ tab: 'ALL', count: 4 }, { tab: 'OPEN', count: 2 }, { tab: 'WAITING', count: 1 }, { tab: 'CLOSED', count: 2 }],
  notEqualCount: 1,
  cases: [
    {
      type: 'RETURN',
      id: 'r7',
      number: '#7',
      yourRef: 'BA-RET-07',
      opened: '2026-12-10T09:00:00.000Z',
      status: 'REQUESTED',
      state: 'REQUESTED',
      words: w('Asked', 'Richiesto'),
      next: { forYou: false, code: 'WE_DECIDE', words: w('We look at your request and answer soon.', 'Esaminiamo la richiesta e rispondiamo a breve.') },
      open: true,
      lastUpdate: '2026-12-16T09:00:00.000Z',
      version: 4,
      wish: null,
      note: null,
      mainPhotoId: 'l10-p1',
      photos: [],
      rows: [
        portalRow('l10', 10),
        portalRow('l20', 20, { removed: { at: '2026-12-12T09:00:00.000Z', byYou: false, reason: null }, money: null, may: { change: no('x', 'x'), putBack: { allowed: false, held: FACTORY_TOOK_OUT_WORDS }, amount: no('x', 'x') } }),
        portalRow('l30', 30, { kind: 'FREE', item: { description: 'Zip pull missing', order: null, style: null, colourway: null, size: null }, money: money(null, null) }),
      ],
      rowsTakenOut: 1,
      sums: SUMS,
      may: { addRows: YES, addPhotos: YES, cancel: YES },
      ...caseOver,
    },
  ],
  complaints: [
    {
      type: 'COMPLAINT',
      id: 'q3',
      number: '#3',
      yourRef: null,
      opened: '2026-12-14T09:00:00.000Z',
      status: 'TRIAGED',
      state: 'INVESTIGATING',
      words: w('Being looked into', 'In esame'),
      next: { forYou: false, code: 'WE_ANSWER', words: w('We answer soon.', 'Rispondiamo a breve.') },
      open: true,
      items: [{ description: 'RS-1 Race suit', size: '50', serial: null, pieces: null }],
      lines: 1,
      pieces: null,
      lastUpdate: '2026-12-15T09:00:00.000Z',
      chips: ['OPEN'],
    },
  ],
  seesPrices: true,
  mayRequest: true,
  mayUpload: true,
  asOf: '2026-12-17T10:00:00.000Z',
  ...over,
})

const officeRow = (id: string, seq: number, over: Record<string, unknown> = {}) => ({
  ...rowBase(id, seq),
  item: { description: 'Touring jacket, black, 52', order: { id: 'o1', number: 'SO-2026-0101' }, invoice: null, style: { code: 'TJ', name: 'Touring jacket' }, colourway: null, size: '52' },
  received: 0,
  decision: null,
  creditAmount: null,
  photos: [{ id: `${id}-p1`, shared: true }, { id: `${id}-p2`, shared: false }],
  removed: null,
  stays: null,
  money: money(48_000, 44_000),
  ...over,
})
const officeAnswer = (caseOver: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  tab: 'OPEN',
  tabs: [{ tab: 'ALL', count: 9 }, { tab: 'OPEN', count: 3 }, { tab: 'ASKED', count: 1 }, { tab: 'CLOSED', count: 6 }],
  notEqualCount: 1,
  cases: [
    {
      id: 'r41',
      number: 'R-2026-0041',
      customerRef: 'BA-RET-07',
      party: { id: 'c1', code: 'BRAND-A', legalName: 'Brand Alpha S.r.l.' },
      site: null,
      status: 'REQUESTED',
      statusWords: 'Asked for',
      channel: 'PORTAL',
      wish: null,
      customerNote: 'Please be quick.',
      ownerId: 'u1',
      salesOrder: null,
      goodsDueBy: null,
      late: false,
      requestedAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-16T09:00:00.000Z',
      version: 4,
      complaints: null,
      photos: [],
      mainPhotoId: null,
      rows: [officeRow('l10', 10), officeRow('l20', 20)],
      rowsTakenOut: 0,
      sums: SUMS,
      ...caseOver,
    },
  ],
  truncated: false,
  seesPrices: true,
  asOf: '2026-12-17T10:00:00.000Z',
  ...over,
})

const ALL: OfficeCan = { manage: true, decide: true, inspect: true, price: true, filesUpload: true }
const PEOPLE = new Map([['u1', 'Bea Demo']])
const portalSheet = (answer: unknown, preview = false) => portalSheetOf(portalGridSchema.parse(answer), NO_PICTURES, { prefix: '/p/alpha', preview })
const officeSheet = (answer: unknown, can: OfficeCan = ALL) => officeSheetOf(officeGridSchema.parse(answer), NO_PICTURES, { prefix: '/w/demo', can, people: PEOPLE })

describe('the two reads', () => {
  it('parse with the money fields and without them (the API strips them without the price right)', () => {
    const seen = portalSheet(portalAnswer())
    expect(seen.tabs.map((tab) => tab.id)).toEqual(['ALL', 'OPEN', 'WAITING', 'NOT_EQUAL', 'CLOSED'])
    expect(seen.cases.find((item) => item.id === 'r7')!.lines[0]!.money).toEqual({ currency: 'EUR', lineValue: 50_000, brand: 48_000, factory: 44_000, match: 'NOT_EQUAL', diff: -4_000, agreed: null, aboveValue: false })
    const wall = portalSheet(stripped(portalAnswer({ seesPrices: false })))
    expect(wall.tabs.map((tab) => tab.id)).toEqual(['ALL', 'OPEN', 'WAITING', 'CLOSED'])
    expect(wall.cases.flatMap((item) => [...item.lines, ...item.out]).every((line) => line.money === null)).toBe(true)
    expect(JSON.stringify(wall)).not.toMatch(/4[48]0?00|€/)

    expect(officeSheet(officeAnswer()).tabs).toEqual([{ id: 'ALL', count: 9 }, { id: 'OPEN', count: 3 }, { id: 'ASKED', count: 1 }, { id: 'NOT_EQUAL', count: 1 }, { id: 'CLOSED', count: 6 }])
    const office = officeSheet(stripped(officeAnswer({}, { seesPrices: false })), { ...ALL, price: false })
    expect(office.tabs.some((tab) => tab.id === 'NOT_EQUAL')).toBe(false)
    expect(office.cases[0]!.lines.every((line) => line.money === null)).toBe(true)
  })

  it('never shows money a read without the price right still carried', () => {
    const answer = officeAnswer({ status: 'INSPECTED', rows: [officeRow('l10', 10, { received: 2, decision: { disposition: 'CREDIT_ONLY', goodsOutcome: null }, creditAmount: 30_000 })] }, { seesPrices: false })
    const sheet = officeSheet(answer)
    expect(sheet.cases[0]!.lines[0]).toMatchObject({ money: null, decision: { en: 'Credit only', it: 'Solo accredito' } })
    expect(sheet.tabs.some((tab) => tab.id === 'NOT_EQUAL')).toBe(false)
  })

  it('ask for the rows taken out too, and trim the search', async () => {
    const { api, sent } = fakeApi([portalAnswer(), portalAnswer(), officeAnswer()])
    await readPortalGrid(api, { tab: 'WAITING', q: '  jacket ', f: '' })
    await readPortalGrid(api, { tab: 'ALL', q: '', f: 'kind:RETURN;opened:this-week' })
    await readOfficeGrid(api, { tab: 'ASKED', q: '', f: 'customer:c1;due:late' })
    expect(sent.map(({ path, query }) => [path, query])).toEqual([
      ['/portal/returns/grid', { tab: 'WAITING', q: 'jacket', f: undefined, removed: '1' }],
      ['/portal/returns/grid', { tab: 'ALL', q: undefined, f: 'kind:RETURN;opened:this-week', removed: '1' }],
      ['/sales/returns/grid', { tab: 'ASKED', q: undefined, f: 'customer:c1;due:late', removed: '1' }],
    ])
  })
})

describe("the portal's sheet", () => {
  const item = portalSheet(portalAnswer()).cases.find((entry) => entry.id === 'r7')!

  it('counts the live rows 1 to n and keeps the rows taken out apart', () => {
    expect(item.lines.map((line) => [line.id, line.place, line.free])).toEqual([['l10', 1, false], ['l30', 2, true]])
    expect(item.out.map((line) => [line.id, line.removed?.byYou])).toEqual([['l20', false]])
    expect(item.lines[0]!.item.order).toEqual({ id: 'o13', label: w('Your order 13', 'Il vostro ordine 13') })
    expect(item.href).toBe('/p/alpha/returns/r7?tab=status')
  })

  it('says why an act is held, in the words of the server or our own', () => {
    expect(item.lines.map((line) => line.may.takeOut)).toEqual([null, null])
    expect(item.out[0]!.may.putBack).toEqual(FACTORY_TOOK_OUT_WORDS)
    const last = portalSheet(portalAnswer({}, { rows: [portalRow('l10', 10)] })).cases.find((entry) => entry.id === 'r7')!
    expect(last.lines[0]!.may).toMatchObject({ change: null, takeOut: PORTAL_HELD.lastRow, amount: null })
    const late = portalSheet(portalAnswer({}, { rows: [portalRow('l10', 10, { may: { change: no('We have your request.', 'Abbiamo la vostra richiesta.'), putBack: null, amount: YES } })] })).cases.find((entry) => entry.id === 'r7')!
    expect(late.lines[0]!.may.takeOut).toEqual(w('We have your request.', 'Abbiamo la vostra richiesta.'))
  })

  it('says a preview never acts, and who may ask', () => {
    expect(portalSheet(portalAnswer({ mayRequest: false })).mayRequest).toEqual(PORTAL_HELD.ask)
    const preview = portalSheet(portalAnswer({ mayRequest: false }, { may: { addRows: no('a', 'a'), addPhotos: no('a', 'a'), cancel: no('a', 'a') } }), true)
    expect(preview.mayRequest).toEqual(PORTAL_HELD.preview)
    expect(preview.cases.find((entry) => entry.id === 'r7')!.may.addRows).toEqual(PORTAL_HELD.preview)
  })

  it('puts a complaint between the returns by date, read-only, with its own page', () => {
    const { cases } = portalSheet(portalAnswer())
    expect(cases.map((entry) => entry.key)).toEqual(['COMPLAINT:q3', 'RETURN:r7'])
    expect(cases[0]).toMatchObject({ readOnly: true, kind: 'COMPLAINT', href: '/p/alpha/returns/complaints/q3?tab=status', status: { tone: 'info' } })
    expect(cases[0]!.lines[0]!.item.description).toBe('RS-1 Race suit')
  })
})

describe("the office's sheet", () => {
  it('says the status, the next step from the status only, and who looks after it', () => {
    const [item] = officeSheet(officeAnswer()).cases
    expect(item).toMatchObject({ number: 'R-2026-0041', customer: { id: 'c1', name: 'Brand Alpha S.r.l.', code: 'BRAND-A' }, owner: 'Bea Demo', status: { code: 'REQUESTED', words: { en: 'To authorise' }, tone: 'warning' }, next: { words: { en: 'Authorise or reject.' } }, href: '/w/demo/sales/returns/r41' })
    expect(officeNextOf({ status: 'AUTHORISED', goodsDueBy: '2026-12-31', late: false })).toEqual({ en: 'Goods due by 31/12/2026.', it: 'Merce attesa entro il 31/12/2026.' })
    expect(officeNextOf({ status: 'AUTHORISED', goodsDueBy: '2026-12-01', late: true })!.en).toBe('Goods late: due by 01/12/2026.')
    expect(officeNextOf({ status: 'RECEIVED', goodsDueBy: null, late: false })!.en).toBe('Inspect and decide.')
    expect(officeNextOf({ status: 'CLOSED', goodsDueBy: null, late: false })).toBeNull()
    expect(officeSheet(officeAnswer({ ownerId: 'u9' })).cases[0]!.owner).toBeNull()
  })

  it('uses the words the Returns pages already say', () => {
    for (const locale of ['en', 'it'] as const) {
      const said = catalogueFor(locale, 'sales-returns', 'office')
      for (const status of ['RECEIVED', 'INSPECTED', 'CLOSED', 'REJECTED', 'CANCELLED'] as const) expect(OFFICE_STATUS[status].words[locale]).toBe(said[`status.${status}`])
    }
    const en = catalogueFor('en', 'sales-returns', 'office')
    expect([HELD.manage.en, HELD.decide.en, HELD.price.en, HELD.inspect.en, HELD.filesUpload.en]).toEqual(['manage', 'decide', 'price', 'inspect', 'filesUpload'].map((right) => en[`held.right.${right}`]))
    expect([HELD.goodsArrived.en, HELD.closeInstead.en]).toEqual([en['held.goodsArrived'], en['held.closeInstead']])
  })

  it('works out what may change by status, as the routes refuse it', () => {
    const row = { received: 0, decision: null, removed: null, stays: null }
    for (const status of ['REQUESTED', 'AUTHORISED'] as const) expect(officeMayOf({ status }, row, 2, ALL)).toEqual({ change: null, takeOut: null, putBack: null, amount: null, photos: null })
    for (const status of ['RECEIVED', 'INSPECTED'] as const) expect(officeMayOf({ status }, row, 2, ALL)).toEqual({ change: HELD.goodsArrived, takeOut: HELD.goodsArrived, putBack: HELD.goodsArrived, amount: null, photos: null })
    for (const status of ['CLOSED', 'REJECTED', 'CANCELLED'] as const) expect(officeMayOf({ status }, row, 2, ALL)).toEqual({ change: FINAL_HELD[status], takeOut: FINAL_HELD[status], putBack: FINAL_HELD[status], amount: AMOUNT_REFUSAL_WORDS.CLOSED, photos: FINAL_HELD[status] })
  })

  it('holds the last live row, a decided one, one that arrived and one taken out', () => {
    const may = (over: object, live = 2) => officeMayOf({ status: 'AUTHORISED' }, { received: 0, decision: null, removed: null, stays: null, ...over }, live, ALL)
    expect(may({}, 1).takeOut).toEqual(HELD.lastRow)
    expect(may({ decision: { disposition: 'CREDIT_ONLY', goodsOutcome: null } })).toMatchObject({ takeOut: HELD.decided, amount: AMOUNT_REFUSAL_WORDS.DECIDED })
    expect(may({ received: 1 }).takeOut).toEqual(HELD.arrived)
    expect(may({ stays: w('It waits.', 'Attende.') })).toMatchObject({ change: null, takeOut: w('It waits.', 'Attende.') })
    expect(may({ removed: { at: 'x', byOffice: true, reason: null } })).toMatchObject({ change: HELD.out, putBack: null, amount: AMOUNT_REFUSAL_WORDS.REMOVED, photos: HELD.out })
  })

  it('names the right a person lacks', () => {
    const may = (lacks: Partial<OfficeCan>) => officeMayOf({ status: 'REQUESTED' }, { received: 0, decision: null, removed: null, stays: null }, 2, { ...ALL, ...lacks })
    expect(may({ manage: false })).toMatchObject({ change: HELD.manage, takeOut: HELD.manage, putBack: HELD.manage, amount: null })
    expect(may({ price: false }).amount).toEqual(HELD.price)
    expect(may({ decide: false }).amount).toEqual(HELD.decide)
    expect(may({ inspect: false }).photos).toEqual(HELD.inspect)
    expect(officeSheet(officeAnswer(), { ...ALL, manage: false }).mayRequest).toEqual(HELD.manage)
  })

  it('says who took a row out: the factory, or the customer (never guessed from the people list)', () => {
    const out = (byOffice: boolean, people: ReadonlyMap<string, string> = PEOPLE) =>
      officeSheetOf(officeGridSchema.parse(officeAnswer({ rows: [officeRow('l10', 10), officeRow('l20', 20, { removed: { at: '2026-12-12T09:00:00.000Z', byOffice, reason: 'By mistake' }, money: null })] })), NO_PICTURES, { prefix: '/w/demo', can: ALL, people }).cases[0]!.out[0]!.removed
    expect(out(true)).toEqual({ at: '2026-12-12T09:00:00.000Z', byYou: true, reason: 'By mistake' })
    expect(out(false)!.byYou).toBe(false)
    expect(out(true, new Map())!.byYou).toBe(true)
  })

  it('puts the repairs the page brings between the returns by date', () => {
    const repair = { ...officeSheet(officeAnswer()).cases[0]!, key: 'REPAIR:p7', kind: 'REPAIR' as const, id: 'p7', readOnly: true }
    const sheet = officeSheetOf(officeGridSchema.parse(officeAnswer()), NO_PICTURES, { prefix: '/w/demo', can: ALL, people: PEOPLE, more: [{ ...repair, opened: '2026-12-11T09:00:00.000Z' }, { ...repair, key: 'REPAIR:p1', opened: '2026-12-01T09:00:00.000Z' }] })
    expect(sheet.cases.map((item) => item.key)).toEqual(['REPAIR:p7', 'RETURN:r41', 'REPAIR:p1'])
  })
})

describe('the small pictures', () => {
  const grid = portalGridSchema.parse(portalAnswer())
  const answer = { photos: [{ fileId: 'l10-p1', small: { url: '/local-files?token=1', expiresAt: '2026-12-17T10:01:00.000Z' } }], products: [{ lineId: 'l30', small: { url: 'https://store.example.com/z', expiresAt: '2026-12-17T10:01:00.000Z' } }], asOf: '2026-12-17T10:00:00.000Z' }
  const NOW = Date.parse('2026-12-17T10:00:00.000Z')

  it('come after the rows and are put in them, through the browser’s own address', async () => {
    expect(picturesWanted(grid, NO_PICTURES, NOW)).toEqual(['r7'])
    const { api, sent } = fakeApi([answer])
    const have = await readPictures(api, 'portal', grid, ['r7'], NO_PICTURES)
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/portal/returns/pictures', body: { returnIds: ['r7'] } })
    const item = portalSheetOf(grid, have, { prefix: '/p/alpha' }).cases.find((entry) => entry.id === 'r7')!
    expect(item.lines[0]!.photos).toEqual([{ id: 'l10-p1', url: '/api/local-files?token=1', shared: true }])
    expect(item.pictureUrl).toBe('/api/local-files?token=1')
    expect(item.lines[1]!.productUrl).toBe('https://store.example.com/z')
    expect(item.lines[1]!.photos[0]!.url).toBeNull()
  })

  it('are asked again only for a new photo or an address that ended', async () => {
    const have = await readPictures(fakeApi([answer]).api, 'portal', grid, ['r7'], NO_PICTURES)
    expect(picturesWanted(grid, have, NOW)).toEqual([])
    expect(picturesWanted(grid, have, NOW + 60_000)).toEqual(['r7'])
    const added = portalGridSchema.parse(portalAnswer({}, { photos: [{ id: 'new' }] }))
    expect(picturesWanted(added, have, NOW)).toEqual(['r7'])
    expect(PICTURES_MAX).toBe(200)
  })

  it('a photo just sent has no small picture yet: its return is asked for again, under a key of its own', async () => {
    expect(picturesLacking(grid, NO_PICTURES)).toEqual([])
    const none = await readPictures(fakeApi([{ ...answer, photos: [] }]).api, 'portal', grid, ['r7'], NO_PICTURES)
    const [lacks] = picturesLacking(grid, none)
    expect(lacks).toMatchObject({ id: 'r7' })
    expect(lacks!.key).toContain('l10-p1')
    const some = await readPictures(fakeApi([answer]).api, 'portal', grid, ['r7'], none)
    expect(picturesLacking(grid, some)[0]?.key ?? '').not.toContain('l10-p1')
  })
})

describe('the requests', () => {
  const at: RowAt = { caseId: 'r7', lineId: 'l10' }
  it('are the ones each door’s routes take', () => {
    expect(rowRequest('portal', at, { kind: 'change', change: { reason: { code: 'OTHER', note: '  ' } } }, 4)).toEqual({ method: 'PATCH', path: '/portal/returns/r7/lines/l10', body: { version: 4, reasonCode: 'OTHER', reasonNote: null } })
    expect(rowRequest('office', at, { kind: 'change', change: { wish: null } }, 4)).toEqual({ method: 'PATCH', path: '/sales/returns/r7/lines/l10', body: { version: 4, wish: null } })
    expect(rowRequest('portal', at, { kind: 'takeOut', reason: null }, 4)).toEqual({ method: 'POST', path: '/portal/returns/r7/lines/l10/take-out', body: { version: 4 } })
    expect(rowRequest('office', at, { kind: 'takeOut', reason: 'By mistake' }, 4)).toEqual({ method: 'DELETE', path: '/sales/returns/r7/lines/l10', query: { version: 4, reason: 'By mistake' } })
    expect(rowRequest('office', at, { kind: 'putBack' }, 4).path).toBe('/sales/returns/r7/lines/l10/put-back')
    // The office's contract wants `note` there, null included.
    expect(amountRequest('office', at, { kind: 'set', amount: 44_000 }).body).toEqual({ amount: 44_000, note: null })
    expect(amountRequest('portal', at, { kind: 'take', seen: 44_000, why: null })).toEqual({ method: 'POST', path: '/portal/returns/r7/lines/l10/amount/accept', body: { factoryAmount: 44_000 } })
    expect(amountRequest('office', at, { kind: 'take', seen: 48_000, why: 'Fair' }).body).toEqual({ brandAmount: 48_000, reason: 'Fair' })
    expect(amountRequest('portal', at, { kind: 'takeBack', why: null })).toEqual({ method: 'POST', path: '/portal/returns/r7/lines/l10/amount/take-back', body: {} })
  })
})

describe('the reasons and the history', () => {
  it('reads the reasons of each door', async () => {
    const portal = fakeApi([{ items: [], reasons: [{ code: 'DEFECT', words: w('Defect', 'Difetto'), needsNote: true }], outcomes: [], mayRequest: true, mayUpload: true }])
    expect(await readReasons(portal.api, 'portal')).toEqual([{ code: 'DEFECT', words: w('Defect', 'Difetto'), needsNote: true }])
    const office = fakeApi([{ reasons: [{ code: 'SIZE', labelIt: 'Taglia', labelEn: 'Wrong size', needsDetail: false }] }])
    expect(await readReasons(office.api, 'office')).toEqual([{ code: 'SIZE', words: w('Wrong size', 'Taglia'), needsNote: false }])
    expect(office.sent[0]).toMatchObject({ path: '/reasons', query: { list: 'RETURN' } })
  })

  it('tells the office’s history from the audit, oldest first, with a name only of its own side', () => {
    const proposal = (proposalId: string, side: 'BRAND' | 'FACTORY', amount: number, acceptsId: string | null = null) => ({ proposalId, side, amount, currency: 'EUR', note: null, acceptsId })
    const entry = (at: string, over: object) => ({ id: at, at, audience: 'OFFICE', actorName: 'Bea Demo', action: 'returnAmounts.propose', before: null, after: null, reason: null, ...over })
    const steps = officeHistoryOf([
      entry('5', { after: { proposalId: 'f1', withdrawn: true, act: 'ACCEPTED' }, reason: "Replaced by taking the other side's amount." }),
      entry('4', { action: 'returnAmounts.accept', after: proposal('f2', 'FACTORY', 48_000, 'b1'), reason: 'Fair' }),
      entry('3', { after: { ...proposal('f1', 'FACTORY', 44_000), unchanged: true } }),
      entry('2', { after: proposal('f1', 'FACTORY', 44_000) }),
      entry('1', { audience: 'PARTNER', actorName: 'Someone', after: proposal('b1', 'BRAND', 48_000) }),
    ])
    expect(steps.map((step) => [step.id, step.side, step.person, step.amount, step.takesTheOther, step.inForce])).toEqual([
      ['b1', 'BRAND', null, 48_000, false, true],
      ['f1', 'FACTORY', 'Bea Demo', 44_000, false, false],
      ['f2', 'FACTORY', 'Bea Demo', 48_000, true, true],
    ])
    expect(steps[1]).toMatchObject({ withdrawnAt: '5', withdrawnWords: { it: "Sostituito accettando l'importo dell'altra parte." } })
    expect(steps[2]!.note).toBe('Fair')
  })

  it('names no one on the portal: you, or the factory', async () => {
    const { api } = fakeApi([{ lineId: 'l10', amounts: [{ id: 'a', by: 'THE_FACTORY', amount: 44_000, currency: 'EUR', at: '1', takesTheOther: false, inForce: true, withdrawnAt: null, note: null, withdrawnWords: null }] }])
    expect(await readHistory(api, 'portal', { caseId: 'r7', lineId: 'l10' })).toEqual([{ id: 'a', side: 'FACTORY', person: null, amount: 44_000, currency: 'EUR', at: '1', takesTheOther: false, inForce: true, withdrawnAt: null, withdrawnWords: null, note: null }])
  })
})

// ---- the writer -----------------------------------------------------------------------------------------------------------------------

interface Sent {
  readonly method: HttpMethod
  readonly path: string
  readonly body?: unknown
  readonly query?: unknown
  readonly key?: string | undefined
}
/** Answers in order: a value (through the call's own schema), an Error (thrown), or a function of the call. */
function fakeApi(answers: readonly unknown[]): { api: ApiClient; sent: Sent[] } {
  const left = [...answers]
  const sent: Sent[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    sent.push({ method, path, body: options.body, query: options.query, key: options.idempotencyKey })
    const next = left.shift()
    const value: unknown = typeof next === 'function' ? await (next as () => unknown)() : next
    if (value instanceof Error) throw value
    if (value === undefined) throw new Error(`no answer ready for ${method} ${path}`)
    return options.schema ? options.schema.parse(value) : (value as T)
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: () => Promise.reject(new Error('no file here')) }
  return { api, sent }
}

const refused = (kind: ApiError['kind'], status: number, code: string, message: string, issues: ApiError['issues'] = []) => new ApiError(kind, status, code, message, null, issues)
const stale = (now: number) => refused('conflict', 409, 'conflict', 'Changed by someone else.', [{ path: 'version', message: `The current version is ${now}.` }])
const version = (n: number) => ({ return: { version: n } })
const gridAt = (n: number, pieces = 2): PortalGrid => portalGridSchema.parse(portalAnswer({}, { version: n, rows: [portalRow('l10', 10, { pieces }), portalRow('l30', 30)] }))

/** The writer over a fake api and a fake screen: each `reread` puts the next grid on it. */
function writer(answers: readonly unknown[], reads: readonly (Grid | null)[], first: Grid = gridAt(4)) {
  const { api, sent } = fakeApi(answers)
  const left = [...reads]
  const screen: { grid: Grid | null; rereads: number } = { grid: first, rereads: 0 }
  const acts = returnsActsOf({
    door: () => 'portal',
    api: () => api,
    grid: () => screen.grid,
    reread: async () => {
      screen.rereads += 1
      const next = left.length > 0 ? left.shift()! : screen.grid
      if (next !== null) screen.grid = next
      return next
    },
    putMoney: (at, cell) => {
      screen.grid = withMoney(screen.grid!, at, cell)
    },
    putPhotos: (at, ids) => {
      screen.grid = withPhotoOrder(screen.grid!, at, ids)
    },
  })
  return { acts, sent, screen }
}
const AT: RowAt = { caseId: 'r7', lineId: 'l10' }
const versions = (sent: readonly Sent[]) => sent.map((call) => (call.body as { version?: number }).version)

describe('the writer', () => {
  it('sends two writes of one case one after the other, each with the version after the one before', async () => {
    let open = 0
    let most = 0
    const slow = (n: number) => async () => {
      most = Math.max(most, (open += 1))
      await new Promise((done) => setTimeout(done, 5))
      open -= 1
      return version(n)
    }
    const { acts, sent, screen } = writer([slow(5), slow(6)], [gridAt(5, 3), gridAt(6, 3)])
    const answers = await Promise.all([acts.changeRow(AT, { pieces: 3 }), acts.changeRow({ ...AT, lineId: 'l30' }, { wish: 'REPAIR' })])
    expect(answers).toEqual([{ ok: true, warnings: [] }, { ok: true, warnings: [] }])
    expect(versions(sent)).toEqual([4, 5])
    expect(most).toBe(1)
    expect(new Set(sent.map((call) => call.key)).size).toBe(2)
    expect(screen.rereads).toBe(2)
  })

  it('lets two cases write at the same time', async () => {
    const two = portalGridSchema.parse({ ...portalAnswer(), cases: [...portalAnswer().cases, { ...portalAnswer().cases[0]!, id: 'r8', version: 9 }] })
    const started: string[] = []
    let release = () => {}
    const both = new Promise<void>((done) => (release = done))
    const answer = (id: string, n: number) => async () => {
      started.push(id)
      if (started.length === 2) release()
      await both
      return version(n)
    }
    const { acts, sent } = writer([answer('one', 5), answer('two', 10)], [], two)
    await Promise.all([acts.changeRow(AT, { pieces: 3 }), acts.changeRow({ caseId: 'r8', lineId: 'l10' }, { pieces: 3 })])
    expect(versions(sent)).toEqual([4, 9])
  })

  it('reads a stale case again and tries once more while the cell still holds what the person saw', async () => {
    const { acts, sent, screen } = writer([stale(7), version(8)], [gridAt(7), gridAt(8, 3)])
    expect(await acts.changeRow(AT, { pieces: 3 })).toEqual({ ok: true, warnings: [] })
    expect(versions(sent)).toEqual([4, 7])
    expect(sent[0]!.key).not.toBe(sent[1]!.key)
    // Once for the stale version, once after the write.
    expect(screen.rereads).toBe(2)
  })

  it('refuses in words when the cell itself changed meanwhile, and after a second stale version', async () => {
    const changed = writer([stale(7)], [gridAt(7, 9)])
    expect(await changed.acts.changeRow(AT, { pieces: 3 })).toEqual({ ok: false, words: CHANGED_MEANWHILE.portal })
    expect(changed.sent).toHaveLength(1)
    expect(changed.screen.rereads).toBe(1)
    const twice = writer([stale(7), stale(9)], [gridAt(7), gridAt(9)])
    expect(await twice.acts.changeRow(AT, { pieces: 3 })).toEqual({ ok: false, words: CHANGED_MEANWHILE.portal })
    expect(twice.sent).toHaveLength(2)
  })

  it('never says "it was read again" when that read failed', async () => {
    const { acts } = writer([stale(7)], [null])
    expect(await acts.changeRow(AT, { pieces: 3 })).toEqual({ ok: false, words: CHANGED_NOT_READ.portal })
  })

  it("takes the person's own change before for what they saw, somebody else's never", async () => {
    // 2 → 3, then 3 → 4 typed at once; between the two somebody changes another row (version 6), the read holds the own 3.
    const own = writer([version(5), stale(6), version(7)], [gridAt(5, 3), gridAt(6, 3), gridAt(7, 4)])
    expect(await Promise.all([own.acts.changeRow(AT, { pieces: 3 }), own.acts.changeRow(AT, { pieces: 4 })])).toEqual([{ ok: true, warnings: [] }, { ok: true, warnings: [] }])
    const theirs = writer([version(5), stale(6)], [gridAt(5, 3), gridAt(6, 9)])
    expect((await Promise.all([theirs.acts.changeRow(AT, { pieces: 3 }), theirs.acts.changeRow(AT, { pieces: 4 })]))[1]).toEqual({ ok: false, words: CHANGED_MEANWHILE.portal })
  })

  it('puts the answer’s money in the row at once and passes the warnings on', async () => {
    const warning = w('Above what this row is worth.', 'Sopra il valore di questa riga.')
    const { acts, sent, screen } = writer([{ lineId: 'l10', money: money(60_000, 44_000), changed: true, warnings: [{ code: 'ABOVE_VALUE', words: warning }] }], [])
    expect(await acts.setAmount(AT, 60_000)).toEqual({ ok: true, warnings: [warning] })
    expect(portalSheetOf(screen.grid as PortalGrid, NO_PICTURES, { prefix: '/p/alpha' }).cases.find((item) => item.id === 'r7')!.lines[0]!.money).toMatchObject({ brand: 60_000, diff: -16_000 })
    expect(sent[0]).toMatchObject({ method: 'PUT', body: { amount: 60_000, note: null } })
    expect(sent[0]!.body).not.toHaveProperty('version')
  })

  it('keeps the key of a body whose answer was lost, and takes a new one after an answer', async () => {
    const lost = networkError(new Error('gone'))
    const done = { lineId: 'l10', money: money(60_000, 44_000), changed: true, warnings: [] }
    const { acts, sent } = writer([lost, done, done], [])
    expect((await acts.setAmount(AT, 60_000)).ok).toBe(false)
    await acts.setAmount(AT, 60_000)
    await acts.setAmount(AT, 60_000)
    expect(sent[0]!.key).toBe(sent[1]!.key)
    expect(sent[2]!.key).not.toBe(sent[1]!.key)
  })

  it('never takes an old answer for a new write: another amount in between makes the kept key void', async () => {
    const done = (amount: number) => ({ lineId: 'l10', money: money(amount, 44_000), changed: true, warnings: [] })
    const { acts, sent } = writer([networkError(new Error('gone')), done(50_000), done(60_000)], [])
    await acts.setAmount(AT, 60_000)
    await acts.setAmount(AT, 50_000)
    await acts.setAmount(AT, 60_000)
    expect(new Set(sent.map((call) => call.key)).size).toBe(3)
  })

  it('goes on after a refused write, and answers null for a history nobody may read', async () => {
    const above = refused('conflict', 409, 'conflict', 'Above what was sold.', [{ path: 'body/quantity', message: 'At most 1 can come back: 2 sold, 1 already on other returns.' }])
    const { acts, sent } = writer([above, version(5), refused('forbidden', 403, 'forbidden', 'No.')], [])
    const [first, second] = await Promise.all([acts.changeRow(AT, { pieces: 9 }), acts.takeOut(AT, 'By mistake')])
    expect(first).toEqual({ ok: false, words: { en: 'At most 1 can come back (sold: 2, on other returns already: 1).', it: 'Ne possono tornare al massimo 1 (venduti: 2, già su altri resi: 1).' } })
    expect(second.ok).toBe(true)
    expect(versions(sent)).toEqual([4, 4])
    expect(await acts.history(AT)).toBeNull()
  })
})

describe('the photos', () => {
  const THREE = portalGridSchema.parse(portalAnswer({}, { version: 4, rows: [portalRow('l10', 10, { photos: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] })] }))
  const ordered = (...ids: string[]) => ({ photos: ids.map((id) => ({ id })), unchanged: false })

  it('"Make main" puts the photo at place 1 at once, before the answer, and asks each door’s own route', async () => {
    const { acts, sent, screen } = writer([ordered('p3', 'p1', 'p2')], [], THREE)
    const asked = acts.orderPhotos(AT, movedPhoto(photoIdsIn(screen.grid, AT), 'p3', 'main')!)
    expect(photoIdsIn(screen.grid, AT)).toEqual(['p3', 'p1', 'p2'])
    expect((await asked).ok).toBe(true)
    expect(sent).toEqual([expect.objectContaining({ method: 'PUT', path: '/portal/returns/r7/photos/order', body: { lineId: 'l10', ids: ['p3', 'p1', 'p2'] } })])
    expect(screen.rereads).toBe(1)
    expect(photoOrderRequest('office', AT, ['p2', 'p1'])).toEqual({ method: 'PUT', path: '/sales/returns/r7/lines/l10/photos/order', body: { ids: ['p2', 'p1'] } })
  })

  it('a refused order goes back to the one the server holds, also when two were on their way', async () => {
    const { acts, screen } = writer([ordered('p2', 'p1', 'p3'), networkError(new Error('gone'))], [], THREE)
    const first = acts.orderPhotos(AT, ['p2', 'p1', 'p3'])
    const second = acts.orderPhotos(AT, ['p2', 'p3', 'p1'])
    expect((await first).ok).toBe(true)
    expect(photoIdsIn(screen.grid, AT)).toEqual(['p2', 'p3', 'p1'])
    expect((await second).ok).toBe(false)
    expect(photoIdsIn(screen.grid, AT)).toEqual(['p2', 'p1', 'p3'])
  })

  it('a photo that is gone meanwhile: said in words, and the sheet is read again', async () => {
    const { acts, screen } = writer([refused('not_found', 404, 'not_found', 'File not found.')], [THREE], THREE)
    expect(await acts.orderPhotos(AT, ['p2', 'p1', 'p3'])).toEqual({ ok: false, words: { en: 'These photos changed meanwhile. Look at them, then try again.', it: 'Nel frattempo queste foto sono cambiate. Guardatele e riprovate.' } })
    expect(screen.rereads).toBe(1)
  })

  it('opens one full size once while its address lives; what the store answers as a download does not open', async () => {
    const opens = (mode: string) => ({ file: { id: 'p1', name: 'a.jpg', contentType: 'image/jpeg' }, download: { method: 'GET', url: '/local-files?token=a', headers: {}, expiresAt: new Date(Date.now() + 60_000).toISOString(), mode } })
    const { acts, sent } = writer([opens('inline'), opens('download'), networkError(new Error('gone'))], [], THREE)
    expect(await acts.openPhoto('p1')).toBe('/api/local-files?token=a')
    expect(await acts.openPhoto('p1')).toBe('/api/local-files?token=a')
    expect(sent).toHaveLength(1)
    expect(await acts.openPhoto('p2')).toBeNull()
    expect(await acts.openPhoto('p3')).toBeNull()
  })
})

describe('a row’s photos in their window', () => {
  const THREE = portalGridSchema.parse(portalAnswer({}, { version: 4, rows: [portalRow('l10', 10, { photos: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] })] }))

  it('Remove and Put back ask each door’s own route, then the sheet is read again', async () => {
    const { acts, sent, screen } = writer([{ file: { id: 'p1' } }, { file: { id: 'p1' } }], [THREE, THREE], THREE)
    expect((await acts.changePhoto(AT, 'p1', 'remove')).ok).toBe(true)
    expect((await acts.changePhoto(AT, 'p1', 'put-back')).ok).toBe(true)
    expect(sent.map((call) => [call.method, call.path])).toEqual([['POST', '/portal/files/p1/remove'], ['POST', '/portal/files/p1/put-back']])
    expect(screen.rereads).toBe(2)
    expect(photoActRequest('office', 'p1', 'remove')).toEqual({ method: 'POST', path: '/files/p1/remove', body: {} })
  })

  it('a photo somebody removed meanwhile: said in words, and the sheet is read again', async () => {
    const { acts, screen } = writer([refused('not_found', 404, 'not_found', 'File not found.')], [THREE], THREE)
    expect(await acts.changePhoto(AT, 'p1', 'remove')).toMatchObject({ ok: false, words: { en: 'These photos changed meanwhile. Look at them, then try again.' } })
    expect(screen.rereads).toBe(1)
  })

  it('lists them with their names; a list that cannot be read is null, never empty', async () => {
    const one = { id: 'p1', name: 'zip.jpg', contentType: 'image/jpeg', sizeBytes: 10, shared: true, small: null, removed: null, held: null }
    const { acts, sent } = writer([{ photos: [one] }, networkError(new Error('gone'))], [], THREE)
    expect(await acts.photoList(AT)).toEqual([{ id: 'p1', name: 'zip.jpg', contentType: 'image/jpeg', sizeBytes: 10, shared: true, url: null, removed: null, held: null }])
    expect(sent[0]).toMatchObject({ method: 'GET', path: '/portal/returns/r7/photos' })
    expect(await acts.photoList(AT)).toBeNull()
  })
})

describe('a refusal in words', () => {
  it('reads the code, the path, the kind, and only then the server’s own message', () => {
    expect(refusalWordsOf(refused('conflict', 409, 'conflict', 'x', [{ path: 'returnAmount/STALE', message: 'x' }]), 'portal', 'amount')).toEqual(AMOUNT_REFUSAL_WORDS.STALE)
    expect(refusalWordsOf(stale(3), 'office')).toEqual(CHANGED_MEANWHILE.office)
    expect(refusalWordsOf(refused('conflict', 409, 'invalid_state', 'Return R-2026-0041 is received: what comes back changes only while it is requested or authorised.'), 'office')).toEqual(HELD.goodsArrived)
    expect(refusalWordsOf(refused('conflict', 409, 'invalid_state', FACTORY_TOOK_OUT_WORDS.en), 'portal')).toEqual(FACTORY_TOOK_OUT_WORDS)
    expect(refusalWordsOf(refused('invalid', 400, 'invalid', 'x', [{ path: 'body/reasonNote', message: 'Defect needs a note.' }]), 'portal').it).toBe('Questo motivo richiede una nota: scrivete cosa non va.')
    expect(refusalWordsOf(refused('conflict', 409, 'conflict', 'Something new.'), 'office')).toEqual({ en: 'Something new.', it: 'Rifiutato dal sistema: “Something new.”' })
  })

  it('names the right, the lost connection and anything else', () => {
    const forbidden = refused('forbidden', 403, 'forbidden', 'No.')
    expect(refusalWordsOf(forbidden, 'office')).toEqual(HELD.manage)
    expect(refusalWordsOf(forbidden, 'office', 'amount')).toEqual(HELD.decide)
    expect(refusalWordsOf(refused('forbidden', 403, 'forbidden', 'Shown to people who see prices.'), 'office', 'amount')).toEqual(HELD.price)
    expect(refusalWordsOf(forbidden, 'portal').en).toBe('Your access does not allow this. Ask your admin.')
    expect(refusalWordsOf(networkError(new Error('x')), 'portal').en).toBe('We cannot be reached right now. Try again in a moment.')
    expect(refusalWordsOf(new TypeError('x'), 'office').en).toMatch(/^It did not work\./)
  })
})

describe('the live changes', () => {
  it('flash the rows that say something else, never a new picture address', () => {
    const sheet = (grid: Grid) => portalSheetOf(grid as PortalGrid, NO_PICTURES, { prefix: '/p/alpha' })
    expect(changedKeysOf(null, sheet(gridAt(4)))).toEqual([])
    expect(changedKeysOf(sheet(gridAt(4)), sheet(gridAt(5)))).toEqual([])
    expect(changedKeysOf(sheet(gridAt(4)), sheet(gridAt(5, 3)))).toEqual(['RETURN:r7/l10', 'RETURN:r7'])
  })

  it('are only those of a return (the customer hears its own notices)', () => {
    expect(touchesReturns('office', { type: 'return.amounts_changed' })).toBe(true)
    expect(touchesReturns('office', { type: 'partner_task.opened' })).toBe(false)
    expect(touchesReturns('portal', { type: 'partner_task.opened' })).toBe(true)
    expect(touchesReturns('office', { type: 'file.available', fields: { recordType: 'ReturnLine' } })).toBe(true)
    expect(touchesReturns('office', { type: 'file.available', fields: { recordType: 'SalesOrder' } })).toBe(false)
  })
})
