import type { FactoryClient, Prisma, StockMoveReason, Uom } from '@nexus/factory-db'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { said, inWords, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { countDifferences, countProblems } from '@nexus/factory-domain/inventory/ledger/count'
import { locatedKeyOf, reversalOf, reversalProblems } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_ADJUST, INVENTORY_REVERSE, INVENTORY_SCRAP, INVENTORY_STOCK_VIEW, INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { mayAt, officeContextOf, seesCost, siteFor, stockContextOf, assertWholeWarehouse, assertWholeAnywhere, placeOf, assertWholeWarehouseList } from './access'
import type { MoveView } from './contract'
import { completeKeys, LEDGER_SELECT, lockStock, postMoves, readBalances, type MoveDraft, type PostedMove } from './post-moves'
import { remnantsOnScrapReversed } from '../remnants/lifecycle'
// B-W2b-314: an adjustment above the warehouse rules' value waits for a yes.
import { AdjustmentAboveLimit, askToAdjust, holdAboveLimit } from '../stock/adjust-approval'
import type { WaitingAdjustmentView } from '../posting/contract'

/**
 * The stock ledger's own commands (SCM-189, SCM-192, SCM-193; A2 SCR-064) and the moves list (SCM-195). Each write is
 * one command() that posts through postMoves (the one writer): a transfer (office, and a floor device at its own site:
 * an Idempotency-Key is required, so a resent scan posts once), an adjustment and a count's differences (office, with
 * the reason), a scrap (office, with the reason), the reversal of a move (office, with the reason). Their move keys are
 * `<command>:<Idempotency-Key>:<n>`.
 */

interface StockInput {
  readonly itemId: string
  readonly itemColourId?: string | null | undefined
  readonly lotId?: string | null | undefined
  readonly hideId?: string | null | undefined
  readonly quantity: string
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
  readonly reference?: string | null | undefined
  /** B-W2b-22: why the move goes into a soft-locked month (B-W2a-F8's body field, passed to postMoves). */
  readonly periodLockOverride?: PeriodLockOverride | undefined
  /** B-W2b-314 (SCM-196): the day it counts on in the books, apart from when it happened (passed to postMoves). */
  readonly postingDate?: string | undefined
}

/** The stock fields of a body as a draft (an absent colour or lot stays absent: postMoves fills it in). */
const stockOf = (body: StockInput) => ({
  itemId: body.itemId,
  ...(body.itemColourId !== undefined ? { itemColourId: body.itemColourId } : {}),
  ...(body.lotId !== undefined ? { lotId: body.lotId } : {}),
  hideId: body.hideId ?? null,
  quantity: body.quantity,
  ...(body.uom ? { uom: body.uom } : {}),
  ...(body.baseQuantity ? { baseQuantity: body.baseQuantity } : {}),
  reference: body.reference ?? null,
})

const view = (move: PostedMove): MoveView => ({ ...move })
const keyFor = (name: string, key: string | undefined) => (key ? `${name}:${key}` : null)

export interface AdjustInput extends StockInput {
  readonly siteId: string
  readonly locationId: string
  readonly direction: 'IN' | 'OUT'
  readonly note: string
  /** B-W2b-15: a code of the tenant's ADJUSTMENT list (StockMove.reasonCode). */
  readonly reasonCode?: string | undefined
  readonly unitCost?: string | undefined
}

/**
 * inventory.adjust: a correction up or down at one location, with its reason (SCM-192); optionally at a typed cost.
 * B-W2b-15: with a code of the tenant's ADJUSTMENT list (active), kept on the move (StockMove.reasonCode: usage counts).
 */
export async function adjust(caller: CommandCaller, body: AdjustInput, idempotencyKey?: string): Promise<{ move: MoveView } | { waiting: WaitingAdjustmentView }> {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_ADJUST) // B-PR-10: the warehouse needs every customer (FR-1f: as writeOff and postCount)
  const site = await siteFor(caller, body.siteId, INVENTORY_ADJUST, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_ADJUST, placeOf(site)) // FR-1f: at the site
  const draft: MoveDraft = {
    siteId: site.id,
    reason: 'ADJUSTMENT',
    ...stockOf(body),
    ...(body.direction === 'IN' ? { toLocationId: body.locationId } : { fromLocationId: body.locationId }),
    note: body.note,
    ...(body.reasonCode ? { reasonCode: body.reasonCode } : {}),
    cost: body.unitCost ? { method: 'MANUAL', unitCost: body.unitCost } : null,
  }
  const options = { key: keyFor('inventory.adjust', idempotencyKey), issuePath: () => 'body', byHand: true, periodLockOverride: body.periodLockOverride, postingDate: body.postingDate }
  // B-W2b-314: `asking` (the second run): the adjustment was worth more than the warehouse rules' value: ask for a yes instead.
  const run = (asking: AdjustmentAboveLimit | null) =>
    command(caller, { name: 'inventory.adjust', idempotencyKey, input: body }, async (tools): Promise<{ move: MoveView } | { waiting: WaitingAdjustmentView }> => {
      if (body.reasonCode) {
        const code = await tools.tx.reasonCode.findFirst({ where: { list: 'ADJUSTMENT', code: body.reasonCode }, select: { active: true } })
        if (!code?.active) throw new ValidationError('Not an active adjustment reason of this company.', [{ path: 'body/reasonCode', ...inWords('Pick an active adjustment reason.', 'Scegli un motivo di rettifica attivo.') }], 'Non è un motivo di rettifica attivo di questa azienda.')
      }
      if (asking) {
        const waiting = await askToAdjust(tools, asking.pending)
        if (waiting) return { waiting }
      }
      const [move] = await postMoves(tools, [draft], options)
      // Worth more than the value and an approval rule is on: this run rolls back (AdjustmentAboveLimit), the next one asks.
      if (!asking) await holdAboveLimit(tools, move!, draft, options)
      return { move: view(move!) }
    })
  try {
    return (await run(null)).result
  } catch (error) {
    if (error instanceof AdjustmentAboveLimit) return (await run(error)).result
    throw error
  }
}

