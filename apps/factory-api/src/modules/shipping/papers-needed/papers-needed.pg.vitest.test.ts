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
import { paperCameHandler } from './came'
import { packagesWorld, type Json, type World } from '../packages/testing/world'

/**
 * The papers a shipment needs, on a real database (PostgreSQL 17, the runtime login, every guard): said before the packing, with who makes
 * each; "Ask Quality…" once; and customs from the country the site stands in, never always from Italy. Made-up data.
 */

let w: World
let redis: TestRedis
let connection: Redis
let localRoot: string
const WAREHOUSE = newId()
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

  it('a product that this customer never ordered is an unknown one: its name is said to nobody', async () => {
    const styleId = newId()
    await w.force(`INSERT INTO "Style" SELECT * FROM jsonb_populate_record(NULL::"Style", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'SEED-OTHERS', 'name', 'Seed secret jacket') FROM "Style" s WHERE s.id = $2))`, [styleId, (await papersOf(shipment.id)).papers[0].product.styleId])
    for (const of of [{ shipmentId: shipment.id }, { salesOrderId: w.orders.alpha2 }]) {
      const asked = await post('/shipping/papers-needed/ask', { paper: 'DECLARATION', styleId, ...of })
      const nobody = await post('/shipping/papers-needed/ask', { paper: 'DECLARATION', styleId: newId(), ...of })
      expect([asked.status, asked.body.error.message]).toEqual([404, nobody.body.error.message])
      expect(asked.text).not.toContain('secret')
    }
    expect(await w.admin(`SELECT id FROM "Task" WHERE "recordId" = $1`, [styleId])).toEqual([])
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
    expect((await papersOf(id)).customs).toEqual({ from: 'IT', fromSaid: true, other: null, site: null, to: 'DE', destination: 'EU', by: 'AGENT', ownRules: false })
    expect(await exportOf(id)).toMatchObject({ needed: false, papers: { held: 'NOT_EXPORT' } })
    await siteIn('PK')
    try {
      const away = await papersOf(id)
      expect(away.customs).toEqual({ from: 'PK', fromSaid: true, other: null, site: null, to: 'DE', destination: 'EXPORT', by: 'AGENT', ownRules: false })
      // It says what the goods cost: who sees no prices asks for it, and is never told that it is theirs to make.
      expect(said(away.papers).slice(-2)).toEqual(['CUSTOMS_INVOICE MISSING CUSTOMS', 'EXPORT_ENTRY AGENT AGENT'])
      const tenant = { id: w.tenantId, slug: 'papers-needed', companies: [{ id: w.companyId, code: 'SCA' }] }
      await addUser(w.h, tenant, { email: 'willa.warehouse@example.com', role: 'warehouse' })
      const ask = (paper: string) => post('/shipping/papers-needed/ask', { paper, shipmentId: id })
      const first = await ask('CUSTOMS_INVOICE')
      const assignee = async (taskId: string) => (await w.admin<Json>(`SELECT u.email FROM "Task" t LEFT JOIN "User" u ON u.id = t."assigneeId" WHERE t.id = $1`, [taskId]))[0]!.email
      expect(await assignee(first.body.taskId)).not.toBe('willa.warehouse@example.com')
      await w.force(`DELETE FROM "Task" WHERE id = $1`, [first.body.taskId])
      await addUser(w.h, tenant, { email: 'fran.finance@example.com', role: 'finance' })
      expect(await assignee((await ask('CUSTOMS_INVOICE')).body.taskId)).toBe('fran.finance@example.com')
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

  it('a site that does not say its country: the company’s is taken, and that is said with the site’s name', async () => {
    const { id } = await draft('52')
    const [{ address, name }] = (await w.admin<Json>(`SELECT address, name FROM "Site" WHERE id = $1`, [w.siteId])) as [Json]
    const [{ sender }] = (await w.admin<Json>(`SELECT "senderAddress" AS sender FROM "ShippingSettings" WHERE id = $1`, [w.siteId])) as [Json]
    await w.force(`UPDATE "Site" SET address = NULL WHERE id = $1`, [w.siteId])
    await w.force(`UPDATE "ShippingSettings" SET "senderAddress" = "senderAddress" - 'country' WHERE id = $1`, [w.siteId])
    await w.force(`UPDATE "Company" SET country = 'PK' WHERE id = $1`, [w.companyId])
    try {
      expect((await papersOf(id)).customs).toMatchObject({ from: 'PK', fromSaid: false, site: name })
    } finally {
      await w.force(`UPDATE "Company" SET country = 'IT' WHERE id = $1`, [w.companyId])
      await w.force(`UPDATE "Site" SET address = $2::jsonb WHERE id = $1`, [w.siteId, JSON.stringify(address)])
      await w.force(`UPDATE "ShippingSettings" SET "senderAddress" = $2::jsonb WHERE id = $1`, [w.siteId, JSON.stringify(sender)])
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
    expect(said((await papersOf(id)).papers).slice(-3)).toEqual(['CUSTOMS_INVOICE MISSING CUSTOMS', 'POSTAL_FORM AFTER CUSTOMS', 'EXPORT_ENTRY MISSING CUSTOMS mine'])
    expect((await w.office('answerer', 'PUT', url, { by: 'AGENT', version: (await read()).version })).status).toBe(200)
  })
})

describe('out of our warehouse the next border counts', () => {
  const inWarehouse = async (country: string): Promise<string> => {
    const cell = await w.release(w.lines.alpha2.BLK, '50', 1)
    const made = await post('/shipping/shipments', { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }], destination: { kind: 'OUR_WAREHOUSE', siteId: WAREHOUSE } })
    expect(made.status, made.text).toBe(201)
    const id = made.body.shipment.id as string
    const left = await post(`/shipping/packing/${id}/finish`, { boxes: [{ grossWeightKg: '2' }], transport: { kind: 'OUR_DRIVER' }, leaves: true })
    expect(left.status, left.text).toBe(200)
    await w.force(`UPDATE "SalesOrder" SET "shipTo" = "shipTo" || jsonb_build_object('country', $1::text, 'postalCode', '8001', 'city', 'Seedstadt'), "taxMode" = 'EU_B2B' WHERE id = $2`, [country, w.orders.alpha2])
    return id
  }
  beforeAll(async () => {
    await w.force(`INSERT INTO "Site" SELECT * FROM jsonb_populate_record(NULL::"Site", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'code', 'WH-PAPERS', 'name', 'Demo warehouse', 'kind', 'WAREHOUSE', 'address', '{"line1": "Demo Street 9", "postalCode": "20100", "city": "Milano", "country": "IT"}'::jsonb) FROM "Site" s WHERE s.id = $2))`, [WAREHOUSE, w.siteId])
  })

  it('Italy to our warehouse in Italy is no border; from there to Switzerland is one, and its papers can be made', async () => {
    const id = await inWarehouse('CH')
    expect((await papersOf(id)).customs).toMatchObject({ from: 'IT', to: 'IT', destination: 'DOMESTIC' })
    expect((await post(`/shipping/shipments/${id}/arrived`)).status).toBe(200)
    const now = await papersOf(id)
    expect(now.customs).toMatchObject({ from: 'IT', to: 'CH', destination: 'EXPORT' })
    // Said before "Send on" is pressed: on the order, and in the warehouse's list, with the name the customer trades under.
    const border = { from: 'IT', to: 'CH', destination: 'EXPORT' }
    expect((await get(`/shipping/warehouse-legs?salesOrderId=${w.orders.alpha2}`)).body.legs.find((leg: Json) => leg.shipmentId === id)).toMatchObject({ border })
    const [{ name: trades }] = (await w.admin<Json>(`SELECT coalesce("tradeName", "legalName") AS name FROM "Party" WHERE id = $1`, [w.alpha])) as [Json]
    expect((await get('/shipping/our-warehouses')).body.warehouses.flatMap((site: Json) => site.atWarehouse).find((row: Json) => row.shipmentId === id)).toMatchObject({ border, customer: { name: trades } })
    expect(said(now.papers)).toEqual(expect.arrayContaining(['CUSTOMS_INVOICE MISSING CUSTOMS', 'EXPORT_ENTRY AGENT AGENT']))
    const tab = await exportOf(id)
    expect(tab).toMatchObject({ needed: true, destination: { country: 'CH' } })
    expect(tab.papers.held).not.toBe('NOT_EXPORT')
  })

  it('sent on to another state of the EU: the proof that it arrived there is awaited from then on', async () => {
    const id = await inWarehouse('DE')
    const proof = async () => (await w.admin<Json>(`SELECT "transportEvidence"::text AS proof FROM "Shipment" WHERE id = $1`, [id]))[0]!.proof
    expect((await post(`/shipping/shipments/${id}/arrived`)).status).toBe(200)
    expect(await proof()).toBe('NOT_NEEDED')
    await w.force(`UPDATE "Shipment" SET "ddtRequired" = false WHERE id = $1`, [id])
    const on = await post(`/shipping/shipments/${id}/forward`, { carrier: 'Seed Courier', trackingNumber: null })
    expect(on.status, on.text).toBe(200)
    expect(await proof()).toBe('AWAITED')
  })
})

