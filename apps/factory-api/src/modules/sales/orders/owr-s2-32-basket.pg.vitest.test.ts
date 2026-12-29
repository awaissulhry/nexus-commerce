import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { BASKET_ACTIONS, basketCodeOf, movedStepsOf } from './latest-log'
import { officeWorld, type Json, type OfficeWorld } from './testing/office-world'
import { readableText } from '../../../testing/readable'

/**
 * owr-s2-32 step 2 (look S2-21 Today › Last changes; prototype office.js:51 "Basket B-0408" · "6 Packing → Ready to ship") through the
 * app's real routes on a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security is real) — the
 * office orders world (SEED-SO-0001 is customer P1's). Audit rows are planted with the database's rules off; every name is made up.
 * Written, run by BASE at the end: `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-s2-32-basket`.
 *
 *   LABEL   a floor row on an order (a basket moved, a move taken back) says its basket's code as the subject's label — on THAT row
 *           only (another row of the same order keeps none)
 *   VALUES  a basket moved to Ready to ship says that life as its "to"; a step the read cannot place says nothing (never a guess)
 *   SAME    the order's own log (GET /sales/orders/:id/log) answers as before: no basket label, no from → to on those rows
 *   WALL    the floor row is the department, never the worker; another customer's role reads none of it
 *   3b      GET /sales/orders/board?partyId= says `saysPaid`: the customer's "I paid" notices still OPEN on the orders under the view
 *           (a count, never an amount); an answered notice is not counted; another customer's role counts none. Next round 2026-12-18
 *           (PR-2's leftover): the order page's PAYMENT_NOTICE rows, money-gated — a reader without the price right counts none
 */

vi.setConfig({ testTimeout: 120_000 })

let w: OfficeWorld
const WORKER = newId()
const SITE = newId()
const NO_STEP = newId()
const ROW = { move: newId(), own: newId(), promise: newId(), undo: newId() }

beforeAll(async () => {
  w = await officeWorld('s232bask') // the database label owb_of1_<name>: at most 20 characters
  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 30, 9, minutes)).toISOString()
  const audit = (id: string, minutes: number, audience: string, actorId: string, action: string, recordType: string, recordId: string, after: unknown = null, siteId: string | null = null) => ({
    sql: `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", at, audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, $5, $6::"AuditAudience", $7, $8, $9, $10, $11::jsonb, $12)`,
    values: [id, w.tenant, w.ids.company, siteId, at(minutes), audience, actorId, action, recordType, recordId, after === null ? null : JSON.stringify(after), `owr-s2-32-${id}`],
  })
  const order = (await w.admin<{ companyId: string; partyId: string }>(`SELECT "companyId", "partyId" FROM "SalesOrder" WHERE id = $1`, [w.ids.so1]))[0]!
  const notice = (id: string, state: 'OPEN' | 'DISMISSED') => ({
    sql: `INSERT INTO "PaymentNotice" (id, "tenantId", "companyId", "partyId", "salesOrderId", amount, currency, "paidOn", state, "answeredAt", "answeredById") VALUES ($1, $2, $3, $4, $5, 10000, 'EUR', DATE '2026-11-28', $6::"PaymentNoticeState", $7, $8)`,
    values: [id, w.tenant, order.companyId, order.partyId, w.ids.so1, state, state === 'OPEN' ? null : new Date(Date.UTC(2026, 10, 29)).toISOString(), state === 'OPEN' ? null : w.people.sales],
  })
  await w.planted([
    // owr-s2-32 step 3b: one "I paid" notice still open and one answered, on SEED-SO-0001 (customer P1).
    notice(newId(), 'OPEN'),
    notice(newId(), 'DISMISSED'),
    { sql: `DELETE FROM "AuditLog" WHERE "tenantId" = $1`, values: [w.tenant] },
    // A basket moved by hand to Ready to ship from a step the read cannot place, on SEED-SO-0001 (its own BasketMove row too: never read here).
    audit(ROW.move, 1, 'FLOOR', WORKER, 'production.baskets.move', 'SalesOrder', w.ids.so1, { bundleId: newId(), code: 'B-0408', kind: 'FORWARD', from: NO_STEP, to: null, reason: null, groupId: newId(), workerId: WORKER }, SITE),
    audit(ROW.own, 1, 'FLOOR', WORKER, 'production.baskets.move', 'BasketMove', newId(), { bundleId: newId(), code: 'B-0408', kind: 'FORWARD', from: NO_STEP, to: null }, SITE),
    // An office row of the same order: no basket label.
    audit(ROW.promise, 2, 'OFFICE', w.people.sales, 'orders.changePromise', 'SalesOrder', w.ids.so1, { promiseDate: '2026-12-10', previous: '2026-12-01' }),
    // A move taken back: its basket, no from → to.
    audit(ROW.undo, 3, 'FLOOR', WORKER, 'production.baskets.moveUndo', 'SalesOrder', w.ids.so1, { bundleId: newId(), code: 'B-0409', kind: 'UNDO', undoes: newId(), groupId: newId(), workerId: WORKER }, SITE),
  ])
}, 900_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const latest = async (who: Parameters<OfficeWorld['get']>[0]) => {
  const answer = await w.get(who, '/sales/orders/latest-changes')
  expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
  return answer.json().rows as Json[]
}

