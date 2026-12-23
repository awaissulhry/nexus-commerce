import type { Act, CountRow, CountWindow, LyingPart, NowRow, StockItem, StockNow, StockPlace } from './api'

/** Made-up stock for the tests of Stock › Now and Stock › History. */
const zip = { id: 'it-zip', code: 'SEED-ZIP-60', name: 'Zip black, 60 cm', kind: 'TRIM', baseUom: 'PCS', tracking: 'NONE' } as const
const cowhide = { id: 'it-cow', code: 'SEED-COW', name: 'Cowhide 1.2 mm', kind: 'LEATHER', baseUom: 'M2', tracking: 'HIDE' } as const

export const nowRow = (over: Partial<NowRow> = {}): NowRow => ({
  key: 'site-1|it-zip|||',
  siteId: 'site-1',
  siteCode: 'A1',
  item: zip,
  colour: null,
  group: 'TRIMS',
  supplier: 'Seed Zips',
  owner: null,
  hold: null,
  place: { id: 'p-a32', code: 'A3-2', name: 'rack A' },
  places: 1,
  there: '40.0000',
  away: null,
  hides: null,
  lots: 0,
  lot: null,
  forOrders: '120.0000',
  missing: '80.0000',
  cover: { onHold: '0.0000', comes: '0.0000', comesOn: null, late: '0.0000', written: '0.0000', orders: [], toBuy: '80.0000', buyer: null },
  free: '0.0000',
  firstShort: { orderId: 'so-112', orderNumber: 'SEED-SO-0112', day: '2026-12-28' },
  madeFor: [],
  ...over,
})
export const leatherRow = (over: Partial<NowRow> = {}): NowRow =>
  nowRow({ key: 'site-1|it-cow|c-red|HOLD|', item: cowhide, colour: { id: 'c-red', name: 'Red' }, group: 'LEATHER', supplier: 'Seed Tannery', hold: { why: 'TEST_WAITS', words: null, note: null }, place: { id: 'p-hold', code: 'HOLD', name: 'colour check' }, there: '31.4000', hides: 9, lots: 1, lot: { id: 'lot-32', code: 'L-0032' }, forOrders: null, missing: null, cover: null, free: null, firstShort: null, ...over })
export const finishedRow = (over: Partial<NowRow> = {}): NowRow =>
  nowRow({ key: 'site-1|it-jacket|||', item: { id: 'it-jacket', code: 'SEED-JKT-L', name: 'Jacket black, L', kind: 'FINISHED', baseUom: 'PCS', tracking: 'SERIAL' }, group: 'FINISHED', supplier: null, place: { id: 'p-f2', code: 'F2', name: 'finished goods' }, there: '1.0000', forOrders: null, missing: null, cover: null, free: null, firstShort: null, madeFor: [{ orderId: 'so-114', number: 'SEED-SO-0114', customer: 'Seed Racing' }], ...over })

export const stockNow = (over: Partial<StockNow> = {}): StockNow => ({
  asOf: '2026-12-22T09:00:00.000Z',
  sites: [{ id: 'site-1', code: 'A1', name: 'Seed plant A1' }],
  rows: [nowRow(), leatherRow(), finishedRow()],
  counts: { missing: 1, hold: 1 },
  beyond: [],
  ...over,
})

export const lyingPart = (over: Partial<LyingPart> = {}): LyingPart => ({ place: { id: 'p-a32', code: 'A3-2', name: 'rack A', blocked: false, forHold: false, away: false }, lot: null, hide: null, owner: null, hold: null, inRolls: false, quantity: '40.0000', ...over })
export const act = (over: Partial<Act> = {}): Act => ({
  id: 'mv-1',
  kind: 'GIVEN',
  isBack: false,
  siteId: 'site-1',
  at: '2026-12-22T07:10:00.000Z',
  by: 'Walter Warehouse',
  moves: 1,
  things: [{ name: 'Zip black, 60 cm', colour: null, uom: 'PCS', quantity: '-20.0000', hides: null }],
  moreThings: 0,
  from: ['A3-2'],
  to: [],
  orders: [{ id: 'so-104', number: 'SEED-SO-0104' }],
  workOrders: ['SEED-WO-0104'],
  count: null,
  receipt: null,
  note: null,
  back: { way: 'PRESS' },
  ...over,
})
export const countAct = (over: Partial<Act> = {}): Act => act({ id: 'mv-9', kind: 'COUNTED', things: [{ name: 'Puller', colour: 'Red', uom: 'PCS', quantity: '-6.0000', hides: null }], orders: [], workOrders: [], count: { id: 'sc-1', number: 'SEED-SC-0001', place: 'A3', countedBy: ['Seed Walter'] }, ...over })

