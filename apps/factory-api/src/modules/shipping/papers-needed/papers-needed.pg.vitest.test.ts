import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Redis } from 'ioredis'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../../core/command'
import { localFileStore } from '../../../adapters/local-files/local'
import { addUser } from '../../../platform/auth/sessions/testing/harness'
import { createFilesRuntime, useFiles } from '../../../platform/files/service'
import { createGateway } from '../../../platform/gateway/gateway'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { getExport } from '../customs/export'
import { packagesWorld, type Json, type World } from '../packages/testing/world'

/**
 * The papers a shipment needs, on a real database (PostgreSQL 17, the runtime login, every guard): said before the packing, with who makes
 * each; "Ask Quality…" once; and customs from the country the site stands in, never always from Italy. Made-up data.
 */

let w: World
let redis: TestRedis
let connection: Redis
let localRoot: string
const silent = { info() {}, warn() {}, error() {} }
const post = (url: string, body: Json = {}) => w.office('warehouse', 'POST', url, body)
const get = (url: string) => w.office('warehouse', 'GET', url)
const said = (papers: Json[]) => papers.map((paper) => `${paper.paper} ${paper.state} ${paper.by}${paper.stops ? ' stops' : ''}${paper.mine ? ' mine' : ''}`)
const papersOf = async (id: string) => {
  const answer = await get(`/shipping/shipments/${id}/papers-needed`)
  expect(answer.status, answer.text).toBe(200)
  return answer.body
}
async function draft(size: string): Promise<{ id: string; cell: string }> {
  const cell = await w.release(w.lines.alpha2.BLK, size, 1)
  const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] })
  expect(made.status, made.text).toBe(201)
  return { id: made.body.shipment.id, cell }
}
/** The Export part (its route asks the sign-in's clock, which this app has not). */
const exportOf = (id: string) =>
  getExport(callerFor(w.h.database, { audience: 'office', tenantId: w.tenantId, actorId: newId(), requestId: newId(), grants: [{ permissions: ['shipping.view', 'shipping.customs.manage'], companies: 'all', sites: 'all', parties: 'all' }] }), id, new Date())
/** The site stands in this country. */
const siteIn = (country: string) => w.force(`UPDATE "Site" SET address = jsonb_build_object('line1', '1 Seed Road', 'postalCode', '54000', 'city', 'Seedabad', 'country', $1::text) WHERE id = $2`, [country, w.siteId])
const goesTo = (id: string, country: string) => w.force(`UPDATE "Shipment" SET "shipTo" = "shipTo" || jsonb_build_object('country', $1::text, 'postalCode', '10115', 'city', 'Seedstadt') WHERE id = $2`, [country, id])

