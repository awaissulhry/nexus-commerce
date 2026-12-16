/**
 * Claude tools for fulfilment, PR 3 (plan docs/fulfillment-redesign/mcp-tools, Owner 2026-12-15) — the stock and supply
 * reads. Each tool asks the service behind the page and counts nothing itself, so Claude and the page always say the same:
 *
 *   supply-status        low / out per SKU with the next step; one SKU's story                Supply desk
 *   replenishment-setup  reorder settings, events, what-ifs, job health, automatic orders     Replenishment
 *   transfer-orders      transfer orders between own warehouses, or one with its lines        Stock › Transfers
 *   lot-trace            lots, expiry, where a lot went, recalls, serial numbers              Stock › Lots
 *
 * Read only: nothing is written, queued or sent. Automatic orders are only read: no tool ever switches them. Money,
 * people and links: ./fba-answer.ts (an amount in a sentence needs both the costs and the fees right here).
 */
import { z } from 'zod'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { SUPPLY_LEVELS } from '@nexus/shared/supply-status'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { DEFAULT_PAGE_SIZE, InvalidCursorError, MAX_CURSOR_LENGTH, MAX_PAGE_SIZE, cursorScope, decodeCursor, encodeCursor, pageSize } from '../../../lib/pagination/cursor.js'
import { readLiveProcesses } from '../../../lib/runtime-status/process-snapshot.js'
import { getAutoPoStatus, readAutoPoControls } from '../../auto-po.service.js'
import { listLots, listLotsOfOrder, listRecalls, traceLotBackward, traceLotForward } from '../../lot.service.js'
import { readReplenishmentHealth } from '../../replenishment/replenishment-health.service.js'
import { listRetailEvents } from '../../replenishment/retail-events.service.js'
import { defaultRule, listRules } from '../../replenishment/rules.service.js'
import { listScenarios, readScenario, readScenarioRun } from '../../replenishment/scenario-read.service.js'
import { listSerials, traceSerial } from '../../serial.service.js'
import { getTransfer, getTransferByNumber, listTransfers, TransferRefusal } from '../../stock/stock-transfer.service.js'
import { getSupplyStatus, listSupplyStatuses, SUPPLY_DISABLED_WORDS, SUPPLY_SORTS, SupplyStatusError, supplyStatusDisabled } from '../../supply/supply-status.service.js'
import { getSupplyStory, STORY_RANGES } from '../../supply/supply-story.service.js'
import type { AgentTool, ToolContext, ToolResult } from '../tool-types.js'
import { forClaude } from './fba-answer.js'
import { PRODUCT_NOT_FOUND } from './live-product.js'

const costs = FIELDS.financialsCostsView
const AMOUNTS = [costs, FIELDS.financialsFeesView] as const
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value)
const flag = z.preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean())
const idArg = z.string().trim().min(1).max(64)
const skuArg = z.string().trim().min(1).max(100)
const limitArg = (what: string) => z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`${what} per page (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE})`)
const cursorArg = z.string().min(1).max(MAX_CURSOR_LENGTH).optional().describe('nextCursor from the previous page, with the same filters; omit it for the first page')
const NESTED_CAP = 50
const clip = (text: string | null | undefined, cap = 300) => (text == null ? null : text.length > cap ? `${text.slice(0, cap - 1)}…` : text)
/** The first rows, and how many are not shown. */
const some = <T>(rows: readonly T[], cap = NESTED_CAP) => ({ shown: rows.slice(0, cap), ...(rows.length > cap ? { moreNotShown: rows.length - cap } : {}) })

class Wrong extends Error {}

async function pageRead(ctx: ToolContext, work: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return { ok: true, data: await forClaude(await work(), ctx, AMOUNTS) }
  } catch (error) {
    if (error instanceof InvalidCursorError) return { ok: false, error: `The cursor is wrong: ${error.message}` }
    if (error instanceof SupplyStatusError || error instanceof TransferRefusal || error instanceof Wrong) return { ok: false, error: error.message }
    throw error
  }
}

