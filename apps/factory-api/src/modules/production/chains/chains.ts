import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { NOTHING_LEFT, bundleSizeOf, nextToReport, slowestStep } from '@nexus/factory-domain/production/baskets/board'
import { departmentOfStep } from '@nexus/factory-domain/production/baskets/steps'
import { OFFICE_CHAIN_REASON, officeChainReasonText, officeChainRefusal } from '@nexus/factory-domain/production/onbehalf/rules'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { clientIdReusedRefusal, previousStep, standingScans, type ScanRefusal } from '@nexus/factory-domain/production/scans/rules'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { orderLifeOf } from '@nexus/factory-domain/sales/order-life'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { shownPictures } from '../baskets/pictures'
import { departmentsOf } from '../baskets/board-store'
import { orderHeadsOf } from '../baskets/team'
import { refuse } from '../calls/access'
import { customerCodesOf } from '../dispatch/world'

/** owr-s5-f2: a step's names by locale (a JSON object of words; anything else: none). */
const stepWordsOf = (value: Prisma.JsonValue | null): Record<string, string> =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '')) : {}
import { wipFor } from '../scans/progress'
import { peopleWhoMayBeNamed } from '../onbehalf/report'
import { floorOf, officeOf, refuse as refuseScan, ScanRefusedError, systemView } from '../scans/access'
import type { OnBehalf } from '../scans/hooks/onbehalf'
import { reportFromOffice, reportScan } from '../scans/scans'
import { readCells, readOperations, readScanByClient, readWorkOrderScans, type Reader } from '../scans/store'
import { hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'
import { reachesWorkOrder, workOrderWhere } from '../work-orders/scope'

/**
 * Chains (owb- order workflow, S5 fl4 step 3; `_owb-fl-common.md` § 3 "fl4", settle 10; design P/lines.js chainHead, chainMatrix
 * (the office: lots × steps, red = the slowest), chainSteps (the floor: ONE step, the lots as big rows, "+12" / "−12")):
 *
 *   GET  /production/chains                       the lines with live work (RELEASED, IN_PROGRESS, ON_HOLD) allocated to them
 *   GET  /production/chains/:lineId?operationId=  the line's work orders (all of them: several on one line are several
 *                                                 work orders), each one's WIP per size × step exactly as today's scans count
 *                                                 it (factory-domain scans/wip.ts through modules/production/scans/progress
 *                                                 wipFor), and the slowest step (most garments waiting)
 *   POST /production/chains/report                "+12": the cell's next ACTIVE bundle not reported yet at that step (one that
 *                                                 reached it first) is reported in full (good = its quantity) through TODAY's
 *                                                 REPORT command (modules/production/scans reportScan: pay, cost, guards and
 *                                                 holds unchanged); nothing left → "Every bundle of this size is done here."
 *                                                 "−12" is the worker's own Undo of that scan (today's 2-minute rule, the queue
 *                                                 kind production.scan.undo).
 *
 * Who: the office with workorders.view (the base's page row), only the work orders it reaches (the brand wall); the floor with
 * production.scan at its own site. A lot is a model (the style's code and the colourway's) and a size: no customer, no money,
 * no person.
 *
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md row 31; P/lines.js chainHead, P/floor.js linesCard): the line read also carries its
 * work orders' customers by CODE (never a name: dispatch/world customerCodesOf, the floor's label) and its orders' pictures — the
 * head card's models (at most CHAIN_PICTURES) and each lot's — as the reader may see them (board orderPictures: the floor only a
 * picture shared with its site's floor; the office the order's chosen picture).
 *
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 30, 31; P/lines.js chainHead, chainMatrix "0 / 12", chainSteps "+12"): each lot
 * also carries its pieces (the cell's WorkOrderSize.quantity) and one bundle's pieces (factory-domain baskets/board bundleSizeOf over
 * the cell's ACTIVE bundles); the chain its order when every lot shown belongs to the same one — the office number, the customer's
 * CODE (the floor never a name; the office's name: owb-fl-lm13 below), the subject (baskets/team orderHeadsOf: its first order request's) and its life word
 * (factory-domain sales/order-life orderLifeOf). No money, no person.
 *
 * owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 30; P/lines.js chainHead: the office says "SEED-SO-0105 · Northline Track Days"):
 * the chain's order also carries its customer's NAME — the office only (its trade name, else its legal name, as the office board's
 * card says it), and only when the reader reaches that customer (core/permissions can() on the order's company, the line's site and
 * the order's customer: a person limited to some customers reads only theirs). The floor keeps the CODE: its `customerName` is null.
 *
 * owb-fl-lm16 (S5; LF look/S5.md row 30; P/lines.js chainSelBar "Tap a cell to count pieces at a step.", "+12 (a bundle)", "All done";
 * lead 88's yes of 2026-11-29): the office counts at a cell ON BEHALF of the person who did the work (where the site names workers)
 * or the chain's station (where it records the station):
 *
 *   GET  /production/chains/:lineId/on-behalf     who a count may name (the floor's on-behalf picker's people; the chain's stations)
 *   POST /production/chains/report-on-behalf      "+12 (a bundle)": the cell's next bundle, as "+12" picks it; "All done": every
 *                                                 bundle left, one after another (at most CHAIN_ALL_MOST a send), stopping at the
 *                                                 first refusal (the ones before it stand; the answer says why it stopped)
 *
 * Who: an office person holding production.scan.behalf at the chain's site (the floor's own right for an entry on behalf; a work
 * order of a customer their grant does not reach is not found: the brand wall). Each bundle is TODAY's REPORT sent by the office
 * (modules/production/scans reportFromOffice): every check, hold and guard of "+12" stands, and the row names the person or station
 * counted for, the office person as who entered it (createdById where it names a worker; the audit row's actor always), with the
 * office's one reason (factory-domain onbehalf/rules OFFICE_CHAIN_REASON). A count is one report per bundle and step; owr-s5-2 step 4
 * (R6 D1, P/lines.js chainSelBar "−12"): the office person takes back their OWN count right after it (./take-back.ts); a worker's
 * count stays the floor's own Undo (or a correction).
 */

/** The most pictures the chain's head card carries. */
export const CHAIN_PICTURES = 4

/** owb-fl-lm16: the most bundles one "All done" counts (the rest: another tap). */
export const CHAIN_ALL_MOST = 100

const LIVE_WORK = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
type ChainContext = OfficeContext | FloorContext

function chainContextOf(caller: Pick<CommandCaller, 'factoryContext'>): { readonly context: ChainContext; readonly right: Permission; readonly actor: Actor } {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office' && context.audience !== 'floor') throw new ForbiddenError()
  const actor = actorOf(context)
  const right = context.audience === 'floor' ? PRODUCTION_SCAN : WORKORDERS_VIEW
  if (!holds(actor, right)) throw new ForbiddenError(context.audience === 'floor' ? 'The chains are read on a floor device signed in to scan.' : 'The chains need the right to see the work orders.', context.audience === 'floor' ? 'Le catene si leggono su un tablet del reparto, dopo l’accesso per scansionare.' : 'Per le catene serve il diritto di vedere gli ordini di lavoro.')
  return { context, right, actor }
}

/** The work orders a reader may see on lines: the floor at its site; the office within the brand wall. */
const workWhere = (context: ChainContext, right: Permission, actor: Actor): Prisma.WorkOrderWhereInput =>
  context.audience === 'floor' ? { siteId: context.siteId, status: { in: [...LIVE_WORK] } } : { AND: [workOrderWhere(actor, right), { status: { in: [...LIVE_WORK] } }] }

/** GET /production/chains. */
export async function chains(caller: CommandCaller) {
  const { context, right, actor } = chainContextOf(caller)
  return systemView(caller).withClient(async (db) => {
    const counts = await db.workOrder.groupBy({ by: ['lineId'], where: { AND: [workWhere(context, right, actor), { lineId: { not: null } }] }, _count: { _all: true } })
    const lineIds = counts.flatMap((row) => (row.lineId ? [row.lineId] : []))
    const lineScope = context.audience === 'floor' ? { siteId: context.siteId } : (scopeWhere(actor, right, { company: 'companyId', site: 'siteId' }) as Prisma.LineWhereInput)
    const lines = lineIds.length === 0 ? [] : await db.line.findMany({ where: { AND: [{ id: { in: lineIds } }, lineScope] }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, code: true, name: true } })
    return { lines: lines.map((line) => ({ ...line, workOrders: counts.find((row) => row.lineId === line.id)?._count._all ?? 0 })) }
  })
}

