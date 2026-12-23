import type { Pack, PackLine, PackagesRead, Piece, PieceRow, PiecesRead, Way } from './api'

/** Made-up packages for the tests and the design review: a shop, a rider, a workshop; no real name, address or price. */

const ORDER = { 14: { id: 'order-14', seq: 14, ref: null }, 15: { id: 'order-15', seq: 15, ref: null }, 16: { id: 'order-16', seq: 16, ref: 'SEED-PO-16' } } as const
export const piece = (name: string, size: string | null, order: keyof typeof ORDER, colour = 'Black'): Piece => ({ order: ORDER[order], name, colour, size, person: null, picture: null })
export const SHOP = { from: 'OWN_CUSTOMER', name: 'Seed Moto Shop', lines: '12 Harbour Road', postcode: '10001', city: 'Seedtown', country: 'IT', phone: null } as const

export const row = (id: string, what: Piece, state: PieceRow['state'], quantity: number, more: Partial<PieceRow> = {}): PieceRow => ({ salesOrderLineId: id, sizeKey: what.size ?? '', piece: what, state, quantity, readyOn: state === 'SOON' ? '2026-12-28' : null, inPackage: null, ...more })

const boxShare = (id: string, what: Piece, quantity: number, free = quantity, asked: PiecesRead['boxes'][number]['shares'][number]['asked'] = []) => ({ salesOrderLineId: id, sizeKey: what.size ?? '', piece: what, quantity, free, asked })
export const PIECES: PiecesRead = {
  asOf: '2026-12-22T09:00:00.000Z',
  rows: [
    row('suit', piece('Race suit 1', null, 14), 'READY', 1),
    row('jacket', piece('Club jacket', 'L', 16), 'READY', 10),
    row('hoodie', piece('Team hoodie', 'L', 15), 'READY', 1),
    row('hoodie', piece('Team hoodie', 'L', 15), 'SOON', 12),
    row('gloves', piece('Team gloves', 'S', 14), 'IN_PACKAGE', 6, { inPackage: { id: 'pack-3', seq: 3 } }),
  ],
  boxes: [
    { shipmentId: 'box-1', placeName: 'Seed warehouse', placeCity: 'Seedport', since: '2026-12-10T09:00:00.000Z', pieces: 30, whole: true, shares: [boxShare('tee', piece('Team T-shirt', 'M', 14), 30)], inPackage: null },
    { shipmentId: 'box-2', placeName: 'Seed warehouse', placeCity: 'Seedport', since: '2026-12-11T09:00:00.000Z', pieces: 3, whole: true, shares: [boxShare('suit4', piece('Race suit 4', null, 14), 1), boxShare('clubM', piece('Club jacket', 'M', 16), 2)], inPackage: null },
  ],
  couriers: ['Seed Express'],
  last: { to: { ...SHOP, from: 'TYPED', name: 'Seed Racing workshop', lines: '1 Pit Lane' }, courier: { kind: 'COURIER', name: 'Seed Express' } },
  seesAddress: true,
  maySend: true,
}

const line = (id: string, what: Piece, quantity: number, more: Partial<PackLine> = {}): PackLine => ({ id, place: 'FACTORY', boxId: null, boxPieces: false, salesOrderLineId: id, sizeKey: what.size ?? '', piece: what, quantity, ready: quantity, readyOn: null, answer: 'KEEP', goes: quantity, waits: 0, waitUntil: null, instead: null, ways: [], ...more })
const jackets = { piece: piece('Club jacket', 'L', 16), quantity: 4 }
const WAYS: Way[] = [
  { id: 'hoodie', answer: 'REPLACED', instead: jackets, waitUntil: null, pieces: 4, goesNow: 7, leavesOn: '2026-12-22' },
  { id: 'way-wait', answer: 'WAIT_UNTIL', instead: null, waitUntil: '2026-12-28', pieces: 4, goesNow: 3, leavesOn: '2026-12-28' },
  { id: 'way-out', answer: 'LEFT_OUT', instead: null, waitUntil: null, pieces: 4, goesNow: 3, leavesOn: '2026-12-22' },
]

