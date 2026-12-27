/**
 * MCP full control 07 O12 — the return writes, moved out of routes/returns.routes.ts so the Returns page and Claude's
 * return tools (create-return, update-return, dispose-return-items) run the same code. Each answers as the route did
 * (RouteAnswer: the status and body the route sent), proven by routes/return-actions-parity.vitest.test.ts.
 *
 * One change of behaviour (07 O12, RED first): a return of an order Amazon ships — an FBA return, or an order the
 * fail-closed test of amazon-fulfilled-order.ts says Amazon fulfils — is NOT restocked: Amazon keeps those units, so
 * putting them into Nexus's own warehouse would overstate its stock (409 AMAZON_FULFILLED; nothing moves). The Returns
 * page never offered it (its actions are hidden for FBA returns); the route did not refuse it.
 *
 * Goods and money are two stories (24 December 2026). Every goods step here writes its own time (authorizedAt,
 * receivedAt, inspectedAt, restockedAt, scrappedAt), and stays possible after a refund, also for a return that arrived
 * refunded: `status` then keeps REFUNDED (return-facts.ts `statusAfterGoods`) and the times tell where the goods are.
 *
 * Everything runs in the caller's business (the request's, or the tool's).
 */

import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { afterStockMovementCommit, applyStockMovementInTx, type StockMovementInput } from '../stock-movement.service.js'
import { auditLogService } from '../audit-log.service.js'
import { AMAZON_FULFILLED_CODE, amazonFulfilledRefusal, isAmazonFulfilledOrder } from '../fulfillment/amazon-fulfilled-order.js'
import { AnswerReply, RouteAnswer, answered, type RouteLog } from '../../lib/route-answer.js'
import { goodsOf, notForStock, SELLABLE_GRADES, statusAfterGoods } from './return-facts.js'
import { findReturnOrder, moreThanSold, productOfReturnItem, resolveReturnLines, type Refusal } from './resolve-return-lines.js'

/** Who made the change, for the AuditLog (the route: the signed-in person and the IP; a tool: its user). */
export interface ReturnWho {
  userId: string | null
  ip: string | null
}

/** Goods that are here (or were, and went on). */
const HERE = new Set(['arrived', 'graded', 'in_stock', 'written_off'])

export function generateRmaNumber(): string {
  const d = new Date()
  const yymmdd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `RMA-${yymmdd}-${rand}`
}

export const RETURN_TYPES = ['STANDARD', 'WARRANTY', 'DEFECT'] as const
export const CONDITION_GRADES = ['NEW', 'LIKE_NEW', 'GOOD', 'DAMAGED', 'UNUSABLE'] as const
export const DISPOSITIONS = ['SELLABLE', 'SECOND_QUALITY', 'REFURBISH', 'QUARANTINE', 'SCRAP'] as const

export interface CreateReturnBody {
  /** Nexus's order id, or the marketplace's own order number. */
  orderId?: string
  channel: string
  marketplace?: string
  reason?: string
  isFbaReturn?: boolean
  returnType?: string // STANDARD | WARRANTY | DEFECT (RX.6b)
  /** The day the buyer told us (ISO); absent = now. The refund deadline starts here. */
  requestedAt?: string
  items?: Array<{ orderItemId?: string; productId?: string; sku: string; quantity: number }>
}

/**
 * B7 — Idempotency. Operators on flaky mobile networks were double-tapping "Create" on the new-return modal and getting
 * two RMAs for the same physical return. Pattern: client sends an Idempotency-Key header (UUID); we look up
 * Return.idempotencyKey first; if found, return the existing row (HTTP 200) and skip the create. Otherwise create with
 * the key persisted, so a subsequent retry with the same key short-circuits. The return takes its order's currency
 * (2026-10-02: it was EUR whatever the order, so a GBP order's refund went out in EUR); EUR without an order.
 */
