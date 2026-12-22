import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ORDER_PHASES } from '@nexus/factory-domain/production-brand/stages'
import { SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { officeWorld, type Json, type OfficeKey, type OfficeWorld } from './testing/office-world'

/**
 * N16 (owner round 2026-12-17, Session 3 PR 2; the lead's check on main): GET /sales/orders/board with a step set by hand, through the real
 * app (testing/office-world.ts). Every number is the number of rows its own filter opens: the states, the tiles, the phases, `open` — for
 * the step the order left and the step it shows — and again after Undo. Late and `open` follow the facts. Another customer's reader counts
 * nothing of it. The rule without a database: ./step-counts.vitest.test.ts.
 * Not run in the build (Owner rule: PG tests at the very end).
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld
const S = '/sales/orders'
const read = async (who: OfficeKey, url: string): Promise<Json> => {
  const answer = await w.get(who, url)
  expect(answer.statusCode, `${url}: ${answer.body.slice(0, 300)}`).toBe(200)
  return answer.json()
}
const rowsOf = async (who: OfficeKey, terms: Record<string, string>): Promise<string[]> => ((await read(who, `${S}?${new URLSearchParams({ ...terms, limit: '200' })}`)).orders as Json[]).map((row) => row.id)
const countOf = (board: Json, status: string): number => (board.byStatus as Json[]).find((entry) => entry.status === status)!.count

/** Every number of the board against the rows its filter opens. */
async function agrees(who: OfficeKey): Promise<Json> {
  const board = await read(who, `${S}/board`)
  for (const status of SALES_ORDER_STATUSES) expect(countOf(board, status), status).toBe((await rowsOf(who, { status })).length)
  for (const phase of ORDER_PHASES) expect((board.byPhase as Json[]).find((entry) => entry.phase === phase)!.count, phase).toBe((await rowsOf(who, { phase })).length)
  for (const tile of board.tiles as Json[]) expect(tile.count, tile.key).toBe((await rowsOf(who, tile.filter)).length)
  expect(board.open).toBe((await rowsOf(who, { open: 'true' })).length)
  const all = (await rowsOf(who, {})).length
  expect((board.byStatus as Json[]).reduce((sum, entry) => sum + entry.count, 0)).toBe(all)
  expect((board.byPhase as Json[]).reduce((sum, entry) => sum + entry.count, 0)).toBe(all)
  return board
}

beforeAll(async () => {
  w = await officeWorld('s3stepcount') // the database label owb_of1_s3stepcount: 19 characters (at most 20)
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

describe('the board and a step by hand', () => {
  it('the step it left −1, the step it shows +1, each the rows of its filter; Late and open stay; Undo puts all back', async () => {
    const before = await agrees('stepper')
    const walled = await read('onlyP4', `${S}/board`)
    const order = (await w.admin<{ status: string; version: number }>(`SELECT status::text AS status, version FROM "SalesOrder" WHERE id = $1`, [w.ids.so1]))[0]!
    const step = order.status === 'READY' ? 'SHIPPED' : 'READY'
    const set = await w.post('stepper', `${S}/${w.ids.so1}/step`, { version: order.version, step, reason: 'Made-up: ready on the shelf' })
    expect(set.statusCode, set.body.slice(0, 400)).toBe(200)

    const after = await agrees('stepper')
    expect(countOf(after, order.status)).toBe(countOf(before, order.status) - 1)
    expect(countOf(after, step)).toBe(countOf(before, step) + 1)
    expect(await rowsOf('stepper', { status: order.status })).not.toContain(w.ids.so1)
    expect(await rowsOf('stepper', { status: step })).toContain(w.ids.so1)
    const late = (board: Json): number => (board.tiles as Json[]).find((tile) => tile.key === 'late')!.count
    expect([late(after), after.open]).toEqual([late(before), before.open])
    expect({ ...(await read('onlyP4', `${S}/board`)), asOf: null }).toEqual({ ...walled, asOf: null })

    const undo = await w.post('stepper', `${S}/${w.ids.so1}/step/undo`, { version: order.version + 1 })
    expect(undo.statusCode, undo.body.slice(0, 400)).toBe(200)
    expect({ ...(await agrees('stepper')), asOf: null }).toEqual({ ...before, asOf: null })
  })
})
