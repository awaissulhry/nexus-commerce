import { describe, expect, it, vi } from 'vitest'

import { CellSaveTracker } from '@/design-system/grid'
import { channelCellValueChanged, type ChannelCellValueChangedParts } from './channelCellValueChanged'
import { SALE_PARTS, saleCellsWaitingFor } from './saleParts'
import type { ChannelSheetRow } from './types'

const [PRICE, START, END] = SALE_PARTS

/** The sheet's own edit handler over a writer that only notes what it is asked to send. */
function sheet() {
  const tracker = new CellSaveTracker()
  const cell = () => ({ value: null as unknown, editable: true, writable: true, writeTarget: 'channelListing', writeField: 'x' })
  const row = { id: 'p1', rowId: 'primary:p1', rowKind: 'variant', aliasId: null, values: { [PRICE]: cell(), [START]: cell(), [END]: cell(), brand: cell() } } as unknown as ChannelSheetRow
  const set = vi.fn((rowId: string, colId: string, _value: unknown, _options?: unknown) => { tracker.set(rowId, colId, 'saving') })
  const edit = vi.fn((_change: unknown, _source?: string) => () => undefined)
  const change = channelCellValueChanged({
    getGridApi: () => null, columns: () => [], identitySku: { onValueChanged: () => false }, reverting: { current: false }, acknowledged: { current: false },
    askPending: vi.fn(), formulas: { knownFor: () => true, exprFor: () => null }, tracker,
    undo: { edit, unsaved: vi.fn(), history: { inOpenStep: () => false } }, latest: { current: () => undefined }, writer: { set },
    reporterRef: { current: { pending: vi.fn(), resolved: vi.fn() } }, writeSeq: { current: 0 }, coord: { channel: 'AMAZON', marketplace: 'IT', instanceId: 'i' },
  } as unknown as ChannelCellValueChangedParts)
  const type = (colId: string, value: unknown, source = 'edit') => {
    set.mockClear()
    const oldValue = row.values[colId].value
    row.values = { ...row.values, [colId]: { ...row.values[colId], value } } as ChannelSheetRow['values']
    change({ data: row, colDef: { colId }, oldValue, newValue: value, source })
    return Object.fromEntries(set.mock.calls.map(([, id, sent]) => [id, sent]))
  }
  const refuse = (...colIds: string[]) => colIds.forEach(id => tracker.set(row.rowId, id, 'refused', 'A sale needs a start and an end date'))
  return { type, refuse, edit }
}

describe('an Amazon sale typed cell by cell', () => {
  it('each part goes along with the next one, in any order, and the last sends all three', () => {
    const s = sheet()
    expect(s.type(PRICE, 7)).toEqual({ [PRICE]: 7 })
    s.refuse(PRICE)
    expect(s.type(END, '2027-02-10')).toEqual({ [END]: '2027-02-10', [PRICE]: 7 })
    s.refuse(PRICE, END)
    expect(s.type(START, '2027-02-01')).toEqual({ [START]: '2027-02-01', [PRICE]: 7, [END]: '2027-02-10' })
  })
  it('a part that is stored stays where it is, and no other cell is ever sent along', () => {
    const s = sheet()
    s.type(PRICE, 7)
    expect(s.type(END, '2027-02-10')).toEqual({ [END]: '2027-02-10' })
    s.refuse(PRICE, 'brand')
    expect(s.type('brand', 'x')).toEqual({ brand: 'x' })
    expect(saleCellsWaitingFor('brand', () => 'refused')).toEqual([])
  })
  it('an undo sends exactly what it puts back', () => {
    const s = sheet()
    s.type(PRICE, 7); s.refuse(PRICE)
    expect(s.type(END, null, 'undo')).toEqual({ [END]: null })
  })
})
