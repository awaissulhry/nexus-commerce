import type { RouteOptions } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { packingWorld, type Json, type Method, type Order, type World } from '../../shipping/packing-phone/testing/world'

/**
 * Need to know at EVERY door of the floor (./named-answer.ts): one worker with every right of a worker asks each door about one order, once while it is open
 * to all and once while it is only for named people, and nobody named them. A door that said what the garment is, or whose, says it no more — or it stands
 * in WORK, with the reason why who asks there has the goods in the hand. The doors, their questions and the words they can answer are read from the app
 * itself: one that somebody adds is red until it is silent or has its place here. The boxes of the packing are asked one by one in
 * shipping/packing-phone/named-box.pg.vitest.test.ts. Run with `node scripts/factory/run-pg-tests.mjs quality/final/named-answer`.
 */

/** The work itself: what the work gives to who asks, or to their department. Everything else is looked up. */
const WORK: Readonly<Record<string, readonly string[]>> = {
  'the cutter cuts it, bundles it and cuts a piece again': [
    'GET /production/cutting/work-orders',
    'GET /production/cutting/work-orders/:workOrderId',
    'GET /production/cutting/hides',
    'POST /production/cutting/work-orders/:workOrderId/cuts',
    'POST /production/cutting/work-orders/:workOrderId/cuts/anyway',
    'POST /production/cutting/work-orders/:workOrderId/hides/:hideId/remnant',
    'POST /production/cutting/cuts/:cutLogId/undo',
    'GET /production/cut-tickets/waiting',
    'GET /production/cut-tickets/scan',
    'POST /production/cut-tickets/start',
    'POST /production/cut-tickets/finish',
    'GET /production/recut-tickets/waiting',
    'GET /production/recut-tickets/scan',
    'POST /production/recut-tickets',
    'POST /production/recut-tickets/:ticketId/print',
    'POST /production/recut-tickets/start',
    'POST /production/recut-tickets/finish',
    'GET /production/bundles/work-orders',
    'GET /production/bundles/work-orders/:workOrderId',
    'GET /production/bundles/work-orders/:workOrderId/sets',
    'POST /production/bundles/work-orders/:workOrderId/bundles',
    'POST /production/bundles/work-orders/:workOrderId/coupons',
    'POST /production/bundles/coupons/:couponId/reprint',
    'POST /production/bundles/:bundleId/reprint',
    'POST /production/bundles/:bundleId/split',
    'POST /production/bundles/:bundleId/void',
  ],
  'the store picks, gives out and takes in what it is made of': [
    'GET /inventory/picking/work-orders',
    'GET /inventory/picking/work-orders/:workOrderId',
    'GET /inventory/pick-lists/walk',
    'GET /inventory/pick-lists/work-orders/:workOrderId',
    'GET /inventory/protector-lots/work-orders/:workOrderId',
    'GET /inventory/substitutions/options',
    'GET /inventory/receiving/orders/:orderId',
    'GET /inventory/warehouse-phone',
    'GET /inventory/warehouse-phone/deliveries/:orderId',
    'GET /quality/incoming/lots/:lotId',
    'GET /purchasing/subcontracting/kits',
    'GET /purchasing/subcontracting/kits/:subcontractOrderId',
    'POST /purchasing/subcontracting/kits/:subcontractOrderId/send',
    'POST /purchasing/subcontracting/kits/:subcontractOrderId/receive',
  ],
  'what a customer sent back is in their hands': [
    'GET /inventory/warehouse-phone/returns',
    'GET /sales/returns/dock',
    'GET /sales/returns/:returnId/dock',
    'POST /sales/returns/:returnId/receipts',
    'POST /sales/returns/:returnId/lines/:lineId/split',
    'POST /sales/returns/:returnId/grades',
  ],
  'the repair station mends what waits there': ['GET /production/repair/station', 'POST /production/repair/:reworkId/in', 'POST /production/repair/:reworkId/out'],
  'who prints the labels of the work order they work on': [
    'GET /production/serials/work-orders/:workOrderId',
    'GET /production/serials/work-orders/:workOrderId/reconciliation',
    'POST /production/serials/work-orders/:workOrderId/labels',
    'POST /production/serials/labels/pdf',
    'POST /production/serials/work-orders/:workOrderId/without-fibres',
    'POST /production/serials/work-orders/:workOrderId/reprint',
    'POST /production/serials/work-orders/:workOrderId/spoiled',
    'POST /production/serials/:serialId/reprint',
    'POST /production/serials/:serialId/void',
  ],
  'their own work today': ['GET /production/dispatch/mine', 'GET /production/dispatch/mywork', 'GET /production/dispatch/station'],
}
/** They have such a word for something else than a garment of an order, or refuse who is not named by a rule of their own, with a test of its own. */
const ELSEWHERE: Readonly<Record<string, readonly string[]>> = {
  'the model of a machine': [
    'GET /plant/floor/machines',
    'GET /plant/floor/machines/:machineId',
    'GET /plant/jobs/:jobId',
    'POST /plant/requests',
    'POST /plant/requests/:requestId/sign-safe',
    'POST /plant/floor/requests/:requestId/acknowledge',
    'POST /plant/floor/requests/:requestId/on-the-way',
    'POST /plant/floor/requests/:requestId/works',
    'POST /plant/jobs/:jobId/hand-back',
    'POST /plant/jobs/:jobId/reopen',
    'POST /plant/jobs/:jobId/start',
    'POST /plant/jobs/:jobId/wait',
  ],
  'the piece rates a worker is paid by': ['GET /people/piece-rates/floor/mine'],
  'the chat of a basket (platform/threads/floor)': ['GET /floor/chat'],
  'the labels still to print (shipping/packing-phone/named-box)': ['GET /production/serials/owed'],
  "the team's board (production/baskets/board)": ['GET /production/baskets/board'],
  "Quality's checks (./named-only.ts; ../queue)": [
    'GET /quality/inspections/:inspectionId/sheet',
    'POST /quality/inspections/:inspectionId/count',
    'POST /quality/inspections/:inspectionId/identity',
    'PUT /quality/inspections/:inspectionId/measurements',
    'PUT /quality/inspections/:inspectionId/results',
    'POST /quality/queue/record',
    'POST /quality/queue/scan',
  ],
}
/** Asked by a leader of the floor only. */
const LEADERS = new Set(['floor.lead', 'production.scan.behalf'])

