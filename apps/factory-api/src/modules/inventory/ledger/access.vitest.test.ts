import { describe, expect, it } from 'vitest'
import type { Actor, Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { reachesWholeWarehouse } from './access'

/**
 * FR-1f (fix round 2026-12-21; the B-PR-10 weak spot, review S1): the whole-warehouse rule without a database. Over every place
 * (a list): every grant of the route's own permission reaches every customer, or is covered by one that does. At a place (a
 * site the route knows): a grant of the permission that covers it reaches every customer there — a person who reaches every
 * customer at site S1 works at S1 even when limited to a customer at S2, and is refused at S2. inventory-walls.pg covers the
 * routes on the real stack.
 */

const T = '00000000-0000-4000-8000-000000000001'
const C = '00000000-0000-4000-8000-0000000000c1'
const [S1, S2] = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2']
const P2 = '00000000-0000-4000-8000-0000000000b2'
const VIEW: Permission = 'inventory.stock.view'
const TRANSFER: Permission = 'inventory.transfer'

const grant = (permissions: Permission[], sites: Grant['sites'], parties: Grant['parties'], companies: Grant['companies'] = [C]): Grant => ({ permissions, companies, sites, parties })
const office = (...grants: Grant[]): Actor => ({ audience: 'office', tenantId: T, grants })
const at = (siteId: string) => ({ companyId: C, siteId })

describe('reachesWholeWarehouse', () => {
  it('every customer everywhere (the production unit, the stores): over every place and at each site', () => {
    const every = office(grant([VIEW], 'all', 'all', 'all'))
    expect(reachesWholeWarehouse(every, VIEW)).toBe(true)
    expect(reachesWholeWarehouse(every, VIEW, at(S1))).toBe(true)
    expect(reachesWholeWarehouse(every, VIEW, at(S2))).toBe(true)
  })

  it('limited to P2 everywhere: refused over every place and at each site', () => {
    const limited = office(grant([VIEW], 'all', [P2], 'all'))
    expect(reachesWholeWarehouse(limited, VIEW)).toBe(false)
    expect(reachesWholeWarehouse(limited, VIEW, at(S1))).toBe(false)
  })

  it("the weak spot: the stock right limited to P2, every customer only for another right — refused (the route's own permission is asked)", () => {
    const mixed = office(grant([VIEW], 'all', [P2], 'all'), grant(['threads.read'], 'all', 'all', 'all'))
    expect(reachesWholeWarehouse(mixed, VIEW)).toBe(false)
    expect(reachesWholeWarehouse(mixed, VIEW, at(S1))).toBe(false)
    expect(reachesWholeWarehouse(mixed, 'threads.read')).toBe(true)
  })

  it('every customer at S1, limited to P2 at S2: refused over every place (a list mixes S2), passes at S1, refused at S2', () => {
    const half = office(grant([VIEW], [S1], 'all'), grant([VIEW], [S2], [P2]))
    expect(reachesWholeWarehouse(half, VIEW)).toBe(false)
    expect(reachesWholeWarehouse(half, VIEW, at(S1))).toBe(true)
    expect(reachesWholeWarehouse(half, VIEW, at(S2))).toBe(false)
    // The site alone (no company named) asks the same.
    expect(reachesWholeWarehouse(half, VIEW, { siteId: S1 })).toBe(true)
    expect(reachesWholeWarehouse(half, VIEW, { siteId: S2 })).toBe(false)
    // A company alone is no place: the rule over every place.
    expect(reachesWholeWarehouse(half, VIEW, { companyId: C })).toBe(false)
  })

  it('a limited grant covered by a whole one (its companies and sites inside it) passes over every place; one reaching further does not', () => {
    expect(reachesWholeWarehouse(office(grant([VIEW], 'all', 'all'), grant([VIEW], [S1], [P2])), VIEW)).toBe(true)
    expect(reachesWholeWarehouse(office(grant([VIEW], [S1], 'all'), grant([VIEW], [S1], [P2])), VIEW)).toBe(true)
    expect(reachesWholeWarehouse(office(grant([VIEW], [S1], 'all'), grant([VIEW], [S1, S2], [P2])), VIEW)).toBe(false)
    expect(reachesWholeWarehouse(office(grant([VIEW], [S1], 'all', [C]), grant([VIEW], [S1], [P2], 'all')), VIEW)).toBe(false)
  })

  it('each permission on its own: the stock view whole everywhere, the transfer right whole only at S1', () => {
    const person = office(grant([VIEW], 'all', 'all'), grant([TRANSFER], [S1], 'all'), grant([TRANSFER], [S2], [P2]))
    expect(reachesWholeWarehouse(person, VIEW, at(S2))).toBe(true)
    expect(reachesWholeWarehouse(person, TRANSFER, at(S1))).toBe(true)
    expect(reachesWholeWarehouse(person, TRANSFER, at(S2))).toBe(false)
    expect(reachesWholeWarehouse(person, TRANSFER)).toBe(false)
  })

  it('no grant of the permission at the place: refused (the route answered 404 or 403 before asking)', () => {
    expect(reachesWholeWarehouse(office(grant([VIEW], [S1], 'all')), VIEW, at(S2))).toBe(false)
    expect(reachesWholeWarehouse(office(grant([TRANSFER], 'all', 'all')), VIEW)).toBe(false)
  })
})
