import { ConflictError, DomainError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { TICKED_WORDS, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FIRST_REFUSALS, firstRefusal, sameThing, type FirstRefusal, type OldPiece } from '@nexus/factory-domain/production/one-first/rules'
import { PRINT_REFUSED_WORDS, printProblems } from '@nexus/factory-domain/production/print-start/checks'
import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { stopSaid } from '@nexus/factory-domain/production/print-start/said'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { withGateRecords } from '../../compliance/gates/gate'
import { withCreditHolds } from '../../sales/credit/check'
import { shareDesignsWithFloor } from '../../sales/orders/floor-designs'
import { basketNameOfCode } from '../baskets/name'
import { dropMaterialMemo } from '../dispatch/material-memo'
import { makeBasketsInCommand, printAndStart, printChecksInCommand, type PrintAndStartInput } from '../print-start/start'
import { basketsAtPrintBySite, customerAsksProblems, priceYesProblems, draftGroupsOf, goodsLinesOf, orderNow, type PrintLine, printOrder, printsOf, workOrdersOf } from '../print-start/store'
import { untoldOf } from '../print-start/untold'
import { lookAtDesigns } from '../print-start/page-counts'
import { sheetsKeptBack } from '../print-start/kept-back'
import { stopNames } from '../print-start/names'
import { releaseInCommand, releaseRightsOf } from '../work-orders/release'
import { lockWorkOrderIssues } from '../../inventory/issue/store'
import { moveInCommand } from '../work-orders/moves'
import { livePieces, oldPieceCounts, piecesWithRest, restStarted, type PieceRow } from './store'

/**
 * POST /production/orders/:orderId/one-first — ONE piece of a confirmed order, of a product and colour that is not started (rules sameThing): its own work order of one piece, released
 * as "Print and start the work" releases them (the same checks, ../print-start/start printChecksInCommand: law, money, structure and holds
 * refuse, each problem an issue `problem/<CODE>`), its basket where the site makes baskets at print, and the row that waits for the
 * customer's answer. The order is NOT printed: its other pieces stay to make. What may be passed (a material short, a size out of the range)
 * is the override kit's: 409 `override/<CODE>`, then the same press with `override`. An open wish of the customer (CUSTOMER_ASKS)
 * and a second person's yes to the price (PRICE_YES_WAITS, PRICE_YES_NO) are asked here as at the print: the one piece is cut on what may not
 * hold. `another`: in place of the piece that is there, after a change or when it is lost, for as long as the rest is not started; the old one leaves the order (its work is cancelled) or counts as one of it.
 *
 * POST /production/orders/:orderId/make-the-rest — "Print and start the work" of what is left (its own command and answer: every line less the
 * one piece), its stops as the kit's own. The customer's yes is asked there, for every door (./yes.ts: REST_WITHOUT_YES, a warning passed with a
 * reason and kept in the piece's history).
 */
export interface OneFirstBody {
  readonly salesOrderLineId: string
  readonly size: string
  readonly version?: number | undefined
  /** Another one in place of the piece that is there. */
  readonly another?: { readonly pieceId: string; readonly old: OldPiece } | undefined
  readonly override?: OverrideInput | undefined
}

function refuse(code: FirstRefusal): never {
  throw new DomainError('conflict', FIRST_REFUSALS[code].en, [{ path: `refusal/${code}`, message: FIRST_REFUSALS[code].en, words: FIRST_REFUSALS[code] }], { en: FIRST_REFUSALS[code].en, it: FIRST_REFUSALS[code].it })
}

const MATERIAL = 'MATERIAL'
const wordsOf = (words: { readonly en: string; readonly it: string } | null) => (words ? { words } : {})

export async function makeOneFirst(caller: CommandCaller, orderId: string, body: OneFirstBody, idempotencyKey?: string) {
  const { order, context } = await printOrder(caller, orderId)
  await lookAtDesigns(caller, [order.id])
  const { result } = await withCreditHolds(caller, idempotencyKey, () =>
    withGateRecords(caller, idempotencyKey, () =>
      command(caller, { name: 'production.makeOneFirst', idempotencyKey, input: { orderId, ...body }, record: { type: 'SalesOrder', id: order.id, expectedVersion: body.version } }, async (tools) => {
        const { tx } = tools
        const current = await orderNow(tx, order.id)
        const lines = await goodsLinesOf(tx, current.id, true)
        const line = lines.find((row) => row.id === body.salesOrderLineId)
        // A closed line: the customer wants no more of it, so no first piece either.
        if (!line && (await tx.salesOrderLine.count({ where: { id: body.salesOrderLineId, orderId: current.id, closedShortAt: { not: null } } })) > 0) refuse('NOTHING_OPEN')
        if (!line) throw new NotFoundError('Order line not found.')
        // One at a time of a product in a colour: it speaks for all of its lines. The others may be started already; its own rest may not.
        const live = (await livePieces(tx, [current.id])).find((piece) => sameThing(piece.line) === sameThing(line)) ?? null
        // Printed, and this product in this colour still waits (its other piece was taken back): one can be made first.
        const waits = live !== null || (await piecesWithRest(tx, [current.id])).some((piece) => sameThing(piece.line) === sameThing(line))
        const begun = live ? (await restStarted(tx, [live])).has(live.id) : !waits && (await printsOf(tx, current.id)).some((row) => row.kind === 'FIRST')
        if (body.another && !begun) await makeRoom(tools, context, live, body.another)
        const groups = await draftGroupsOf(tx, current, lines)
        const openHere = groups.flatMap((group) => group.lines).filter((row) => row.salesOrderLineId === line.id).flatMap((row) => row.sizes).filter((size) => size.size === body.size).reduce((sum, size) => sum + size.quantity, 0)
        const refusal = firstRefusal({ status: current.status, startable: PRINT_START_ORDER_STATUSES, printed: begun, live: live !== null && !body.another, open: openOf(groups, lines, line), openHere })
        if (refusal) refuse(refusal)

        // The work order of the one piece, and the checks of its release, as the print's (its other drafts are not this press's).
        const { drafts, checks, refusals } = await printChecksInCommand(tools, context, current, [line], body.override ?? null, { size: body.size })
        const own = drafts.filter((draft) => draft.made)
        const numbers = new Set(own.map((draft) => draft.number))
        const mine = checks.filter((check) => check.workOrderNumber !== null && numbers.has(check.workOrderNumber))
        const answer = printProblems(mine, [...refusals, ...(await customerAsksProblems(tx, current.id)), ...(await priceYesProblems(tx, current.id)), ...(await untoldOf(tx, context, current, [line])), ...(await sheetsKeptBack(tx, context, current, [line], true))], releaseRightsOf(context, current.companyId))
        const names = await stopNames(tx, mine, [line.styleId])
        if (answer.refused || own.length !== 1) throw new DomainError('conflict', PRINT_REFUSED_WORDS.en, answer.problems.map((problem): Issue => ({ path: `problem/${problem.code}`, message: problem.words, ...wordsOf(stopSaid(problem, names)) })), { en: PRINT_REFUSED_WORDS.en, it: PRINT_REFUSED_WORDS.it })
        const problemOf = (code: string) => answer.problems.find((problem) => problem.code === code)
        const warnings: CheckResult[] = [...(answer.needsMaterialReason ? [MATERIAL] : []), ...answer.overrideCodes].map((code) => ({ code, words: problemOf(code)?.words ?? code, said: stopSaid(problemOf(code) ?? { code }, names) ?? undefined, overridable: true }))
        await passChecks(tools, warnings, body.override)
        const reason = body.override?.reason.trim() || TICKED_WORDS
        const draft = own[0]!
        await releaseInCommand(tools, context, draft.id, { ...(answer.needsMaterialReason ? { materialOverride: { reason } } : {}), ...(answer.overrideCodes.length > 0 && body.override ? { override: body.override } : {}) }, { bumpVersion: true })
        await shareDesignsWithFloor(tools, { salesOrderId: current.id, atPrint: true, reason: 'One piece is made first: the floor sees its design' })
        const atPrint = (await basketsAtPrintBySite(tx, [draft.siteId])).get(draft.siteId) ?? false
        const made = atPrint ? await makeBasketsInCommand(tools, context, (await workOrdersOf(tx, [line.id])).filter((workOrder) => workOrder.id === draft.id), new Map([[line.id, line.seq]])) : []

        const id = newId()
        await tx.firstPiece.create({ data: { id, companyId: current.companyId, partyId: current.partyId, salesOrderId: current.id, salesOrderLineId: line.id, size: body.size, siteId: draft.siteId, workOrderId: draft.id, createdAt: tools.now, updatedAt: tools.now, createdById: context.actorId }, select: { id: true } })
        const after = { firstPieceId: id, workOrderId: draft.id, workOrderNumber: draft.number, salesOrderLineId: line.id, size: body.size, baskets: made.length }
        tools.audit({ action: 'production.makeOneFirst', recordType: 'FirstPiece', recordId: id, companyId: current.companyId, siteId: draft.siteId, after: { state: 'MAKING', ...after } })
        tools.audit({ action: 'production.makeOneFirst', recordType: 'SalesOrder', recordId: current.id, companyId: current.companyId, after })
        const basket = made[0] ? await tx.bundle.findUniqueOrThrow({ where: { id: made[0].id }, select: { id: true, code: true } }) : null
        return { piece: { id, version: 1 }, workOrder: { id: draft.id, number: draft.number }, basket: basket ? { bundleId: basket.id, name: basketNameOfCode(basket.code) } : null, version: tools.record!.version, siteId: draft.siteId }
      }),
    ),
  )
  const { siteId, ...answer } = result
  dropMaterialMemo({ tenantId: context.tenantId, companyId: order.companyId, siteId })
  return answer
}

/** The pieces still to make that a first piece of this line speaks for (rules sameThing). */
export function openOf(groups: Awaited<ReturnType<typeof draftGroupsOf>>, lines: readonly PrintLine[], line: PrintLine): number {
  const mine = new Set(lines.filter((one) => sameThing(one) === sameThing(line)).map((one) => one.id))
  return groups.flatMap((group) => group.lines).filter((one) => mine.has(one.salesOrderLineId)).flatMap((one) => one.sizes).reduce((sum, size) => sum + size.quantity, 0)
}

/** The piece that is there makes room for another one: it keeps its answer, and it is one of the order or its work is cancelled. */
async function makeRoom(tools: CommandTools, context: OfficeContext, live: PieceRow | null, another: NonNullable<OneFirstBody['another']>): Promise<void> {
  if (!live || live.id !== another.pieceId) throw new ConflictError('Somebody changed the first piece at the same time: load it again.', 'Qualcuno ha cambiato il primo capo nello stesso momento: ricaricalo.')
  const counts = await oldPieceCounts(tools.tx, live)
  const out = another.old === 'OUT' && counts === null && live.workOrder.status !== 'CANCELLED'
  if (another.old === 'OUT' && counts !== null) {
    const words = COUNTS_WORDS[counts]
    throw new DomainError('conflict', words.en, [{ path: `refusal/${counts}`, message: words.en, words }], { en: words.en, it: words.it })
  }
  if (out) {
    await lockWorkOrderIssues(tools.tx, context.tenantId, live.workOrderId)
    await tools.tx.workOrder.update({ where: { id: live.workOrderId }, data: { version: { increment: 1 } }, select: { id: true } })
    await moveInCommand(tools, live.workOrderId, 'CANCELLED', `Another first piece is made in its place.${live.note ? ` The customer: ${live.note}` : ''}`)
  }
  await tools.tx.firstPiece.update({ where: { id: live.id }, data: { state: 'REPLACED', version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  tools.audit({ recordType: 'FirstPiece', recordId: live.id, companyId: live.companyId, siteId: live.siteId, before: { state: live.state }, after: { state: 'REPLACED', countsInTheOrder: another.old === 'COUNTS' } })
}
const COUNTS_WORDS = {
  WITH_CUSTOMER: { en: 'The first piece is packed or with the customer: it counts as one of the order.', it: 'Il primo pezzo è imballato o dal cliente: conta come uno dell’ordine.' },
  WORK_OVER: { en: 'The work of the first piece is closed: it counts as one of the order.', it: 'Il lavoro del primo pezzo è chiuso: conta come uno dell’ordine.' },
} as const

/** The rest of the first pieces they said yes to, and what never waited. `withoutYes`: also what still waits; the press then asks why. */
export const makeTheRest = (caller: CommandCaller, orderId: string, { withoutYes, ...body }: PrintAndStartInput & { readonly withoutYes?: boolean | undefined }, idempotencyKey?: string) => printAndStart(caller, orderId, body, idempotencyKey, { kit: true, withoutYes })