/** The page's own cursor, sealed to one tool, one business and one set of filters. */
export function pager(tool: string, args: Record<string, unknown>) {
  const { limit: _limit, cursor, ...filters } = args
  const scope = cursorScope(tool, { business: workspaceIdForQuery(), ...filters })
  const at = decodeCursor(scope, cursor as string | undefined)
  return { at: at ? String(at.values[0]) : null, next: (value: string | null) => (value == null ? null : encodeCursor(scope, { values: [value], id: 'page' })) }
}

/** The live products named by id or SKU, in the order asked, and what does not exist here. */
async function productsOf(ids: readonly string[] = [], skus: readonly string[] = []) {
  if (!ids.length && !skus.length) return null
  const rows = await prisma.product.findMany({ where: { deletedAt: null, OR: [{ id: { in: [...ids] } }, { sku: { in: [...skus] } }] }, select: { id: true, sku: true, name: true } })
  const found = [...ids.map((id) => rows.find((r) => r.id === id)), ...skus.map((sku) => rows.find((r) => r.sku === sku))]
  const products = [...new Map(found.flatMap((r) => (r ? [[r.id, r] as const] : []))).values()]
  return { products, unknown: [...ids.filter((id) => !rows.some((r) => r.id === id)), ...skus.filter((sku) => !rows.some((r) => r.sku === sku))] }
}
async function productOf(id?: string, sku?: string) {
  if (id === undefined && sku === undefined) return null
  if (id !== undefined && sku !== undefined) throw new Wrong('Name one: productId or sku.')
  const named = await productsOf(id !== undefined ? [id] : [], sku !== undefined ? [sku] : [])
  const product = named?.products[0]
  if (!product) throw new Wrong(PRODUCT_NOT_FOUND)
  return product
}

const read = { category: 'fulfillment', riskTier: 'low', readOnly: true, openWorld: false } as const satisfies Partial<AgentTool>

// ── supply-status ─────────────────────────────────────────────────────────────────────────────────────

