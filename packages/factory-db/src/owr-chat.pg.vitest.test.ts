import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore } from '../seed/_core'
import { seed as seedAndon, type AndonSeed } from '../seed/andon'
import { seed as seedPortalAuth, type PortalAuthSeed } from '../seed/portal-auth'
import { seed as seedPortalFrame } from '../seed/portal-frame'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedOwrChatRest, type OwrChatRestFixture } from './testing/owr-chat-rest'

/**
 * owr-b-1 DB-A a.6 (lane owr- "the order workflow, the rest", BASE schema wave 1; build/briefs/owr-b-1-dba.md; S1's ask of
 * 2026-11-29 23:08): the chat's rules of …_owr_chat_rest_guards on a database built from the migrations and seeded (the CLI seed
 * seed/owr-chat-rest.ts and the fixture testing/owr-chat-rest.ts), through the real login and the scoped client:
 *   - ChatGroup          the design's name, tone and icon; made by an office person or a person of its own customer (a portal
 *                        session: its own people); a portal session renames, re-tones and deletes, never changes the maker or
 *                        the customer; deleted with when and who, once, then frozen; the picture a photo of the group; never
 *                        removed or truncated;
 *   - ChatGroupMember    one open row per group and person; never a person of another customer; the group's own party (the
 *                        reference); ended once; nobody added to a deleted group; never removed;
 *   - ChatMention        the message's own party; an internal note names office people only; never another customer's person;
 *                        a portal session names people only in its own customer's messages; append-only;
 *   - MessageErasure     a customer deletes for everyone only its own messages, the office any; the message's own party;
 *                        once; append-only;
 *   - MessageHide        an office person's hide has no party, a portal person's its own; a portal person hides only a message
 *                        shared with it; append-only;
 *   - OrderPortalPerson  an order of its own customer, a person of that customer; one open row per order and person; a portal
 *                        session ends its row once and changes nothing else; never removed;
 *   - FloorRoom          one per site; never changed or removed;
 *   - Thread             a group's conversation is of the group's customer and company, on no site; a floor room's on its site,
 *                        never a customer's;
 *   - Message            about a basket ('Bundle'): an office message of the basket's own work order thread;
 *   - the walls          brand B never reads brand A's groups, members, mentions, erasures, hides, order people or file asks;
 *                        the floor reads no chat table but its own site's floor room; a hide is the hider's alone.
 * The refusals are check_violation (23514; a frozen row's restrict_violation), a key's unique_violation, a reference's foreign key
 * violation, a grant's "permission denied", a wall's "row-level security". Every name is made up.
 */

const NS = 'owr-b1-chat'
const DENIED = /permission denied/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const FOREIGN = /foreign key|_fkey/i
const APPEND_ONLY = (table: string): RegExp => new RegExp(`append-only: (UPDATE|DELETE|TRUNCATE) on "${table}" is refused`)

let db: MigratedDatabase
let factory: FactoryDatabase
let fx: OwrChatRestFixture
let portal: PortalAuthSeed
let andon: AndonSeed

const key = (name: string): string => seedUuid(NS, name)
const A = {
  P1: key('party:P1'),
  P3: key('party:P3'),
  companyA: key('company:A'),
  companyB: key('company:B'),
  siteA1: key('site:A1'),
  siteB1: key('site:B1'),
  quoteThread: key('threads:quote:Q1'),
  quoteNote: key('threads:message:quote-note'),
  quoteOut: key('threads:message:quote-out'),
  quoteIn: key('threads:message:quote-in'),
  companyThread: key('threads:company:A'),
  memberId: key('user:member'),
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

let clock = Date.parse('2026-11-20T09:00:00.000Z')
/** A later instant each time, so every new message is written after the seeded ones. */
const later = (): string => new Date((clock += 60_000)).toISOString()

/** A group of P1 (every NOT NULL column named). */
const group = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  partyId: A.P1,
  name: 'Seed group',
  tone: 'blue',
  icon: 'users',
  createdById: fx.ownerId,
  ...extra,
})
/** An office internal note on the quote thread. */
const note = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  threadId: A.quoteThread,
  direction: 'INTERNAL_NOTE',
  audience: 'OFFICE',
  channel: 'APP',
  authorKind: 'USER',
  authorId: fx.ownerId,
  authorName: 'Seed Office User',
  bodyText: 'Seed note.',
  at: later(),
  ...extra,
})
/** The office's message to P1 on the quote thread (a mail, not held). */
const sent = (extra: Record<string, unknown> = {}): Record<string, unknown> => {
  const id = randomUUID()
  return {
    id,
    threadId: A.quoteThread,
    partyId: A.P1,
    direction: 'OUTBOUND',
    audience: 'PARTNER',
    channel: 'EMAIL',
    authorKind: 'USER',
    authorId: fx.ownerId,
    authorName: 'Seed Office User',
    bodyText: 'Seed mail: the sizes are confirmed.',
    emailMessageId: `<${id}@owr-b1.example.com>`,
    at: later(),
    ...extra,
  }
}
/** P1's own post on the quote thread (a portal session writes it). */
const post = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  threadId: A.quoteThread,
  partyId: A.P1,
  direction: 'INBOUND',
  audience: 'PARTNER',
  channel: 'PORTAL',
  authorKind: 'PARTY',
  authorName: 'Seed Portal Buyer',
  bodyText: 'Seed post: please check the sleeve length.',
  at: later(),
  ...extra,
})
/** A thread of a record, with an unguessable-looking reply token. */
const thread = (extra: Record<string, unknown>): Record<string, unknown> => ({
  id: randomUUID(),
  replyToken: `owrb${randomUUID().replace(/-/g, '').slice(0, 26)}`,
  ...extra,
})

