import { describe, expect, it } from 'vitest'
import type { Permission } from '../../core/permissions'
import type { Grain } from '../grains/grains'
import { MONEY_REACHES_FURTHER, moneyReachesFurther, moneyReachIssues, moneyReachNames, reachesOf, type RoleInTime } from './money-reach'
import type { AssignmentScope } from './roles'

/** Two roles of one person: money is only as narrow as it was given while every other role stays inside it. */

const NOW = new Date('2026-11-02T08:00:00Z')
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000)
const EVERYWHERE: AssignmentScope = { allCompanies: true, companyIds: [], siteIds: [], partyIds: [] }
const role = (id: string, grains: Grain[], scope: Partial<AssignmentScope> = {}, extra: { requireMfa?: boolean; from?: Date; to?: Date | null; permissions?: Permission[] } = {}): RoleInTime => ({
  id,
  role: { permissions: extra.permissions ?? ['orders.view'], grains, requireMfa: extra.requireMfa ?? false },
  scope: { ...EVERYWHERE, ...scope },
  validFrom: extra.from ?? day(-10),
  validTo: extra.to ?? null,
})
const SITES = new Map([['a1', 'a'], ['a2', 'a'], ['b1', 'b']])
const found = (...held: RoleInTime[]) => moneyReachesFurther(held, SITES, NOW).map((reach) => `${reach.grain}: ${reach.limited.join('+')} -> ${reach.wider}`)
const ofCompany = (...companyIds: string[]): Partial<AssignmentScope> => ({ allCompanies: false, companyIds })

