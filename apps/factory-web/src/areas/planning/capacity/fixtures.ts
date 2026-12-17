import { createElement, type ReactNode } from 'react'
import { capacityTiles } from '@nexus/factory-domain/planning/capacity/load'
import { workshopTiles } from '@nexus/factory-domain/planning/subcontract-capacity/rules'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { permissionCheck } from '../../../lib/session/session'
import { officeNavFor } from '../../../shell/nav/office-nav'
import { DEMO_COMPANIES, DEMO_TAG, DEMO_USER, rolePermissions } from '../../../shell/design-data'
import { OfficeShellView, type OfficeShellViewModel } from '../../../shell/office/view/OfficeShellView'
import { SITES } from '../board/fixtures'
import type { Capacity, CapacityCell, CapacityLane, CellOrders } from './api'
import type { Heatmap, Subcontractors, WorkshopCellJobs, WorkshopLine } from './depth/api'
import { heatCellKey, workshopCellKey } from './depth/model'
import { cellKeyOf } from './model'
import type { CapacityModel } from './view-model'
import { CapacityView } from './view/CapacityView'

/**
 * SCR-123 Capacity & load with made-up data: an invented site, two lines ("Linea 1", "Linea 2"), two work centres
 * ("Taglio", "Cucitura"), work orders and styles. Nothing here is a real company, person or number. Drawn inside the
 * Office shell with the planner's navigation. Minutes per line and work centre only: no person anywhere.
 */

const uid = (block: string, n: number) => `0190f0e2-${block}-7000-8000-${String(n).padStart(12, '0')}`
const SITE = SITES[0]!
const TODAY = '2026-11-16'
const plus = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
const WEEKS = [47, 48, 49, 50, 51].map((week, index) => ({ key: `2026-W${week}`, kind: 'WEEK', from: plus(TODAY, index * 7), to: plus(TODAY, index * 7 + 6) }))
const one = (value: number) => value.toFixed(1)

function cell(bucket: (typeof WEEKS)[number], people: number, minutesPerDay: number, efficiency: number, days: number, booked: number, extra: Partial<CapacityCell> = {}): CapacityCell {
  const available = people * minutesPerDay * (efficiency / 100) * days
  return {
    key: bucket.key,
    from: bucket.from,
    to: bucket.to,
    workingDays: days,
    workingMinutes: one(minutesPerDay * days),
    minutesPerDay: days > 0 ? one(minutesPerDay) : null,
    availableMinutes: one(available),
    bookedMinutes: one(booked),
    scheduledMinutes: one(booked * 0.8),
    loadPct: available > 0 ? ((booked / available) * 100).toFixed(1) : null,
    overMinutes: one(Math.max(0, booked - available)),
    people,
    efficiencyPct: efficiency.toFixed(2),
    closedDays: [],
    noShiftDays: [],
    ...extra,
  }
}

function lane(n: number, kind: CapacityLane['kind'], code: string, name: string, people: number, efficiency: number, booked: readonly number[], over: Partial<CapacityLane> = {}): CapacityLane {
  const cells = WEEKS.map((bucket, index) => {
    const closed = bucket.key === '2026-W50'
    return cell(bucket, people, 450, efficiency, closed ? 4 : 5, booked[index] ?? 0, closed ? { closedDays: [{ date: '2026-12-08', reason: 'HOLIDAY', name: 'Immacolata Concezione' }] } : {})
  })
  const available = cells.reduce((sum, entry) => sum + Number(entry.availableMinutes), 0)
  const bookedAll = cells.reduce((sum, entry) => sum + Number(entry.bookedMinutes), 0)
  const free = cells.slice(0, 4).reduce((sum, entry) => sum + Number(entry.availableMinutes) - Number(entry.bookedMinutes), 0)
  return {
    kind,
    id: uid(kind === 'LINE' ? '4444' : '2222', n),
    code,
    name,
    workCentreKind: kind === 'WORK_CENTRE' ? (code === 'CUT' ? 'CUTTING' : 'SEWING') : null,
    stations: people,
    efficiencyPct: efficiency.toFixed(2),
    efficiencySource: kind === 'LINE' ? 'LANE' : 'SITE',
    people,
    peopleSource: kind === 'LINE' ? 'CAPACITY' : 'STATIONS',
    pattern: { id: uid('6060', 1), code: 'DUE-TURNI', name: 'Due turni 6–14 / 14–22', source: 'CALENDAR' },
    calendars: [{ id: uid('6161', 1), scope: 'SITE', name: 'Calendario Stabilimento Demo Nord 2026' }],
    does: null,
    cells,
    overall: { availableMinutes: one(available), bookedMinutes: one(bookedAll), loadPct: available > 0 ? ((bookedAll / available) * 100).toFixed(1) : null, overMinutes: one(Math.max(0, bookedAll - available)) },
    glance: { overThisWeek: Number(cells[0]!.overMinutes) > 0, loadPctThisWeek: cells[0]!.loadPct, freeMinutesNext4Weeks: one(Math.max(0, free)) },
    unplaced: { pastDueMinutes: '0.0', undatedMinutes: '0.0' },
    heldWorkOrders: 0,
    ...over,
  }
}