export interface TransferInput extends StockInput {
  readonly siteId?: string | undefined
  readonly fromLocationId: string
  readonly toLocationId: string
  readonly note?: string | null | undefined
  readonly occurredAt?: string | undefined
  /** owr-ov-f (BLOCKS F33): a blocked place passed with a reason (the office; postMoves checks the right). */
  readonly override?: OverrideInput | undefined
}

/** inventory.transfer: stock from one location of a site to another (office; a floor device at its own site). */
export async function transfer(caller: CommandCaller, body: TransferInput, idempotencyKey?: string): Promise<{ move: MoveView }> {
  const context = stockContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_TRANSFER) // B-PR-10: the warehouse needs every customer
  const site = await siteFor(caller, body.siteId, INVENTORY_TRANSFER, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_TRANSFER, placeOf(site)) // FR-1f: at the site
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt)! : undefined
  const draft: MoveDraft = {
    siteId: site.id,
    reason: 'TRANSFER',
    ...stockOf(body),
    fromLocationId: body.fromLocationId,
    toLocationId: body.toLocationId,
    note: body.note ?? null,
    ...(occurredAt ? { occurredAt } : {}),
  }
  const { result } = await command(
    caller,
    { name: 'inventory.transfer', idempotencyKey, input: body, ...(context.audience === 'floor' && occurredAt ? { deviceTime: occurredAt } : {}) },
    async (tools) => {
      const [move] = await postMoves(tools, [draft], {
        key: keyFor('inventory.transfer', idempotencyKey),
        issuePath: () => 'body',
        byHand: true,
        periodLockOverride: body.periodLockOverride,
        postingDate: body.postingDate,
        // owr-ov-f (F33): the office may pass a blocked place with a reason; the floor is refused as before.
        ...(context.audience === 'office' ? { override: body.override ?? null } : {}),
      })
      return { move: view(move!) }
    },
  )
  return result
}

export interface ScrapInput extends StockInput {
  readonly siteId: string
  readonly fromLocationId: string
  readonly note: string
  /** owr-ov-f (BLOCKS F33): a blocked place passed with a reason (postMoves checks the right). */
  readonly override?: OverrideInput | undefined
}

