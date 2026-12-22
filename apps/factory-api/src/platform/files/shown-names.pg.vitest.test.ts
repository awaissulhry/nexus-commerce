import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../core/command'
import { useServerClock } from '../../core/time'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../auth/sessions/testing/harness'
import { useAbuseGuard } from '../abuse/guard'
import { systemContext } from '../outbox/system'
import { adminOf, everywhere, idOf, officeAs, OWNER, planted, portalAs, s3World, type S3World } from '../threads/chat/testing/s3-world'
import { storeGeneratedFile } from './files'
import { processFiles } from './service'
import { shownNamesIn } from './shown-names'

/**
 * What a file is called outside the office: for a customer everything of ours by a plain name, for a maker everything a customer sent us. The doors
 * themselves (the chat, the Files tab, a question, the Documents page, a zip, the search, a download) are walked in
 * threads/chat/waiting.pg.vitest.test.ts "the name of a file that goes to the customer".
 */

let h: Harness
let world: S3World
let buyer: Browser
let order = ''
const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const system = (): CommandCaller => ({ ...owner(), factoryContext: systemContext(world.tenantId, newId()) })
const BAD = 'Seed Brand Beta jacket'

beforeAll(async () => {
  h = await startHarness('shown_names')
  h.clock.set(new Date())
  useServerClock(h.clock)
  freshGuard(h)
  world = await s3World(h, 'names')
  buyer = await portalAs(h, world, world.people.buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
}, 900_000)
afterAll(async () => {
  useServerClock(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

/** A file as the store has it: who put it there, whether it was uploaded by hand, and what it was copied from. */
async function file(name: string, over: { readonly record?: { type: string; id: string }; readonly partyId?: string | null; readonly byOffice: boolean; readonly uploaded: boolean; readonly source?: string; readonly kind?: 'ATTACHMENT' | 'DOCUMENT' }): Promise<string> {
  const record = over.record ?? { type: 'SalesOrder', id: order }
  const made = await storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: record.type, recordId: record.id, kind: over.kind ?? 'ATTACHMENT', originalName: name, contentType: 'application/pdf', body: Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE'] })
  await planted(h, [
    { sql: `UPDATE "StoredFile" SET "partyId" = $2, visibility = '{OFFICE,PARTNER}', "createdById" = CASE WHEN $3 THEN "createdById" END, "createdAt" = CASE WHEN $4 THEN "createdAt" - interval '4 seconds' ELSE "createdAt" END, "sourceFileId" = $5 WHERE id = $1`, values: [made.id, over.partyId ?? world.p1, over.byOffice, over.uploaded, over.source ?? null] },
  ])
  return made.id
}
const names = (ids: string[], partyId: string, locale = 'en') => system().withClient(async (client) => Object.fromEntries([...(await shownNamesIn(client, ids, { partyId, locale }))].map(([id, name]) => [id, name.shown])))

describe('what a file is called outside the office', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('a customer: ours by a plain name and a number; its own file, and a paper the app made, by their own', async () => {
    const [first, theirs, second, made] = [await file(`${BAD} 1.pdf`, { byOffice: true, uploaded: true }), await file('Made-up own.pdf', { byOffice: false, uploaded: true }), await file(`${BAD} 2.pdf`, { byOffice: true, uploaded: true }), await file('Confirmation-1.pdf', { byOffice: true, uploaded: false, kind: 'DOCUMENT' })]
    const shown = await names([first, theirs, second, made], world.p1)
    expect(Object.keys(shown).sort()).toEqual([first, second].sort())
    const numbers = [shown[first]!, shown[second]!].map((name) => Number(/^Document (\d+) of your order \d+\.pdf$/.exec(name)?.[1]))
    expect(numbers[1]).toBe(numbers[0]! + 1)
    // The same number whichever of them is asked for.
    expect(await names([second], world.p1)).toEqual({ [second]: shown[second] })
  })

  it('a copy of what we uploaded is ours, whatever made the copy; every answer of the portal says the plain name', async () => {
    const original = await file(`${BAD} table.pdf`, { record: { type: 'WorkOrder', id: await idOf(h, world, 'WorkOrder', 'SEED-WO-0001') }, byOffice: true, uploaded: true })
    const copy = await file(`${BAD} table.pdf`, { byOffice: true, uploaded: false, source: original })
    expect((await names([copy], world.p1))[copy]).toMatch(/^Document \d+ of your order \d+\.pdf$/)
    for (const path of [`/files/${copy}`, `/files?recordType=SalesOrder&recordId=${order}`, `/portal/sales-orders/${order}/files`, '/portal/customer-documents']) {
      const answer = await buyer.get(path)
      expect(answer.status, `${path} ${JSON.stringify(answer.body).slice(0, 160)}`).toBe(200)
      expect(JSON.stringify(answer.body), path).not.toContain('Beta')
      expect(JSON.stringify(answer.body), path).toContain(copy)
    }
  })

  it('a maker: a customer’s file by our product and a number, two of them different; the names our people gave stay', async () => {
    const maker = newId()
    await planted(h, [{ sql: `INSERT INTO "Party" SELECT (jsonb_populate_record(NULL::"Party", to_jsonb(p) || jsonb_build_object('id', $2::text, 'roles', jsonb_build_array('SUBCONTRACTOR'), 'code', 'SEED-MAKER-1', 'legalName', 'Seed Workshop'))).* FROM "Party" p WHERE p.id = $1`, values: [world.p1, maker] }])
    const work = await idOf(h, world, 'WorkOrder', 'SEED-WO-0001')
    const code = (await adminOf(h)<{ code: string }>(`SELECT s.code FROM "WorkOrder" w JOIN "Style" s ON s.id = w."styleId" WHERE w.id = $1`, [work]))[0]!.code
    const [a, b] = [await file(`${BAD} front.pdf`, { byOffice: false, uploaded: true }), await file(`${BAD} back.pdf`, { byOffice: false, uploaded: true })]
    const at = { record: { type: 'WorkOrder', id: work }, partyId: maker }
    const [forMakerA, forMakerB, ours] = [await file(`${BAD} front.pdf`, { ...at, byOffice: true, uploaded: false, source: a }), await file(`${BAD} back.pdf`, { ...at, byOffice: true, uploaded: false, source: b }), await file('Cutting plan 3.pdf', { ...at, byOffice: true, uploaded: true })]
    expect(await names([forMakerA, forMakerB, ours], maker)).toEqual({ [forMakerA]: `${code}, drawing 1.pdf`, [forMakerB]: `${code}, drawing 2.pdf` })
  })
})
