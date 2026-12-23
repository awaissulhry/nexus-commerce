import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { localFileStore } from '../../../adapters/local-files/local'
import type { SessionContext } from '../../../core/context'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { startFloorDay, type FloorDay, type Json } from '../../production/testing/floor-day-world'

/**
 * The designer's answer belongs to the basket that was asked for: the worker reads the words and the picture there; the other basket of the
 * same work order shows neither. The app's real routes on a throwaway PostgreSQL
 * (`node scripts/factory/run-pg-tests.mjs modules/sales/orders/floor-ask-answer`).
 */

const fromTemplate = (key: string): Permission[] => [...ROLE_TEMPLATES.find((role) => role.key === key && role.audience === 'office')!.permissions]

let day: FloorDay
let askLogo = ''
let store = ''
let redis: TestRedis | null = null
let localRoot = ''
let blue: { id: string; code: string }
const DINA = newId()

beforeAll(async () => {
  day = await startFloorDay('floor-ask-answer')
  const [member] = await day.admin<{ id: string }>(`SELECT id::text AS id FROM "User" WHERE "tenantId" = $1 AND audience = 'OFFICE' ORDER BY "createdAt" LIMIT 1`, [day.ids.tenant])
  await day.replica(`INSERT INTO "User" SELECT (jsonb_populate_record(u, jsonb_build_object('id', $2::text, 'email', 'dina-answers@example.com', 'displayName', 'Seed Dina', 'status', 'ACTIVE'))).* FROM "User" u WHERE u.id = $1`, [member!.id, DINA])
  day.sessions.dina = day.office(fromTemplate('designer'), {}, DINA)
  day.sessions.sales = day.office(fromTemplate('sales'))
  await day.replica('DELETE FROM "RecordFollower" WHERE "recordId" = $1', [day.ids.orderId])
  await day.replica(`INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason, "createdAt", "updatedAt") SELECT $1, o."tenantId", 'SalesOrder', o.id, $2, 'ASSIGNEE', now(), now() FROM "SalesOrder" o WHERE o.id = $3`, [newId(), DINA, day.ids.orderId])
  askLogo = (await day.admin<{ id: string }>(`SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'ASK_LOGO'`, [day.ids.siteA1]))[0]!.id
  blue = await day.basket()
  if ((await day.admin(`SELECT 1 FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2'`, [day.ids.tenant])).length === 0) await day.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), day.ids.tenant])
  store = (await day.admin<{ id: string }>(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [day.ids.tenant]))[0]!.id
  redis = testRedis()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-ask-answer-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  await redis?.cleanup()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
  await day?.close()
}, 60_000)

let n = 0
const ask = async (bundleId: string): Promise<string> => (await day.ok('worker', 'POST', '/production/calls/station', { typeId: askLogo, bundleId, workOrderId: day.ids.wo1, clientEventId: `answer-ask-${Date.now()}-${++n}` }, 201)).call.id as string
/** A file of the order, as Dina added it in the order's chat. */
async function file(over: { readonly contentType?: string; readonly priced?: boolean; readonly by?: string; readonly category?: string | null } = {}): Promise<string> {
  const id = newId()
  await day.replica(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, priced, "createdById", "availableAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, 'SalesOrder', $4, $12::"FileKind", $5, 'Made-up logo.png', $6, 4000, $7, $8, $9, 'AVAILABLE', '{OFFICE}'::"FileAudience"[], $10, $11, now(), now(), now())`,
    [id, day.ids.tenant, day.ids.companyA, day.ids.orderId, over.category ?? null, over.contentType ?? 'image/png', createHash('sha256').update(id).digest('hex'), store, `t/${day.ids.tenant}/c/${day.ids.companyA}/2026/${newId()}`, over.priced ?? false, over.by ?? DINA, over.contentType === 'application/pdf' ? 'DOCUMENT' : 'PHOTO'],
  )
  return id
}
const answerUrl = (callId: string) => `/sales/orders/${day.ids.orderId}/floor-asks/${callId}/answer`
const basket = async (id: string): Promise<Json> => (await day.ok('worker', 'GET', `/production/baskets/${id}`)).flags
const refusal = (answer: { json(): any }): string[] => (answer.json().error?.issues ?? answer.json().issues ?? []).map((issue: Json) => String(Array.isArray(issue.path) ? issue.path.join('/') : issue.path))

