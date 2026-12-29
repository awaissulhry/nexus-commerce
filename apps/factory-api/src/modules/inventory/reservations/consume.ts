import { consumption, giveBack, issueConflict, type HeldReservation, type ReservationChange } from '@nexus/factory-domain/inventory/reservations/rules'
import { demandIt } from '@nexus/factory-domain/inventory/reservations/shade'
import { yieldToIssue, type YieldChange } from '@nexus/factory-domain/inventory/reservations/yield'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import type { CommandTools } from '../../../core/command'
import { stockContextOf } from '../ledger/access'
import { decimalOf, demandWords, lockReservations, orderLinesOf, readKeyFacts, RESERVATION_COLUMNS, type KeyFacts, type ReservationRow } from './store'

/**
 * Issues and reservations (B-W2a-11; SCM-205, SCM-209): what modules/inventory/issue calls inside its commands, office
 * and floor alike. Before the moves (`reservedForIssue`): the reserve lock of the item and colour, then a refusal in
 * words when the stock is held for another work order or order line (a hide another one holds; more than the others
 * leave free, for the item and colour or the lot). After the moves (`consume`): the issue counts against the work order's
 * own ACTIVE reservations — the hide's own, then those of its lot, then those of any lot — raising issuedQuantity, and
 * ISSUED (issuedAt) once all of one is issued. The work order's own reservations are those made for it, and those made
 * for an order line it makes (its cells' lines) before it existed. The undo or reversal of an issue gives its quantity
 * back to those still ACTIVE (`giveBackIssue`; ISSUED is final). A floor session writes only what the
 * …_stock_plan_w2a_guards trigger lets it: issuedQuantity, ACTIVE → ISSUED, issuedAt.
 */

export interface IssueStock {
  readonly workOrder: { readonly id: string; readonly siteId: string; readonly companyId: string; readonly number: string }
  readonly itemId: string
  readonly itemColourId: string | null
  readonly label: string
  readonly baseUom: string
  readonly lot: { readonly id: string; readonly code: string } | null
  readonly hide: { readonly id: string; readonly code: string } | null
}

export class ReservedForOtherError extends Error {
  override name = 'ReservedForOtherError'
  constructor(
    readonly words: string,
    readonly it: string,
  ) {
    super(words)
  }
}

const contextOf = (tools: Pick<CommandTools, 'context'>) => stockContextOf({ factoryContext: tools.context, withClient: () => Promise.reject(new Error('inside a command')) })

async function factsFor(tools: CommandTools, stock: IssueStock): Promise<{ facts: KeyFacts; mine: (reservation: HeldReservation) => boolean }> {
  const context = contextOf(tools)
  const key = { siteId: stock.workOrder.siteId, itemId: stock.itemId, itemColourId: stock.itemColourId }
  await lockReservations(tools.tx, context.tenantId, [key])
  const facts = await readKeyFacts(tools.tx, key, { withOrders: context.audience !== 'floor' })
  const lines = facts.rows.some((row) => row.salesOrderLineId) ? await orderLinesOf(tools.tx, stock.workOrder.id) : new Set<string>()
  const mine = (reservation: HeldReservation) => reservation.workOrderId === stock.workOrder.id || (reservation.salesOrderLineId !== null && lines.has(reservation.salesOrderLineId))
  return { facts, mine }
}

/** Writes the changes (issued more, or given back) on the reservations, with their audit rows. */
async function apply(tools: CommandTools, facts: KeyFacts, changes: readonly ReservationChange[], why: { readonly action: string; readonly moveIds: readonly string[] }): Promise<void> {
  const byId = new Map<string, ReservationRow>(facts.rows.map((row) => [row.id, row]))
  for (const change of changes) {
    const row = byId.get(change.id)!
    const updated = await tools.tx.reservation.update({
      where: { id: row.id },
      data: { issuedQuantity: change.issuedQuantity, ...(change.issued ? { status: 'ISSUED', issuedAt: tools.now } : {}), version: { increment: 1 } },
      select: RESERVATION_COLUMNS,
    })
    tools.audit({
      action: why.action,
      recordType: 'Reservation',
      recordId: row.id,
      companyId: row.companyId,
      siteId: row.siteId,
      before: { status: row.status, issuedQuantity: row.issuedQuantity.toFixed(4) },
      after: { status: updated.status, issuedQuantity: updated.issuedQuantity.toFixed(4), moveIds: why.moveIds },
    })
  }
}

/**
 * Before an issue's moves: the reserve lock, and a ReservedForOtherError when the stock is held for another demand. Returns
 * what counts the issue against the work order's own reservations once its moves are posted.
 */
// owr-ov-f (BLOCKS F22, F23): `takesHeld` — the issue passes a lot in quarantine or blocked, or a quality hold, with a reason: it
// takes its own lot's (hide's) held stock, which no other demand's reservation stands on (reservations/rules issueConflict).
// owr-ov-ffloor (BLOCKS F30): `yields` — the issue's person may take stock another demand holds, with a reason
// (RESERVED_FOR_OTHER, inventory.reserve.override): instead of the refusal, `taken` says what it takes from whom, and its
// `apply` lowers or releases those reservations once the override was passed (factory-domain reservations/yield.ts).
export interface TakenFromOthers {
  /** The refusal's words: the stock is held for another demand. */
  readonly words: string
  /** The same in Italian. */
  readonly it: string
  /** Lowers or releases the other demands' reservations with the reason (after passChecks: the database reads the code). */
  apply(reason: string, moveIds: readonly string[]): Promise<void>
}

