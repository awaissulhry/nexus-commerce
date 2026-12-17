import { historyRowSchema, type HistoryRow } from './api'

/** S5 N26 — made-up rows for the history page's tests (GET /production/history). Names, codes and times invented. */

const CUTTING = { id: 'dept-2', name: 'Cutting', shortName: 'Cutting' }
const STITCHING = { id: 'dept-4', name: 'Stitching', shortName: 'Stitching' }
export const worker = (name: string) => ({ kind: 'WORKER', id: `wrk-${name.toLowerCase()}`, name, hidden: false })

export const row = (extra: Record<string, unknown> = {}): HistoryRow =>
  historyRowSchema.parse({
    id: 'row-1',
    at: '2026-12-17T09:40:00.000Z',
    act: 'TAKEN_BACK',
    siteId: 'site-demo',
    basket: { id: 'bundle-1', code: 'BN-DEMO-0000CH-K' },
    order: { id: 'order-100', number: 'DEMO-SO-0104' },
    customer: { id: 'cus-1', code: 'SEED', name: 'Seed Racing Example' },
    step: { id: 'op-cut', name: 'Cut' },
    department: CUTTING,
    toStep: null,
    toDepartment: null,
    team: { id: 'team-blue', name: 'Team Blue' },
    to: null,
    from: worker('Omar'),
    by: worker('Tilde'),
    byDevice: 'HANDHELD',
    reason: null,
    held: { from: '2026-12-17T09:02:00.000Z', to: '2026-12-17T09:40:00.000Z' },
    workerHidden: false,
    ...extra,
  })

export const ROWS: readonly HistoryRow[] = [
  row(),
  row({ id: 'row-2', act: 'MOVED', toDepartment: STITCHING, toStep: { id: 'op-stitch', name: 'Stitch' }, held: null, from: null, by: { kind: 'OFFICE', id: 'usr-1', name: 'Petra Office', hidden: false }, byDevice: null }),
  row({ id: 'row-3', act: 'TEAM_GIVEN', basket: null, department: null, step: null, held: null, from: null, by: { kind: 'RULE', id: null, name: null, hidden: false }, byDevice: null }),
  row({ id: 'row-4', act: 'GIVEN', siteId: 'site-quiet', to: { kind: 'WORKER', id: 'wrk-x', name: null, hidden: true }, from: null, held: null, workerHidden: true }),
]
