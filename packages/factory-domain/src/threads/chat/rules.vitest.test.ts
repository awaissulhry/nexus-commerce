import { describe, expect, it } from 'vitest'
import type { Actor, Grant, Permission } from '../../core/permissions'
import { cleanGroupName, factoryWrote, groupDeleteAnswer, mayDeleteGroup, mayDeleteMessage, mayManagePeople, mayRenameGroup, messageDeleteAnswer, readsErasedText } from './rules'

/** owr-s1-2: who may do what in the chat (core.js 473-492, 661-668; R25; D1 a; D2 a). Every id is made up. */

const TENANT = '0190f5c2-0000-7000-8000-000000000001'
const BRAND_A = '0190f5c2-0000-7000-8000-0000000000a1'
const BRAND_B = '0190f5c2-0000-7000-8000-0000000000b1'
const OWNER = '0190f5c2-0000-7000-8000-00000000a001'
const SALES = '0190f5c2-0000-7000-8000-00000000a002'
const DESIGNER = '0190f5c2-0000-7000-8000-00000000a003'
const BUYER = '0190f5c2-0000-7000-8000-00000000b001'
const VIEWER = '0190f5c2-0000-7000-8000-00000000b002'
const at = { companyId: null, siteId: null, partyId: BRAND_A }

const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const office = (userId: string, ...permissions: string[]): Actor => ({ audience: 'office', tenantId: TENANT, userId, grants: [grant(['threads.read', 'threads.post', ...permissions])] })
const portal = (userId: string, partyId: string, ...permissions: string[]): Actor => ({ audience: 'partner', tenantId: TENANT, partyId, userId, grants: [grant(['threads.read', 'portal.comment', ...permissions], [partyId])] })
const owner = office(OWNER, 'threads.groups.manage', 'threads.groups.manageOwn', 'threads.erased.read')
const sales = office(SALES, 'threads.groups.manageOwn')
const designer = office(DESIGNER)
const buyer = portal(BUYER, BRAND_A, 'portal.chatGroups.manage', 'portal.orderPeople.manage')
const viewer = portal(VIEWER, BRAND_A)
const bySales = { createdById: SALES, deleted: false }
const byBuyer = { createdById: BUYER, deleted: false }

describe('groups', () => {
  it('a name is trimmed and 1–60', () => {
    expect(cleanGroupName('  Sizes and fit  ')).toBe('Sizes and fit')
    expect(cleanGroupName('   ')).toBeNull()
    expect(cleanGroupName('x'.repeat(60))).toBe('x'.repeat(60))
    expect(cleanGroupName('x'.repeat(61))).toBeNull()
    expect(cleanGroupName(undefined)).toBeNull()
  })

  it('the owner renames any group', () => {
    expect(mayRenameGroup(owner, at, bySales, OWNER)).toBe(true)
    expect(mayRenameGroup(owner, at, byBuyer, OWNER)).toBe(true)
  })

  it('the maker renames its own', () => {
    expect(mayRenameGroup(buyer, at, byBuyer, BUYER)).toBe(true)
    expect(mayRenameGroup(buyer, at, bySales, BUYER)).toBe(false)
  })

  it('sales renames only a group sales made', () => {
    expect(mayRenameGroup(sales, at, bySales, SALES)).toBe(true)
    expect(mayRenameGroup(sales, at, byBuyer, SALES)).toBe(false)
    // Sales limited to customer B never renames A's group, not even its own there.
    expect(mayRenameGroup({ ...sales, grants: [grant(['threads.read', 'threads.groups.manageOwn'], [BRAND_B])] }, at, bySales, SALES)).toBe(false)
  })

  it('a designer renames nothing; nobody renames a deleted group', () => {
    expect(mayRenameGroup(designer, at, { createdById: DESIGNER, deleted: false }, DESIGNER)).toBe(false)
    expect(mayRenameGroup(owner, at, { createdById: OWNER, deleted: true }, OWNER)).toBe(false)
  })

  it('the buyer deletes its own group only before the factory wrote', () => {
    expect(groupDeleteAnswer(buyer, at, byBuyer, BUYER, false)).toBe('YES')
    expect(groupDeleteAnswer(buyer, at, byBuyer, BUYER, true)).toBe('GROUP_FACTORY_WROTE')
    expect(groupDeleteAnswer(buyer, at, bySales, BUYER, false)).toBe('NOT_YOUR_GROUP')
    expect(groupDeleteAnswer(owner, at, byBuyer, OWNER, true)).toBe('YES')
    expect(mayDeleteGroup(owner, at, { createdById: OWNER, deleted: true }, OWNER, false)).toBe(false)
  })

  it('sales never deletes a group', () => {
    expect(groupDeleteAnswer(sales, at, bySales, SALES, false)).toBe('NOT_YOUR_GROUP')
    expect(groupDeleteAnswer(viewer, at, { createdById: VIEWER, deleted: false }, VIEWER, false)).toBe('NOT_YOUR_GROUP')
  })

  it('the factory wrote: any message not written by a portal person, the customer\'s own quiet lines aside', () => {
    const post = { direction: 'INBOUND', authorKind: 'PARTY', eventKey: null, eventArgs: null }
    expect(factoryWrote([post])).toBe(false)
    expect(factoryWrote([post, { direction: 'OUTBOUND', authorKind: 'SYSTEM', eventKey: 'quiet.personAdded', eventArgs: { by: 'CUSTOMER' } }])).toBe(false)
    expect(factoryWrote([post, { direction: 'OUTBOUND', authorKind: 'SYSTEM', eventKey: 'quiet.personAdded', eventArgs: { by: 'FACTORY' } }])).toBe(true)
    expect(factoryWrote([{ direction: 'INTERNAL_NOTE', authorKind: 'USER', eventKey: null, eventArgs: null }])).toBe(true)
    expect(factoryWrote([{ direction: 'OUTBOUND', authorKind: 'USER', eventKey: null, eventArgs: null }])).toBe(true)
    expect(factoryWrote([])).toBe(false)
  })
})

