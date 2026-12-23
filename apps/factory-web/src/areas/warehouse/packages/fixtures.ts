import type { OfficeFull, OfficeLine, OfficePackage, OfficePiece, OfficePieces, Proposal } from './api'

/** Made-up packages for the tests of the office's cards: no real name, address or price. */

export const piece = (name: string, size: string | null, order: string, colour = 'Black', more: Partial<OfficePiece> = {}): OfficePiece => ({ salesOrderLineId: `${name}-${order}`, sizeKey: size ?? '', order: { id: `order-${order}`, number: `SEED-SO-${order}` }, name, code: `SEED-${name.toUpperCase()}`, colour, size, madeToMeasure: size === null, picture: null, ...more })
const way = (kind: Proposal['kind'], answer: Proposal['answer'], needsCustomer: boolean, more: Partial<Proposal> = {}): Proposal => ({ kind, answer, keeps: 0, instead: null, waitUntil: null, needsCustomer, after: null, ...more })

const WHITE = piece('Jacket', 'L', '0112', 'White')
const BLACK = piece('Jacket', 'L', '0114')
export const WAYS: Proposal[] = [
  way('REPLACE', 'REPLACED', true, { instead: { piece: BLACK, quantity: 1 }, after: { ready: 1, open: 4, promised: '2027-01-08' } }),
  way('WAIT', 'WAIT_UNTIL', true, { waitUntil: '2026-12-29' }),
  way('WITHOUT', 'LEFT_OUT', true),
]
const line = (id: string, of: OfficePiece, quantity: number, more: Partial<OfficeLine> = {}): OfficeLine => ({ id, place: 'FACTORY', piece: of, quantity, ready: quantity, readyOn: null, where: null, answered: null, proposals: [], ...more })
export const missingLine = (more: Partial<OfficeLine> = {}): OfficeLine => line('white', WHITE, 1, { ready: 0, readyOn: '2026-12-29', where: { en: 'Stitching', it: 'Cucitura' }, proposals: WAYS, ...more })

const NONE = { yes: false, change: false, no: false, takeBack: false, openAgain: false }
export const pack = (more: Partial<OfficePackage> = {}): OfficePackage => ({
  id: 'pack-7',
  version: 2,
  seq: 7,
  companyId: 'company-1',
  party: { id: 'party-1', code: 'SEEDR', name: 'Seed Racing' },
  state: 'ASKED',
  stage: 'ASKED',
  askedAt: '2026-12-22T08:12:00.000Z',
  askedBy: { id: 'user-1', name: 'Bianca Buyer' },
  to: { from: 'OWN_CUSTOMER', name: 'Seed Moto Shop', lines: '12 Harbour Road', postcode: '10001', city: 'Seedtown', country: 'DE', phone: null },
  courier: { kind: 'COURIER', name: 'Seed Express' },
  label: null,
  transport: { payer: 'CUSTOMER_ACCOUNT', decided: true, price: 0, currency: 'EUR' },
  payerAsk: null,
  wantedOn: null,
  leavesOn: null,
  word: 'For the fair, please.',
  answer: null,
  pieces: { asked: 3, ready: 3 },
  orders: [{ id: 'order-0112', number: 'SEED-SO-0112' }, { id: 'order-0114', number: 'SEED-SO-0114' }],
  lines: [line('suit', piece('Suit', null, '0112'), 1), line('hoodie', piece('Hoodie', 'M', '0114'), 2)],
  warnings: [],
  main: 'YES',
  shipments: [],
  proposal: null,
  news: null,
  stopAskedAt: null,
  steps: [{ id: 'step-1', kind: 'ASKED', side: 'CUSTOMER', at: '2026-12-22T08:12:00.000Z', by: 'Bianca Buyer' }],
  may: { ...NONE, yes: true, change: true, no: true },
  ...more,
})
/** One piece is not ready: the app's best way needs their yes. */
export const lacking = (more: Partial<OfficePackage> = {}): OfficePackage => {
  const base = pack()
  return { ...base, pieces: { asked: 4, ready: 3 }, lines: [...base.lines, missingLine()], main: 'SEND_CHANGE', warnings: [{ code: 'NOT_PAID', order: { id: 'order-0112', number: 'SEED-SO-0112' }, value: null }], ...more }
}
const SHIPMENT = { shipmentId: 'sh-1', number: 'SEED-SH-0001', stage: 'WAITS' as const, pieces: 3, packer: null }
export const sent = (): OfficePackage => lacking({ id: 'pack-8', seq: 8, state: 'CHANGED', stage: 'CHANGED', main: null, answer: { words: null, by: { id: 'user-2', name: 'Walter' }, at: '2026-12-22T09:24:00.000Z' }, may: { ...NONE, change: true, no: true, takeBack: true } })
export const toPack = (more: Partial<OfficePackage> = {}): OfficePackage => pack({ id: 'pack-6', seq: 6, state: 'CONFIRMED', stage: 'CONFIRMED', main: null, leavesOn: '2026-12-23', shipments: [SHIPMENT], answer: { words: null, by: { id: 'user-2', name: 'Walter' }, at: '2026-12-22T09:24:00.000Z' }, may: { ...NONE, change: true, takeBack: true }, ...more })
export const benched = (): OfficePackage => toPack({ id: 'pack-12', seq: 12, proposal: { stepId: 'step-5', by: 'Otto', words: 'It has a stain.', at: '2026-12-22T10:00:00.000Z', lines: [{ lineId: 'hoodie', answer: 'LEFT_OUT', keeps: 1, instead: null, waitUntil: null }] } })
export const stopped = (): OfficePackage => toPack({ id: 'pack-13', seq: 13, stage: 'PACKING', stopAskedAt: '2026-12-22T10:00:00.000Z' })

export const FULL: OfficeFull = { package: lacking(), others: [{ lineId: 'white', pieces: [{ piece: BLACK, ready: 2, same: false, after: null }, { piece: piece('Jacket', 'L', '0120', 'White'), ready: 1, same: true, after: null }] }], couriers: ['Seed Express'] }
export const PIECES: OfficePieces = {
  rows: [{ piece: BLACK, ready: 2, soon: 0, readyOn: null }, { piece: WHITE, ready: 0, soon: 3, readyOn: '2026-12-29' }],
  boxes: [{ shipmentId: 'box-1', placeName: 'Seed warehouse', placeCity: 'Seedport', whole: true, shares: [{ piece: BLACK, quantity: 30, free: 30 }], inPackage: null }],
  couriers: ['Seed Express'],
  last: null,
}
