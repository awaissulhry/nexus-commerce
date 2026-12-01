import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { chatThumbnails } from './thumbnails'
import { announceVoice } from './voice'
import { postNote, readThread } from '../threads'
import { adminOf, everywhere, fileOf, idOf, keysOf, officeAs, onlyParty, OWNER, planted, portalAs, SALES, s3World, type S3World } from './testing/s3-world'

/**
 * owr-s1-3 s3.3 — the chat's voice messages and small previews (S1-contract § 4), on the local stack through the real app: the office's
 * voice route as its service, the portal's composer files route and the thumbnails through a signed-in browser. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/threads/chat/voice`. Written, not run (the Owner's rule: the end run runs it).
 */

let h: Harness
let world: S3World
let buyer: Browser
let designer: Browser
let buyerB: Browser
let order = ''
let order2 = ''

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const voiceBody = (seconds: number, audience: 'OFFICE' | 'PARTNER' = 'OFFICE') => ({ originalName: 'voice.webm', contentType: 'audio/webm' as const, sizeBytes: 2048, sha256: sha(newId()), durationSeconds: seconds, audience })
const portalFile = (browser: Browser, type: string, id: string, body: Record<string, unknown>) => browser.post(`/portal/threads/${type}/${id}/files`, body, { headers: { 'idempotency-key': `s3v-${newId()}` } })
const portalPost = (browser: Browser, type: string, id: string, body: Record<string, unknown>, key: string) => browser.send('POST', `/portal/threads/${type}/${id}/messages`, body, { headers: { 'idempotency-key': key } })

