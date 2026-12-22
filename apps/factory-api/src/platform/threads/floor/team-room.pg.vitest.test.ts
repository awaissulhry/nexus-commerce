import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor , type CommandCaller } from '../../../core/command'
import { withContextClient, type RequestContext } from '../../../core/context'
import { switchOnFloorChat } from '../../../modules/people/privacy/testing/performance-gate'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { partnerWorld, signIn, type PartnerWorld } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { createFilesRuntime, useFiles } from '../../files/service'
import { createGateway } from '../../gateway/gateway'
import { testRedis, type TestRedis } from '../../outbox/testing'
import { createSecretsService } from '../../secrets/envelope'
import { localKeyProvider } from '../../secrets/local'
import { openBridge } from '../chat/bridges'
import { listFloorRooms, openFloorRoom } from '../chat/floor-rooms'
import { postPortalReply } from '../replies'
import { postNote, readThread } from '../threads'
import { listFloorQuestions, listWaiting } from '../waiting-list'
import { floorChatList, floorChatMessages } from './read'
import { postFloorChat } from './write'

/**
 * Session 5 of the Owner round 2026-12-17, wish N24 ("a full chat for the team leader") — the team's room, the office in the floor's
 * rooms, "Office · <first name>", papers, Update / Question and the money leak, on the local stack: every base seed in one namespace
 * (seed/people: A1's team "Line 1 team" holds the operator (E1) and the team leader (E2); B1's team holds B1's operator), real portal
 * sign-ins and the partner role's row-level security; the office and the floor through the functions the routes call (the floor as a
 * device context of plant A1; the FLOOR_CHAT gate switched on by a made-up row). A second team of A1 ("Made-up team two") is written
 * here with nobody in it.
 *
 * WRITTEN, NOT RUN (Owner rule: the PG tests run once at the end, by the lead). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/floor/team-room`.
 *
 *   - the gate OFF: the team key refused as every floor chat route (409 gate/FLOOR_CHAT); the office lists no room and opens none
 *   - a member reads and writes `team:<id>` (the room made on the first post, in that transaction; its thread never a party's); another
 *     team of the same site and a team of another site: 404 "Chat not found."; no @ in a team's room
 *   - the office: lists "Floor · everybody" and the teams, opens a room, reads and writes the team's room and "Floor · everybody"; a
 *     person limited to some customers meets neither
 *   - the floor reads an office post as "Office · <first name>" (never the surname)
 *   - a PDF of the room goes with a post (FILE · PDF); a priced paper of the room never does (FILE_NOT_HERE), nor in an office note
 *   - a QUESTION waits on the office until an office person answers in that chat (a floor answer does not take it off)
 *   - a brand's message in a chat with the floor waits on the CUSTOMER side; the floor's answer takes it off
 *   - the leak: an office note in "Floor · everybody" and in a team's room is held HARD on price words ("send it anyway" does not lift
 *     it), and refused with an amount; nothing is written
 *   - floorKind never changes after the insert
 *   - the brand wall: nothing of a team's room reaches a portal door
 */

let h: Harness
let world: PartnerWorld
let buyerA: Browser
let redis: TestRedis
let localRoot: string
const NS = 's5-team-room'
const key = (name: string): string => seedUuid(NS, name)

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (test data another module writes). */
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
  siteB1: key('site:B1'),
  teamA: key('people:team:A1:L1-A'),
  teamB1: key('people:team:B1:L1-B'),
  teamTwo: newId(),
  lead: key('worker:A1:lead'),
  operator: key('worker:A1:operator'),
  leadDevice: newId(),
  operatorDevice: newId(),
}
/** The office person of the seeds is "Seed Owner": the floor reads "Office · Seed". */
const OFFICE_FIRST = 'Seed'
const SHOWN = 'Team leader · Made-up Sewing'

