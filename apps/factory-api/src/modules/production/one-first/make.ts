import { DomainError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { tickPasses, TICKED_WORDS, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FIRST_REFUSALS, firstRefusal, REST_WITHOUT_YES, restWithoutYesWords, type FirstPieceState, type FirstRefusal } from '@nexus/factory-domain/production/one-first/rules'
import { PRINT_REFUSED_WORDS, printProblems } from '@nexus/factory-domain/production/print-start/checks'
import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { command, type CommandCaller } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { withGateRecords } from '../../compliance/gates/gate'
import { withCreditHolds } from '../../sales/credit/check'
import { stampOrderPictureForFloor } from '../../sales/orders/floor-picture'
import { basketNameOfCode } from '../baskets/name'
import { dropMaterialMemo } from '../dispatch/material-memo'
import { makeBasketsInCommand, printAndStart, printChecksInCommand, type PrintAndStartInput } from '../print-start/start'
import { basketsAtPrintBySite, draftGroupsOf, goodsLinesOf, orderNow, printOrder, printsOf, workOrdersOf } from '../print-start/store'
import { releaseInCommand, releaseRightsOf } from '../work-orders/release'
import { livePiece } from './store'

/**
 * POST /production/orders/:orderId/one-first — ONE piece of a confirmed order that is not started: its own work order of one piece, released
 * as "Print and start the work" releases them (the same checks, ../print-start/start printChecksInCommand: law, money, structure and holds
 * refuse, each problem an issue `problem/<CODE>`), its basket where the site makes baskets at print, and the row that waits for the
 * customer's answer. The order is NOT printed: its other pieces stay to make. What may be passed (a material short, a size out of the range)
 * is the override kit's: 409 `override/<CODE>`, then the same press with `override`.
 *
 * POST /production/orders/:orderId/make-the-rest — "Print and start the work" of what is left (its own command and answer: every line less the
 * one piece). Without the customer's yes it is a warning passed with a reason (REST_WITHOUT_YES), kept in the piece's history.
 */
export interface OneFirstBody {
  readonly salesOrderLineId: string
  readonly size: string
  readonly version?: number | undefined
  readonly override?: OverrideInput | undefined
}

function refuse(code: FirstRefusal): never {
  throw new DomainError('conflict', FIRST_REFUSALS[code].en, [{ path: `refusal/${code}`, message: FIRST_REFUSALS[code].en, words: FIRST_REFUSALS[code] }])
}

const MATERIAL = 'MATERIAL'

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
        const groups = await draftGroupsOf(tx, current, lines)
        const openHere = groups.flatMap((group) => group.lines).filter((row) => row.salesOrderLineId === line.id).flatMap((row) => row.sizes).filter((size) => size.size === body.size).reduce((sum, size) => sum + size.quantity, 0)
        const refusal = firstRefusal({ status: current.status, startable: PRINT_START_ORDER_STATUSES, printed: (await printsOf(tx, current.id)).some((row) => row.kind === 'FIRST'), live: (await livePiece(tx, current.id)) !== null, open: groups.reduce((sum, group) => sum + group.pieces, 0), openHere })
        if (refusal) refuse(refusal)

        // The work order of the one piece, and the checks of its release, as the print's (its other drafts are not this press's).
        const { drafts, checks, refusals } = await printChecksInCommand(tools, context, current, [line], body.override ?? null, { size: body.size })
        const own = drafts.filter((draft) => draft.made)
        const numbers = new Set(own.map((draft) => draft.number))
        const answer = printProblems(checks.filter((check) => check.workOrderNumber !== null && numbers.has(check.workOrderNumber)), refusals, releaseRightsOf(context, current.companyId))
        if (answer.refused || own.length !== 1) throw new DomainError('conflict', PRINT_REFUSED_WORDS.en, answer.problems.map((problem): Issue => ({ path: `problem/${problem.code}`, message: problem.words })))
        const wordsOf = (code: string): string => answer.problems.find((problem) => problem.code === code)?.words ?? code
        const warnings: CheckResult[] = [...(answer.needsMaterialReason ? [MATERIAL] : []), ...answer.overrideCodes].map((code) => ({ code, words: wordsOf(code), overridable: true }))
        await passChecks(tools, warnings, body.override)
        const reason = body.override?.reason.trim() || TICKED_WORDS
        const draft = own[0]!
        await releaseInCommand(tools, context, draft.id, { ...(answer.needsMaterialReason ? { materialOverride: { reason } } : {}), ...(answer.overrideCodes.length > 0 && body.override ? { override: body.override } : {}) }, { bumpVersion: true })
        await stampOrderPictureForFloor(tools, { salesOrderId: current.id, siteId: draft.siteId, reason: 'One piece is made first: the floor sees the order picture' })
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

export async function makeTheRest(caller: CommandCaller, orderId: string, body: PrintAndStartInput, idempotencyKey?: string) {
  const { order } = await printOrder(caller, orderId)
  const piece = await caller.withClient((db) => livePiece(db, order.id))
  if (!piece || piece.state === 'SAID_YES') return printAndStart(caller, orderId, body, idempotencyKey)
  const passed = body.override?.codes.includes(REST_WITHOUT_YES) ?? false
  // Asked in a command of its own, before the print: what the person said about the missing yes stays in the piece's history.
  await command(caller, { name: 'production.restWithoutYes', idempotencyKey: idempotencyKey ? `${idempotencyKey}.yes` : undefined, input: { pieceId: piece.id, override: body.override }, record: { type: 'FirstPiece', id: piece.id } }, async (tools) => {
    await passChecks(tools, [{ code: REST_WITHOUT_YES, words: restWithoutYesWords(piece.state as FirstPieceState).en, overridable: true }], body.override)
    tools.audit({ recordType: 'FirstPiece', recordId: piece.id, companyId: piece.companyId, siteId: piece.siteId, after: { restWithoutYes: true, state: piece.state } })
    return null
  })
  const codes = (body.override?.codes ?? []).filter((code) => code !== REST_WITHOUT_YES)
  // The one reason is for every stop that needs words; what is left for the print keeps it, or its ticks.
  const override = passed && body.override ? (codes.length === 0 ? undefined : { reason: codes.every((code) => tickPasses(code)) ? '' : body.override.reason, codes, ...(body.override.ticked ? { ticked: body.override.ticked.filter((code) => codes.includes(code)) } : {}) }) : body.override
  return printAndStart(caller, orderId, { ...body, override }, idempotencyKey)
}
