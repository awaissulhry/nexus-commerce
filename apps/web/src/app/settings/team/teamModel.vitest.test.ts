/** Settings › Team and access in its new build (25 December 2026): one view for both ways, and the server's rules told before the press. */
import { describe, expect, it } from 'vitest'
import { accessHeld, inviteHeld, isLastOwner, LAST_OWNER, reachOf, rightGroups, rightWords, roleDeleteHeld, roleChanges, roleHeld, roleWords, shopsWords, shopWords, teamOfBusiness, teamOfOne, type BusinessRoster, type OneTeam } from './teamModel'

const OWNER = { id: 'r-o', key: 'OWNER', name: 'Owner' }, STAFF = { id: 'r-s', key: 'STAFF', name: 'Staff' }
const member = (id: string, role: typeof OWNER, status = 'active') => ({ id, status, version: 3, user: { displayName: '', email: `${id}@example.com` }, roles: [{ role }] })
const roster = (more: Partial<BusinessRoster> = {}): BusinessRoster => ({ members: [member('a', OWNER), member('b', STAFF), member('c', OWNER, 'revoked')], roles: [{ ...OWNER, description: null, permissions: [], isSystem: true, version: 1 }, { ...STAFF, description: 'Packs', permissions: ['pages.orders'], isSystem: false, version: 2 }], invitations: [{ id: 'i', email: 'new@example.com', roleIds: ['r-s', 'gone'], expiresAt: '2027-01-01T00:00:00Z' }], canManage: true, ...more })