const officeWith = (grants: Grant[]) => callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId: world.officeId, companyId: W.companyA, grants, requestId: newId() })
const office = () => officeWith([grant(OFFICE_RIGHTS)])
/** An office person limited to one customer: the rooms reach every customer, so they are not theirs. */
const oneCustomerOffice = () => officeWith([grant(OFFICE_RIGHTS, [world.p1])])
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
const lead = () => floorAs(W.lead, W.leadDevice)
const operator = () => floorAs(W.operator, W.operatorDevice)
let events = 0
const clientEventId = () => `s5-team-${++events}-${newId().slice(0, 8)}`
const idemKey = () => `s5t-${newId()}`
const idem = () => ({ headers: { 'idempotency-key': idemKey() } })
/** A refusal as the function throws it: its code (the route maps it: not_found 404, conflict and invalid_state 409, validation_failed 400). */
const refusalOf = (work: Promise<unknown>): Promise<{ code: string | null; path: string; message: string } | null> =>
  work.then(
    () => null,
    (error: any) => ({ code: error.code ?? null, path: String(error.issues?.[0]?.path ?? ''), message: String(error.message) }),
  )
const teamKey = (teamId: string) => `team:${teamId}`
const messagesIn = async (recordType: string, recordId: string): Promise<number> =>
  (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = $1 AND t."recordId" = $2`, [recordType, recordId]))[0]!.n
const roomOfTeam = async (teamId: string): Promise<string | null> => (await admin<{ id: string }>(`SELECT id FROM "TeamRoom" WHERE "teamId" = $1`, [teamId]))[0]?.id ?? null

/**
 * A paper of a team's room, AVAILABLE, with a name that names a person: shared with the floor (as a floor upload is born) or, `priced`,
 * the office's only (a priced file never carries the FLOOR mark).
 */
async function roomPaper(roomId: string, contentType: string, priced: boolean): Promise<string> {
  const id = newId()
  const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
  await admin(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "availableAt", priced)
     VALUES ($1, $2, $3, 'TeamRoom', $4, 'ATTACHMENT', 'Made-up Mario Bianchi plan.pdf', $5, 100, $6, $7, $8, 'AVAILABLE', $9::"FileAudience"[], $10, now(), $11)`,
    [id, world.tenantId, W.companyA, roomId, contentType, createHash('sha256').update(id).digest('hex'), store, `t/${world.tenantId}/c/${W.companyA}/2026/${newId()}`, priced ? '{OFFICE}' : '{OFFICE,FLOOR}', priced ? null : W.siteA1, priced],
  )
  return id
}

let gateOff: (() => Promise<void>) | null = null

