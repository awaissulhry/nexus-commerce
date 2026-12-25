import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { statusColumn } from '@/design-system/grid'
import { cardColumns } from './CardsOnPhone'

interface Row { id: string; status: string }
const drawn = (cell: unknown, p: Record<string, unknown>) => (cell as (p: Record<string, unknown>) => ReactElement<Record<string, unknown>>)(p).props

describe('the columns of a table on the cards of a phone', () => {
  it('a state gets its colours and its page, as in the table (25 December 2026: Requests stopped on a phone without them)', () => {
    const tones = { SKIPPED: { tone: 'neutral' as const, label: 'Skipped' } }
    const [status] = cardColumns<Row>([{ colId: 'status', headerName: 'Status', ...statusColumn<Row>('status', { tones }) }], { page: 'requests' })
    expect(drawn(status.cellRenderer, { data: { id: '1', status: 'SKIPPED' }, value: 'SKIPPED' })).toMatchObject({ tones, value: 'SKIPPED', context: { page: 'requests' } })
  })

  it('params that are worked out from the row are worked out; hidden columns stay away; a column without a cell stays as it is', () => {
    const Cell = () => null
    const plain = { colId: 'name', headerName: 'Name' }
    const [a, b, ...rest] = cardColumns<Row>([plain, { colId: 'x', cellRenderer: Cell, cellRendererParams: (p: { data: Row }) => ({ of: p.data.id }) }, { colId: 'off', hide: true }, { colId: 'later', initialHide: true }], null)
    expect(a).toBe(plain)
    expect(rest).toEqual([])
    expect(drawn(b.cellRenderer, { data: { id: '7', status: '' } })).toMatchObject({ of: '7' })
  })
})
