import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor, command } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { ensureThread, writeMessage } from '../threads'
import { officeChatCount, officeConversations } from './conversations'
import { officeChatPeople } from './people'
// owr-s1-2: every s2 write, driven by customer B and by an office person limited to B.
import { readThread } from '../threads'
import { deleteOfficeMessage } from './deletions'
import { changeOfficeGroup, createOfficeGroup, deleteOfficeGroup, officePickList } from './groups'
import { officeAddPerson, officeTakeOutPerson } from './people-write'

/**
 * owr-s1-1 step 5 — THE WALLS of every owr-s1-1 read (S1 THE CHAT; _owr-s1-common "The walls"; the wall-party.pg way: every answer
 * of the people who must not see a customer is SCANNED for that customer's names, numbers, subjects, group names and ids). On the
 * local stack: every base seed in one namespace, real portal sign-ins, the partner role's row-level security; the office through the
 * reads themselves (the same functions the routes call). Customer A = the seeds' P1 (orders, requests, drafts, the groups "Sizes and
 * fit" and "Logos 2027"); customer B = the seeds' P3 with a buyer of its own. The readers:
 *
 *   portal   A's buyer · A's Viewer (no portal.chatGroups.manage, no drafts) · B's buyer
 *   office   the owner (every right) · sales limited to customer B · a Factory designer (orders.view.own) on ONE order · an
 *            administrator with neither order right
 *
 * The reads: GET /chat/conversations (every tab), /chat/count, /chat/threads/:type/:id/people · GET /portal/chat/conversations (every
 * tab), /portal/chat/count, /portal/chat/threads/:type/:id/people, and the group's portal thread. No `amount` key anywhere in /chat/*;
 * a list read writes no read row. Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/chat-walls`.
 */

let h: Harness
let world: PartnerWorld
let buyerA: Browser
let viewerA: Browser
let buyerB: Browser
const NS = 'owr-s1-walls'
const TABS = ['ALL', 'UNREAD', 'ORDERS', 'GROUPS'] as const

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view']
const PEOPLE = { salesOfB: newId(), designer: newId(), admin: newId() }
let OFFICE: Record<string, () => ReturnType<typeof callerFor>> = {}

/** Every answer of a reader, as text, for the scan. */
const answers: Record<string, string[]> = {}
const keep = (who: string, body: unknown): void => {
  ;(answers[who] ??= []).push(JSON.stringify(body))
}

const A = { p1: '', so1: '', so2: '', so3: '', rq1: '', drafts: [] as string[], sizes: '', logos: '', subjects: [] as string[], numbers: [] as string[] }
let markersOfA: string[] = []

async function officeRead(who: string): Promise<void> {
  const caller = OFFICE[who]!()
  for (const tab of TABS) {
    let cursor: string | undefined
    for (let page = 0; page < 50; page += 1) {
      const answer = await officeConversations(caller, { tab, limit: 50, cursor })
      keep(who, answer)
      if (!answer.nextCursor) break
      cursor = answer.nextCursor
    }
  }
  keep(who, await officeChatCount(caller))
  for (const [type, id] of [['SalesOrder', A.so1], ['SalesOrder', A.so3], ['PortalOrderRequest', A.rq1], ['ChatGroup', A.sizes], ['Party', A.p1]] as const) {
    try {
      keep(who, await officeChatPeople(caller, { type, id }))
    } catch (error) {
      keep(who, { refused: (error as Error).message })
    }
  }
}

