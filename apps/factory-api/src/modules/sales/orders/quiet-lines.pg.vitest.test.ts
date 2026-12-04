import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'

/**
 * owb-of-f1a (F1; S1's ask po2.3, design § 5zi F "quiet lines"): the office's own commands of an order write ONE quiet line each on the
 * order's thread — a SYSTEM message shared with the customer, `eventKey` + `eventArgs` (ids and short values only, never words), by
 * the FACTORY — through S1's writer (platform/threads/quiet-lines.ts). On the office world (./testing/office-world.ts: SEED-SO-0001 of
 * customer P1). Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/sales/orders/quiet-lines`.
 *
 *   QL-1  the promise date (PUT /sales/orders/:orderId/promise): quiet.promiseSet { from?, to } (owr-s2-c6: S1's args; `from` only when
 *         a different day was promised before; P rec.js:429 "changed the promised date: 12 Dec → 19 Dec")
 *   QL-2  the office Lines save (POST /sales/orders/:orderId/amendments): a line changed → quiet.lineChanged { lineId }
 *
 * owb-of-f2 (F2, pin moved): since owb-po-f1b (#2113) the writer also keeps the person who caused it in `eventArgs.actorId` (the
 * office feed's `who`), so the args are matched with `expect.objectContaining`; every other check stays exact.
 */

vi.setConfig({ testTimeout: 180_000 })

let w: OfficeWorld

beforeAll(async () => {
  w = await officeWorld('quiet')
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const quietLines = (orderId: string) =>
  w.admin<Json>(
    `SELECT m."eventKey", m."eventArgs", m.audience::text AS audience, m.direction::text AS direction, m."authorKind"::text AS "authorKind", m."bodyText"
       FROM "Message" m JOIN "Thread" t ON t.id = m."threadId"
      WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 AND m."eventKey" LIKE 'quiet.%' ORDER BY m.at, m.id`,
    [orderId],
  )
const versionOf = async (orderId: string): Promise<number> => (await w.admin<{ version: number }>('SELECT version FROM "SalesOrder" WHERE id = $1', [orderId]))[0]!.version
const send = (method: 'PUT' | 'POST', url: string, payload: unknown) =>
  w.app.inject({ method, url, payload: payload as object, headers: { 'x-test-session': 'sales', 'idempotency-key': `owb-ql-${newId()}` } })

describe('QL-1 the promise date', () => {
  it('one quiet line quiet.promiseSet with the dates only (to; from = the day before), shared with the customer, by the factory', async () => {
    const promised = (await w.admin<{ day: string | null }>(`SELECT to_char("promiseDate", 'YYYY-MM-DD') AS day FROM "SalesOrder" WHERE id = $1`, [w.ids.so1]))[0]!.day
    const day = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10)
    const answer = await send('PUT', `/sales/orders/${w.ids.so1}/promise`, { version: await versionOf(w.ids.so1), promiseDate: day, reason: 'Made-up: the leather comes later.' })
    expect(answer.statusCode, answer.body.slice(0, 400)).toBe(200)
    const lines = await quietLines(w.ids.so1)
    expect(lines).toEqual([{ eventKey: 'quiet.promiseSet', eventArgs: expect.objectContaining({ to: day, by: 'FACTORY' }), audience: 'PARTNER', direction: 'OUTBOUND', authorKind: 'SYSTEM', bodyText: 'The promised date was set.' }])
    const first = (lines[0] as { eventArgs: Record<string, unknown> }).eventArgs
    if (promised !== null && promised !== day) expect(first.from).toBe(promised)
    else expect(first).not.toHaveProperty('from')
    expect(first).not.toHaveProperty('promiseDate')
    // Never the reason's words.
    expect(JSON.stringify(lines)).not.toContain('leather')
    // owr-s2-c6: moved again — the line says the day before and the new day (exactly these args, the person kept for the office feed).
    const later = new Date(Date.now() + 47 * 86_400_000).toISOString().slice(0, 10)
    const again = await send('PUT', `/sales/orders/${w.ids.so1}/promise`, { version: await versionOf(w.ids.so1), promiseDate: later, reason: 'Made-up: one more week.' })
    expect(again.statusCode, again.body.slice(0, 400)).toBe(200)
    const after = await quietLines(w.ids.so1)
    expect(after).toHaveLength(2)
    expect((after[1] as { eventArgs: Record<string, unknown> }).eventArgs).toEqual({ from: day, to: later, by: 'FACTORY', actorId: expect.any(String) })
  })
})

describe('QL-2 the office Lines save', () => {
  it('a line changed (its description) writes quiet.lineChanged with its id; the other lines write nothing', async () => {
    // The goods lines (a fee line is never named in an amendment: B-OL-012).
    const lines = await w.admin<{ id: string }>(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = $1 AND kind <> 'FEE' ORDER BY seq`, [w.ids.so1])
    expect(lines.length).toBeGreaterThanOrEqual(1)
    const before = (await quietLines(w.ids.so1)).length
    const body = { version: await versionOf(w.ids.so1), lines: lines.map((line, index) => (index === 0 ? { id: line.id, description: 'Made-up: the red piping on the sleeves' } : { id: line.id })) }
    const answer = await send('POST', `/sales/orders/${w.ids.so1}/amendments`, body)
    expect(answer.statusCode, answer.body.slice(0, 400)).toBe(201)
    const added = (await quietLines(w.ids.so1)).slice(before)
    expect(added).toEqual([{ eventKey: 'quiet.lineChanged', eventArgs: expect.objectContaining({ lineId: lines[0]!.id, by: 'FACTORY' }), audience: 'PARTNER', direction: 'OUTBOUND', authorKind: 'SYSTEM', bodyText: 'A line was changed.' }])
    expect(JSON.stringify(added)).not.toContain('piping')
  })
})
