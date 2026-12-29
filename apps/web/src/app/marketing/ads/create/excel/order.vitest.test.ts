/** The order of the lines of a file, and of the files. Made-up names. */
import { describe, expect, it } from 'vitest'
import type { FileJob } from './look'
import { FILE_ORDERS, inFileOrder, inLineOrder, LINE_ORDERS, type LineOrder, type FileOrder } from './order'

const line = (row: number, name: string, kind: string, tone: 'positive' | 'neutral' | 'danger') => ({ row, name, kind, tone, words: tone, changes: [] })
describe('the lines of a file', () => {
  const all = [line(2, 'red lamp', 'Keyword', 'positive'), line(10, 'Blue lamp', 'Campaign', 'danger'), line(3, 'blue lamp 2', 'Keyword', 'neutral')]
  const rows = (o: LineOrder) => inLineOrder(all, o).map((l) => l.row)
  it('by line, by name, by kind and by what happens with it, both ways', () => {
    expect([rows('row'), rows('row-')]).toEqual([[2, 3, 10], [10, 3, 2]])
    expect([rows('name'), rows('name-')]).toEqual([[10, 3, 2], [2, 3, 10]])
    expect([rows('kind'), rows('kind-')]).toEqual([[10, 2, 3], [2, 3, 10]])
    expect([rows('goes'), rows('goes-')]).toEqual([[10, 3, 2], [2, 3, 10]])
  })
  it('without a kind the first change speaks for it', () => expect(inLineOrder([{ ...line(1, 'a', '', 'neutral'), kind: undefined, changes: [{ words: 'Start bid' }] }, { ...line(2, 'b', '', 'neutral'), kind: undefined, changes: [{ words: 'Bid' }] }], 'kind').map((l) => l.row)).toEqual([2, 1]))
})
describe('the files of before', () => {
  const job = (id: string, p: Partial<FileJob>) => ({ id, filename: id, createdAt: '2026-03-01T00:00:00Z', totalRows: 0, successRows: 0, failedRows: 0, status: 'COMPLETED', ...p }) as FileJob
  const all = [job('b', { createdAt: '2026-03-02T00:00:00Z', totalRows: 5, successRows: 5 }), job('a', { totalRows: 9, successRows: 2, failedRows: 7 })]
  it('by time, name, lines, what was sent and mistakes, both ways', () => {
    const ids = (o: FileOrder) => inFileOrder(all, o).map((j) => j.id).join('')
    expect((['when-', 'when', 'name', 'name-', 'lines-', 'lines', 'done-', 'done', 'wrong-', 'wrong'] as const).map(ids)).toEqual(['ba', 'ab', 'ab', 'ba', 'ab', 'ba', 'ba', 'ab', 'ab', 'ba'])
  })
  it('every order has its own word', () => { for (const list of [LINE_ORDERS, FILE_ORDERS]) expect(new Set(list.map((o) => o.label)).size).toBe(list.length) })
})