const LANES: CapacityLane[] = [
  lane(1, 'LINE', 'L1', 'Linea 1', 8, 85, [11200, 9800, 6400, 2100, 0], { unplaced: { pastDueMinutes: '640.0', undatedMinutes: '0.0' } }),
  lane(2, 'LINE', 'L2', 'Linea 2', 6, 90, [13800, 12100, 8800, 4200, 1200], { heldWorkOrders: 1 }),
  lane(3, 'WORK_CENTRE', 'CUT', 'Taglio', 3, 100, [5200, 4100, 2600, 900, 0]),
  lane(4, 'WORK_CENTRE', 'SEW', 'Cucitura', 12, 100, [19800, 17200, 14000, 6100, 2200], { efficiencySource: 'DEFAULT', pattern: { id: 'default', code: 'DEFAULT', name: 'Default', source: 'DEFAULT' }, calendars: [] }),
]

export const CAPACITY: Capacity = {
  site: { id: SITE.id, companyId: SITE.companyId, code: SITE.code, name: SITE.name, timeZone: SITE.timeZone },
  from: TODAY,
  to: WEEKS[4]!.to,
  bucket: 'WEEK',
  today: TODAY,
  asOf: '2026-11-16T08:12:00.000Z',
  buckets: WEEKS,
  lanes: LANES,
  tiles: capacityTiles(LANES),
  workOrdersWithoutLine: 2,
}

const style = (n: number, name: string) => ({ id: uid('6666', n), code: `MOD-${String(n).padStart(3, '0')}`, name })
const ORDERS: CellOrders = {
  lane: { kind: 'LINE', id: LANES[1]!.id, code: 'L2', name: 'Linea 2' },
  from: WEEKS[0]!.from,
  to: WEEKS[0]!.to,
  availableMinutes: LANES[1]!.cells[0]!.availableMinutes,
  bookedMinutes: LANES[1]!.cells[0]!.bookedMinutes,
  loadPct: LANES[1]!.cells[0]!.loadPct,
  orders: [
    { workOrder: { id: uid('9999', 221), number: 'WO-DEMO-0221', status: 'IN_PROGRESS', dueDate: '2026-11-27', style: style(1, 'Giacca Aero') }, operation: { id: uid('7777', 1), seq: 40, code: 'SEW-ASM', name: 'Assemblaggio', standardMinutes: '38.5' }, pieces: 180, minutes: '6930.0', sharePct: '50.2', placedBy: 'SLOT', slot: { id: uid('8888', 1), startAt: '2026-11-16T05:00:00.000Z', endAt: '2026-11-19T13:00:00.000Z' } },
    { workOrder: { id: uid('9999', 222), number: 'WO-DEMO-0222', status: 'RELEASED', dueDate: '2026-11-20', style: style(2, 'Pantalone Strada') }, operation: { id: uid('7777', 2), seq: 30, code: 'SEW-PNL', name: 'Cucitura pannelli', standardMinutes: '22.0' }, pieces: 220, minutes: '4840.0', sharePct: '35.1', placedBy: 'SLOT', slot: { id: uid('8888', 2), startAt: '2026-11-18T05:00:00.000Z', endAt: '2026-11-20T13:00:00.000Z' } },
    { workOrder: { id: uid('9999', 225), number: 'WO-DEMO-0225', status: 'RELEASED', dueDate: '2026-11-22', style: style(3, 'Gilet Tour') }, operation: { id: uid('7777', 3), seq: 20, code: 'SEW-ZIP', name: 'Montaggio zip', standardMinutes: '6.5' }, pieces: 312, minutes: '2028.0', sharePct: '14.7', placedBy: 'DUE_DATE', slot: null },
  ],
}

