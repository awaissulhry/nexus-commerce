import { fileURLToPath } from 'node:url'
import { labelsAreOn } from '../../../production/serials/testing/labels-on'
import type { FastifyInstance } from 'fastify'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping, type ShippingSeed } from '../../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../../core/app'
import { callerFor } from '../../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../../env'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { fileTravelDocuments, TRAVEL_DOCUMENT_PERMISSIONS } from '../../documents/testing/compliance'
import { usePortalOptions } from '../../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld, type PortalWorld } from '../../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../../platform/auth/roles/system-roles'
import { startHarness, type Browser, type Harness } from '../../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../../platform/outbox/system'

/**
 * The world of the package tests: a throwaway PostgreSQL 17 database from the migrations (row-level security, column grants and guards are
 * real), the factory-db shipping seed, and beside customer P1's SEED-SO-0002 two orders of the SAME product: ALPHA-2 of P1 and BETA-1 of
 * another customer, with their pieces in work order SEED-WO-0001. Which pieces are released is said by each test (`release`). Two apps on
 * the one database: the portal with its real sign-in (`people`), and one with made-up office and floor sessions (`office`, `floor`).
 * Every name and number is made up.
 */

export type Json = Record<string, any>
export type Colour = 'BLK' | 'RED'

const OFFICE: Permission[] = ['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.settings.view', 'shipping.settings.manage', 'product.styles.view', 'product.styles.manage', 'home.view', 'money.price' as Permission]
const grant = (permissions: Permission[], more: Partial<Grant> = {}): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all', ...more })

export interface World {
  readonly h: Harness
  readonly tenantId: string
  readonly companyId: string
  readonly siteId: string
  readonly alpha: string
  readonly beta: string
  readonly seed: ShippingSeed
  /** Order lines: P1's SEED-SO-0002, P1's second order, the other customer's order. */
  readonly lines: { readonly so2: Record<Colour, string>; readonly alpha2: Record<Colour, string>; readonly beta1: Record<Colour, string> }
  readonly orders: { readonly so2: string; readonly alpha2: string; readonly beta1: string }
  /** The card of a basket with the other customer's pieces (BLK 54). */
  readonly betaBasket: string
  readonly people: { readonly buyer: Browser; readonly viewer: Browser; readonly other: Browser }
  admin<Row = Json>(sql: string, values?: unknown[]): Promise<Row[]>
  /** Past the guards: the world's made-up facts only, never what a test then proves. */
  force(sql: string, values?: unknown[]): Promise<void>
  release(lineId: string, size: string, quantity: number): Promise<string>
  /** The declaration and the paper for the user of the product put on file, so goods may leave (a file store must be in use). */
  filePapers(): Promise<void>
  /** `planner`: who plans shipments; `planningDesigner`: a factory designer who plans them too; `reader`: who only reads them; `shipper`: answers, and may let goods leave without their papers on file;
   *  `designer`: reads files and orders, as a designer of the factory does; `fileReader`: the same, and plans shipments; `warehouse`, `sales`:
   *  the real roles, with their real rights. */
  office(session: 'answerer' | 'second' | 'betaOnly' | 'planner' | 'reader' | 'planningDesigner' | 'shipper' | 'designer' | 'fileReader' | 'warehouse' | 'sales', method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown): Promise<{ status: number; body: Json; text: string }>
  /** One more person of the office, with these rights: the same calls, in their name. */
  sit(actorId: string, permissions: Permission[]): (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown) => Promise<{ status: number; body: Json; text: string }>
  floor(session: 'pia' | 'otto', method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ status: number; body: Json; text: string }>
  /** The same with an Idempotency-Key, as a tablet sends every write. */
  floorKeyed(session: 'pia' | 'otto', method: 'POST', url: string, body: unknown, key: string): Promise<{ status: number; body: Json; text: string }>
  /** The newest event of a type, as the worker gets it, and the tenant's system caller it runs with. */
  lastEvent(type: string): Promise<EventEnvelope>
  readonly system: ReturnType<typeof callerFor>
  close(): Promise<void>
}

