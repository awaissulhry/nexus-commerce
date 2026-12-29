import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { FIXED_DEPARTMENTS, type Department } from '../../../../lib/department/model'
import { WithMessages } from '../../../../record-panels/i18n'
import type { RoutingView } from '../api'
import { demoBom, demoRouting, demoStyle } from '../demo/fixtures'
import type { Look } from './api'
import { added, changesOf, MADE_NS, NO_CHANGE, type Draft, type Facts, type Tile } from './model'
import { MadeView, type MadeActions, type MadeModel } from './view/MadeView'

const UNITS: Readonly<Record<string, string>> = { FT2: 'ft²', M: 'm', PCS: 'pcs' }

/** Made-up data of "How it is made": five departments, the demo product's materials, two orders in work. */

export const departments: Department[] = FIXED_DEPARTMENTS.map((one) => ({ ...one, name: `Department ${one.no}`, shortName: `D${one.no}`, id: `d${one.no}` }))
export const tile = (no: number, stepId: string | null = `s${no}`): Tile => ({ key: stepId ?? `new-${no}`, stepId, departmentId: `d${no}` })
export const base = [tile(1), tile(2), tile(4), tile(5), tile(6)]
export const bom = demoBom()
export const routing = { ...demoRouting(), steps: base.map((one, index) => ({ ...demoRouting().steps[0]!, id: one.stepId!, seq: (index + 1) * 10, standardMinutes: '0', department: { id: one.departmentId, number: index + 1 } })) } as RoutingView
export const facts: Facts = { bom, routing, departments, amount: (value, uom) => `${value} ${uom}`, minutes: (value) => `${value} min` }
const nothing = () => undefined
export const actions: MadeActions = { onRetry: nothing, onSelect: nothing, onMove: nothing, onPlace: nothing, onTakeOut: nothing, onAddDepartment: nothing, onUsual: nothing, onMinutes: nothing, onColourOf: nothing, onRowColour: nothing, onNewMaterial: () => Promise.resolve({ problem: 'bom.new.problem.other' }), onTemplates: nothing, onTemplate: nothing, onAmount: nothing, onSizeAmount: nothing, onOut: nothing, onTick: nothing, onTake: nothing, onPicked: nothing, onSwap: nothing, onSwapColour: nothing, onFind: nothing, onAdd: nothing, onDropNew: nothing, onUndoAll: nothing, onSave: nothing, onKeep: nothing, onAgain: nothing }
export const inUse = demoStyle().revisions.find((one) => one.status === 'RELEASED')!
export const model = (change: Partial<MadeModel> = {}): MadeModel => ({
  style: { id: 'style-1', name: 'Made-up suit', archived: false },
  revision: inUse,
  prefix: '/w/DEMO',
  bom: { status: 'ready', value: bom },
  routing: { status: 'ready', value: routing },
  route: base,
  draft: NO_CHANGE,
  changes: [],
  wrong: [],
  who: { inWork: { count: 5, first: [{ id: 'o1', number: 'SO-1' }, { id: 'o2', number: 'SO-2' }, { id: 'o3', number: 'SO-3' }] }, next: { count: 1, first: [{ id: 'o4', number: 'SO-4' }] }, older: [], may: { use: true, materials: true, route: true } },
  look: null,
  inUse: 3,
  ticks: {},
  lookFirst: false,
  departments,
  templates: null,
  found: null,
  colours: null,
  product: [{ id: 'c1', code: 'BLK', name: 'Black' }, { id: 'c2', code: 'RED', name: 'Red' }],
  selected: null,
  patterns: [],
  busy: false,
  stops: [],
  leathers: { rows: [], library: null },
  amount: (value, uom) => `${value} ${UNITS[uom] ?? uom}`,
  ...change,
})