const of = (list: Readonly<Record<string, readonly string[]>>): readonly string[] => Object.values(list).flat()

const SLOW = 900_000
let w: World
let order: Order
let teams: { readonly ofOrder: string; readonly others: string }
let secrets: readonly (readonly [what: string, text: string])[]
const leaks = (text: string): string[] => secrets.filter(([, secret]) => text.toLowerCase().includes(secret.toLowerCase())).map(([what]) => what)
const restrict = async (on: boolean) => w.force('UPDATE "SalesOrder" SET "floorRestricted" = $1', [on])

/** The schemas of every route, as the app registers it. */
const schemas = new Map<string, Json>()
const see = (route: RouteOptions): void => {
  for (const method of [route.method].flat()) schemas.set(`${method} ${route.url}`, (route.schema ?? {}) as Json)
}
/** The doors a floor device may ask, each with its right; read once, after the app is made. */
const rights = new Map<string, string>()
const permissionOf = (door: string): string => rights.get(door) ?? ''
function doors(leaders = false): string[] {
  if (rights.size === 0) for (const [door, entry] of w.app.factoryRouteManifest.routes()) if ('audiences' in entry && (entry.audiences as readonly string[]).includes('floor')) rights.set(door, String(entry.permission))
  return [...rights.keys()].filter((door) => door !== 'GET /live' && (leaders || !LEADERS.has(permissionOf(door)))).sort()
}

/** Every right a worker can have; a leader's too. */
const rightsOf = (leaders = false): Permission[] => [...new Set(doors(leaders).map(permissionOf))].filter((one) => one.includes('.')) as Permission[]

// ---- how a door is asked --------------------------------------------------------------------------------------------------------------

