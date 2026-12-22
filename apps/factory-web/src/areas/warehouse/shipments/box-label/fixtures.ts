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
export const seedPanel = (over: Partial<BoxLabelModel> = {}): BoxLabelModel => ({ label: seedLabel(), typed: {}, can: { manage: true, pack: true, printLabels: true }, outdated: [], busy: null, problem: null, unread: null, noPrinter: false, boxes: null, done: null, ...over })

export const designScreen = defineDesignScreen<BoxLabelModel>({
  screen: 'SCR-594-box-label',
  title: 'Shipment › Lines & cartons › Box label: the values typed on each shipment',
  view: BoxLabelView,
  part: true,
  cases: [
    { id: 'normal', label: 'Season typed, Pallet left off the label', model: seedPanel() },
    { id: 'typed', label: 'A value changed, not saved', model: seedPanel({ typed: { pallet: 'P-7' } }) },
    { id: 'due', label: 'Saved: the printed labels of two boxes are out of date', model: seedPanel({ label: seedLabel({ due: DUE }), outdated: [1, 2], done: { key: 'saved' } }) },
    { id: 'due-other', label: 'Boxes whose label is not printed yet, or out of date', model: seedPanel({ label: seedLabel({ due: DUE }) }) },
    { id: 'no-printer', label: 'No label printer at this site: open as PDF', model: seedPanel({ label: seedLabel({ due: DUE }), outdated: [1, 2], noPrinter: true }) },
    { id: 'left', label: 'The goods have left', model: seedPanel({ label: seedLabel({ editable: false, shipment: { ...seedLabel().shipment, status: 'SHIPPED' } }) }) },
    { id: 'unread', label: 'Could not be read again: Try again', model: seedPanel({ unread: { key: 'problem.read.unavailable' } }) },
    { id: 'print-only', label: 'Nothing to type, a label to print', model: seedPanel({ label: seedLabel({ values: [], due: DUE }) }) },
    { id: 'draft', label: 'A draft the office packed: its label may be printed now', model: seedPanel({ label: seedLabel({ shipment: { ...seedLabel().shipment, status: 'DRAFT' }, due: DUE.slice(0, 1) }), boxes: [{ id: uid(11), seq: 1, closed: false, garments: 0, marksCurrent: false, marksPrintedBefore: false, marksPrintedAt: null }] }) },
    { id: 'draft-again', label: 'A draft: its printed label is out of date', model: seedPanel({ label: seedLabel({ shipment: { ...seedLabel().shipment, status: 'DRAFT' }, due: DUE.slice(0, 1) }), boxes: [{ id: uid(11), seq: 1, closed: false, garments: 0, marksCurrent: false, marksPrintedBefore: true, marksPrintedAt: null }] }) },
    { id: 'left-due', label: 'The goods have left, a label was never printed', model: seedPanel({ label: seedLabel({ editable: false, shipment: { ...seedLabel().shipment, status: 'SHIPPED' }, due: DUE.slice(0, 1) }) }) },
    { id: 'no-box', label: 'Saved, no box yet', model: seedPanel({ boxes: [], done: { key: 'saved' } }) },
    { id: 'open', label: 'Saved, a box still open at the bench', model: seedPanel({ label: seedLabel({ shipment: { ...seedLabel().shipment, status: 'DRAFT' } }), boxes: [{ id: uid(11), seq: 1, closed: false, garments: 4, marksCurrent: false, marksPrintedBefore: false, marksPrintedAt: null }], done: { key: 'saved' } }) },
    { id: 'empty', label: 'A box with nothing in it', model: seedPanel({ boxes: [{ id: uid(11), seq: 1, closed: false, garments: 0, marksCurrent: false, marksPrintedBefore: false, marksPrintedAt: null }] }) },
    { id: 'current', label: 'Every label is printed and up to date', model: seedPanel({ boxes: [{ id: uid(11), seq: 1, closed: true, garments: 4, marksCurrent: true, marksPrintedBefore: true, marksPrintedAt: '2026-12-22T10:00:00.000Z' }] }) },
    { id: 'again', label: 'Three printed labels: all once more, or one', model: seedPanel({ label: seedLabel({ values: [] }), boxes: [1, 2, 3].map((seq) => ({ id: uid(10 + seq), seq, closed: true, garments: 4, marksCurrent: true, marksPrintedBefore: true, marksPrintedAt: '2026-12-22T10:00:00.000Z' })) }) },
    { id: 'problem', label: 'Not saved', model: seedPanel({ typed: { pallet: 'P-7' }, problem: { key: 'problem.write.unavailable' } }) },
  ],
})