describe('people', () => {
  it('the owner any group and order; sales orders and its own groups; the buyer its groups and orders; never General or a deleted group', () => {
    expect(mayManagePeople(owner, 'GROUP', at, byBuyer, OWNER)).toBe(true)
    expect(mayManagePeople(owner, 'ORDER', at, null, OWNER)).toBe(true)
    expect(mayManagePeople(sales, 'ORDER', at, null, SALES)).toBe(true)
    expect(mayManagePeople(sales, 'GROUP', at, bySales, SALES)).toBe(true)
    expect(mayManagePeople(sales, 'GROUP', at, byBuyer, SALES)).toBe(false)
    expect(mayManagePeople(designer, 'ORDER', at, null, DESIGNER)).toBe(false)
    expect(mayManagePeople(buyer, 'GROUP', at, bySales, BUYER)).toBe(true)
    expect(mayManagePeople(buyer, 'ORDER', at, null, BUYER)).toBe(true)
    expect(mayManagePeople(viewer, 'GROUP', at, byBuyer, VIEWER)).toBe(false)
    expect(mayManagePeople(owner, 'GENERAL', at, null, OWNER)).toBe(false)
    expect(mayManagePeople(owner, 'GROUP', at, { createdById: OWNER, deleted: true }, OWNER)).toBe(false)
    expect(mayManagePeople(portal(BUYER, BRAND_B, 'portal.chatGroups.manage'), 'GROUP', at, byBuyer, BUYER)).toBe(false)
  })
})

describe('deleting a message (mayDelMe / mayDelAll)', () => {
  const text = { authorKind: 'USER', eventKey: null }
  const own = { authorKind: 'PARTY', eventKey: null }

  it('the owner deletes any message for everyone', () => {
    expect(mayDeleteMessage(owner, at, text, false, 'EVERYONE')).toBe(true)
    expect(mayDeleteMessage(owner, at, own, false, 'ME')).toBe(true)
    expect(readsErasedText(owner, at)).toBe(true)
  })

  it('the buyer deletes for everyone only its own', () => {
    expect(mayDeleteMessage(buyer, at, own, true, 'EVERYONE')).toBe(true)
    expect(messageDeleteAnswer(buyer, at, text, false, 'EVERYONE')).toBe('DELETE_OWN_ONLY')
    expect(readsErasedText(buyer, at)).toBe(false)
  })

  it('the buyer deletes any message for me', () => {
    expect(mayDeleteMessage(buyer, at, text, false, 'ME')).toBe(true)
  })

  it('everybody deletes their own message for everyone, of both sides; nobody else’s, and none reads what one said', () => {
    for (const actor of [sales, designer, viewer]) {
      expect(messageDeleteAnswer(actor, at, text, true, 'EVERYONE')).toBe('YES')
      expect(messageDeleteAnswer(actor, at, text, false, 'EVERYONE')).toBe('NO_RIGHT')
      expect(messageDeleteAnswer(actor, at, text, false, 'ME')).toBe('NO_RIGHT')
      expect(readsErasedText(actor, at)).toBe(false)
    }
  })

  it('a quiet line is never deleted (nor a system message)', () => {
    expect(messageDeleteAnswer(owner, at, { authorKind: 'SYSTEM', eventKey: 'quiet.lineAdded' }, false, 'EVERYONE')).toBe('SYSTEM_LINE')
    expect(messageDeleteAnswer(owner, at, { authorKind: 'SYSTEM', eventKey: null }, false, 'ME')).toBe('SYSTEM_LINE')
    expect(messageDeleteAnswer(buyer, at, { authorKind: 'SYSTEM', eventKey: null }, false, 'ME')).toBe('SYSTEM_LINE')
  })

  it('a floor or link session never deletes', () => {
    expect(messageDeleteAnswer({ audience: 'floor', tenantId: TENANT, siteId: BRAND_B, grants: [grant(['threads.erased.read'])] }, at, text, true, 'ME')).toBe('NO_RIGHT')
    expect(messageDeleteAnswer({ audience: 'link', tenantId: TENANT, partyId: BRAND_A, grants: [grant(['portal.chatGroups.manage'], [BRAND_A])] }, at, own, true, 'EVERYONE')).toBe('NO_RIGHT')
  })
})