const supplyStatus: AgentTool = {
  ...read,
  name: 'supply-status',
  title: 'Supply status',
  input: z.object({
    productIds: z.array(idArg).min(1).max(200).optional().describe('only these Nexus product ids'),
    skus: z.array(skuArg).min(1).max(200).optional().describe('only these exact SKUs'),
    query: z.string().trim().min(1).max(100).optional().describe('SKUs or names that contain this text'),
    levels: z.array(z.preprocess(upper, z.enum(SUPPLY_LEVELS))).min(1).max(SUPPLY_LEVELS.length).optional().describe('only these levels'),
    where: z.preprocess(upper, z.enum(['OWN', 'FBA', 'BOTH'])).optional().describe('only SKUs whose level comes from the own warehouses, from Amazon FBA, or from both'),
    sort: z.enum(SUPPLY_SORTS).optional().describe('level = the worst first (default), cover = the shortest cover first, or sku'),
    story: idArg.optional().describe('a product id: what moved its supply, newest first, and what is ahead (then only days and cursor count)'),
    days: z.coerce.number().int().refine((d) => (STORY_RANGES as readonly number[]).includes(d), `one of ${STORY_RANGES.join(', ')}`).optional().describe('with story: how far back, 30, 90 (default) or 365 days'),
    limit: limitArg('SKUs'),
    cursor: cursorArg,
  }),
  requires: [F.replenishmentView],
  restrictedFields: { amountCents: costs },
  description:
    'Which SKUs are out, critical or low, as the Supply desk says it: one level per SKU from the own warehouses and Amazon FBA '
    + '(each lane with its units, days of cover and speed), the rule that set the level, what is on its way (purchase orders, '
    + 'inbound, FBA) and the next step in one sentence. counts = SKUs per level for the same filters. amazonStockRead says when '
    + 'Amazon\'s numbers were last read; warnings name a source that could not be read. With story = a product id: every event '
    + 'that moved this SKU\'s supply (orders to suppliers, receipts, corrections, FBA sends, stockouts, alerts) and the dates ahead. '
    + 'Order suggestions with quantities: replenishment-suggestions; what to send to Amazon: fba-send-needs. FBA stock is '
    + 'Amazon\'s number: Nexus only reads it.',
  handler: (args, ctx) => pageRead(ctx, async () => {
    const a = args as { productIds?: string[]; skus?: string[]; query?: string; levels?: string[]; where?: string; sort?: string; story?: string; days?: number; limit?: number }
    if (supplyStatusDisabled()) throw new Wrong(SUPPLY_DISABLED_WORDS)
    const page = pager('supply-status', args)
    if (a.story) {
      const { generatedAt: _now, nextCursor, ...story } = await getSupplyStory(a.story, { range: a.days ?? null, cursor: page.at })
      return { story: { ...story, nextCursor: page.next(nextCursor) } }
    }
    const named = await productsOf(a.productIds, a.skus)
    if (named && !named.products.length) return { items: [], unknown: named.unknown, nextCursor: null }
    const size = pageSize(a.limit)
    const at = page.at ? Number(page.at) : 1
    const out = await listSupplyStatuses({
      ids: named?.products.map((p) => p.id).join(',') ?? null, q: a.query ?? null, level: a.levels?.join(',') ?? null, where: a.where ?? null,
      sort: a.sort ?? null, page: at, pageSize: size,
    })
    const unfiltered = !a.query && !a.levels && !a.where
    // One SKU without a level: the page's own words say why (a parent, switched off, or sold from another business's stock).
    if (named?.products.length === 1 && !out.total && unfiltered) await getSupplyStatus(named.products[0].id)
    const judged = new Set(out.rows.map((r) => r.productId))
    return {
      items: out.rows.map(({ thumbnailUrl: _photo, parent, ads: _ads, ...row }) => ({ ...row, parent: parent && { id: parent.id, sku: parent.sku, name: parent.name } })),
      total: out.total, counts: out.counts, atRiskWhere: out.countsByWhere, waitingByPage: out.countsByPage, amazonStockRead: out.fbaRead, warnings: out.warnings,
      ...(named?.unknown.length ? { unknown: named.unknown } : {}),
      ...(named && unfiltered && out.total <= size && named.products.some((p) => !judged.has(p.id))
        ? { noStatus: named.products.filter((p) => !judged.has(p.id)).map((p) => ({ productId: p.id, sku: p.sku })), noStatusWhy: 'A parent, a product that is switched off, or one sold from another business\'s shared stock has no supply status.' }
        : {}),
      nextCursor: page.next(at * size < out.total ? String(at + 1) : null),
    }
  }),
}

// ── replenishment-setup ───────────────────────────────────────────────────────────────────────────────

const VIEWS = ['settings', 'events', 'scenarios', 'jobs', 'automatic-orders'] as const
const SETUP_MONEY = Object.fromEntries([
  'baselineCostCents', 'scenarioCostCents', 'deltaCostCents', 'totalCostDeltaCents', 'totalCostCentsCreated', 'declinedCostCeiling',
  'defaultCostCentsEurPerPo', 'maxCostCentsEurPerPo',
].map((key) => [key, costs]))