const TABLE: Readonly<Record<string, string>> = { operationId: 'WorkOrderOperation', reworkId: 'ReworkOrder', issueId: 'CutIssue', orderId: 'PurchaseOrder', countId: 'StockCount', jobId: 'PrintJob', versionId: 'InspectionPlanVersion' }
const rows = new Map<string, readonly string[]>()
async function idsOf(key: string): Promise<readonly string[]> {
  if (key === 'workOrderId') return [order.workOrder.id]
  if (key === 'bundleId') return [order.baskets[0]!.id]
  if (key === 'workOrderSizeId') return [order.cellId]
  if (key === 'salesOrderId') return [order.orderId]
  if (!rows.has(key)) {
    const table = TABLE[key] ?? key.slice(0, -2).replace(/^./, (one) => one.toUpperCase())
    const found = await w.admin<{ id: string }>(`SELECT id::text AS id FROM "${table}" ORDER BY id DESC LIMIT 4`).catch(() => [])
    rows.set(key, found.length > 0 ? found.map((row) => row.id) : [newId()])
  }
  return rows.get(key)!
}
async function valuesOf(key: string, schema: z.ZodType | undefined): Promise<readonly string[]> {
  if (key === 'code') return [order.baskets[0]!.code, order.baskets[1]!.code, 'T-3', order.workOrder.number]
  if (key === 'number' || key === 'q') return [order.workOrder.number, order.baskets[0]!.code]
  if (key === 'key') return ['everybody', order.baskets[0]!.id]
  if (key.endsWith('Id')) return idsOf(key)
  if (key === 'date' || key === 'day') return ['2026-12-10']
  const json = schema ? (z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json) : {}
  return (json.enum ?? json.anyOf?.flatMap((one: Json) => one.enum ?? []) ?? []).map(String)
}
/** Each address by which a door can be asked about this order. */
async function urlsOf(door: string): Promise<readonly string[]> {
  const path = door.split(' ')[1]!
  let urls = [path]
  for (const [, key] of path.matchAll(/:(\w+)/g)) {
    const values = await valuesOf(key!, undefined)
    urls = urls.flatMap((url) => values.map((value) => url.replace(`:${key}`, encodeURIComponent(value))))
  }
  let must: string[][] = [[]]
  const may: string[] = []
  for (const [key, one] of Object.entries((schemas.get(door)?.querystring?.shape ?? {}) as Record<string, z.ZodType>)) {
    const values = (await valuesOf(key, one)).map((value) => `${key}=${encodeURIComponent(value)}`)
    if (one.safeParse(undefined).success) may.push(...values)
    else must = must.flatMap((before) => (values.length > 0 ? values : [`${key}=x`]).map((value) => [...before, value]))
  }
  return urls.flatMap((url) => must.flatMap((before) => [before, ...may.map((one) => [...before, one])].map((query) => (query.length > 0 ? `${url}?${query.join('&')}` : url)))).slice(0, 40)
}

// ---- what a door can say, by its contract ----------------------------------------------------------------------------------------------

const NAMING = new Set(['style', 'styleCode', 'styleName', 'styles', 'colourway', 'colourways', 'colourwayCode', 'colourwayName', 'customer', 'customerCode', 'customerCodes', 'customerName', 'customers', 'customerRef', 'picture', 'pictures', 'product', 'model', 'modelName', 'garmentType'])
function names(schema: unknown, seen = new Set<unknown>()): boolean {
  if (typeof schema !== 'object' || schema === null || seen.has(schema)) return false
  seen.add(schema)
  const def = (schema as { _zod?: { def?: Json } })._zod?.def
  if (!def) return false
  if (def.shape && Object.entries(def.shape as Json).some(([key, one]) => NAMING.has(key) || names(one, seen))) return true
  return [def.innerType, def.element, def.in, def.out, def.valueType, ...(def.options ?? []), ...(def.items ?? [])].some((one) => names(one, seen))
}
const canName = (door: string): boolean => Object.entries((schemas.get(door)?.response ?? {}) as Json).some(([status, schema]) => status.startsWith('2') && names(schema))

// ---- the order, and the ways it stands in the workshop -----------------------------------------------------------------------------------

/** The doors that were asked: one that reads and had something to say, one that writes and was pressed for the restricted order. */
const asked = new Set<string>()
const press = async (door: string, url: string, body?: Json): Promise<Json> => {
  const answer = await w.call('hands', door.split(' ')[0] as Method, url, body ?? {})
  expect.soft({ door, leaks: leaks(answer.text) }, answer.text.slice(0, 300)).toEqual({ door, leaks: [] })
  expect.soft(answer.status < 300, `${door}: ${answer.status} ${answer.text.slice(0, 300)}`).toBe(true)
  asked.add(door)
  return answer.body
}

