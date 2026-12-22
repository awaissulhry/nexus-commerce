import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor, command , type CommandCaller } from '../../../core/command'
import { withContextClient, type RequestContext } from '../../../core/context'
import { STATUS_OF } from '../../../core/errors'
import { switchOnFloorChat } from '../../../modules/people/privacy/testing/performance-gate'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { setVisibility } from '../../files/files'
import { createFilesRuntime, useFiles } from '../../files/service'
import { sendFromThread } from '../../email-out/outbound'
import { createGateway } from '../../gateway/gateway'
import { testRedis, type TestRedis } from '../../outbox/testing'
import { createSecretsService } from '../../secrets/envelope'
import { localKeyProvider } from '../../secrets/local'
import { listPins, pinMessage } from '../pins'
import { floorChatList, floorChatMessages, floorChatSearch } from '../floor/read'
import { postFloorChat } from '../floor/write'
import { postPortalReply } from '../replies'
import { ensureThread, readThread, setThreadStatus, writeMessage } from '../threads'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { floorUploadAudiences } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { hideBridgeFile, showBridgeFile } from './bridge-files'
import { addFloorPeople, endFloorPerson, floorPickList, openBridge, readBridge, setBridgeStatus } from './bridges'
import { officeChatPeople } from './people'

/**
 * Session 5 of the Owner round 2026-12-17, wish N23 (Q1 = A: ONE chat the office opens WITH the floor, is always in, reads all and can
 * close; the messages go out at once) — the walls of a "floor bridge" on the local stack: every base seed in one namespace, real portal
 * sign-ins and the partner role's row-level security; the office and the floor through the functions the routes call (the floor as a
 * device context of plant A1, the FLOOR_CHAT gate switched on by a made-up row). Customer A = the seeds' P1 (tenant-wide; the bridge is
 * of company A and its SEED-SO-0001); customer B = the seeds' P3 with a buyer of its own and a bridge of its own. The floor people: A1's
 * team leader (seed/floor-auth `worker:A1:lead`, "Seed Worker A1-2") in A's bridge; A1's operator, made a team leader here, in B's.
 *
 * WRITTEN, NOT RUN (Owner rule: the PG tests run once at the end, by the lead). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/bridges`.
 *
 *   - the pick list: the company's ACTIVE floor people, the ones who lead a team first, by their real name (office only), with the
 *     suggested shown name (who leads no team: "Floor · …")
 *   - POST /chat/bridges: ONE command (group, people, bridge, floor people, the opener follows); the same key twice: ONE chat; a chat
 *     nobody wrote in yet is closed like any other
 *   - emails: none goes out of a bridge (BRIDGE_NO_MAIL); one that joins its thread is never read by the floor
 *   - the customer's name in the chat's own name never reaches the floor, at the opening and after a rename
 *   - a floor person's file has a plain name at every portal door; the office reads the uploaded one of a paper
 *   - the brand reads a floor person by the SHOWN name only (people, messages, profile 404); never the worker id or real name
 *   - the floor: the bridge in its list (the customer's CODE, never its name); only shared messages (never an office note, an amount,
 *     a quiet line); a post goes out at once (OUTBOUND · PARTNER · APP, WORKER, authorName = the shown name)
 *   - 404 for a leader who is not a member, for a member of A's bridge on B's, after being taken out, on a deleted group
 *   - brand B's buyer meets nothing of A's bridge
 *   - money: the office's price words held HARD (FLOOR_PRICE, "send anyway" does not lift it); the brand's refused (BRIDGE_PRICE)
 *   - brand wall: a floor post naming another customer is refused (NAMES_OTHER_CUSTOMER); no @ in a bridge
 *   - files: a floor photo and a voice message reach the brand at once; a floor PAPER waits for the office — the brand reads no name, size,
 *     id or count of it (thread, files, media, pins, lists) and gets 404, only "a file waits" (`fileWaits`); the office and the leader read
 *     `waitsForOffice`; shared by the office with the file's own sharing, the brand reads it
 *   - "Show to the brand" · "Show to the floor" (the Owner's answer: Sales too, only here): Sales presses both; pressed twice one audit
 *     row; a normal order's and a normal group's file still no; another brand's chat 404; a priced, a not ready, another customer's and an
 *     office note's file refused
 *   - next round PR-11 (D2 = A): "Hide from the brand" · "Hide from the floor", for the same people: Sales hides the floor's paper from
 *     the brand (404 for the brand again, the party goes with the mark, the paper waits again, Show works again) and the brand's paper
 *     from the floor; two audit rows, nothing deleted; the brand's own file never from the brand, a floor person's never from the floor
 *     (409); no group right: 403; Sales limited to brand B: 404; a photo and a file on no message: 409
 *   - the portal never adds, takes out, renames or deletes in a bridge (BRIDGE_OFFICE_PICKS); a closed bridge: CHAT_CLOSED
 */

let h: Harness
let world: PartnerWorld
let buyerA: Browser
let buyerB: Browser
let redis: TestRedis
let localRoot: string
const NS = 's5-bridges'
const key = (name: string): string => seedUuid(NS, name)

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (test data a module of its own writes). */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const OFFICE_RIGHTS = ['home.view', 'threads.read', 'threads.post', 'threads.manage', 'files.read', 'parties.view', 'orders.view', 'threads.groups.manage', 'threads.groups.manageOwn']
const W = {
  companyA: key('company:A'),
  siteA1: key('site:A1'),
  p3: key('party:P3'),
  lead: key('worker:A1:lead'),
  operator: key('worker:A1:operator'),
  leadB1: key('worker:B1:lead'),
  leadDevice: newId(),
  operatorDevice: newId(),
  so1: '',
}
const REAL_NAMES = ['Seed Worker A1-2', 'Seed Worker A1-1']
const A_NAMES = ['Seed Customer One', 'Seed Racing']
const SHOWN = 'Team leader · Made-up Sewing'

const office = () => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants: [grant(OFFICE_RIGHTS)], requestId: newId() })
const floorAs = (actorId: string, deviceId: string) =>
  floorCaller({ audience: 'floor', tenantId: world.tenantId, actorId, siteId: W.siteA1, deviceId, grants: [{ permissions: ['floor.work', 'floor.lead'] as Permission[], companies: [W.companyA], sites: [W.siteA1], parties: 'all' }], requestId: newId() })
/**
 * A floor request as the API sees it: its client follows `this.factoryContext`, as a FastifyRequest's does. The floor chat reads
 * its gate through the tenant's system context (people/privacy/gate.ts legalGateReader); callerFor's client keeps the floor's.
 */
function floorCaller(context: RequestContext): CommandCaller {
  return {
    factoryContext: context,
    withClient(work) {
      return withContextClient(h.database, this.factoryContext!, work)
    },
  }
}
/** The office person who also shares files (files.manage: the file's own "customer sees it" mark). */
const officeWithFiles = () => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants: [grant([...OFFICE_RIGHTS, 'files.manage'])], requestId: newId() })
/** The office person with Sales' rights, no more (no files.manage); `parties`: the customers they reach. */
const sales = (parties: Grant['parties'] = 'all') => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants: [grant(templateOf('sales')!.permissions, parties)], requestId: newId() })
const lead = () => floorAs(W.lead, W.leadDevice)
const operator = () => floorAs(W.operator, W.operatorDevice)
let events = 0
const clientEventId = () => `s5-bridge-${++events}-${newId().slice(0, 8)}`
const refusalOf = (work: Promise<unknown>): Promise<{ status: number | null; path: string; message: string } | null> =>
  work.then(
    () => null,
    // A function's error carries its code; the route answers it with STATUS_OF (core/errors), as here.
    (error: any) => ({ status: error.statusCode ?? error.status ?? STATUS_OF[error.code as keyof typeof STATUS_OF] ?? null, path: String(error.issues?.[0]?.path ?? ''), message: String(error.message) }),
  )
const idem = () => ({ headers: { 'idempotency-key': `s5b-${newId()}` } })

/**
 * A floor person's file of A's bridge, AVAILABLE, with the marks its announce gives (floor/write.ts announceChatFile over factory-domain
 * floorUploadAudiences; written here by SQL: the announce needs the floor's app and a real PUT).
 */
