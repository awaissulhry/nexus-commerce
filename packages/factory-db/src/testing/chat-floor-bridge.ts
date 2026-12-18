import { seed as seedFloorAuth } from '../../seed/floor-auth'
import { seed as seedPeople } from '../../seed/people'
import { seedUuid, type SeedContext } from '../seeding'
import { seedOwrChatRest } from './owr-chat-rest'

/**
 * Session 5 of the Owner round 2026-12-17 (N23, N24; the guards of …_chat_floor_bridge_guards): rows of the new tables for the tests.
 * No CLI seed writes them. The generated isolation test (isolation.pg.vitest.test.ts) writes them with this fixture in each tenant,
 * as testing/owr-chat-rest.ts does for its wave. Per tenant of seed/_core.ts:
 *
 *   ChatGroup          P1's "Made-up floor chat" of company A, made by the owner (an office person), with the owner and P1's
 *                      buyer in it (ChatGroupMember) — the group the bridge is.
 *   ChatFloorBridge    that group opened with the floor by the owner, about SEED-SO-0001 (an order of P1 and company A).
 *   ChatFloorMember    A1's team lead (seed/floor-auth.ts `worker:A1:lead`) in it as "Team leader · Sewing", added by the owner.
 *   Team, TeamRoom     L1-A's room (seed/people.ts), made by the owner; and a second team of A1 with no room ("Made-up room-free
 *                      team": the team a generated copy's room goes to).
 *
 * Written as the app does, in the tenant's office scope. The first rows start with eight zeros, the plain ones a generated copy
 * may repeat (the copy's adjustments are in isolation.pg.vitest.test.ts); the bridge's group does not (see groupId). Idempotent: every row inserted once (skipped when it
 * exists). Runs the seeds it needs (owr-chat-rest, floor-auth, people) of the same namespace first.
 */

const AT = new Date('2026-12-17T09:00:00.000Z')
const later = (minutes: number): Date => new Date(AT.getTime() + minutes * 60_000)

export interface ChatFloorBridgeFixture {
  readonly tenantId: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
  readonly ownerId: string
  readonly buyerId: string
  readonly salesOrderId: string
  readonly groupId: string
  readonly bridgeId: string
  readonly memberId: string
  readonly leadWorkerId: string
  readonly operatorWorkerId: string
  readonly teamId: string
  readonly freeTeamId: string
  readonly teamRoomId: string
}

export async function seedChatFloorBridge(context: SeedContext): Promise<ChatFloorBridgeFixture> {
  const { db, namespace } = context
  const rest = await seedOwrChatRest(context)
  await seedFloorAuth(context)
  await seedPeople(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `chat-floor-bridge:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const made: ChatFloorBridgeFixture = {
    tenantId: rest.tenantId,
    companyId: rest.companyId,
    siteId: base('site:A1'),
    partyId: rest.partyId,
    ownerId: rest.ownerId,
    buyerId: rest.buyerId,
    salesOrderId: rest.salesOrderId,
    // Not a first row: a portal session may neither make a group of an office person nor change a bridge's group (…_owr_chat_group_
    // company_guards, …_chat_floor_bridge_guards), so the plain ChatGroup row a generated copy repeats stays seed/owr-chat-rest.ts's
    // "Sizes and fit" (made by P1's buyer, no bridge).
    groupId: id('group:P1:floor'),
    bridgeId: firstId('bridge:P1:floor'),
    memberId: firstId('member:P1:floor:A1-lead'),
    leadWorkerId: base('worker:A1:lead'),
    operatorWorkerId: base('worker:A1:operator'),
    teamId: base('people:team:A1:L1-A'),
    freeTeamId: id('team:A1:room-free'),
    teamRoomId: firstId('team-room:A1:L1-A'),
  }
  const office = { audience: 'office', tenantId: made.tenantId, actorId: made.ownerId } as const
  await db.withScope(office, async (client) => {
    await client.chatGroup.createMany({
      data: [{ id: made.groupId, companyId: made.companyId, partyId: made.partyId, name: 'Made-up floor chat', tone: 'orange', icon: 'factory', createdById: made.ownerId, createdAt: AT, updatedAt: AT }],
      skipDuplicates: true,
    })
    await client.chatGroupMember.createMany({
      data: [
        { id: id('group-member:owner'), groupId: made.groupId, partyId: made.partyId, userId: made.ownerId, addedById: made.ownerId, addedAt: AT },
        { id: id('group-member:buyer'), groupId: made.groupId, partyId: made.partyId, userId: made.buyerId, addedById: made.ownerId, addedAt: AT },
      ],
      skipDuplicates: true,
    })
    await client.chatFloorBridge.createMany({
      data: [{ id: made.bridgeId, groupId: made.groupId, partyId: made.partyId, companyId: made.companyId, salesOrderId: made.salesOrderId, openedById: made.ownerId, openedAt: AT }],
      skipDuplicates: true,
    })
    await client.chatFloorMember.createMany({
      data: [{ id: made.memberId, groupId: made.groupId, partyId: made.partyId, companyId: made.companyId, siteId: made.siteId, workerId: made.leadWorkerId, shownName: 'Team leader · Sewing', addedById: made.ownerId, addedAt: later(1) }],
      skipDuplicates: true,
    })
    await client.team.createMany({
      data: [{ id: made.freeTeamId, companyId: made.companyId, siteId: made.siteId, code: 'ROOM-FREE', name: 'Made-up room-free team', createdAt: AT, updatedAt: AT }],
      skipDuplicates: true,
    })
    await client.teamRoom.createMany({
      data: [{ id: made.teamRoomId, companyId: made.companyId, siteId: made.siteId, teamId: made.teamId, createdAt: later(2), createdById: made.ownerId }],
      skipDuplicates: true,
    })
  })
  return made
}
