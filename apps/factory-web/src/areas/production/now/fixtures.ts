import { createElement } from 'react'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import { CUTTING, dept, PATTERN } from '../baskets/fixtures'
import type { Now, NowBasket, NowRow } from './api'
import { departmentsOf, firstPane, firstTicks, NO_ROUTE_CHANGE, NOW_NAMESPACES, nowRights, openRowOf, SHOW_ALL, type NowRights } from './model'
import { NowView, type NowActions, type NowModel } from './view/NowView'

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
  firsts: [],
  others: 0,
  leftOut: 0,
  toStart: 0,
  oneFirst: false,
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
/** Printed, and one piece got its size only later. */
export const PART_ROW = row('0112', { reason: 'PART_LEFT', act: 'START_REST', filters: ['START'], about: [], toStart: 1 })
export const START_ROW = row('0107', { reason: 'TO_START', act: 'START', filters: ['START'], about: [], places: [], pieces: 3, oneFirst: true, baskets: [], workOrders: [] })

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

const rightsOf = (role: string): NowRights => nowRights(ROLE_TEMPLATES.find((one) => one.key === role)!.permissions)
const nothing = (): void => undefined
const noActions = new Proxy({}, { get: () => nothing }) as NowActions
const FIRST_ROW = row('0120', { reason: 'FIRST_YES', act: 'REST', group: 'DO', filters: [], firsts: [{ id: 'piece-1', version: 2, step: 'YES', note: 'Very nice.', other: null, ask: null, lost: false, label: 'Race suit · Black', size: '50' }] })
/** The page as a person sees it: the first row open, as it opens by itself. */
function pageOf(rows: readonly NowRow[], role = 'production_manager', open: NowRow | null = openRowOf(rows, null)): NowModel {
  const answer = now(rows)
  const rights = rightsOf(role)
  return { prefix: '/w/DEMO', now: answer, departments: departmentsOf(answer, 'en'), problem: null, show: SHOW_ALL, rows, row: open, side: open !== null, ticks: open ? firstTicks(open) : [], pane: open ? firstPane(open, rights) : null, route: NO_ROUTE_CHANGE, hold: { whole: false, reason: null, note: '' }, askText: '', busy: false, said: null, restStops: [], rights, siteId: SITE, canBuy: true, canChat: true, read: new Date(answer.asOf) }
}
const ALL_ROWS = [LATE_ROW, CALL_ROW, START_ROW, HELD_ROW, FIRST_ROW, READY_ROW]

/** A garment that came back: one in the hands of who sews, one that is done and waits for "Complete". */
const REPAIR_ROW = row('repair-1', { key: 'work:wo-r1', kind: 'WORK', repair: true, orderId: null, number: 'WO-00031', title: 'Seed race jacket', due: null, teams: [], reason: 'WORKING', act: 'LOOK', group: 'WELL', about: ['bundle-0501'], places: [{ departmentId: STITCHING.id, baskets: 1 }], baskets: [basket('0501', STITCHING.id, { state: 'WORKING', worker: 'Sana Stitching' })], filters: [], workOrders: [{ id: 'wo-r1', number: 'WO-00031', version: 2, held: false, shared: false }] })
const REPAIR_DONE = row('repair-2', { ...REPAIR_ROW, key: 'work:wo-r2', number: 'WO-00030', title: 'Seed race suit', reason: 'READY', act: 'LOOK', group: 'DO', about: ['bundle-0500'], places: [{ departmentId: null, baskets: 1 }], baskets: [basket('0500', null)], workOrders: [{ id: 'wo-r2', number: 'WO-00030', version: 4, held: false, shared: false }] })

export const designScreen = defineDesignScreen<NowModel>({
  screen: 'SCR-080-now',
  title: 'Production › Now',
  view: ({ model }) => createElement(WithMessages, { namespaces: NOW_NAMESPACES }, createElement(NowView, { model, actions: noActions })),
  cases: [
    { id: 'manager', label: 'The production manager: the late order is open', model: pageOf(ALL_ROWS) },
    { id: 'start', label: 'An order to start', model: pageOf(ALL_ROWS, 'production_manager', START_ROW) },
    { id: 'first', label: 'One piece was made first: the customer said yes', model: pageOf(ALL_ROWS, 'production_manager', FIRST_ROW) },
    { id: 'first-ask', label: 'After a change: is this piece changed too?', model: pageOf(ALL_ROWS, 'owner', { ...FIRST_ROW, reason: 'FIRST_CHANGE', act: 'FIRST', firsts: [{ ...FIRST_ROW.firsts[0]!, step: 'CHANGE', note: 'Another zip.', ask: { en: 'The order takes version 4 now. What is different: Made-up zip. Is this piece changed too?', it: 'L’ordine ora prende la versione 4. Che cosa è diverso: Made-up zip. È cambiato anche questo pezzo?' } }] }) },
    { id: 'first-lost', label: 'The first piece was cancelled', model: pageOf(ALL_ROWS, 'production_manager', { ...FIRST_ROW, reason: 'TO_START', act: 'START', firsts: [{ ...FIRST_ROW.firsts[0]!, step: 'MAKING', note: null, lost: true }] }) },
    { id: 'first-other', label: 'The yes was for another version', model: pageOf(ALL_ROWS, 'production_manager', { ...FIRST_ROW, firsts: [{ ...FIRST_ROW.firsts[0]!, other: { en: 'The customer said yes to version 3. This is version 4. What changed: Made-up lining.', it: 'Il cliente ha detto di sì alla versione 3. Questa è la versione 4. Che cosa è cambiato: Fodera di prova.' }, ask: null, lost: false }] }) },
    { id: 'first-two', label: 'Two pieces were made first, and trousers that wait for none', model: pageOf(ALL_ROWS, 'owner', { ...FIRST_ROW, reason: 'FIRST_WAITS', act: 'FIRST', others: 10, firsts: [{ ...FIRST_ROW.firsts[0]!, step: 'WAITS', note: null }, { ...FIRST_ROW.firsts[0]!, id: 'piece-2', label: 'Race suit · Red', size: '52' }] }) },
    { id: 'repair', label: 'A repair on the floor, and one that is done: work of its own', model: pageOf([REPAIR_DONE, REPAIR_ROW, ...ALL_ROWS], 'production_manager', REPAIR_DONE) },
    { id: 'part-left', label: 'One piece of a printed order has no work yet', model: pageOf(ALL_ROWS, 'production_manager', PART_ROW) },
    { id: 'leaders', label: 'The team has it, and only its leader gives baskets out; one piece never started', model: pageOf(ALL_ROWS, 'production_manager', row('0111', { act: 'LOOK', group: 'WELL', leftOut: 1 })) },
    { id: 'sales', label: 'Sales', model: pageOf(ALL_ROWS, 'sales') },
    { id: 'calm', label: 'Nothing to do', model: pageOf([], 'production_manager', null) },
  ],
})