beforeAll(async () => {
  h = await startHarness('s5_team_room')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  // A1's second team, with nobody in it (the operator and the leader are in "Line 1 team" only).
  await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name, status) VALUES ($1, $2, $3, $4, 'MU-TWO', 'Made-up team two', 'ACTIVE')`, [W.teamTwo, world.tenantId, W.companyA, W.siteA1])
  // The two floor devices (the leader's and the operator's tablets at A1).
  for (const [deviceId, name] of [[W.leadDevice, 'Made-up leader tablet'], [W.operatorDevice, 'Made-up operator tablet']] as const) {
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', $5, 'TABLET', 'ACTIVE', now())`, [deviceId, world.tenantId, W.companyA, W.siteA1, name])
  }
  // The team leader acknowledged the notice too (a copy of the operator's, as floor-chat.pg does), so A1 names them in a message.
  await admin(
    'INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2 AND NOT EXISTS (SELECT 1 FROM "WorkerNoticeAck" b WHERE b."workerId" = $1 AND b."noticeId" = a."noticeId")',
    [W.lead, W.operator],
  )
  // The tenant's file store at test rates and the files runtime on a local folder, as floor-chat.pg sets them (a paper's short link).
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [world.tenantId])
  redis = testRedis()
  const connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-team-room-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  buyerA = await signIn(h, world, world.people.buyer)
}, 900_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  await gateOff?.()
  useFiles(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await redis?.cleanup()
  await h?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('the gate OFF (every site starts closed)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the team key is refused as every floor chat route (409 gate/FLOOR_CHAT); the office lists no room of A1 and opens none (409 in words)', async () => {
    expect(await refusalOf(floorChatMessages(lead(), teamKey(W.teamA)))).toMatchObject({ path: 'gate/FLOOR_CHAT' })
    expect(await refusalOf(postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: hello team' }))).toMatchObject({ path: 'gate/FLOOR_CHAT' })
    expect((await listFloorRooms(office(), { siteId: W.siteA1 })).rooms).toEqual([])
    expect(await refusalOf(openFloorRoom(office(), { teamId: W.teamA }, idemKey()))).toMatchObject({ path: 'refusal/FLOOR_ROOM_CLOSED' })
    expect(await roomOfTeam(W.teamA)).toBeNull()
  })
})

describe('the team\'s room on the floor', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  beforeAll(async () => {
    gateOff = await switchOnFloorChat((sql, values) => h.db.admin.query(sql, values as unknown[]), { tenantId: world.tenantId, companyId: W.companyA, siteId: W.siteA1, byId: world.officeId })
  })

  it('a member lists their team\'s room (its name), never another team\'s', async () => {
    const { chats } = await floorChatList(lead())
    const row = chats.find((chat) => chat.key === teamKey(W.teamA))
    expect(row).toMatchObject({ kind: 'TEAM', title: 'Line 1 team', sub: null, basketId: null })
    expect(chats.find((chat) => chat.key === teamKey(W.teamTwo))).toBeUndefined()
    expect(chats.find((chat) => chat.key === teamKey(W.teamB1))).toBeUndefined()
  })

  it('the first post makes the room (one per team, its thread never a party\'s); the other member reads it; a resend is made once', async () => {
    const clientId = clientEventId()
    const first = await postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientId, text: 'Made-up: line 1 starts at 7 tomorrow' })
    const again = await postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientId, text: 'Made-up: line 1 starts at 7 tomorrow' })
    expect(again.messageId).toBe(first.messageId)
    const rooms = await admin(`SELECT id, "companyId", "siteId" FROM "TeamRoom" WHERE "teamId" = $1`, [W.teamA])
    expect(rooms).toEqual([{ id: expect.any(String), companyId: W.companyA, siteId: W.siteA1 }])
    const [row] = await admin(`SELECT t."recordType", t."recordId", t."partyId", m.direction::text AS direction, m.audience::text AS audience, m.channel::text AS channel, m."partyId" AS "messageParty", m."authorKind"::text AS "authorKind" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE m.id = $1`, [first.messageId])
    expect(row).toMatchObject({ recordType: 'TeamRoom', recordId: rooms[0]!.id, partyId: null, direction: 'INTERNAL_NOTE', audience: 'OFFICE', channel: 'APP', messageParty: null, authorKind: 'WORKER' })
    const read = await floorChatMessages(operator(), teamKey(W.teamA))
    expect(read.messages.find((message) => message.id === first.messageId)).toMatchObject({ text: 'Made-up: line 1 starts at 7 tomorrow', floorKind: null })
  })

  it('404 "Chat not found." for another team of the same site, a team of another site, an unknown team; nothing is made', async () => {
    for (const teamId of [W.teamTwo, W.teamB1, newId()]) {
      expect(await refusalOf(floorChatMessages(lead(), teamKey(teamId))), teamId).toMatchObject({ code: 'not_found', message: 'Chat not found.' })
      expect(await refusalOf(postFloorChat(lead(), teamKey(teamId), { clientEventId: clientEventId(), text: 'Made-up: hello' })), teamId).toMatchObject({ code: 'not_found', message: 'Chat not found.' })
      expect(await roomOfTeam(teamId)).toBeNull()
    }
  })

  it('no @ in a team\'s room (NO_MENTION_TEAM); price words refused as on every floor chat', async () => {
    expect(await refusalOf(postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: please look', mention: 'DESIGNER' }))).toMatchObject({ path: expect.stringContaining('NO_MENTION_TEAM') })
    expect(await refusalOf(postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: it costs € 12,50 a piece' }))).toMatchObject({ path: expect.stringContaining('FLOOR_PRICE') })
  })
})

describe('the office in the floor\'s rooms', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('lists "Floor · everybody" of A1 first, then its active teams by name; nothing of a closed site; no right of its own', async () => {
    const { rooms } = await listFloorRooms(office())
    const ofA1 = rooms.filter((room) => room.site.id === W.siteA1)
    expect(ofA1[0]).toMatchObject({ kind: 'EVERYBODY', recordType: 'FloorRoom', team: null, mayWrite: true })
    const teams = ofA1.filter((room) => room.kind === 'TEAM')
    expect(teams.map((room) => room.team!.name)).toEqual(expect.arrayContaining(['Line 1 team', 'Made-up team two']))
    expect(teams.find((room) => room.team!.id === W.teamA)).toMatchObject({ recordType: 'TeamRoom', recordId: await roomOfTeam(W.teamA), last: { authorKind: 'WORKER', floorKind: null, erased: false } })
    expect(teams.find((room) => room.team!.id === W.teamTwo)).toMatchObject({ recordId: null, last: null, unread: 0 })
    // B1's gate is off: none of its rooms.
    expect(rooms.find((room) => room.site.id === W.siteB1)).toBeUndefined()
  })

  it('opens a room (201 made, 200 found), reads and writes the team\'s room and "Floor · everybody"; the floor reads "Office · Seed"', async () => {
    const opened = await openFloorRoom(office(), { siteId: W.siteA1 }, idemKey())
    expect(opened.recordType).toBe('FloorRoom')
    expect((await openFloorRoom(office(), { siteId: W.siteA1 }, idemKey())).created).toBe(false)
    const teamRoom = (await roomOfTeam(W.teamA))!
    expect(await openFloorRoom(office(), { teamId: W.teamA }, idemKey())).toEqual({ recordType: 'TeamRoom', recordId: teamRoom, created: false })
    // Reads the team's room as its thread.
    const page = await readThread(office(), { type: 'TeamRoom', id: teamRoom }, { limit: 50 })
    expect(JSON.stringify(page)).toContain('Made-up: line 1 starts at 7 tomorrow')
    // Writes in both.
    await postNote(office(), { type: 'TeamRoom', id: teamRoom }, { body: 'Made-up: the office says well done, line 1' }, idemKey())
    await postNote(office(), { type: 'FloorRoom', id: opened.recordId }, { body: 'Made-up: the canteen opens at noon' }, idemKey())
    for (const [chat, words] of [[teamKey(W.teamA), 'Made-up: the office says well done, line 1'], ['everybody', 'Made-up: the canteen opens at noon']] as const) {
      const read = await floorChatMessages(lead(), chat)
      expect(read.messages.find((message) => message.text === words), chat).toMatchObject({ face: 'OFFICE', name: OFFICE_FIRST })
      expect(JSON.stringify(read), chat).not.toContain('Seed Owner')
      expect(JSON.stringify(read), chat).not.toContain(world.officeId)
    }
    // The list row's last message as the floor reads it: the office's first name too.
    const { chats } = await floorChatList(lead())
    expect(chats.find((chat) => chat.key === teamKey(W.teamA))?.last).toMatchObject({ face: 'OFFICE', name: OFFICE_FIRST })
  })

  it('a person limited to some customers meets no room: none listed, 404 on opening, 404 on the thread', async () => {
    expect((await listFloorRooms(oneCustomerOffice())).rooms).toEqual([])
    expect(await refusalOf(openFloorRoom(oneCustomerOffice(), { teamId: W.teamA }, idemKey()))).toMatchObject({ code: 'not_found' })
    expect(await refusalOf(readThread(oneCustomerOffice(), { type: 'TeamRoom', id: (await roomOfTeam(W.teamA))! }, { limit: 50 }))).toMatchObject({ code: 'not_found' })
  })

  it('opening the room of a team with nobody in it is the office\'s (201); it stays one room', async () => {
    const made = await openFloorRoom(office(), { teamId: W.teamTwo }, idemKey())
    expect(made).toMatchObject({ recordType: 'TeamRoom', created: true })
    expect((await openFloorRoom(office(), { teamId: W.teamTwo }, idemKey())).created).toBe(false)
    expect(await admin(`SELECT id FROM "TeamRoom" WHERE "teamId" = $1`, [W.teamTwo])).toHaveLength(1)
    // Still not the floor's: nobody of the operator's team reads it.
    expect(await refusalOf(floorChatMessages(operator(), teamKey(W.teamTwo)))).toMatchObject({ code: 'not_found', message: 'Chat not found.' })
  })
})

describe('papers in a team\'s room', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a PDF shared with the floor goes with a post: FILE · PDF, never its name; a priced paper never goes (FILE_NOT_HERE), nothing written', async () => {
    const room = (await roomOfTeam(W.teamA))!
    const pdf = await roomPaper(room, 'application/pdf', false)
    const posted = await postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: the new cutting plan', fileIds: [pdf] })
    const read = await floorChatMessages(operator(), teamKey(W.teamA))
    const message = read.messages.find((one) => one.id === posted.messageId)!
    expect(message).toMatchObject({ kind: 'FILE', files: [{ id: pdf, kind: 'FILE', type: 'PDF', seconds: null }] })
    expect(JSON.stringify(read)).not.toContain('Mario')
    expect(JSON.stringify(read)).not.toMatch(/"priced"\s*:/)
    const before = await messagesIn('TeamRoom', room)
    const priced = await roomPaper(room, 'application/pdf', true)
    expect(await refusalOf(postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: the price list', fileIds: [priced] }))).toMatchObject({ path: expect.stringContaining('FILE_NOT_HERE') })
    // The office's note in the room: the same paper refused in words (share it with the floor first; a priced one never is).
    expect(await refusalOf(postNote(office(), { type: 'TeamRoom', id: room }, { body: 'Made-up: see the paper', attachments: [priced] }, idemKey()))).toMatchObject({ code: 'validation_failed', path: 'body/attachments/0' })
    expect(await messagesIn('TeamRoom', room)).toBe(before)
  })
})

