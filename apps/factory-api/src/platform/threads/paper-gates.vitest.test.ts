import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { viewGateOf } from '@nexus/factory-domain/threads/view-gates'
import { mayOnThread, PAPER_THREAD_GATES, PORTAL_THREAD_GRAINS, portalReadsThread, THREAD_GATES } from './records'

/** Session 6 (N22): the conversations of a customer's papers, per reader. */
const scope = { companyId: newId(), siteId: null, partyId: newId() }
const office = (...permissions: Permission[]): Actor => ({ audience: 'office', tenantId: newId(), grants: [{ permissions: ['threads.read', ...permissions], companies: 'all', sites: 'all', parties: 'all' }] })
const outside = (audience: 'partner' | 'link', ...permissions: Permission[]): Actor => ({ audience, tenantId: newId(), partyId: scope.partyId, grants: [{ permissions: ['threads.read', ...permissions], companies: 'all', sites: 'all', parties: [scope.partyId] }] }) as Actor
const PAPERS = Object.entries(PAPER_THREAD_GATES) as [string, Permission][]

describe('the conversations of a customer’s papers', () => {
  it('each asks the view right of its record’s own page', () => {
    expect(PAPERS.map(([type]) => type)).toEqual(['Quote', 'Invoice', 'ReturnAuthorisation', 'Complaint', 'Shipment'])
    for (const [type, gate] of PAPERS) {
      expect(viewGateOf(type), type).toBe(gate)
      expect(THREAD_GATES[type], type).toBe(gate)
    }
  })

  it('in the office: read with the view right, not with threads.read alone', () => {
    for (const [type, gate] of PAPERS) {
      expect(mayOnThread(office(), 'threads.read', type, scope), type).toBe(false)
      expect(mayOnThread(office(gate), 'threads.read', type, scope), type).toBe(true)
    }
    expect(mayOnThread(office(), 'threads.read', 'SalesOrder', scope)).toBe(true)
  })

  it('in the portal: a quote, an invoice and a reminder with the price right, the other three papers as before', () => {
    expect(Object.keys(PORTAL_THREAD_GRAINS)).toEqual(['Quote', 'Invoice', 'PaymentReminder'])
    expect(portalReadsThread(outside('partner'), 'PaymentReminder', scope)).toBe(false)
    expect(portalReadsThread(outside('partner', 'money.price'), 'PaymentReminder', scope)).toBe(true)
    for (const [type] of PAPERS) {
      const priced = Object.hasOwn(PORTAL_THREAD_GRAINS, type)
      expect(mayOnThread(outside('partner'), 'threads.read', type, scope), type).toBe(!priced)
      expect(portalReadsThread(outside('partner'), type, scope), type).toBe(!priced)
      expect(mayOnThread(outside('partner', 'money.price'), 'threads.read', type, scope), type).toBe(true)
    }
  })

  it('the price right counts over the record’s own company only', () => {
    const elsewhere: Actor = { audience: 'partner', tenantId: newId(), partyId: scope.partyId, grants: [{ permissions: ['threads.read', 'money.price'], companies: [newId()], sites: 'all', parties: [scope.partyId] }, { permissions: ['threads.read'], companies: [scope.companyId], sites: 'all', parties: [scope.partyId] }] }
    expect(mayOnThread(elsewhere, 'threads.read', 'Quote', scope)).toBe(false)
    expect(mayOnThread(elsewhere, 'threads.read', 'SalesOrder', scope)).toBe(true)
  })

  it('a link reads its one record as its purpose says; a record about a person asks its right of everyone', () => {
    for (const [type] of PAPERS) expect(mayOnThread(outside('link'), 'threads.read', type, scope), type).toBe(true)
    for (const audience of ['partner', 'link'] as const) expect(mayOnThread(outside(audience, 'money.price'), 'threads.read', 'MeasurementProfile', scope), audience).toBe(false)
  })
})