/** The line as the reader may read it, or not found. */
async function knownLine(db: Reader, context: ChainContext, right: Permission, actor: Actor, lineId: string) {
  const line = isUuid(lineId) ? await db.line.findUnique({ where: { id: lineId }, select: { id: true, code: true, name: true, siteId: true, companyId: true } }) : null
  if (!line || (context.audience === 'floor' && line.siteId !== context.siteId) || !can(actor, right, { companyId: line.companyId, siteId: line.siteId })) throw new NotFoundError('Production line not found.')
  return line
}

/** GET /production/chains/:lineId. */
export async function chainOf(caller: CommandCaller, lineId: string, query: { readonly operationId?: string | undefined }) {
  const { context, right, actor } = chainContextOf(caller)
  return systemView(caller).withClient(async (db) => {
    const line = await knownLine(db, context, right, actor, lineId)
    const workOrders = await db.workOrder.findMany({ where: { AND: [workWhere(context, right, actor), { lineId: line.id }] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, siteId: true, companyId: true, styleId: true } })
    const departments = await departmentsOf(db, [line.companyId])
    // owr-s5-20 step 11 (look W-8 (2b); P/lines.js chainSteps: a lot is named by its MODEL, "Hoodie"): the style's name too (`modelName`).
    const styleRows = workOrders.length === 0 ? [] : await db.style.findMany({ where: { id: { in: [...new Set(workOrders.map((workOrder) => workOrder.styleId))] } }, select: { id: true, code: true, name: true } })
    const styles = new Map(styleRows.map((style) => [style.id, style.code]))
    const styleNames = new Map(styleRows.map((style) => [style.id, style.name]))
    const steps: { operationId: string; workOrderId: string; name: string; nameI18n: Record<string, string>; department: (typeof departments)[number] | null; waiting: number; done: number }[] = []
    const lots: { workOrderSizeId: string; workOrderId: string; model: string; modelName: string | null; size: string; quantity: number; bundleSize: number | null; perStep: { operationId: string; done: number; waiting: number }[]; salesOrderId: string | null }[] = []
    // owb-fl-lm8: each cell's order (its line's), for the lot's picture.
    const orderOfCell = new Map(
      workOrders.length === 0
        ? []
        : (await db.workOrderSize.findMany({ where: { workOrderId: { in: workOrders.map((workOrder) => workOrder.id) } }, select: { id: true, salesOrderLine: { select: { orderId: true } } } })).map((cell) => [cell.id, cell.salesOrderLine?.orderId ?? null]),
    )
    for (const workOrder of workOrders) {
      const operations = await readOperations(db, workOrder.id)
      if (query.operationId && !operations.some((operation) => operation.id === query.operationId)) continue
      const wip = await wipFor(db, workOrder)
      // owr-s5-f2 (FLOOR finish audit row 5; P floor.js:28 `myOp.ur`, lines.js:30-31 FL(op)): + each step's translated names (the routing
      // step's, else its library operation's), so an Urdu floor reads the step in Urdu over its English.
      const facts = new Map((await db.workOrderOperation.findMany({ where: { workOrderId: workOrder.id }, select: { id: true, routingOperation: { select: { departmentId: true, nameI18n: true } }, libraryOperation: { select: { departmentId: true, nameI18n: true } } } })).map((row) => [row.id, row]))
      const shown = wip.operations.filter((operation) => operation.scanRequired && (!query.operationId || operation.operationId === query.operationId))
      for (const operation of shown) {
        const kind = operations.find((entry) => entry.id === operation.operationId)?.workCentreKind ?? 'SEWING'
        const fact = facts.get(operation.operationId)
        const look = departmentOfStep({ routingDepartmentId: fact?.routingOperation?.departmentId ?? null, operationDepartmentId: fact?.libraryOperation?.departmentId ?? null, workCentreKind: kind }, departments)
        steps.push({ operationId: operation.operationId, workOrderId: workOrder.id, name: operation.name, nameI18n: stepWordsOf(fact?.routingOperation?.nameI18n ?? fact?.libraryOperation?.nameI18n ?? null), department: look ? (departments.find((department) => department.id === look.id) ?? null) : null, waiting: operation.waiting, done: operation.good })
      }
      // owb-fl-lm11: the cells' ACTIVE bundles (one bundle's pieces of each lot).
      const bundles = await db.bundle.findMany({ where: { workOrderId: workOrder.id, status: 'ACTIVE' }, select: { workOrderSizeId: true, quantity: true, status: true } })
      for (const cell of await readCells(db, workOrder.id)) {
        lots.push({
          workOrderSizeId: cell.id,
          workOrderId: workOrder.id,
          model: [styles.get(workOrder.styleId), cell.colourwayCode].filter((part) => part).join(' '),
          modelName: styleNames.get(workOrder.styleId)?.trim() || null,
          size: cell.size,
          quantity: cell.quantity,
          bundleSize: bundleSizeOf(bundles.filter((bundle) => bundle.workOrderSizeId === cell.id)),
          perStep: shown.map((operation) => {
            const flow = operation.cells.find((entry) => entry.workOrderSizeId === cell.id)
            return { operationId: operation.operationId, done: flow?.good ?? 0, waiting: flow?.waiting ?? 0 }
          }),
          salesOrderId: orderOfCell.get(cell.id) ?? null,
        })
      }
    }
    const slowest = slowestStep(steps)
    // owb-fl-lm8: the customers' codes of the work orders shown, and the orders' pictures as this reader may see them.
    const shownOrders = [...new Set(lots.map((lot) => lot.workOrderId))]
    const codes = await customerCodesOf(db, shownOrders)
    const customerCodes = [...new Set(shownOrders.flatMap((workOrderId) => (codes.get(workOrderId) ? [codes.get(workOrderId)!] : [])))]
    const orders = [...new Set(lots.flatMap((lot) => (lot.salesOrderId ? [lot.salesOrderId] : [])))]
    const pictures = await shownPictures(systemView(caller), db, lots.map((lot) => lot.workOrderSizeId), context.audience)
    // owb-fl-lm11: the chain's order — only when every lot shown belongs to the same one (none, or several: null).
    const only = orders.length === 1 && lots.every((lot) => lot.salesOrderId === orders[0]) ? orders[0]! : null
    const head = only ? (await orderHeadsOf(db, [only])).get(only) : undefined
    const sold = only ? await db.salesOrder.findUnique({ where: { id: only }, select: { status: true, companyId: true, partyId: true } }) : null
    const status = sold?.status
    // owb-fl-lm13 (look row 30; P/lines.js chainHead `door === 'office'`): the customer's NAME for the office only, and only when
    // the reader reaches that customer (the work orders above are already walled; asked again on the order's own customer).
    const customerName =
      context.audience === 'office' && sold && can(actor, right, { companyId: sold.companyId, siteId: line.siteId, partyId: sold.partyId })
        ? await db.party.findUnique({ where: { id: sold.partyId }, select: { legalName: true, tradeName: true } }).then((party) => (party ? (party.tradeName ?? party.legalName) : null))
        : null
    const order =
      only && head && status
        ? {
            salesOrderId: only,
            number: head.number,
            customerCode: codes.get(lots.find((lot) => lot.salesOrderId === only)!.workOrderId) ?? null,
            customerName,
            subject: head.subject,
            life: orderLifeOf({ order: { status: status as SalesOrderStatus } }).life,
          }
        : null
    return {
      line: { id: line.id, code: line.code, name: line.name },
      customerCodes,
      order,
      pictures: [...new Map([...pictures.values()].map((picture) => [picture.fileId, picture])).values()].slice(0, CHAIN_PICTURES),
      steps: steps.map((step) => ({ ...step, department: step.department ? { id: step.department.id, number: step.department.number, name: step.department.name, shortName: step.department.shortName, tone: step.department.tone, icon: step.department.icon, nameI18n: step.department.nameI18n } : null, slowest: step.operationId === slowest })),
      lots: lots.map(({ salesOrderId: _order, ...lot }) => ({ ...lot, picture: pictures.get(lot.workOrderSizeId) ?? null })),
    }
  })
}