async function bridgeFile(kind: 'PHOTO' | 'AUDIO' | 'ATTACHMENT', originalName: string, contentType: string, sizeBytes = 4242): Promise<string> {
  const id = newId()
  const audiences = floorUploadAudiences(kind)
  const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
  await admin(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "partyId", "availableAt", priced)
     VALUES ($1, $2, $3, 'ChatGroup', $4, $5::"FileKind", $6, $7, $14, $8, $9, $10, 'AVAILABLE', $11::"FileAudience"[], $12, $13, now(), false)`,
    [id, world.tenantId, W.companyA, BRIDGE.a, kind, originalName, contentType, createHash('sha256').update(id).digest('hex'), store, `t/${world.tenantId}/c/${W.companyA}/2026/${newId()}`, `{${audiences.join(',')}}`, W.siteA1, audiences.includes('PARTNER') ? world.p1 : null, sizeBytes],
  )
  return id
}

/** Bridge of A (P1, SEED-SO-0001) and of B (P3), opened by the office in beforeAll. */
const BRIDGE = { a: '', b: '', memberA: '' }

beforeAll(async () => {
  h = await startHarness('s5_chat_bridges')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  W.so1 = (await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0001'`, [world.tenantId]))[0]!.id
  // Customer B (P3): its portal on and a buyer of its own.
  const personB: Person = { id: newId(), email: `buyer.b.${NS}@example.com`, name: 'Made-up Bea Buyer' }
  await admin(
    `WITH turned AS (UPDATE "PortalSettings" SET "portalOn" = true WHERE "tenantId" = $2 AND "partyId" = $1 RETURNING id)
     INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "createdAt", "updatedAt") SELECT $1, $2, $1, true, now(), now() WHERE NOT EXISTS (SELECT 1 FROM turned)`,
    [W.p3, world.tenantId],
  )
  await inTenant(h, world, async (client) => {
    await client.user.create({ data: { id: personB.id, email: personB.email, displayName: personB.name, status: 'ACTIVE', audience: 'PARTNER', partyId: W.p3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    // A buyer who may write (customer-buyer + partner-comment, as the seed's buyer of P1): the wall answers 404, never the missing right's 403.
    for (const key of ['customer-buyer', 'partner-comment']) {
      const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: personB.id, roleId: role.id, allCompanies: true, partyIds: [W.p3], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  // A1's operator leads too (a team_leader floor role written past the rules: test data), so B's bridge has a floor person of its own.
  const [leaderRole] = await admin<{ id: string }>(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = 'team_leader' LIMIT 1`, [world.tenantId])
  await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, [newId(), world.tenantId, W.siteA1, W.operator, leaderRole!.id, world.officeId])
  // The two floor devices (the leader's and the operator's tablets at A1) and the gate.
  for (const [deviceId, name] of [[W.leadDevice, 'Made-up leader tablet'], [W.operatorDevice, 'Made-up operator tablet']] as const) {
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', $5, 'TABLET', 'ACTIVE', now())`, [deviceId, world.tenantId, W.companyA, W.siteA1, name])
  }
  await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: world.tenantId, companyId: W.companyA, siteId: W.siteA1, byId: world.officeId })
  // The tenant's file store at test rates and the files runtime on a local folder, as team-room.pg sets them (a file's short link).
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [world.tenantId])
  redis = testRedis()
  const connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-bridges-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  buyerA = await signIn(h, world, world.people.buyer)
  buyerB = await signIn(h, world, personB)

  // The two bridges, opened as the office does (POST /chat/bridges).
  const a = await openBridge(office(), { partyId: world.p1, name: 'Made-up sleeves', salesOrderId: W.so1, people: [world.people.buyer.id], floorPeople: [{ workerId: W.lead, shownName: SHOWN }] }, `s5b-${newId()}`)
  BRIDGE.a = a.group.key.recordId
  BRIDGE.memberA = a.bridge.floorPeople[0]!.memberId
  const b = await openBridge(office(), { partyId: W.p3, name: 'Made-up collars', people: [personB.id], floorPeople: [{ workerId: W.operator }] }, `s5b-${newId()}`)
  BRIDGE.b = b.group.key.recordId
}, 900_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useFiles(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await redis?.cleanup()
  await h?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('the office opens a chat with the floor', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the pick list: the company\'s active floor people by their real name (office only), the leaders first, the suggested shown name; never company B\'s', async () => {
    const { people } = await floorPickList(office(), world.p1)
    const ids = people.map((person) => person.workerId)
    expect(ids).toEqual(expect.arrayContaining([W.lead, W.operator]))
    expect(ids).not.toContain(W.leadB1)
    expect(people.find((person) => person.workerId === W.lead)).toMatchObject({ name: 'Seed Worker A1-2', site: { id: W.siteA1 }, leads: true, suggestedName: expect.stringMatching(/^(Team leader|Capo squadra)/) })
    // Every leader stands before every other floor person.
    expect(people.map((person) => person.leads)).toEqual([...people.map((person) => person.leads)].sort((a, b) => Number(b) - Number(a)))
  })

  it('a floor person who leads no team can be picked too ("Floor · …", never "Team leader"), after the leaders; a worker who left cannot', async () => {
    await replica(`UPDATE "WorkerRole" SET "endedAt" = now() WHERE "workerId" = $1 AND "roleId" IN (SELECT id FROM "Role" WHERE "tenantId" = $2 AND key = 'team_leader')`, [W.operator, world.tenantId])
    try {
      const { people } = await floorPickList(office(), world.p1)
      const at = people.findIndex((person) => person.workerId === W.operator)
      expect(people[at]).toMatchObject({ name: 'Seed Worker A1-1', leads: false, suggestedName: expect.stringMatching(/^(Floor|Reparto)/) })
      expect(people.findIndex((person) => person.workerId === W.lead)).toBeLessThan(at)
      // Added without a name typed: the suggested one.
      const opened = await openBridge(office(), { partyId: world.p1, name: 'Made-up helper', floorPeople: [{ workerId: W.operator }] }, `s5b-${newId()}`)
      expect(opened.bridge.floorPeople[0]).toMatchObject({ workerId: W.operator, shownName: expect.stringMatching(/^(Floor|Reparto)/) })
      // … and they see and open the chat on the floor: the member row gives the access, not a leader's role.
      const bridgeKey = `bridge:${opened.group.key.recordId}`
      expect((await floorChatList(operator())).chats.find((chat) => chat.key === bridgeKey)).toBeDefined()
      expect((await floorChatMessages(operator(), bridgeKey)).key).toBe(bridgeKey)
      await replica(`UPDATE "Worker" SET status = 'INACTIVE' WHERE id = $1`, [W.operator])
      expect((await floorPickList(office(), world.p1)).people.map((person) => person.workerId)).not.toContain(W.operator)
    } finally {
      await replica(`UPDATE "Worker" SET status = 'ACTIVE' WHERE id = $1`, [W.operator])
      await replica(`UPDATE "WorkerRole" SET "endedAt" = NULL WHERE "workerId" = $1 AND "roleId" IN (SELECT id FROM "Role" WHERE "tenantId" = $2 AND key = 'team_leader')`, [W.operator, world.tenantId])
    }
  })

  it('two presses with the window\'s one key open ONE chat; the key used again for something else is refused', async () => {
    const windowKey = `s5b-${newId()}`
    const body = { partyId: world.p1, name: 'Made-up double press', floorPeople: [{ workerId: W.lead, shownName: SHOWN }] }
    const first = await openBridge(office(), body, windowKey)
    const second = await openBridge(office(), body, windowKey)
    expect(second.group.key.recordId).toBe(first.group.key.recordId)
    expect(await admin(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Made-up double press'`, [world.tenantId])).toHaveLength(1)
    await expect(openBridge(office(), { ...body, name: 'Made-up other' }, windowKey)).rejects.toThrow()
  })

  it('a chat nobody wrote in yet has its conversation: closed and opened again like any other', async () => {
    const opened = await openBridge(office(), { partyId: world.p1, name: 'Made-up quiet', floorPeople: [{ workerId: W.lead, shownName: SHOWN }] }, `s5b-${newId()}`)
    const groupId = opened.group.key.recordId
    const read = await readThread(office(), { type: 'ChatGroup', id: groupId }, { limit: 50 })
    expect(read.thread).not.toBeNull()
    expect(read.messages.filter((message) => message.author.kind !== 'SYSTEM')).toEqual([])
    expect((await setBridgeStatus(office(), groupId, { status: 'CLOSED', version: read.thread!.version }, `s5b-${newId()}`)).status).toBe('CLOSED')
    expect(await refusalOf(postFloorChat(lead(), `bridge:${groupId}`, { clientEventId: clientEventId(), text: 'Made-up: hello?' }))).toMatchObject({ path: expect.stringContaining('CHAT_CLOSED') })
  })

  it('ONE command: the group of the brand and company A, its people, the bridge about SEED-SO-0001, the floor person, the opener follows', async () => {
    const [group] = await admin(`SELECT "partyId", "companyId", "createdById" FROM "ChatGroup" WHERE id = $1`, [BRIDGE.a])
    expect(group).toMatchObject({ partyId: world.p1, companyId: W.companyA, createdById: world.officeId })
    const members = await admin<{ userId: string }>(`SELECT "userId" FROM "ChatGroupMember" WHERE "groupId" = $1 AND "endedAt" IS NULL`, [BRIDGE.a])
    expect(members.map((row) => row.userId).sort()).toEqual([world.officeId, world.people.buyer.id].sort())
    expect(await admin(`SELECT "salesOrderId", "openedById" FROM "ChatFloorBridge" WHERE "groupId" = $1`, [BRIDGE.a])).toEqual([{ salesOrderId: W.so1, openedById: world.officeId }])
    expect(await admin(`SELECT "workerId", "shownName", "siteId" FROM "ChatFloorMember" WHERE "groupId" = $1`, [BRIDGE.a])).toEqual([{ workerId: W.lead, shownName: SHOWN, siteId: W.siteA1 }])
    expect(await admin(`SELECT 1 FROM "RecordFollower" WHERE "recordType" = 'ChatGroup' AND "recordId" = $1 AND "userId" = $2`, [BRIDGE.a, world.officeId])).toHaveLength(1)
    // The office reads the real name; the brand never does (below).
    expect((await readBridge(office(), BRIDGE.a)).floorPeople[0]).toMatchObject({ workerId: W.lead, name: 'Seed Worker A1-2', shownName: SHOWN, endedAt: null })
  })

  it('refused in words: a floor person not on the pick list (B1\'s lead), a shown name over 40, an order of another customer', async () => {
    expect(await refusalOf(openBridge(office(), { partyId: world.p1, name: 'Made-up no', floorPeople: [{ workerId: W.leadB1 }] }))).toMatchObject({ path: 'body/floorPeople/0/workerId' })
    expect(await refusalOf(openBridge(office(), { partyId: world.p1, name: 'Made-up no', floorPeople: [{ workerId: W.lead, shownName: 'x'.repeat(41) }] }))).toMatchObject({ path: 'body/floorPeople/0/shownName' })
    const [otherOrder] = await admin<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" <> $2 LIMIT 1`, [world.tenantId, world.p1])
    if (otherOrder) expect(await refusalOf(openBridge(office(), { partyId: world.p1, name: 'Made-up no', salesOrderId: otherOrder.id, floorPeople: [{ workerId: W.lead }] }))).toMatchObject({ path: 'body/salesOrderId' })
  })
})

describe('the brand reads the floor person by the shown name only', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the people read: the floor person as `floor:<member row>`, the shown name, "Factory floor", never mentionable; no worker id, no real name', async () => {
    const answer = await buyerA.get(`/portal/chat/threads/ChatGroup/${BRIDGE.a}/people`)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    const floor = (answer.body.people as Json[]).find((person) => person.key === `floor:${BRIDGE.memberA}`)
    expect(floor).toMatchObject({ userId: null, name: SHOWN, side: 'FACTORY', role: { en: 'Factory floor' }, mentionable: false, mayTakeOut: false })
    expect(answer.body.may.addPeople).toBe(false)
    const text = JSON.stringify(answer.body)
    for (const marker of [W.lead, ...REAL_NAMES]) expect(text).not.toContain(marker)
    // No profile for a floor person.
    expect((await buyerA.get(`/portal/chat/people/${encodeURIComponent(`floor:${BRIDGE.memberA}`)}`)).status).toBe(404)
  })

  it('a floor post reaches the brand at once, by the shown name and "Factory floor"; the database row is OUTBOUND · PARTNER · APP by the worker', async () => {
    const posted = await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: the sleeves are cut, sewing tomorrow.' })
    const [row] = await admin(`SELECT direction::text AS direction, audience::text AS audience, channel::text AS channel, "authorKind"::text AS "authorKind", "authorId", "authorName", "partyId" FROM "Message" WHERE id = $1`, [posted.messageId])
    expect(row).toMatchObject({ direction: 'OUTBOUND', audience: 'PARTNER', channel: 'APP', authorKind: 'WORKER', authorId: W.lead, authorName: SHOWN, partyId: world.p1 })
    const thread = await buyerA.get(`/portal/threads/ChatGroup/${BRIDGE.a}`)
    expect(thread.status, JSON.stringify(thread.body)).toBe(200)
    const seen = JSON.stringify(thread.body)
    expect(seen).toContain('Made-up: the sleeves are cut')
    const message = (thread.body.messages as Json[]).find((one) => one.id === posted.messageId)
    expect(message).toMatchObject({ author: { name: SHOWN, hidden: false }, authorFaceKey: `floor:${BRIDGE.memberA}`, authorRole: { en: 'Factory floor' } })
    for (const marker of [W.lead, ...REAL_NAMES]) expect(seen).not.toContain(marker)
  })
})