describe('an ask is over when its paper comes', () => {
  const statusOf = async (id: string) => (await w.admin<Json>(`SELECT status::text AS status FROM "Task" WHERE id = $1`, [id]))[0]!.status
  const happened = (type: string, payload: Json) => paperCameHandler().handle({ eventId: newId(), type, version: 1, tenantId: w.tenantId, occurredAt: new Date().toISOString(), payload } as never, { caller: w.system, attempt: 1 } as never)

  it('a paper of the law, by whoever issued it; the other one asked for stays open', async () => {
    const { id } = await draft('52')
    const [{ styleId }] = (await w.admin<Json>(`SELECT o."styleId" FROM "ShipmentLine" l JOIN "WorkOrder" o ON o.id = l."workOrderId" WHERE l."shipmentId" = $1`, [id])) as [Json]
    await w.force(`UPDATE "Task" SET status = 'CANCELLED', "closedAt" = now() WHERE "recordId" = $1 AND status = 'OPEN'`, [styleId]).catch(() => w.force(`DELETE FROM "Task" WHERE "recordId" = $1`, [styleId]))
    const [declaration, leaflet] = [await post('/shipping/papers-needed/ask', { paper: 'DECLARATION', styleId, shipmentId: id }), await post('/shipping/papers-needed/ask', { paper: 'LEAFLET', styleId, shipmentId: id })]
    expect([declaration.status, leaflet.status]).toEqual([201, 201])
    await happened('style.compliance_document_issued', { styleId, kind: 'DECLARATION_OF_CONFORMITY', code: 'X', documentId: newId(), language: 'it', revision: 1, fileId: newId(), supersededDocumentIds: [] })
    expect([await statusOf(declaration.body.taskId), await statusOf(leaflet.body.taskId)]).toEqual(['DONE', 'OPEN'])
  })

  it('a customs paper of a shipment that is cancelled is waited for no more', async () => {
    const { id } = await draft('54')
    await goesTo(id, 'CH')
    const asked = await post('/shipping/papers-needed/ask', { paper: 'CUSTOMS_INVOICE', shipmentId: id })
    expect(asked.status, asked.text).toBe(201)
    await happened('shipment.status_changed', { shipmentId: id, number: 'SEED', from: 'DRAFT', to: 'PACKED', partyId: w.alpha })
    expect(await statusOf(asked.body.taskId)).toBe('OPEN')
    await happened('shipment.status_changed', { shipmentId: id, number: 'SEED', from: 'DRAFT', to: 'CANCELLED', partyId: w.alpha })
    expect(await statusOf(asked.body.taskId)).toBe('DONE')
  })
})