export const stockItem = (over: Partial<StockItem> = {}): StockItem => ({
  asOf: '2026-12-22T09:00:00.000Z',
  site: { id: 'site-1', companyId: 'co-a', code: 'A1', name: 'Seed plant A1' },
  item: zip,
  colour: null,
  supplier: { id: 'sup-zips', name: 'Seed Zips', usualDays: 5 },
  usualOrder: { quantity: '200.0000', uom: 'PCS' },
  always: null,
  numbers: { there: '40.0000', onHold: '0.0000', ofCustomers: '0.0000', away: '0.0000', forOrders: '120.0000', missing: '80.0000', free: '0.0000', inRolls: '0.0000' },
  cover: { onHold: '0.0000', comes: '80.0000', comesOn: '2026-12-23', late: '0.0000', written: '0.0000', orders: [], toBuy: '0.0000', buyer: null },
  short: { orderId: 'so-112', orderNumber: 'SEED-SO-0112', day: '2026-12-28', step: 'Stitching', missing: '80.0000', comesOn: '2026-12-23', arrivals: [{ purchaseOrderNumber: 'SEED-PO-0031', day: '2026-12-23', quantity: '200.0000', overdue: false, draft: false }] },
  lying: [lyingPart()],
  needs: [
    { orderId: 'so-104', workOrderId: null, number: 'SEED-SO-0104', customer: 'Seed Racing', needs: '20.0000', day: '2026-12-24', workOrders: ['SEED-WO-0104'] },
    { orderId: null, workOrderId: 'wo-7', number: 'SEED-WO-0007', customer: null, needs: '0.0000', day: null, workOrders: ['SEED-WO-0007'] },
  ],
  acts: [act(), countAct({ at: '2026-12-14T10:00:00.000Z' }), act({ id: 'mv-2', kind: 'CAME', things: [{ name: 'Zip black, 60 cm', colour: null, uom: 'PCS', quantity: '200.0000', hides: null }], orders: [], workOrders: [], receipt: { id: 'gr-1', number: 'SEED-GR-0019', supplier: 'Seed Zips' }, back: { way: 'DELIVERY' } })],
  may: { give: true, over: true, move: true, count: true },
  ...over,
})
export const leatherItem = (over: Partial<StockItem> = {}): StockItem =>
  stockItem({
    item: cowhide,
    colour: { id: 'c-red', code: 'RED', name: 'Red' },
    numbers: { there: '12.0000', onHold: '4.0000', ofCustomers: '0.0000', away: '0.0000', forOrders: '6.0000', missing: null, free: '6.0000', inRolls: '0.0000' },
    cover: null,
    short: null,
    lying: [
      lyingPart({ place: { id: 'p-h1', code: 'H1', name: 'hide rack 1', blocked: false, forHold: false, away: false }, lot: { id: 'lot-31', code: 'L-0031', receivedAt: '2026-12-01T08:00:00.000Z', supplier: 'Seed Tannery' }, hide: { id: 'h-1', code: 'H-1' }, quantity: '4.0000' }),
      lyingPart({ place: { id: 'p-h1', code: 'H1', name: 'hide rack 1', blocked: false, forHold: false, away: false }, lot: { id: 'lot-31', code: 'L-0031', receivedAt: '2026-12-01T08:00:00.000Z', supplier: 'Seed Tannery' }, hide: { id: 'h-2', code: 'H-2' }, quantity: '8.0000' }),
      lyingPart({ place: { id: 'p-hold', code: 'HOLD', name: 'colour check', blocked: false, forHold: true, away: false }, lot: { id: 'lot-32', code: 'L-0032', receivedAt: '2026-12-10T08:00:00.000Z', supplier: 'Seed Tannery' }, hide: { id: 'h-3', code: 'H-3' }, hold: { why: 'TEST_WAITS', words: null, note: null }, quantity: '4.0000' }),
    ],
    needs: [{ orderId: 'so-104', workOrderId: null, number: 'SEED-SO-0104', customer: 'Seed Racing', needs: '4.0000', day: '2026-12-24', workOrders: ['SEED-WO-0104'] }],
    ...over,
  })
export const PLACES: readonly StockPlace[] = [
  { id: 'p-a32', siteId: 'site-1', code: 'A3-2', name: 'rack A', label: 'A1-A3-2', forHold: false, forFinished: false, blocked: false },
  { id: 'p-b11', siteId: 'site-1', code: 'B1-1', name: 'rack B', label: null, forHold: false, forFinished: false, blocked: false },
  { id: 'p-b12', siteId: 'site-1', code: 'B1-2', name: 'rack B', label: null, forHold: false, forFinished: false, blocked: true },
  { id: 'p-hold2', siteId: 'site-1', code: 'HOLD-2', name: 'cage', label: null, forHold: true, forFinished: false, blocked: false },
  { id: 'p-f2', siteId: 'site-1', code: 'F2', name: 'finished goods', label: null, forHold: false, forFinished: true, blocked: false },
]
export const countRow = (over: Partial<CountRow> = {}): CountRow => ({ owner: null, locationId: 'p-a32', place: 'A3', item: { id: 'it-zip', code: 'SEED-ZIP-60', name: 'Zip black, 60 cm', kind: 'TRIM', baseUom: 'PCS' }, colour: null, lot: null, hide: null, onHold: false, says: '40.0000', ...over })
export const countWindow = (over: Partial<CountWindow> = {}): CountWindow => ({
  site: { id: 'site-1', code: 'A1', name: 'Seed plant A1' },
  place: { id: 'p-a32', code: 'A3', name: 'rack A' },
  item: null,
  lines: [countRow(), countRow({ item: { id: 'it-pull', code: 'SEED-PULL', name: 'Puller', kind: 'HARDWARE', baseUom: 'PCS' }, colour: { id: 'c-red', name: 'Red' }, says: '310.0000' })],
  tooMany: false,
  countedBy: [],
  mayCorrect: true,
  ...over,
})