describe('Update · Question', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a QUESTION waits on the office until an office person answers in that chat; a floor answer does not take it off', async () => {
    const room = (await roomOfTeam(W.teamA))!
    const update = await postFloorChat(operator(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: machine 4 is fixed', floorKind: 'UPDATE' })
    const question = await postFloorChat(operator(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: do we start the red ones today?', floorKind: 'QUESTION' })
    const read = await floorChatMessages(lead(), teamKey(W.teamA))
    expect(read.messages.find((one) => one.id === update.messageId)).toMatchObject({ floorKind: 'UPDATE' })
    expect(read.messages.find((one) => one.id === question.messageId)).toMatchObject({ floorKind: 'QUESTION' })
    const waiting = async () => (await listFloorQuestions(office(), { siteId: W.siteA1 })).rows.map((row) => row.messageId)
    expect(await waiting()).toContain(question.messageId)
    expect(await waiting()).not.toContain(update.messageId)
    const row = (await listFloorQuestions(office(), { siteId: W.siteA1 })).rows.find((one) => one.messageId === question.messageId)
    expect(row).toMatchObject({ recordType: 'TeamRoom', recordId: room, excerpt: 'Made-up: do we start the red ones today?', basketCode: null })
    // A person limited to some customers: not theirs.
    expect((await listFloorQuestions(oneCustomerOffice(), { siteId: W.siteA1 })).rows.map((one) => one.messageId)).not.toContain(question.messageId)
    // The leader answers: still waiting on the office.
    await postFloorChat(lead(), teamKey(W.teamA), { clientEventId: clientEventId(), text: 'Made-up: I think so' })
    expect(await waiting()).toContain(question.messageId)
    // An office person answers in that chat: off the list.
    await postNote(office(), { type: 'TeamRoom', id: room }, { body: 'Made-up: yes, start the red ones' }, idemKey())
    expect(await waiting()).not.toContain(question.messageId)
  })

  it('floorKind never changes after the insert (Message_append_only); never on a conversation that is not the floor\'s (Message_floor_kind)', async () => {
    const question = await postFloorChat(operator(), 'everybody', { clientEventId: clientEventId(), text: 'Made-up: who has the key?', floorKind: 'QUESTION' })
    await expect(admin(`UPDATE "Message" SET "floorKind" = 'UPDATE' WHERE id = $1`, [question.messageId])).rejects.toThrow()
    await expect(admin(`UPDATE "Message" SET "floorKind" = NULL WHERE id = $1`, [question.messageId])).rejects.toThrow()
    expect(await admin(`SELECT "floorKind"::text AS "floorKind" FROM "Message" WHERE id = $1`, [question.messageId])).toEqual([{ floorKind: 'QUESTION' }])
    // A sales order's office note never says what a floor post is.
    const [order] = await admin<{ threadId: string }>(`SELECT t.id AS "threadId" FROM "Thread" t WHERE t."tenantId" = $1 AND t."recordType" = 'SalesOrder' LIMIT 1`, [world.tenantId])
    if (order) {
      await expect(
        admin(`INSERT INTO "Message" (id, "tenantId", "threadId", direction, audience, channel, "authorKind", "authorId", "authorName", "bodyText", "floorKind", at, "createdAt") VALUES ($1, $2, $3, 'INTERNAL_NOTE', 'OFFICE', 'APP', 'USER', $4, 'Made-up Office', 'Made-up: not a floor post', 'QUESTION', now(), now())`, [newId(), world.tenantId, order.threadId, world.officeId]),
      ).rejects.toThrow(/what a floor post is/)
    }
  })
})

describe('a chat with the brand and the floor (a floor bridge) in the office\'s waiting list', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the brand wrote last: it waits on the CUSTOMER side; the floor\'s answer takes it off; a floor QUESTION there waits until the office answers', async () => {
    const opened = await openBridge(office(), { partyId: world.p1, name: 'Made-up waiting bridge', people: [world.people.buyer.id], floorPeople: [{ workerId: W.lead, shownName: SHOWN }] }, idemKey())
    const groupId = opened.group.key.recordId
    const waitingIds = async () => (await listWaiting(office(), { side: 'CUSTOMER', limit: 100 })).rows.filter((row) => row.recordType === 'ChatGroup').map((row) => row.recordId)
    expect((await buyerA.post(`/portal/threads/ChatGroup/${groupId}/messages`, { body: 'Made-up: when are the sleeves ready?' }, idem())).status).toBe(201)
    expect(await waitingIds()).toContain(groupId)
    // Every chat group that waits is a floor bridge (a plain group never waits).
    for (const id of await waitingIds()) expect(await admin(`SELECT 1 FROM "ChatFloorBridge" WHERE "groupId" = $1`, [id]), id).toHaveLength(1)
    // A person limited to another customer does not see it.
    expect((await listWaiting(officeWith([grant(OFFICE_RIGHTS, [world.p2])]), { side: 'CUSTOMER', limit: 100 })).rows.map((row) => row.recordId)).not.toContain(groupId)
    // The floor answers (OUTBOUND): off the list.
    await postFloorChat(lead(), `bridge:${groupId}`, { clientEventId: clientEventId(), text: 'Made-up: on Friday' })
    expect(await waitingIds()).not.toContain(groupId)
    // A floor QUESTION in the bridge waits on the office; the brand's answer does not take it off, the office's does.
    const question = await postFloorChat(lead(), `bridge:${groupId}`, { clientEventId: clientEventId(), text: 'Made-up: which label goes inside?', floorKind: 'QUESTION' })
    const questions = async () => (await listFloorQuestions(office())).rows.map((row) => row.messageId)
    expect(await questions()).toContain(question.messageId)
    expect((await buyerA.post(`/portal/threads/ChatGroup/${groupId}/messages`, { body: 'Made-up: the black one' }, idem())).status).toBe(201)
    expect(await questions()).toContain(question.messageId)
    await postPortalReply(office(), { type: 'ChatGroup', id: groupId }, { body: 'Made-up: the black one, as the brand says' }, idemKey())
    expect(await questions()).not.toContain(question.messageId)
  })
})

