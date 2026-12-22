import { ConflictError, DomainError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { TICKED_WORDS, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FIRST_REFUSALS, firstRefusal, type FirstRefusal, type OldPiece } from '@nexus/factory-domain/production/one-first/rules'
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
import { stopNames } from '../print-start/names'
import { basketsAtPrintBySite, draftGroupsOf, goodsLinesOf, orderNow, printOrder, printsOf, startSizeProblems, workOrdersOf } from '../print-start/store'
import { releaseInCommand, releaseRightsOf } from '../work-orders/release'
import { FIRST_PIECE_OVER } from '@nexus/factory-domain/production/one-first/rules'
import { lockWorkOrderIssues } from '../../inventory/issue/store'
import { moveInCommand } from '../work-orders/moves'
import { oldPieceCounts, PIECE, type PieceRow } from './store'

/**
 * POST /production/orders/:orderId/one-first — ONE piece of a confirmed order that is not started: its own work order of one piece, released
 * as "Print and start the work" releases them (the same checks, ../print-start/start printChecksInCommand: law, money, structure and holds
 * refuse, each problem an issue `problem/<CODE>`), its basket where the site makes baskets at print, and the row that waits for the
 * customer's answer. The order is NOT printed: its other pieces stay to make. What may be passed (a material short, a size out of the range)
 * is the override kit's: 409 `override/<CODE>`, then the same press with `override`. `another`: in place of the piece that is there, after a
 * change or when it is lost, for as long as the rest is not started; the old one leaves the order (its work is cancelled) or counts as one of it.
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
  throw new DomainError('conflict', FIRST_REFUSALS[code].en, [{ path: `refusal/${code}`, message: FIRST_REFUSALS[code].en, words: FIRST_REFUSALS[code] }])
}

const MATERIAL = 'MATERIAL'
const wordsOf = (words: { readonly en: string; readonly it: string } | null) => (words ? { words } : {})

export async function makeOneFirst(caller: CommandCaller, orderId: string, body: OneFirstBody, idempotencyKey?: string) {
  const { order, context } = await printOrder(caller, orderId)
  const { result } = await withCreditHolds(caller, idempotencyKey, () =>
    withGateRecords(caller, idempotencyKey, () =>
      command(caller, { name: 'production.makeOneFirst', idempotencyKey, input: { orderId, ...body }, record: { type: 'SalesOrder', id: order.id, expectedVersion: body.version } }, async (tools) => {
        const { tx } = tools
        const current = await orderNow(tx, order.id)
        const lines = await goodsLinesOf(tx, current.id)
        const line = lines.find((row) => row.id === body.salesOrderLineId)
        if (!line) throw new NotFoundError('Order line not found.')
        const live = await tx.firstPiece.findFirst({ where: { salesOrderLineId: line.id, state: { notIn: [...FIRST_PIECE_OVER] } }, select: PIECE })
        const printed = (await printsOf(tx, current.id)).some((row) => row.kind === 'FIRST')
        if (body.another && !printed) await makeRoom(tools, context, live, body.another)
        const groups = await draftGroupsOf(tx, current, lines)
        const openHere = groups.flatMap((group) => group.lines).filter((row) => row.salesOrderLineId === line.id).flatMap((row) => row.sizes).filter((size) => size.size === body.size).reduce((sum, size) => sum + size.quantity, 0)
        const refusal = firstRefusal({ status: current.status, startable: PRINT_START_ORDER_STATUSES, printed, live: live !== null && !body.another, open: groups.reduce((sum, group) => sum + group.pieces, 0), openHere })
        if (refusal) refuse(refusal)

        // The work order of the one piece, and the checks of its release, as the print's (its other drafts are not this press's).
        const { drafts, checks, refusals } = await printChecksInCommand(tools, context, current, [line], body.override ?? null, { size: body.size })
        const own = drafts.filter((draft) => draft.made)
        const numbers = new Set(own.map((draft) => draft.number))
        const mine = checks.filter((check) => check.workOrderNumber !== null && numbers.has(check.workOrderNumber))
        const answer = printProblems(mine, [...refusals, ...(await startSizeProblems(tx, [line]))], releaseRightsOf(context, current.companyId))
        const names = await stopNames(tx, mine, [line.styleId])
        if (answer.refused || own.length !== 1) throw new DomainError('conflict', PRINT_REFUSED_WORDS.en, answer.problems.map((problem): Issue => ({ path: `problem/${problem.code}`, message: problem.words, ...wordsOf(stopSaid(problem, names)) })))
        const problemOf = (code: string) => answer.problems.find((problem) => problem.code === code)
        const warnings: CheckResult[] = [...(answer.needsMaterialReason ? [MATERIAL] : []), ...answer.overrideCodes].map((code) => ({ code, words: problemOf(code)?.words ?? code, said: stopSaid(problemOf(code) ?? { code }, names) ?? undefined, overridable: true }))
        await passChecks(tools, warnings, body.override)
        const reason = body.override?.reason.trim() || TICKED_WORDS
        const draft = own[0]!
        await releaseInCommand(tools, context, draft.id, { ...(answer.needsMaterialReason ? { materialOverride: { reason } } : {}), ...(answer.overrideCodes.length > 0 && body.override ? { override: body.override } : {}) }, { bumpVersion: true })
        await shareDesignsWithFloor(tools, { salesOrderId: current.id, atPrint: true, reason: 'One piece is made first: the floor sees the design of its line' })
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

/** The piece that is there makes room for another one: it keeps its answer, and it is one of the order or its work is cancelled. */
async function makeRoom(tools: CommandTools, context: OfficeContext, live: PieceRow | null, another: NonNullable<OneFirstBody['another']>): Promise<void> {
  if (!live || live.id !== another.pieceId) throw new ConflictError('Somebody changed the first piece at the same time: load it again.')
  const counts = await oldPieceCounts(tools.tx, live)
  const out = another.old === 'OUT' && counts === null && live.workOrder.status !== 'CANCELLED'
  if (another.old === 'OUT' && counts !== null) {
    const words = COUNTS_WORDS[counts]
    throw new DomainError('conflict', words.en, [{ path: `refusal/${counts}`, message: words.en, words }])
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

export const makeTheRest = (caller: CommandCaller, orderId: string, body: PrintAndStartInput, idempotencyKey?: string) => printAndStart(caller, orderId, body, idempotencyKey, { kit: true })