beforeAll(async () => {
  db = await migratedDatabase('owrb1chat')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  // owr-s1-15: the tenant, its companies and sites first — the parties seed (via portal-auth) names company A (Party_tenantId_companyId_fkey).
  await seedCore({ db: factory, namespace: NS })
  portal = await seedPortalAuth({ db: factory, namespace: NS })
  await seedPortalFrame({ db: factory, namespace: NS })
  andon = await seedAndon({ db: factory, namespace: NS })
  fx = await seedOwrChatRest({ db: factory, namespace: NS })
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('ChatGroup: a group of one customer (owr-b-1 a.1)', () => {
  it('has a name of 1 to 60, trimmed, and a tone and an icon of the design\'s lists', async () => {
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ name: '' })))).toMatch(/name of 1 to 60 characters/)
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ name: ' Sizes' })))).toMatch(/name of 1 to 60 characters/)
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ name: 'x'.repeat(61) })))).toMatch(/name of 1 to 60 characters/)
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ tone: 'green' })))).toMatch(/tone of group/)
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ icon: 'star' })))).toMatch(/icon of group/)
    for (const tone of ['blue', 'emerald', 'orange', 'pink', 'violet', 'cyan', 'yellow', 'red']) expect(await insert(office(), 'ChatGroup', group({ tone }))).toBe(1)
    for (const icon of ['users', 'msg', 'layers', 'image', 'package', 'flag', 'tag', 'factory']) expect(await insert(office(), 'ChatGroup', group({ icon }))).toBe(1)
  })

  it('is made by an office person or an active person of its own customer; a portal session only as its own people', async () => {
    const MAKER = /made by an active office person or an active person of its own customer/
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ createdById: portal.userIds.p2Orders })))).toMatch(MAKER)
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ createdById: fx.viewerId })))).toMatch(MAKER) // invited, not active
    expect(await refusalOf(insert(partner(), 'ChatGroup', group({ createdById: fx.ownerId })))).toMatch(MAKER)
    expect(await insert(partner(), 'ChatGroup', group({ createdById: fx.buyerId }))).toBe(1)
    expect(await insert(office(), 'ChatGroup', group({ createdById: fx.buyerId }))).toBe(1)
    // A new group is not deleted, at version 1.
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ version: 2 })))).toMatch(/not deleted, at version 1/)
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ deletedAt: later(), deletedById: fx.ownerId })))).toMatch(/not deleted, at version 1/)
  })

  // owr-s1-15: the guard asked "Company" as the inserting role, which a portal login may not read (42501 in isolation.pg); it now
  // asks factory_chat_company_in_tenant (SECURITY DEFINER, yes or no only, the session's tenant). The rule is unchanged.
  it('a portal session makes its group in a company of its own tenant; an unknown or another tenant\'s company is refused', async () => {
    const OTHER = /belongs to a company of the tenant, or to none/
    const [party] = await admin(`SELECT "companyId"::text AS company FROM "Party" WHERE id = $1::uuid`, [A.P1])
    expect(party?.company ?? null).toBeNull() // P1 has no company of its own, so the guard asks the helper
    expect(await insert(partner(), 'ChatGroup', group({ createdById: fx.buyerId, companyId: A.companyA }))).toBe(1)
    expect(await insert(partner(), 'ChatGroup', group({ createdById: fx.buyerId, companyId: null }))).toBe(1)
    expect(await refusalOf(insert(partner(), 'ChatGroup', group({ createdById: fx.buyerId, companyId: randomUUID() })))).toMatch(OTHER)
    const [foreign] = await admin(`SELECT id::text AS id FROM "Company" WHERE "tenantId" <> $1::uuid LIMIT 1`, [fx.tenantId])
    if (foreign) expect(await refusalOf(insert(partner(), 'ChatGroup', group({ createdById: fx.buyerId, companyId: foreign.id })))).toMatch(OTHER)
    // The helper answers only yes or no, and never about another tenant than the session's.
    expect(await sql(partner(), `SELECT "factory_chat_company_in_tenant"($1::uuid, $2::uuid) AS yes`, fx.tenantId, A.companyA)).toEqual([{ yes: true }])
    expect(await sql(partner(), `SELECT "factory_chat_company_in_tenant"($1::uuid, $2::uuid) AS yes`, randomUUID(), A.companyA)).toEqual([{ yes: false }])
    expect(await refusalOf(sql(partner(), `SELECT count(*) FROM "Company"`))).toMatch(DENIED) // the portal login still reads no Company
  })

  it('a portal session renames, re-tones and deletes its group; it never changes the maker or the customer; a deleted group is frozen', async () => {
    const id = randomUUID()
    expect(await insert(partner(), 'ChatGroup', group({ id, createdById: fx.buyerId }))).toBe(1)
    expect(await run(partner(), `UPDATE "ChatGroup" SET name = 'Sleeves', tone = 'pink', icon = 'flag', version = version + 1 WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(partner(), `UPDATE "ChatGroup" SET "createdById" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId))).toMatch(/never change/)
    expect(await refusalOf(run(partner(), `UPDATE "ChatGroup" SET version = version + 2 WHERE id = $1::uuid`, id))).toMatch(/goes up by one/)
    expect(await refusalOf(run(office(), `UPDATE "ChatGroup" SET "deletedAt" = now() WHERE id = $1::uuid`, id))).toMatch(/both or neither/)
    expect(await refusalOf(run(partner(), `UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId))).toMatch(/deleted by an active office person or an active person of its own customer/)
    expect(await run(partner(), `UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, id, fx.buyerId)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "ChatGroup" SET name = 'Back again' WHERE id = $1::uuid`, id))).toMatch(/is deleted; it changes no more/)
    expect(await refusalOf(run(office(), `UPDATE "ChatGroup" SET "deletedAt" = NULL, "deletedById" = NULL WHERE id = $1::uuid`, id))).toMatch(/is deleted; it changes no more/)
    // An UPDATE that changes nothing passes.
    expect(await run(office(), `UPDATE "ChatGroup" SET name = name WHERE id = $1::uuid`, id)).toBe(1)
  })

  it('takes as its picture only an available photo of the group shared with its customer', async () => {
    // Any seeded file of the tenant is no photo of a new group.
    const [file] = await admin(`SELECT id::text AS id FROM "StoredFile" WHERE "tenantId" = $1::uuid ORDER BY id LIMIT 1`, [fx.tenantId])
    expect(file, 'a seeded file of the tenant').toBeDefined()
    expect(await refusalOf(insert(office(), 'ChatGroup', group({ photoFileId: file!.id })))).toMatch(/picture of group/)
  })

  it('is never removed or truncated, by any login', async () => {
    expect(await refusalOf(run(office(), `DELETE FROM "ChatGroup" WHERE id = $1::uuid`, fx.groupIds.sizes))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`DELETE FROM "ChatGroup" WHERE id = $1::uuid`, [fx.groupIds.sizes]))).toMatch(/deleted with a mark/)
    expect(await refusalOf(db.admin.query('TRUNCATE "ChatGroup" CASCADE'))).toMatch(/TRUNCATE on "(ChatGroup|ChatGroupMember)" is refused/)
  })
})

describe('ChatGroupMember: a person in a group (owr-b-1 a.1)', () => {
  const member = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: randomUUID(),
    groupId: fx.groupIds.logos,
    partyId: A.P1,
    userId: A.memberId,
    addedById: fx.ownerId,
    ...extra,
  })

  it('one open row per group and person; a person of another customer is never added', async () => {
    expect(await refusalOf(insert(office(), 'ChatGroupMember', member({ groupId: fx.groupIds.sizes, userId: fx.buyerId })))).toMatch(UNIQUE)
    expect(await refusalOf(insert(office(), 'ChatGroupMember', member({ userId: portal.userIds.p2Orders })))).toMatch(/office people or people of its own customer/)
    expect(await refusalOf(insert(partner(), 'ChatGroupMember', member({ userId: fx.viewerId, addedById: fx.ownerId })))).toMatch(/added to a group by an active office person or an active person of its own customer/)
    expect(await insert(partner(), 'ChatGroupMember', member({ userId: fx.viewerId, addedById: fx.buyerId }))).toBe(1)
  })

  it('names the group\'s own party (the reference), and is added in, never ended at once', async () => {
    expect(await refusalOf(insert(office(), 'ChatGroupMember', member({ partyId: A.P3 })))).toMatch(FOREIGN)
    expect(await refusalOf(insert(office(), 'ChatGroupMember', member({ endedAt: later(), endedById: fx.ownerId })))).toMatch(/is in it \(not ended\)/)
  })

  it('is ended once, with when and who; then it never changes; a portal session ends none; nobody removes one', async () => {
    const id = randomUUID()
    expect(await insert(office(), 'ChatGroupMember', member({ id }))).toBe(1)
    expect(await refusalOf(run(partner(), `UPDATE "ChatGroupMember" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, id, fx.buyerId))).toMatch(DENIED)
    expect(await refusalOf(run(office(), `UPDATE "ChatGroupMember" SET "endedAt" = now() WHERE id = $1::uuid`, id))).toMatch(/ended with when and who/)
    expect(await refusalOf(run(office(), `UPDATE "ChatGroupMember" SET "userId" = $2::uuid WHERE id = $1::uuid`, id, fx.buyerId))).toMatch(/never change/)
    expect(await run(office(), `UPDATE "ChatGroupMember" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "ChatGroupMember" SET "endedAt" = now() + interval '1 minute' WHERE id = $1::uuid`, id))).toMatch(/is ended; it never changes/)
    // Ended, the person may be added again (one OPEN row per group and person).
    expect(await insert(office(), 'ChatGroupMember', member())).toBe(1)
    expect(await refusalOf(db.admin.query(`DELETE FROM "ChatGroupMember" WHERE id = $1::uuid`, [id]))).toMatch(/never by removing it/)
  })

  it('nobody is added to a deleted group', async () => {
    const groupId = randomUUID()
    expect(await insert(office(), 'ChatGroup', group({ id: groupId }))).toBe(1)
    expect(await run(office(), `UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2::uuid WHERE id = $1::uuid`, groupId, fx.ownerId)).toBe(1)
    expect(await refusalOf(insert(office(), 'ChatGroupMember', member({ groupId })))).toMatch(/deleted; nobody is added/)
  })
})

