import { describe, expect, it } from 'vitest'
import { moneyNotHeld, type HeldRole } from './roles'
import { templateOf } from './templates'

/** Who may open somebody else's login again: only who sees that money already, over the same places. */

const everywhere = { allCompanies: true, companyIds: [], siteIds: [], partyIds: [] }
const held = (key: string, scope: Partial<HeldRole['scope']> = {}): HeldRole => {
  const role = templateOf(key)!
  return { role: { permissions: role.permissions, grains: role.grains, requireMfa: role.requireMfa }, scope: { ...everywhere, ...scope } }
}
const COMPANIES = new Map([['a1', 'a'], ['a2', 'a'], ['b1', 'b']])
const missing = (actor: readonly HeldRole[], person: readonly HeldRole[]) => moneyNotHeld(actor, person, COMPANIES)

describe('moneyNotHeld', () => {
  it('names each kind of money the other does not see', () => {
    expect(missing([held('admin')], [held('finance')])).toEqual(['cost', 'margin', 'price', 'wages'])
    expect(missing([held('admin')], [held('hr')])).toEqual(['pay'])
    expect(missing([held('admin')], [held('sales')])).toEqual([])
    expect(missing([held('admin'), held('finance')], [held('finance'), held('buyer')])).toEqual([])
    expect(missing([], [])).toEqual([])
  })

  it('and only where they do not see it: another company, a wider place, another customer', () => {
    const financeOfA = held('finance', { allCompanies: false, companyIds: ['a'] })
    expect(missing([financeOfA], [financeOfA])).toEqual([])
    expect(missing([financeOfA], [held('buyer')])).toEqual(['cost'])
    expect(missing([financeOfA], [held('buyer', { allCompanies: false, companyIds: ['b'] })])).toEqual(['cost'])
    expect(missing([financeOfA], [held('buyer', { allCompanies: false, companyIds: ['a'], siteIds: ['a1'] })])).toEqual([])
    const oneSite = held('buyer', { allCompanies: false, companyIds: ['a'], siteIds: ['a1'] })
    expect(missing([oneSite], [held('buyer', { allCompanies: false, companyIds: ['a'], siteIds: ['a1', 'a2'] })])).toEqual(['cost'])
    expect(missing([held('buyer', { partyIds: ['p1'] })], [held('buyer')])).toEqual(['cost'])
    expect(missing([held('buyer', { partyIds: ['p1', 'p2'] })], [held('buyer', { partyIds: ['p1'] })])).toEqual([])
  })
})