async function portalRead(who: string, browser: Browser): Promise<void> {
  for (const tab of TABS) {
    let cursor: string | null = null
    for (let page = 0; page < 50; page += 1) {
      const answer = await browser.get(`/portal/chat/conversations?tab=${tab}&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect(answer.status, JSON.stringify(answer.body)).toBe(200)
      keep(who, answer.body)
      cursor = answer.body.nextCursor
      if (!cursor) break
    }
  }
  keep(who, (await browser.get('/portal/chat/count')).body)
  for (const [type, id] of [['SalesOrder', A.so1], ['ChatGroup', A.sizes], ['ChatGroup', A.logos], ['Party', A.p1]] as const) {
    keep(who, (await browser.get(`/portal/chat/threads/${type}/${id}/people`)).body)
  }
  keep(who, (await browser.get(`/portal/threads/ChatGroup/${A.sizes}`)).body)
}

beforeAll(async () => {
  h = await startHarness('owr_s1_chat_walls')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  const p3 = seedUuid(NS, 'party:P3')
  A.p1 = world.p1
  const idOf = async (table: string, number: string) => (await admin<{ id: string }>(`SELECT id FROM "${table}" WHERE "tenantId" = $1 AND number = $2`, [world.tenantId, number]))[0]!.id
  A.so1 = await idOf('SalesOrder', 'SEED-SO-0001')
  A.so2 = await idOf('SalesOrder', 'SEED-SO-0002')
  A.so3 = await idOf('SalesOrder', 'SEED-SO-0003')
  A.rq1 = await idOf('PortalOrderRequest', 'SEED-RQ-0001')
  A.drafts = (await admin<{ id: string }>(`SELECT id FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "partyId" = $2 AND status = 'DRAFT'`, [world.tenantId, world.p1])).map((row) => row.id)
  A.sizes = (await admin<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Sizes and fit'`, [world.tenantId]))[0]!.id
  A.logos = (await admin<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Logos 2027'`, [world.tenantId]))[0]!.id
  A.subjects = (await admin<{ subject: string }>(`SELECT subject FROM "PortalOrderRequest" WHERE "tenantId" = $1 AND "partyId" = $2 AND subject IS NOT NULL`, [world.tenantId, world.p1])).map((row) => row.subject)
  A.numbers = (await admin<{ number: string }>(`SELECT number FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2`, [world.tenantId, world.p1])).map((row) => row.number)
  const aNames = (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "User" WHERE "tenantId" = $1 AND "partyId" = $2`, [world.tenantId, world.p1])).map((row) => row.name)
  const p1Name = (await admin<{ legalName: string; tradeName: string | null }>(`SELECT "legalName", "tradeName" FROM "Party" WHERE id = $1`, [world.p1]))[0]!
  markersOfA = [A.p1, A.so1, A.so2, A.so3, A.rq1, A.sizes, A.logos, ...A.drafts, ...A.subjects, ...A.numbers, ...aNames, p1Name.legalName, ...(p1Name.tradeName ? [p1Name.tradeName] : []), 'Sizes and fit', 'Logos 2027', 'Made-up walls: A only'].filter((marker) => marker && marker.length >= 4)
  // Messages so every part of the list has rows: a note and a reply on A's order, a note in A's group.
  await command(callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, grants: [], requestId: newId() }), { name: 'test.walls', input: { ns: NS } }, async (tools) => {
    for (const [type, id] of [['SalesOrder', A.so1], ['ChatGroup', A.sizes]] as const) {
      const { thread } = await ensureThread(tools, { type, id }, world.officeId)
      await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up walls: A only, an office note.' })
      await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'PORTAL', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up walls: A only, to the customer.' })
    }
    return null
  })
  await inTenant(h, world, async (client) => {
    for (const [name, userId] of Object.entries(PEOPLE)) await client.user.create({ data: { id: userId, email: `${name}.${NS}@example.com`, displayName: `Made-up ${name}`, status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } })
  })
  // The designer is ON SEED-SO-0002 only.
  await admin(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'CHOSE')`, [newId(), world.tenantId, A.so2, PEOPLE.designer])
  const office = (actorId: string, ...grants: Grant[]) => () => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId, grants, requestId: newId() })
  OFFICE = {
    owner: office(world.officeId, grant([...READER, 'orders.view', 'threads.groups.manage', 'threads.groups.manageOwn'])),
    salesOfB: office(PEOPLE.salesOfB, grant([...READER, 'orders.view', 'threads.groups.manageOwn'], [p3])),
    designer: office(PEOPLE.designer, grant([...READER, 'orders.view.own'])),
    admin: office(PEOPLE.admin, grant(['home.view', 'threads.read', 'files.read'])),
  }
  // Customer B (P3): its portal on and a buyer of its own.
  const personB: Person = { id: newId(), email: `buyer.b.${NS}@example.com`, name: 'Bea Buyer' }
  await admin(
    `WITH turned AS (UPDATE "PortalSettings" SET "portalOn" = true WHERE "tenantId" = $2 AND "partyId" = $1 RETURNING id)
     INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "createdAt", "updatedAt") SELECT $1, $2, $1, true, now(), now() WHERE NOT EXISTS (SELECT 1 FROM turned)`,
    [p3, world.tenantId],
  )
  await inTenant(h, world, async (client) => {
    await client.user.create({ data: { id: personB.id, email: personB.email, displayName: personB.name, status: 'ACTIVE', audience: 'PARTNER', partyId: p3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'customer-buyer' }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: personB.id, roleId: role.id, allCompanies: true, partyIds: [p3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  buyerA = await signIn(h, world, world.people.buyer)
  viewerA = await signIn(h, world, world.people.viewer)
  buyerB = await signIn(h, world, personB)
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the walls of every owr-s1-1 read', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a list read writes no read row; every reader reads', async () => {
    const marks = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ThreadRead" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n
    const before = await marks()
    for (const who of Object.keys(OFFICE)) await officeRead(who)
    await portalRead('buyerA', buyerA)
    await portalRead('viewerA', viewerA)
    await portalRead('buyerB', buyerB)
    expect(await marks()).toBe(before)
  })

  it('BRAND WALL: customer B\'s buyer and sales limited to customer B never meet anything of customer A', () => {
    expect(markersOfA.length).toBeGreaterThan(5)
    for (const who of ['buyerB', 'salesOfB']) {
      const text = answers[who]!.join('\n')
      for (const marker of markersOfA) expect(text, `${who} met ${marker}`).not.toContain(marker)
    }
  })

  it('ORDER WALL: the designer reads only the order it is on; the administrator no order at all', () => {
    const designer = answers.designer!.map((text) => JSON.parse(text) as Json)
    const orderKeys = designer.flatMap((answer) => (answer.rows ?? []) as Json[]).filter((row) => row.kind === 'ORDER').map((row) => row.key.recordId)
    expect(new Set(orderKeys)).toEqual(new Set([A.so2]))
    expect(answers.designer!.join('\n')).not.toContain('SEED-SO-0001')
    const adminRows = answers.admin!.map((text) => JSON.parse(text) as Json).flatMap((answer) => (answer.rows ?? []) as Json[])
    expect(adminRows.filter((row) => row.kind === 'ORDER')).toEqual([])
    expect(answers.admin!.map((text) => JSON.parse(text) as Json).find((answer) => 'capped' in answer)).toMatchObject({ unread: 0, mentions: 0 })
    // Its people reads of A's orders were refused as "Chat not found." (never a 403, never a name).
    expect(answers.admin!.join('\n')).not.toContain('Made-up walls')
  })

  it('GROUP WALL: A\'s Viewer (no portal.chatGroups.manage, in no group) neither lists, counts, opens nor reads the people of a group', () => {
    const text = answers.viewerA!.join('\n')
    for (const marker of [A.sizes, A.logos, 'Sizes and fit', 'Logos 2027']) expect(text).not.toContain(marker)
    for (const draft of A.drafts) expect(text).not.toContain(draft)
    // The designer and the administrator hold no group right and are in no group.
    for (const who of ['designer', 'admin']) expect(answers[who]!.join('\n')).not.toContain('Sizes and fit')
  })

  it('A\'s buyer and the owner read what is theirs (the walls hold no more than they must)', () => {
    expect(answers.buyerA!.join('\n')).toContain('Sizes and fit')
    expect(answers.owner!.join('\n')).toContain('Sizes and fit')
    expect(answers.owner!.join('\n')).toContain('SEED-SO-0001')
  })

  it('THE face rule: on the portal the office writer not given to A is "The factory"; an office note never reaches it', () => {
    const text = answers.buyerA!.join('\n')
    expect(text).not.toContain('Seed Owner')
    expect(text).not.toContain(world.officeId)
    expect(text).not.toContain('an office note')
  })

  it('no `amount` key in any /chat/* answer', () => {
    for (const who of Object.keys(answers)) expect(answers[who]!.join('\n'), who).not.toMatch(/"amount"/)
  })
})

// ── owr-s1-2 step 4 (S1 THE CHAT): THE WALLS of every s2 write — customer B's buyer and an office person limited to customer B drive every
// write on A's group, order and message: each refused as "not found" (404, never 403 or a name), nothing written, every answer scanned for
// A's names and ids. And the lead's contract change: the portal never receives a `u:` key of an office person outside the owner's pool.
describe('owr-s1-2: the walls of every s2 write', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const written = async () => ({
    groups: (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroup" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n,
    members: (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroupMember" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n,
    orderPeople: (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "OrderPortalPerson" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n,
    follows: (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "RecordFollower" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n,
    erasures: (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "MessageErasure" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n,
    hides: (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "MessageHide" WHERE "tenantId" = $1`, [world.tenantId]))[0]!.n,
    sizes: (await admin<{ name: string; version: number; deletedAt: Date | null }>(`SELECT name, version, "deletedAt" FROM "ChatGroup" WHERE id = $1`, [A.sizes]))[0],
  })

  it('customer B\'s buyer: every portal write on A\'s group, order and message → 404, nothing written, no marker of A', async () => {
    const message = (await admin<{ id: string }>(`SELECT m.id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m.audience = 'PARTNER' AND m."eventKey" IS NULL ORDER BY m.at DESC LIMIT 1`, [A.so1]))[0]!.id
    const before = await written()
    const tries = [
      await buyerB.send('PATCH', `/portal/chat/groups/${A.sizes}`, { version: 1, name: 'Made-up taken over' }),
      await buyerB.send('DELETE', `/portal/chat/groups/${A.sizes}?version=1`, undefined),
      await buyerB.send('POST', `/portal/chat/threads/ChatGroup/${A.sizes}/people`, { userId: world.people.buyer.id }),
      await buyerB.send('DELETE', `/portal/chat/threads/ChatGroup/${A.sizes}/people/${world.people.buyer.id}`, undefined),
      await buyerB.send('POST', `/portal/chat/threads/SalesOrder/${A.so1}/people`, { userId: world.people.viewer.id }),
      await buyerB.send('DELETE', `/portal/chat/threads/SalesOrder/${A.so1}/people/${world.people.viewer.id}`, undefined),
      await buyerB.send('POST', `/portal/chat/messages/${message}/delete`, { for: 'EVERYONE' }),
      await buyerB.send('POST', `/portal/chat/messages/${message}/delete`, { for: 'ME' }),
    ]
    for (const answer of tries) {
      expect(answer.status, JSON.stringify(answer.body)).toBe(404)
      for (const marker of markersOfA) expect(JSON.stringify(answer.body), marker).not.toContain(marker)
    }
    // A post into A's group: refused (404; 403 when B's role writes in no conversation at all), never a word of A.
    const post = await buyerB.send('POST', `/portal/threads/ChatGroup/${A.sizes}/messages`, { body: 'Made-up: B writes in A\'s group.' })
    expect([403, 404]).toContain(post.status)
    for (const marker of markersOfA) expect(JSON.stringify(post.body), marker).not.toContain(marker)
    // B's own pick list never lists A's people.
    const picks = await buyerB.get('/portal/chat/pick-list')
    expect(picks.status).toBe(200)
    for (const marker of markersOfA) expect(JSON.stringify(picks.body), marker).not.toContain(marker)
    // B makes a group of its own — never with A's people.
    const refused = await buyerB.send('POST', '/portal/chat/groups', { name: 'Made-up B group', people: [world.people.buyer.id] })
    expect(refused.status).toBe(400)
    expect(await written()).toEqual(before)
  })

  it('an office person limited to customer B: every office write on A\'s group, order, customer and message → not found, nothing written', async () => {
    const message = (await admin<{ id: string }>(`SELECT m.id FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."eventKey" IS NULL ORDER BY m.at DESC LIMIT 1`, [A.so1]))[0]!.id
    const before = await written()
    // Sales limited to B, and the same person with every chat right (the Owner's rights, still limited to B).
    const limited = [OFFICE.salesOfB!(), callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: PEOPLE.salesOfB, grants: [grant([...READER, 'orders.view', 'threads.groups.manage', 'threads.groups.manageOwn', 'threads.erased.read'], [seedUuid(NS, 'party:P3')])], requestId: newId() })]
    /** The refusal a write ends with (null: it went through — a wall failed). One after another: one database connection each. */
    const refusalOf = async (work: () => Promise<unknown>): Promise<{ code?: string; message?: string } | null> => {
      try {
        await work()
        return null
      } catch (error) {
        return error as { code?: string; message?: string }
      }
    }
    for (const caller of limited) {
      const works: (() => Promise<unknown>)[] = [
        () => officePickList(caller, A.p1),
        () => createOfficeGroup(caller, { partyId: A.p1, name: 'Made-up B on A', people: [] }),
        () => changeOfficeGroup(caller, A.sizes, { version: 1, name: 'Made-up taken over' }),
        () => deleteOfficeGroup(caller, A.sizes, 1),
        () => officeAddPerson(caller, { type: 'ChatGroup', id: A.sizes }, world.people.viewer.id),
        () => officeTakeOutPerson(caller, { type: 'ChatGroup', id: A.sizes }, world.officeId),
        () => officeAddPerson(caller, { type: 'SalesOrder', id: A.so1 }, world.people.viewer.id),
        () => deleteOfficeMessage(caller, message, 'EVERYONE'),
        () => deleteOfficeMessage(caller, message, 'ME'),
      ]
      for (const work of works) {
        const error = await refusalOf(work)
        expect(error).not.toBeNull()
        expect(error!.code).toBe('not_found')
        for (const marker of markersOfA) expect(String(error!.message), marker).not.toContain(marker)
      }
    }
    expect(await written()).toEqual(before)
  })

  it('authorFaceKey: the portal never receives a `u:` key of an office person outside the owner\'s pool; the office reads `u:`', async () => {
    // The seeds' owner wrote to A on SEED-SO-0001 and in "Sizes and fit" (beforeAll) and is NOT given to A: "The factory" on the portal.
    const reads = [
      await buyerA.get(`/portal/threads/SalesOrder/${A.so1}?limit=200`),
      await buyerA.get(`/threads/SalesOrder/${A.so1}?limit=200`),
      await buyerA.get(`/portal/threads/ChatGroup/${A.sizes}?limit=200`),
    ]
    for (const read of reads) {
      expect(read.status, JSON.stringify(read.body)).toBe(200)
      expect(JSON.stringify(read.body)).not.toContain(`u:${world.officeId}`)
      const ours = (read.body.messages as Json[]).filter((message) => message.side === 'COMPANY' || message.direction === 'OUTBOUND')
      for (const message of ours) expect(message.authorFaceKey === null || /^factory:\d+$/.test(message.authorFaceKey), JSON.stringify(message.authorFaceKey)).toBe(true)
    }
    // A buyer's own post names the buyer (`u:`), on the portal and in the office.
    const post = await buyerA.send('POST', `/portal/threads/SalesOrder/${A.so1}/messages`, { body: 'Made-up walls: the buyer writes.' })
    expect(post.status, JSON.stringify(post.body)).toBe(201)
    expect(post.body.message.authorFaceKey).toBe(`u:${world.people.buyer.id}`)
    const page = await buyerA.get(`/portal/threads/SalesOrder/${A.so1}?limit=200`)
    expect((page.body.messages as Json[]).find((message) => message.id === post.body.message.id)!.authorFaceKey).toBe(`u:${world.people.buyer.id}`)
    const office = await readThread(OFFICE.owner!(), { type: 'SalesOrder', id: A.so1 }, { limit: 200 })
    expect(office.messages.find((message) => message.id === post.body.message.id)!.authorFaceKey).toBe(`u:${world.people.buyer.id}`)
    expect(office.messages.some((message) => message.authorFaceKey === `u:${world.officeId}`)).toBe(true)
  })
})
// ── end owr-s1-2
