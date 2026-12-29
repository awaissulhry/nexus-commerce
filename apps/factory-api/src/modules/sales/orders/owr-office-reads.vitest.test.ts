import { describe, expect, it } from 'vitest'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { mapError } from '../../../core/errors'
import type { OfficeContext } from '../../../core/context'
import { NOT_ON_ORDER_ISSUE, NotOnOrderError, ORDER_WITH_SALES, seesOnlyWhileOn } from './on-the-order'
// owr-s2-f3b: the office order read's contract and the portal's order reads' contracts (and their sources).
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { orderView as officeOrderView } from './contract'
import { listContract as portalListContract, recordContract as portalRecordContract, sheetContract as portalSheetContract } from '../portal-orders/contract'

/**
 * owr-s2-1 O16 (plan.md § 3 D11; R5 O16): the pure halves of "This order is with sales." — WHO gets the distinct answer (orders.view.own
 * over the order's company and customer, no orders.view there) and WHAT leaves on the wire (403 forbidden, ONE issue, the words; no
 * field of the order). The database half: owr-office-reads.pg. Written, run at the end run (the Owner's rule).
 */

const P1 = '0190f0e2-5151-7000-8000-0000000000a1'
const P4 = '0190f0e2-5151-7000-8000-0000000000a4'
const COMPANY = '0190f0e2-5151-7000-8000-0000000000c1'
const scope = { companyId: COMPANY, partyId: P1 }
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const context = (...grants: Grant[]): OfficeContext => ({ audience: 'office', tenantId: '0190f0e2-5151-7000-8000-0000000000f1', actorId: '0190f0e2-5151-7000-8000-0000000000e1', grants, requestId: 'test' })

describe('seesOnlyWhileOn: who is told "This order is with sales."', () => {
  it('the Factory designer (orders.view.own over the scope, no orders.view): yes', () => {
    expect(seesOnlyWhileOn(context(grant(['orders.view.own', 'files.read'])), scope)).toBe(true)
  })

  it('Sales, the Owner (orders.view over the scope): never — they read the order', () => {
    expect(seesOnlyWhileOn(context(grant(['orders.view'])), scope)).toBe(false)
    expect(seesOnlyWhileOn(context(grant(['orders.view', 'orders.view.own'])), scope)).toBe(false)
  })

  it('WALL: a designer limited to another customer, or someone with neither right: never (they keep the plain 404 / 403)', () => {
    expect(seesOnlyWhileOn(context(grant(['orders.view.own'], [P4])), scope)).toBe(false)
    expect(seesOnlyWhileOn(context(grant(['home.view'])), scope)).toBe(false)
  })
})

describe('NotOnOrderError on the wire', () => {
  it('403 forbidden, the words, ONE issue at order/notOnIt — nothing of the order', () => {
    const mapped = mapError(new NotOnOrderError())
    expect(mapped.status).toBe(403)
    expect(mapped.code).toBe('forbidden')
    expect(mapped.message).toBe(ORDER_WITH_SALES.en)
    expect(mapped.issues).toMatchObject([{ path: NOT_ON_ORDER_ISSUE, message: ORDER_WITH_SALES.en }])
    expect(NOT_ON_ORDER_ISSUE).toBe('order/notOnIt')
  })
})

// ── owr-s2-f3b (finish plan-S2-f3 rows 12 + 34; the lead's word 2026-12-04 Q3): lines[].hasMockup is a yes / no of the OFFICE order read
// only — never in a portal read. The database half: orders.pg (the office read) and portal-orders.pg (the customer's reads). ──
describe('owr-s2-f3b: lines[].hasMockup is on the office order read only; no portal order read names it', () => {
  it('the office order read\'s line carries hasMockup, a yes / no (a boolean, never a file)', () => {
    const line = officeOrderView.shape.lines.element.shape
    expect(Object.keys(line)).toContain('hasMockup')
    expect(line.hasMockup.safeParse(true).success).toBe(true)
    expect(line.hasMockup.safeParse(false).success).toBe(true)
    expect(line.hasMockup.safeParse({ fileId: '0190f0e2-5151-7000-8000-0000000000d1' }).success).toBe(false)
  })

  it('the portal\'s order record (its lines), list (its rows) and sheet (its lines) name no hasMockup: zod drops it from a customer\'s answer', () => {
    expect(Object.keys(portalRecordContract.response[200].shape.lines.element.shape)).not.toContain('hasMockup')
    expect(Object.keys(portalRecordContract.response[200].shape.order.shape)).not.toContain('hasMockup')
    expect(Object.keys(portalListContract.response[200].shape.items.element.shape)).not.toContain('hasMockup')
    expect(Object.keys(portalSheetContract.response[200].shape.items.element.shape)).not.toContain('hasMockup')
    expect(Object.keys(portalSheetContract.response[200].shape.items.element.shape.lines.element.shape)).not.toContain('hasMockup')
  })

  it('no source of the portal\'s order reads (sales/portal-orders) writes or reads hasMockup', () => {
    const folder = fileURLToPath(new URL('../portal-orders/', import.meta.url))
    const sources = readdirSync(folder).filter((name) => name.endsWith('.ts') && !name.includes('.test.'))
    expect(sources.length).toBeGreaterThan(10)
    for (const name of sources) expect(readFileSync(`${folder}${name}`, 'utf8'), name).not.toContain('hasMockup')
  })
})
// ── end owr-s2-f3b ──