describe("the answer to a worker's question", () => {
  it('stands on the basket that was asked for, with its picture; the other basket of the work order shows nothing; the order’s chat keeps it', async () => {
    const call = await ask(day.ids.bundle1)
    const picture = await file()
    expect(await day.ok('dina', 'POST', answerUrl(call), { answer: 'The logo goes on the left arm.', fileIds: [picture] })).toMatchObject({ callId: call, done: true })
    const red = await basket(day.ids.bundle1)
    expect(red.ask).toMatchObject({ callId: call, state: 'SOLVED' })
    expect(red.answer).toMatchObject({ callId: call, words: 'The logo goes on the left arm.', pictures: [{ fileId: picture, src: expect.any(String) }] })
    expect(await basket(blue.id)).toMatchObject({ ask: null, answer: null })
    const [row] = await day.admin<{ floor: boolean; site: string }>(`SELECT 'FLOOR' = ANY(visibility::text[]) AS floor, "floorSiteId"::text AS site FROM "StoredFile" WHERE id = $1`, [picture])
    expect(row).toEqual({ floor: true, site: day.ids.siteA1 })
    const [note] = await day.admin<{ bodyText: string }>(`SELECT m."bodyText" FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordType" = 'SalesOrder' AND t."recordId" = $1 ORDER BY m."createdAt" DESC LIMIT 1`, [day.ids.orderId])
    expect(note!.bodyText).toMatch(/^B-.* · The logo goes on the left arm\.$/)
  })

  it('a second question of the other basket keeps its own answer', async () => {
    const call = await ask(blue.id)
    await day.ok('dina', 'POST', answerUrl(call), { answer: 'No logo on this one.' })
    expect((await basket(blue.id)).answer).toMatchObject({ callId: call, words: 'No logo on this one.', pictures: [] })
    expect((await basket(day.ids.bundle1)).answer).toMatchObject({ words: 'The logo goes on the left arm.' })
    // The same answer again (a lost reply): done. Another one: answered already, said; nothing changes.
    expect(await day.ok('dina', 'POST', answerUrl(call), { answer: 'No logo on this one.' })).toMatchObject({ done: true })
    const again = await day.call('dina', 'POST', answerUrl(call), { answer: 'Changed my mind.' })
    expect(again.statusCode).toBe(409)
    expect(refusal(again)).toContain('refusal/SOLVED')
  })

  it('never a file with prices, no picture, somebody else’s file or a price in the words; the question stays open and the file stays inside', async () => {
    const call = await ask(day.ids.bundle1)
    for (const [over, code] of [[{ priced: true }, 'ANSWER_NOT_FOR_THE_FLOOR'], [{ category: 'MEASUREMENTS' }, 'ANSWER_NOT_FOR_THE_FLOOR'], [{ contentType: 'application/pdf' }, 'ANSWER_NOT_A_PICTURE'], [{ by: newId() }, 'ANSWER_NOT_YOURS']] as const) {
      const refused = await file(over)
      const answer = await day.call('dina', 'POST', answerUrl(call), { answer: 'See the picture.', fileIds: [refused] })
      expect(answer.statusCode, code).toBe(409)
      expect(refusal(answer), code).toContain(`refusal/${code}`)
      expect((await day.admin<{ floor: boolean }>(`SELECT 'FLOOR' = ANY(visibility::text[]) AS floor FROM "StoredFile" WHERE id = $1`, [refused]))[0]).toEqual({ floor: false })
    }
    expect(refusal(await day.call('dina', 'POST', answerUrl(call), { answer: 'It costs 1.250,00 EUR.' }))).toContain('refusal/FLOOR_PRICE')
    expect((await basket(day.ids.bundle1)).ask).toMatchObject({ callId: call, state: 'SENT' })
  })

  it('an order’s picture that shows prices is on no list of the work, a plain one is', async () => {
    const onNow = async (): Promise<Json> => ((await day.ok('sales', 'GET', '/production/now')).rows as Json[]).find((row) => row.orderId === day.ids.orderId)!
    const named = async (fileId: string) => day.replica('UPDATE "SalesOrder" SET "pictureFileId" = $1 WHERE id = $2', [fileId, day.ids.orderId])
    const plain = await file()
    await named(plain)
    expect((await onNow()).picture).toMatchObject({ fileId: plain })
    await named(await file({ priced: true }))
    expect((await onNow()).picture).toBeNull()
  })

  it('the picture beside a question is for who may open that file: files.read in another company shows nothing of it', async () => {
    const call = await ask(blue.id)
    const picture = await file()
    await day.replica('UPDATE "SalesOrder" SET "pictureFileId" = $1 WHERE id = $2', [picture, day.ids.orderId])
    const seenBy = async (who: string): Promise<Json> => ((await day.ok(who, 'GET', `/sales/orders/${day.ids.orderId}/floor-asks`)).asks as Json[]).find((row) => row.callId === call)!
    expect((await seenBy('sales')).picture).toMatchObject({ fileId: picture })
    const all = day.office(fromTemplate('sales').filter((right) => right !== 'files.read')) as SessionContext & { audience: 'office' }
    day.sessions.elsewhere = { ...all, grants: [...all.grants, { permissions: ['files.read'], companies: [newId()], sites: 'all', parties: 'all' }] }
    const other = await seenBy('elsewhere')
    expect(other.picture).toBeNull()
    expect(JSON.stringify(other)).not.toContain(picture)
    // The Design desk shows the same question by the same rule.
    const onDesk = async (who: string): Promise<Json> => ((await day.ok(who, 'GET', '/design-desk')).floor as Json[]).find((row) => row.callId === call)!
    expect((await onDesk('sales')).picture).toMatchObject({ fileId: picture })
    expect((await onDesk('elsewhere')).picture).toBeNull()
    await day.ok('dina', 'POST', answerUrl(call), { answer: 'Seen.' })
  })

  it('a designer who is not on the order finds nothing; who does not answer the floor may not', async () => {
    const call = await ask(blue.id)
    day.sessions.olga = day.office(fromTemplate('designer'))
    expect((await day.call('olga', 'POST', answerUrl(call), { answer: 'Hello.' })).statusCode).toBe(404)
    day.sessions.reader = day.office(['orders.view', 'threads.view', 'threads.post'] as Permission[])
    expect((await day.call('reader', 'POST', answerUrl(call), { answer: 'Hello.' })).statusCode).toBe(403)
  })
})