/** Many of the party's own uploads on a record at once (made by the system for the portal: createdById null). */
async function manyFiles(recordType: string, recordId: string, count: number, kind: 'DOCUMENT' | 'AUDIO'): Promise<void> {
  const store = (await adminOf(h)<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
  await planted(h, [
    {
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt")
            SELECT gen_random_uuid(), $1::uuid, $2::uuid, $3::text, $4::uuid, $5::text::"FileKind", 'Made-up ' || n, CASE WHEN $5::text = 'AUDIO' THEN 'audio/webm' ELSE 'application/pdf' END, 100, md5(n::text || $4::text) || md5($4::text || n::text),
                   $6::uuid, 't/' || $1::text || '/c/' || $2::text || '/2026/' || gen_random_uuid(), 'AVAILABLE', ARRAY['OFFICE','PARTNER']::"FileAudience"[], $7::uuid, now()
              FROM generate_series(1, $8::int) AS n`, // owr-s1-22: each parameter cast once (one type per parameter: "inconsistent types deduced")
      values: [world.tenantId, world.companyA, recordType, recordId, kind, store, world.p1, count],
    },
  ])
}

beforeAll(async () => {
  h = await startHarness('owr_s1_3_voice')
  h.clock.set(new Date())
  freshGuard(h)
  world = await s3World(h, 's3voice')
  buyer = await portalAs(h, world, world.people.buyer)
  designer = await portalAs(h, world, world.p1Designer)
  buyerB = await portalAs(h, world, world.p3Buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  order2 = await idOf(h, world, 'SalesOrder', 'SEED-SO-0002')
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-s1-3 s3.3 voice messages', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('office voice of 120 s → 201 AUDIO; 121 s → 400 VOICE_TOO_LONG', async () => {
    const owner = officeAs(h, world, world.office.owner, everywhere(OWNER))
    const ok = await announceVoice(owner, { type: 'SalesOrder', id: order }, voiceBody(120))
    expect(ok.file.kind).toBe('AUDIO')
    const row = (await adminOf(h)<{ kind: string; visibility: string[] }>(`SELECT kind::text, visibility::text[] FROM "StoredFile" WHERE id = $1`, [ok.file.id]))[0]!
    expect(row).toMatchObject({ kind: 'AUDIO', visibility: ['OFFICE'] })
    const refused = await announceVoice(owner, { type: 'SalesOrder', id: order }, voiceBody(121)).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(DomainError)
    expect((refused as DomainError).issues?.[0]).toMatchObject({ path: 'refusal/VOICE_TOO_LONG', message: 'A voice message runs at most 120 seconds.' })
  })

  it('an office voice for the customer is shared with the order’s party only', async () => {
    const owner = officeAs(h, world, world.office.owner, everywhere(OWNER))
    const shared = await announceVoice(owner, { type: 'SalesOrder', id: order }, voiceBody(30, 'PARTNER'))
    const row = (await adminOf(h)<{ partyId: string; visibility: string[] }>(`SELECT "partyId"::text AS "partyId", visibility::text[] FROM "StoredFile" WHERE id = $1`, [shared.file.id]))[0]!
    expect(row).toEqual({ partyId: world.p1, visibility: ['OFFICE', 'PARTNER'] })
    // An office person limited to customer B reaches nothing of customer A's order: not found, nothing announced.
    const salesB = officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3))
    const before = (await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordId" = $1 AND kind = 'AUDIO'`, [order]))[0]!.n
    await expect(announceVoice(salesB, { type: 'SalesOrder', id: order }, voiceBody(10, 'PARTNER'))).rejects.toMatchObject({ code: 'not_found', message: 'Chat not found.' })
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordId" = $1 AND kind = 'AUDIO'`, [order]))[0]!.n).toBe(before)
  })

  it('a portal person without "Can upload" (portal.upload) is refused: 403 NO_UPLOAD, nothing filed', async () => {
    // owr-s1-22: the wall stays proven — the buyer's upload right ended (read live on each request), then given back.
    const ended = await adminOf(h)<{ id: string }>(`UPDATE "RoleAssignment" SET "endedAt" = now() WHERE "userId" = $1 AND "roleId" = (SELECT id FROM "Role" WHERE "tenantId" = $2 AND key = 'partner-upload') AND "endedAt" IS NULL RETURNING id`, [world.people.buyer.id, world.tenantId])
    expect(ended).toHaveLength(1)
    try {
      const before = (await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordId" = $1`, [order]))[0]!.n
      const refused = await portalFile(buyer, 'SalesOrder', order, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: sha(newId()), durationSeconds: 5 })
      expect(refused.status).toBe(403)
      expect(JSON.stringify(refused.body)).toContain('refusal/NO_UPLOAD')
      expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "StoredFile" WHERE "recordId" = $1`, [order]))[0]!.n).toBe(before)
    } finally {
      await adminOf(h)(`UPDATE "RoleAssignment" SET "endedAt" = NULL WHERE id = $1`, [ended[0]!.id])
    }
  })

  it('portal audio is filed AUDIO and needs its length', async () => {
    const answer = await portalFile(buyer, 'SalesOrder', order, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: sha(newId()), durationSeconds: 40 })
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    expect(answer.body.file.kind).toBe('AUDIO')
    const missing = await portalFile(buyer, 'SalesOrder', order, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: sha(newId()) })
    expect(missing.status).toBe(400)
    expect(JSON.stringify(missing.body)).toContain('refusal/VOICE_TOO_LONG')
    const long = await portalFile(buyer, 'SalesOrder', order, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: sha(newId()), durationSeconds: 121 })
    expect(long.status).toBe(400)
    expect(JSON.stringify(long.body)).toContain('refusal/VOICE_TOO_LONG')
  })

  it('with 50 portal files on the record a voice still goes up; the 51st plain file → 409 TOO_MANY_FILES', async () => {
    await manyFiles('SalesOrder', order2, 50, 'DOCUMENT')
    const voice = await portalFile(buyer, 'SalesOrder', order2, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: sha(newId()), durationSeconds: 12 })
    expect(voice.status, JSON.stringify(voice.body)).toBe(201)
    const plain = await portalFile(buyer, 'SalesOrder', order2, { originalName: 'more.pdf', contentType: 'application/pdf', sizeBytes: 2048, sha256: sha(newId()) })
    expect(plain.status).toBe(409)
    expect(JSON.stringify(plain.body)).toContain('refusal/TOO_MANY_FILES')
  })

  it('voice cap → 409 TOO_MANY_VOICE', async () => {
    const request = (await adminOf(h)<{ id: string }>(`SELECT id FROM "SalesOrder" WHERE "tenantId" = $1 AND "partyId" = $2 AND id NOT IN ($3, $4) ORDER BY number LIMIT 1`, [world.tenantId, world.p1, order, order2]))[0]
    const target = request?.id ?? order
    await manyFiles('SalesOrder', target, 200, 'AUDIO')
    const answer = await portalFile(buyer, 'SalesOrder', target, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: sha(newId()), durationSeconds: 5 })
    expect(answer.status).toBe(409)
    expect(JSON.stringify(answer.body)).toContain('refusal/TOO_MANY_VOICE')
    expect(JSON.stringify(answer.body)).toContain('200')
  })

  // owr-s1-23 (look r6 r7 cv-C3; the lead's yes 2026-12-01): a chat voice note keeps the length its upload announced, in whole seconds,
  // in StoredFile.durationSeconds (the column of owr-s5-9). It replaces owr-s1-3's 'no length is stored'. The office's thread read
  // answers it as the attachment's `seconds`; owr-s1-25 (the Owner's 2A, 2026-12-01 23:19): the portal's read too, for a voice note it
  // may play — and still nothing of a voice note it may not see (an office note's; another customer's order).
  it('owr-s1-23 / s1-25: a voice keeps its length; the office and the portal read `seconds`; the walls hold', async () => {
    const owner = officeAs(h, world, world.office.owner, everywhere(OWNER))
    const office = await announceVoice(owner, { type: 'SalesOrder', id: order }, voiceBody(77))
    const portal = await portalFile(buyer, 'SalesOrder', order, { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: sha(newId()), durationSeconds: 7.6 })
    expect(portal.status, JSON.stringify(portal.body)).toBe(201)
    // The announce answers say no length (only the file keeps it).
    for (const answer of [office, portal.body]) {
      expect(keysOf(answer).has('durationSeconds')).toBe(false)
      expect(keysOf(answer).has('seconds')).toBe(false)
    }
    const rows = await adminOf(h)<{ id: string; durationSeconds: number | null }>(`SELECT id, "durationSeconds" FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [[office.file.id, portal.body.file.id]])
    expect(Object.fromEntries(rows.map((row) => [row.id, row.durationSeconds]))).toEqual({ [office.file.id]: 77, [portal.body.file.id]: 8 })
    // The uploads arrived (the store's complete step is not this test's): both files AVAILABLE.
    await adminOf(h)(`UPDATE "StoredFile" SET status = 'AVAILABLE', "availableAt" = now() WHERE id = ANY($1::uuid[])`, [[office.file.id, portal.body.file.id]])
    const theirs = await portalPost(buyer, 'SalesOrder', order, { body: 'Made-up: a voice note.', attachments: [portal.body.file.id] }, `s1-23-${newId()}`)
    expect(theirs.status, JSON.stringify(theirs.body)).toBe(201)
    const ours = await postNote(owner, { type: 'SalesOrder', id: order }, { body: 'Made-up: a voice note.', attachments: [office.file.id] }, `s1-23-${newId()}`)
    // The office reads both lengths.
    const page = await readThread(owner, { type: 'SalesOrder', id: order }, { limit: 50 })
    const fileIn = (messageId: string, fileId: string) => page.messages.find((message) => message.id === messageId)?.attachments.find((file) => file.id === fileId)
    expect(fileIn(ours.message.id, office.file.id)).toMatchObject({ id: office.file.id, kind: 'AUDIO', seconds: 77 })
    expect(fileIn(theirs.body.message.id, portal.body.file.id)).toMatchObject({ id: portal.body.file.id, kind: 'AUDIO', seconds: 8 })
    // owr-s1-25: the portal reads its own voice note's length — and the office note's voice nowhere (the office note stays the office's).
    const read = await buyer.get(`/portal/threads/SalesOrder/${order}`)
    expect(read.status).toBe(200)
    const mine = read.body.messages.find((message: { id: string }) => message.id === theirs.body.message.id)
    expect(mine?.attachments).toEqual([expect.objectContaining({ id: portal.body.file.id, seconds: 8 })])
    expect(keysOf(read.body).has('durationSeconds')).toBe(false)
    expect(JSON.stringify(read.body)).not.toContain(office.file.id)
    expect(read.body.messages.some((message: { id: string }) => message.id === ours.message.id)).toBe(false)
    // The wall: customer B reads nothing of this order's chat — no message, no file, no length.
    const other = await buyerB.get(`/portal/threads/SalesOrder/${order}`)
    expect(other.status).toBe(404)
    expect(JSON.stringify(other.body)).not.toContain(portal.body.file.id)
    expect(keysOf(other.body).has('seconds')).toBe(false)
  })
})