export interface ChainReportBody {
  readonly lineId: string
  readonly operationId: string
  readonly workOrderSizeId: string
  readonly clientEventId: string
}

/** The cell's next bundle "+12" reports at the step (factory-domain baskets/board nextToReport), or null: nothing left. */
async function nextBundleAt(db: Reader, operation: { readonly id: string; readonly workOrderId: string }, workOrderSizeId: string) {
  const operations = await readOperations(db, operation.workOrderId)
  const standing = standingScans(await readWorkOrderScans(db, operation.workOrderId))
  const bundles = await db.bundle.findMany({ where: { workOrderId: operation.workOrderId, workOrderSizeId }, select: { id: true, code: true, quantity: true, workOrderSizeId: true, status: true, createdAt: true } })
  return nextToReport(bundles, { workOrderSizeId, operationId: operation.id, previousOperationIds: previousStep(operations, operation.id).map((step) => step.id), standing: new Set(standing.keys()) })
}

/** POST /production/chains/report: "+12" (see the file's head). */
export async function reportOnChain(caller: CommandCaller, body: ChainReportBody) {
  const context = floorOf(caller)
  const actor = actorOf(context)
  const picked = await systemView(caller).withClient(async (db) => {
    // A resent tap: the scan this device made under the id, nothing picked again.
    const before = await readScanByClient(db, context.deviceId, body.clientEventId)
    if (before) {
      const bundle = await db.bundle.findUnique({ where: { id: before.bundleId }, select: { id: true, code: true, quantity: true } })
      return { replay: before, bundle: bundle! }
    }
    const operation = isUuid(body.operationId) ? await db.workOrderOperation.findUnique({ where: { id: body.operationId }, select: { id: true, workOrderId: true, workOrder: { select: { siteId: true, companyId: true, lineId: true, status: true } } } }) : null
    if (!operation || operation.workOrder.siteId !== context.siteId || operation.workOrder.lineId !== body.lineId || !can(actor, PRODUCTION_SCAN, { companyId: operation.workOrder.companyId, siteId: operation.workOrder.siteId })) throw new NotFoundError('Step not found on this line.')
    const cell = await db.workOrderSize.findFirst({ where: { id: body.workOrderSizeId, workOrderId: operation.workOrderId }, select: { id: true } })
    if (!cell) throw new NotFoundError('Size not found on this work order.')
    const next = await nextBundleAt(db, operation, cell.id)
    if (!next) refuse(NOTHING_LEFT)
    return { replay: null, bundle: next! }
  })
  if (picked.replay) return { scan: { id: picked.replay.id }, bundle: { id: picked.bundle.id, code: picked.bundle.code, quantity: picked.bundle.quantity }, operationId: picked.replay.workOrderOperationId, replayed: true }
  // Today's REPORT, as a scan of the bundle at the step (the device's own session: its worker, its station, its guards).
  const answer = await reportScan(caller, { clientScanId: body.clientEventId, bundleId: picked.bundle.id, workOrderOperationId: body.operationId, good: picked.bundle.quantity })
  // owb-fl2: a basket moved back to this step by hand and reported again moves on (the second Done): no scan, nothing to undo.
  return { scan: answer.scan === null ? null : { id: answer.scan.id }, bundle: { id: picked.bundle.id, code: picked.bundle.code, quantity: picked.bundle.quantity }, operationId: body.operationId, replayed: answer.replayed }
}