describe('a paper of the EU’s law for goods that go outside the EU', () => {
  it('stops nothing: whoever lets the goods leave says why they go without it; for the EU it stops as ever', async () => {
    const cell = await w.release(w.lines.alpha2.RED, '54', 1)
    const [{ styleId }] = (await w.admin<Json>(`SELECT w."styleId" FROM "WorkOrderSize" c JOIN "WorkOrder" w ON w.id = c."workOrderId" WHERE c.id = $1`, [cell])) as [Json]
    // Nothing is on file for this product any more.
    await w.force(`UPDATE "ComplianceDocument" SET status = 'WITHDRAWN' WHERE "styleId" = $1`, [styleId])
    const made = await post('/shipping/finish', { create: { salesOrderId: w.orders.alpha2, lines: [{ workOrderSizeId: cell, quantity: 1 }] }, boxes: [{ grossWeightKg: '1' }], transport: { kind: 'OUR_DRIVER' } })
    expect(made.status, made.text).toBe(201)
    const id = made.body.shipment.id as string
    const leave = (more: Json = {}) => post(`/shipping/shipments/${id}/ship`, more)
    expect((await leave()).body.error.issues.map((issue: Json) => issue.path)).toContain('check/PPE_PAPERS_NOT_ON_FILE')
    await goesTo(id, 'US')
    const papers = await papersOf(id)
    expect(papers.stops).toBe(0)
    expect(papers.papers[0]).toMatchObject({ paper: 'DECLARATION', state: 'MISSING', stops: false, passable: true })
    expect((await leave()).body.error.issues.map((issue: Json) => issue.path)).toEqual(['override/PPE_PAPERS_NOT_ON_FILE'])
    const gone = await leave({ override: { reason: 'The law there asks other papers', codes: ['PPE_PAPERS_NOT_ON_FILE'] } })
    expect(gone.status, gone.text).toBe(200)
  })
})