describe('one view', () => {
  it('of a business: people, roles with their people, invitations by name', () => {
    const team = teamOfBusiness(roster())
    expect(team.people.map((p) => [p.name, p.on, p.version])).toEqual([['a@example.com', true, 3], ['b@example.com', true, 3], ['c@example.com', false, 3]])
    expect(team.roles.map((r) => [r.name, r.owner, r.people])).toEqual([['Owner', true, 1], ['Staff', false, 1]])
    expect(team.invitations[0].roles).toEqual(['Staff', 'a role that is gone'])
    expect([team.held, teamOfBusiness(roster({ canManage: false })).held !== null]).toEqual([null, true])
  })
  it('without businesses: the same, and only invitations that still wait', () => {
    const one: OneTeam = { users: [{ id: 'u', email: 'a@example.com', displayName: 'Ada', status: 'active', lastLoginAt: null, mfaEnabled: true, roles: [{ key: 'OWNER', name: 'Owner' }] }], roles: [{ ...OWNER, description: '', permissions: [], isSystem: true, isOwner: true, memberCount: 1 }],
      invitations: ['2027-01-01T00:00:00Z', '2026-01-01T00:00:00Z'].map((expiresAt, i) => ({ id: `i${i}`, email: 'x@example.com', expiresAt, acceptedAt: null, revokedAt: null, role: { key: 'STAFF', name: 'Staff' } })) }
    const team = teamOfOne(one, new Date('2026-12-25T00:00:00Z'))
    expect([team.people[0].roles[0].id, team.people[0].twoStep, team.invitations.map((i) => i.id)]).toEqual(['r-o', true, ['i0']])
  })
})
describe('the rules, before the press', () => {
  const team = teamOfBusiness(roster()), [a, b] = team.people
  it('the last owner stays an owner, and stays', () => {
    expect([isLastOwner(team, a), isLastOwner(team, b)]).toEqual([true, false])
    expect(accessHeld(team, a, { on: true, roleIds: ['r-s'] })).toBe(LAST_OWNER)
    expect(accessHeld(team, a, { on: false, roleIds: ['r-o'] })).toBe(LAST_OWNER)
    expect(accessHeld(team, a, { on: true, roleIds: ['r-o', 'r-s'] })).toBeNull()
    expect(accessHeld(teamOfBusiness(roster({ members: [member('a', OWNER), member('d', OWNER)] })), a, { on: false, roleIds: ['r-o'] })).toBeNull()
  })
  it('nobody is left without a role, and who may only look is told so', () => {
    expect(accessHeld(team, b, { on: true, roleIds: [] })).toBe('Choose one role or more.')
    expect(accessHeld(teamOfBusiness(roster({ canManage: false })), b, { on: true, roleIds: ['r-s'] })).toContain('Only an owner')
    expect([inviteHeld('nobody', ['r-s']), inviteHeld('a@b.it', []), inviteHeld('a@b.it', ['r-s'])]).toEqual(['Type the e-mail address first.', 'Choose one role or more.', null])
    expect(roleDeleteHeld(team.roles[1])).toBe('1 person has it. Give them another role first.')
  })
  it('a role is saved only when something is changed: a press alone sent the whole role again', () => {
    const role = { ...team.roles[1], permissions: ['pages.orders', 'orders.view'] }, form = { name: 'Staff', description: 'Packs', permissions: ['orders.view', 'pages.orders'] }
    expect(roleHeld(role, form)).toBe('Nothing is changed yet.')
    expect(roleHeld({ ...role, description: null as never }, { ...form, description: ' ' })).toBe('Nothing is changed yet.')
    expect([roleHeld(role, { ...form, name: 'Staff 2' }), roleHeld(role, { ...form, description: '' }), roleHeld(role, { ...form, permissions: ['orders.view'] }), roleHeld(null, form)]).toEqual([null, null, null, null])
    expect([roleHeld(role, { ...form, name: '' }), roleHeld(null, { ...form, permissions: [] })]).toEqual(['Give it a name first.', 'Tick one right or more.'])
  })
  it('🔴 only what was changed in a role goes along, and with the rights those the window showed', () => {
    const role = { ...team.roles[1], permissions: ['pages.orders', 'orders.view'] }, form = { name: ' Staff ', description: 'Packs', permissions: ['orders.view', 'pages.orders'] }
    expect(roleChanges(role, form)).toEqual({})
    expect(roleChanges(role, { ...form, description: 'Packs boxes' })).toEqual({ description: 'Packs boxes' })
    expect(roleChanges(role, { ...form, permissions: ['orders.view'] })).toEqual({ permissions: ['orders.view'], seen: ['pages.orders', 'orders.view'] })
  })
  it('the shops of a person that are read late change nothing by themselves: "All shops" stood there, and Save took the limit away', () => {
    const access = { membershipId: 'b', restricted: true, connectionIds: ['1', '2'] }
    expect(reachOf(undefined, null)).toEqual({ some: false, reach: [], changed: false })
    expect(reachOf(access, null)).toEqual({ some: true, reach: ['1', '2'], changed: false })
    expect([reachOf(access, { some: true, reach: ['2', '1'] }).changed, reachOf(access, { some: true, reach: ['1'] }).changed, reachOf(access, { some: false, reach: ['1', '2'] }).changed]).toEqual([false, true, true])
  })
  it('🔴 shops with the same name say on which channel they are: three ticks said only "Test shop"', () => {
    expect(['AMAZON', 'EBAY', 'ETSY'].map((channel) => shopWords({ id: channel, label: 'Test shop', channel }))).toEqual(['Test shop · Amazon', 'Test shop · eBay', 'Test shop · Etsy'])
    expect(shopWords({ id: '1', label: 'Test shop eBay', channel: 'EBAY' })).toBe('Test shop eBay')
  })
  it('which shops somebody reaches', () => {
    const shops = [{ id: '1', label: 'A', channel: 'EBAY' }, { id: '2', label: 'B', channel: 'AMAZON' }]
    expect([shopsWords(a, { membershipId: 'a', restricted: true, connectionIds: [] }, shops), shopsWords(b, undefined, shops), shopsWords(b, { membershipId: 'b', restricted: true, connectionIds: ['1'] }, shops), shopsWords(b, { membershipId: 'b', restricted: true, connectionIds: [] }, shops)]).toEqual(['All shops', 'All shops', '1 of 2 shops', 'No shop'])
  })
  it('finds a right by its words', () => {
    expect(rightGroups('zzz-nothing')).toEqual([])
    expect(rightGroups('').length).toBeGreaterThan(3)
  })
})

describe('words', () => {
  it('a right says what it is about: never "Manage" three times under each other', () => {
    expect([rightWords('Routing manage', ''), rightWords('Manage', 'po'), rightWords('Segments manage', ''), rightWords('Refund', '')]).toEqual(['Manage routing', 'Purchase orders: manage', 'Manage buyer groups', 'Refund'])
    for (const group of rightGroups('')) expect(new Set(group.items.map((one) => one.label)).size, group.label).toBe(group.items.length)
  })
  it('a built-in role in simple words; the Admin promises nothing about people; your own role says what you wrote', () => {
    const role = { id: 'r', key: 'ADMIN', name: 'Admin', description: 'of the server', permissions: [], system: true, owner: false, people: 0 }
    expect(roleWords(role)).toBe('All settings. Sees the team, but invites nobody and changes no role.')
    expect([roleWords({ ...role, key: 'SHOP', system: false, description: 'Lists and prices' }), roleWords({ ...role, key: 'SHOP', system: false, description: null as never })]).toEqual(['Lists and prices', ''])
  })
})
