import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore } from '../seed/_core'
import { seed as seedPortalAuth } from '../seed/portal-auth'
import { seed as seedPortalFrame } from '../seed/portal-frame'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedChatFloorBridge, type ChatFloorBridgeFixture } from './testing/chat-floor-bridge'
import { seedOwrChatRest, type OwrChatRestFixture } from './testing/owr-chat-rest'

/**
 * Session 5 of the Owner round 2026-12-17 (N23: the team leader talks with the brand through the office, Q1 = A; N24's schema): the
 * rules of …_chat_floor_bridge_guards on a database built from the migrations and seeded (testing/chat-floor-bridge.ts), through
 * the real login and the scoped client. WRITTEN, NOT RUN (Owner rule: the PG tests run once at the end, by the lead):
 *   - ChatFloorBridge    one per group; of the group's own customer (the reference) and company; opened by an active office
 *                        person; nobody opens a deleted group; never changed, removed or truncated;
 *   - ChatFloorMember    an ACTIVE worker at a site of the bridge's company; the shown name 1 to 40, trimmed; added and ended by an
 *                        active office person; one open row per bridge and worker; ended once, then frozen; the chat, the person
 *                        and the shown name never change; never removed;
 *   - TeamRoom           one per team, on the team's site; never changed or removed; its thread on its site, never a customer's;
 *   - Message.floorKind  only in a conversation of the floor (a floor room, a team room, a bridge, a work order's for the floor);
 *                        never changed after the insert;
 *   - the walls          the partner role and the floor role read and write none of the three tables; a portal session never
 *                        renames a bridge's group nor adds a person to it.
 * Every name is made up.
 */

const NS = 'chat-floor-bridge'
const DENIED = /permission denied/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const FOREIGN = /foreign key|_fkey/i

let db: MigratedDatabase
let factory: FactoryDatabase
let fx: ChatFloorBridgeFixture
let rest: OwrChatRestFixture

const key = (name: string): string => seedUuid(NS, name)
const A = {
  P1: key('party:P1'),
  P3: key('party:P3'),
  companyA: key('company:A'),
  companyB: key('company:B'),
  siteA1: key('site:A1'),
  siteB1: key('site:B1'),
  leadB1: key('worker:B1:lead'),
  quoteThread: key('threads:quote:Q1'),
}
const office = (): FactoryScope => ({ audience: 'office', tenantId: fx.tenantId, actorId: fx.ownerId })
const partner = (partyId = A.P1, actorId = fx.buyerId): FactoryScope => ({ audience: 'partner', tenantId: fx.tenantId, actorId, partyId })
const floor = (siteId = A.siteA1): FactoryScope => ({ audience: 'floor', tenantId: fx.tenantId, actorId: randomUUID(), siteId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const insert = (scope: FactoryScope, table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)
/** The owner, with every trigger off for one statement (test data a module of its own writes). */
async function replica(text: string, values: unknown[] = []): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(text, values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

let clock = Date.parse('2026-12-17T10:00:00.000Z')
const later = (): string => new Date((clock += 60_000)).toISOString()

/** A new group of P1 of company A, made by the owner. */
async function newGroup(extra: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID()
  expect(await insert(office(), 'ChatGroup', { id, companyId: A.companyA, partyId: A.P1, name: 'Made-up group', tone: 'blue', icon: 'factory', createdById: fx.ownerId, ...extra })).toBe(1)
  return id
}
const bridge = (groupId: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), groupId, partyId: A.P1, companyId: A.companyA, openedById: fx.ownerId, ...extra })
/** A bridge of a new group: its group id. */
async function newBridge(): Promise<string> {
  const groupId = await newGroup()
  expect(await insert(office(), 'ChatFloorBridge', bridge(groupId))).toBe(1)
  return groupId
}
const member = (groupId: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  groupId,
  partyId: A.P1,
  companyId: A.companyA,
  siteId: A.siteA1,
  workerId: fx.leadWorkerId,
  shownName: 'Team leader · Cutting',
  addedById: fx.ownerId,
  addedAt: later(),
  ...extra,
})
const thread = (extra: Record<string, unknown>): Record<string, unknown> => ({ id: randomUUID(), replyToken: `cfb${randomUUID().replace(/-/g, '').slice(0, 26)}`, ...extra })