const replenishmentSetup: AgentTool = {
  ...read,
  name: 'replenishment-setup',
  title: 'Replenishment setup',
  input: z.object({
    view: z.enum(VIEWS).optional().describe('settings = reorder settings per product (default), events, scenarios = what-ifs, jobs = the nightly jobs, automatic-orders'),
    productIds: z.array(idArg).min(1).max(100).optional().describe('settings of these products'),
    skus: z.array(skuArg).min(1).max(100).optional().describe('settings of these exact SKUs'),
    scenarioId: idArg.optional().describe('one what-if with its latest runs'),
    runId: idArg.optional().describe('with scenarioId: one run with its result per SKU'),
    includeInactive: flag.optional().describe('events: also those switched off'),
    limit: limitArg('settings'),
    cursor: cursorArg,
  }),
  requires: [F.replenishmentView],
  restrictedFields: SETUP_MONEY,
  description:
    'How reordering is set up, as the Replenishment pages show it. settings: per product the low level (minStock), reorder point '
    + '(reorderPoint), order units (reorderQuantity), the supplier, and whether automatic orders may include it (autoTriggerEnabled); '
    + 'updatedAt is the version a change needs. Without productIds or skus: every product with saved settings; a named product '
    + 'without any is shown with the defaults (saved: false). events: sales events that raise the forecast. scenarios: what-ifs with '
    + 'their last run; scenarioId, and runId, open one. jobs: the nightly jobs with last run, next run and last error. '
    + 'automatic-orders: whether Nexus makes purchase orders by itself, its limits and the last run — read only: Claude never '
    + 'switches it on or off.',
  handler: (args, ctx) => pageRead(ctx, async () => {
    const a = args as { view?: (typeof VIEWS)[number]; productIds?: string[]; skus?: string[]; scenarioId?: string; runId?: string; includeInactive?: boolean; limit?: number }
    const view = a.view ?? (a.scenarioId ? 'scenarios' : 'settings')
    if (a.runId && !a.scenarioId) throw new Wrong('runId needs its scenarioId.')
    if (a.scenarioId && view !== 'scenarios') throw new Wrong('scenarioId goes with view "scenarios".')
    if ((a.productIds || a.skus) && view !== 'settings') throw new Wrong('productIds and skus go with view "settings".')

    if (view === 'events') return listRetailEvents({ includeInactive: a.includeInactive === true })
    if (view === 'jobs') {
      const health = await readReplenishmentHealth()
      return {
        counts: health.counts,
        jobs: health.jobs.map((j) => ({
          job: j.label, page: j.area, on: j.gate.enabled, scheduled: j.scheduled, schedule: `${j.schedule.expression} (UTC)`, nextRunAt: j.nextRunAt,
          lastRun: j.lastRun && { ...j.lastRun, summary: clip(j.lastRun.summary) }, lastSuccessAt: j.lastSuccessAt,
          lastError: j.lastError && { ...j.lastError, message: clip(j.lastError.message) }, unknown: j.unknown,
        })),
      }
    }
    if (view === 'automatic-orders') {
      const [{ lastRun, triggerUrgencies }, controls] = await Promise.all([getAutoPoStatus(), readLiveProcesses().then(readAutoPoControls)])
      const { workspaceId: _w, ...run } = lastRun ?? { workspaceId: null }
      return {
        // null = the scheduler has not reported: not known, never "off".
        on: controls.env.cronOn, switch: controls.env.note, forUrgencies: triggerUrgencies,
        limits: { defaultQtyPerPo: controls.ceilings.defaultQtyPerPo, defaultCostCentsEurPerPo: controls.ceilings.defaultCostCentsEurPerPo, suppliers: some(controls.ceilings.optedInSuppliers) },
        lastRun: lastRun && { ...run, notes: clip(lastRun.notes, 2000) },
      }
    }
    if (view === 'scenarios') {
      if (a.scenarioId && a.runId) {
        const run = await readScenarioRun(a.scenarioId, a.runId)
        if (!run) throw new Wrong('Run not found')
        const out = (run.output ?? {}) as { summary?: unknown; recommendations?: Array<{ deltaQty?: number }>; warnings?: string[] }
        const rows = [...(out.recommendations ?? [])].sort((x, y) => Math.abs(y.deltaQty ?? 0) - Math.abs(x.deltaQty ?? 0))
        return {
          run: {
            id: run.id, scenarioId: run.scenarioId, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt, errorMessage: clip(run.errorMessage),
            summary: out.summary ?? null, warnings: out.warnings ?? [], perSku: some(rows),
          },
        }
      }
      if (a.scenarioId) {
        const scenario = await readScenario(a.scenarioId)
        if (!scenario) throw new Wrong('Scenario not found')
        const { workspaceId: _w, ...shown } = scenario
        return { scenario: shown }
      }
      const { shown, ...more } = some(await listScenarios())
      return { scenarios: shown.map(({ workspaceId: _w, runs, ...s }) => ({ ...s, lastRun: runs[0] ?? null })), ...more }
    }

    const page = pager('replenishment-setup', args)
    const named = await productsOf(a.productIds, a.skus)
    const out = await listRules({ ...(named ? { productIds: named.products.map((p) => p.id) } : {}), cursor: named ? null : page.at, limit: named ? 200 : pageSize(a.limit) })
    const stored = new Map(out.items.map((r) => [r.productId, r]))
    const rows = named
      ? named.products.map((p) => ({ saved: stored.has(p.id), ...(stored.get(p.id) ?? { ...defaultRule(p.id), sku: p.sku, name: p.name }) }))
      : out.items.map((r) => ({ saved: true, ...r }))
    const supplierIds = [...new Set(rows.flatMap((r) => r.preferredSupplierId ?? []))]
    const suppliers = new Map(supplierIds.length ? (await prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]) : [])
    return {
      settings: rows.map(({ id: _id, notes, preferredSupplierId, ...r }) => ({
        ...r, supplier: preferredSupplierId ? { id: preferredSupplierId, name: suppliers.get(preferredSupplierId) ?? null } : null, notes: clip(notes),
      })),
      ...(named?.unknown.length ? { unknown: named.unknown } : {}),
      nextCursor: page.next(named ? null : out.nextCursor),
    }
  }),
}