describe('the leak: an office note in a room the floor reads', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('price words held HARD in "Floor · everybody" and in a team\'s room ("send it anyway" does not lift it); an amount refused; nothing written', async () => {
    const floorRoom = (await admin<{ id: string }>(`SELECT id FROM "FloorRoom" WHERE "siteId" = $1`, [W.siteA1]))[0]!.id
    const teamRoom = (await roomOfTeam(W.teamA))!
    for (const [type, id] of [['FloorRoom', floorRoom], ['TeamRoom', teamRoom]] as const) {
      const before = await messagesIn(type, id)
      expect(await refusalOf(postNote(office(), { type, id }, { body: 'Made-up: the price is € 45,00 each.' }, idemKey())), type).toMatchObject({ code: 'conflict', path: 'refusal/FLOOR_PRICE' })
      expect(await refusalOf(postNote(office(), { type, id }, { body: 'Made-up: the price is € 45,00 each.', pricesInWordsOk: true }, idemKey())), type).toMatchObject({ code: 'conflict', path: 'refusal/FLOOR_PRICE' })
      expect(await refusalOf(postNote(office(), { type, id }, { body: 'Made-up: agreed', amount: { value: 45_00, currency: 'EUR' } }, idemKey())), type).toMatchObject({ code: 'validation_failed', path: 'body/amount' })
      expect(await messagesIn(type, id), type).toBe(before)
    }
    // The floor never read any of it.
    for (const chat of ['everybody', teamKey(W.teamA)]) expect(JSON.stringify(await floorChatMessages(lead(), chat))).not.toContain('45,00')
  })
})

describe('the brand wall: nothing of a team\'s room reaches a portal door', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the thread, a post, the conversation list, the count and the search: 404 or nothing; never a word or an id of the room', async () => {
    const room = (await roomOfTeam(W.teamA))!
    expect((await buyerA.get(`/portal/threads/TeamRoom/${room}`)).status).toBe(404)
    expect((await buyerA.post(`/portal/threads/TeamRoom/${room}/messages`, { body: 'Made-up: hello team' }, idem())).status).toBe(404)
    const reads = [
      await buyerA.get('/portal/chat/conversations?tab=ALL&limit=50'),
      await buyerA.get('/portal/chat/count'),
      await buyerA.get(`/portal/chat/search?q=${encodeURIComponent('line 1')}`),
    ]
    const text = JSON.stringify(reads.map((read) => read.body))
    for (const marker of [room, W.teamA, 'Line 1 team', 'Made-up: line 1 starts', 'well done, line 1', 'red ones']) expect(text, marker).not.toContain(marker)
    // No message of a team's room was ever shared (NOT_SHAREABLE: writeMessage refuses a shared one).
    expect(await admin(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'TeamRoom' AND m.audience = 'PARTNER'`)).toEqual([{ n: 0 }])
  })
})