/** inventory.scrap: stock out of the site as scrap, with the reason (SCM-193). */
export async function scrap(caller: CommandCaller, body: ScrapInput, idempotencyKey?: string): Promise<{ move: MoveView }> {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_SCRAP) // B-PR-10: the warehouse needs every customer (FR-1f: as writeOff)
  const site = await siteFor(caller, body.siteId, INVENTORY_SCRAP, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_SCRAP, placeOf(site)) // FR-1f: at the site
  const draft: MoveDraft = { siteId: site.id, reason: 'SCRAP', ...stockOf(body), fromLocationId: body.fromLocationId, note: body.note }
  const { result } = await command(caller, { name: 'inventory.scrap', idempotencyKey, input: body }, async (tools) => {
    const [move] = await postMoves(tools, [draft], { key: keyFor('inventory.scrap', idempotencyKey), issuePath: () => 'body', periodLockOverride: body.periodLockOverride, postingDate: body.postingDate, override: body.override ?? null })
    return { move: view(move!) }
  })
  return result
}

/**
 * inventory.reverse: the reversal of a move, with the reason: the same move with its locations swapped (at most one per
 * move; never of a reversal; a receipt's moves are reversed with their goods receipt; an issue to a work order and a
 * return from it from the work order's pick list, B-W1-39). Reversing a move that put stock in takes it out again:
 * refused (409) when that stock is gone. B-W2b-15: reversing the scrap of a SCRAPPED hide (its write-off) opens the hide
 * again, back to the state it had, in the same command (`reopenedHide`).
 */
export async function reverse(caller: CommandCaller, moveId: string, body: { readonly note: string; readonly periodLockOverride?: PeriodLockOverride | undefined; readonly postingDate?: string | undefined }, idempotencyKey?: string): Promise<{ move: MoveView; reversed: string }> {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_REVERSE) // B-PR-10: the warehouse needs every customer
  const original = isUuid(moveId) ? await caller.withClient((client) => client.stockMove.findUnique({ where: { id: moveId }, select: { ...LEDGER_SELECT, reversals: { select: { id: true } } } })) : null
  if (!original || !mayAt(context, INVENTORY_REVERSE, original)) throw new NotFoundError('Stock move not found.')
  assertWholeWarehouse(context, INVENTORY_REVERSE, original) // FR-1f: at the move's site
  // B-W2b-100: a REMNANT (a part of a hide back from a work order, with its tag) is RETURN's twin.
  if (original.reason === 'ISSUE' || original.reason === 'RETURN' || original.reason === 'REMNANT') {
    // Giving an issued hide back to stock must leave what was already cut of it (the cut log's area check runs only when a
    // cut is logged): the pick list's reversal checks it under the cut log's own lock (modules/inventory/issue).
    throw new InvalidStateError(
      `An ${original.reason} of a work order is reversed from its pick list (POST /inventory/picking/moves/${original.id}/reverse), which checks what was already cut from a hide.`, 'Un prelievo per un ordine di lavoro si annulla dalla sua lista di prelievo: lì si vede che cosa è già stato tagliato da una pelle.',
    )
  }
  // A count that needed a second person goes back with one, and as a whole (../stock-now/count-back): line by line here it would need nobody,
  // and could be taken back twice, because that way back is a count of its own and no reversal of these moves.
  if (original.reason === 'COUNT') {
    const line = await caller.withClient((client) => client.stockCountLine.findFirst({ where: { moveId: original.id }, select: { count: { select: { number: true, approvalRequired: true } } } }))
    if (line?.count.approvalRequired) {
      const message = said(`Two people said yes to count ${line.count.number}, so its way back needs two as well: take the whole count back under Stock › History.`, `Due persone hanno detto sì alla conta ${line.count.number}, quindi anche per tornare indietro ne servono due: riprendi tutta la conta in Magazzino › Storia.`)
      throw new DomainError('conflict', message, [{ path: 'refusal/COUNT_NEEDS_TWO', message }])
    }
  }
  const problems = reversalProblems(original, original.reversals[0]?.id ?? null)
  if (problems.length > 0) throw new InvalidStateError(problems.join(' '))
  if (original.reason === 'SCRAP' && original.hideId) {
    // B-W2b-15: a hide's write-off (or scrap) made it SCRAPPED, and the database kept the state it had (previousState):
    // reversing its scrap opens it again in the same command. A hide scrapped before W2b has no state kept: it stays.
    const hide = await caller.withClient((client) => client.hide.findUnique({ where: { id: original.hideId! }, select: { code: true, state: true, previousState: true } }))
    if (hide?.state === 'SCRAPPED' && !hide.previousState) {
      throw new InvalidStateError(`Hide ${hide.code} was scrapped before the state it had was kept: it stays SCRAPPED, and its scrap is not reversed. A hide found again is counted in as new stock.`, `La pelle ${hide.code} è stata scartata prima che si tenesse il suo stato: resta scartata e lo scarto non si annulla. Una pelle ritrovata si conta come merce nuova.`)
    }
  }
  const draft: MoveDraft = { ...reversalOf({ ...original, quantity: original.quantity.toString(), baseQuantity: original.baseQuantity.toString() }, body.note), uom: original.uom }
  const { result } = await command(caller, { name: 'inventory.reverse', idempotencyKey, input: { moveId, ...body } }, async (tools) => {
    const [move] = await postMoves(tools, [draft], { key: keyFor('inventory.reverse', idempotencyKey), issuePath: () => 'body', byHand: true, periodLockOverride: body.periodLockOverride, postingDate: body.postingDate })
    const reopenedHide = original.reason === 'SCRAP' && original.hideId ? await reopenScrappedHide(tools, { hideId: original.hideId, companyId: original.companyId, siteId: original.siteId }, body.note) : null
    return { move: view(move!), reversed: original.id, ...(reopenedHide ? { reopenedHide } : {}) }
  })
  return result
}