export const draft = (change: Partial<Draft>): Draft => ({ ...NO_CHANGE, ...change })
export const plain = bom.lines.find((line) => !line.sizeDependent)!
const change = draft({ route: added(base, 'd3', 'new-1', departments), amounts: { [plain.id]: '7' }, minutes: { s2: '25', 'new-1': '40' } })
const waits = (number: string, change: Partial<Look['orders'][number]> = {}): Look['orders'][number] => ({ id: `o-${number}`, number, version: 2, yesTo: null, why: null, takes: true, mayTick: true, ...change })
/** Three orders wait: one takes the change, the customer of one said yes to the version it has, a part of one left already. */
export const look: Look = {
  orders: [waits('SO-4'), waits('SO-5', { yesTo: 2, why: 'YES', takes: false }), waits('SO-6', { version: 1, why: 'SHIPPED', takes: false, mayTick: false })],
  certificates: [],
  empty: [],
  stops: [],
  checker: null,
}
export const changed = model({ draft: change, route: change.route, changes: changesOf(change, facts), selected: 's2' })
export const old = model({ revision: { ...inUse, status: 'OBSOLETE' } })
export const started = model({ revision: { ...inUse, status: 'DRAFT' } })

export const designScreen = defineDesignScreen<MadeModel>({
  screen: 'SCR-041-made',
  title: 'Product › How it is made',
  view: ({ model: made }) => createElement(WithMessages, { namespaces: [MADE_NS, 'products'] }, createElement(MadeView, { model: made, actions })),
  cases: [
    { id: 'first', label: 'A new product: no route and no material yet', model: model({ revision: { ...inUse, status: 'DRAFT' }, route: [], bom: { status: 'ready', value: { ...bom, lines: [] } }, routing: { status: 'ready', value: { ...routing, steps: [] } }, templates: [], found: [] }), note: 'The line for the first material stands open; the ready routes offer every department, in order.' },
    { id: 'orders', label: 'Orders wait: who takes it', model: { ...changed, look }, note: 'A tick takes an order along or leaves it; a lock is a fact.' },
    { id: 'older', label: 'Orders on an older version', model: model({ who: { ...model().who!, older: [{ id: 'o7', number: 'SO-7', version: 1, yesTo: 1, why: 'YES', mayTake: true }, { id: 'o8', number: 'SO-8', version: 2, yesTo: null, why: null, mayTake: true }, { id: 'o9', number: 'SO-9', version: 1, yesTo: null, why: 'SHIPPED', mayTake: false }] } }) },
    { id: 'certificate', label: 'The certificate is touched', model: { ...changed, look: { ...look, certificates: [{ number: 'CE-DEMO-1' }], empty: ['COLOUR', 'MINUTES'], checker: 'Quinta' }, lookFirst: true } },
    { id: 'in-use', label: 'The version in use, nothing changed', model: model() },
    { id: 'changed', label: 'Two changes, a department picked', model: changed, note: 'The press stands at the foot; Undo all beside it.' },
    { id: 'started', label: 'A started version waits', model: started },
    { id: 'old', label: 'An old version: read only, with the way back', model: old },
    { id: 'stopped', label: 'A stop of the server', model: { ...changed, stops: ['Made-up: the certificate does not cover this leather.'] } },
    { id: 'said', label: 'What would stop it, said before the press', model: { ...changed, look: { ...look, orders: [], stops: [{ code: null, words: 'Made-up: the main leather is not chosen yet.', said: null, asks: false }] } } },
    { id: 'leather', label: 'A leather a customer can pick, and the list does not follow', model: model({ leathers: { rows: [{ valueId: 'v-cow', name: 'Cowhide', nameI18n: { en: 'Cowhide', it: 'Pelle bovina' }, cut: ['Kangaroo 1.0 mm'] }], library: null } }) },
    { id: 'reader', label: 'Who may change nothing', model: model({ who: { ...model().who!, may: { use: false, materials: false, route: false } } }) },
    { id: 'empty', label: 'No route and no material yet', model: model({ route: [], bom: { status: 'ready', value: { ...bom, lines: [] } } }) },
    { id: 'reading', label: 'Reading', model: model({ route: null, bom: { status: 'loading' }, routing: { status: 'loading' }, who: null }) },
  ],
})