describe('ChatMention: a person named in a message (owr-b-1 a.1)', () => {
  const mention = (extra: Record<string, unknown>): Record<string, unknown> => ({ id: randomUUID(), threadId: A.quoteThread, userId: A.memberId, ...extra })

  it('carries the message\'s own party exactly when the message is shared', async () => {
    const message = sent()
    expect(await insert(office(), 'Message', message)).toBe(1)
    expect(await refusalOf(insert(office(), 'ChatMention', mention({ messageId: message.id })))).toMatch(/customer exactly when the message is shared/)
    expect(await refusalOf(insert(office(), 'ChatMention', mention({ messageId: A.quoteNote, partyId: A.P1 })))).toMatch(/customer exactly when the message is shared/)
    expect(await insert(office(), 'ChatMention', mention({ messageId: message.id, partyId: A.P1 }))).toBe(1)
    expect(await refusalOf(insert(office(), 'ChatMention', mention({ messageId: message.id, partyId: A.P1 })))).toMatch(UNIQUE)
  })

  it('an internal note names office people only; a shared message never a person of another customer', async () => {
    const PERSON = /names an office person, or a person of the message's own customer/
    expect(await refusalOf(insert(office(), 'ChatMention', mention({ messageId: A.quoteNote, userId: fx.buyerId })))).toMatch(PERSON)
    expect(await insert(office(), 'ChatMention', mention({ messageId: A.quoteNote, userId: A.memberId }))).toBe(1)
    expect(await refusalOf(insert(office(), 'ChatMention', mention({ messageId: A.quoteOut, partyId: A.P1, userId: portal.userIds.p2Orders })))).toMatch(PERSON)
  })

  it('names a message of its own thread (the guard speaks first; the reference holds it too)', async () => {
    // owr-s1-15: a person not yet named in that note (the seed names the member there), so the key lets the guard speak.
    expect(await refusalOf(insert(office(), 'ChatMention', mention({ threadId: A.companyThread, messageId: A.quoteNote, userId: fx.ownerId })))).toMatch(/in a message of its own conversation/)
  })

  it('a portal session names people only in its own customer\'s messages', async () => {
    expect(await refusalOf(insert(partner(), 'ChatMention', mention({ messageId: A.quoteOut, partyId: A.P1, userId: fx.viewerId })))).toMatch(/only in its own customer's messages/)
    const mine = post()
    expect(await insert(partner(), 'Message', mine)).toBe(1)
    expect(await insert(partner(), 'ChatMention', mention({ messageId: mine.id, partyId: A.P1, userId: fx.ownerId }))).toBe(1)
  })

  it('is append-only, for every login', async () => {
    expect(await refusalOf(run(office(), `UPDATE "ChatMention" SET "userId" = "userId" WHERE id = $1::uuid`, fx.mentionId))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`UPDATE "ChatMention" SET "createdAt" = now() WHERE id = $1::uuid`, [fx.mentionId]))).toMatch(APPEND_ONLY('ChatMention'))
    expect(await refusalOf(db.admin.query(`DELETE FROM "ChatMention" WHERE id = $1::uuid`, [fx.mentionId]))).toMatch(APPEND_ONLY('ChatMention'))
    expect(await refusalOf(db.admin.query('TRUNCATE "ChatMention"'))).toMatch(APPEND_ONLY('ChatMention'))
  })
})