// ---- owb-fl-lm16: the office counts at a chain's cell on someone's behalf (see the file's head) ---------------------------------------

const BEHALF_HERE = 'Counting for someone on this chain needs the right to enter a report on their behalf at its site.'

/** GET /production/chains/:lineId/on-behalf: who a count may name. */
export async function chainBehalfOf(caller: CommandCaller, lineId: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  return systemView(caller).withClient(async (db) => {
    const line = isUuid(lineId) ? await db.line.findUnique({ where: { id: lineId }, select: { id: true, siteId: true, companyId: true } }) : null
    if (!line) throw new NotFoundError('Production line not found.')
    if (!can(actor, PRODUCTION_SCAN_BEHALF, { companyId: line.companyId, siteId: line.siteId })) throw new ForbiddenError(BEHALF_HERE)
    const subject = await scanSubjectFor(db, line.siteId)
    if (subject === 'STATION') {
      const stations = await db.station.findMany({ where: { siteId: line.siteId, lineId: line.id, status: 'ACTIVE' }, select: { id: true, name: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
      return { subject, who: stations }
    }
    const self = await db.worker.findFirst({ where: { siteId: line.siteId, userId: context.actorId }, select: { id: true } })
    return { subject, who: await peopleWhoMayBeNamed(db, line.siteId, self?.id ?? null) }
  })
}

export interface ChainReportForBody extends ChainReportBody {
  readonly workerId?: string | undefined
  readonly stationId?: string | undefined
  readonly all?: boolean | undefined
}

type Counted = { readonly scan: { readonly id: string } | null; readonly bundle: { readonly id: string; readonly code: string; readonly quantity: number } }

/** POST /production/chains/report-on-behalf: "+12 (a bundle)" or "All done", for the person or station picked (see the file's head). */
export async function reportOnChainFor(caller: CommandCaller, body: ChainReportForBody) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const keyOf = (n: number) => (body.all ? `${body.clientEventId}.${n}` : body.clientEventId)
  const facts = await systemView(caller).withClient(async (db) => {
    const operation = isUuid(body.operationId) ? await db.workOrderOperation.findUnique({ where: { id: body.operationId }, select: { id: true, workOrderId: true, workOrder: { select: { siteId: true, companyId: true, partyId: true, lineId: true } } } }) : null
    // A step of another line, or of a work order the grant does not reach (another customer's: the brand wall), is not found.
    if (!operation || operation.workOrder.lineId !== body.lineId || !reachesWorkOrder(actor, PRODUCTION_SCAN_BEHALF, operation.workOrder)) throw new NotFoundError('Step not found on this line.')
    const cell = await db.workOrderSize.findFirst({ where: { id: body.workOrderSizeId, workOrderId: operation.workOrderId }, select: { id: true } })
    if (!cell) throw new NotFoundError('Size not found on this work order.')
    const siteId = operation.workOrder.siteId
    const person = body.workerId ? await db.worker.findFirst({ where: { id: body.workerId, siteId, status: 'ACTIVE' }, select: { id: true } }) : null
    const station = body.stationId ? await db.station.findFirst({ where: { id: body.stationId, siteId, lineId: body.lineId, status: 'ACTIVE' }, select: { id: true } }) : null
    const self = await db.worker.findFirst({ where: { siteId, userId: context.actorId }, select: { id: true } })
    return {
      operation: { id: operation.id, workOrderId: operation.workOrderId },
      siteId,
      // A resend answers what was counted first, whatever changed since (as the floor's entry on behalf).
      sent: (await readScanByClient(db, null, keyOf(1))) !== null,
      refusal: officeChainRefusal({
        scanSubject: await scanSubjectFor(db, siteId),
        selfWorkerId: self?.id ?? null,
        workerId: body.workerId ?? null,
        personHere: person !== null,
        acknowledged: person ? await hasAcknowledgedNotice(db, siteId, person.id) : false,
        stationId: body.stationId ?? null,
        stationHere: station !== null,
      }),
    }
  })
  if (!facts.sent && facts.refusal) refuseScan(facts.refusal)
  const onBehalf: OnBehalf = { workerId: body.workerId ?? null, stationId: body.stationId ?? null, reasonCode: OFFICE_CHAIN_REASON.code, reason: officeChainReasonText() }
  const reports: Counted[] = []
  let replayed = true
  let stopped: Pick<ScanRefusal, 'code' | 'message' | 'fix'> | null = null
  for (let n = 1; n <= (body.all ? CHAIN_ALL_MOST : 1); n++) {
    const clientScanId = keyOf(n)
    const picked = await systemView(caller).withClient(async (db) => {
      const before = await readScanByClient(db, null, clientScanId)
      if (before) {
        if (before.kind !== 'REPORT' || before.workOrderOperationId !== body.operationId) refuseScan(clientIdReusedRefusal(clientScanId))
        return { replay: before, bundle: (await db.bundle.findUnique({ where: { id: before.bundleId }, select: { id: true, code: true, quantity: true } }))! }
      }
      return { replay: null, bundle: await nextBundleAt(db, facts.operation, body.workOrderSizeId) }
    })
    if (picked.replay) {
      reports.push({ scan: { id: picked.replay.id }, bundle: { id: picked.bundle.id, code: picked.bundle.code, quantity: picked.bundle.quantity } })
      continue
    }
    if (!picked.bundle) {
      if (reports.length === 0) refuse(NOTHING_LEFT)
      break
    }
    const bundle = { id: picked.bundle.id, code: picked.bundle.code, quantity: picked.bundle.quantity }
    try {
      // Today's REPORT, sent by the office for the person or station picked (every check, hold and guard of "+12").
      const answer = await reportFromOffice(caller, facts.siteId, { clientScanId, bundleId: bundle.id, workOrderOperationId: body.operationId, good: bundle.quantity, onBehalf })
      replayed = replayed && answer.replayed
      reports.push({ scan: answer.scan === null ? null : { id: answer.scan.id }, bundle })
    } catch (error) {
      // "All done": the bundles before stand and the answer says why it stopped. The first bundle's refusal is the 409.
      if (!(error instanceof ScanRefusedError) || reports.length === 0) throw error
      stopped = { code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix }
      replayed = false
      break
    }
  }
  return { reports, pieces: reports.reduce((sum, report) => sum + report.bundle.quantity, 0), replayed: replayed && reports.length > 0, stopped }
}