export async function reservedForIssue(
  tools: CommandTools,
  stock: IssueStock,
  baseQuantity: string,
  options: { readonly takesHeld?: boolean; readonly yields?: boolean } = {},
): Promise<{ consume(moveIds: readonly string[], issued: string): Promise<void>; readonly taken: TakenFromOthers | null }> {
  const { facts, mine } = await factsFor(tools, stock)
  const words = {
    label: stock.label,
    baseUom: stock.baseUom,
    lotCode: stock.lot?.code ?? null,
    hideCode: stock.hide?.code ?? null,
    holderOf: (reservation: HeldReservation) => demandWords(facts.rows.find((row) => row.id === reservation.id)!, facts.demands),
  }
  const issued = { lotId: stock.lot?.id ?? null, hideId: stock.hide?.id ?? null, baseQuantity }
  const conflict = issueConflict(facts.stock, facts.reservations, mine, issued, words, options)
  let taken: TakenFromOthers | null = null
  if (conflict) {
    const plan = options.yields ? yieldToIssue(facts.stock, facts.reservations, mine, issued, options) : null
    const it = issueConflict(facts.stock, facts.reservations, mine, issued, { ...words, holderOf: (reservation) => demandIt(words.holderOf(reservation)) }, { ...options, locale: 'it' }) ?? conflict
    if (!plan || plan.length === 0) throw new ReservedForOtherError(conflict, it)
    taken = { words: conflict, it, apply: (reason, moveIds) => yieldReservations(tools, facts, plan, reason, moveIds) }
  }
  return {
    taken,
    async consume(moveIds, issued) {
      const own = facts.reservations.filter(mine)
      if (own.length === 0 || !decimalOf(issued).greaterThan(0)) return
      const changes = consumption(own, { lotId: stock.lot?.id ?? null, hideId: stock.hide?.id ?? null, baseQuantity: issued })
      await apply(tools, facts, changes, { action: 'inventory.reservationIssued', moveIds })
    },
  }
}

/**
 * owr-ov-ffloor (BLOCKS F30): the other demands' reservations an issue took stock from, lowered (never below what was issued) or
 * released — by the issue's person, with the override's reason, each with its audit row — and `inventory.reservations_released`
 * once, so the other work order's pick list follows (its PICK task stays while anything of it is ACTIVE).
 */
async function yieldReservations(tools: CommandTools, facts: KeyFacts, plan: readonly YieldChange[], reason: string, moveIds: readonly string[]): Promise<void> {
  const context = contextOf(tools)
  const byId = new Map<string, ReservationRow>(facts.rows.map((row) => [row.id, row]))
  const rows: ReservationRow[] = []
  for (const change of plan) {
    const row = byId.get(change.id)!
    const changed = await tools.tx.reservation.updateMany({
      where: { id: row.id, status: 'ACTIVE', version: row.version },
      data: change.release
        ? { status: 'RELEASED', releasedAt: tools.now, releasedById: context.actorId, releaseReason: reason, version: { increment: 1 }, updatedAt: tools.now }
        : { quantity: change.quantity, version: { increment: 1 }, updatedAt: tools.now },
    })
    if (changed.count !== 1) throw new ReservedForOtherError('A reservation of this stock changed meanwhile: scan it again.', 'Una riserva su questa merce è cambiata nel frattempo: leggi di nuovo il codice.')
    tools.audit({
      action: change.release ? 'inventory.releaseReservation' : 'inventory.reservationLowered',
      recordType: 'Reservation',
      recordId: row.id,
      companyId: row.companyId,
      siteId: row.siteId,
      before: { status: row.status, quantity: quantityText(row.quantity), issuedQuantity: row.issuedQuantity.toFixed(4) },
      after: { status: change.release ? 'RELEASED' : 'ACTIVE', quantity: change.quantity, freed: change.freed, takenBy: moveIds },
      reason,
    })
    rows.push(row)
  }
  const sites = [...new Set(rows.map((row) => row.siteId))]
  const companies = [...new Set(rows.map((row) => row.companyId))]
  tools.emit({
    type: 'inventory.reservations_released',
    subject: rows[0]!.id,
    companyId: companies.length === 1 ? companies[0]! : null,
    siteId: sites.length === 1 ? sites[0]! : null,
    payload: {
      reservationIds: rows.map((row) => row.id),
      workOrderIds: [...new Set(rows.flatMap((row) => (row.workOrderId ? [row.workOrderId] : [])))],
      salesOrderLineIds: [...new Set(rows.flatMap((row) => (row.salesOrderLineId ? [row.salesOrderLineId] : [])))],
      itemIds: [...new Set(rows.map((row) => row.itemId))],
      hideIds: [...new Set(rows.flatMap((row) => (row.hideId ? [row.hideId] : [])))],
    },
  })
}

/** The undo or reversal of an issue: what it took goes back to the work order's ACTIVE reservations (before its moves). */
export async function giveBackIssue(tools: CommandTools, stock: IssueStock, reversed: string, moveIds: readonly string[]): Promise<void> {
  const { facts, mine } = await factsFor(tools, stock)
  const own = facts.reservations.filter(mine)
  if (own.length === 0) return
  if (stock.hide) {
    // The hide's own HIDE reservation took the whole issue (and is ISSUED, final): nothing else gave anything to it.
    const lines = await orderLinesOf(tools.tx, stock.workOrder.id)
    const hideOwn = await tools.tx.reservation.findMany({ where: { hideId: stock.hide.id, kind: 'HIDE', status: 'ISSUED' }, select: { workOrderId: true, salesOrderLineId: true } })
    if (hideOwn.some((row) => row.workOrderId === stock.workOrder.id || (row.salesOrderLineId !== null && lines.has(row.salesOrderLineId)))) return
  }
  const changes = giveBack(own, { lotId: stock.lot?.id ?? null, hideId: stock.hide?.id ?? null, baseQuantity: reversed })
  await apply(tools, facts, changes, { action: 'inventory.reservationGivenBack', moveIds })
}
