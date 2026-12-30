import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { CODE_OF_KIND, mayPassAny, passable, passChecksOf, type HoldPassKind, type StandingStop } from '@nexus/factory-domain/production/baskets/pass'
import { firstPieceHold, firstPieceRefusal, undecidedFirstPieces } from '@nexus/factory-domain/quality/inprocess/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { basketHoldsOnScan } from '../../quality/holds/checks'
import { begunOperations, firstPieceRows } from '../../quality/inprocess/store'
import { lockBundleForScan } from '../bundles/store'
import { namedWorker } from '../calls/station'
import { floorOrOffice } from '../scans/access'
import { lockBundleScans, scanWorkOrderLock } from '../scans/store'
import { firstPiecePassesOf } from '../terminal/first-piece'
import type { PassAnswer, PassBody } from './pass-contract'
import { mayPassKind } from './pass-rights'
import { readBasket } from './read'

/**
 * owr-s5-c15-fold — POST /production/baskets/:bundleId/pass (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19; the
 * Owner's override rule of 2026-12-03/04, on the override kit; the rights are that rule's, not the prototype's). A person with the pass
 * right lets ONE basket work on under the holds standing in its way, or its run go on while its first piece waits, with a reason — a
 * LASTING pass (factory-db HoldPass), so the worker's own acts go on without the team leader at every act (each act declares it:
 * baskets/pass-declare).
 *
 *   the wall      the basket as the basket page reads it (./read.ts readBasket: another site's or customer's basket, and a restricted
 *                 one the reader may not open, are not found)
 *   the stops     at the basket's step, in its command's locks: each quality hold of the basket or of its work order (QUALITY_HOLD),
 *                 each production hold of its work order (PRODUCTION_HOLD → WORK_ORDER_ON_HOLD), each first piece holding its run
 *                 (FIRST_PIECE → FIRST_PIECE_PENDING), a customer's pause (CUSTOMER_PAUSE: never) — those no pass covers yet
 *   who           QUALITY_HOLD: quality.holds.pass (the floor) or quality.holds.release (the office); WORK_ORDER_ON_HOLD:
 *                 production.holds.pass or workorders.hold; FIRST_PIECE_PENDING: quality.firstpiece.override — over the work
 *                 order's company and site. A reader who may pass none of the stops: 403. Nothing stands: 409 in words.
 *   the order     a first piece passed at one step is passed for the whole work order: the ones that wait undecided at its other steps
 *                 get their pass in the same act, and no rule or route asks for another at a later step (quality/triggers/open
 *                 `letOnWithoutFirstPiece`). One that quality rejected at another step keeps its own yes.
 *   the act       the kit's passChecks (409 `override/<CODE>` / `check/<CODE>` without a reason; 400 for a short one); then one HoldPass
 *                 per record (its basket; none for a first piece's run), the audit row on the work order (`after.overridden`), the
 *                 event production.basket_hold_passed (the office is told). The database's HoldPass guard holds the same.
 *
 * The hold itself stays ACTIVE: packing, the final release, shipping, stock issue, cut, new bundles, rework and every other basket
 * still wait for it; the office keeps release, hold and lift.
 */

const NOT_FOUND = 'Basket not found.'

/** The first pieces holding this basket's run at its step that no pass covers yet, as stops (their words name a rejection). */
async function firstPieceStops(tx: CommandTx, scan: { readonly workOrderId: string; readonly bundleId: string; readonly workOrderOperationId: string | null }): Promise<StandingStop[]> {
  if (!scan.workOrderOperationId) return []
  const rows = await firstPieceRows(tx, scan.workOrderId)
  if (rows.length === 0) return []
  const passed = new Set((await firstPiecePassesOf(tx, scan.workOrderId)).map((pass) => pass.recordId))
  const begun = (await begunOperations(tx, scan.bundleId)).has(scan.workOrderOperationId)
  const hold = firstPieceHold(rows, { bundleId: scan.bundleId, workOrderOperationId: scan.workOrderOperationId, begun }, passed)
  if (!hold.held) return []
  const workOrder = await tx.workOrder.findUnique({ where: { id: scan.workOrderId }, select: { number: true } })
  const first = hold.check?.bundleId ? await tx.bundle.findUnique({ where: { id: hold.check.bundleId }, select: { code: true } }) : null
  const { message: words, messageIt: it } = firstPieceRefusal({ workOrderNumber: workOrder?.number ?? '', firstBundleCode: first?.code ?? null, rejected: hold.check?.outcome === 'REJECTED' })
  return hold.holdingIds.filter((checkId) => !passed.has(checkId)).map((checkId) => ({ kind: 'FIRST_PIECE' as const, recordId: checkId, words, it }))
}

/** The first pieces of the work order that wait undecided at its other steps: the yes at this step counts for them too. */
async function firstPiecesElsewhere(tx: CommandTx, workOrderId: string, here: readonly StandingStop[]): Promise<StandingStop[]> {
  if (here.length === 0) return []
  const passed = new Set([...(await firstPiecePassesOf(tx, workOrderId)).map((pass) => pass.recordId), ...here.flatMap((stop) => stop.recordId ?? [])])
  return undecidedFirstPieces(await firstPieceRows(tx, workOrderId), passed).map((row) => ({ kind: 'FIRST_PIECE' as const, recordId: row.id, words: '' }))
}

