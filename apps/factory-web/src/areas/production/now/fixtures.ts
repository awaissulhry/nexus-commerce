import { CUTTING, dept, PATTERN } from '../baskets/fixtures'
import type { Now, NowBasket, NowRow } from './api'

/** Made-up data for the tests of Production › Now: invented customers, codes and people. */

export const STITCHING = dept(4, 'Stitching', 'cyan', 'shirt')
export const QUALITY = dept(5, 'Quality', 'purple', 'shield-check')
export const PACKING = dept(6, 'Packing', 'yellow', 'package')
export const SITE = 'site-a'

const words = (en: string) => ({ it: `${en} (it)`, en, i18n: {} })
const route = (here: string | null, extra: Readonly<Record<string, string>> = {}): NowBasket['route'] => {
  let done = here !== null
  return [CUTTING, STITCHING, QUALITY, PACKING].map((department) => {
    const at = department.id === here
    if (at) done = false
    return { operationId: `op-${department.id}`, departmentId: department.id, state: extra[department.id] ?? (at ? 'HERE' : done || here === null ? 'DONE' : 'TODO'), added: false }
  })
}

export const basket = (ref: string, departmentId: string | null, extra: Partial<NowBasket> = {}, steps: Readonly<Record<string, string>> = {}): NowBasket => ({
  bundleId: `bundle-${ref}`,
  code: `BN-SD-${ref}-1`,
  workOrderId: 'wo-1',
  size: '50',
  label: 'Race jacket',
  pieces: null,
  departmentId,
  ready: departmentId === null,
  state: 'WAITING',
  since: '2027-03-09T09:10:00.000Z',
  worker: null,
  someone: false,
  given: null,
  first: false,
  held: false,
  route: route(departmentId, steps),
  ...extra,
})

export const row = (key: string, extra: Partial<NowRow> = {}): NowRow => ({
  key: `order:${key}`,
  kind: 'ORDER',
  orderId: `order-${key}`,
  number: `SO-${key}`,
  title: `Seed jackets ${key}`,
  customer: { code: 'SEED', name: 'Seed Racing' },
  picture: null,
  due: '2027-03-11',
  late: null,
  reason: 'NOBODY',
  act: 'GIVE',
  group: 'DO',
  filters: ['NOBODY'],
  about: ['bundle-0401', 'bundle-0402'],
  places: [{ departmentId: STITCHING.id, baskets: 2 }, { departmentId: QUALITY.id, baskets: 1 }],
  pieces: null,
  baskets: [basket('0401', STITCHING.id), basket('0402', STITCHING.id, { size: '52' }), basket('0398', QUALITY.id, { state: 'WORKING', worker: 'Quinn Quality' })],
  calls: [],
  lates: [],
  holds: [],
  first: null,
  teams: [{ id: 'team-1', name: 'Team One' }],
  workOrders: [{ id: 'wo-1', number: 'WO-1', version: 3, held: false, shared: false }],
  ...extra,
})

export const LATE_ROW = row('0106', {
  reason: 'FLOOR_SAYS',
  act: 'LATE',
  filters: ['LATE', 'ASKS'],
  late: { why: 'FLOOR_SAYS', days: 2 },
  about: ['bundle-0409'],
  baskets: [basket('0409', CUTTING.id, { state: 'WORKING', worker: 'Carla Cutter' })],
  places: [{ departmentId: CUTTING.id, baskets: 1 }],
  lates: [{ id: 'late-1', version: 1, days: 2, reason: 'MATERIAL', state: 'OPEN', at: '2027-03-10T07:20:00.000Z', by: 'Tilde Leader' }],
})
export const CALL_ROW = row('0104', {
  reason: 'CALL',
  act: 'ANSWER',
  filters: ['LATE', 'ASKS'],
  due: '2027-03-06',
  late: { why: 'DAY_OVER', days: 4 },
  calls: [{ id: 'call-1', version: 1, bundleId: 'bundle-0401', code: 'DESIGN', words: words('The logo is missing'), icon: null, note: null, place: 'Patch table', status: 'SENT', sentAt: '2027-03-10T08:25:00.000Z', by: 'Petra Printer', designer: true }],
})
export const READY_ROW = row('0099', { reason: 'READY', act: 'SHIP', group: 'WELL', filters: ['READY'], about: ['bundle-0390'], places: [{ departmentId: null, baskets: 1 }], baskets: [basket('0390', null)] })
export const HELD_ROW = row('0110', { reason: 'HOLD', act: 'LET_GO', filters: ['HOLD'], holds: [{ workOrderId: 'wo-1', holdId: 'hold-1', version: 2, kind: 'PRODUCTION', words: words('Material'), since: '2027-03-09T09:10:00.000Z' }] })
export const START_ROW = row('0107', { reason: 'TO_START', act: 'START', filters: ['START'], about: [], places: [], pieces: 3, baskets: [], workOrders: [] })

export const now = (rows: readonly NowRow[], extra: Partial<Now> = {}): Now => ({
  today: '2027-03-10',
  asOf: '2027-03-10T09:00:00.000Z',
  departments: [
    { department: PATTERN, baskets: 0, nobody: 0, work: null },
    { department: CUTTING, baskets: 1, nobody: 0, work: { unit: 'HALF_DAY', days: 0 } },
    { department: STITCHING, baskets: 2, nobody: 2, work: { unit: 'DAYS', days: 4 } },
    { department: QUALITY, baskets: 1, nobody: 0, work: null },
    { department: PACKING, baskets: 0, nobody: 0, work: null },
  ],
  ready: { baskets: 1, orders: 1 },
  rows: [...rows],
  people: [
    { workerId: 'w-nora', siteId: SITE, name: 'Nora Needle', departmentIds: [STITCHING.id], teams: ['Team One'], works: ['BN-SD-0388-1'], given: [], elsewhere: false, signedIn: true },
    { workerId: 'w-carla', siteId: SITE, name: 'Carla Cutter', departmentIds: [CUTTING.id], teams: [], works: [], given: [], elsewhere: false, signedIn: true },
    { workerId: 'w-stan', siteId: SITE, name: 'Stan Stitcher', departmentIds: [STITCHING.id], teams: ['Team One'], works: [], given: [], elsewhere: false, signedIn: true },
  ],
  teams: [
    { id: 'team-1', siteId: SITE, name: 'Team One', leader: 'Tilde Leader', baskets: 4, most: null, takesNewOrders: true },
    { id: 'team-2', siteId: SITE, name: 'Team Two', leader: null, baskets: null, most: null, takesNewOrders: true },
  ],
  holdReasons: { order: [{ code: 'MATERIAL', words: words('Material'), needsNote: false }], basket: [{ code: 'FAULT', words: words('A fault'), needsNote: true }] },
  more: false,
  ...extra,
})