beforeAll(async () => {
  db = await migratedDatabase('chatfloorbridge')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await seedCore({ db: factory, namespace: NS })
  await seedPortalAuth({ db: factory, namespace: NS })
  await seedPortalFrame({ db: factory, namespace: NS })
  rest = await seedOwrChatRest({ db: factory, namespace: NS })
  fx = await seedChatFloorBridge({ db: factory, namespace: NS })
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('ChatFloorBridge: a group the office opened with the floor', () => {
  it('one per group; of the group\'s customer (the reference) and company; opened by an active office person', async () => {
    expect(await refusalOf(insert(office(), 'ChatFloorBridge', bridge(fx.groupId)))).toMatch(UNIQUE)
    const groupId = await newGroup()
    // Another customer: the reference pins the group's own party.
    expect(await refusalOf(insert(office(), 'ChatFloorBridge', bridge(groupId, { partyId: A.P3 })))).toMatch(FOREIGN)
    // Another company than the group's.
    expect(await refusalOf(insert(office(), 'ChatFloorBridge', bridge(groupId, { companyId: A.companyB })))).toMatch(/group's own company/)
    // A portal person never opens it (the buyer is not office).
    expect(await refusalOf(insert(office(), 'ChatFloorBridge', bridge(groupId, { openedById: fx.buyerId })))).toMatch(/opened by an active office person/)
    // An order of another company than the bridge's: the reference.
    expect(await refusalOf(insert(office(), 'ChatFloorBridge', bridge(groupId, { companyId: A.companyA, salesOrderId: randomUUID() })))).toMatch(FOREIGN)
    expect(await insert(office(), 'ChatFloorBridge', bridge(groupId, { salesOrderId: fx.salesOrderId }))).toBe(1)
  })

  it('a deleted group is never opened with the floor', async () => {
    const groupId = await newGroup()
    expect(await run(office(), `UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, groupId, fx.ownerId)).toBe(1)
    expect(await refusalOf(insert(office(), 'ChatFloorBridge', bridge(groupId)))).toMatch(/group is deleted/)
  })

  it('a tenant-wide group: a company of the tenant', async () => {
    const groupId = await newGroup({ companyId: null })
    expect(await refusalOf(insert(office(), 'ChatFloorBridge', bridge(groupId, { companyId: randomUUID() })))).toMatch(/group's own company/)
    expect(await insert(office(), 'ChatFloorBridge', bridge(groupId))).toBe(1)
  })

  it('never changed, removed or truncated (any login)', async () => {
    expect(await refusalOf(run(office(), `UPDATE "ChatFloorBridge" SET "openedAt" = now() WHERE id = $1::uuid`, fx.bridgeId))).toMatch(DENIED)
    await expect(admin(`UPDATE "ChatFloorBridge" SET "openedAt" = now() WHERE id = $1::uuid`, [fx.bridgeId])).rejects.toThrow(/never changed or removed/)
    await expect(admin(`DELETE FROM "ChatFloorBridge" WHERE id = $1::uuid`, [fx.bridgeId])).rejects.toThrow(/never changed or removed/)
    await expect(admin('TRUNCATE "ChatFloorBridge" CASCADE')).rejects.toThrow(/TRUNCATE on "ChatFloorBridge" is refused|TRUNCATE on "ChatFloorMember" is refused/)
  })
})

describe('ChatFloorMember: one floor person in a bridge, under a shown name', () => {
  it('the shown name: 1 to 40 characters, no space at either end', async () => {
    const groupId = await newBridge()
    for (const shownName of ['', ' Team leader', 'Team leader ', 'x'.repeat(41)]) {
      expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId, { shownName }))), JSON.stringify(shownName)).toMatch(/1 to 40 characters/)
    }
    expect(await insert(office(), 'ChatFloorMember', member(groupId, { shownName: 'x'.repeat(40) }))).toBe(1)
  })

  it('an ACTIVE worker at a site of the bridge\'s company; added by an active office person', async () => {
    const groupId = await newBridge()
    // B1's lead works for company B: the site's reference (company A's bridge) or the bridge's (company B) refuses.
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId, { siteId: A.siteB1, workerId: A.leadB1 })))).toMatch(FOREIGN)
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId, { companyId: A.companyB, siteId: A.siteB1, workerId: A.leadB1 })))).toMatch(FOREIGN)
    // The worker's own site: the worker's reference.
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId, { siteId: A.siteB1 })))).toMatch(FOREIGN)
    // An inactive worker.
    const inactive = randomUUID()
    await replica(`INSERT INTO "Worker" (id, "tenantId", "companyId", "siteId", "displayName", status) VALUES ($1, $2, $3, $4, 'Made-up Inactive', 'INACTIVE')`, [inactive, fx.tenantId, A.companyA, A.siteA1])
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId, { workerId: inactive })))).toMatch(/an active worker/)
    // A portal person never adds one.
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId, { addedById: fx.buyerId })))).toMatch(/by an active office person/)
    // Never added ended.
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId, { endedAt: later(), endedById: fx.ownerId })))).toMatch(/is in it \(not ended\)/)
    expect(await insert(office(), 'ChatFloorMember', member(groupId))).toBe(1)
  })

  it('one open row per bridge and worker; ended once, then frozen; the chat, person and shown name never change; never removed', async () => {
    const groupId = await newBridge()
    const row = member(groupId)
    expect(await insert(office(), 'ChatFloorMember', row)).toBe(1)
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId)))).toMatch(UNIQUE)
    expect(await refusalOf(run(office(), `UPDATE "ChatFloorMember" SET "shownName" = 'Made-up real name' WHERE id = $1::uuid`, row.id))).toMatch(/never change/)
    expect(await refusalOf(run(office(), `UPDATE "ChatFloorMember" SET "workerId" = $2::uuid WHERE id = $1::uuid`, row.id, fx.operatorWorkerId))).toMatch(/never change/)
    expect(await refusalOf(run(office(), `UPDATE "ChatFloorMember" SET "endedAt" = now() WHERE id = $1::uuid`, row.id))).toMatch(/both, not before/)
    expect(await refusalOf(run(office(), `UPDATE "ChatFloorMember" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, row.id, fx.buyerId))).toMatch(/by an active office person/)
    expect(await run(office(), `UPDATE "ChatFloorMember" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, row.id, fx.ownerId)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "ChatFloorMember" SET "endedAt" = now() + interval '1 minute' WHERE id = $1::uuid`, row.id))).toMatch(/is ended; it never changes/)
    // Ended: the worker may be added again (a new row).
    expect(await insert(office(), 'ChatFloorMember', member(groupId))).toBe(1)
    expect(await refusalOf(run(office(), `DELETE FROM "ChatFloorMember" WHERE id = $1::uuid`, row.id))).toMatch(DENIED)
    await expect(admin(`DELETE FROM "ChatFloorMember" WHERE id = $1::uuid`, [row.id])).rejects.toThrow(/never by removing it/)
    await expect(admin('TRUNCATE "ChatFloorMember"')).rejects.toThrow(/TRUNCATE on "ChatFloorMember" is refused/)
  })

  it('nobody is added to a deleted group', async () => {
    const groupId = await newBridge()
    expect(await run(office(), `UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, groupId, fx.ownerId)).toBe(1)
    expect(await refusalOf(insert(office(), 'ChatFloorMember', member(groupId)))).toMatch(/group is deleted/)
  })
})

describe('TeamRoom: the room of one team', () => {
  it('one per team; the team on the room\'s site; never changed or removed', async () => {
    expect(await refusalOf(insert(office(), 'TeamRoom', { id: randomUUID(), companyId: A.companyA, siteId: A.siteA1, teamId: fx.teamId }))).toMatch(UNIQUE)
    expect(await refusalOf(insert(office(), 'TeamRoom', { id: randomUUID(), companyId: A.companyB, siteId: A.siteB1, teamId: fx.freeTeamId }))).toMatch(FOREIGN)
    await expect(admin(`UPDATE "TeamRoom" SET "createdAt" = now() WHERE id = $1::uuid`, [fx.teamRoomId])).rejects.toThrow(/never changed or removed/)
    await expect(admin(`DELETE FROM "TeamRoom" WHERE id = $1::uuid`, [fx.teamRoomId])).rejects.toThrow(/never changed or removed/)
    await expect(admin('TRUNCATE "TeamRoom"')).rejects.toThrow(/TRUNCATE on "TeamRoom" is refused/)
  })

  it('its thread is on its site and company, never a customer\'s', async () => {
    const ROOM = /conversation of a team room \(thread .*\) is on the room's site and company, never a customer's/
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'TeamRoom', recordId: randomUUID(), companyId: A.companyA, siteId: A.siteA1 })))).toMatch(/conversation of a team room of the tenant/)
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'TeamRoom', recordId: fx.teamRoomId, companyId: A.companyA, siteId: A.siteA1, partyId: A.P1 })))).toMatch(ROOM)
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'TeamRoom', recordId: fx.teamRoomId, companyId: A.companyB, siteId: A.siteB1 })))).toMatch(ROOM)
    expect(await insert(office(), 'Thread', thread({ recordType: 'TeamRoom', recordId: fx.teamRoomId, companyId: A.companyA, siteId: A.siteA1 }))).toBe(1)
  })
})

describe('Message.floorKind: only in a conversation of the floor, never changed', () => {
  const note = (threadId: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: randomUUID(), threadId, direction: 'INTERNAL_NOTE', audience: 'OFFICE', channel: 'APP', authorKind: 'USER', authorId: fx.ownerId, authorName: 'Made-up Office', bodyText: 'Made-up update.', at: later(), ...extra,
  })

  it('a floor room\'s or a team room\'s thread takes it; a quote\'s never', async () => {
    const roomThread = randomUUID()
    expect(await insert(office(), 'Thread', thread({ id: roomThread, recordType: 'FloorRoom', recordId: rest.floorRoomIds.A1, companyId: A.companyA, siteId: A.siteA1 }))).toBe(1)
    expect(await insert(office(), 'Message', note(roomThread, { floorKind: 'QUESTION' }))).toBe(1)
    expect(await refusalOf(insert(office(), 'Message', note(A.quoteThread, { floorKind: 'UPDATE' })))).toMatch(/only in a conversation of the floor/)
    expect(await refusalOf(insert(office(), 'Message', note(roomThread, { floorKind: 'LATER' })))).toMatch(/invalid input value for enum/)
  })

  it('a bridge\'s thread takes it; a plain group\'s never', async () => {
    const bridgeThread = randomUUID()
    expect(await insert(office(), 'Thread', thread({ id: bridgeThread, recordType: 'ChatGroup', recordId: fx.groupId, partyId: A.P1, companyId: A.companyA }))).toBe(1)
    const shared = (threadId: string, floorKind: string) => ({ id: randomUUID(), threadId, partyId: A.P1, direction: 'OUTBOUND', audience: 'PARTNER', channel: 'APP', authorKind: 'WORKER', authorId: fx.leadWorkerId, authorName: 'Team leader · Sewing', bodyText: 'Made-up: the sleeves are cut.', at: later(), floorKind })
    expect(await insert(office(), 'Message', shared(bridgeThread, 'UPDATE'))).toBe(1)
    const plainThread = randomUUID()
    const plainGroup = await newGroup()
    expect(await insert(office(), 'Thread', thread({ id: plainThread, recordType: 'ChatGroup', recordId: plainGroup, partyId: A.P1, companyId: A.companyA }))).toBe(1)
    expect(await refusalOf(insert(office(), 'Message', shared(plainThread, 'UPDATE')))).toMatch(/only in a conversation of the floor/)
  })

  it('never changed after the insert (a message is append-only), and the partner role never reads it', async () => {
    const roomThread = randomUUID()
    expect(await insert(office(), 'Thread', thread({ id: roomThread, recordType: 'FloorRoom', recordId: rest.floorRoomIds.B1, companyId: A.companyB, siteId: A.siteB1 }))).toBe(1)
    const row = note(roomThread, { floorKind: 'UPDATE' })
    expect(await insert(office(), 'Message', row)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "Message" SET "floorKind" = 'QUESTION' WHERE id = $1::uuid`, row.id))).toMatch(/append-only|permission denied/)
    await expect(admin(`UPDATE "Message" SET "floorKind" = 'QUESTION' WHERE id = $1::uuid`, [row.id])).rejects.toThrow(/append-only/)
    await expect(admin(`UPDATE "Message" SET "floorKind" = NULL WHERE id = $1::uuid`, [row.id])).rejects.toThrow(/append-only/)
    expect(await refusalOf(sql(partner(), 'SELECT "floorKind" FROM "Message" LIMIT 1'))).toMatch(DENIED)
  })
})