describe('the country a box starts from, not only where it goes', () => {
  it.each([
    ['IT', 'IT', 'DOMESTIC'],
    ['IT', 'PK', 'EXPORT'],
    ['PK', 'IT', 'EXPORT'],
    ['PK', 'PK', 'DOMESTIC'],
  ] as const)('%s to %s: %s', async (from, to, destination) => {
    const [before] = (await w.admin<Json>(`SELECT s.address, c.country FROM "Site" s JOIN "Company" c ON c.id = s."companyId" WHERE s.id = $1`, [w.siteId])) as [Json]
    try {
      await w.force(`UPDATE "Site" SET address = coalesce(address, '{}'::jsonb) || jsonb_build_object('country', $2::text) WHERE id = $1`, [w.siteId, from])
      await w.force(`UPDATE "Company" SET country = $2 WHERE id = $1`, [w.companyId, from])
      const { id } = await draft('50')
      await goesTo(id, to)
      const papers = await papersOf(id)
      const border = destination === 'EXPORT'
      expect(papers.customs).toMatchObject({ from, fromSaid: true, other: null, to, destination })
      expect(papers.papers.filter((row: Json) => row.paper === 'CUSTOMS_INVOICE').map((row: Json) => row.state)).toEqual(border ? ['MISSING'] : [])
      // The shipment's papers and the driver's pack say the same: over a border they ask for the commercial invoice.
      const page = await exportOf(id)
      expect([page.from, page.destination.class, page.needed]).toEqual([from, destination, border])
      const pack = (await get(`/shipping/shipments/${id}/pack`)).body
      expect(pack.parts.find((part: Json) => part.kind === 'COMMERCIAL_INVOICE').state).toBe(border ? 'MISSING' : 'NONE')
      // From outside the EU no EORI is asked and nothing is kept for an intra-EU sale.
      const proof = (await get(`/shipping/shipments/${id}/evidence`)).body
      expect(JSON.stringify(proof)).not.toContain('"needed":true')
    } finally {
      await w.force(`UPDATE "Site" SET address = $2::jsonb WHERE id = $1`, [w.siteId, before.address === null ? null : JSON.stringify(before.address)])
      await w.force(`UPDATE "Company" SET country = $2 WHERE id = $1`, [w.companyId, before.country])
    }
  })

  it('a site that still says Italy while its company stands elsewhere: the page says which one it took', async () => {
    const [before] = (await w.admin<Json>(`SELECT s.address, s.name, c.country FROM "Site" s JOIN "Company" c ON c.id = s."companyId" WHERE s.id = $1`, [w.siteId])) as [Json]
    try {
      await w.force(`UPDATE "Site" SET address = coalesce(address, '{}'::jsonb) || '{"country": "IT"}'::jsonb WHERE id = $1`, [w.siteId])
      await w.force(`UPDATE "Company" SET country = 'PK' WHERE id = $1`, [w.companyId])
      const { id } = await draft('50')
      expect((await papersOf(id)).customs).toMatchObject({ from: 'IT', fromSaid: true, other: 'PK', site: before.name })
    } finally {
      await w.force(`UPDATE "Site" SET address = $2::jsonb WHERE id = $1`, [w.siteId, before.address === null ? null : JSON.stringify(before.address)])
      await w.force(`UPDATE "Company" SET country = $2 WHERE id = $1`, [w.companyId, before.country])
    }
  })
})
