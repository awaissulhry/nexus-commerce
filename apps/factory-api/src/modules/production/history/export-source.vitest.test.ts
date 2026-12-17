import { describe, expect, it } from 'vitest'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { HISTORY_WORDS } from '@nexus/factory-domain/production/history/track'
import { pageOf } from '../../../platform/exports/source'
import type { HistoryPerson, HistoryRowView } from './contract'
import { historyExport } from './export-source'

// S5 N26: the history's file (export-source.ts) — the page's address terms, the columns' cells, the words in both languages.

const ID = '00000000-0000-7000-8000-00000000e001'
const words = (code: string): string => HISTORY_WORDS.en[code] ?? `?${code}`
const cell = (column: string, row: HistoryRowView): unknown => historyExport.columns[column]!.value(row as never, words)

const hidden: HistoryPerson = { kind: 'WORKER', id: null, name: null, hidden: true }
const row = (changes: Partial<HistoryRowView> = {}): HistoryRowView => ({
  id: ID,
  at: '2026-12-18T09:02:00.000Z',
  deviceTime: null,
  act: 'GIVEN',
  groupId: ID,
  companyId: ID,
  siteId: ID,
  basket: { id: ID, code: 'B-0042' },
  workOrder: { id: ID, number: 'WO-7' },
  order: { id: ID, number: 'SO-0019' },
  customer: { id: ID, code: 'C-01', name: 'Made-up Brand' },
  step: { id: ID, name: 'Sew' },
  department: { id: ID, name: 'Sewing', shortName: 'SEW' },
  toStep: null,
  toDepartment: null,
  team: { id: ID, name: 'Team A' },
  to: hidden,
  from: null,
  by: { kind: 'OFFICE', id: ID, name: 'Sam Office', hidden: false },
  byDevice: null,
  reason: null,
  endsId: null,
  held: { from: '2026-12-18T09:02:00.000Z', to: null },
  workerHidden: true,
  ...changes,
})

describe('the history export — the address', () => {
  it('keeps the page terms it knows, drops a bad id, a bad act list and a time without a zone', () => {
    const query = historyExport.query(new URLSearchParams({ q: '  SO-0019 ', order: ID, basket: 'not-an-id', act: 'GIVEN,TAKEN_BACK', from: '2026-12-18T00:00:00Z', to: '2026-12-19', other: 'x' }))
    expect(query).toEqual({ q: 'SO-0019', order: ID, act: 'GIVEN,TAKEN_BACK', from: '2026-12-18T00:00:00Z' })
    expect(historyExport.query(new URLSearchParams({ act: 'GIVEN,SOMETHING' }))).toEqual({})
  })

  it('keeps the filter bar (f); a filter the list does not have is refused, never a file of other rows', () => {
    expect(historyExport.query(new URLSearchParams({ f: `order:${ID};act:GIVEN` }))).toEqual({ f: `order:${ID};act:GIVEN` })
    expect(() => historyExport.query(new URLSearchParams({ q: 'SO', f: 'money:1' }))).toThrow(ValidationError)
  })

  it('is the list production.history at /production/history, behind production.dispatch.view', () => {
    expect(historyExport.listKey).toBe('production.history')
    expect(pageOf(historyExport)).toBe('/production/history')
    expect(historyExport.permission).toBe('production.dispatch.view')
  })
})

describe('the history export — the cells', () => {
  it('When · What · Basket · Order · Customer · Department · Team · To · From · By · Note', () => {
    expect(Object.keys(historyExport.columns)).toEqual(['when', 'what', 'basket', 'order', 'customer', 'department', 'team', 'to', 'from', 'by', 'note'])
    const given = row({ reason: 'Late fabric' })
    expect(['when', 'what', 'basket', 'order', 'customer', 'department', 'team', 'to', 'from', 'by', 'note'].map((column) => cell(column, given))).toEqual([
      { at: '2026-12-18T09:02:00.000Z' },
      'Given',
      'B-0042',
      'SO-0019',
      'Made-up Brand',
      'Sewing',
      'Team A',
      'A person',
      null,
      'Sam Office',
      'Late fabric',
    ])
  })

  it('a worker the site names; the system; a rule; a whole order; a move to Ready to ship', () => {
    expect(cell('to', row({ to: { kind: 'WORKER', id: ID, name: 'Made-up Worker', hidden: false } }))).toBe('Made-up Worker')
    expect(cell('by', row({ by: { kind: 'SYSTEM', id: null, name: null, hidden: false } }))).toBe('System')
    expect(cell('by', row({ act: 'TEAM_GIVEN', by: { kind: 'RULE', id: null, name: null, hidden: false } }))).toBe('Rule')
    expect(cell('basket', row({ act: 'TEAM_GIVEN', basket: null }))).toBe('Whole order')
    expect(cell('basket', row({ basket: null }))).toBe('Whole step')
    expect(cell('basket', row({ basket: { id: ID, code: 'BN-NZ-0001J2-2' } }))).toBe('B-0001J2') // the basket's name, as every screen says it
    expect(cell('department', row({ act: 'MOVED', toStep: null, toDepartment: null, step: { id: ID, name: 'Pack' }, department: { id: ID, name: 'Packing', shortName: null } }))).toBe('Packing → Ready to ship')
    expect(cell('department', row({ act: 'GIVEN', toStep: null, toDepartment: null }))).toBe('Sewing')
    expect(cell('department', row({ act: 'MOVED', toStep: { id: ID, name: 'QC' }, toDepartment: { id: ID, name: 'Quality', shortName: null } }))).toBe('Sewing → Quality')
  })

  it('the same words in English and Italian, a word for every code a cell names', () => {
    const words = historyExport.words!
    expect(Object.keys(words.it).sort()).toEqual(Object.keys(words.en).sort())
    for (const code of ['hidden', 'wholeOrder', 'wholeStep', 'readyToShip', 'by.SYSTEM', 'by.RULE', 'act.GIVEN', 'act.DONE_FOR']) expect(words.en[code], code).toBeTruthy()
  })
})