export async function createReturn(
  body: CreateReturnBody,
  idemKey: string | null,
  who: ReturnWho,
  log: RouteLog,
): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    if (!body?.channel && !body?.orderId) return reply.code(400).send({ error: 'channel required' })
    const items = Array.isArray(body.items) ? body.items : []

    if (idemKey) {
      const existing = await prisma.return.findUnique({
        where: { workspace_idempotencyKey: workspaceKey({ idempotencyKey: idemKey }) },
        include: { items: true },
      })
      if (existing) {
        return reply
          .header('Idempotent-Replay', 'true')
          .send(existing)
      }
    }

    const requestedAt = body.requestedAt ? new Date(body.requestedAt) : null
    if (requestedAt && (Number.isNaN(requestedAt.getTime()) || requestedAt.getTime() > Date.now() + 60_000)) {
      return reply.code(400).send({ error: 'The day the buyer told you cannot be read, or it is in the future. No return was made.', code: 'BAD_DATE' })
    }
    // The order and the products are found here, or refused with one sentence (resolve-return-lines.ts).
    const named = body.orderId?.trim()
    const found = named ? await findReturnOrder(named, body.channel) : null
    if (found && 'refusal' in found) return reply.code(400).send(found.refusal)
    const order = found && 'order' in found ? found.order : null
    const channel = order?.channel ?? (body.channel ?? '').toUpperCase()
    if (!channel) return reply.code(400).send({ error: 'channel required' })
    if (!order && channel === 'AMAZON' && !body.isFbaReturn) {
      return reply.code(400).send({ error: 'Give the Amazon order number. Without it Nexus cannot know who shipped the goods, and they could not go back into stock. No return was made.', code: 'ORDER_REQUIRED' })
    }
    const resolved = await resolveReturnLines(items, order, channel)
    const refused = async (refusal: Refusal) => {
      // The same press sent twice at once: the first one's return is why nothing is left to return.
      const twin = idemKey ? await prisma.return.findUnique({ where: { workspace_idempotencyKey: workspaceKey({ idempotencyKey: idemKey }) }, include: { items: true } }) : null
      return twin ? reply.header('Idempotent-Replay', 'race').send(twin) : reply.code(400).send(refusal)
    }
    if ('refusal' in resolved) return refused(resolved.refusal)

    const made = await prisma.$transaction(async (tx) => {
      // Two people with the same piece at one moment: the lines are locked and counted again where the return is written.
      const refusal = order ? await moreThanSold(tx, order, resolved.lines) : null
      if (refusal) return { refusal }
      return { ret: await tx.return.create({
        data: {
          orderId: order?.id ?? null,
          channel,
          marketplace: order?.marketplace ?? body.marketplace ?? null,
          rmaNumber: generateRmaNumber(),
          status: 'REQUESTED',
          reason: body.reason ?? null,
          // Amazon handles the return of an order it ships: never a job of ours.
          isFbaReturn: !!body.isFbaReturn || (channel === 'AMAZON' && /^(FBA|AFN)$/i.test(order?.fulfillmentMethod?.trim() ?? '')),
          requestedAt,
          // RX.6b — warranty/defect returns start a diagnosis track.
          returnType: body.returnType ?? 'STANDARD',
          warrantyStatus: body.returnType === 'WARRANTY' || body.returnType === 'DEFECT' ? 'PENDING_DIAGNOSIS' : null,
          defectReportedAt: body.returnType === 'WARRANTY' || body.returnType === 'DEFECT' ? new Date() : null,
          idempotencyKey: idemKey,
          ...(order?.currencyCode ? { currencyCode: order.currencyCode } : {}),
          items: { create: resolved.lines },
        },
        include: { items: true },
      }) }
    }, { maxWait: 10_000, timeout: 30_000 })
    if ('refusal' in made) return refused(made.refusal!)
    const { ret } = made

    void auditLogService.write({
      ...who,
      entityType: 'Return',
      entityId: ret.id,
      action: 'create',
      after: {
        rmaNumber: ret.rmaNumber,
        channel: ret.channel,
        status: ret.status,
        itemCount: ret.items.length,
      },
      metadata: idemKey ? { idempotencyKey: idemKey } : undefined,
    })

    return answered(ret)
  } catch (error: any) {
    // P2002 = unique-constraint violation on idempotencyKey, which means a concurrent retry won the race. Treat as
    // idempotent hit: re-look-up and return the existing row.
    if (error?.code === 'P2002') {
      if (idemKey) {
        const existing = await prisma.return.findUnique({
          where: { workspace_idempotencyKey: workspaceKey({ idempotencyKey: idemKey }) },
          include: { items: true },
        })
        if (existing) {
          return reply
            .header('Idempotent-Replay', 'race')
            .send(existing)
        }
      }
    }
    log.error({ err: error }, '[POST /fulfillment/returns] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

/**
 * B2 — Receive emits no stock change (the units aren't in our inventory yet — they're customer property until
 * inspection + restock decides their fate); it logs the transition + receivedAt. F1.3 — also records a per-item
 * RETURN_RECEIVED StockMovement (change=0, audit-only) so the movement ledger shows when the units arrived.
 *
 * Possible after a refund too. Pressed twice it changes nothing: the day of arrival (a clock runs from it) stays the
 * first one, and a return already graded does not fall back to "received".
 */
export async function receiveReturn(id: string, body: { warehouseId?: string }, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  const retDetail = await prisma.return.findUnique({
    where: { id },
    include: { items: { select: { id: true, productId: true, sku: true, quantity: true } } },
  })
  if (!retDetail) return new AnswerReply().code(404).send({ error: 'Return not found' })
  const { items: _items, ...before } = retDetail
  if (HERE.has(goodsOf(retDetail))) return answered(before)

  const took = await prisma.return.updateMany({
    where: { id, version: retDetail.version },
    data: { status: statusAfterGoods(retDetail.status, 'RECEIVED'), receivedAt: retDetail.receivedAt ?? new Date(), version: { increment: 1 } },
  })
  const updated = await prisma.return.findUniqueOrThrow({ where: { id } })
  // Somebody else moved it in the same moment: their step stands.
  if (!took.count) return HERE.has(goodsOf(updated)) ? answered(updated) : new AnswerReply().code(409).send({ error: 'This return changed a moment ago. Look at it again.', code: 'CHANGED_MEANWHILE' })

  // F1.3 — RETURN_RECEIVED audit-only movements (change=0) per item with productId, at the receiving warehouse's
  // StockLocation. Failures don't roll back the receive (best-effort audit, the L.11 inbound pattern).
  if (retDetail.items.length) {
    try {
      const warehouseId = body.warehouseId ?? (await prisma.warehouse.findFirst({ where: { isDefault: true } }))?.id
      const stockLocation = warehouseId
        ? await prisma.stockLocation.findFirst({ where: { warehouseId }, select: { id: true } })
        : null

      if (stockLocation) {
        for (const it of retDetail.items) {
          if (!it.productId) continue
          const sl = await prisma.stockLevel.findFirst({
            where: { productId: it.productId, locationId: stockLocation.id },
            select: { quantity: true },
          })
          const balance = sl?.quantity ?? 0
          await prisma.stockMovement.create({
            data: {
              productId: it.productId,
              locationId: stockLocation.id,
              change: 0,
              balanceAfter: balance,
              quantityBefore: balance,
              reason: 'RETURN_RECEIVED',
              referenceType: 'Return',
              referenceId: id,
              returnId: id,
              notes: `Return ${retDetail.rmaNumber ?? id.slice(0, 8)} arrived at warehouse — awaiting inspection`,
              actor: 'return-receive',
            },
          })
        }
      }
    } catch (err) {
      log.warn({ err }, '[returns/:id/receive] RETURN_RECEIVED audit-row write failed')
    }
  }

  void auditLogService.write({
    ...who,
    entityType: 'Return',
    entityId: id,
    action: 'receive',
    before: { status: before.status },
    after: { status: updated.status, receivedAt: updated.receivedAt, itemsTouched: retDetail.items.length },
  })
  return answered(updated)
}

export interface InspectBody {
  /** Only what is given changes. Absent = unchanged; null clears a note or a scrap reason. */
  items: Array<{ itemId: string; conditionGrade?: string; notes?: string | null; disposition?: string; scrapReason?: string | null }>
  overallCondition?: string
}

const placeOfGrade = (grade: string): string => ((SELLABLE_GRADES as readonly string[]).includes(grade) ? 'SELLABLE' : 'SCRAP')

/**
 * What one graded item changes (R3.2; "absent = unchanged" since 24 December 2026: saved notes were erased by silence).
 * The place follows the grade as long as it is the one the grade gave; a place a person chose stays.
 */
function inspectedItem(saved: { conditionGrade: string | null; disposition: string | null }, given: InspectBody['items'][number]) {
  const automatic = !saved.disposition || (!!saved.conditionGrade && saved.disposition === placeOfGrade(saved.conditionGrade))
  const place = given.disposition ?? (given.conditionGrade && automatic ? placeOfGrade(given.conditionGrade) : saved.disposition)
  return {
    ...(given.conditionGrade ? { conditionGrade: given.conditionGrade } : {}),
    ...(given.notes !== undefined ? { notes: given.notes } : {}),
    ...(place !== saved.disposition ? { disposition: place } : {}),
    // A reason to scrap belongs to a scrapped item only.
    ...(place !== 'SCRAP' ? (place !== saved.disposition ? { scrapReason: null } : {}) : given.scrapReason !== undefined ? { scrapReason: given.scrapReason } : {}),
  }
}

/** Why the grade and place of this return's items are closed, or null. */
export function gradingClosed(ret: { restockedAt: Date | null; scrappedAt: Date | null; status: string }): { error: string; code: string } | null {
  const goods = goodsOf(ret)
  if (goods === 'in_stock') return { code: ALREADY_RESTOCKED_CODE, error: 'These goods are in stock already. Their grade and place no longer change here.' }
  if (goods === 'written_off') return { code: 'WRITTEN_OFF', error: 'These goods are written off already. Their grade and place no longer change here.' }
  return null
}

/** R3.2 — per-item grade and disposition + scrapReason; see `inspectedItem`. Goods that are graded have arrived. */
export async function inspectReturn(id: string, body: InspectBody, who: ReturnWho): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const given = body?.items ?? []
    if (!given.length && body?.overallCondition === undefined) return reply.code(400).send({ error: 'Grade at least one item. Nothing was saved.', code: 'NOTHING_GRADED' })
    for (const it of given) {
      if (it.conditionGrade !== undefined && !(CONDITION_GRADES as readonly string[]).includes(it.conditionGrade)) return reply.code(400).send({ error: `${it.conditionGrade} is not a grade (${CONDITION_GRADES.join(', ')}). Nothing was saved.`, code: 'BAD_GRADE' })
      if (it.disposition !== undefined && !(DISPOSITIONS as readonly string[]).includes(it.disposition)) return reply.code(400).send({ error: `${it.disposition} is not a place (${DISPOSITIONS.join(', ')}). Nothing was saved.`, code: 'BAD_PLACE' })
    }
    const { updated, graded } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`
      const ret = await tx.return.findUnique({ where: { id }, include: { items: true } })
      if (!ret) throw new ReturnRefused(404, { error: 'Return not found' })
      const closed = gradingClosed(ret)
      if (closed) throw new ReturnRefused(409, closed)
      if (ret.status === 'REJECTED') throw new ReturnRefused(409, { error: 'This return was rejected. Mark it received first when the goods came all the same.', code: 'RETURN_REJECTED' })
      const graded = []
      for (const it of given) {
        const saved = ret.items.find((item) => item.id === it.itemId)
        if (!saved) throw new ReturnRefused(400, { error: `This return has no item ${it.itemId}. Nothing was saved.`, code: 'ITEM_NOT_FOUND' })
        const row = await tx.returnItem.update({ where: { id: saved.id }, data: inspectedItem(saved, it) as never })
        graded.push({ itemId: row.id, grade: row.conditionGrade, disposition: row.disposition })
      }
      const now = new Date()
      const updated = await tx.return.update({
        where: { id },
        data: {
          status: statusAfterGoods(ret.status, 'INSPECTING'),
          ...(body?.overallCondition !== undefined ? { conditionGrade: body.overallCondition as never } : {}),
          inspectedAt: now,
          ...(ret.receivedAt ? {} : { receivedAt: now }),
          version: { increment: 1 },
        },
        include: { items: true },
      })
      return { updated, graded }
    })
    void auditLogService.write({
      ...who,
      entityType: 'Return',
      entityId: id,
      action: 'inspect',
      after: { status: updated.status, overallCondition: updated.conditionGrade, itemGrades: graded },
    })
    return answered(updated)
  } catch (error: any) {
    if (error instanceof ReturnRefused) return reply.code(error.status).send(error.body)
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

/** The refusal of a return whose units Amazon keeps (07 O12), or null. Fail closed: an Amazon return without its order is Amazon's. */
export async function amazonKeepsReturn(ret: { isFbaReturn: boolean; orderId: string | null; channel: string; channelReturnId?: string | null }): Promise<{ code: typeof AMAZON_FULFILLED_CODE; error: string } | null> {
  const refusal = { code: AMAZON_FULFILLED_CODE, error: 'Amazon keeps the units of a return of an order it ships (FBA or Multi-Channel Fulfilment): Nexus does not put them into its own stock.' }
  if (ret.isFbaReturn) return refusal
  const order = ret.orderId ? await prisma.order.findFirst({ where: { id: ret.orderId }, select: { id: true, channel: true, fulfillmentMethod: true } }) : null
  if (order) return (await amazonFulfilledRefusal(prisma, order)) ? refusal : null
  // Amazon's report of the orders WE ship named it (amazon-returns/ingest.service.ts): proof enough without the order.
  if (ret.channelReturnId?.startsWith('AMZ-FBM-')) return null
  return isAmazonFulfilledOrder({ channel: ret.channel, fulfillmentMethod: null }) ? refusal : null
}

/** Stock breach #2: a restock already done, or a return that was scrapped or rejected, never adds its units again. */
export const ALREADY_RESTOCKED_CODE = 'ALREADY_RESTOCKED'
export const NOT_RESTOCKABLE_CODE = 'NOT_RESTOCKABLE'
const NOT_RESTOCKABLE_STATUSES = new Set(['SCRAPPED', 'REJECTED'])

/** A locked refusal inside the restock transaction: nothing was written, the route answers with it. */
class ReturnRefused extends Error {
  constructor(public status: number, public body: Record<string, unknown>) {
    super(String(body.error))
  }
}

/** Why this return may not be restocked (409), or null. Read from the goods' own times: a refund overwrites the status. */
function restockRefusal(ret: { restockedAt: Date | null; scrappedAt: Date | null; status: string; items: Array<{ sku: string; conditionGrade: string | null; oddKind?: string | null }> }): ReturnRefused | null {
  if (ret.restockedAt) {
    return new ReturnRefused(409, { code: ALREADY_RESTOCKED_CODE, error: `This return was already restocked on ${ret.restockedAt.toISOString().slice(0, 10)}: its units are in stock once. Nothing was booked.` })
  }
  if (ret.scrappedAt || NOT_RESTOCKABLE_STATUSES.has(ret.status)) {
    return new ReturnRefused(409, { code: NOT_RESTOCKABLE_CODE, error: `This return is ${ret.scrappedAt ? 'SCRAPPED' : ret.status}: its units are not put back into stock. Nothing was booked.` })
  }
  const ungraded = ret.items.filter((item) => !item.conditionGrade && !item.oddKind).map((item) => item.sku)
  if (ungraded.length) {
    return new ReturnRefused(409, { code: 'NOT_GRADED', ungraded, error: `Grade ${ungraded.join(', ')} first. Nothing was booked.` })
  }
  return null
}

/** Grade and place let this item into normal stock (return-facts.ts `notForStock`). */
const sellable = (item: { conditionGrade: string | null; disposition: string | null; oddKind?: string | null }) => notForStock(item) === null

/** Items that would go to stock but have no product yet get it now, from their order line, SKU or barcode. */
async function linkProducts(ret: { id: string; channel: string; marketplace: string | null; orderId: string | null; items: Array<{ id: string; sku: string; productId: string | null; orderItemId: string | null; conditionGrade: string | null; disposition: string | null; oddKind?: string | null }> }) {
  for (const item of ret.items) {
    if (item.productId || !sellable(item)) continue
    const productId = await productOfReturnItem(item, ret)
    if (productId) item.productId = (await prisma.returnItem.update({ where: { id: item.id }, data: { productId }, select: { productId: true } })).productId
  }
}

/**
 * Restock: the items whose grade AND place say so (Sellable, and New, Like new or Good) go back into stock — to the
 * shared stock they came from (shared stock step 4), else to the warehouse named or the default one. Everything else
 * stays out, and the answer names it (`skipped`). 07 O12: refused for a return Amazon keeps (see the file header).
 *
 * Nothing is guessed (24 December 2026): an item nobody graded is not "Good" (409 NOT_GRADED, with the SKUs), and a
 * return is never called RESTOCKED when nothing was booked (409 NOTHING_TO_RESTOCK, with the reason of each item).
 *
 * Stock breach #2: a return is restocked ONCE. A return with `restockedAt` set answers 409 ALREADY_RESTOCKED, a
 * SCRAPPED or REJECTED one 409 NOT_RESTOCKABLE. The own-warehouse movements and the status write share ONE transaction
 * that holds the Return row (SELECT … FOR UPDATE) and checks it again, so of two restocks at once (a double click, a
 * retry, Claude) one books and the other is refused. That transaction also records `restockWarehouseId`, so a later
 * scrap writes off the same warehouse. Units that go back to shared stock are put back before it, through the pool
 * door, which is idempotent per return (putBackRef): a second restock reuses that put-back and never adds again.
 */
export async function restockReturn(id: string, body: { warehouseId?: string }, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const seen = await prisma.return.findUnique({ where: { id }, include: { items: true } })
    if (!seen) return reply.code(404).send({ error: 'Return not found' })
    const amazon = await amazonKeepsReturn(seen)
    if (amazon) return reply.code(409).send(amazon)
    const early = restockRefusal(seen)
    if (early) return reply.code(early.status).send(early.body)
    await linkProducts(seen)

    const warehouseId = body.warehouseId ?? (await prisma.warehouse.findFirst({ where: { isDefault: true } }))?.id

    // Shared stock step 4 — a unit its order took from a pool goes back to the pool (door 5: to the lent warehouse
    // the order took the most from; once per return; never more than the order took). Decided once per product,
    // for all of the return's restockable items of that product together. The door runs on its own connection, so it
    // runs before the locked transaction below; it is idempotent per return.
    const poolRouteOf = new Map<string, string>()
    if (seen.orderId) {
      const { putBackForOrder } = await import('../stock-pool/order-routing.js')
      const back = seen.items.filter((item) => item.productId && sellable(item))
      for (const item of back) {
        if (poolRouteOf.has(item.productId!)) continue
        const quantity = back.filter((other) => other.productId === item.productId).reduce((sum, other) => sum + other.quantity, 0)
        const pooled = await putBackForOrder({
          productId: item.productId!, quantity, orderId: seen.orderId, putBackRef: seen.id,
          reason: 'RETURN_RESTOCKED', actor: 'return-restock',
        })
        poolRouteOf.set(item.productId!, pooled.via === 'none' ? `shared stock refused it (${pooled.refusal.code})` : pooled.via)
      }
    }

    const restocked: Array<{ sku: string; productId: string; qty: number; grade: string | null; to?: 'shared-stock' }> = []
    const skipped: Array<{ sku: string; qty: number; reason: string }> = []
    const moved: Array<{ input: StockMovementInput; result: Awaited<ReturnType<typeof applyStockMovementInTx>> }> = []
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`
      const ret = await tx.return.findUniqueOrThrow({ where: { id }, include: { items: true } })
      const refusal = restockRefusal(ret)
      if (refusal) throw refusal
      for (const item of ret.items) {
        const skip = (reason: string) => skipped.push({ sku: item.sku, qty: item.quantity, reason })
        const out = notForStock(item)
        if (out) { skip(out); continue }
        if (!item.productId) { skip('no product in Nexus has this SKU'); continue }
        if (ret.orderId) {
          // A line the pool step above did not see (the return changed meanwhile) is not guessed at: it is skipped.
          const route = poolRouteOf.get(item.productId) ?? 'it changed a moment ago'
          if (route === 'pool') {
            restocked.push({ sku: item.sku, productId: item.productId, qty: item.quantity, grade: item.conditionGrade, to: 'shared-stock' })
            continue
          }
          if (route !== 'own') { skip(route); continue }
        }
        const input: StockMovementInput = {
          productId: item.productId,
          warehouseId,
          change: item.quantity,
          reason: 'RETURN_RESTOCKED',
          referenceType: 'Return',
          referenceId: ret.id,
          actor: 'return-restock',
        }
        moved.push({ input, result: await applyStockMovementInTx(tx, input) })
        restocked.push({ sku: item.sku, productId: item.productId, qty: item.quantity, grade: item.conditionGrade })
      }
      if (!restocked.length) {
        throw new ReturnRefused(409, {
          code: 'NOTHING_TO_RESTOCK', skipped,
          error: `Nothing went into stock: ${skipped.map((s) => `${s.sku} (${s.reason})`).join(', ') || 'this return has no items'}.`,
        })
      }
      return tx.return.update({
        where: { id },
        data: { status: statusAfterGoods(ret.status, 'RESTOCKED'), restockedAt: new Date(), restockWarehouseId: warehouseId ?? null, version: { increment: 1 } },
      })
    })
    for (const m of moved) await afterStockMovementCommit(m.input, m.result)
    void auditLogService.write({
      ...who,
      entityType: 'Return',
      entityId: id,
      action: 'restock',
      after: {
        status: updated.status,
        warehouseId,
        restockedItems: restocked,
        skippedItems: skipped,
      },
    })
    return answered({ ...updated, restocked, skipped })
  } catch (error: any) {
    if (error instanceof ReturnRefused) return reply.code(error.status).send(error.body)
    log.error({ err: error }, '[returns/:id/restock] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

/**
 * B1 — Scrap. The common path moves no stock: the items never entered it. When the return was restocked, one WRITE_OFF
 * per item takes away again exactly what the restock booked, read from its own movements — not from today's grades, which
 * a person may have changed, and also when the return was refunded in between. Stock breach #2: the Return row is locked
 * and re-read in the same transaction as the write-offs and the status, so two scraps at once (or a scrap racing a
 * restock) write off once.
 *
 * Units a restock put back into SHARED stock are not in our own warehouse: taking them from there would write off other
 * goods. That scrap is refused, with the place where a person writes them off.
 */
export async function scrapReturn(id: string, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const exists = await prisma.return.findUnique({ where: { id }, select: { id: true } })
    if (!exists) return reply.code(404).send({ error: 'Return not found' })

    const writeOffs: Array<{ sku: string; qty: number }> = []
    const moved: Array<{ input: StockMovementInput; result: Awaited<ReturnType<typeof applyStockMovementInTx>> }> = []
    const { before, updated, itemCount } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`
      const ret = await tx.return.findUniqueOrThrow({ where: { id }, include: { items: true } })
      if (goodsOf(ret) === 'written_off') return { before: ret.status, updated: null, itemCount: ret.items.length }
      if (goodsOf(ret) === 'in_stock') {
        const booked = await tx.stockMovement.groupBy({ by: ['productId', 'locationId'], where: { referenceType: 'Return', referenceId: id, reason: 'RETURN_RESTOCKED' }, _sum: { change: true } })
        const own = new Map<string, number>()
        for (const row of booked) if (row.productId) own.set(row.productId, (own.get(row.productId) ?? 0) + (row._sum.change ?? 0))
        const shared = ret.items.filter((item) => item.productId && sellable(item) && !own.has(item.productId))
        if (shared.length) {
          throw new ReturnRefused(409, { code: 'IN_SHARED_STOCK', error: `${shared.map((item) => item.sku).join(', ')} went back into shared stock. Write the units off in the warehouse that lends them. Nothing was changed here.` })
        }
        for (const row of booked) {
          const units = row._sum.change ?? 0
          if (!row.productId || units <= 0) continue
          const input: StockMovementInput = {
            productId: row.productId,
            ...(row.locationId ? { locationId: row.locationId } : { warehouseId: ret.restockWarehouseId ?? undefined }),
            change: -units,
            reason: 'WRITE_OFF',
            referenceType: 'Return',
            referenceId: ret.id,
            actor: 'return-scrap-after-restock',
            notes: 'Scrapped after prior restock — removing from stock',
          }
          moved.push({ input, result: await applyStockMovementInTx(tx, input) })
          writeOffs.push({ sku: ret.items.find((item) => item.productId === row.productId)?.sku ?? row.productId, qty: units })
        }
      }
      const updated = await tx.return.update({
        where: { id },
        data: { status: statusAfterGoods(ret.status, 'SCRAPPED'), scrappedAt: new Date(), version: { increment: 1 } },
      })
      return { before: ret.status, updated, itemCount: ret.items.length }
    })
    // Written off already: a second press changes nothing.
    if (!updated) return answered(await prisma.return.findUnique({ where: { id } }))
    for (const m of moved) await afterStockMovementCommit(m.input, m.result)
    void auditLogService.write({
      ...who,
      entityType: 'Return',
      entityId: id,
      action: 'scrap',
      before: { status: before },
      after: {
        status: updated.status,
        writeOffs,
        itemCount,
      },
    })
    return answered(updated)
  } catch (error: any) {
    if (error instanceof ReturnRefused) return reply.code(error.status).send(error.body)
    log.error({ err: error }, '[returns/:id/scrap] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

export interface WarrantyBody {
  warrantyStatus?: string | null
  warrantyResolution?: string | null
  manufacturerRef?: string | null
  defectReportedAt?: string | null
}
export const WARRANTY_STATUSES = ['PENDING_DIAGNOSIS', 'DIAGNOSED', 'REPAIR', 'REPLACE', 'REFUND', 'REJECTED'] as const
export const WARRANTY_RESOLUTIONS = ['REPAIR', 'REPLACE', 'REFUND', 'REJECTED'] as const

/**
 * RX.6b — the warranty track's fields (diagnosis → repair/replace/refund/reject). Records the decision only: a refund
 * still goes through the refund path.
 */
export async function updateReturnWarranty(id: string, body: WarrantyBody, who: ReturnWho): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const data: Record<string, unknown> = {}
    if ('warrantyStatus' in body) data.warrantyStatus = body.warrantyStatus
    if ('warrantyResolution' in body) data.warrantyResolution = body.warrantyResolution
    if ('manufacturerRef' in body) data.manufacturerRef = body.manufacturerRef
    if ('defectReportedAt' in body) {
      data.defectReportedAt = body.defectReportedAt ? new Date(body.defectReportedAt) : null
    }
    if (Object.keys(data).length === 0) {
      return reply.code(400).send({ error: 'No warranty fields to update' })
    }
    data.version = { increment: 1 }
    const updated = await prisma.return.update({ where: { id }, data })
    void auditLogService.write({
      ...who,
      entityType: 'Return',
      entityId: id,
      action: 'warranty-update',
      after: {
        warrantyStatus: updated.warrantyStatus,
        warrantyResolution: updated.warrantyResolution,
        manufacturerRef: updated.manufacturerRef,
      },
    })
    return answered(updated)
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes('Record to update not found')) return reply.code(404).send({ error: 'Return not found' })
    return reply.code(500).send({ error: msg })
  }
}

type Applied = { ok: true } | { ok: false; error: string }

/** Authorize a REQUESTED return (compare-and-swap on the status: one of two racing calls wins). */
export async function authorizeRequestedReturn(id: string): Promise<Applied> {
  const r = await prisma.return.updateMany({
    where: { id, status: 'REQUESTED' },
    data: { status: 'AUTHORIZED', authorizedAt: new Date(), version: { increment: 1 } },
  })
  return r.count > 0 ? { ok: true } : { ok: false, error: 'Not in REQUESTED state' }
}

/** Reject a REQUESTED return (compare-and-swap on the status). A refund that waits or went out holds it. */
export async function rejectRequestedReturn(id: string): Promise<Applied> {
  const r = await prisma.return.updateMany({
    where: { id, status: 'REQUESTED', refunds: { none: { channelStatus: { in: ['PENDING', 'POSTED', 'MANUAL_REQUIRED', 'UNKNOWN'] } } } },
    data: { status: 'REJECTED', version: { increment: 1 } },
  })
  if (r.count > 0) return { ok: true }
  const now = await prisma.return.findUnique({ where: { id }, select: { status: true } })
  return { ok: false, error: now?.status === 'REQUESTED' ? 'A refund of this return waits or is paid; it is not rejected' : 'Not in REQUESTED state' }
}

/** The list page's bulk receive: status and day only, no audit movements. Also for a refunded return whose goods come now. */
export async function bulkReceiveReturn(id: string): Promise<Applied> {
  const data = { receivedAt: new Date(), version: { increment: 1 } }
  const r = await prisma.return.updateMany({ where: { id, status: { in: ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT'] } }, data: { status: 'RECEIVED', ...data } })
  if (r.count > 0) return { ok: true }
  const paid = await prisma.return.updateMany({ where: { id, status: 'REFUNDED', receivedAt: null, inspectedAt: null, restockedAt: null, scrappedAt: null }, data })
  return paid.count > 0 ? { ok: true } : { ok: false, error: 'Already received or not authorized' }
}
