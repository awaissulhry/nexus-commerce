import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import type { StyleRow } from '../../api'
import { CAN, GRAINS, PREFIX, ROWS } from '../../demo/fixtures'
import type { GateSummaryRow } from '../../record/overview/api'
import type { StylesListViewModel } from '../list-model'
import { StylesListView } from '../view/StylesListView'
import type { ListGate } from './model'

/**
 * SCR-343 — Styles list in depth (B-W2b-237; design products.styles sec:styles.grid "Release blockers (count; completeness
 * % W2b)"), made-up data only (the styles' demo rows): the release column read from the release gate for the rows on screen
 * (W1's readiness while it is read or when it fails). The phone card list carries the same release line. owr-s4-11 (look SP-2):
 * Set season left the bar (the design's bar = Export the list + Archive).
 */

const open = ROWS.filter((row) => row.status !== 'ARCHIVED')
const summary = (row: StyleRow, n: number): GateSummaryRow => {
  if (row.draftRevision === null && row.releasedRevision === null) return { styleId: row.id, code: row.code, revision: null, checked: false, completenessPct: null, blockers: 0, warnings: 0, first: null, open: 0 }
  if (row.draftRevision === null) return { styleId: row.id, code: row.code, revision: { id: row.id, revision: row.releasedRevision ?? 1, status: 'RELEASED' }, checked: false, completenessPct: n % 2 === 0 ? '100' : '87.5', blockers: 0, warnings: 0, first: null, open: 0 }
  const blockers = n % 3 === 0 ? 1 : 0
  const items = ['BOM', 'SMV', 'CERTIFICATE', 'MEASUREMENTS'] as const
  const openCount = (n % 4) + blockers
  return {
    styleId: row.id,
    code: row.code,
    revision: { id: row.id, revision: row.draftRevision, status: 'DRAFT' },
    checked: true,
    completenessPct: openCount === 0 ? '100' : String(100 - openCount * 10),
    blockers,
    warnings: openCount - blockers,
    first: openCount === 0 ? null : { code: blockers ? 'BOM' : items[n % items.length]!, state: blockers ? 'BLOCKED' : 'WARNING', message: 'x', fix: blockers ? 'bom' : 'minutes' },
    open: openCount,
  }
}
const ALL: ListGate = { state: 'ready', byStyle: Object.fromEntries(ROWS.map((row, index) => [row.id, summary(row, index)])) }

const base: StylesListViewModel = {
  prefix: PREFIX,
  can: CAN.owner,
  grains: GRAINS.owner,
  filters: { view: 'open', q: '', type: '', ppe: '' },
  rows: { items: open, more: false, count: open.length, problem: null },
  tiles: { drafts: 2, waiting: 2, active: 6, archived: 1 },
  updates: 0,
  newStyle: null,
  busy: false,
  notice: null,
  gate: ALL,
}

const withAll = { ...base, filters: { ...base.filters, view: 'all' as const }, rows: { items: ROWS, more: false, count: ROWS.length, problem: null } }
const pick = (codes: string[]) => ROWS.filter((row) => codes.includes(row.code)).map((row) => row.id)
const View = ({ model }: { model: StylesListViewModel }) => createElement(StylesListView, { model })

export const designScreen = defineDesignScreen<StylesListViewModel>({
  screen: 'SCR-343',
  title: 'Styles › release check',
  view: View,
  cases: [
    { id: 'release', label: 'The release column', model: base, note: 'Per row: the completeness meter of its newest draft with what is open and the first item, or the score at release; "No revision" without one. The tone follows what is open, never the percentage.' },
    { id: 'release-reading', label: 'The column while it is read', model: { ...base, gate: { state: 'loading', byStyle: {} } } },
    { id: 'release-failed', label: 'The column could not be read', model: { ...base, gate: { state: 'error', problem: 'fault.unavailable', byStyle: {} } }, note: 'W1’s readiness stays, never an empty column.' },
    { id: 'selected', label: 'Rows selected: Export the list · Archive', model: { ...base, selected: pick(['DEMO-JKT-01', 'DEMO-JKT-02', 'DEMO-PNT-01']) } },
    { id: 'all-archived', label: 'Only archived styles selected', model: { ...withAll, selected: pick(['DEMO-JKT-90']) } },
    { id: 'phone', label: 'Phone: the release line on each card', model: { ...base, phone: true } },
  ],
})