// ---- B-W2b-338: workshops ("Laboratorio Beta", "Laboratorio Gamma") with their weekly capacity, and the heatmap ----

function workshopLine(n: number, code: string, name: string, kind: string | null, unit: WorkshopLine['unit'], perWeek: number | null, booked: readonly number[], proposed: readonly number[] = []): WorkshopLine {
  const cells = WEEKS.map((bucket, index) => {
    const closed = bucket.key === '2026-W50' ? 1 : 0
    const available = perWeek === null ? null : (perWeek / 5) * (5 - closed)
    const used = booked[index] ?? 0
    return { key: bucket.key, from: bucket.from, to: bucket.to, available: available === null ? null : one(available), booked: one(used), proposed: one(proposed[index] ?? 0), loadPct: available ? ((used / available) * 100).toFixed(1) : null, over: available !== null && used > available, openDays: 5 - closed, closedDays: closed }
  })
  const available = cells.reduce((sum, cell) => sum + Number(cell.available ?? 0), 0)
  const bookedAll = cells.reduce((sum, cell) => sum + Number(cell.booked), 0)
  return {
    kind: 'WORKSHOP',
    id: uid('5555', n),
    code,
    name,
    location: { id: uid('7171', n), code: `SUB-${code}` },
    workCentreKind: kind,
    unit,
    known: perWeek !== null,
    capacity: perWeek === null ? [] : [{ id: uid('5656', n * 10 + (kind ? 1 : 2)), perWeek, validFrom: '2026-11-01', validTo: kind ? null : '2026-12-23' }],
    cells,
    overall: { available: perWeek === null ? null : one(available), booked: one(bookedAll), proposed: one(proposed.reduce((sum, value) => sum + value, 0)), loadPct: perWeek === null || available === 0 ? null : ((bookedAll / available) * 100).toFixed(1), over: cells.some((cell) => cell.over) },
    overThisWeek: cells[0]!.over,
  }
}

const WORKSHOP_LINES: WorkshopLine[] = [
  workshopLine(1, 'LAB-B', 'Laboratorio Beta', 'SEWING', 'MINUTES', 2400, [2690, 1800, 900, 0, 0], [0, 772, 772, 0, 0]),
  workshopLine(1, 'LAB-B', 'Laboratorio Beta', null, 'PIECES', 60, [40, 30, 20, 0, 0]),
  workshopLine(2, 'LAB-G', 'Laboratorio Gamma', null, null, null, [0, 120, 0, 0, 0]),
]

export const SUBCONTRACTORS: Subcontractors = {
  site: CAPACITY.site,
  from: CAPACITY.from,
  to: CAPACITY.to,
  bucket: 'WEEK',
  today: TODAY,
  asOf: CAPACITY.asOf,
  buckets: WEEKS,
  lanes: WORKSHOP_LINES,
  tiles: workshopTiles(WORKSHOP_LINES),
}

const BETA_W47 = workshopCellKey(WORKSHOP_LINES[0]!, '2026-W47')
const JOBS: WorkshopCellJobs = {
  workshop: { id: uid('5555', 1), code: 'LAB-B', name: 'Laboratorio Beta' },
  workCentreKind: 'SEWING',
  unit: 'MINUTES',
  from: WEEKS[0]!.from,
  to: WEEKS[0]!.to,
  available: '2400.0',
  booked: '2690.0',
  proposed: '0.0',
  loadPct: '112.1',
  jobs: [
    { kind: 'ORDER', id: uid('5151', 1), number: 'SC-2026-0004', status: 'ISSUED', proposed: false, workOrder: { id: uid('9999', 221), number: 'WO-DEMO-0221' }, style: 'MOD-001', from: '2026-11-16', to: '2026-11-27', garments: 60, share: '1890.0', sharePct: '70.3' },
    { kind: 'ALLOCATION', id: uid('9999', 222), number: null, status: 'RELEASED', proposed: false, workOrder: { id: uid('9999', 222), number: 'WO-DEMO-0222' }, style: 'MOD-002', from: '2026-11-18', to: '2026-11-25', garments: 20, share: '800.0', sharePct: '29.7' },
  ],
}