describe('the floor door of a bridge', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the member lists it: its name, the customer\'s CODE · the order, never the customer\'s name', async () => {
    const { chats } = await floorChatList(lead())
    const row = chats.find((chat) => chat.key === `bridge:${BRIDGE.a}`)
    expect(row).toMatchObject({ kind: 'BRIDGE', title: 'Made-up sleeves', sub: 'SEED-C1 · SEED-SO-0001', basketId: null })
    const text = JSON.stringify(chats)
    for (const name of A_NAMES) expect(text).not.toContain(name)
    // B's bridge is not the lead's.
    expect(chats.find((chat) => chat.key === `bridge:${BRIDGE.b}`)).toBeUndefined()
  })

  it('the customer\'s name in the chat\'s own name never reaches the floor: at the opening, after a rename; the office and the portal keep it', async () => {
    const opened = await openBridge(office(), { partyId: world.p1, name: 'SEED-racing — floor', people: [world.people.buyer.id], floorPeople: [{ workerId: W.lead, shownName: SHOWN }] }, `s5b-${newId()}`)
    const groupId = opened.group.key.recordId
    const rowOnFloor = async () => (await floorChatList(lead())).chats.find((chat) => chat.key === `bridge:${groupId}`)
    expect(await rowOnFloor()).toMatchObject({ title: null, sub: 'SEED-C1' })
    expect(opened.row?.title.groupName).toBe('SEED-racing — floor')
    expect(JSON.stringify((await buyerA.get('/portal/chat/conversations?tab=GROUPS&limit=50')).body)).toContain('SEED-racing — floor')
    // Renamed: read again each time.
    await admin(`UPDATE "ChatGroup" SET name = 'Made-up gloves', version = version + 1 WHERE id = $1`, [groupId])
    expect(await rowOnFloor()).toMatchObject({ title: 'Made-up gloves' })
    await admin(`UPDATE "ChatGroup" SET name = 'Gloves of Seed Customer One', version = version + 1 WHERE id = $1`, [groupId])
    expect(await rowOnFloor()).toMatchObject({ title: null, sub: 'SEED-C1' })
    expect(JSON.stringify(await floorChatSearch(lead(), { q: 'Gloves' }))).not.toContain('Seed Customer One')
  })

  it('reads only the shared messages: never an office note, an amount, a quiet line; the brand as CUSTOMER, the office nameless', async () => {
    await command(office(), { name: 'test.bridge.notes', input: { ns: NS } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'ChatGroup', id: BRIDGE.a }, world.officeId)
      await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up office only: the margin is thin.' })
      await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: world.officeId, name: 'Seed Owner' }, bodyText: 'Made-up office only: agreed.', amount: { value: 12_50, currency: 'EUR' } })
      return null
    })
    expect((await buyerA.post(`/portal/threads/ChatGroup/${BRIDGE.a}/messages`, { body: 'Made-up: please check the stitching.' }, idem())).status).toBe(201)
    await postPortalReply(office(), { type: 'ChatGroup', id: BRIDGE.a }, { body: 'Made-up: the office is on it.' }, `s5b-${newId()}`)
    const read = await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)
    const text = JSON.stringify(read)
    expect(text).not.toContain('Made-up office only')
    expect(text).not.toMatch(/"(amount|currency|price)[A-Za-z]*"\s*:/i)
    expect(text).not.toContain('A person was added')
    expect(read.messages.find((message) => message.text === 'Made-up: please check the stitching.')).toMatchObject({ face: 'CUSTOMER' })
    // Session 5 N24: an office person shows as "Office · <first name>" ("Seed Owner" → Seed), never the surname.
    expect(read.messages.find((message) => message.text === 'Made-up: the office is on it.')).toMatchObject({ face: 'OFFICE', name: 'Seed' })
    expect(text).not.toContain('Seed Owner')
    expect(read.messages.find((message) => message.text.startsWith('Made-up: the sleeves are cut'))).toMatchObject({ face: 'YOU' })
    for (const marker of [world.people.buyer.id, world.officeId, ...A_NAMES]) expect(text).not.toContain(marker)
  })

  it('404 "Chat not found." for a leader who is not a member, for a member of A\'s bridge on B\'s, for an unknown group', async () => {
    // The operator is B's member, not A's; the lead is A's, not B's.
    expect(await refusalOf(floorChatMessages(operator(), `bridge:${BRIDGE.a}`))).toMatchObject({ message: 'Chat not found.' })
    expect(await refusalOf(floorChatMessages(lead(), `bridge:${BRIDGE.b}`))).toMatchObject({ message: 'Chat not found.' })
    expect(await refusalOf(postFloorChat(lead(), `bridge:${BRIDGE.b}`, { clientEventId: clientEventId(), text: 'Made-up: hello B' }))).toMatchObject({ message: 'Chat not found.' })
    expect(await refusalOf(floorChatMessages(lead(), `bridge:${newId()}`))).toMatchObject({ message: 'Chat not found.' })
    // B's member reads B's.
    expect((await floorChatMessages(operator(), `bridge:${BRIDGE.b}`)).key).toBe(`bridge:${BRIDGE.b}`)
  })

  it('the brand wall: a post naming another customer is refused; no @ in a bridge; price words refused as on every floor chat', async () => {
    expect(await refusalOf(postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: same as for Seed Customer Three GmbH' }))).toMatchObject({ path: expect.stringContaining('NAMES_OTHER_CUSTOMER') })
    expect(await refusalOf(postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: please look', mention: 'DESIGNER' }))).toMatchObject({ path: expect.stringContaining('NO_MENTION_HERE') })
    expect(await refusalOf(postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: it costs € 12,50 a piece' }))).toMatchObject({ path: expect.stringContaining('FLOOR_PRICE') })
  })
})

describe('brand B never meets anything of A\'s bridge', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('its list, its count, the people and the thread of A\'s bridge: nothing (404), never a name, a number or the shown name', async () => {
    const reads = [
      await buyerB.get('/portal/chat/conversations?tab=ALL&limit=50'),
      await buyerB.get('/portal/chat/conversations?tab=GROUPS&limit=50'),
      await buyerB.get('/portal/chat/count'),
    ]
    for (const read of reads) expect(read.status, JSON.stringify(read.body)).toBe(200)
    expect((await buyerB.get(`/portal/chat/threads/ChatGroup/${BRIDGE.a}/people`)).status).toBe(404)
    expect((await buyerB.get(`/portal/threads/ChatGroup/${BRIDGE.a}`)).status).toBe(404)
    const posted = await buyerB.post(`/portal/threads/ChatGroup/${BRIDGE.a}/messages`, { body: 'Made-up from B' }, idem())
    expect(posted.status, JSON.stringify(posted.body)).toBe(404)
    const text = JSON.stringify(reads.map((read) => read.body))
    for (const marker of [BRIDGE.a, BRIDGE.memberA, 'Made-up sleeves', SHOWN, 'SEED-SO-0001', ...A_NAMES]) expect(text, marker).not.toContain(marker)
  })
})

describe('the money wall of a bridge', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the office\'s reply with price words is held HARD (FLOOR_PRICE); "send it anyway" does not lift it; nothing is written', async () => {
    const before = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [BRIDGE.a]))[0]!.n
    expect(await refusalOf(postPortalReply(office(), { type: 'ChatGroup', id: BRIDGE.a }, { body: 'Made-up: the price is € 45,00 each.' }, `s5b-${newId()}`))).toMatchObject({ path: 'refusal/FLOOR_PRICE' })
    expect(await refusalOf(postPortalReply(office(), { type: 'ChatGroup', id: BRIDGE.a }, { body: 'Made-up: the price is € 45,00 each.', pricesInWordsOk: true }, `s5b-${newId()}`))).toMatchObject({ path: 'refusal/FLOOR_PRICE' })
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [BRIDGE.a]))[0]!.n).toBe(before)
  })

  it('the brand\'s post with price words is refused in words (BRIDGE_PRICE); in a plain group it is not', async () => {
    const refused = await buyerA.post(`/portal/threads/ChatGroup/${BRIDGE.a}/messages`, { body: 'Made-up: can you do it for 30 euro?' }, idem())
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(JSON.stringify(refused.body)).toContain('refusal/BRIDGE_PRICE')
    const [plain] = await admin<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND name = 'Sizes and fit'`, [world.tenantId])
    if (plain) expect((await buyerA.post(`/portal/threads/ChatGroup/${plain.id}/messages`, { body: 'Made-up: can you do it for 30 euro?' }, idem())).status).toBe(201)
  })
})

describe('emails and a bridge (the money wall)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('no email goes out of it (BRIDGE_NO_MAIL), nothing written', async () => {
    const mailer = callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants: [grant([...OFFICE_RIGHTS, 'email.send'])], requestId: newId() })
    const count = async () => (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [BRIDGE.a]))[0]!.n
    const before = await count()
    expect(await refusalOf(sendFromThread(mailer, { type: 'ChatGroup', id: BRIDGE.a }, { to: ['person@example.com'], body: 'Made-up: the offer' }, `s5b-${newId()}`))).toMatchObject({ path: 'refusal/BRIDGE_NO_MAIL' })
    expect(await count()).toBe(before)
  })

  it('an email that joins its thread is the office\'s and the brand\'s: the floor reads nothing of it (messages, last line, search)', async () => {
    const word = `Wombat${newId().slice(0, 8)}`
    await command(office(), { name: 'test.bridge.mail', input: { ns: word } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'ChatGroup', id: BRIDGE.a }, world.officeId)
      await writeMessage(tools, thread, { direction: 'INBOUND', channel: 'EMAIL', author: { kind: 'PARTY', id: null, name: 'Made-up Buyer' }, bodyText: `Made-up ${word}: € 45,00 each is fine` })
      return null
    })
    expect(JSON.stringify(await readThread(office(), { type: 'ChatGroup', id: BRIDGE.a }, { limit: 50 }))).toContain(word)
    const floorReads = [await floorChatMessages(lead(), `bridge:${BRIDGE.a}`), await floorChatList(lead()), await floorChatSearch(lead(), { q: word })]
    for (const read of floorReads) expect(JSON.stringify(read)).not.toContain(word)
  })
})

describe('a floor person\'s files in a bridge (the brand wall)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const portalThread = async (): Promise<Json> => {
    const answer = await buyerA.get(`/portal/threads/ChatGroup/${BRIDGE.a}`)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body
  }
  const messageIn = (thread: Json, messageId: string): Json => (thread.messages as Json[]).find((one) => one.id === messageId)!

  it('a photo and a voice message go to the brand at once', async () => {
    const photo = await bridgeFile('PHOTO', 'made-up sleeve.jpg', 'image/jpeg')
    const voice = await bridgeFile('AUDIO', 'made-up voice.webm', 'audio/webm')
    const posted = await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: look and listen', fileIds: [photo, voice] })
    const message = messageIn(await portalThread(), posted.messageId)
    expect((message.attachments as Json[]).map((file) => file.id).sort()).toEqual([photo, voice].sort())
    // Under plain names, whatever the upload was called.
    expect((message.attachments as Json[]).map((file) => file.originalName).sort()).toEqual(['photo.jpg', 'voice-message.webm'])
    expect((await buyerA.get(`/files/${photo}`)).body.file).toMatchObject({ id: photo, originalName: 'photo.jpg' })
    expect(message).not.toHaveProperty('fileWaits')
    expect((await buyerA.get(`/files/${photo}`)).status).toBe(200)
    const own = (await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)).messages.find((one) => one.id === posted.messageId)!
    for (const file of own.files) expect(file).not.toHaveProperty('waitsForOffice')
  })

  it('a paper waits: the brand reads the words and "a file waits", never its name, size, id or count, and gets 404; the office shares it, then the brand reads it', async () => {
    const name = 'Made-up cut plan Seed Customer Three.pdf'
    // A size of its own: the photo and the voice of the test before go to the brand at once, with the default size.
    const paper = await bridgeFile('ATTACHMENT', name, 'application/pdf', 7391)
    const word = `Quokka${newId().slice(0, 8)}`
    const posted = await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: `Made-up: the plan ${word}`, fileIds: [paper] })
    // Out at once as any floor post; the file's row names no party.
    expect(await admin(`SELECT direction::text AS direction, audience::text AS audience, "attachmentFileIds"::text[] AS files FROM "Message" WHERE id = $1`, [posted.messageId])).toEqual([{ direction: 'OUTBOUND', audience: 'PARTNER', files: [paper] }])
    expect(await admin(`SELECT "partyId" FROM "StoredFile" WHERE id = $1`, [paper])).toEqual([{ partyId: null }])

    // The brand: the words, one neutral mark, nothing of the file — in the thread, its media, its lists, its pins and by id.
    await pinMessage(office(), { type: 'ChatGroup', id: BRIDGE.a }, posted.messageId, `s5b-${newId()}`)
    const before = await portalThread()
    expect(messageIn(before, posted.messageId)).toMatchObject({ body: `Made-up: the plan ${word}`, attachments: [], fileWaits: true })
    const pins = await buyerA.get(`/threads/ChatGroup/${BRIDGE.a}/pins`)
    expect(pins.status, JSON.stringify(pins.body)).toBe(200)
    expect((pins.body.pins as Json[]).find((pin) => pin.messageId === posted.messageId)!.message).toMatchObject({ attachmentCount: 0 })
    const list = await buyerA.get('/portal/threads')
    expect((list.body.conversations as Json[]).find((row) => row.record.id === BRIDGE.a)!.last).toMatchObject({ id: posted.messageId, attachmentCount: 0 })
    const reads = [before, pins.body, list.body, (await buyerA.get('/portal/chat/conversations?tab=ALL&limit=50')).body, (await buyerA.get(`/portal/chat/threads/ChatGroup/${BRIDGE.a}/media?kind=FILE`)).body, (await buyerA.get(`/files?recordType=ChatGroup&recordId=${BRIDGE.a}`)).body]
    const text = JSON.stringify(reads)
    for (const marker of [paper, name, 'cut plan']) expect(text, marker).not.toContain(marker)
    expect(text).not.toMatch(/"sizeBytes":7391\b/)
    for (const path of [`/files/${paper}`, `/files/${paper}/download`, `/files/${paper}/preview`]) expect((await buyerA.get(path)).status, path).toBe(404)

    // The office reads it with its flag; the leader's own bubble says it waits (a FILE · PDF, never its name).
    const officeFile = (await readThread(office(), { type: 'ChatGroup', id: BRIDGE.a }, { limit: 50 })).messages.find((one) => one.id === posted.messageId)!.attachments[0]
    expect(officeFile).toMatchObject({ id: paper, originalName: name, waitsForOffice: true })
    const bubble = async () => (await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)).messages.find((one) => one.id === posted.messageId)!.files[0]!
    expect(await bubble()).toMatchObject({ id: paper, kind: 'FILE', type: 'PDF', waitsForOffice: true })
    expect((await listPins(office(), { type: 'ChatGroup', id: BRIDGE.a })).pins.find((pin) => pin.messageId === posted.messageId)!.message).toMatchObject({ attachmentCount: 1 })

    // Let out with the file's own sharing (PUT /files/:id/visibility): the party is the group's own.
    const [row] = await admin<{ version: number }>(`SELECT version FROM "StoredFile" WHERE id = $1`, [paper])
    expect(await refusalOf(setVisibility(office(), paper, { visibility: ['OFFICE', 'FLOOR', 'PARTNER'], floorSiteId: W.siteA1, version: row!.version }))).not.toBeNull()
    await setVisibility(officeWithFiles(), paper, { visibility: ['OFFICE', 'FLOOR', 'PARTNER'], floorSiteId: W.siteA1, version: row!.version }, `s5b-${newId()}`)
    expect(await admin(`SELECT "partyId" FROM "StoredFile" WHERE id = $1`, [paper])).toEqual([{ partyId: world.p1 }])
    const after = messageIn(await portalThread(), posted.messageId)
    // The paper is let out, its NAME is not (it holds another customer here): a plain name at every portal door; the office keeps its own.
    expect(after.attachments).toMatchObject([{ id: paper, originalName: 'document.pdf' }])
    const doors = await Promise.all([`/portal/threads/ChatGroup/${BRIDGE.a}`, `/threads/ChatGroup/${BRIDGE.a}/pins`, `/portal/chat/threads/ChatGroup/${BRIDGE.a}/media?kind=FILE`, '/portal/chat/conversations?tab=ALL&limit=50', '/portal/threads', `/files?recordType=ChatGroup&recordId=${BRIDGE.a}`, `/files/${paper}`, `/files/${paper}/versions`, `/portal/customer-documents/${paper}`, '/portal/customer-documents', `/files/${paper}/download`].map((path) => buyerA.get(path)))
    // Every door answered (a wrong path would hold no name either); the download alone needs the file store.
    expect(doors.slice(0, -1).map((door) => door.status)).toEqual(doors.slice(0, -1).map(() => 200))
    expect(JSON.stringify(doors.map((door) => door.body))).not.toMatch(/Seed Customer Three|cut plan|cut%20plan/i)
    expect((await readThread(office(), { type: 'ChatGroup', id: BRIDGE.a }, { limit: 50 })).messages.find((one) => one.id === posted.messageId)!.attachments[0]).toMatchObject({ originalName: name })
    expect(after.attachments[0]).not.toHaveProperty('waitsForOffice')
    expect(after).not.toHaveProperty('fileWaits')
    expect((await buyerA.get(`/files/${paper}`)).status).toBe(200)
    expect(await bubble()).not.toHaveProperty('waitsForOffice')
    // Another brand's buyer: still nothing.
    expect((await buyerB.get(`/files/${paper}`)).status).toBe(404)
  })

  it('the brand\'s own paper keeps its name for the brand; shown to the floor, floor people of EVERY site of the chat read it (no name on the floor)', async () => {
    const name = 'Made-up size list.pdf'
    const paper = await bridgeFile('ATTACHMENT', name, 'application/pdf')
    await replica(`UPDATE "StoredFile" SET visibility = '{OFFICE,PARTNER}', "partyId" = $2, "floorSiteId" = NULL WHERE id = $1`, [paper, world.p1])
    const { messageId } = await command(office(), { name: 'test.bridge.brandPaper', input: { paper } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'ChatGroup', id: BRIDGE.a }, world.officeId)
      return { messageId: (await writeMessage(tools, thread, { direction: 'INBOUND', channel: 'PORTAL', author: { kind: 'PARTY', id: world.people.buyer.id, name: 'Made-up Buyer' }, bodyText: 'Made-up: our sizes', attachments: [paper] })).id }
    }).then((answer) => answer.result)
    const onFloor = async () => (await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)).messages.find((one) => one.id === messageId)!
    expect((await onFloor()).files).toEqual([])
    expect(messageIn(await portalThread(), messageId).attachments).toMatchObject([{ id: paper, originalName: name }])
    // "Show to the floor" writes ONE site on the file; the chat's floor people read it by the mark and their member row, wherever they work.
    const [otherSite] = await admin<{ id: string }>(`SELECT id FROM "Site" WHERE "tenantId" = $1 AND id <> $2 LIMIT 1`, [world.tenantId, W.siteA1])
    await replica(`UPDATE "StoredFile" SET visibility = '{OFFICE,PARTNER,FLOOR}', "floorSiteId" = $2 WHERE id = $1`, [paper, otherSite!.id])
    expect((await onFloor()).files).toMatchObject([{ id: paper, kind: 'FILE', type: 'PDF' }])
    expect(JSON.stringify(await onFloor())).not.toContain('size list')
    expect(messageIn(await portalThread(), messageId).attachments).toMatchObject([{ id: paper, originalName: name }])
  })

  it('a paper alone (no words) is no empty bubble: the brand reads `fileWaits`; kept by the office for itself: nothing waits any more', async () => {
    const paper = await bridgeFile('ATTACHMENT', 'Made-up list.csv', 'text/csv')
    const posted = await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), fileIds: [paper] })
    expect(messageIn(await portalThread(), posted.messageId)).toMatchObject({ body: '', attachments: [], fileWaits: true })
    // The office keeps it for itself (the FLOOR mark off): nothing waits any more, and the floor reads no file either.
    const [row] = await admin<{ version: number }>(`SELECT version FROM "StoredFile" WHERE id = $1`, [paper])
    await setVisibility(officeWithFiles(), paper, { visibility: ['OFFICE'], version: row!.version }, `s5b-${newId()}`)
    expect(messageIn(await portalThread(), posted.messageId)).not.toHaveProperty('fileWaits')
    expect((await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)).messages.find((one) => one.id === posted.messageId)!.files).toEqual([])
  })
})

describe('Sales shows a waiting paper to the brand or to the floor (POST /chat/bridges/:groupId/files/:fileId/show)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const fileRow = async (id: string) => (await admin<{ version: number; visibility: string[]; partyId: string | null; floorSiteId: string | null }>(`SELECT version, visibility::text[] AS visibility, "partyId", "floorSiteId" FROM "StoredFile" WHERE id = $1`, [id]))[0]!
  const auditRows = (id: string) => admin<{ actorId: string }>(`SELECT "actorId" FROM "AuditLog" WHERE "recordId" = $1 AND action = 'files.setVisibility'`, [id])
  /** A paper of the brand's in A's bridge (office and brand read it, no floor site). */
  const brandPaper = async (name = 'Made-up size list.pdf') => {
    const id = await bridgeFile('ATTACHMENT', name, 'application/pdf')
    await replica(`UPDATE "StoredFile" SET visibility = '{OFFICE,PARTNER}', "partyId" = $2, "floorSiteId" = NULL WHERE id = $1`, [id, world.p1])
    return id
  }
  const show = async (id: string, to: 'brand' | 'floor', caller = sales(), groupId = BRIDGE.a) => showBridgeFile(caller, groupId, id, { to, version: (await fileRow(id)).version }, `s5b-${newId()}`)

  it('a floor paper to the brand, the brand\'s paper to the floor: the one mark is added, the rest stays; one audit row by whoever pressed', async () => {
    const floors = await bridgeFile('ATTACHMENT', 'Made-up cut plan.pdf', 'application/pdf')
    const posted = await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: the plan', fileIds: [floors] })
    const read = async () => (await readThread(sales(), { type: 'ChatGroup', id: BRIDGE.a }, { limit: 50 })).messages.find((one) => one.id === posted.messageId)!.attachments[0]
    expect(await read()).toMatchObject({ waitsForOffice: true, mayShow: true })
    expect((await show(floors, 'brand')).visibility).toEqual(expect.arrayContaining(['OFFICE', 'FLOOR', 'PARTNER']))
    expect(await fileRow(floors)).toMatchObject({ partyId: world.p1, floorSiteId: W.siteA1 })
    expect(await auditRows(floors)).toEqual([{ actorId: world.officeId }])
    expect(await read()).not.toHaveProperty('mayShow')
    // The brand reads it now, under its plain name.
    expect((await buyerA.get(`/files/${floors}`)).body.file).toMatchObject({ id: floors, originalName: 'document.pdf' })

    const brands = await brandPaper()
    await show(brands, 'floor')
    expect((await fileRow(brands)).visibility.sort()).toEqual(['FLOOR', 'OFFICE', 'PARTNER'])
    expect(await fileRow(brands)).toMatchObject({ partyId: world.p1, floorSiteId: W.siteA1 })
    expect(await auditRows(brands)).toHaveLength(1)
  })

  it('pressed twice (the same key, another key, the same moment): the same answer, one audit row; an old version of a waiting paper: the conflict', async () => {
    const paper = await bridgeFile('ATTACHMENT', 'Made-up twice.pdf', 'application/pdf')
    const { version } = await fileRow(paper)
    const idempotencyKey = `s5b-${newId()}`
    expect(await refusalOf(showBridgeFile(sales(), BRIDGE.a, paper, { to: 'brand', version: version + 1 }, `s5b-${newId()}`))).toMatchObject({ status: 409 })
    const first = await showBridgeFile(sales(), BRIDGE.a, paper, { to: 'brand', version }, idempotencyKey)
    const again = await showBridgeFile(sales(), BRIDGE.a, paper, { to: 'brand', version }, idempotencyKey)
    const other = await showBridgeFile(sales(), BRIDGE.a, paper, { to: 'brand', version }, `s5b-${newId()}`)
    expect([again, other].map((one) => [one.version, one.visibility])).toEqual([1, 2].map(() => [first.version, first.visibility]))
    expect(await auditRows(paper)).toHaveLength(1)
    const both = await brandPaper('Made-up together.pdf')
    const at = (await fileRow(both)).version
    const answers = await Promise.all([1, 2].map(() => showBridgeFile(sales(), BRIDGE.a, both, { to: 'floor', version: at }, `s5b-${newId()}`)))
    expect(answers[0]!.version).toBe(answers[1]!.version)
    expect(await auditRows(both)).toHaveLength(1)
  })

  it('only here: a file of the order or of a normal group never, by this route or by the file\'s own sharing; another brand\'s chat is not there', async () => {
    const paper = await bridgeFile('ATTACHMENT', 'Made-up order paper.pdf', 'application/pdf')
    await replica(`UPDATE "StoredFile" SET "recordType" = 'SalesOrder', "recordId" = $2 WHERE id = $1`, [paper, W.so1])
    expect(await refusalOf(show(paper, 'brand'))).toMatchObject({ message: 'File not found.' })
    expect(await refusalOf(setVisibility(sales(), paper, { visibility: ['OFFICE', 'PARTNER'], version: (await fileRow(paper)).version }))).toMatchObject({ status: 403 })
    // The bridge's own file by PUT /files/:id/visibility: still files.manage only.
    const own = await bridgeFile('ATTACHMENT', 'Made-up own paper.pdf', 'application/pdf')
    expect(await refusalOf(setVisibility(sales(), own, { visibility: ['OFFICE', 'FLOOR', 'PARTNER'], floorSiteId: W.siteA1, version: (await fileRow(own)).version }))).toMatchObject({ status: 403 })
    const normal = newId()
    await replica(`INSERT INTO "ChatGroup" (id, "tenantId", "companyId", "partyId", name, tone, icon, "createdById", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'Made-up normal group', 'blue', 'users', $5, now(), now())`, [normal, world.tenantId, W.companyA, world.p1, world.officeId])
    const groups = await bridgeFile('ATTACHMENT', 'Made-up group paper.pdf', 'application/pdf')
    await replica(`UPDATE "StoredFile" SET "recordId" = $2 WHERE id = $1`, [groups, normal])
    expect(await refusalOf(show(groups, 'brand', sales(), normal))).toMatchObject({ message: 'Chat not found.' })
    expect(await refusalOf(show(groups, 'brand'))).toMatchObject({ message: 'File not found.' })
    // Sales of brand A on brand B's chat, and A's file through B's chat.
    expect(await refusalOf(show(own, 'brand', sales([world.p1]), BRIDGE.b))).toMatchObject({ message: 'Chat not found.' })
    expect(await refusalOf(show(own, 'brand', sales(), BRIDGE.b))).toMatchObject({ message: 'File not found.' })
    // A deleted chat is gone for everyone: nothing is shown out of it.
    await replica(`UPDATE "ChatGroup" SET "deletedAt" = now(), "deletedById" = $2 WHERE id = $1`, [BRIDGE.a, world.officeId])
    expect(await refusalOf(show(own, 'brand'))).toMatchObject({ message: 'Chat not found.' })
    await replica(`UPDATE "ChatGroup" SET "deletedAt" = NULL, "deletedById" = NULL WHERE id = $1`, [BRIDGE.a])
    // Reading alone does not let it through.
    const reader = callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants: [grant(['threads.read', 'files.read', 'parties.view', 'orders.view'])], requestId: newId() })
    expect(await refusalOf(show(own, 'brand', reader))).toMatchObject({ status: 403 })
    expect((await fileRow(own)).visibility.sort()).toEqual(['FLOOR', 'OFFICE'])
  })

  it('a priced file never goes to the floor, whoever asks', async () => {
    const paper = await brandPaper('Made-up priced list.pdf')
    await replica(`UPDATE "StoredFile" SET priced = true WHERE id = $1`, [paper])
    // Without the price grain the priced file is not there at all (the money wall: "File not found."); with it, never to the floor.
    for (const caller of [sales(), officeWithFiles()]) expect(await refusalOf(show(paper, 'floor', caller))).toMatchObject({ status: 404, message: 'File not found.' })
    const seesPrices = (permissions: readonly string[]) => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants: [grant([...permissions, 'money.price'])], requestId: newId() })
    for (const caller of [seesPrices(templateOf('sales')!.permissions), seesPrices([...OFFICE_RIGHTS, 'files.manage'])]) {
      const refusal = await refusalOf(show(paper, 'floor', caller))
      expect(refusal, JSON.stringify(refusal)).toMatchObject({ status: 400, path: 'body/to' })
    }
    expect((await fileRow(paper)).visibility.sort()).toEqual(['OFFICE', 'PARTNER'])
  })

  it('not ready (held by the virus check, uploading, deleted), another customer\'s content, an office note\'s file: refused in words, nothing written', async () => {
    const paper = await bridgeFile('ATTACHMENT', 'Made-up held.pdf', 'application/pdf')
    for (const status of ['QUARANTINED', 'PENDING_UPLOAD', 'DELETED']) {
      await replica(`UPDATE "StoredFile" SET status = $2::"FileStatus" WHERE id = $1`, [paper, status])
      expect(await refusalOf(show(paper, 'brand')), status).toMatchObject({ path: 'refusal/BRIDGE_FILE_NOT_READY' })
    }
    // A copy of a file of customer B's chat.
    const source = await bridgeFile('ATTACHMENT', 'Made-up source.pdf', 'application/pdf')
    await replica(`UPDATE "StoredFile" SET "recordId" = $2 WHERE id = $1`, [source, BRIDGE.b])
    const copy = await bridgeFile('ATTACHMENT', 'Made-up copy.pdf', 'application/pdf')
    await replica(`UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, [copy, source])
    expect(await refusalOf(show(copy, 'brand'))).toMatchObject({ path: 'refusal/BRIDGE_FILE_OTHERS' })
    const note = await bridgeFile('ATTACHMENT', 'Made-up note.pdf', 'application/pdf')
    await replica(`UPDATE "StoredFile" SET visibility = '{OFFICE}', "floorSiteId" = NULL WHERE id = $1`, [note])
    for (const to of ['brand', 'floor'] as const) expect(await refusalOf(show(note, to)), to).toMatchObject({ path: 'refusal/BRIDGE_FILE_NOT_WAITING' })
    for (const id of [paper, copy, note]) expect(await auditRows(id)).toEqual([])
  })
})