describe('the walls', () => {
  it('the partner role and the floor role read and write none of the three tables', async () => {
    for (const table of ['ChatFloorBridge', 'ChatFloorMember', 'TeamRoom']) {
      for (const scope of [partner(), floor()]) {
        expect(await refusalOf(sql(scope, `SELECT 1 FROM "${table}" LIMIT 1`)), `${scope.audience} ${table}`).toMatch(DENIED)
        expect(await refusalOf(run(scope, `INSERT INTO "${table}" (id) VALUES (NULL)`)), `${scope.audience} ${table}`).toMatch(DENIED)
      }
    }
  })

  it('a portal session never renames a bridge\'s group, never adds or takes out a person of it; a plain group as before', async () => {
    const KEEPS = /the factory keeps who is in a chat with its floor/
    expect(await refusalOf(run(partner(), `UPDATE "ChatGroup" SET name = 'Made-up rename', version = version + 1 WHERE id = $1::uuid`, fx.groupId))).toMatch(KEEPS)
    expect(await refusalOf(insert(partner(), 'ChatGroupMember', { id: randomUUID(), groupId: fx.groupId, partyId: A.P1, userId: rest.viewerId, addedById: fx.buyerId, addedAt: later() }))).toMatch(KEEPS)
    const [buyerRow] = await admin(`SELECT id::text AS id FROM "ChatGroupMember" WHERE "groupId" = $1::uuid AND "userId" = $2::uuid AND "endedAt" IS NULL`, [fx.groupId, fx.buyerId])
    // Taking out: the partner role has no update grant on members (the API takes out as the tenant's system, after its refusal).
    expect(await refusalOf(run(partner(), `UPDATE "ChatGroupMember" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, buyerRow!.id, fx.buyerId))).toMatch(DENIED)
    // A plain group of P1: the portal still renames it (the old rule).
    expect(await run(partner(), `UPDATE "ChatGroup" SET name = 'Made-up sizes', version = version + 1 WHERE id = $1::uuid`, rest.groupIds.sizes)).toBe(1)
    // The office still changes a bridge (it keeps it).
    expect(await run(office(), `UPDATE "ChatGroup" SET name = 'Made-up floor chat 2', version = version + 1 WHERE id = $1::uuid`, fx.groupId)).toBe(1)
  })
})