/**
 * B-W2b-15 (Z2:02): a SCRAPPED hide whose scrap was just reversed goes back to the state it had (the database kept it in
 * previousState, …_followups_stock_w2b_guards), in the same command as the reversal: the deferred StockMove_reopens_hide
 * check refuses a commit that leaves it SCRAPPED. A hide that is no longer SCRAPPED (a second scrap move of it reversed
 * after the first opened it) is left as it is. Audited like the write-off's state change.
 */
export async function reopenScrappedHide(tools: CommandTools, of: { readonly hideId: string; readonly companyId: string; readonly siteId: string }, note: string): Promise<{ id: string; code: string; state: string } | null> {
  const hide = await tools.tx.hide.findUnique({ where: { id: of.hideId }, select: { id: true, code: true, state: true, previousState: true } })
  if (!hide || hide.state !== 'SCRAPPED') return null
  if (!hide.previousState) throw new InvalidStateError(`Hide ${hide.code} was scrapped before the state it had was kept: it stays SCRAPPED, and its scrap is not reversed.`, `La pelle ${hide.code} è stata scartata prima che si tenesse il suo stato: resta scartata e lo scarto non si annulla.`)
  await tools.tx.hide.update({ where: { id: hide.id }, data: { state: hide.previousState, previousState: null, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'inventory.hideState', recordType: 'Hide', recordId: hide.id, companyId: of.companyId, siteId: of.siteId, before: { state: 'SCRAPPED' }, after: { state: hide.previousState }, reason: note.trim() })
  // B-W2b-100: its tagged remnant scrapped with it is in stock again.
  await remnantsOnScrapReversed(tools, hide.id, note.trim())
  return { id: hide.id, code: hide.code, state: hide.previousState }
}

export interface CountInput {
  readonly siteId: string
  readonly locationId: string
  readonly note: string
  readonly reference?: string | null | undefined
  readonly lines: readonly { readonly itemId: string; readonly itemColourId?: string | null | undefined; readonly lotId?: string | null | undefined; readonly hideId?: string | null | undefined; readonly counted: string }[]
  /** B-W2b-22: why the differences go into a soft-locked month. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
  /** B-W2b-314: the day the differences count on in the books. */
  readonly postingDate?: string | undefined
}

/**
 * inventory.count: a count at one location (PLAN §2.8: the year-end count; a cycle count): each counted stock against
 * the ledger's balance there, read under the stock locks in the same command, and every difference posted as a COUNT
 * move with the count's reason. A line that agrees posts nothing.
 */
export async function postCount(caller: CommandCaller, body: CountInput, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_ADJUST) // B-PR-10: the warehouse needs every customer
  const site = await siteFor(caller, body.siteId, INVENTORY_ADJUST, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_ADJUST, placeOf(site)) // FR-1f: at the site
  const location = isUuid(body.locationId) ? await caller.withClient((client) => client.location.findUnique({ where: { id: body.locationId }, select: { siteId: true } })) : null
  if (location?.siteId !== site.id) throw new ValidationError('The location is not valid.', [{ path: 'body/locationId', ...inWords('Not a location of this site.', 'Non è un’ubicazione di questo stabilimento.') }], 'L’ubicazione non è valida.')
  const { result } = await command(caller, { name: 'inventory.count', idempotencyKey, input: body }, async (tools) => {
    const lines = (await completeKeys(tools.tx, body.lines)).map((line) => ({ ...line, siteId: site.id }))
    const problems = countProblems(lines)
    if (problems.length > 0) throw new ValidationError('The count is not valid.', problems.map((issue) => ({ path: `body/${issue.path}`, message: issue.message })), 'La conta non è valida.')
    const keys = lines.map((line) => ({ ...line, locationId: body.locationId }))
    await lockStock(tools.tx, context.tenantId, keys)
    const balances = await readBalances(tools.tx, keys)
    const differences = countDifferences(body.locationId, lines, (line) => balances.get(locatedKeyOf({ ...line, locationId: body.locationId })) ?? ZERO)
    const booked = differences.filter((entry) => entry.move !== null)
    const drafts: MoveDraft[] = booked.map((entry) => ({
      siteId: site.id,
      reason: 'COUNT',
      itemId: entry.itemId,
      itemColourId: entry.itemColourId,
      lotId: entry.lotId,
      hideId: entry.hideId,
      fromLocationId: entry.move!.fromLocationId,
      toLocationId: entry.move!.toLocationId,
      quantity: entry.move!.baseQuantity,
      note: body.note,
      reference: body.reference ?? null,
    }))
    const moves = drafts.length > 0 ? await postMoves(tools, drafts, { key: keyFor('inventory.count', idempotencyKey), byHand: true, issuePath: (index) => `body/lines/${booked[index]!.index}`, periodLockOverride: body.periodLockOverride, postingDate: body.postingDate }) : []
    if (moves.length === 0) {
      tools.audit({ action: 'inventory.count', recordType: 'Location', recordId: body.locationId, companyId: site.companyId, siteId: site.id, after: { counted: lines.length, differences: 0 }, reason: body.note })
    }
    const moveOf = new Map(booked.map((entry, index) => [entry.index, moves[index]!.id]))
    return {
      differences: differences.map((entry) => ({
        itemId: entry.itemId,
        itemColourId: entry.itemColourId,
        lotId: entry.lotId,
        hideId: entry.hideId,
        system: entry.system,
        counted: entry.counted,
        difference: entry.difference,
        moveId: moveOf.get(entry.index) ?? null,
      })),
      moves: moves.map(view),
    }
  })
  return result
}

