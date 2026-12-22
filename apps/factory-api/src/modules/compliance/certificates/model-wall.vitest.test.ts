import { describe, expect, it } from 'vitest'
import type { Actor, Grant } from '@nexus/factory-domain/core/permissions'
import { certificateView } from './certificates'

/** The brand wall on a certificate's model in typed words (certificates.ts keepsModelBack). The database half: certificates.pg. */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const BRAND = '0190f0e2-6666-7000-8000-000000000002'
const person = (parties: Grant['parties']): Actor => ({ audience: 'office', tenantId: ID, grants: [{ permissions: ['compliance.certificates.view'], companies: 'all', sites: 'all', parties }] })
const row = (over: object) =>
  ({ id: ID, companyId: ID, holderPartyId: null, modelReference: 'MADE-UP-JKT', validFrom: new Date('2026-01-15'), validTo: new Date('2030-12-31'), status: 'DRAFT', statusChangedAt: null, createdAt: new Date('2026-01-15'), updatedAt: new Date('2026-01-15'), version: 1, ...over }) as never
const seen = (parties: Grant['parties'], over: object = {}) => {
  const { modelReference, modelHidden } = certificateView(row(over), 0, person(parties), '2026-12-17' as never)
  return { modelReference, modelHidden }
}

describe('a certificate of our own names its model only to who reaches every customer', () => {
  it('every customer: the text; some customers: no text, and the answer says that there is one', () => {
    expect(seen('all')).toEqual({ modelReference: 'MADE-UP-JKT', modelHidden: false })
    expect(seen([BRAND])).toEqual({ modelReference: null, modelHidden: true })
  })

  it('no text: nothing is hidden; a certificate a brand holds names its model to who reads the brand', () => {
    expect(seen([BRAND], { modelReference: null })).toEqual({ modelReference: null, modelHidden: false })
    expect(seen([BRAND], { holderPartyId: BRAND })).toEqual({ modelReference: 'MADE-UP-JKT', modelHidden: false })
  })
})