describe('MessageErasure: delete for everyone (owr-b-1 a.1; D1 a)', () => {
  const erasure = (extra: Record<string, unknown>): Record<string, unknown> => ({ id: randomUUID(), threadId: A.quoteThread, byId: fx.ownerId, ...extra })

  it('a customer deletes for everyone only its own messages; the office any; once each', async () => {
    const ours = sent()
    const theirs = post()
    expect(await insert(office(), 'Message', ours)).toBe(1)
    expect(await insert(partner(), 'Message', theirs)).toBe(1)
    expect(await refusalOf(insert(partner(), 'MessageErasure', erasure({ messageId: ours.id, partyId: A.P1, byId: fx.buyerId })))).toMatch(/only its own messages/)
    expect(await refusalOf(insert(office(), 'MessageErasure', erasure({ messageId: ours.id, partyId: A.P1, byId: fx.buyerId })))).toMatch(/only its own messages/)
    expect(await refusalOf(insert(partner(), 'MessageErasure', erasure({ messageId: theirs.id, partyId: A.P1, byId: fx.ownerId })))).toMatch(/deleted for everyone by an active office person or an active person of its own customer/)
    expect(await insert(partner(), 'MessageErasure', erasure({ messageId: theirs.id, partyId: A.P1, byId: fx.buyerId }))).toBe(1)
    expect(await insert(office(), 'MessageErasure', erasure({ messageId: ours.id, partyId: A.P1 }))).toBe(1)
    expect(await refusalOf(insert(office(), 'MessageErasure', erasure({ messageId: ours.id, partyId: A.P1 })))).toMatch(UNIQUE)
  })

  it('carries the message\'s own party exactly when it is shared; never a person of another customer', async () => {
    const ours = sent()
    expect(await insert(office(), 'Message', ours)).toBe(1)
    expect(await refusalOf(insert(office(), 'MessageErasure', erasure({ messageId: ours.id })))).toMatch(/customer exactly when the message is shared/)
    expect(await refusalOf(insert(office(), 'MessageErasure', erasure({ messageId: ours.id, partyId: A.P1, byId: portal.userIds.p2Orders })))).toMatch(/active office person or an active person of its own customer/)
    const internal = note()
    expect(await insert(office(), 'Message', internal)).toBe(1)
    expect(await insert(office(), 'MessageErasure', erasure({ messageId: internal.id }))).toBe(1)
  })

  it('is append-only, for every login', async () => {
    expect(await refusalOf(db.admin.query(`UPDATE "MessageErasure" SET at = now() WHERE id = $1::uuid`, [fx.ids.erasure]))).toMatch(APPEND_ONLY('MessageErasure'))
    expect(await refusalOf(db.admin.query(`DELETE FROM "MessageErasure" WHERE id = $1::uuid`, [fx.ids.erasure]))).toMatch(APPEND_ONLY('MessageErasure'))
    expect(await refusalOf(db.admin.query('TRUNCATE "MessageErasure"'))).toMatch(APPEND_ONLY('MessageErasure'))
    expect(await refusalOf(run(partner(), `DELETE FROM "MessageErasure" WHERE id = $1::uuid`, fx.ids.erasure))).toMatch(DENIED)
  })
})