describe('next round PR-11 (D2 = A): who may Show may Hide — POST /chat/bridges/:groupId/files/:fileId/hide', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const fileRow = async (id: string) => (await admin<{ version: number; visibility: string[]; partyId: string | null; floorSiteId: string | null; status: string }>(`SELECT version, visibility::text[] AS visibility, "partyId", "floorSiteId", status::text AS status FROM "StoredFile" WHERE id = $1`, [id]))[0]!
  // end-check fix: the audit log's time column is `at` (factory-db audit.prisma), it has no "createdAt".
  const auditRows = (id: string) => admin<{ actorId: string; action: string }>(`SELECT "actorId", action FROM "AuditLog" WHERE "recordId" = $1 AND action = 'files.setVisibility' ORDER BY at, id`, [id])
  const show = async (id: string, to: 'brand' | 'floor', caller = sales()) => showBridgeFile(caller, BRIDGE.a, id, { to, version: (await fileRow(id)).version }, `s5b-${newId()}`)
  const hide = async (id: string, from: 'brand' | 'floor', caller = sales(), groupId = BRIDGE.a) => hideBridgeFile(caller, groupId, id, { from, version: (await fileRow(id)).version }, `s5b-${newId()}`)
  const portalThread = async (): Promise<Json> => {
    const answer = await buyerA.get(`/portal/threads/ChatGroup/${BRIDGE.a}`)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body
  }
  const messageIn = (thread: Json, messageId: string): Json => (thread.messages as Json[]).find((one) => one.id === messageId)!
  const attachmentOf = async (messageId: string, caller = sales()) => (await readThread(caller, { type: 'ChatGroup', id: BRIDGE.a }, { limit: 50 })).messages.find((one) => one.id === messageId)!.attachments[0]
  /** A floor person's paper of A's bridge, posted by A1's team leader (a WORKER message). */
  const floorPaper = async (name: string) => {
    const id = await bridgeFile('ATTACHMENT', name, 'application/pdf')
    const posted = await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: `Made-up: ${name}`, fileIds: [id] })
    return { id, messageId: posted.messageId }
  }
  /** The brand's own paper of A's bridge, on its buyer's message (a PARTY message; office and brand read it, no floor site). */
  const brandsPaper = async (name: string) => {
    const id = await bridgeFile('ATTACHMENT', name, 'application/pdf')
    await replica(`UPDATE "StoredFile" SET visibility = '{OFFICE,PARTNER}', "partyId" = $2, "floorSiteId" = NULL WHERE id = $1`, [id, world.p1])
    const { messageId } = await command(office(), { name: 'test.bridge.hide.brandPaper', input: { id } }, async (tools) => {
      const { thread } = await ensureThread(tools, { type: 'ChatGroup', id: BRIDGE.a }, world.officeId)
      return { messageId: (await writeMessage(tools, thread, { direction: 'INBOUND', channel: 'PORTAL', author: { kind: 'PARTY', id: world.people.buyer.id, name: 'Made-up Buyer' }, bodyText: `Made-up: ${name}`, attachments: [id] })).id }
    }).then((answer) => answer.result)
    return { id, messageId }
  }

  it('Sales hides the floor\'s paper from the brand: the brand gets 404 again, the paper waits again, Show works again; two audit rows, nothing deleted', async () => {
    const { id, messageId } = await floorPaper('Made-up hide plan.pdf')
    await show(id, 'brand')
    expect((await buyerA.get(`/files/${id}`)).status).toBe(200)
    expect(await attachmentOf(messageId)).toMatchObject({ mayHide: 'brand' })
    const hidden = await hide(id, 'brand')
    expect(hidden.visibility.sort()).toEqual(['FLOOR', 'OFFICE'])
    expect(await fileRow(id)).toMatchObject({ partyId: null, floorSiteId: W.siteA1, status: 'AVAILABLE' })
    expect((await buyerA.get(`/files/${id}`)).status).toBe(404)
    expect(messageIn(await portalThread(), messageId)).toMatchObject({ attachments: [], fileWaits: true })
    expect(await attachmentOf(messageId)).toMatchObject({ waitsForOffice: true, mayShow: true })
    expect(await attachmentOf(messageId)).not.toHaveProperty('mayHide')
    // The floor still reads it; brand B never did.
    expect((await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)).messages.find((one) => one.id === messageId)!.files).toMatchObject([{ id }])
    expect((await buyerB.get(`/files/${id}`)).status).toBe(404)
    // Hidden already (another key): the same answer, nothing written; Show works again.
    expect((await hide(id, 'brand')).version).toBe(hidden.version)
    expect(await auditRows(id)).toHaveLength(2)
    await show(id, 'brand')
    expect((await buyerA.get(`/files/${id}`)).status).toBe(200)
    expect((await auditRows(id)).map((row) => row.actorId)).toEqual([world.officeId, world.officeId, world.officeId])
  })

  it('Sales hides the brand\'s paper from the floor: the floor reads it no more, the brand keeps it; the brand\'s own file is never hidden from the brand (409)', async () => {
    const { id, messageId } = await brandsPaper('Made-up hide sizes.pdf')
    await show(id, 'floor')
    expect(await attachmentOf(messageId)).toMatchObject({ mayHide: 'floor' })
    expect(await refusalOf(hide(id, 'brand'))).toMatchObject({ status: 409, path: 'refusal/BRIDGE_FILE_BRANDS_OWN' })
    const hidden = await hide(id, 'floor')
    expect(hidden.visibility.sort()).toEqual(['OFFICE', 'PARTNER'])
    expect(await fileRow(id)).toMatchObject({ partyId: world.p1, floorSiteId: null })
    expect((await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)).messages.find((one) => one.id === messageId)!.files).toEqual([])
    expect(messageIn(await portalThread(), messageId).attachments).toMatchObject([{ id }])
    expect(await attachmentOf(messageId)).toMatchObject({ waitsForFloor: true, mayShow: true })
    expect(await auditRows(id)).toHaveLength(2)
  })

  it('a floor person\'s paper is never hidden from the floor (409); a photo and a file on no message: not shown here (409); nothing written', async () => {
    const { id } = await floorPaper('Made-up hide stays.pdf')
    await show(id, 'brand')
    expect(await refusalOf(hide(id, 'floor'))).toMatchObject({ status: 409, path: 'refusal/BRIDGE_FILE_FLOORS_OWN' })
    const photo = await bridgeFile('PHOTO', 'Made-up hide photo.jpg', 'image/jpeg')
    await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), fileIds: [photo] })
    expect(await refusalOf(hide(photo, 'brand'))).toMatchObject({ status: 409, path: 'refusal/BRIDGE_FILE_NOT_SHOWN_HERE' })
    const alone = await bridgeFile('ATTACHMENT', 'Made-up hide alone.pdf', 'application/pdf')
    await show(alone, 'brand')
    expect(await refusalOf(hide(alone, 'brand'))).toMatchObject({ status: 409, path: 'refusal/BRIDGE_FILE_NOT_SHOWN_HERE' })
    expect(await auditRows(id)).toHaveLength(1)
    expect(await auditRows(photo)).toEqual([])
    expect(await auditRows(alone)).toHaveLength(1)
  })

  it('no group right: 403; Sales limited to brand B: 404 (Chat not found.); the brand\'s own door has no such route; nothing written', async () => {
    const { id } = await floorPaper('Made-up hide walls.pdf')
    await show(id, 'brand')
    const reader = callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants: [grant(['threads.read', 'files.read', 'parties.view', 'orders.view'])], requestId: newId() })
    expect(await refusalOf(hide(id, 'brand', reader))).toMatchObject({ status: 403 })
    expect(await refusalOf(hide(id, 'brand', sales([W.p3])))).toMatchObject({ status: 404, message: 'Chat not found.' })
    // A's file through B's chat: not there.
    expect(await refusalOf(hide(id, 'brand', sales(), BRIDGE.b))).toMatchObject({ status: 404 })
    expect((await buyerA.post(`/chat/bridges/${BRIDGE.a}/files/${id}/hide`, { from: 'brand', version: (await fileRow(id)).version }, idem())).status).not.toBe(200)
    expect((await fileRow(id)).visibility.sort()).toEqual(['FLOOR', 'OFFICE', 'PARTNER'])
    expect(await auditRows(id)).toHaveLength(1)
  })
})

