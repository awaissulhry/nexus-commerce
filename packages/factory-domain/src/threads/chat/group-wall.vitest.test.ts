import { describe, expect, it } from 'vitest'
import type { Actor, Grant, Permission } from '../../core/permissions'
import { groupMayOn, isGroupMember, readsEveryGroup, type GroupFacts } from './group-wall'

/**
 * owr-s1-1 step 1: the group wall (D2 a) as a pure rule — who reads a chat group, and that a deleted group takes no write. Every id is
 * made up.
 */

const TENANT = '0190f5c2-0000-7000-8000-000000000001'
const BRAND_A = '0190f5c2-0000-7000-8000-0000000000a1'
const BRAND_B = '0190f5c2-0000-7000-8000-0000000000b1'
const ANNA = '0190f5c2-0000-7000-8000-00000000a001'
const BRUNO = '0190f5c2-0000-7000-8000-00000000b002'
const CARLA = '0190f5c2-0000-7000-8000-00000000c003'
const at = { companyId: null, siteId: null, partyId: BRAND_A }
const group: GroupFacts = { memberIds: [ANNA], deleted: false }
const deleted: GroupFacts = { memberIds: [ANNA], deleted: true }

const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const office = (userId: string, ...permissions: string[]): Actor => ({ audience: 'office', tenantId: TENANT, userId, grants: [grant(['threads.read', 'threads.post', ...permissions])] })
const portal = (userId: string, partyId: string, ...permissions: string[]): Actor => ({ audience: 'partner', tenantId: TENANT, partyId, userId, grants: [grant(['threads.read', 'portal.comment', ...permissions], [partyId])] })

describe('the group wall (D2 a)', () => {
  it('a member reads', () => {
    expect(groupMayOn(office(ANNA), 'threads.read', at, group)).toBe(true)
    expect(groupMayOn(portal(ANNA, BRAND_A), 'threads.read', at, group)).toBe(true)
    expect(isGroupMember(office(ANNA), group)).toBe(true)
  })

  it('the buyer reads every group of its party', () => {
    const buyer = portal(CARLA, BRAND_A, 'portal.chatGroups.manage')
    expect(groupMayOn(buyer, 'threads.read', at, group)).toBe(true)
    expect(readsEveryGroup(buyer, at)).toBe(true)
    // Another customer's buyer: its right never reaches brand A's group (party-bound).
    expect(groupMayOn(portal(CARLA, BRAND_B, 'portal.chatGroups.manage'), 'threads.read', at, group)).toBe(false)
  })

  it('owr-s1-c5: portal.chatGroups.start reads NOTHING by itself — its holder reads only the groups it is in', () => {
    const starter = portal(CARLA, BRAND_A, 'portal.chatGroups.start')
    expect(readsEveryGroup(starter, at)).toBe(false)
    expect(groupMayOn(starter, 'threads.read', at, group)).toBe(false)
    expect(groupMayOn(starter, 'threads.read', at, { memberIds: [ANNA, CARLA], deleted: false })).toBe(true)
    // Another customer's group, even one with the same person's id on it: the party wall stands first (the caller's own check).
    expect(groupMayOn(portal(CARLA, BRAND_B, 'portal.chatGroups.start'), 'threads.read', at, group)).toBe(false)
  })

  it('sales and the owner read every group in scope', () => {
    expect(groupMayOn(office(BRUNO, 'threads.groups.manageOwn'), 'threads.read', at, group)).toBe(true)
    expect(groupMayOn(office(BRUNO, 'threads.groups.manage'), 'threads.read', at, group)).toBe(true)
    // Sales limited to customer B does not reach customer A's group.
    const salesOfB: Actor = { audience: 'office', tenantId: TENANT, userId: BRUNO, grants: [grant(['threads.read', 'threads.groups.manageOwn'], [BRAND_B])] }
    expect(groupMayOn(salesOfB, 'threads.read', at, group)).toBe(false)
  })

  it('another office person is refused', () => {
    expect(groupMayOn(office(BRUNO), 'threads.read', at, group)).toBe(false)
    expect(groupMayOn(office(BRUNO), 'threads.post', at, group)).toBe(false)
    // A portal person of the party outside the group, without the buyer's right.
    expect(groupMayOn(portal(BRUNO, BRAND_A), 'threads.read', at, group)).toBe(false)
  })

  // owr-s1-l48 (P chat.js:227 "go away for everyone"): no read, no write, no file — only the group's own history (audit.read).
  it('a deleted group: nothing for anyone but its own history (audit.read); the system stays', () => {
    for (const right of ['threads.read', 'threads.post', 'threads.manage', 'portal.comment', 'portal.upload', 'files.read', 'files.upload', 'files.manage', 'files.delete']) {
      expect(groupMayOn(office(ANNA), right as Permission, at, deleted), right).toBe(false)
      expect(groupMayOn(office(BRUNO, 'threads.groups.manage'), right as Permission, at, deleted), right).toBe(false)
      expect(groupMayOn(portal(ANNA, BRAND_A), right as Permission, at, deleted), right).toBe(false)
    }
    expect(groupMayOn(office(ANNA), 'audit.read' as Permission, at, deleted)).toBe(true)
    expect(groupMayOn(office(BRUNO, 'threads.groups.manage'), 'audit.read' as Permission, at, deleted)).toBe(true)
    expect(groupMayOn(office(BRUNO), 'audit.read' as Permission, at, deleted)).toBe(false) // the wall still asks who: neither member nor role
    expect(groupMayOn({ audience: 'system', tenantId: TENANT, grants: [] }, 'threads.read', at, deleted)).toBe(true)
  })

  it('no group facts → the roles only (fails closed)', () => {
    expect(groupMayOn(office(ANNA), 'threads.read', at, null)).toBe(false)
    expect(groupMayOn(office(ANNA), 'threads.read', at, undefined)).toBe(false)
    expect(groupMayOn(office(BRUNO, 'threads.groups.manageOwn'), 'threads.read', at, null)).toBe(true)
  })

  it('the person comes from the session only: no userId, no membership; a link or the floor never reads a group', () => {
    const noPerson: Actor = { audience: 'office', tenantId: TENANT, grants: [grant(['threads.read'])] }
    expect(groupMayOn(noPerson, 'threads.read', at, group)).toBe(false)
    expect(groupMayOn({ audience: 'link', tenantId: TENANT, partyId: BRAND_A, grants: [grant(['threads.read'], [BRAND_A])] }, 'threads.read', at, group)).toBe(false)
    expect(groupMayOn({ audience: 'floor', tenantId: TENANT, siteId: CARLA, userId: ANNA, grants: [grant(['threads.read'])] }, 'threads.read', at, group)).toBe(false)
  })
})