describe('owr-s2-32 step 2 — Today › Last changes: the basket and where it went', () => {
  it('LABEL + VALUES: the basket\'s code on its own row only; Ready to ship as the "to"; a step it cannot place says nothing', async () => {
    const rows = await latest('sales')
    expect(rows.map((row) => row.id)).toEqual([ROW.undo, ROW.promise, ROW.move]) // the BasketMove row is no order record
    const byId = new Map(rows.map((row) => [row.id as string, row]))
    expect(byId.get(ROW.move)).toMatchObject({ action: 'CHANGED_ON_FLOOR', subject: { kind: 'ORDER', label: 'B-0408' }, from: null, to: { kind: 'LIFE', life: 'READY_TO_SHIP' } })
    expect(byId.get(ROW.undo)).toMatchObject({ action: 'CHANGED_ON_FLOOR', subject: { kind: 'ORDER', label: 'B-0409' }, from: null, to: null })
    expect(byId.get(ROW.promise)).toMatchObject({ action: 'PROMISE_MOVED', subject: { kind: 'ORDER', label: null }, from: { kind: 'DATE', date: '2026-12-01' } })
  })

  it('SAME: the order\'s own log answers as before — no basket label, no from → to on those rows', async () => {
    const answer = await w.get('sales', `/sales/orders/${w.ids.so1}/log`)
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    const rows = answer.json().rows as Json[]
    for (const id of [ROW.move, ROW.undo]) {
      const row = rows.find((entry) => entry.id === id)
      expect(row, id).toBeDefined()
      expect(String(row!.subject.label), id).not.toMatch(/^B-04/)
      expect([row!.from, row!.to], id).toEqual([null, null])
    }
  })

  it('WALL: the floor rows are the department, never the worker; another customer\'s role reads none of them', async () => {
    const rows = await latest('sales')
    for (const row of rows.filter((entry) => entry.action === 'CHANGED_ON_FLOOR')) expect(row.who.face).toBe('DEPARTMENT')
    expect(JSON.stringify(rows)).not.toContain(WORKER)
    expect(await latest('onlyP4')).toEqual([])
  })

  // The lead (2026-12-01): the order history the CUSTOMER reads (the portal's order log and its last news) and any floor read go through
  // ONE allow-list — a wall. Today's basket context (`rowLabels`, `stepDepartments`: opt-in fields of factory-domain order-log/build) must
  // never reach another reader: no other caller of buildOrderLog may hand them (the portal's log.ts and last-news.ts, the office's own
  // order log — SAME above). The floor reads no order log (no caller under modules/production).
  it('WALL: the customer\'s and the floor\'s reads of the same log carry NO basket context — only Today\'s read hands it', () => {
    const src = fileURLToPath(new URL('../../../', import.meta.url))
    const callers: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.ts') && !name.includes('.vitest.test.') && !name.endsWith('.test.ts') && readFileSync(path, 'utf8').includes('buildOrderLog(')) callers.push(relative(src, path).split('\\').join('/'))
      }
    }
    walk(src)
    expect(callers.sort()).toEqual(['modules/sales/orders/latest-log.ts', 'modules/sales/orders/log.ts', 'modules/sales/portal-orders/last-news.ts', 'modules/sales/portal-orders/log.ts'])
    const handing = callers.filter((file) => /\b(rowLabels|stepDepartments)\b/.test(readFileSync(join(src, file), 'utf8')))
    expect(handing).toEqual(['modules/sales/orders/latest-log.ts'])
    expect(callers.some((file) => file.startsWith('modules/production/'))).toBe(false)
  })

  it('the pure helpers: a code only on an order\'s row of a basket action; the steps a move names', () => {
    expect([...BASKET_ACTIONS].sort()).toEqual(['production.baskets.move', 'production.baskets.moveUndo', 'production.baskets.route', 'production.baskets.routeNormal'])
    expect(basketCodeOf({ action: 'production.baskets.route', recordType: 'SalesOrder', after: { code: ' B-0410 ' } })).toBe('B-0410')
    expect(basketCodeOf({ action: 'production.baskets.move', recordType: 'BasketMove', after: { code: 'B-0410' } })).toBeNull()
    expect(basketCodeOf({ action: 'orders.changePromise', recordType: 'SalesOrder', after: { code: 'B-0410' } })).toBeNull()
    expect(movedStepsOf({ after: { from: 'a', to: null } })).toEqual(['a'])
    expect(movedStepsOf({ after: null })).toEqual([])
  })
})

describe('owr-s2-32 step 3b — the board says how many "I paid" notices are still open (the customer page\'s Money count)', () => {
  const board = async (who: Parameters<OfficeWorld['get']>[0], partyId: string) => {
    const answer = await w.get(who, `/sales/orders/board?partyId=${partyId}`)
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200)
    return answer.json() as Json
  }
  it('the OPEN notices of the customer\'s orders, an answered one not counted; a count, never an amount', async () => {
    const answer = await board('priced', w.ids.p1)
    expect(answer.saysPaid).toBe(1)
    expect(readableText(answer)).not.toContain('10000')
  })
  it('WALL: another customer\'s board counts none of P1\'s; another customer\'s role reads none of them', async () => {
    expect((await board('priced', w.ids.p4)).saysPaid).toBe(0)
    expect((await board('onlyP4', w.ids.p1)).saysPaid).toBe(0)
  })
  // Next round 2026-12-18 (PR-2's leftover): ONE rule with the sheet's "n I paid" and the order page — money, so none without the price right.
  it('MONEY WALL: a reader without the price right counts none (the order page shows it no "I paid" row either)', async () => {
    expect((await board('sales', w.ids.p1)).saysPaid).toBe(0)
  })
})