describe('the office keeps the bridge', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the portal never adds, takes out, renames or deletes in a bridge (BRIDGE_OFFICE_PICKS)', async () => {
    const answers = [
      await buyerA.post(`/portal/chat/threads/ChatGroup/${BRIDGE.a}/people`, { userId: world.people.viewer.id }, idem()),
      await buyerA.send('DELETE', `/portal/chat/threads/ChatGroup/${BRIDGE.a}/people/${world.officeId}`, undefined, idem()),
      await buyerA.send('PATCH', `/portal/chat/groups/${BRIDGE.a}`, { version: 1, name: 'Made-up taken over' }, idem()),
      await buyerA.send('DELETE', `/portal/chat/groups/${BRIDGE.a}?version=1`, undefined, idem()),
    ]
    for (const answer of answers) {
      expect(answer.status, JSON.stringify(answer.body)).toBe(409)
      expect(JSON.stringify(answer.body)).toContain('refusal/BRIDGE_OFFICE_PICKS')
    }
    expect(await admin(`SELECT name, "deletedAt" FROM "ChatGroup" WHERE id = $1`, [BRIDGE.a])).toEqual([{ name: 'Made-up sleeves', deletedAt: null }])
  })

  it('the office takes a floor person out: ended, never deleted; a quiet line without the real name; the floor then gets 404; added again: a new row', async () => {
    await endFloorPerson(office(), BRIDGE.a, BRIDGE.memberA, `s5b-${newId()}`)
    expect(await admin(`SELECT "endedById" FROM "ChatFloorMember" WHERE id = $1`, [BRIDGE.memberA])).toEqual([{ endedById: world.officeId }])
    const [quiet] = await admin<{ eventArgs: Json }>(`SELECT m."eventArgs" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 AND m."eventKey" = 'quiet.personTakenOut'`, [BRIDGE.a])
    expect(JSON.stringify(quiet)).toContain(SHOWN)
    for (const marker of [W.lead, ...REAL_NAMES]) expect(JSON.stringify(quiet)).not.toContain(marker)
    expect(await refusalOf(floorChatMessages(lead(), `bridge:${BRIDGE.a}`))).toMatchObject({ message: 'Chat not found.' })
    const again = await addFloorPeople(office(), BRIDGE.a, { floorPeople: [{ workerId: W.lead, shownName: SHOWN }] }, `s5b-${newId()}`)
    expect(again.floorPeople.filter((person) => person.workerId === W.lead).map((person) => person.endedAt === null)).toEqual([true, false])
    expect((await floorChatMessages(lead(), `bridge:${BRIDGE.a}`)).key).toBe(`bridge:${BRIDGE.a}`)
  })

  it('the office reads the floor person\'s posts and the people list names them by the shown name too', async () => {
    const answer = await officeChatPeople(office(), { type: 'ChatGroup', id: BRIDGE.a })
    expect(answer.people.find((person) => person.key.startsWith('floor:'))).toMatchObject({ name: SHOWN, mentionable: false, mayTakeOut: false })
  })

  it('closed by the office: the floor\'s post answers CHAT_CLOSED; opened again: it goes out', async () => {
    const version = async () => (await admin<{ version: number }>(`SELECT version FROM "Thread" WHERE "recordType" = 'ChatGroup' AND "recordId" = $1`, [BRIDGE.a]))[0]!.version
    await setThreadStatus(office(), { type: 'ChatGroup', id: BRIDGE.a }, { status: 'CLOSED', version: await version() }, `s5b-${newId()}`)
    expect(await refusalOf(postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: still there?' }))).toMatchObject({ path: expect.stringContaining('CHAT_CLOSED') })
    await setThreadStatus(office(), { type: 'ChatGroup', id: BRIDGE.a }, { status: 'OPEN', version: await version() }, `s5b-${newId()}`)
    expect((await postFloorChat(lead(), `bridge:${BRIDGE.a}`, { clientEventId: clientEventId(), text: 'Made-up: back again.' })).key).toBe(`bridge:${BRIDGE.a}`)
  })

  it('the person who opened it closes it and opens it again without threads.manage (a sales person); a colleague with the same right: refused', async () => {
    const version = async () => (await admin<{ version: number }>(`SELECT version FROM "Thread" WHERE "recordType" = 'ChatGroup' AND "recordId" = $1`, [BRIDGE.a]))[0]!.version
    const salesRights = OFFICE_RIGHTS.filter((right) => right !== 'threads.manage' && right !== 'threads.groups.manage')
    const salesAs = (actorId: string) => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId, companyId: W.companyA, grants: [grant(salesRights)], requestId: newId() })
    await expect(setThreadStatus(salesAs(world.officeId), { type: 'ChatGroup', id: BRIDGE.a }, { status: 'CLOSED', version: await version() }, `s5b-${newId()}`)).rejects.toThrow()
    expect((await setBridgeStatus(salesAs(world.officeId), BRIDGE.a, { status: 'CLOSED', version: await version() }, `s5b-${newId()}`)).status).toBe('CLOSED')
    expect((await setBridgeStatus(salesAs(world.officeId), BRIDGE.a, { status: 'OPEN', version: await version() }, `s5b-${newId()}`)).status).toBe('OPEN')
    await expect(setBridgeStatus(salesAs(newId()), BRIDGE.a, { status: 'CLOSED', version: await version() }, `s5b-${newId()}`)).rejects.toThrow()
  })

  it('a deleted bridge is gone for the floor (404) and out of its list', async () => {
    const groupVersion = (await admin<{ version: number }>(`SELECT version FROM "ChatGroup" WHERE id = $1`, [BRIDGE.b]))[0]!.version
    await inTenant(h, world, (client) => client.chatGroup.update({ where: { id: BRIDGE.b }, data: { deletedAt: new Date(), deletedById: world.officeId, version: groupVersion + 1 }, select: { id: true } }))
    expect(await refusalOf(floorChatMessages(operator(), `bridge:${BRIDGE.b}`))).toMatchObject({ message: 'Chat not found.' })
    expect((await floorChatList(operator())).chats.find((chat) => chat.key === `bridge:${BRIDGE.b}`)).toBeUndefined()
  })
})
