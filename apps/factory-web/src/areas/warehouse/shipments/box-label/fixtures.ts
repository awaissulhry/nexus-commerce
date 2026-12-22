import { defineDesignScreen } from '../../../../lib/design/design-screen'
import type { BoxLabel } from './api'
import type { BoxLabelModel } from './model'
import { BoxLabelView } from './view/BoxLabelView'

/** A shipment's "Box label" panel (box labels, 2026-12-22; preview.html 3b). Made-up data only (Seed …). */

const uid = (n: number) => `0190f0e2-7613-7000-8000-${String(n).padStart(12, '0')}`
export const seedLabel = (over: Partial<BoxLabel> = {}): BoxLabel => ({
  shipment: { id: uid(1), number: 'SEED-SH-48213', status: 'PACKED', version: 4 },
  editable: true,
  values: [
    { rowId: 'season', name: 'Season', value: 'SS27' },
    { rowId: 'pallet', name: 'Pallet', value: null },
  ],
  due: [],
  ...over,
})
export const DUE = [
  { parcelId: uid(11), number: 1 },
  { parcelId: uid(12), number: 2 },
]
export const seedPanel = (over: Partial<BoxLabelModel> = {}): BoxLabelModel => ({ label: seedLabel(), typed: {}, can: { manage: true, pack: true, printLabels: true }, outdated: [], busy: null, problem: null, unread: null, noPrinter: false, done: null, ...over })

export const designScreen = defineDesignScreen<BoxLabelModel>({
  screen: 'SCR-594-box-label',
  title: 'Shipment › Lines & cartons › Box label: the values typed on each shipment',
  view: BoxLabelView,
  part: true,
  cases: [
    { id: 'normal', label: 'Season typed, Pallet left off the label', model: seedPanel() },
    { id: 'typed', label: 'A value changed, not saved', model: seedPanel({ typed: { pallet: 'P-7' } }) },
    { id: 'due', label: 'Saved: two boxes were printed before the change', model: seedPanel({ label: seedLabel({ due: DUE }), outdated: [1, 2], done: { key: 'saved' } }) },
    { id: 'due-other', label: 'Boxes whose label is not printed yet, or out of date', model: seedPanel({ label: seedLabel({ due: DUE }) }) },
    { id: 'no-printer', label: 'No label printer at this site: open as PDF', model: seedPanel({ label: seedLabel({ due: DUE }), outdated: [1, 2], noPrinter: true }) },
    { id: 'left', label: 'The goods have left', model: seedPanel({ label: seedLabel({ editable: false, shipment: { ...seedLabel().shipment, status: 'SHIPPED' } }) }) },
    { id: 'unread', label: 'Could not be read again: Try again', model: seedPanel({ unread: { key: 'problem.read.unavailable' } }) },
    { id: 'problem', label: 'Not saved', model: seedPanel({ typed: { pallet: 'P-7' }, problem: { key: 'problem.write.unavailable' } }) },
  ],
})
