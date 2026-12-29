import { expect, it, vi } from 'vitest'
import { askAgain } from './askAgain'
import type { MatrixWriteCell, MatrixWriteOutcome } from './contract'

const cell = (rowId: string, value: number): MatrixWriteCell => ({ rowId, coordinateKey: 'AMAZON:UK', cell: 'price', value, expectedVersion: 3 } as MatrixWriteCell)
const out = (rowId: string, outcome: MatrixWriteOutcome['outcome'], more: Partial<MatrixWriteOutcome> = {}): MatrixWriteOutcome => ({ rowId, coordinateKey: 'AMAZON:UK', cell: 'price', outcome, version: 3, ...more } as MatrixWriteOutcome)
const cells = [cell('a', 40), cell('b', 90), cell('c', 41)]
const first = [out('a', 'refused', { ask: 'A?', reason: 'A.' }), out('b', 'applied', { version: 4 }), out('c', 'refused', { ask: 'C?', reason: 'C.' })]

it('a yes sends the asked cells once more, and only them', async () => {
  const send = vi.fn(async (again: MatrixWriteCell[]) => again.map((c) => out(c.rowId, 'applied', { version: 5 })))
  const { results, left } = await askAgain(cells, first, async () => true, send)
  expect(send.mock.calls).toEqual([[[{ ...cells[0], yes: true }, { ...cells[2], yes: true }]]])
  expect([left, results.map((r) => [r.rowId, r.outcome, r.version])]).toEqual([false, [['a', 'applied', 5], ['b', 'applied', 4], ['c', 'applied', 5]]])
})
it('a no writes nothing, and a write without a question asks nothing', async () => {
  const send = vi.fn(), ask = vi.fn(async () => false)
  expect(await askAgain(cells, first, ask, send)).toEqual({ results: first, left: true })
  expect(await askAgain(cells, [out('a', 'refused', { reason: 'x' }), first[1]], ask, send)).toMatchObject({ left: false })
  expect([send.mock.calls.length, ask.mock.calls.length]).toEqual([0, 2])
})