describe('money rights beside another role', () => {
  it('prices of one customer beside a role that reads every customer: found, whichever came first', () => {
    expect(found(role('prices', ['price'], { partyIds: ['p1'] }), role('reader', []))).toEqual(['price: prices -> reader'])
    expect(found(role('reader', []), role('prices', ['price'], { partyIds: ['p1'] }))).toEqual(['price: prices -> reader'])
  })

  it('every kind of money, each by itself', () => {
    expect(found(role('money', ['price', 'cost', 'wages'], { partyIds: ['p1'] }), role('costs', ['cost']))).toEqual(['price: money -> costs', 'wages: money -> costs'])
  })

  it('one company, one site, other customers: found where the other role reaches further', () => {
    expect(found(role('money', ['cost'], ofCompany('a')), role('reader', []))).toEqual(['cost: money -> reader'])
    expect(found(role('money', ['cost'], ofCompany('a')), role('reader', [], ofCompany('a', 'b')))).toEqual(['cost: money -> reader'])
    expect(found(role('money', ['cost'], { ...ofCompany('a'), siteIds: ['a1'] }), role('reader', [], ofCompany('a')))).toEqual(['cost: money -> reader'])
    expect(found(role('money', ['cost'], { ...ofCompany('a'), siteIds: ['a1'] }), role('reader', [], { ...ofCompany('a'), siteIds: ['a1', 'a2'] }))).toEqual(['cost: money -> reader'])
    expect(found(role('money', ['price'], { partyIds: ['p1'] }), role('reader', [], { partyIds: ['p2'] }))).toEqual(['price: money -> reader'])
  })

  it('nothing is said where the other role stays inside, and where the money right has no limit', () => {
    expect(found(role('money', ['price']), role('reader', []), role('packer', [], ofCompany('a')))).toEqual([])
    expect(found(role('money', ['price'], { partyIds: ['p1', 'p2'] }), role('reader', [], { partyIds: ['p1'] }))).toEqual([])
    expect(found(role('money', ['cost'], ofCompany('a')), role('reader', [], { ...ofCompany('a'), siteIds: ['a2'] }))).toEqual([])
    expect(found(role('money', ['cost'], ofCompany('a')), role('reader', [], { ...ofCompany('a'), partyIds: ['p1'] }))).toEqual([])
    expect(found(role('money', ['price'], { partyIds: ['p1'] }))).toEqual([])
    expect(found(role('sees nothing', [], {}, { permissions: [] }), role('money', ['price'], { partyIds: ['p1'] }))).toEqual([])
    expect(found()).toEqual([])
  })

  it('two money rights together cover what each covers alone; never what neither does', () => {
    const [one, two] = [role('one', ['price'], { partyIds: ['p1'] }), role('two', ['price'], { partyIds: ['p2'] })]
    expect(found(one, two, role('reader', [], { partyIds: ['p1', 'p2'] })).filter((line) => line.endsWith('reader'))).toEqual([])
    expect(found(one, two, role('reader', [], { partyIds: ['p1', 'p2', 'p3'] }))).toEqual(['price: one+two -> reader'])
    // A customer of company a is not the same customer at company b.
    expect(found(role('one', ['price'], { ...ofCompany('a'), partyIds: ['p1'] }), role('two', ['price'], { ...ofCompany('b'), partyIds: ['p1'] }), role('reader', [], { ...ofCompany('a', 'b'), partyIds: ['p1'] }))).toEqual([])
  })

  it('asked for every day of the roles: one that starts later, one that ends and leaves the others alone', () => {
    const limited = role('prices', ['price'], { partyIds: ['p1'] })
    expect(found(limited, role('reader', [], {}, { from: day(30) }))).toEqual(['price: prices -> reader'])
    expect(found(role('prices', ['price'], { partyIds: ['p1'] }, { to: day(30) }), role('reader', [], {}, { from: day(30) }))).toEqual([])
    // Finance sees every price until day 5; from then on the limited one stands beside the reader.
    expect(found(limited, role('reader', []), role('finance', ['price'], {}, { to: day(5) }))).toEqual(['price: prices -> reader'])
    expect(found(limited, role('reader', [], {}, { to: day(-1) }))).toEqual([])
  })

  it('and for the hours before two-factor is proved: a role that asks for it covers nothing then', () => {
    const [limited, reader] = [role('wages of a', ['wages'], ofCompany('a')), role('reader', [])]
    expect(found(limited, reader, role('all wages', ['wages'], {}, { requireMfa: true }))).toEqual(['wages: wages of a -> reader'])
    expect(found({ ...limited, role: { ...limited.role, requireMfa: true } }, reader, role('all wages', ['wages'], {}, { requireMfa: true }))).toEqual([])
  })

  it('a change is asked about its own assignments, on either side', () => {
    const reaches = moneyReachesFurther([role('prices', ['price'], { partyIds: ['p1'] }), role('reader', []), role('packer', [])], SITES, NOW)
    expect(reachesOf(reaches, new Set(['packer'])).map((reach) => reach.wider)).toEqual(['packer'])
    expect(reachesOf(reaches, new Set(['prices']))).toHaveLength(2)
    expect(reachesOf(reaches, new Set(['another']))).toEqual([])
  })
})

describe('the refusal', () => {
  it('carries the two roles and the money, and whose roles they are when one change is about many', () => {
    const [some, reader] = [{ key: 'custom.some', name: 'Prices of some' }, { key: 'read_only', name: 'Read only' }]
    const issues = moneyReachIssues('roles/1/roleId', { grains: ['price', 'cost'], limited: some, wider: reader })
    expect(issues[0]).toEqual({ path: 'roles/1/roleId/moneyReachesFurther', message: MONEY_REACHES_FURTHER.message })
    expect(moneyReachNames(issues)).toEqual({ grains: ['price', 'cost'], limited: some, wider: reader, more: 0 })
    expect(moneyReachNames(moneyReachIssues('body', { grains: ['pay'], limited: some, wider: reader, person: 'Made-up Nina' }, 2))).toEqual({ grains: ['pay'], limited: some, wider: reader, person: 'Made-up Nina', more: 2 })
    expect(moneyReachNames([{ path: 'roleId/onlyOwnerGivesPrices', message: 'x' }])).toBeNull()
  })
})