/** POST /production/baskets/:bundleId/pass (see the file's head). */
export async function passBasket(caller: CommandCaller, bundleId: string, body: PassBody, key?: string): Promise<PassAnswer & { readonly replayed: boolean }> {
  const context = floorOrOffice(caller)
  // The basket page's wall: not found as the page answers it; a restricted basket the reader may not open is not found either.
  const view = await readBasket(caller, bundleId)
  if (view.restricted !== null) throw new NotFoundError(NOT_FOUND)
  const header = await caller.withClient((db) => db.workOrder.findUnique({ where: { id: view.basket.workOrderId }, select: { id: true, companyId: true, siteId: true, partyId: true } }))
  if (!header) throw new NotFoundError(NOT_FOUND)
  const scope = { companyId: header.companyId, siteId: header.siteId }
  const may = (kind: HoldPassKind) => mayPassKind(context, kind, scope)
  // The step the first piece is read at: the one named (an operation of the basket's work order), else the step the basket stands at.
  const namedStep = body.workOrderOperationId ? await caller.withClient((db) => db.workOrderOperation.findFirst({ where: { id: body.workOrderOperationId, workOrderId: header.id }, select: { id: true } })) : null
  if (body.workOrderOperationId && !namedStep) throw new NotFoundError('That step is not one of this basket\'s work order.', 'Questa fase non è dell’ordine di lavoro di questo cesto.')
  const operationId = namedStep?.id ?? view.place.operationId
  const deviceTime = body.occurredAt ? parseInstant(body.occurredAt) : null
  const idempotencyKey = key ?? (context.audience === 'floor' && body.clientEventId ? `${context.deviceId}.${body.clientEventId}` : undefined)
  const { result, replayed } = await command(
    caller,
    { name: 'production.passBasketHolds', ...(idempotencyKey ? { idempotencyKey } : {}), input: { bundleId: view.basket.id, ...body }, ...(deviceTime ? { deviceTime } : {}) },
    async (tools): Promise<PassAnswer> => {
      const { tx, now } = tools
      // The scans' locks, in their order: the work order's, the basket's, its scans'; then the holds' (basketHoldsOnScan).
      await scanWorkOrderLock(tx, context.tenantId, header.id)
      const locked = await lockBundleForScan(tx, view.basket.id)
      if (!locked) throw new NotFoundError(NOT_FOUND)
      await lockBundleScans(tx, context.tenantId, locked.bundle.siteId, locked.bundle.id)
      const holds = await basketHoldsOnScan(tx, context, { bundleId: locked.bundle.id, workOrderId: header.id })
      const firstPieces = await firstPieceStops(tx, { workOrderId: header.id, bundleId: locked.bundle.id, workOrderOperationId: operationId })
      const open = [...holds.open, ...firstPieces]
      if (open.length === 0) throw new InvalidStateError('Nothing holds this basket at its step: it can be worked as it is.', 'Niente blocca questo cesto nella sua fase: puoi lavorarlo così com’è.')
      // A reader who may pass none of what stands (and something here could be passed by someone): the act is not theirs.
      if (open.some(passable) && !mayPassAny(open, may)) throw new ForbiddenError('Passing this hold is not yours: ask your team leader or quality.', 'Non puoi togliere tu questo blocco: chiedi al tuo capo squadra o alla qualità.')
      // The kit: a hard stop (the customer's pause, a hold with no record, a kind this reader may not pass) or no reason → refused
      // in the kit's words; with a reason naming every code → declared (the HoldPass guard and every later act ask the same codes).
      await passChecks(tools, passChecksOf(open, may), body.override)
      const reason = (body.override?.reason ?? '').trim()
      const named = context.audience === 'floor' ? await namedWorker(tx, header.siteId, context.actorId) : null
      const given: PassAnswer['passes'] = []
      for (const stop of [...open, ...(await firstPiecesElsewhere(tx, header.id, firstPieces))]) {
        if (!passable(stop)) continue
        const passId = newId()
        const passBundle = stop.kind === 'FIRST_PIECE' ? null : locked.bundle.id
        await tx.holdPass.create({
          data: {
            id: passId,
            companyId: header.companyId,
            siteId: header.siteId,
            workOrderId: header.id,
            bundleId: passBundle,
            kind: stop.kind,
            recordId: stop.recordId,
            reason,
            givenAt: now,
            givenByUserId: context.audience === 'office' ? context.actorId : null,
            givenByWorkerId: named?.workerId ?? null,
            employeeId: named?.employeeId ?? null,
            deviceId: context.audience === 'floor' ? context.deviceId : null,
          },
          select: { id: true },
        })
        given.push({ id: passId, kind: stop.kind, code: CODE_OF_KIND[stop.kind], recordId: stop.recordId, bundleId: passBundle, reason, givenAt: toUtcIso(now) })
      }
      tools.audit({
        action: 'production.passBasketHolds',
        recordType: 'WorkOrder',
        recordId: header.id,
        companyId: header.companyId,
        siteId: header.siteId,
        after: { bundleId: locked.bundle.id, bundleCode: locked.bundle.code, passes: given.map((pass) => ({ id: pass.id, kind: pass.kind, recordId: pass.recordId, bundleId: pass.bundleId })), workerId: named?.workerId ?? null, deviceId: context.audience === 'floor' ? context.deviceId : null },
        reason,
      })
      tools.emit({
        type: 'production.basket_hold_passed',
        subject: header.id,
        companyId: header.companyId,
        siteId: header.siteId,
        payload: { workOrderId: header.id, partyId: header.partyId, bundleId: given.some((pass) => pass.bundleId !== null) ? locked.bundle.id : null, passIds: given.map((pass) => pass.id), kinds: [...new Set(given.map((pass) => pass.kind))] },
      })
      return { bundleId: locked.bundle.id, passes: given }
    },
  )
  return { ...result, replayed }
}
