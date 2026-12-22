import type { CheckBasket, Checks, ReleasedRow, WaitingRow } from './api'

/** Made-up baskets for the tests of the Quality check page. */

export const waitingRow = (extra: Partial<WaitingRow> = {}): WaitingRow => ({
  bundleId: 'bnd-1',
  code: 'B-000391',
  size: 'L',
  garments: 1,
  label: 'Jacket',
  picture: null,
  serials: ['SA-000391'],
  customer: { code: 'SEED-C1', name: 'Seed Racing' },
  salesOrderId: 'so-1',
  orderNumber: 'SEED-SO-0104',
  promised: '2026-12-23',
  workOrderId: 'wo-1',
  workOrderNumber: 'SEED-WO-0104',
  workOrderSizeId: 'cell-L',
  late: false,
  onHold: false,
  madeBy: ['Seed Sewer'],
  team: null,
  department: 'Quality',
  state: 'TO_CHECK',
  secondName: false,
  way: { way: 'TILES', why: null, inspectionId: null },
  since: '2026-12-22T08:40:00.000Z',
  ...extra,
})

const department = (number: number, name: string) => ({ id: `dept-${number}`, number, name, shortName: name, tone: 'blue', icon: 'shirt', nameI18n: {} })
const step = (code: string, words: string, points: readonly string[] = []) => ({ code, words, required: true, photo: false, done: false, points: points.map((point) => ({ code: point })) })

export const checkBasket = (extra: Partial<CheckBasket> = {}): CheckBasket => ({
  basket: { id: 'bnd-1', code: 'B-000391', workOrderId: 'wo-1' },
  route: {
    steps: [
      { operationId: 'op-cut', seq: 10, name: 'Cutting', department: department(1, 'Cutting'), state: 'DONE' },
      { operationId: 'op-sew', seq: 20, name: 'Stitching', department: department(4, 'Stitching'), state: 'DONE' },
      { operationId: 'op-qc', seq: 30, name: 'Quality', department: department(5, 'Quality'), state: 'HERE' },
      { operationId: 'op-pack', seq: 40, name: 'Packing', department: department(6, 'Packing'), state: 'NEXT' },
    ],
  },
  place: { operationId: 'op-qc' },
  quality: { steps: [step('STITCH', 'Stitching'), step('SIZE', 'Measures'), step('ZIPS', 'Zips', ['ZIPS', 'REFLECTIVES']), step('LABELS', 'Labels', ['CE_MARK'])] },
  check: { rights: { mayPass: true, mayOverFault: true, statementNeeded: false }, standing: null },
  can: { moveBack: true },
  ...extra,
})

export const releasedRow = (extra: Partial<ReleasedRow> = {}): ReleasedRow => ({
  releaseId: 'rel-1',
  number: 'SEED-REL-1',
  bundleId: 'bnd-9',
  code: 'B-000380',
  size: 'M',
  garments: 1,
  workOrderId: 'wo-1',
  workOrderNumber: 'SEED-WO-0104',
  customer: { code: 'SEED-C1', name: 'Seed Racing' },
  releasedAt: '2026-12-22T09:00:00.000Z',
  by: 'Seed Quality',
  undo: true,
  ...extra,
})

export const checksRead = (extra: Partial<Checks> = {}): Checks => ({ waiting: [], notGood: [], released: [], more: false, asOf: '2026-12-22T10:00:00.000Z', ...extra })