// ── transfer-orders ───────────────────────────────────────────────────────────────────────────────────

const TRANSFER_STATUSES = ['DRAFT', 'READY', 'IN_TRANSIT', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'] as const

/** A line as the service answers it (its own type keeps only the product). */
type TransferLine = {
  id: string; productId: string; quantity: number; quantityShipped: number; quantityReceived: number; quantityLost: number; inTransit: number
  product: { sku: string; title: string | null; variant: string | null } | null
}

function transferView(t: Awaited<ReturnType<typeof getTransfer>>, lineCap: number) {
  const all = t.lines as unknown as TransferLine[]
  const sum = (pick: (line: TransferLine) => number) => all.reduce((n, line) => n + pick(line), 0)
  const place = (l: { code: string; name: string }) => ({ code: l.code, name: l.name })
  const lines = some(all, lineCap)
  return {
    id: t.id, number: t.number, reference: t.reference, status: t.status, version: t.version,
    from: place(t.sourceLocation), to: place(t.destinationLocation),
    units: { planned: sum((l) => l.quantity), shipped: sum((l) => l.quantityShipped), received: sum((l) => l.quantityReceived), lost: sum((l) => l.quantityLost), inTransit: t.inTransit },
    lines: lines.shown.map((l) => ({
      lineId: l.id, productId: l.productId, sku: l.product?.sku ?? null, title: l.product?.title ?? null, variant: l.product?.variant ?? null,
      planned: l.quantity, shipped: l.quantityShipped, received: l.quantityReceived, lost: l.quantityLost, inTransit: l.inTransit,
    })),
    ...(lines.moreNotShown ? { moreLines: lines.moreNotShown } : {}),
    createdBy: t.createdBy, createdAt: t.createdAt, readyAt: t.readyAt, shippedAt: t.shippedAt, receivedAt: t.receivedAt, closedAt: t.closedAt, cancelledAt: t.cancelledAt,
    notes: clip(t.notes),
  }
}

const transferOrders: AgentTool = {
  ...read,
  name: 'transfer-orders',
  title: 'Transfer orders',
  input: z.object({
    transferId: idArg.optional().describe('one transfer, by id'),
    number: z.preprocess(upper, z.string().min(1).max(40)).optional().describe('one transfer, by its number, e.g. TR-000123'),
    statuses: z.array(z.preprocess(upper, z.enum(TRANSFER_STATUSES))).min(1).max(TRANSFER_STATUSES.length).optional().describe('only these statuses'),
    location: z.string().trim().min(1).max(64).optional().describe('only transfers from or to this location code (as stock-locations shows it)'),
    query: z.string().trim().min(1).max(100).optional().describe('the number, the reference or a SKU on a line contains this text'),
    limit: limitArg('transfers'),
    cursor: cursorArg,
  }),
  requires: [F.inventoryView],
  description:
    'Transfer orders between the business\'s own warehouses, newest first: number, status, from and to, and the units planned, '
    + 'shipped, received, lost and still in transit, per line. transferId or number opens one with every line and its version. '
    + 'An instant move (transfer-stock) is in the list too. A send to Amazon is not a transfer order: fba-shipment-options.',
  handler: (args, ctx) => pageRead(ctx, async () => {
    const a = args as { transferId?: string; number?: string; statuses?: (typeof TRANSFER_STATUSES)[number][]; location?: string; query?: string; limit?: number }
    if (a.transferId && a.number) throw new Wrong('Name one: transferId or number.')
    if (a.transferId || a.number) return { transfer: transferView(a.transferId ? await getTransfer(a.transferId) : await getTransferByNumber(a.number!), 500) }
    const page = pager('transfer-orders', args)
    const location = a.location ? await prisma.stockLocation.findFirst({ where: { code: a.location }, select: { id: true } }) : null
    if (a.location && !location) throw new Wrong(`No location has the code "${a.location}".`)
    const out = await listTransfers({ status: a.statuses, locationId: location?.id, q: a.query, cursor: page.at ?? undefined, limit: pageSize(a.limit) })
    return { transfers: out.items.map((t) => transferView(t, 10)), nextCursor: page.next(out.nextCursor) }
  }),
}

// ── lot-trace ─────────────────────────────────────────────────────────────────────────────────────────

type Product = { id: string; sku: string; name: string | null }
const productView = (p: Product) => ({ productId: p.id, sku: p.sku, name: p.name })
const lotView = (l: Awaited<ReturnType<typeof listLots>>[number]) => ({
  lotId: l.id, lotNumber: l.lotNumber, ...productView(l.product), receivedAt: l.receivedAt, expiresAt: l.expiresAt, unitsReceived: l.unitsReceived, unitsRemaining: l.unitsRemaining, supplierLotRef: l.supplierLotRef,
})
const recallView = (r: Awaited<ReturnType<typeof listRecalls>>[number]) => ({
  recallId: r.id, status: r.status, reason: clip(r.reason), openedAt: r.openedAt, openedBy: r.openedBy, closedAt: r.closedAt, closedBy: r.closedBy, notes: clip(r.notes),
  lotId: r.lotId, lotNumber: r.lot.lotNumber, ...productView(r.lot.product), unitsRemaining: r.lot.unitsRemaining,
})

async function lotStory(lotId: string) {
  const [forward, backward, recalls] = await Promise.all([traceLotForward(lotId), traceLotBackward(lotId), listRecalls({ status: 'ALL', limit: 500 })])
  if (!forward || !backward) throw new Wrong('Lot not found')
  const { orderIds, shipmentIds, returnIds } = forward.affected
  return {
    lot: { ...lotView({ ...forward.lot, product: forward.lot.product } as never), notes: clip(forward.lot.notes) },
    cameFrom: { purchaseOrderId: backward.originPoId, inboundShipmentId: backward.originInboundShipmentId, supplierLotRef: backward.supplierLotRef, receivedAs: backward.originReceiveMovement && { ...backward.originReceiveMovement, notes: clip(backward.originReceiveMovement.notes) } },
    wentTo: { orderIds: some(orderIds), shipmentIds: some(shipmentIds), returnIds: some(returnIds) },
    movements: some(forward.movements.map((m) => ({ ...m, notes: clip(m.notes) }))),
    recalls: recalls.filter((r) => r.lotId === lotId).map(recallView),
  }
}

const lotTrace: AgentTool = {
  ...read,
  name: 'lot-trace',
  title: 'Lots and serial numbers',
  input: z.object({
    lotId: idArg.optional().describe('one lot: where it came from, where it went, its recalls'),
    lotNumber: z.string().trim().min(1).max(100).optional().describe('the lot with exactly this number'),
    serialNumber: z.string().trim().min(1).max(100).optional().describe('one unit by its exact serial number: its state and its history'),
    orderId: idArg.optional().describe('which lots went to this order'),
    recalls: z.preprocess(upper, z.enum(['OPEN', 'CLOSED', 'ALL'])).optional().describe('the recalls instead of the lots'),
    serials: flag.optional().describe('the serial numbers instead of the lots'),
    productId: idArg.optional().describe('only this product'),
    sku: skuArg.optional().describe('only the product with exactly this SKU'),
    expiringWithinDays: z.coerce.number().int().min(0).max(3650).optional().describe('only lots that expire within this many days'),
    includeEmpty: flag.optional().describe('also lots with no units left'),
    limit: z.coerce.number().int().min(1).max(200).optional().describe('rows in the list (default 50, max 200); more: true means there are more: name a product'),
  }),
  requires: [F.inventoryView],
  description:
    'Lots (batches) and serial numbers. Without a lot: the lots with units left, the soonest expiry first. lotId or lotNumber: '
    + 'one lot with where it came from, every movement, the orders, shipments and returns it went to, and its recalls. orderId: '
    + 'the lots that went to an order. recalls: open or closed recalls. serialNumber: one unit with its state, its history and '
    + 'whether its lot is recalled; serials: the list. Read only: update-recall opens or closes a recall, reserve-stock holds units.',
  handler: (args, ctx) => pageRead(ctx, async () => {
    const a = args as {
      lotId?: string; lotNumber?: string; serialNumber?: string; orderId?: string; recalls?: 'OPEN' | 'CLOSED' | 'ALL'; serials?: boolean
      productId?: string; sku?: string; expiringWithinDays?: number; includeEmpty?: boolean; limit?: number
    }
    if ([a.lotId, a.lotNumber, a.serialNumber, a.orderId, a.recalls, a.serials || undefined].filter((v) => v !== undefined).length > 1) {
      throw new Wrong('Name one: lotId, lotNumber, serialNumber, orderId, recalls or serials.')
    }
    if (a.lotId) return lotStory(a.lotId)
    const take = a.limit ?? DEFAULT_PAGE_SIZE
    const product = await productOf(a.productId, a.sku)
    const cut = <T>(rows: readonly T[]) => ({ rows: rows.slice(0, take), more: rows.length > take })
    if (a.orderId) {
      if (!(await prisma.order.count({ where: { id: a.orderId } }))) throw new Wrong('Order not found')
      const rows = await listLotsOfOrder(a.orderId)
      return { orderId: a.orderId, lots: rows.map((r) => ({ lotId: r.lot.id, lotNumber: r.lot.lotNumber, productId: r.lot.product.id, sku: r.lot.product.sku, change: r.change, reason: r.reason, at: r.createdAt })) }
    }
    if (a.recalls) {
      const { rows, more } = cut(await listRecalls({ status: a.recalls, productId: product?.id, limit: take + 1 }))
      return { recalls: rows.map(recallView), more }
    }
    if (a.serialNumber) {
      const found = await listSerials({ serialNumber: a.serialNumber, productId: product?.id, limit: 10 })
      if (!found.length) throw new Wrong('Serial number not found')
      if (found.length > 1) return { severalProducts: found.map((s) => ({ serialNumber: s.serialNumber, ...productView(s.product), status: s.status })) }
      const trace = (await traceSerial(found[0].id))!
      const { workspaceId: _w, product: p, lot, notes, ...serial } = trace.serial
      return { serial: { ...serial, ...productView(p), lot: lot && { lotId: lot.id, lotNumber: lot.lotNumber }, location: found[0].location?.code ?? null, notes: clip(notes) }, lotRecalled: trace.lotRecalled, movements: some(trace.movements.map((m) => ({ ...m, notes: clip(m.notes) }))) }
    }
    if (a.serials) {
      const { rows, more } = cut(await listSerials({ productId: product?.id, limit: take + 1 }))
      return { serials: rows.map((s) => ({ serialNumber: s.serialNumber, ...productView(s.product), status: s.status, lotNumber: s.lot?.lotNumber ?? null, location: s.location?.code ?? null, receivedAt: s.receivedAt })), more }
    }
    if (a.lotNumber) {
      const found = await listLots({ lotNumber: a.lotNumber, productId: product?.id, activeOnly: false, limit: 50 })
      if (!found.length) throw new Wrong('Lot not found')
      return found.length === 1 ? lotStory(found[0].id) : { severalProducts: found.map(lotView) }
    }
    const { rows, more } = cut(await listLots({ productId: product?.id, activeOnly: a.includeEmpty !== true, expiringWithinDays: a.expiringWithinDays ?? null, limit: take + 1 }))
    return { lots: rows.map(lotView), more }
  }),
}

export const SUPPLY_STOCK_READ_TOOLS: AgentTool[] = [supplyStatus, replenishmentSetup, transferOrders, lotTrace]