beforeAll(async () => {
  w = await packingWorld('named-answer', see)
  order = await w.order(3, { passed: 0 })
  const [name] = await w.admin<Record<string, string | null>>(
    `SELECT s.code AS "the product's code", s.name AS "the product", c.code AS "the colour's code", c.name AS "the colour", p.code AS "the customer's code", p."legalName" AS "the customer", p."tradeName" AS "the customer's trade name", o.number AS "the order"
     FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" JOIN "Party" p ON p.id = o."partyId" JOIN "Style" s ON s.id = l."styleId" JOIN "Colourway" c ON c.id = l."colourwayId" WHERE l.id = $1`,
    [order.lineId],
  )
  // A colour's short code ("BLK") may be a part of another word; it is asked as a value.
  secrets = Object.entries(name!).flatMap(([what, text]) => (text ? [[what, what === "the colour's code" ? `"${text}"` : text] as const] : []))
  w.hands(rightsOf())
  const [line] = await w.admin<{ id: string }>('SELECT id::text AS id FROM "Line" WHERE "siteId" = $1 ORDER BY code LIMIT 1', [w.ids.siteA1])
  await w.force('UPDATE "WorkOrder" SET "lineId" = $2 WHERE id = $1', [order.workOrder.id, line!.id])
  // An ask of the office that reaches a whole team, with the customer in its words.
  const [employee, team] = [newId(), newId()]
  await w.force(`INSERT INTO "Employee" (id, "tenantId", "companyId", "siteId", "firstName", "lastName", "displayName", "startDate") VALUES ($1, $2, $3, $4, 'Pia', 'Made-up', 'Pia', '2020-01-01')`, [employee, w.ids.tenant, w.ids.companyA, w.ids.siteA1])
  await w.force('UPDATE "Worker" SET "employeeId" = $2 WHERE id = $1', [w.ids.pia, employee])
  // The order is with their team; another team's leader leads their own.
  const [second, others] = [newId(), newId()]
  await w.force(`INSERT INTO "Employee" (id, "tenantId", "companyId", "siteId", "firstName", "lastName", "displayName", "startDate") VALUES ($1, $2, $3, $4, 'Otto', 'Made-up', 'Otto', '2020-01-01')`, [second, w.ids.tenant, w.ids.companyA, w.ids.siteA1])
  await w.force('UPDATE "Worker" SET "employeeId" = $2 WHERE id = $1', [w.ids.otherLead, second])
  await w.force(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'T-OTHER', 'Other')`, [others, w.ids.tenant, w.ids.companyA, w.ids.siteA1])
  await w.force(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, true, '2020-01-01')`, [newId(), w.ids.tenant, w.ids.siteA1, others, second])
  teams = { ofOrder: team, others }
  await w.force('INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)', [newId(), w.ids.tenant, w.ids.companyA, w.ids.brand, w.ids.siteA1, order.orderId, team])
  await w.force(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'T-SEW', 'Sewing')`, [team, w.ids.tenant, w.ids.companyA, w.ids.siteA1])
  await w.force(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", since) VALUES ($1, $2, $3, $4, $5, '2020-01-01')`, [newId(), w.ids.tenant, w.ids.siteA1, team, employee])
  await w.force(
    `INSERT INTO "FileAsk" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", target, "workOrderId", words, "fileKind", addressee, "addresseeTeamId", "dueOn", "askedById")
     VALUES ($1, $2, $3, $4, $5, $6, 'WORK_ORDER', $7, $8, 'PHOTO', 'FLOOR_TEAM', $9, '2026-12-20', $10)`,
    [newId(), w.ids.tenant, w.ids.companyA, w.ids.brand, w.ids.siteA1, order.orderId, order.workOrder.id, `A photo of the ${name!['the product']} for ${name!['the customer']}`, team, newId()],
  )
  await restrict(true)
}, SLOW)
afterAll(async () => {
  await w?.close()
}, 60_000)