const band = (pct: number | null): Heatmap['lanes'][number]['cells'][number]['band'] => (pct === null ? 'UNKNOWN' : pct > 100 ? 'OVER' : pct >= 90 ? 'HIGH' : pct >= 70 ? 'MEDIUM' : 'LOW')
const HEAT_WEEKS = [...WEEKS, { key: '2026-W52', kind: 'WEEK', from: plus(TODAY, 35), to: plus(TODAY, 41) }, { key: '2026-W53', kind: 'WEEK', from: plus(TODAY, 42), to: plus(TODAY, 48) }, { key: '2027-W01', kind: 'WEEK', from: plus(TODAY, 49), to: plus(TODAY, 55) }]
const heatLane = (lane: { kind: 'LINE' | 'WORK_CENTRE' | 'WORKSHOP'; id: string; code: string; name: string; workCentreKind: string | null; unit: 'MINUTES' | 'PIECES' | null }, pcts: readonly (number | null)[]): Heatmap['lanes'][number] => ({
  ...lane,
  cells: HEAT_WEEKS.map((week, index) => {
    const at = pcts[index]
    const pct: number | null = at === undefined ? 0 : at
    const available = pct === null ? null : '10000.0'
    return { key: week.key, from: week.from, to: week.to, loadPct: pct === null ? null : pct.toFixed(1), band: band(pct), text: pct === null ? '—' : `${Math.round(pct)}%`, available, booked: pct === null ? '120.0' : one(pct * 100), over: pct !== null && pct > 100 }
  }),
})

const ours = (lane: CapacityLane) => ({ kind: lane.kind, id: lane.id, code: lane.code, name: lane.name, workCentreKind: lane.workCentreKind, unit: 'MINUTES' as const })

export const HEATMAP: Heatmap = {
  site: CAPACITY.site,
  from: TODAY,
  to: HEAT_WEEKS[7]!.to,
  today: TODAY,
  asOf: CAPACITY.asOf,
  weeks: HEAT_WEEKS.map((week) => ({ key: week.key, from: week.from, to: week.to })),
  lanes: [
    heatLane(ours(LANES[0]!), [79.4, 69.4, 45.3, 14.9, 0, 0, 0, 0]),
    heatLane(ours(LANES[1]!), [113.6, 99.6, 72.4, 34.6, 9.9, 0, 0, 0]),
    heatLane(ours(LANES[2]!), [77.0, 60.7, 38.5, 13.3, 0, 0, 0, 0]),
    heatLane(ours(LANES[3]!), [91.7, 79.6, 64.8, 28.2, 10.2, 0, 0, 0]),
    heatLane({ kind: 'WORKSHOP', id: uid('5555', 1), code: 'LAB-B', name: 'Laboratorio Beta', workCentreKind: 'SEWING', unit: 'MINUTES' }, [112.1, 75.0, 37.5, 0, 0, 0, 0, 0]),
    heatLane({ kind: 'WORKSHOP', id: uid('5555', 1), code: 'LAB-B', name: 'Laboratorio Beta', workCentreKind: null, unit: 'PIECES' }, [66.7, 50.0, 33.3, 0, 0, 0, 0, 0]),
    heatLane({ kind: 'WORKSHOP', id: uid('5555', 2), code: 'LAB-G', name: 'Laboratorio Gamma', workCentreKind: null, unit: null }, [null, null, null, null, null, null, null, null]),
  ],
  counts: { cellsOver: 2, lanesOver: 2 },
}

const HEAT_BETA = heatCellKey(HEATMAP.lanes[4]!, '2026-W47')
const HEAT_L2 = heatCellKey(HEATMAP.lanes[1]!, '2026-W47')

export interface CapacityCase {
  model: CapacityModel
  permissions: readonly string[]
}

function inShell(page: ReactNode, permissions: readonly string[]): ReactNode {
  const shell: OfficeShellViewModel = {
    nav: officeNavFor(permissionCheck(permissions)),
    path: '/planning/capacity',
    switcher: { companies: DEMO_COMPANIES, company: 'DEMO', sites: [], site: null, path: '/planning/capacity' },
    user: { displayName: DEMO_USER.displayName, email: DEMO_USER.email },
    tenantTag: DEMO_TAG,
    banners: [],
  }
  return createElement(OfficeShellView, { model: shell }, page)
}