describe('MessageHide: delete for me (owr-b-1 a.1)', () => {
  const hide = (extra: Record<string, unknown>): Record<string, unknown> => ({ id: randomUUID(), threadId: A.quoteThread, userId: fx.ownerId, ...extra })

  it('an office person\'s hide names no customer, a portal person\'s their own', async () => {
    const SHAPE = /an active office person's \(no customer\) or an active person's of its own customer/
    const ours = sent()
    expect(await insert(office(), 'Message', ours)).toBe(1)
    expect(await refusalOf(insert(office(), 'MessageHide', hide({ messageId: ours.id, partyId: A.P1 })))).toMatch(SHAPE)
    expect(await refusalOf(insert(office(), 'MessageHide', hide({ messageId: ours.id, userId: fx.buyerId })))).toMatch(SHAPE)
    expect(await insert(office(), 'MessageHide', hide({ messageId: ours.id }))).toBe(1)
    expect(await insert(partner(), 'MessageHide', hide({ messageId: ours.id, userId: fx.buyerId, partyId: A.P1 }))).toBe(1)
    expect(await refusalOf(insert(partner(), 'MessageHide', hide({ messageId: ours.id, userId: fx.buyerId, partyId: A.P1 })))).toMatch(UNIQUE)
  })

  it('a portal person hides only a message shared with their customer', async () => {
    expect(await refusalOf(insert(office(), 'MessageHide', hide({ messageId: A.quoteNote, userId: fx.buyerId, partyId: A.P1 })))).toMatch(/hides only a message shared with their customer/)
  })

  it('is append-only, for every login', async () => {
    expect(await refusalOf(db.admin.query(`UPDATE "MessageHide" SET at = now() WHERE id = $1::uuid`, [fx.ids.buyerHide]))).toMatch(APPEND_ONLY('MessageHide'))
    expect(await refusalOf(db.admin.query(`DELETE FROM "MessageHide" WHERE id = $1::uuid`, [fx.ids.buyerHide]))).toMatch(APPEND_ONLY('MessageHide'))
    expect(await refusalOf(db.admin.query('TRUNCATE "MessageHide"'))).toMatch(APPEND_ONLY('MessageHide'))
  })
})

