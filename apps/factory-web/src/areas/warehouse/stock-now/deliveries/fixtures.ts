import type { Came, Coming, Deliveries, DeliveryFacts, DueLine, FromCustomer } from './api'

/** Made-up deliveries for the tests of Stock › Deliveries. */
const site = { id: 'site-1', code: 'A1', name: 'Seed plant A1' }

export const comingRow = (extra: Partial<Coming> = {}): Coming => ({
  purchaseOrderId: 'po-31',
  number: 'SEED-PO-0031',
  version: 3,
  companyId: 'co-a',
  site,
  supplier: { id: 'sup-zips', name: 'Seed Zips' },
  things: 2,
  first: [
    { name: 'Zip black, 60 cm', kind: 'TRIM', colour: null, quantity: '200.0000', uom: 'PCS', hides: null },
    { name: 'Puller', kind: 'HARDWARE', colour: 'Red', quantity: '300.0000', uom: 'PCS', hides: null },
  ],
  day: '2026-12-22',
  dayFrom: 'THEY_SAID',
  daysLate: 0,
  partly: false,
  waiting: ['SEED-SO-0112'],
  onTheWay: { parcels: 2, note: null, carrier: null, expected: '2026-12-22' },
  mayReceive: true,
  ...extra,
})
export const customerRow = (extra: Partial<FromCustomer> = {}): FromCustomer => ({
  orderId: 'so-112',
  number: 'SEED-SO-0112',
  companyId: 'co-a',
  customer: { id: 'cu-1', name: 'Seed Racing' },
  things: 1,
  first: [{ name: 'Their logo', kind: 'LABEL', colour: null, quantity: '2.0000', uom: 'ROLL', hides: null }],
  wantedBy: '2027-01-12',
  saidAll: null,
  waits: true,
  mayReceive: true,
  ...extra,
})
export const cameRow = (extra: Partial<Came> = {}): Came => ({
  receiptId: 'gr-1',
  number: 'SEED-GR-0027',
  version: 2,
  companyId: 'co-a',
  site,
  from: { id: 'sup-arm', name: 'Seed Armour' },
  fromCustomer: false,
  order: { id: 'po-27', number: 'SEED-PO-0027', takenBack: 'WAITS' },
  things: 1,
  first: [{ name: 'Elbow protector', kind: 'PROTECTOR', colour: null, quantity: '64.0000', uom: 'PCS', hides: null }],
  at: '2026-12-21T10:20:00.000Z',
  by: 'Seed Walter',
  places: ['A4-1'],
  state: 'IN_STOCK',
  notGood: 0,
  badDelivery: null,
  mayTakeBack: true,
  asksWorth: false,
  ...extra,
})
export const deliveries = (extra: Partial<Deliveries> = {}): Deliveries => ({ asOf: '2026-12-22T10:00:00.000Z', today: '2026-12-22', coming: [comingRow()], moreComing: false, fromCustomers: [], came: [], ...extra })

export const dueLine = (extra: Partial<DueLine> = {}): DueLine => ({
  purchaseOrderLineId: 'pl-1',
  seq: 10,
  item: { id: 'it-zip', code: 'SEED-ZIP-40', name: 'Zip red, 40 cm', kind: 'TRIM', tracking: 'NONE', baseUom: 'PCS' },
  colour: null,
  supplierCode: 'Z-40',
  uom: 'PCS',
  ordered: '60.0000',
  open: '60.0000',
  cameBefore: '0.0000',
  hides: null,
  countsHides: false,
  toleranceFrom: 'NONE',
  overPct: null,
  underPct: null,
  waitsTest: false,
  oneDyeBatch: false,
  place: { id: 'pl-a32', code: 'A3-2', name: 'Rack 3', why: 'LAST' },
  ...extra,
})
export const leatherLine = (extra: Partial<DueLine> = {}): DueLine =>
  dueLine({ purchaseOrderLineId: 'pl-2', seq: 20, item: { id: 'it-cow', code: 'SEED-COW', name: 'Cowhide', kind: 'LEATHER', tracking: 'HIDE', baseUom: 'M2' }, colour: { id: 'c-w', name: 'White' }, supplierCode: null, uom: 'M2', ordered: '12.0000', open: '12.0000', hides: 3, overPct: '5', underPct: '5', waitsTest: true, place: null, ...extra })
export const deliveryFacts = (extra: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
  order: { id: 'po-31', number: 'SEED-PO-0031', version: 3, companyId: 'co-a', site },
  supplier: { id: 'sup-zips', name: 'Seed Zips' },
  notice: { id: 'sn-1', parcels: 2, note: null, ddtNumber: 'DN 4471', ddtDate: '2026-12-21' },
  lines: [dueLine()],
  places: [
    { id: 'pl-a32', code: 'A3-2', name: 'Rack 3' },
    { id: 'pl-b1', code: 'B1', name: 'Rack B' },
  ],
  holdPlace: 'HOLD',
  grades: ['A', 'B', 'C'],
  contact: { id: 'ct-1', name: 'Seed Zoe', email: 'quality@seedzips.example.com' },
  language: 'en',
  mail: { ready: true, why: null },
  may: { tell: true, takeBack: true, photos: true, letter: true },
  ...extra,
})
