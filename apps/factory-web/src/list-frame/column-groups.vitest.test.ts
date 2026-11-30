import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ColDef, ColGroupDef } from '@nexus/ui/grid'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { LAB_ROWS } from './fixtures'
import { ListFrame, withColumnGroups, type ListColumnGroup } from './ListFrame'

/**
 * owr-s2-10c step 1 (O8, O10a; prototype rec.js custList / ordersGrid `tr.strip`): the list frame's ONE opt-in prop `columnGroups` —
 * the design's column-group header row (CUSTOMER · NEEDS US · WORK · TALK) over the column names. Absent, every list is as before.
 */

type Row = { id: string; name: string }
const col = (id: string, extra: Partial<ColDef<Row>> = {}): ColDef<Row> => ({ colId: id, headerName: id, ...extra })
const isGroup = (def: ColDef<Row> | ColGroupDef<Row>): def is ColGroupDef<Row> => 'children' in def
const GROUPS: readonly ListColumnGroup[] = [
  { id: 'customer', label: 'Customer', tone: 'slate', columns: ['customer'] },
  { id: 'needs', label: 'Needs us', tone: 'yellow', columns: ['needs'] },
  { id: 'work', label: 'Work', tone: 'orange', columns: ['work', 'promise'] },
  { id: 'talk', label: 'Talk', tone: 'blue', columns: ['messages'] },
]

describe('withColumnGroups (pure)', () => {
  it('no groups (absent, null or empty): the SAME array, untouched — the grid draws its one header row as today', () => {
    const columns = [col('customer'), col('needs')]
    expect(withColumnGroups(columns, undefined)).toBe(columns)
    expect(withColumnGroups(columns, null)).toBe(columns)
    expect(withColumnGroups(columns, [])).toBe(columns)
  })

  it("each run of adjacent columns of one group goes under ONE group def with the group's words, tone classes and fw-list-group", () => {
    const defs = withColumnGroups([col('customer'), col('needs'), col('work'), col('promise'), col('messages')], GROUPS)
    expect(defs).toHaveLength(4)
    expect(defs.every(isGroup)).toBe(true)
    const [customer, needs, work, talk] = defs as ColGroupDef<Row>[]
    expect(customer!.headerName).toBe('Customer')
    expect(needs!.headerName).toBe('Needs us')
    expect(work!.headerName).toBe('Work')
    expect(work!.children.map((child) => (child as ColDef<Row>).colId)).toEqual(['work', 'promise'])
    expect(talk!.headerName).toBe('Talk')
    // The design's strip: the tone's tint, no left edge (`--start`), and the frame's own class for the capitals and the rule under it.
    expect(work!.headerClass).toEqual(['nds-ag-head-tone', 'nds-ag-head-tone--orange', 'fw-list-group'])
    expect(customer!.headerClass).toContain('nds-ag-head-tone--slate')
    expect(needs!.headerClass).toContain('nds-ag-head-tone--yellow')
    expect(talk!.headerClass).toContain('nds-ag-head-tone--blue')
    // Stable, distinct group ids.
    expect(new Set(defs.map((def) => (def as ColGroupDef<Row>).groupId)).size).toBe(4)
  })

  it('a column no group names stays a plain column (AG pads its group cell); the field names a column without colId', () => {
    const defs = withColumnGroups([{ field: 'customer', headerName: 'Customer' } as unknown as ColDef<Row>, col('picture'), col('needs')], GROUPS)
    expect(defs).toHaveLength(3)
    expect(isGroup(defs[0]!)).toBe(true)
    expect(isGroup(defs[1]!)).toBe(false)
    expect((defs[1] as ColDef<Row>).colId).toBe('picture')
    expect(isGroup(defs[2]!)).toBe(true)
  })

  it('a hidden column rides with the run it sits in (it never splits a group); a shown column moved out of its group splits the strip', () => {
    const hidden = withColumnGroups([col('work'), col('needs', { hide: true }), col('promise')], GROUPS)
    expect(hidden).toHaveLength(1)
    expect((hidden[0] as ColGroupDef<Row>).children).toHaveLength(3)
    const moved = withColumnGroups([col('work'), col('needs'), col('promise')], GROUPS)
    expect(moved.map((def) => (def as ColGroupDef<Row>).headerName)).toEqual(['Work', 'Needs us', 'Work'])
  })
})

describe('ListFrame › columnGroups is opt-in', () => {
  const frame = readFileSync(new URL('./ListFrame.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./list-frame.css', import.meta.url), 'utf8')

  it('ONE optional prop; the grid draws withColumnGroups(gridColumns, columnGroups), which hands back the same columns without it', () => {
    expect(frame).toContain('columnGroups?: readonly ListColumnGroup[] | null')
    expect(frame).toContain('const drawnColumns = useMemo(() => withColumnGroups(gridColumns, columnGroups), [gridColumns, groupsKey])')
    expect(frame).toContain('columnDefs={drawnColumns')
    expect(frame).not.toContain('columnDefs={gridColumns}')
    // Saved views, Customise, export, the cards and the bulk edit keep the flat columns.
    expect(frame).toContain('columns={listTools.columns}')
  })

  it('the group cell has its CSS rule (DS tokens only): small capitals and the 2 px rule of its tone', () => {
    expect(css).toContain('.fw-list-grid .ag-header-group-cell.fw-list-group {')
    expect(css).toContain('box-shadow: inset 0 -2px 0 var(--nds-ag-tone-rule, var(--nds-border));')
    expect(css).toContain('text-transform: uppercase;')
  })

  const draw = (props: Record<string, unknown>) =>
    renderToString(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(ListFrame as unknown as ComponentType<Record<string, unknown>>, {
        label: 'Made-up rows',
        rows: LAB_ROWS.slice(0, 3),
        rowId: (row: { id: string }) => row.id,
        columns: [{ colId: 'name', field: 'name', headerName: 'Name' }],
        count: '3 rows',
        listKey: null,
        keys: [],
        ...props,
      })),
    )

  it('a list without the prop draws byte-equal to one with an empty or null prop (the frame around the grid is untouched)', () => {
    const plain = draw({})
    expect(draw({ columnGroups: null })).toBe(plain)
    expect(draw({ columnGroups: [] })).toBe(plain)
    expect(plain).not.toContain('fw-list-group')
  })
})