function CapacityDesign({ model }: { model: CapacityCase }) {
  return inShell(createElement(CapacityView, { model: model.model }), model.permissions)
}

const PLANNER = rolePermissions('planner')
const CONTROLS = { site: SITE.id, from: null, to: null, bucket: 'WEEK' as const, tile: null, f: '', cell: null, heat: null }

function make(over: Partial<CapacityModel> = {}, permissions: readonly string[] = PLANNER): CapacityCase {
  return {
    permissions,
    model: {
      prefix: '/w/DEMO',
      canView: permissions.includes('planning.view'),
      sites: { status: 'ready', value: [SITE] },
      siteId: SITE.id,
      capacity: { status: 'ready', value: CAPACITY },
      cell: null,
      subcontractors: { status: 'ready', value: SUBCONTRACTORS },
      heatmap: { status: 'ready', value: HEATMAP },
      workshopCell: null,
      heatCell: null,
      live: 'live',
      updates: 0,
      dialog: null,
      ...over,
      controls: { ...CONTROLS, ...(over.controls ?? {}) },
    },
  }
}

const L2W47 = cellKeyOf(LANES[1]!, '2026-W47')
const DAYS: Capacity = {
  ...CAPACITY,
  bucket: 'DAY',
  to: plus(TODAY, 6),
  buckets: [0, 1, 2, 3, 4, 5, 6].map((index) => ({ key: plus(TODAY, index), kind: 'DAY', from: plus(TODAY, index), to: plus(TODAY, index) })),
  lanes: LANES.map((entry) => ({
    ...entry,
    cells: [0, 1, 2, 3, 4, 5, 6].map((index) => {
      const day = plus(TODAY, index)
      const weekend = index >= 5
      return cell({ key: day, kind: 'DAY', from: day, to: day }, entry.people, 450, Number(entry.efficiencyPct), weekend ? 0 : 1, weekend ? 0 : Number(entry.cells[0]!.bookedMinutes) / 5, weekend ? { noShiftDays: [day] } : {})
    }),
  })),
}