describe('an order that is only for named people, for who is not named', () => {
  it('a press answers without what the garment is and whose: the extra process, the trolley, the rework', { timeout: SLOW }, async () => {
    const [first, second, third] = order.baskets
    const [line] = await w.admin<{ id: string }>('SELECT "lineId"::text AS id FROM "WorkOrder" WHERE id = $1', [order.workOrder.id])
    const made = await press('POST /production/secondary-processes', '/production/secondary-processes', { bundles: [{ code: second!.code }], kind: 'PERFORATION', place: 'IN_HOUSE' })
    expect(made.processes[0]).toMatchObject({ onlyNamed: true, bundle: { code: second!.code }, cell: { colourwayCode: '', size: '50' }, workOrder: { number: '' } })
    const process = made.processes[0].id as string
    await press('POST /production/secondary-processes/:processId/start', `/production/secondary-processes/${process}/start`)
    await press('POST /production/secondary-processes/:processId/done', `/production/secondary-processes/${process}/done`)
    const again = (await press('POST /production/secondary-processes', '/production/secondary-processes', { bundles: [{ code: third!.code }], kind: 'PERFORATION', place: 'IN_HOUSE' })).processes[0].id as string
    await press('POST /production/secondary-processes/:processId/cancel', `/production/secondary-processes/${again}/cancel`, { reason: 'Not needed after all' })
    const load = { trolley: 'T-3', bundle: first!.code, lineId: line!.id }
    const { trolley } = await press('POST /production/trolleys/load', '/production/trolleys/load', load)
    expect(trolley.bundles).toMatchObject([{ onlyNamed: true, bundle: { code: first!.code, quantity: 1 }, cell: { colourwayCode: '', size: '50' } }])
    await press('POST /production/trolleys/unload', '/production/trolleys/unload', { trolley: 'T-3', bundle: first!.code })
    await press('POST /production/trolleys/load', '/production/trolleys/load', load)
    const reworkAtOperationId = (order.workOrder.spec.operations as Json[]).find((op) => op.seq === 20)!.id
    const wanted = { bundleId: third!.id, reworkAtOperationId, quantity: 1, reasonCode: 'RESTITCH' }
    const { rework } = await press('POST /production/rework', '/production/rework', wanted)
    expect(rework).toMatchObject({ onlyNamed: true, quantity: 1, cell: { colourwayCode: '', size: '50' } })
    const started = (await press('POST /production/rework/:reworkId/start', `/production/rework/${rework.id}/start`, { version: rework.version })).rework
    await press('POST /production/rework/:reworkId/done', `/production/rework/${rework.id}/done`, { version: started.version, good: 1, scrap: 0 })
    const other = (await press('POST /production/rework', '/production/rework', wanted)).rework
    await press('POST /production/rework/:reworkId/cancel', `/production/rework/${other.id}/cancel`, { version: other.version, reason: 'Not needed after all' })
    await press('POST /production/rework', '/production/rework', wanted)
  })

  it('every door that reads: silent, or the work itself', { timeout: SLOW }, async () => {
    const silent: string[] = []
    const speaks: string[] = []
    const run = async (urls: readonly string[]): Promise<Set<string>> => {
      const said = new Set<string>()
      for (const url of urls) leaks((await w.call('hands', 'GET', url)).text).forEach((what) => said.add(what))
      return said
    }
    for (const door of doors().filter((one) => one.startsWith('GET '))) {
      const urls = await urlsOf(door)
      await restrict(false)
      const open = await run(urls)
      await restrict(true)
      const shut = await run(urls)
      if (shut.size > 0) speaks.push(door)
      else if (open.size > 0) silent.push(door)
    }
    expect.soft(speaks.filter((door) => !of(WORK).includes(door)), 'these say what the garment is, or whose').toEqual([])
    // The question is a true one: these said it while the order was open to all.
    expect.soft(silent).toEqual(expect.arrayContaining(['GET /production/scans/card', 'GET /production/bundles/scan', 'GET /production/chains/:lineId', 'GET /production/trolleys/scan', 'GET /production/trolleys/open', 'GET /production/secondary-processes/bundle', 'GET /production/rework', 'GET /production/rework/:reworkId', 'GET /production/recut-tickets/options', 'GET /production/baskets/:bundleId', 'GET /production/floor-notes/asks']))
    for (const door of [...silent, ...speaks]) asked.add(door)
  })

  it('the trolley goes to the line, and another one is taken back', { timeout: SLOW }, async () => {
    const [, , third] = order.baskets
    await press('POST /production/trolleys/send', '/production/trolleys/send', { trolley: 'T-3' })
    await press('POST /production/trolleys/receive', '/production/trolleys/receive', { trolley: 'T-3' })
    const { trolley } = await press('POST /production/trolleys/load', '/production/trolleys/load', { trolley: 'T-4', bundle: third!.code, lineId: (await w.admin<{ id: string }>('SELECT "lineId"::text AS id FROM "WorkOrder" WHERE id = $1', [order.workOrder.id]))[0]!.id })
    await press('POST /production/trolleys/:issueId/cancel', `/production/trolleys/${trolley.id}/cancel`, { version: trolley.version, reason: 'Loaded by mistake' })
  })

  it('the card of a typed code says the code, the size and the steps; the basket somebody works on now is theirs to read', { timeout: SLOW }, async () => {
    const [basket] = order.baskets
    const url = `/production/scans/card?code=${basket!.code}`
    const card = await w.call('hands', 'GET', url)
    expect(card.body).toMatchObject({ onlyNamed: true, bundle: { code: basket!.code, size: '50', colourwayCode: '', colourwayName: '' }, workOrder: { number: '', style: { code: '', name: '' } } })
    expect(card.body.operations.length).toBeGreaterThan(1)
    // They started it while the order was open to all: they go on with it, and nothing of another basket opens.
    await restrict(false)
    const more = await w.order(2, { passed: 0 })
    const [taken, beside] = more.baskets
    await w.force('DELETE FROM "OperationScan" WHERE "bundleId" = $1 AND "workOrderOperationId" = $2', [taken!.id, (more.workOrder.spec.operations as Json[]).find((op) => op.seq === 20)!.id])
    const started = await w.call('hands', 'POST', '/production/terminal/start', { clientScanId: 'named-answer-start-1', bundleId: taken!.id })
    expect(started.status, started.text.slice(0, 400)).toBe(201)
    await restrict(true)
    const mine = await w.call('hands', 'GET', `/production/scans/card?code=${taken!.code}`)
    expect(mine.body).not.toHaveProperty('onlyNamed')
    expect(leaks(mine.text)).toEqual(expect.arrayContaining(['the product', 'the colour']))
    expect(leaks((await w.call('hands', 'GET', `/production/scans/card?code=${beside!.code}`)).text)).toEqual([])
  })
  it("another team's leader is asked as everybody is, at every door, also the leaders' own; the order's leader opens it, and one that no team has opens for every leader", { timeout: SLOW }, async () => {
    // Every order here has a team.
    await w.force(
      `INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge")
       SELECT gen_random_uuid(), o."tenantId", o."companyId", o."partyId", $1, o.id, $2, true FROM "SalesOrder" o WHERE o."tenantId" = $3 AND NOT EXISTS (SELECT 1 FROM "OrderTeam" t WHERE t."salesOrderId" = o.id)`,
      [w.ids.siteA1, teams.ofOrder, w.ids.tenant],
    )
    w.hands(rightsOf(true), 'otherLead')
    const says = async (door: string): Promise<boolean> => {
      for (const url of await urlsOf(door)) if (leaks((await w.call('hands', 'GET', url)).text).length > 0) return true
      return false
    }
    const speaks: string[] = []
    for (const door of doors(true).filter((one) => one.startsWith('GET ') && !of(WORK).includes(one))) if (await says(door)) speaks.push(door)
    expect.soft(speaks, 'these say what the garment is, or whose').toEqual([])
    const pages = ['GET /production/baskets/:bundleId', 'GET /production/baskets/:bundleId/design', 'GET /production/baskets/of-page', 'GET /production/baskets/board']
    for (const [team, why] of [
      [teams.others, 'their own team has it'],
      [null, 'no team has it'],
    ] as const) {
      await w.force('UPDATE "OrderTeam" SET "teamId" = coalesce($2, "teamId"), "endedAt" = CASE WHEN $2 IS NULL THEN now() END WHERE "salesOrderId" = $1', [order.orderId, team])
      for (const door of pages) expect.soft({ door, why, opens: await says(door) }).toEqual({ door, why, opens: true })
    }
    await w.force('UPDATE "OrderTeam" SET "teamId" = $2, "endedAt" = NULL WHERE "salesOrderId" = $1', [order.orderId, teams.ofOrder])
    w.hands(rightsOf())
  })

  it('every door whose answer has a place for such a word was asked, or has its place above', () => {
    const placed = new Set([...asked, ...of(WORK), ...of(ELSEWHERE)])
    expect.soft(doors().filter((door) => canName(door) && !placed.has(door) && permissionOf(door) !== 'shipping.pack'), 'these can name a garment or a customer, and nothing here asks them').toEqual([])
    expect.soft([...of(WORK), ...of(ELSEWHERE)].filter((door) => !doors().includes(door)), 'these are no doors any more').toEqual([])
  })
})