export const pack = (more: Partial<Pack> = {}): Pack => ({
  id: 'pack-7',
  version: 3,
  seq: 7,
  state: 'CHANGED',
  stage: 'CHANGED',
  place: 1,
  madeBy: 'CUSTOMER',
  askedAt: '2026-12-22T08:10:00.000Z',
  to: SHOP,
  courier: { kind: 'COURIER', name: 'Seed Express' },
  labelSent: false,
  transport: { payer: 'CUSTOMER', decided: true, price: 2400, currency: 'EUR' },
  wantedOn: null,
  leavesOn: '2026-12-22',
  whenNotReady: 'ASK',
  word: null,
  answer: { words: 'The hoodies wait for the print.', by: 'Sam', at: '2026-12-22T09:32:00.000Z' },
  refusal: null,
  pieces: 7,
  orders: [ORDER[14], ORDER[15], ORDER[16]],
  lines: [line('suit', piece('Race suit 1', null, 14), 1), line('jacket', piece('Club jacket', 'L', 16), 2), line('hoodie', piece('Team hoodie', 'L', 15), 4, { ready: 0, readyOn: '2026-12-28', answer: 'REPLACED', goes: 4, instead: jackets, ways: WAYS })],
  change: { things: 1, before: { courier: null, wantedOn: null, transport: null, to: null }, changed: [] },
  shipments: [],
  stopAsked: false,
  steps: [
    { id: 'step-1', kind: 'ASKED', side: 'CUSTOMER', to: 'ASKED', at: '2026-12-22T08:10:00.000Z', by: 'Bianca', mine: true },
    { id: 'step-2', kind: 'CHANGED', side: 'OFFICE', to: 'CHANGED', at: '2026-12-22T09:32:00.000Z', by: 'Sam', mine: false },
  ],
  may: { change: true, takeBack: true, answer: true, stop: false, sendAgain: false },
  ...more,
})
/** Once it is agreed: nothing is offered any more. */
export const agreed = (more: Partial<Pack> = {}): Pack => {
  const base = pack()
  return { ...base, state: 'CONFIRMED', stage: 'CONFIRMED', change: null, lines: base.lines.map((entry) => ({ ...entry, ways: [] })), steps: [...base.steps, { id: 'step-3', kind: 'YES', side: 'CUSTOMER', to: 'CONFIRMED', at: '2026-12-22T10:00:00.000Z', by: 'Bianca', mine: true }], may: { change: true, takeBack: true, answer: false, stop: false, sendAgain: false }, ...more }
}

export const LIST: PackagesRead = {
  asOf: '2026-12-22T09:00:00.000Z',
  packages: [pack(), agreed({ id: 'pack-5', seq: 5, stage: 'ON_THE_WAY', place: 3, may: { change: false, takeBack: false, answer: false, stop: false, sendAgain: false }, shipments: [{ shipmentId: 'sh-1', stage: 'ON_THE_WAY', place: 'FACTORY', carrierName: 'Seed Express', tracking: [{ number: 'SEED-0001', url: 'https://track.example/SEED-0001' }], expectedOn: '2026-12-24T10:00:00.000Z', packedAt: '2026-12-22T08:00:00.000Z', leftAt: '2026-12-22T10:00:00.000Z', arrivedAt: null, pieces: 7, boxes: null }] })],
  sent: [{ shipmentId: 'sh-9', stage: 'ON_THE_WAY', orders: [ORDER[14]], to: { name: 'Seed Racing workshop', city: 'Seedtown' }, viaWarehouse: null, carrierName: 'Seed Express', tracking: [{ number: 'SEED-0002', url: null }], expectedOn: null, leftAt: '2026-12-21T10:00:00.000Z', arrivedAt: null, pieces: 40, shares: [{ piece: piece('Club jacket', 'M', 14), quantity: 40 }] }],
  counts: { ready: 5, mine: 3, yourYes: 1 },
  maySend: true,
}