describe('owr-s1-3 s3.3 small previews', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('thumbnails: a priced photo for a portal Designer → url null; customer B’s file id → url null; a group photo for a non-member → null', async () => {
    const photo = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'PHOTO', partyId: world.p1 })
    const priced = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'PHOTO', partyId: world.p1, priced: true })
    // The buyer (the price grain) sees both small previews; the Designer only the plain one.
    const seen = await buyer.post('/portal/chat/thumbnails', { fileIds: [photo, priced] })
    expect(seen.status, JSON.stringify(seen.body)).toBe(200)
    expect(seen.body.items.map((item: { url: string | null }) => item.url !== null)).toEqual([true, true])
    const locked = await designer.post('/portal/chat/thumbnails', { fileIds: [photo, priced] })
    expect(locked.body.items.map((item: { fileId: string; url: string | null }) => [item.fileId, item.url !== null])).toEqual([[photo, true], [priced, false]])
    // Customer B: A's file id answers null, as an unknown id does (nothing says it exists).
    const other = await buyerB.post('/portal/chat/thumbnails', { fileIds: [photo, newId()] })
    expect(other.body.items).toEqual([{ fileId: photo, url: null, expiresAt: null }, expect.objectContaining({ url: null, expiresAt: null })])
    // The office: an office person limited to customer B reaches none of A's pictures; the owner reaches them.
    expect((await chatThumbnails(officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3)), { fileIds: [photo] })).items[0]!.url).toBeNull()
    expect((await chatThumbnails(officeAs(h, world, world.office.owner, everywhere(OWNER)), { fileIds: [photo] })).items[0]!.url).not.toBeNull()
    // A group's photo: P1's viewer is no member and holds no portal.chatGroups.manage — null (the group wall).
    const group = (await adminOf(h)<{ id: string }>(`SELECT id FROM "ChatGroup" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY "createdAt" LIMIT 1`, [world.tenantId, world.p1]))[0]!.id
    const groupPhoto = await fileOf(h, world, { type: 'ChatGroup', id: group }, { kind: 'PHOTO', partyId: world.p1 })
    const viewer = await portalAs(h, world, world.people.viewer)
    expect((await viewer.post('/portal/chat/thumbnails', { fileIds: [groupPhoto] })).body.items[0].url).toBeNull()
    // The buyer reads every group of its party (portal.chatGroups.manage, D2 a): the group's photo has its small preview.
    const own = await buyer.post('/portal/chat/thumbnails', { fileIds: [groupPhoto] })
    expect(own.status, JSON.stringify(own.body)).toBe(200) // owr-s1-22: say the answer when it is not one
    expect(own.body.items[0].url).not.toBeNull()
    expect((await buyerB.post('/portal/chat/thumbnails', { fileIds: [groupPhoto] })).body.items[0].url).toBeNull()
  })

  it('a file asked twice is refused in words; not a picture → null', async () => {
    const doc = await fileOf(h, world, { type: 'SalesOrder', id: order }, { kind: 'DOCUMENT', partyId: world.p1 })
    expect((await buyer.post('/portal/chat/thumbnails', { fileIds: [doc, doc] })).status).toBe(400)
    expect((await buyer.post('/portal/chat/thumbnails', { fileIds: [doc] })).body.items[0].url).toBeNull()
  })
})