export async function packagesWorld(namespace: string): Promise<World> {
  const h = await startHarness(namespace.replaceAll('-', '_'))
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  const idOf = (key: string): string => seedUuid(namespace, key)
  const tenantId = idOf('tenant')
  const companyId = idOf('company:A')
  const siteId = idOf('site:A1')
  const alpha = idOf('party:P1')
  await seedCore({ db: h.database, namespace })
  const seed = await seedShipping({ db: h.database, namespace })
  const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
  const force = async (sql: string, values: unknown[] = []): Promise<void> => {
    await admin('SET session_replication_role = replica')
    try {
      await admin(sql, values)
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
  }

  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${namespace}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${namespace}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    await client.portalSettings.create({ data: { id: alpha, partyId: alpha, portalOn: true }, select: { id: true } })
  })
  // Its garments are released by rows of their own: each has its label.
  await labelsAreOn(admin)
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'SHIPMENT', 'MAIN', 'ALL', 'NEVER', 'SH-{N:5}', false) ON CONFLICT DO NOTHING`, [newId(), tenantId, companyId])

  // The other customer, with a portal of its own.
  const portal: PortalWorld = await portalWorld(h, { id: tenantId, slug: namespace, companies: [{ id: companyId, code: 'SCA' }] })
  const beta = portal.partyId
  await admin(`UPDATE "Party" SET "legalName" = 'Brand Beta GmbH', "tradeName" = 'Beta Riders', code = 'BRAND-BETA' WHERE id = $1`, [beta])

  // Two orders of the same product: copies of SEED-SO-0002 with new ids, one for each customer, each with a work order of its own.
  const so2 = seed.quality.production.salesOrderId
  const soLines = Object.fromEntries((await admin<{ id: string; code: Colour }>(`SELECT l.id::text AS id, c.code FROM "SalesOrderLine" l JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l."orderId" = $1`, [so2])).map((row) => [row.code, row.id])) as Record<Colour, string>
  const madeIn = new Map<string, string>(Object.values(soLines).map((line) => [line, seed.quality.production.workOrderId]))
  const copyOrder = async (number: string, partyId: string): Promise<{ order: string; lines: Record<Colour, string> }> => {
    const order = newId()
    await force(`INSERT INTO "SalesOrder" SELECT * FROM jsonb_populate_record(NULL::"SalesOrder", (SELECT to_jsonb(o) || jsonb_build_object('id', $1::uuid, 'number', $2::text, 'partyId', $3::uuid, 'customerRef', $2::text, 'quoteVersionId', NULL, 'customerSeq', $4::int, 'status', 'CONFIRMED') FROM "SalesOrder" o WHERE o.id = $5))`, [order, number, partyId, partyId === alpha ? 77 : 1, so2])
    const workOrder = newId()
    await force(`INSERT INTO "WorkOrder" SELECT * FROM jsonb_populate_record(NULL::"WorkOrder", (SELECT to_jsonb(w) || jsonb_build_object('id', $1::uuid, 'number', $2::text, 'batchNumber', $2::text, 'partyId', CASE WHEN w."partyId" IS NULL THEN NULL ELSE $3::uuid END) FROM "WorkOrder" w WHERE w.id = $4))`, [workOrder, `WO-${number}`, partyId, seed.quality.production.workOrderId])
    const lines = {} as Record<Colour, string>
    for (const colour of ['BLK', 'RED'] as const) {
      const line = newId()
      lines[colour] = line
      madeIn.set(line, workOrder)
      await force(`INSERT INTO "SalesOrderLine" SELECT * FROM jsonb_populate_record(NULL::"SalesOrderLine", (SELECT to_jsonb(l) || jsonb_build_object('id', $1::uuid, 'orderId', $2::uuid, 'partyId', $3::uuid, 'quoteLineId', NULL, 'styleRevisionId', NULL) FROM "SalesOrderLine" l WHERE l.id = $4))`, [line, order, partyId, soLines[colour]])
      for (const size of await admin<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLineSize" WHERE "lineId" = $1`, [soLines[colour]])) {
        await force(`INSERT INTO "SalesOrderLineSize" SELECT * FROM jsonb_populate_record(NULL::"SalesOrderLineSize", (SELECT to_jsonb(s) || jsonb_build_object('id', $1::uuid, 'lineId', $2::uuid, 'partyId', $3::uuid) FROM "SalesOrderLineSize" s WHERE s.id = $4))`, [newId(), line, partyId, size.id])
      }
      for (const cell of await admin<{ id: string }>(`SELECT id::text AS id FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1 AND "workOrderId" = $2`, [soLines[colour], seed.quality.production.workOrderId])) {
        await force(`INSERT INTO "WorkOrderSize" SELECT * FROM jsonb_populate_record(NULL::"WorkOrderSize", (SELECT to_jsonb(c) || jsonb_build_object('id', $1::uuid, 'salesOrderLineId', $2::uuid, 'partyId', $3::uuid, 'workOrderId', $5::uuid) FROM "WorkOrderSize" c WHERE c.id = $4))`, [newId(), line, partyId, cell.id, workOrder])
      }
    }
    return { order, lines }
  }
  const alpha2 = await copyOrder('SEED-ALPHA-2', alpha)
  const beta1 = await copyOrder('SEED-BETA-1', beta)
  const cellOf = async (lineId: string, size: string): Promise<string> => (await admin<{ id: string }>(`SELECT id::text AS id FROM "WorkOrderSize" WHERE "salesOrderLineId" = $1 AND size = $2 AND "workOrderId" = $3`, [lineId, size, madeIn.get(lineId)]))[0]!.id
  let releases = 0
  // A release names the inspection of its own work order: the copied orders get one of their own.
  const inspected = new Map<string, string>()
  const inspectionOf = async (workOrder: string): Promise<string> => {
    const known = inspected.get(workOrder)
    if (known) return known
    const [seeded] = await admin<{ id: string; workOrder: string }>(`SELECT i.id::text AS id, i."workOrderId"::text AS "workOrder" FROM "Inspection" i JOIN "QualityRelease" r ON r."inspectionId" = i.id WHERE r.id = $1`, [seed.quality.releaseIds['BLK-52']])
    const id = seeded!.workOrder === workOrder ? seeded!.id : newId()
    if (id !== seeded!.id) await force(`INSERT INTO "Inspection" SELECT * FROM jsonb_populate_record(NULL::"Inspection", (SELECT to_jsonb(i) || jsonb_build_object('id', $1::uuid, 'number', $2::text, 'workOrderId', $3::uuid) FROM "Inspection" i WHERE i.id = $4))`, [id, `SEED-INS-PACK-${inspected.size + 1}`, workOrder, seeded!.id])
    inspected.set(workOrder, id)
    return id
  }
  const release = async (lineId: string, size: string, quantity: number): Promise<string> => {
    const cell = await cellOf(lineId, size)
    releases++
    await force(
      `INSERT INTO "QualityRelease" SELECT * FROM jsonb_populate_record(NULL::"QualityRelease", (SELECT to_jsonb(r) || jsonb_build_object('id', $1::uuid, 'number', $2::text, 'workOrderSizeId', $3::uuid, 'quantity', $4::int, 'workOrderId', $6::uuid, 'inspectionId', $7::uuid) FROM "QualityRelease" r WHERE r.id = $5))`,
      [newId(), `SEED-REL-PACK-${releases}`, cell, quantity, seed.quality.releaseIds['BLK-52'], madeIn.get(lineId), await inspectionOf(madeIn.get(lineId)!)],
    )
    return cell
  }
  const betaBasket = 'BN-SEED-BETA-1'
  await force(`INSERT INTO "Bundle" SELECT * FROM jsonb_populate_record(NULL::"Bundle", (SELECT to_jsonb(b) || jsonb_build_object('id', $1::uuid, 'code', $2::text, 'workOrderSizeId', $3::uuid, 'workOrderId', $5::uuid, 'cutLogIds', '[]'::jsonb, 'clientEventId', NULL) FROM "Bundle" b WHERE b.id = $4))`, [newId(), betaBasket, await cellOf(beta1.lines.BLK, '54'), seed.quality.production.bundleIds[0], madeIn.get(beta1.lines.BLK)])

  // The portal's people, signed in for real.
  freshGuard(h)
  const person = async (email: string, partyId: string, roleKeys: string[]): Promise<Browser> => {
    await h.database.withScope({ audience: 'office', tenantId, actorId: newId() }, async (client) => {
      const id = newId()
      await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
      for (const key of roleKeys) {
        const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId, key } }, select: { id: true } })
        await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
      }
    })
    const browser = await portalBrowser(h)
    h.clock.advance(61_000)
    const start = await browser.post('/portal/signin/start', { tenant: namespace, company: 'SCA', email })
    if (start.status !== 200) throw new Error(`sign-in: ${JSON.stringify(start.body)}`)
    await h.auth.settled()
    const answer = await browser.post('/portal/signin/code', { tenant: namespace, company: 'SCA', email, code: mailedCode(h, email)!.code })
    if (answer.status !== 200) throw new Error(`sign-in code: ${JSON.stringify(answer.body)}`)
    const terms = await browser.get('/portal/terms?locale=en')
    await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })
    return browser
  }
  const people = {
    buyer: await person('bea.packs@seed-racing.example', alpha, ['customer-buyer']),
    viewer: await person('vic.packs@seed-racing.example', alpha, ['customer-viewer']),
    other: await person('oli.packs@brand-beta.example', beta, ['customer-buyer']),
  }

  // The office and the floor: made-up sessions on an app of their own.
  const workers = { pia: idOf('worker:A1:operator'), otto: newId() }
  await force(`INSERT INTO "Worker" SELECT * FROM jsonb_populate_record(NULL::"Worker", (SELECT to_jsonb(w) || jsonb_build_object('id', $1::uuid, 'employeeCode', 'SEED-OTTO', 'displayName', 'Otto S.', 'userId', NULL, 'employeeId', NULL) FROM "Worker" w WHERE w.id = $2))`, [workers.otto, workers.pia])
  const seat = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId, actorId: newId(), grants })
  const bench = (actor: string): SessionContext => ({ audience: 'floor', tenantId, actorId: actor, siteId, deviceId: newId(), grants: [grant(['shipping.pack', 'floor.work'], { companies: [companyId] })] })
  const sessions: Record<string, SessionContext> = { answerer: seat([grant(OFFICE)]), second: seat([grant(OFFICE)]), betaOnly: seat([grant(OFFICE, { parties: [beta] })]), planner: seat([grant(['shipping.view', 'shipping.plan'])]), planningDesigner: seat([grant(['shipping.view', 'shipping.plan', 'files.read', 'orders.view.own'])]), reader: seat([grant(['shipping.view'])]), shipper: seat([grant([...OFFICE, 'compliance.gates.override'])]), designer: seat([grant(['files.read', 'files.upload', 'orders.view.own'])]), fileReader: seat([grant(['files.read', 'shipping.view', 'shipping.plan'])]), warehouse: seat([grant([...templateOf('warehouse')!.permissions])]), sales: seat([grant([...templateOf('sales')!.permissions])]), quality: seat([grant(TRAVEL_DOCUMENT_PERMISSIONS)]), pia: bench(workers.pia), otto: bench(workers.otto) }
  const app: FastifyInstance = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, clock: h.clock, routesRoot: fileURLToPath(new URL('../../../..', import.meta.url)), authenticate: testAuthenticator((request) => sessions[String(request.headers['x-test-session'])] ?? null) },
  )
  const call = async (session: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown, key?: string) => {
    const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(key ? { 'idempotency-key': key } : {}) }, ...(body === undefined ? (method === 'GET' ? {} : { payload: {} }) : { payload: body as object }) })
    // A paper answers with its PDF, everything else with JSON.
    const pdf = String(response.headers['content-type'] ?? '').startsWith('application/pdf')
    return { status: response.statusCode, body: pdf ? {} : (response.json() as Json), text: response.body }
  }
  return {
    h,
    tenantId,
    companyId,
    siteId,
    alpha,
    beta,
    seed,
    lines: { so2: soLines, alpha2: alpha2.lines, beta1: beta1.lines },
    orders: { so2, alpha2: alpha2.order, beta1: beta1.order },
    betaBasket,
    people,
    admin,
    force,
    release,
    filePapers: () => fileTravelDocuments(app, 'quality', seed.quality.production.styleId, seed.quality.production.revisionId),
    office: call,
    sit(actorId, permissions) {
      sessions[actorId] = { audience: 'office', tenantId, actorId, grants: [grant(permissions)] }
      return (method, url, body) => call(actorId, method, url, body)
    },
    floor: call,
    floorKeyed: call,
    // By its id (made in the order of time): the portal's acts run on the harness's own clock, minutes ahead of the office's.
    async lastEvent(type) {
      const [row] = await admin<Json>(`SELECT id::text AS "eventId", type, version, context, "tenantId"::text AS "tenantId", "companyId"::text AS "companyId", "siteId"::text AS "siteId", subject, "correlationId", "causationId", source, "occurredAt", payload FROM "OutboxEvent" WHERE type = $1 ORDER BY id DESC LIMIT 1`, [type])
      if (!row) throw new Error(`no event ${type}`)
      return { ...row, occurredAt: new Date(row.occurredAt as string).toISOString() } as unknown as EventEnvelope
    },
    system: callerFor(h.database, systemContext(tenantId, `packages-test-${newId()}`)),
    async close() {
      usePortalOptions({})
      await app.close()
      await h.close()
    },
  }
}

/** An ask as the page sends it; `more` changes what the test is about. */
export const askOf = (lines: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[], more: Json = {}): Json => ({
  lines,
  boxes: [],
  to: { from: 'TYPED', name: 'Seed Shop', lines: '1 Seed Street', postcode: '10001', city: 'Seedtown', country: 'IT', phone: null },
  courier: { kind: 'FACTORY_PICKS', name: null },
  whenNotReady: 'ASK',
  wantedOn: null,
  word: null,
  ...more,
})
