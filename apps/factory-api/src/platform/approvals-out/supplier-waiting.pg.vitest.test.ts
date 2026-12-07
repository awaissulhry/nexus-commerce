import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { useAbuseGuard } from '../abuse/guard'
import { usePortalOptions } from '../auth/portal/service'
import { freshGuard } from '../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../auth/sessions/testing/harness'
import { partnerWorld, signIn, type PartnerWorld } from '../search/partner/testing/world'

/**
 * Glitch hunt C12 (2026-12-07; lead 43's pick A): a supplier's or a workshop's approval task now opens Waiting for you
 * (`/waiting?decide=<id>`, the brand's page). The WALL, as the lead asked: the supplier's list shows ONLY the requests asked of its
 * own party — never a brand's, never another supplier's — and the page and the answer of any other party's request answer 404, the
 * words of a request that does not exist. Made-up names and example.com only. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/approvals-out/supplier-waiting`.
 */

let h: Harness
let world: PartnerWorld
let supplierA: Browser
let workshopA: Browser
const NS = 'ghcsupw'
const ids = { own: '', otherSupplier: '', brand: '', supplierB: '' }

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const due = () => new Date(h.clock.now().getTime() + 5 * 24 * 3600_000)
const ask = async (partyId: string, recordType: string, recordId: string, question: string): Promise<string> => {
  const id = newId()
  await admin(
    `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdById") VALUES ($1, $2, $3, $4, $5, $6, 'ARTWORK', $7, $8, $9)`,
    [id, world.tenantId, world.companyA, recordType, recordId, partyId, question, due(), world.officeId],
  )
  return id
}
const listOf = async (browser: Browser): Promise<string[]> => {
  const answer = await browser.get('/portal/approvals?state=OPEN')
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return (answer.body.items as Json[]).map((item) => item.id as string)
}
const neutral404 = (answer: { status: number; body: unknown }, ...words: string[]) => {
  expect(answer.status, JSON.stringify(answer.body)).toBe(404)
  const text = JSON.stringify(answer.body)
  for (const word of words) expect(text).not.toContain(word)
}

beforeAll(async () => {
  h = await startHarness('gh_c_supplier_waiting')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  // A second supplier of the same company (made up), with an approval asked of it.
  ids.supplierB = newId()
  await admin(
    `INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, country, currency, language) VALUES ($1, $2, $3, 'GHC-SB', 'ORGANISATION', 'Made-up Second Supplier S.r.l.', ARRAY['SUPPLIER']::"PartyRole"[], 'ACTIVE', 'IT', 'EUR', 'it')`,
    [ids.supplierB, world.tenantId, world.companyA],
  )
  const po = (await admin<{ id: string }>(`SELECT id FROM "PurchaseOrder" WHERE "tenantId" = $1 AND "partyId" = $2 ORDER BY number LIMIT 1`, [world.tenantId, world.p2]))[0]!
  ids.own = await ask(world.p2, 'PurchaseOrder', po.id, 'Made-up: approve the artwork of the lining print.')
  ids.otherSupplier = await ask(ids.supplierB, 'PurchaseOrder', newId(), 'Made-up: the second supplier’s own artwork.')
  ids.brand = await ask(world.p1, 'SalesOrder', newId(), 'Made-up: the brand’s own artwork.')
  supplierA = await signIn(h, world, world.people.orders)
  workshopA = await signIn(h, world, world.people.workshop)
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('gh-c C12: a supplier answers its own approvals in Waiting for you — and only its own', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the supplier’s list holds its own party’s request, never the brand’s nor another supplier’s', async () => {
    for (const browser of [supplierA, workshopA]) {
      const list = await listOf(browser)
      expect(list).toContain(ids.own)
      expect(list).not.toContain(ids.otherSupplier)
      expect(list).not.toContain(ids.brand)
    }
  })

  it('its own request’s page opens (the answer window’s read)', async () => {
    const page = await supplierA.get(`/portal/approvals/${ids.own}`)
    expect(page.status, JSON.stringify(page.body)).toBe(200)
  })

  it('another supplier’s and the brand’s request: page and answer are 404, in words that name nothing', async () => {
    for (const id of [ids.otherSupplier, ids.brand]) {
      neutral404(await supplierA.get(`/portal/approvals/${id}`), 'second supplier', 'brand’s own', 'GHC-SB')
      neutral404(await supplierA.post(`/portal/approvals/${id}/answer`, { decision: 'APPROVED', typedName: 'Made-up Name', version: 1 }, { headers: { 'idempotency-key': `ghc-${id}` } }), 'second supplier', 'brand’s own', 'GHC-SB')
    }
    const still = await admin<{ status: string }>(`SELECT status FROM "ApprovalRequest" WHERE id = ANY($1::uuid[]) ORDER BY id`, [[ids.otherSupplier, ids.brand]])
    expect(still.map((row) => row.status)).toEqual(['OPEN', 'OPEN'])
  })
})