beforeAll(async () => {
  w = await packagesWorld('papers-needed')
  await w.admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), w.tenantId])
  await w.admin(`UPDATE "NumberSeries" SET "lastIssuedDate" = NULL WHERE "tenantId" = $1 AND kind = 'DDT'`, [w.tenantId])
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'papers-needed-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: silent })
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  await w.force(`UPDATE "SalesOrderLineSize" SET quantity = 40 WHERE "lineId" = ANY ($1::uuid[])`, [Object.values(w.lines.alpha2)])
  await w.admin(`UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [w.companyId])
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  await w?.close()
  await redis?.cleanup()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('before the packing', () => {
  let shipment: Awaited<ReturnType<typeof draft>>
  it('says what is missing, who makes it, and that it can not leave without it', async () => {
    shipment = await draft('50')
    const answer = await papersOf(shipment.id)
    expect(said(answer.papers)).toEqual(['DECLARATION MISSING QUALITY stops', 'LEAFLET MISSING QUALITY stops', 'NOTE AFTER PACKING mine'])
    expect(answer).toMatchObject({ stops: 2, customs: { from: 'IT', destination: 'DOMESTIC', by: 'AGENT' } })
    expect(answer.papers[0]).toMatchObject({ product: { name: expect.any(String) }, asked: null })
  })

  it('the window "Pack…" says the same, also for goods nobody planned', async () => {
    const window = await get(`/shipping/packing/${shipment.id}/finish`)
    expect(window.status, window.text).toBe(200)
    expect(window.body.papers.stops).toBe(2)
    const cell = await w.release(w.lines.alpha2.RED, '50', 1)
    const fresh = await post('/shipping/finish/look', { create: { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] } })
    expect(fresh.status, fresh.text).toBe(200)
    expect(said(fresh.body.papers.papers)).toContain('DECLARATION MISSING QUALITY stops')
  })

  it('"Ask Quality…" gives one task to who may make it, and is asked once', async () => {
    const styleId = (await papersOf(shipment.id)).papers[0].product.styleId
    const nobody = await post('/shipping/papers-needed/ask', { paper: 'LEAFLET', styleId, shipmentId: shipment.id })
    expect(nobody.status, nobody.text).toBe(201)
    expect(nobody.body.name).toBeNull()
    await addUser(w.h, { id: w.tenantId, slug: 'papers-needed', companies: [{ id: w.companyId, code: 'SCA' }] }, { email: 'quinn.quality@example.com', role: 'quality_inspector' })
    const asked = await post('/shipping/papers-needed/ask', { paper: 'DECLARATION', styleId, shipmentId: shipment.id })
    expect(asked.status, asked.text).toBe(201)
    expect(asked.body.name).toBeTruthy()
    const again = await post('/shipping/papers-needed/ask', { paper: 'DECLARATION', styleId, salesOrderId: w.orders.alpha2 })
    expect(again.status, again.text).toBe(200)
    expect(again.body).toEqual(asked.body)
    expect((await papersOf(shipment.id)).papers[0].asked).toMatchObject({ name: asked.body.name })
    const tasks = await w.admin<Json>(`SELECT "recordType", "recordId", "assigneeId", description FROM "Task" WHERE id = $1`, [asked.body.taskId])
    expect(tasks[0]).toMatchObject({ recordType: 'Style', recordId: styleId, assigneeId: expect.any(String) })
    expect((await w.office('betaOnly', 'POST', '/shipping/papers-needed/ask', { paper: 'DECLARATION', styleId, shipmentId: shipment.id })).status).toBe(404)
  })

  it('on file: nothing stops it any more', async () => {
    await w.filePapers()
    expect(said((await papersOf(shipment.id)).papers)).toEqual(['DECLARATION THERE QUALITY', 'LEAFLET THERE QUALITY', 'NOTE AFTER PACKING mine'])
  })
})

describe('customs from the country the box leaves', () => {
  it('Pakistan to Germany is an export, and asks for no EORI; Italy to Germany stays in the EU', async () => {
    const { id } = await draft('52')
    await goesTo(id, 'DE')
    expect((await papersOf(id)).customs).toEqual({ from: 'IT', to: 'DE', destination: 'EU', by: 'AGENT' })
    expect(await exportOf(id)).toMatchObject({ needed: false, papers: { held: 'NOT_EXPORT' } })
    await siteIn('PK')
    try {
      const away = await papersOf(id)
      expect(away.customs).toEqual({ from: 'PK', to: 'DE', destination: 'EXPORT', by: 'AGENT' })
      expect(said(away.papers).slice(-2)).toEqual(['CUSTOMS_INVOICE MISSING CUSTOMS mine', 'EXPORT_ENTRY AGENT AGENT'])
      expect(away.stops).toBe(0)
      const tab = await exportOf(id)
      expect(tab).toMatchObject({ needed: true, from: 'PK', papersBy: 'AGENT', eori: null, declarationHeld: 'OTHER_COUNTRY' })
      expect(['NO_EORI', 'NOT_EXPORT']).not.toContain(tab.papers.held)
      const entry = await post(`/shipping/shipments/${id}/export/declaration`, { brokerPartyId: null })
      expect(entry.status).toBe(409)
      expect(entry.body.error.issues[0].path).toBe('refusal/OTHER_COUNTRY')
      // Inside Pakistan nothing crosses a border.
      await goesTo(id, 'PK')
      expect((await papersOf(id)).customs.destination).toBe('DOMESTIC')
    } finally {
      await siteIn('IT')
    }
  })

  it('one setting for each site: we make them here, or our agent does', async () => {
    const { id } = await draft('54')
    await goesTo(id, 'CH')
    const read = async () => (await w.office('answerer', 'GET', `/shipping/companies/${w.companyId}/customs`)).body.sites.find((site: Json) => site.siteId === w.siteId)
    expect(await read()).toMatchObject({ from: 'IT', papersBy: 'AGENT' })
    const url = `/shipping/sites/${w.siteId}/customs-papers-by`
    expect((await w.office('sales', 'PUT', url, { by: 'US', version: (await read()).version })).status).toBe(403)
    const switched = await w.office('answerer', 'PUT', url, { by: 'US', version: (await read()).version })
    expect(switched.status, switched.text).toBe(200)
    expect(switched.body.changed).toBe(true)
    expect(said((await papersOf(id)).papers).slice(-3)).toEqual(['CUSTOMS_INVOICE MISSING CUSTOMS mine', 'POSTAL_FORM AFTER CUSTOMS', 'EXPORT_ENTRY MISSING CUSTOMS mine'])
    expect((await w.office('answerer', 'PUT', url, { by: 'AGENT', version: (await read()).version })).status).toBe(200)
  })
})