describe('OrderPortalPerson: the portal people of an order (owr-b-1 a.1)', () => {
  const person = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: randomUUID(),
    recordType: 'SalesOrder',
    recordId: fx.salesOrderId,
    partyId: A.P1,
    userId: fx.viewerId,
    addedById: fx.buyerId,
    ...extra,
  })

  it('is on an order of its own customer: a SalesOrder or a PortalOrderRequest', async () => {
    expect(await refusalOf(insert(office(), 'OrderPortalPerson', person({ recordType: 'Quote' })))).toMatch(/SalesOrder or a PortalOrderRequest/)
    expect(await refusalOf(insert(office(), 'OrderPortalPerson', person({ partyId: A.P3 })))).toMatch(/order of their own customer/)
    expect(await refusalOf(insert(office(), 'OrderPortalPerson', person({ recordId: randomUUID() })))).toMatch(/order of their own customer/)
  })

  it('names a person of the order\'s customer, added by an office person or one of the customer\'s own people', async () => {
    expect(await refusalOf(insert(office(), 'OrderPortalPerson', person({ userId: fx.ownerId })))).toMatch(/people of its own customer/)
    expect(await refusalOf(insert(office(), 'OrderPortalPerson', person({ userId: portal.userIds.p2Orders })))).toMatch(/people of its own customer/)
    expect(await refusalOf(insert(partner(), 'OrderPortalPerson', person({ addedById: fx.ownerId })))).toMatch(/added to an order by an active office person or an active person of its own customer/)
  })

  it('one open row per order and person; a portal session ends its row once and changes nothing else; nobody removes one', async () => {
    expect(await refusalOf(insert(office(), 'OrderPortalPerson', person({ userId: fx.buyerId })))).toMatch(UNIQUE)
    const id = randomUUID()
    expect(await insert(partner(), 'OrderPortalPerson', person({ id }))).toBe(1)
    expect(await refusalOf(insert(partner(), 'OrderPortalPerson', person()))).toMatch(UNIQUE)
    // owr-s1-15: a person with no open row on this order (the buyer has one: the one-open key would speak before the guard).
    expect(await refusalOf(run(partner(), `UPDATE "OrderPortalPerson" SET "userId" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId))).toMatch(/never change/)
    expect(await refusalOf(run(partner(), `UPDATE "OrderPortalPerson" SET "endedAt" = now() WHERE id = $1::uuid`, id))).toMatch(/ended with when and who/)
    expect(await refusalOf(run(partner(), `UPDATE "OrderPortalPerson" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId))).toMatch(/taken out of an order by an active office person or an active person of its own customer/)
    expect(await run(partner(), `UPDATE "OrderPortalPerson" SET "endedAt" = now(), "endedById" = $2::uuid WHERE id = $1::uuid`, id, fx.buyerId)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "OrderPortalPerson" SET "endedAt" = now() + interval '1 minute' WHERE id = $1::uuid`, id))).toMatch(/is ended; it never changes/)
    expect(await refusalOf(run(partner(), `DELETE FROM "OrderPortalPerson" WHERE id = $1::uuid`, id))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`DELETE FROM "OrderPortalPerson" WHERE id = $1::uuid`, [id]))).toMatch(/never by removing it/)
  })
})

describe('FloorRoom: "Floor · everybody" of a site (owr-b-1 a.2)', () => {
  it('one per site; never changed or removed, by any login; the floor reads its own site\'s room only', async () => {
    expect(await refusalOf(insert(office(), 'FloorRoom', { id: randomUUID(), companyId: A.companyA, siteId: A.siteA1 }))).toMatch(UNIQUE)
    expect(await refusalOf(insert(office(), 'FloorRoom', { id: randomUUID(), companyId: A.companyA, siteId: randomUUID() }))).toMatch(FOREIGN)
    const room = fx.floorRoomIds.A1 as string
    expect(await refusalOf(run(office(), `UPDATE "FloorRoom" SET "createdAt" = now() WHERE id = $1::uuid`, room))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`UPDATE "FloorRoom" SET "createdAt" = now() WHERE id = $1::uuid`, [room]))).toMatch(/never changed or removed/)
    expect(await refusalOf(db.admin.query(`DELETE FROM "FloorRoom" WHERE id = $1::uuid`, [room]))).toMatch(/never changed or removed/)
    expect(await refusalOf(db.admin.query('TRUNCATE "FloorRoom"'))).toMatch(/TRUNCATE on "FloorRoom" is refused/)
    const seen = await sql(floor(), `SELECT id::text AS id, "siteId"::text AS site FROM "FloorRoom"`)
    expect(seen).toEqual([{ id: room, site: A.siteA1 }])
    expect(await refusalOf(insert(floor(), 'FloorRoom', { id: randomUUID(), companyId: A.companyA, siteId: A.siteA1 }))).toMatch(DENIED)
  })
})

describe('Thread: the conversation of a group and of a floor room (owr-b-1 a.5, the thread guard)', () => {
  it('a group\'s conversation is of the group\'s customer and company, on no site', async () => {
    const GROUP = /conversation of a chat group \(thread .*\) is of the group's customer and company, on no site/
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'ChatGroup', recordId: randomUUID(), partyId: A.P1 })))).toMatch(/conversation of a chat group of the tenant/)
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'ChatGroup', recordId: fx.groupIds.sizes, partyId: A.P3 })))).toMatch(GROUP)
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'ChatGroup', recordId: fx.groupIds.sizes })))).toMatch(GROUP)
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'ChatGroup', recordId: fx.groupIds.sizes, partyId: A.P1, companyId: A.companyA, siteId: A.siteA1 })))).toMatch(GROUP)
    expect(await insert(office(), 'Thread', thread({ recordType: 'ChatGroup', recordId: fx.groupIds.sizes, partyId: A.P1 }))).toBe(1)
  })

  it('a floor room\'s conversation is on the room\'s site and company, never a customer\'s', async () => {
    const ROOM = /conversation of a floor room \(thread .*\) is on the room's site and company, never a customer's/
    const room = fx.floorRoomIds.A1 as string
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'FloorRoom', recordId: randomUUID(), companyId: A.companyA, siteId: A.siteA1 })))).toMatch(/conversation of a floor room of the tenant/)
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'FloorRoom', recordId: room, companyId: A.companyA, siteId: A.siteA1, partyId: A.P1 })))).toMatch(ROOM)
    expect(await refusalOf(insert(office(), 'Thread', thread({ recordType: 'FloorRoom', recordId: room, companyId: A.companyB, siteId: A.siteB1 })))).toMatch(ROOM)
    expect(await insert(office(), 'Thread', thread({ recordType: 'FloorRoom', recordId: room, companyId: A.companyA, siteId: A.siteA1 }))).toBe(1)
  })
})

describe('Message about a basket: the floor chat of one basket (owr-b-1 a.5; S5, the base lead\'s correction)', () => {
  it('is an office message of the basket\'s own work order thread; every earlier kind keeps its rule', async () => {
    const BASKET = /about a basket of its own work order/
    const production = andon.production
    const [wo1] = await admin(`SELECT "siteId"::text AS site, "companyId"::text AS company FROM "WorkOrder" WHERE id = $1::uuid`, [production.workOrderId])
    const [wo2] = await admin(`SELECT "siteId"::text AS site, "companyId"::text AS company FROM "WorkOrder" WHERE id = $1::uuid`, [production.draftWorkOrderId])
    const t1 = thread({ recordType: 'WorkOrder', recordId: production.workOrderId, companyId: wo1!.company, siteId: wo1!.site })
    const t2 = thread({ recordType: 'WorkOrder', recordId: production.draftWorkOrderId, companyId: wo2!.company, siteId: wo2!.site })
    expect(await insert(office(), 'Thread', t1)).toBe(1)
    expect(await insert(office(), 'Thread', t2)).toBe(1)
    const [bundle] = production.bundleIds
    expect(await insert(office(), 'Message', note({ threadId: t1.id, forFloor: true, aboutKind: 'Bundle', aboutId: bundle }))).toBe(1)
    expect(await refusalOf(insert(office(), 'Message', note({ threadId: t2.id, aboutKind: 'Bundle', aboutId: bundle })))).toMatch(BASKET)
    expect(await refusalOf(insert(office(), 'Message', note({ aboutKind: 'Bundle', aboutId: bundle })))).toMatch(BASKET)
    expect(await refusalOf(insert(office(), 'Message', sent({ aboutKind: 'Bundle', aboutId: bundle })))).toMatch(/never about a basket \(office only\)/)
    expect(await refusalOf(insert(office(), 'Message', note({ threadId: t1.id, aboutKind: 'Bundle' })))).toMatch(/by kind and id, both or neither/)
    expect(await refusalOf(insert(office(), 'Message', note({ threadId: t1.id, aboutKind: 'Crate', aboutId: bundle })))).toMatch(/by kind and id, both or neither/)
    // An earlier kind on a work order's thread is still refused (a part of an order: a sales order's thread only).
    expect(await refusalOf(insert(office(), 'Message', note({ threadId: t1.id, aboutKind: 'WorkOrder', aboutId: production.workOrderId })))).toMatch(/a part of its own order/)
  })
})

describe('the walls (owr-b-1 a.6)', () => {
  const PARTY_TABLES = ['ChatGroup', 'ChatGroupMember', 'ChatMention', 'MessageErasure', 'MessageHide', 'OrderPortalPerson', 'CustomerFileAsk'] as const

  it.each([...PARTY_TABLES])('%s: brand B never reads brand A\'s rows; brand A reads its own', async (table) => {
    const own = await sql(partner(), `SELECT id::text AS id, "partyId"::text AS party FROM "${table}"`)
    expect(own.length).toBeGreaterThan(0)
    expect(own.every((row) => row.party === A.P1)).toBe(true)
    const other = await sql(partner(A.P3, randomUUID()), `SELECT id::text AS id FROM "${table}"`)
    expect(other).toEqual([])
    // Rows of brand A exist in the tenant: the wall holds by data, not by an empty table.
    const [{ n }] = (await admin(`SELECT count(*)::int AS n FROM "${table}" WHERE "tenantId" = $1::uuid AND "partyId" = $2::uuid`, [fx.tenantId, A.P1])) as [{ n: number }]
    expect(n).toBeGreaterThan(0)
  })

  it.each([...PARTY_TABLES])('%s: the floor reads none of it', async (table) => {
    expect(await refusalOf(sql(floor(), `SELECT id FROM "${table}" LIMIT 1`))).toMatch(DENIED)
  })

  it('a hide is the hider\'s alone: the office person\'s hide never reaches the portal; brand B reads no hide of brand A', async () => {
    const seen = await sql(partner(), `SELECT id::text AS id FROM "MessageHide"`)
    expect(seen.map((row) => row.id)).toContain(fx.ids.buyerHide)
    expect(seen.map((row) => row.id)).not.toContain(fx.ids.ownerHide)
    expect(await sql(partner(A.P3, randomUUID()), `SELECT id FROM "MessageHide"`)).toEqual([])
    expect(await refusalOf(sql(floor(), `SELECT id FROM "MessageHide" LIMIT 1`))).toMatch(DENIED)
  })
})