export const designScreen = defineDesignScreen<CapacityCase>({
  screen: 'SCR-123',
  title: 'Capacity & load',
  view: CapacityDesign,
  cases: [
    { id: 'weeks', label: 'Load against capacity, the next five weeks by week (planner)', model: make(), note: 'Linea 2 is over this week: the bar says the minutes over, never colour alone. Week 50 has the 8 Dec holiday. The bar opens the orders; ⓘ says how the capacity is made. Below the lanes, the workshops with their weekly minutes or garments (W2b): Beta’s sewing is over this week, the plan proposes more in weeks 48–49 (said apart, never in the %), Gamma has no capacity set (—). Then the Load heatmap.' },
    { id: 'tile-subs', label: 'Tile pressed: subcontractors over their capacity', model: make({ controls: { ...CONTROLS, tile: 'subs' } }), note: 'The table shows the workshop lines over this week.' },
    { id: 'workshop-cell', label: 'A workshop cell: Laboratorio Beta · sewing · week 47', model: make({ controls: { ...CONTROLS, cell: BETA_W47 }, workshopCell: { key: BETA_W47, jobs: { status: 'ready', value: JOBS } } }), note: 'How its capacity is made (2,400 min a week for sewing, shared over the open weekdays), then the work behind it: a subcontract order and a part on Lines & subcontractors.' },
    { id: 'workshop-cell-loading', label: 'A workshop cell: reading', model: make({ controls: { ...CONTROLS, cell: BETA_W47 }, workshopCell: { key: BETA_W47, jobs: { status: 'loading' } } }) },
    { id: 'heat-cell', label: 'Heatmap: a workshop cell opens the same DetailModal', model: make({ controls: { ...CONTROLS, heat: HEAT_BETA }, heatCell: { key: HEAT_BETA, detail: { status: 'ready', value: { kind: 'workshop', jobs: JOBS } } } }) },
    { id: 'heat-cell-lane', label: 'Heatmap: a line’s cell (Linea 2 · week 47)', model: make({ controls: { ...CONTROLS, heat: HEAT_L2 }, heatCell: { key: HEAT_L2, detail: { status: 'ready', value: { kind: 'lane', orders: ORDERS } } } }) },
    { id: 'heat-loading', label: 'Heatmap: reading (the axes named)', model: make({ heatmap: { status: 'loading' } }) },
    { id: 'heat-error', label: 'Heatmap could not be read', model: make({ heatmap: { status: 'error', problem: 'error.offline' } }), note: 'A failed read is never drawn as an empty heatmap.' },
    { id: 'subs-error', label: 'The workshops could not be read: our lanes stay, the tile says —', model: make({ subcontractors: { status: 'error', problem: 'error.failed' } }) },
    { id: 'days', label: 'Bucket Day: the weekend has no shift', model: make({ capacity: { status: 'ready', value: DAYS }, controls: { ...CONTROLS, bucket: 'DAY' } }) },
    { id: 'tile-over', label: 'Tile pressed: lanes over 100% this week', model: make({ controls: { ...CONTROLS, tile: 'over' } }) },
    { id: 'filter-over', label: 'N33: the filter bar, over its capacity: the red rows, and the tiles count them', model: make({ controls: { ...CONTROLS, f: 'overloaded:yes' } }) },
    { id: 'filter-tile-empty', label: 'N33: a tile none of the filtered lanes matches', model: make({ controls: { ...CONTROLS, tile: 'over', f: 'overloaded:no' } }) },
    { id: 'tile-most', label: 'Tile pressed: the most loaded lane', model: make({ controls: { ...CONTROLS, tile: 'most' } }) },
    { id: 'cell', label: 'A cell’s orders: Linea 2 · week 47 (J / K across cells)', model: make({ controls: { ...CONTROLS, cell: L2W47 }, cell: { key: L2W47, orders: { status: 'ready', value: ORDERS } } }), note: 'Per work order and operation: garments still to do, minutes, share; placed by the board or at the due date. Open on board opens a window of its own.' },
    { id: 'cell-loading', label: 'A cell’s orders: reading', model: make({ controls: { ...CONTROLS, cell: L2W47 }, cell: { key: L2W47, orders: { status: 'loading' } } }) },
    { id: 'cell-error', label: 'A cell’s orders could not be read', model: make({ controls: { ...CONTROLS, cell: L2W47 }, cell: { key: L2W47, orders: { status: 'error', problem: 'error.offline' } } }) },
    { id: 'selection', label: 'Selection: Open 2 on the board, Export 2', model: make({ selected: [`LINE:${LANES[0]!.id}`, `LINE:${LANES[1]!.id}`] }) },
    { id: 'live-update', label: 'A move on the board: 2 updates · Show', model: make({ updates: 2 }) },
    { id: 'keys', label: 'Keyboard shortcuts', model: make({ dialog: { kind: 'keys' } }) },
    { id: 'keyboard', label: 'Keyboard: the keys sit in the footer icon', model: make({ focusRow: 1, keysOpen: true }) },
    { id: 'two-sites', label: 'Two sites: the site is picked in the band', model: make({ sites: { status: 'ready', value: SITES } }) },
    { id: 'period-backwards', label: 'A period that ends before it starts', model: make({ capacity: { status: 'error', problem: 'period.backwards' }, controls: { ...CONTROLS, from: '2026-12-01', to: '2026-11-20' } }) },
    { id: 'empty', label: 'No lanes on this site yet', model: make({ capacity: { status: 'ready', value: { ...CAPACITY, lanes: [], tiles: { lanesOverThisWeek: 0, freeMinutesNext4Weeks: { lines: '0.0', workCentres: '0.0' }, mostLoadedThisWeek: null }, workOrdersWithoutLine: 0 } } }) },
    { id: 'loading', label: 'Loading', model: make({ capacity: { status: 'loading' }, live: 'connecting' }) },
    { id: 'error', label: 'Couldn’t load load against capacity', model: make({ capacity: { status: 'error', problem: 'error.offline' }, live: 'offline' }), note: 'A failed read is never drawn as an empty table; the tiles say —.' },
    { id: 'read-only', label: 'Read-only: the same numbers (nothing is written here)', model: make({}, rolePermissions('read_only')) },
    { id: 'no-permission', label: 'Sales: no planning.view — the page says so', model: make({}, rolePermissions('sales')) },
  ],
})