// ---- the moves list (SCM-195) ------------------------------------------------------------------------------------------

export interface ListMovesQuery {
  readonly siteId?: string | undefined
  readonly itemId?: string | undefined
  readonly itemColourId?: string | undefined
  readonly lotId?: string | undefined
  readonly hideId?: string | undefined
  readonly locationId?: string | undefined
  readonly reason?: StockMoveReason | undefined
  readonly createdById?: string | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

const LIST_SELECT = {
  ...LEDGER_SELECT,
  item: { select: { id: true, code: true, name: true, baseUom: true } },
  lot: { select: { code: true } },
  hide: { select: { code: true } },
  fromLocation: { select: { id: true, code: true, name: true } },
  toLocation: { select: { id: true, code: true, name: true } },
  reversals: { select: { id: true } },
} as const satisfies Prisma.StockMoveSelect

/** "Who posted them", as the gate allows: a worker's floor moves answer only where the site's PERFORMANCE gate is open, or the filter would say what the list keeps back. */
async function authorWhere(db: FactoryClient, createdById: string): Promise<Prisma.StockMoveWhereInput> {
  const sites = (await db.stockMove.findMany({ where: { createdById, deviceId: { not: null } }, distinct: ['siteId'], select: { siteId: true } })).map((row) => row.siteId)
  const gates = await workerGatesFor(db, sites)
  return { createdById, OR: [{ deviceId: null }, { siteId: { in: sites.filter((siteId) => gates.at(siteId).open) } }] }
}

/**
 * The moves the caller may see (its companies and sites), newest first (by id: UUIDv7, the posting order), with the
 * filters of SCR-064; their values only for a caller with the cost grain (read only then). A floor move's author is a
 * worker: behind the site's PERFORMANCE gate (B-W2b-F4, `createdByHidden`), each site's gate read once.
 */
export async function listMoves(caller: CommandCaller, query: ListMovesQuery) {
  const context = officeContextOf(caller)
  await assertWholeWarehouseList(caller, context, INVENTORY_STOCK_VIEW, query.siteId) // B-PR-10: the warehouse needs every customer (FR-1f: one site asked, there)
  const author = query.createdById ? await caller.withClient((client) => authorWhere(client, query.createdById!)) : {}
  const where: Prisma.StockMoveWhereInput = {
    AND: [
      scopeWhere(actorOf(context), INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.StockMoveWhereInput,
      query.siteId ? { siteId: query.siteId } : {},
      query.itemId ? { itemId: query.itemId } : {},
      query.itemColourId ? { itemColourId: query.itemColourId } : {},
      query.lotId ? { lotId: query.lotId } : {},
      query.hideId ? { hideId: query.hideId } : {},
      query.locationId ? { OR: [{ fromLocationId: query.locationId }, { toLocationId: query.locationId }] } : {},
      query.reason ? { reason: query.reason } : {},
      author,
      query.from ? { occurredAt: { gte: parseInstant(query.from)! } } : {},
      query.to ? { occurredAt: { lt: parseInstant(query.to)! } } : {},
      query.cursor ? { id: { lt: query.cursor } } : {},
    ],
  }
  const rows = await caller.withClient((client) => client.stockMove.findMany({ where, select: LIST_SELECT, orderBy: { id: 'desc' }, take: query.limit + 1 }))
  const page = rows.slice(0, query.limit)
  const gates = await caller.withClient((client) => workerGatesFor(client, page.filter((row) => row.deviceId !== null).map((row) => row.siteId)))
  const withCost = seesCost(context)
  const valuations = withCost && page.length > 0
    ? new Map(
        (
          await caller.withClient((client) =>
            client.stockValuation.findMany({ where: { moveId: { in: page.map((row) => row.id) } }, select: { moveId: true, method: true, quantity: true, unitCost: true, valueAmount: true, currency: true } }),
          )
        ).map((row) => [row.moveId, row]),
      )
    : new Map()
  return {
    moves: page.map((row) => {
      const valuation = valuations.get(row.id)
      const author = gates.at(row.siteId).author(row.createdById, row.deviceId !== null)
      return {
        id: row.id,
        companyId: row.companyId,
        siteId: row.siteId,
        reason: row.reason,
        itemId: row.itemId,
        itemColourId: row.itemColourId,
        lotId: row.lotId,
        hideId: row.hideId,
        fromLocationId: row.fromLocationId,
        toLocationId: row.toLocationId,
        quantity: row.quantity.toFixed(4),
        uom: row.uom,
        baseQuantity: row.baseQuantity.toFixed(4),
        receiptLineId: row.receiptLineId,
        workOrderId: row.workOrderId,
        reference: row.reference,
        note: row.note,
        reasonCode: row.reasonCode,
        reversalOfId: row.reversalOfId,
        idempotencyKey: row.idempotencyKey,
        occurredAt: toUtcIso(row.occurredAt),
        item: row.item,
        lotCode: row.lot?.code ?? null,
        hideCode: row.hide?.code ?? null,
        fromLocation: row.fromLocation,
        toLocation: row.toLocation,
        reversedById: row.reversals[0]?.id ?? null,
        createdAt: toUtcIso(row.createdAt),
        createdById: author.id,
        createdByHidden: author.hidden,
        deviceId: row.deviceId,
        ...(withCost
          ? {
              valuation: asMoney(
                'cost',
                valuation
                  ? {
                      method: valuation.method,
                      quantity: valuation.quantity.toFixed(4),
                      unitCost: asMoney('cost', valuation.unitCost.toFixed(6)),
                      valueAmount: asMoney('cost', valuation.valueAmount),
                      currency: valuation.currency,
                    }
                  : null,
              ),
            }
          : {}),
      }
    }),
    nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
  }
}
