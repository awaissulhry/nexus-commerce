import { describe, expect, it } from 'vitest'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { mapError } from '../../../core/errors'
import type { OfficeContext } from '../../../core/context'
import { NOT_ON_ORDER_ISSUE, NotOnOrderError, ORDER_WITH_SALES, seesOnlyWhileOn } from './on-the-order'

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
    expect(mapped.issues).toEqual([{ path: NOT_ON_ORDER_ISSUE, message: ORDER_WITH_SALES.en }])
    expect(NOT_ON_ORDER_ISSUE).toBe('order/notOnIt')
  })
})
