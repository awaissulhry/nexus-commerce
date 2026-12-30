import type { LocationKind, Uom } from '@nexus/factory-db'
import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { issueDecision, PICKED_REASONS, returnDecision, reversalRefusal, undoRefusal, type HideState, type Refusal } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText, reversalOf } from '@nexus/factory-domain/inventory/ledger/moves'
import { blockHolds } from '@nexus/factory-domain/inventory/locations-depth/blocks'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { INVENTORY_ISSUE, INVENTORY_ISSUE_OVER, INVENTORY_REVERSE } from '@nexus/factory-domain/inventory/permissions'
// owr-ov-f: the override kit on the office issue (BLOCKS F22, F23, F26, F27, F33).
import { type CheckResult, type OverrideInput, inBoth } from '@nexus/factory-domain/core/overrides'
import { heldByQuality, LOT_BLOCKED, LOT_QUARANTINE, QUALITY_HOLD, RESERVED_FOR_OTHER } from '@nexus/factory-domain/inventory/issue/overrides'
import { INVENTORY_ISSUE_OVERRIDE, INVENTORY_RESERVE_OVERRIDE, INVENTORY_SUBSTITUTION_OVERRIDE, QUALITY_LOTS_OVERRIDE } from '@nexus/factory-domain/inventory/overrides/permissions'
// owr-ov-ffloor (BLOCKS F29): the shade rule passed on the floor's sheet.
import { INVENTORY_SHADE_OVERRIDE } from '@nexus/factory-domain/inventory/reservations/permissions'
import { QUALITY_HOLDS_RELEASE } from '@nexus/factory-domain/quality/holds/permissions'
import { AWAY_PLACES } from '@nexus/factory-domain/inventory/stock-now/rows'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { mayAt, postedBy, stockContextOf, type StockContext } from '../ledger/access'
import { InsufficientStockError, LEDGER_SELECT, postMoves, type LedgerRow, type MoveDraft, type PostedMove } from '../ledger/post-moves'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { latestMoveOf, mayPick, PickRefusedError, pickingWorkOrder, readGroup } from './picking'
import { giveBackIssue, reservedForIssue, ReservedForOtherError } from '../reservations/consume'
import { otherCustomersLotIds } from '../trace/wall' // FR-1g
import { givenBy, reopenGiven, settleGiven } from '../substitutions/give-back'
import { otherWorkFor } from '../reservations/store'
import type { OtherWorkStock } from '@nexus/factory-domain/inventory/reservations/rules'
import { issueHoldOf } from '../../quality/holds/checks'
import { heldByQualityHolds, placesWithoutLot } from '../../quality/holds/stock'
// B-W2b-100: one shade lot per order (SCM-206) and remnant stock (SCM-254).
import { asksOneShadePerOrder, shadeRefusal } from '@nexus/factory-domain/inventory/reservations/shade'
import { heldShades, shadeFactsOf, shadeOverrideOf, shadeRuleFor } from '../reservations/shade'
// B-W2b-219: the site's smallest remnant (ProductionSettings).
import { remnantSizeRefusalAt } from '../remnants/size'
// B-W2b-289 (SCM-179): the site's default issue place (taken from first) and return place (when none is named).
import { defaultPlaceFor } from '../locations-depth/defaults'
import { blockToday, dayOf, type PlaceClock } from '../locations-depth/places'
import { assertRemnantMoveReversible, remnantsOnClose, remnantsOnIssue, remnantsOnIssueReversed, remnantsOnMoveReversed, remnantsOnWholeReturn, tagRemnantInCommand } from '../remnants/lifecycle'
import {
  itemUnitsOf,
  lockHideCuts,
  lockWorkOrderIssues,
  readAtWorkOrder,
  shortAtWork,
  readCuts,
  readHides,
  readItems,
  readLocations,
  readLots,
  readPickHeader,
  readSiteStock,
  HIDE_COLUMNS,
  LOT_COLUMNS,
  type HideRow,
  type ItemRow,
  type LotRow,
  type PickHeader,
} from './store'

/**
 * Issue to the work order, return to stock, undo and reversal (B-W1-39; SCM-215, SCM-194, SCM-216; PLAN §4.7 stage
 * 11a-issue; A2 SCR-093). Each is ONE command() whose moves go through the ledger's one writer (postMoves, inside the
 * command), in this lock order: the work order's issue lock (store.ts) → a hide's cut lock (returns and reversals of a
 * hide: what was cut of it stays covered) → the stock locks (postMoves, sorted). The rules are factory-domain
 * inventory/issue/rules; a refusal is a 409 with its code (`refusal/<CODE>`).
 *
 *   issue      office and floor (inventory.issue; the floor at its own site, with an Idempotency-Key): a scanned hide
 *              whole, or a lot or untracked material by quantity (default: what the work order still needs); an
 *              over-issue only with a reason and inventory.issue.over (the office). A hide two tablets scan at once is
 *              issued once: the stock lock lets one through, the other is told it is already issued.
 *   return     office and floor: the unused part, measured, to a location of the site; a hide that left part of itself
 *              becomes a REMNANT. B-W2b-100 (SCM-254): that part comes back as a REMNANT move (RETURN's twin) with a tag of
 *              its own (RM-…, ../remnants/lifecycle.ts), refused in words below the minimum remnant; a hide back whole is
 *              a RETURN (a tagged remnant keeps its tag).
 *   undo       office and floor: the poster's own last issue, before its next stock action.
 *   reversal   office (inventory.reverse, with the reason): any issue or return of a work order.
 *
 * owr-ov-f (design/finish-audit-2026-12-03 BLOCKS F22, F23, F26, F27, F33; the override kit): on the office's issue route a stop
 * its person may pass is a warning — 409 `override/<CODE>` without `override`, the issue with it (its reason on the audit row,
 * the database's triggers reading the same codes): a lot in plain quarantine or blocked (LOT_QUARANTINE / LOT_BLOCKED,
 * quality.lots.override; never REJECTED, chromium VI not passed, a PPE part), an open quality hold (QUALITY_HOLD,
 * quality.holds.release; the hold stays open), a COMPLETED work order (LATE_ISSUE, inventory.issue.override), material the work
 * order does not plan or another colour of it (NOT_IN_WORK_ORDER / OTHER_COLOUR, inventory.substitution.override: the whole
 * quantity beyond the plan, the override's reason its over-issue reason), a blocked place (LOCATION_BLOCKED,
 * inventory.counts.manage; postMoves). The floor, and anyone without the right, are refused as before (`refusal/<CODE>`).
 *
 * B-W2b-100 (SCM-206): with the site's shade rule ORDER (the default), a hide of another shade lot than the work order holds
 * or has reserved, or of the out-of-shade group, is refused (`refusal/SHADE_LOT` | `OUT_OF_SHADE`) unless the office gives
 * `shadeOverrideReason` with inventory.shade.override. A tagged remnant issued is ISSUED, and its undo gives it back.
 *
 * Every write records its moves' audit rows (postMoves) and one row on the work order, and emits `inventory.issued`,
 * `inventory.returned` or `inventory.pick_reversed`. The first issue to a RELEASED work order says so in its event, and
 * the worker's `inventory.startWorkOrderOnIssue` handler moves it to IN_PROGRESS as the system (the floor role cannot
 * update a work order; ownership/production.json).
 */

/** The stock a request names: a scanned code, or the ids. */
export interface StockRef {
  /** A scanned tag: a hide's code, else a lot's, else an item's. */
  readonly code?: string | undefined
  readonly hideId?: string | undefined
  readonly lotId?: string | undefined
  readonly itemId?: string | undefined
  readonly itemColourId?: string | null | undefined
}

interface Resolved {
  readonly item: ItemRow
  readonly itemColourId: string | null
  readonly lot: LotRow | null
  readonly hide: HideRow | null
}

function refused(refusal: Refusal): never {
  throw new PickRefusedError(refusal)
}
/** The caller's context inside a command (postMoves' way). */
const contextOf = (tools: Pick<CommandTools, 'context'>): StockContext =>
  stockContextOf({ factoryContext: tools.context, withClient: () => Promise.reject(new Error('inside a command')) })
const dec = (value: { toString(): string }): Decimal => new Dec(value.toString())
const labelOf = (item: ItemRow, colour: { code: string } | undefined) => `${item.code}${colour ? ` ${colour.code}` : ''}`
const keyFor = (name: string, key: string | undefined) => `${name}:${key ?? `g-${newId()}`}`

/** B-W2b-289 (SCM-179): the site's default place of a purpose for this material's kind, or null. */
async function defaultFor(tx: CommandTx, siteId: string, itemId: string, purpose: 'ISSUE' | 'RETURN'): Promise<string | null> {
  const item = await tx.item.findUnique({ where: { id: itemId }, select: { kind: true } })
  return item ? ((await defaultPlaceFor(tx, { siteId, purpose, itemKinds: [item.kind] }))?.id ?? null) : null
}
const defaultIssuePlace = (tx: CommandTx, siteId: string, itemId: string) => defaultFor(tx, siteId, itemId, 'ISSUE')

/** The stock a request names, at the work order's site (another site's stock is not found). */
async function resolveStock(tx: CommandTx, workOrder: PickHeader, ref: StockRef & Quantity & { readonly fromLocationId?: string | undefined; readonly ours?: boolean | undefined }, path: string, from: 'SHELF' | 'WORK'): Promise<Resolved> {
  const notFound = () => new ValidationError('This is not stock of the work order\'s site.', [{ path, ...inWords('Not a hide, lot or material of this site.', 'Non è una pelle, un lotto o un materiale di questo stabilimento.') }], 'Questa merce non è dello stabilimento dell’ordine di lavoro.')
  const named = [ref.code, ref.hideId, ref.lotId, ref.itemId].filter((value) => value !== undefined).length
  if (named !== 1) throw new ValidationError('Name the stock once: a scanned code, a hide, a lot or a material.', [{ path, ...inWords('Exactly one of code, hideId, lotId, itemId.', 'Uno solo fra codice, pelle, lotto e materiale.') }], 'Indica la merce una volta sola: un codice scansionato, una pelle, un lotto o un materiale.')
  let hide: HideRow | null = null
  let lot: LotRow | null = null
  let itemId: string | null = ref.itemId ?? null
  const code = ref.code?.trim()
  if (code) {
    hide = await tx.hide.findFirst({ where: { code }, select: HIDE_COLUMNS })
    // B-W2b-100 (SCM-254): a remnant's own tag (RM-…) names its hide: issued like the hide's tag.
    if (!hide) {
      const remnant = await tx.remnant.findFirst({ where: { code: code.toUpperCase() }, select: { hideId: true } })
      if (remnant) hide = (await readHides(tx, [remnant.hideId])).get(remnant.hideId) ?? null
    }
    if (!hide) lot = await tx.lot.findFirst({ where: { code }, select: LOT_COLUMNS })
    if (!hide && !lot) itemId = (await tx.item.findFirst({ where: { code }, select: { id: true } }))?.id ?? null
    if (!hide && !lot && !itemId) throw notFound()
  } else if (ref.hideId) {
    hide = isUuid(ref.hideId) ? ((await readHides(tx, [ref.hideId])).get(ref.hideId) ?? null) : null
    if (!hide) throw notFound()
  } else if (ref.lotId) {
    lot = isUuid(ref.lotId) ? ((await readLots(tx, [ref.lotId])).get(ref.lotId) ?? null) : null
    if (!lot) throw notFound()
  }
  if (hide) lot = (await readLots(tx, [hide.lotId])).get(hide.lotId) ?? null
  if ((hide && hide.siteId !== workOrder.siteId) || (lot && lot.siteId !== workOrder.siteId)) throw notFound()
  // FR-1g (the brand wall): another customer's own lot (Lot.ownerPartyId), or a hide of it, is no stock of this work order (the
  // database's own rule, StockMove_customer_owned): not found, as another site's — never named, never a database refusal.
  if (lot && (await otherCustomersLotIds(tx, workOrder, [lot.id])).size > 0) throw notFound()
  const id = hide?.itemId ?? lot?.itemId ?? itemId
  const item = id && isUuid(id) ? (await readItems(tx, [id])).get(id) : undefined
  if (!item) throw notFound()
  if (!lot && item.tracking !== 'NONE') {
    throw new ValidationError(`${item.code} is tracked by ${item.tracking}: scan its ${item.tracking === 'HIDE' ? 'hide' : 'lot'}.`, [{ path, ...inWords(`Name the ${item.tracking === 'HIDE' ? 'hide' : 'lot'}.`, `Indica ${item.tracking === 'HIDE' ? 'la pelle' : 'il lotto'}.`) }], `${item.code} si segue ${item.tracking === 'HIDE' ? 'pelle per pelle: scansiona la pelle' : 'per lotto: scansiona il lotto'}.`)
  }
  if (lot && !hide && item.tracking === 'HIDE') {
    throw new ValidationError(`${item.code} is issued hide by hide: scan a hide of lot ${lot.code}.`, [{ path, ...inWords('Name the hide.', 'Indica la pelle.') }], `${item.code} si preleva pelle per pelle: scansiona una pelle del lotto ${lot.code}.`)
  }
  let itemColourId: string | null
  if (lot) itemColourId = lot.itemColourId
  else if (ref.itemColourId !== undefined) itemColourId = ref.itemColourId
  else {
    // An untracked material named without its colour: the one colour the work order plans of it, if only one.
    const planned = await tx.workOrderMaterial.groupBy({ by: ['itemColourId'], where: { workOrderId: workOrder.id, itemId: item.id } })
    itemColourId = planned.length === 1 ? planned[0]!.itemColourId : null
  }
  if (!lot && !ref.ours) lot = await theirLot(tx, workOrder, item.id, itemColourId, from, { quantity: quantityOf(item, ref, path)?.baseQuantity ?? null, placeId: ref.fromLocationId ?? null })
  return { item, itemColourId, lot, hide }
}

/**
 * A thing kept without lots, named without one: what the work's own customer gave of it is a lot of theirs, and it goes first, the oldest, when
 * it can be given now: it lies at the place that was named (or anywhere in the house), open, not on hold, and there is enough of it for all
 * that was asked. Else it is ours (null: no lot), and theirs waits for a hand that names it: a few of theirs somewhere never stop ours. Only
 * where nothing of ours is, theirs is meant, however few. To bring something back, the same is asked of what the work holds.
 */
async function theirLot(tx: CommandTx, workOrder: PickHeader, itemId: string, itemColourId: string | null, from: 'SHELF' | 'WORK', asked: { readonly quantity: string | null; readonly placeId: string | null }): Promise<LotRow | null> {
  if (!workOrder.partyId) return null
  const theirs = await tx.lot.findMany({ where: { siteId: workOrder.siteId, itemId, itemColourId, ownerPartyId: workOrder.partyId, qualityStatus: 'RELEASED' }, select: LOT_COLUMNS, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] })
  if (theirs.length === 0) return null
  const parts =
    from === 'SHELF'
      ? (await givableNow(tx, workOrder.siteId, itemId, itemColourId)).filter((part) => asked.placeId === null || part.locationId === asked.placeId).map((part) => ({ lotId: part.lotId, quantity: part.onHand }))
      : (await readAtWorkOrder(tx, workOrder.siteId, workOrder.id, { itemId, itemColourId })).map((row) => ({ lotId: row.lotId, quantity: new Dec(row.quantity) }))
  const of = (lotId: string | null): Decimal => parts.filter((part) => part.lotId === lotId).reduce<Decimal>((sum, part) => sum.plus(part.quantity), ZERO)
  const wanted = asked.quantity === null ? await stillNeeded(tx, workOrder, itemId, itemColourId) : new Dec(asked.quantity)
  return theirs.find((lot) => of(lot.id).gt(0) && of(lot.id).gte(wanted)) ?? (of(null).gt(0) ? null : (theirs.find((lot) => of(lot.id).gt(0)) ?? null))
}

/** What of a thing a hand can give now: in the house, at an open place, not on hold. */
async function givableNow(tx: CommandTx, siteId: string, itemId: string, itemColourId: string | null) {
  const parts = await readSiteStock(tx, siteId, { itemIds: [itemId], itemColourId })
  const places = await readLocations(tx, parts.map((part) => part.locationId))
  const [closed, outside] = [closedOf([...places.values()]), await outsideOf(tx, [...places.keys()])]
  const quality = await heldByQualityHolds(tx, { lotIds: parts.map((part) => part.lotId), hideIds: parts.map((part) => part.hideId), placeIds: placesWithoutLot(parts) })
  return parts.filter((part) => !closed.has(part.locationId) && !outside.has(part.locationId) && !quality.holds(part))
}

/** Which of these places are closed now. */
const closedOf = (places: readonly (PlaceClock & { readonly id: string; readonly blockedAt: Date | null; readonly blockReason: Parameters<typeof blockHolds>[0]['blockReason']; readonly blockedUntil: Date | null })[]): Set<string> =>
  new Set(places.filter((place) => blockHolds({ blockedAt: place.blockedAt, blockReason: place.blockReason, blockNote: null, blockedUntil: dayOf(place.blockedUntil) }, blockToday(place))).map((place) => place.id))

/** Which of these places are outside the house: at a workshop, a customer, in a van. */
const outsideOf = async (tx: CommandTx, locationIds: readonly string[]): Promise<Set<string>> =>
  new Set(locationIds.length === 0 ? [] : (await tx.location.findMany({ where: { id: { in: [...locationIds] }, kind: { in: [...AWAY_PLACES] as LocationKind[] } }, select: { id: true } })).map((place) => place.id))

/** What the work order's list of materials still asks of a thing. */
async function stillNeeded(tx: CommandTx, workOrder: PickHeader, itemId: string, itemColourId: string | null): Promise<Decimal> {
  const planned = await tx.workOrderMaterial.aggregate({ where: { workOrderId: workOrder.id, itemId, itemColourId }, _sum: { baseQuantity: true } })
  const given = (await readAtWorkOrder(tx, workOrder.siteId, workOrder.id, { itemId, itemColourId })).reduce<Decimal>((sum, row) => sum.plus(row.quantity), ZERO)
  return Dec.max(ZERO, dec(planned._sum.baseQuantity ?? ZERO).minus(given))
}

/** The work order, read and locked for issuing (another site's, or one the caller may not reach: not found). */
async function lockedWorkOrder(tools: CommandTools, workOrderId: string): Promise<PickHeader> {
  const context = contextOf(tools)
  await lockWorkOrderIssues(tools.tx, context.tenantId, workOrderId)
  const workOrder = await readPickHeader(tools.tx, workOrderId)
  if (!workOrder) throw new NotFoundError('Work order not found.')
  return workOrder
}

interface Quantity {
  readonly quantity?: string | undefined
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
}

const quantityOf = (item: ItemRow, body: Quantity, path: string) => {
  if (body.quantity === undefined) return null
  const uom = body.uom ?? item.baseUom
  const base = baseQuantityOf({ quantity: body.quantity, uom, baseQuantity: body.baseQuantity ?? null }, itemUnitsOf(item))
  if (base.problem) throw new ValidationError(base.problem.message, [{ path: `${path}/${base.problem.path}`, message: base.problem.message }])
  return { quantity: body.quantity, uom, baseQuantity: base.baseQuantity }
}

const sumOf = (rows: readonly { baseQuantity: string }[]): string => quantityText(rows.reduce((sum, row) => sum.plus(new Dec(row.baseQuantity)), ZERO))

// ---- issue ----------------------------------------------------------------------------------------------------------------

export interface IssueInput extends StockRef {
  /** A lot or untracked material: how much (default what the work order still needs). Never for a hide (whole). */
  readonly quantity?: string | undefined
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
  /** Take it from this location only (default: wherever the site holds it, by location code). */
  readonly fromLocationId?: string | undefined
  /** A thing kept without lots, named without one: the caller means ours, and never what a customer gave of it (no route offers it). */
  readonly ours?: boolean | undefined
  /** An over-issue (the office, inventory.issue.over): why. */
  readonly overIssueReason?: string | undefined
  /** B-W2b-100: a hide of another shade lot issued anyway (the office, inventory.shade.override): why. */
  readonly shadeOverrideReason?: string | undefined
  /** When it happened, by the device's clock (a floor scan sent later). Default now. */
  readonly occurredAt?: string | undefined
  /** B-W2a-F8: the reason an issue dated inside a SOFT-locked month is posted anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
  /** owr-ov-f: "Do it anyway…" — the warnings passed and why (the office's issue route; the kit's `override`). */
  readonly override?: OverrideInput | undefined
}

export interface IssueResult {
  readonly issue: {
    readonly id: string
    readonly workOrderId: string
    readonly number: string
    readonly itemId: string
    readonly itemColourId: string | null
    readonly lotId: string | null
    readonly hideId: string | null
    readonly baseQuantity: string
    readonly overIssue: boolean
    readonly startsWorkOrder: boolean
    readonly moves: PostedMove[]
  }
  readonly line: { readonly planned: string; readonly issued: string; readonly toIssue: string }
}

/**
 * Issues stock to a work order INSIDE the caller's command (this module's route, and cutting's scan of a hide not yet
 * issued, B-W1-40): the work order's issue lock, the rules, postMoves, the audit row on the work order and the event.
 * `key` is the command's (its moves' keys are `<key>:<n>`).
 */
export async function issueInCommand(
  tools: CommandTools,
  workOrderId: string,
  body: IssueInput,
  key: string,
  path = 'body',
  // B-W2b-100: the cutting table checks the shade itself (a warning a lead may pass: B-W2b-103), so its scan skips it here.
  // B-W2b-298: `plannedAs` = what a substitute's substitution allows (base unit, with what the work order held of it before):
  // an approved substitute (modules/inventory/substitutions) is issued against it, not against the work order's plan.
  // fix-pr-3: `permission` = the right the calling command acts under (the cutting table issues with production.cut, as its
  // command checked it); inventory.issue unless named.
  // owr-ov-f: `overrides` = the caller's route offers "Do it anyway…" (the office's issue route): the stops its person may pass
  // are warnings, passed with body.override; left out, every stop is a refusal as before.
  // `used` = it is used already (who cut it says how much): more than the plan is what happened, kept with these words, and asks no right.
  options: { readonly shade?: boolean; readonly plannedAs?: string; readonly permission?: Permission; readonly overrides?: boolean; readonly used?: string } = {},
): Promise<IssueResult> {
  const context = contextOf(tools)
  const workOrder = await lockedWorkOrder(tools, workOrderId)
  // B-PR-10: every issue checks the work order's site AND customer (a roll issued to another customer's work order was not
  // checked by its caller): another customer's is not found, as an unknown one. fix-pr-3: under the calling command's own right
  // (the wall is the customer; a cutter's issue at its table never asked for inventory.issue).
  if (!mayPick(contextOf(tools), options.permission ?? INVENTORY_ISSUE, workOrder)) throw new NotFoundError('Work order not found.')
  const { tx } = tools
  const reason = body.overIssueReason?.trim() || null
  if (reason && !mayOverIssue(context, workOrder)) throw new ForbiddenError("An over-issue is the office's, with the right to issue more than a work order needs.", 'Un prelievo in più lo fa l’ufficio, con il diritto di prelevare più di quanto serve a un ordine di lavoro.')
  const stock = await resolveStock(tx, workOrder, body, path, 'SHELF')
  const { item, itemColourId, lot, hide } = stock
  // owr-ov-f: what this person may pass with a reason (the issue route, each with its right), as warnings. owr-ov-ffloor: the
  // floor too, on its sheet (FloorDoItAnyway) — the person doing the act holding the right (the team leader's narrow pass rights).
  const offers = options.overrides === true && (context.audience === 'office' || context.audience === 'floor')
  // owr-ov-ffloor (BLOCKS F28, F29, F30): on the floor only — the office keeps its own over-issue and shade reasons, and its
  // release of a reservation (Warehouse › Reservations).
  const onFloor = context.audience === 'floor'
  const scope = { companyId: workOrder.companyId, siteId: workOrder.siteId }
  // FR-1f (review R1; the brand wall): a refusal over stock other work holds names its holder only to a person who reaches every
  // customer at the site with this right; a person limited to some customers (who issues to their own customer's work order,
  // mayPick above) reads neutral words in their language, with the refusal's code kept.
  const otherWork = () => otherWorkFor(tx, context, options.permission ?? INVENTORY_ISSUE, scope)
  const mayPass = (permission: Permission): boolean => offers && can(actorOf(context), permission, scope)
  const checks: CheckResult[] = []
  // W2a B-W2a-26 hook (modules/quality/holds/checks.ts): a lot, hide or work order on hold is refused with the hold's
  // reason before the database's StockMove_awaits_quality_hold would. owr-ov-f (F23): a quality hold passed with a reason.
  const held = await issueHoldOf(tx, tools.context, { lotId: lot?.id ?? null, hideId: hide?.id ?? null, workOrderId: workOrder.id })
  if (held) {
    if (!(held.passable && mayPass(QUALITY_HOLDS_RELEASE))) refused({ code: 'QUALITY_HOLD', message: held.words })
    checks.push({ code: QUALITY_HOLD, ...inBoth(held.words, held.it), overridable: true })
  }
  const holdFacts = workOrder.status === 'ON_HOLD' ? await tx.workOrder.findUnique({ where: { id: workOrder.id }, select: { holdRecordType: true, heldFromStatus: true } }) : null
  if (hide && body.quantity !== undefined) throw new ValidationError('A hide is issued whole, with what it measures.', [{ path: `${path}/quantity`, ...inWords('Leave it out for a hide.', 'Per una pelle non scrivere la quantità.') }], 'Una pelle si preleva intera, con la sua misura.')
  const requested = quantityOf(item, body, path)

  const planned = await tx.workOrderMaterial.groupBy({ by: ['itemColourId'], where: { workOrderId: workOrder.id, itemId: item.id }, _sum: { baseQuantity: true } })
  const plannedLine = planned.find((row) => row.itemColourId === itemColourId)
  // B-W2b-298: a substitute's line is what its substitution allows.
  const plannedFor = options.plannedAs !== undefined ? new Dec(options.plannedAs) : plannedLine ? dec(plannedLine._sum.baseQuantity ?? ZERO) : null
  const issuedNow = (await readAtWorkOrder(tx, workOrder.siteId, workOrder.id, { itemId: item.id, itemColourId })).reduce((sum, row) => sum.plus(new Dec(row.quantity)), ZERO)
  const lying = (await readSiteStock(tx, workOrder.siteId, { itemIds: [item.id], itemColourId, lotId: lot?.id ?? null, hideId: hide?.id ?? null })).filter(
    // A hide is issued whole, from wherever it lies; a quantity from the location asked, when one is.
    (balance) => hide !== null || !body.fromLocationId || balance.locationId === body.fromLocationId,
  )
  // What lies without a lot at a hold place is on hold: it is no stock of any work order (the place asked by name: postMoves says so).
  const onHold = lot === null && !body.fromLocationId ? (await heldByQualityHolds(tx, { lotIds: [], hideIds: [], placeIds: placesWithoutLot(lying) })).places : new Set<string>()
  // Nor is what lies outside the house (at a workshop, a customer, in a van): no hand here takes it, so it is taken only from a place that is named.
  const outside = hide !== null || body.fromLocationId || lying.length === 0 ? new Set<string>() : await outsideOf(tx, lying.map((balance) => balance.locationId))
  const balances = lying.filter((balance) => !onHold.has(balance.locationId) && !outside.has(balance.locationId))
  const onHand = balances.reduce((sum, balance) => sum.plus(balance.onHand), ZERO)
  const colour = itemColourId ? await tx.itemColour.findUnique({ where: { id: itemColourId }, select: { code: true } }) : null
  const label = labelOf(item, colour ?? undefined)

  const decision = issueDecision({
    workOrder: { number: workOrder.number, status: workOrder.status, heldByQuality: holdFacts !== null && heldByQuality(holdFacts) },
    label,
    baseUom: item.baseUom,
    line: plannedFor ? { planned: plannedFor.toFixed(4), issued: issuedNow.toFixed(4) } : null,
    materialPlanned: plannedFor !== null || planned.length > 0,
    lot: lot ? { code: lot.code, qualityStatus: lot.qualityStatus, requiresCrViTest: lot.requiresCrViTest, crViStatus: lot.crViStatus } : null,
    hide: hide ? { code: hide.code, state: hide.state } : null,
    onHand: onHand.toFixed(4),
    requested: requested?.baseQuantity ?? null,
    overIssueReason: reason ?? options.used ?? null,
    ppe: item.isPpeComponent,
    passable: {
      lateIssue: mayPass(INVENTORY_ISSUE_OVERRIDE),
      qualityHold: mayPass(QUALITY_HOLDS_RELEASE),
      lotConcession: mayPass(QUALITY_LOTS_OVERRIDE),
      offPlan: mayPass(INVENTORY_SUBSTITUTION_OVERRIDE),
      overIssue: onFloor && mayPass(INVENTORY_ISSUE_OVER),
    },
  })
  if (!decision.ok) {
    if (decision.refusal.code === 'NOTHING_ON_HAND' && hide) throw await alreadyIssued(tx, hide, workOrder.id, otherWork)
    refused(decision.refusal)
  }
  checks.push(...decision.warnings)
  // Off the plan (F27), the override's reason is the over-issue's.
  const overReason = reason ?? options.used ?? (decision.overIssue ? body.override?.reason.trim() || null : null)
  // B-W2b-100 (SCM-206): one shade lot per order, checked against what the work order holds and has reserved of the leather.
  let shadeOverride: string | null = null
  if (hide && options.shade !== false) {
    const rule = await shadeRuleFor(tx, workOrder.siteId)
    if (asksOneShadePerOrder(rule)) {
      const held = await heldShades(tx, { siteId: workOrder.siteId, workOrderId: workOrder.id, salesOrderLineId: null, itemId: item.id, itemColourId })
      const fact = (await shadeFactsOf(tx, [hide.id])).get(hide.id)!
      const refusal = shadeRefusal(rule, `work order ${workOrder.number}`, held, fact)
      if (refusal) {
        shadeOverride = shadeOverrideOf(tools.context, { companyId: workOrder.companyId, siteId: workOrder.siteId }, body.shadeOverrideReason, `${path}/shadeOverrideReason`)
        // owr-ov-ffloor (BLOCKS F29): on the floor, a warning the team leader passes with a reason (inventory.shade.override).
        if (!shadeOverride && onFloor && mayPass(INVENTORY_SHADE_OVERRIDE)) {
          checks.push({ code: refusal.code, ...inBoth(refusal.message, refusal.it), overridable: true })
          shadeOverride = body.override?.reason.trim() || null
        } else if (!shadeOverride) refused(refusal)
      }
    }
  }

  // Where it is taken from: a hide from every location holding it (whole), a quantity location by location by code
  // (B-W2b-289: the site's default issue place for the material's kind first, when none is asked).
  const locations = await readLocations(tx, balances.map((balance) => balance.locationId))
  const preferred = hide === null && !body.fromLocationId && balances.length > 1 ? await defaultIssuePlace(tx, workOrder.siteId, item.id) : null
  // A closed place comes last: it is asked for only what the open ones do not hold (then the ledger says why).
  const closed = closedOf([...locations.values()])
  const sorted = [...balances].sort((a, b) =>
    closed.has(a.locationId) !== closed.has(b.locationId) ? (closed.has(a.locationId) ? 1 : -1) : a.locationId === preferred && b.locationId !== preferred ? -1 : b.locationId === preferred && a.locationId !== preferred ? 1 : (locations.get(a.locationId)?.code ?? '') < (locations.get(b.locationId)?.code ?? '') ? -1 : 1,
  )
  let left = new Dec(decision.baseQuantity)
  const takes: { locationId: string; baseQuantity: string }[] = []
  for (const balance of sorted) {
    if (left.lte(0)) break
    const take = Dec.min(left, balance.onHand)
    takes.push({ locationId: balance.locationId, baseQuantity: quantityText(take) })
    left = left.minus(take)
  }
  // B-W2a-11: stock another work order's (or order line's) reservation holds is refused in words; after the moves the
  // issue counts against this work order's own reservations (modules/inventory/reservations/consume.ts).
  const reserved = await reservedForIssue(
    tools,
    { workOrder, itemId: item.id, itemColourId, label, baseUom: item.baseUom, lot: lot ? { id: lot.id, code: lot.code } : null, hide: hide ? { id: hide.id, code: hide.code } : null },
    decision.baseQuantity,
    // owr-ov-f (F22, F23): passed under concession or a quality hold, it takes its own lot's held stock (passChecks follows in postMoves).
    // owr-ov-ffloor (F30): on the floor, stock another demand holds is taken with a reason (inventory.reserve.override).
    { takesHeld: checks.some((check) => check.code === LOT_QUARANTINE || check.code === LOT_BLOCKED || check.code === QUALITY_HOLD), yields: onFloor && mayPass(INVENTORY_RESERVE_OVERRIDE) },
  ).catch(async (error: unknown) => {
    if (error instanceof ReservedForOtherError) {
      // FR-1f (review R1): the words name the holding work order or order and the site's figures — neutral for a limited person.
      // (`taken` below is the floor's alone, and a floor device reaches every customer of its site.)
      const neutral = await otherWork()
      refused({ code: 'RESERVED_FOR_OTHER', message: neutral ? (hide ? neutral('HIDE', hide.code) : neutral('STOCK', lot ? `${label}, lot ${lot.code}` : label)) : error.words })
    }
    throw error
  })
  if (reserved.taken) checks.push({ code: RESERVED_FOR_OTHER, ...inBoth(reserved.taken.words, reserved.taken.it), overridable: true })
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt)! : undefined
  const asEntered = requested && takes.length === 1 && requested.uom !== item.baseUom
  const drafts: MoveDraft[] = takes.map((take) => ({
    siteId: workOrder.siteId,
    reason: 'ISSUE',
    itemId: item.id,
    itemColourId,
    lotId: lot?.id ?? null,
    hideId: hide?.id ?? null,
    fromLocationId: take.locationId,
    ...(asEntered ? { quantity: requested.quantity, uom: requested.uom, baseQuantity: requested.baseQuantity } : { quantity: take.baseQuantity, uom: item.baseUom }),
    workOrderId: workOrder.id,
    reference: workOrder.number,
    note: decision.overIssue ? `Over-issue: ${overReason}` : null,
    ...(occurredAt ? { occurredAt } : {}),
  }))
  let moves: PostedMove[]
  try {
    moves = await postMoves(tools, drafts, {
      key,
      issuePath: () => path,
      byHand: true,
      periodLockOverride: body.periodLockOverride,
      // owr-ov-f: this issue's warnings, passed with the ledger's own (a blocked place, a lot's concession) in one answer.
      ...(offers ? { override: body.override ?? null, checks } : {}),
    })
  } catch (error) {
    // Another tablet issued the same hide first (it held the stock lock): who-free words, not the balance (SCM-194).
    if (error instanceof InsufficientStockError && hide) throw await alreadyIssued(tx, hide, workOrder.id, otherWork)
    throw error
  }

  const baseQuantity = sumOf(moves)
  // owr-ov-ffloor (F30): passed (postMoves ran passChecks), the other demands' reservations give up what this issue took.
  if (reserved.taken) await reserved.taken.apply(body.override!.reason.trim(), moves.map((move) => move.id))
  await reserved.consume(moves.map((move) => move.id), baseQuantity)
  // B-W2b-100: the hide's tagged pieces in stock go with it.
  if (hide) await remnantsOnIssue(tools, hide.id, workOrder.id)
  const startsWorkOrder = workOrder.status === 'RELEASED'
  const issue = {
    id: moves[0]!.id,
    workOrderId: workOrder.id,
    number: workOrder.number,
    itemId: item.id,
    itemColourId,
    lotId: lot?.id ?? null,
    hideId: hide?.id ?? null,
    baseQuantity,
    overIssue: decision.overIssue,
    startsWorkOrder,
    moves,
  }
  tools.audit({
    action: 'inventory.issue',
    recordType: 'WorkOrder',
    recordId: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    after: { issueId: issue.id, moveIds: moves.map((move) => move.id), itemId: item.id, itemColourId, lotId: issue.lotId, hideId: issue.hideId, baseQuantity, overIssue: decision.overIssue, ...(shadeOverride ? { shadeOverride: true } : {}) },
    // The over-issue's reason and (B-W2b-100) the shade override's, both kept when both were given.
    ...(() => {
      const why = [decision.overIssue && overReason ? overReason : null, shadeOverride ? `Shade rule overridden: ${shadeOverride}` : null].filter((part): part is string => part !== null)
      return why.length > 0 ? { reason: why.join(' · ') } : {}
    })(),
  })
  tools.emit({
    type: 'inventory.issued',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: {
      workOrderId: workOrder.id,
      number: workOrder.number,
      issueId: issue.id,
      moveIds: moves.map((move) => move.id),
      itemId: item.id,
      itemColourId,
      lotId: issue.lotId,
      hideId: issue.hideId,
      baseQuantity,
      overIssue: decision.overIssue,
      startsWorkOrder,
      postedBy: postedBy(context).audience,
    },
  })
  const planned4 = plannedFor ?? ZERO
  const issuedAfter = issuedNow.plus(new Dec(baseQuantity))
  return { issue, line: { planned: quantityText(planned4), issued: quantityText(issuedAfter), toIssue: quantityText(Dec.max(ZERO, planned4.minus(issuedAfter))) } }
}

const mayOverIssue = (context: StockContext, workOrder: PickHeader): boolean =>
  context.audience === 'system' || (context.audience === 'office' && can(actorOf(context), INVENTORY_ISSUE_OVER, { companyId: workOrder.companyId, siteId: workOrder.siteId }))

/**
 * "Already issued to WO-… on …": the hide's last issue not reversed (its work order's number and time), else none on hand.
 * FR-1f (review R1; the brand wall): the work order it went to is named when it is this one, or to a person who reaches every
 * customer at the site (`otherWork` null); a person limited to some customers reads that it is issued to other work.
 */
async function alreadyIssued(tx: CommandTx, hide: HideRow, workOrderId: string, otherWork: () => Promise<((stock: OtherWorkStock, named: string | null) => string) | null>): Promise<PickRefusedError> {
  const issues = await tx.stockMove.findMany({ where: { hideId: hide.id, reason: 'ISSUE', reversalOfId: null }, orderBy: { id: 'desc' }, take: 5, select: { id: true, workOrderId: true, occurredAt: true } })
  const reversed = new Set((await tx.stockMove.findMany({ where: { reversalOfId: { in: issues.map((row) => row.id) } }, select: { reversalOfId: true } })).map((row) => row.reversalOfId))
  const last = issues.find((row) => !reversed.has(row.id))
  const workOrder = last?.workOrderId ? await tx.workOrder.findUnique({ where: { id: last.workOrderId }, select: { number: true } }) : null
  if (!last || !workOrder) return new PickRefusedError({ code: 'NOTHING_ON_HAND', ...inWords(`None of hide ${hide.code} is in stock at this site.`, `La pelle ${hide.code} non è in magazzino in questo stabilimento.`) })
  const neutral = last.workOrderId === workOrderId ? null : await otherWork()
  if (neutral) return new PickRefusedError({ code: 'ALREADY_ISSUED', message: neutral('ISSUED', hide.code) })
  const at = toUtcIso(last.occurredAt)
  return new PickRefusedError({ code: 'ALREADY_ISSUED', ...inWords(`Hide ${hide.code} is already issued to work order ${workOrder.number} (${at.slice(0, 10)} ${at.slice(11, 16)} UTC).`, `La pelle ${hide.code} è già stata prelevata per l’ordine di lavoro ${workOrder.number} (${at.slice(0, 10)} ${at.slice(11, 16)} UTC).`) })
}

export async function issue(caller: CommandCaller, workOrderId: string, body: IssueInput, idempotencyKey?: string): Promise<IssueResult> {
  const { context } = await pickingWorkOrder(caller, workOrderId)
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt)! : undefined
  const { result } = await command(
    caller,
    { name: 'inventory.issue', idempotencyKey, input: { workOrderId, ...body }, ...(context.audience === 'floor' && occurredAt ? { deviceTime: occurredAt } : {}) },
    // owr-ov-f: the issue route offers "Do it anyway…" to the office (issueInCommand checks the audience and each right).
    (tools) => issueInCommand(tools, workOrderId, body, keyFor('inventory.issue', idempotencyKey), 'body', { overrides: true }),
  )
  return result
}

// ---- return ---------------------------------------------------------------------------------------------------------------

export interface ReturnInput extends StockRef {
  /** Measured: a remnant's area, a roll's metres, in `uom` (default the item's base unit). */
  readonly quantity: string
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
  /** B-W2b-289 (SCM-179): left out, the site's default return place for the material's kind. */
  readonly toLocationId?: string | undefined
  readonly note?: string | null | undefined
  readonly occurredAt?: string | undefined
  /** B-W2a-F8: the reason a return dated inside a SOFT-locked month is posted anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

export async function returnStock(caller: CommandCaller, workOrderId: string, body: ReturnInput, idempotencyKey?: string) {
  const { context } = await pickingWorkOrder(caller, workOrderId)
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt)! : undefined
  const { result } = await command(
    caller,
    { name: 'inventory.return', idempotencyKey, input: { workOrderId, ...body }, ...(context.audience === 'floor' && occurredAt ? { deviceTime: occurredAt } : {}) },
    async (tools) => {
      const workOrder = await lockedWorkOrder(tools, workOrderId)
      const { tx } = tools
      const { item, itemColourId, lot, hide } = await resolveStock(tx, workOrder, body, 'body', 'WORK')
      const measured = quantityOf(item, body, 'body')!
      // B-W2b-289 (SCM-179): where it goes back to: the place named, else the site's default return place.
      const toLocationId = body.toLocationId ?? (await defaultFor(tx, workOrder.siteId, item.id, 'RETURN'))
      if (!toLocationId) throw new ValidationError('Name the place it goes back to: the site has no default return place for this material.', [{ path: 'body/toLocationId', ...inWords('Name the location.', 'Indica il posto.') }], 'Indica il posto dove torna: lo stabilimento non ha un posto fisso per i resi di questo materiale.')
      if (hide) await lockHideCuts(tx, context.tenantId, workOrder.siteId, hide.id)
      const at = (await readAtWorkOrder(tx, workOrder.siteId, workOrder.id, { itemId: item.id, itemColourId, lotId: lot?.id ?? null, hideId: hide?.id ?? null })).reduce((sum, row) => sum.plus(new Dec(row.quantity)), ZERO)
      const cut = hide ? ((await readCuts(tx, workOrder.siteId, workOrder.id, [hide.id])).get(hide.id) ?? '0') : '0'
      const colour = itemColourId ? await tx.itemColour.findUnique({ where: { id: itemColourId }, select: { code: true } }) : null
      const decision = returnDecision({
        workOrder: { number: workOrder.number },
        label: labelOf(item, colour ?? undefined),
        baseUom: item.baseUom,
        atWorkOrder: at.toFixed(4),
        cut,
        hide: hide ? { code: hide.code, state: hide.state } : null,
        baseQuantity: measured.baseQuantity,
      })
      if (!decision.ok) refused(decision.refusal)
      // B-W2b-100 (SCM-254): a part of a hide comes back as a REMNANT with its own tag — not below the minimum remnant.
      if (hide && decision.reason === 'REMNANT') {
        const small = await remnantSizeRefusalAt(tx, workOrder.siteId, { hideCode: hide.code, baseArea: measured.baseQuantity, baseUom: item.baseUom })
        if (small) refused({ code: 'REMNANT_TOO_SMALL', message: small.message })
      }
      const [move] = await postMoves(
        tools,
        [
          {
            siteId: workOrder.siteId,
            reason: decision.reason,
            itemId: item.id,
            itemColourId,
            lotId: lot?.id ?? null,
            hideId: hide?.id ?? null,
            toLocationId,
            quantity: measured.quantity,
            uom: measured.uom,
            baseQuantity: measured.baseQuantity,
            workOrderId: workOrder.id,
            reference: workOrder.number,
            note: body.note?.trim() || null,
            ...(occurredAt ? { occurredAt } : {}),
          },
        ],
        {
          key: keyFor('inventory.return', idempotencyKey),
          issuePath: () => 'body',
          byHand: true,
          periodLockOverride: body.periodLockOverride,
        },
      )
      const hideState: HideState | null = decision.hideState
      if (hide && hideState && hideState !== hide.state) {
        await tx.hide.update({ where: { id: hide.id }, data: { state: hideState, version: { increment: 1 } }, select: { id: true } })
        tools.audit({ action: 'inventory.hideState', recordType: 'Hide', recordId: hide.id, companyId: workOrder.companyId, siteId: workOrder.siteId, before: { state: hide.state }, after: { state: hideState } })
      }
      // B-W2b-100: the hide's issued pieces are used (a part came back: a new tag) or back in stock whole.
      let remnant: { id: string; code: string; baseArea: string } | null = null
      if (hide && decision.reason === 'REMNANT') {
        await remnantsOnClose(tools, hide.id, workOrder.id)
        const row = await tagRemnantInCommand(tools, { move: move!, hide: { id: hide.id, lotId: hide.lotId, itemId: hide.itemId }, baseUom: item.baseUom, source: 'RETURN', note: body.note ?? null })
        remnant = { id: row.id, code: row.code, baseArea: row.baseArea.toFixed(4) }
      } else if (hide) {
        await remnantsOnWholeReturn(tools, hide.id, workOrder.id, toLocationId)
      }
      await settleGiven(tools, { workOrderId: workOrder.id, itemId: item.id, itemColourId, companyId: workOrder.companyId })
      tools.audit({
        action: 'inventory.return',
        recordType: 'WorkOrder',
        recordId: workOrder.id,
        companyId: workOrder.companyId,
        siteId: workOrder.siteId,
        after: { returnId: move!.id, reason: decision.reason, itemId: item.id, itemColourId, lotId: move!.lotId, hideId: move!.hideId, baseQuantity: move!.baseQuantity, toLocationId, hideState, remnantId: remnant?.id ?? null },
      })
      tools.emit({
        type: 'inventory.returned',
        subject: workOrder.id,
        companyId: workOrder.companyId,
        siteId: workOrder.siteId,
        payload: {
          workOrderId: workOrder.id,
          number: workOrder.number,
          returnId: move!.id,
          itemId: item.id,
          itemColourId,
          lotId: move!.lotId,
          hideId: move!.hideId,
          toLocationId,
          baseQuantity: move!.baseQuantity,
          hideState,
          remnantId: remnant?.id ?? null,
          postedBy: postedBy(context).audience,
        },
      })
      return { return: { id: move!.id, workOrderId: workOrder.id, number: workOrder.number, hideState, move: move!, remnant } }
    },
  )
  return result
}

// ---- undo and reversal ----------------------------------------------------------------------------------------------------

export const UNDO_NOTE = 'Undone by the poster before the next action (issued by mistake).'

/** The move a reversal or undo names, visible to the caller with `permission` (else not found). */
async function pickedMove(caller: CommandCaller, moveId: string, permission: typeof INVENTORY_ISSUE | typeof INVENTORY_REVERSE): Promise<{ context: StockContext; move: LedgerRow }> {
  const context = stockContextOf(caller)
  const move = isUuid(moveId) ? await caller.withClient((client) => client.stockMove.findUnique({ where: { id: moveId }, select: LEDGER_SELECT })) : null
  if (!move || !move.workOrderId || !PICKED_REASONS.includes(move.reason) || !mayAt(context, permission, move)) throw new NotFoundError('Issue not found.')
  // B-PR-05 (the brand wall): a move of a work order the caller does not reach answers as an unknown issue.
  await pickingWorkOrder(caller, move.workOrderId, permission).catch((error: unknown) => {
    throw error instanceof NotFoundError ? new NotFoundError('Issue not found.') : error
  })
  return { context, move }
}

/** Reverses one issue or return (all the moves its command posted), inside the caller's command, after the checks (also an act of the page Stock taken back, part by part: ../stock-now/acts). */
export async function reverseGroup(tools: CommandTools, original: LedgerRow, options: { readonly undo: boolean; readonly note: string; readonly key: string; /** The one who did it takes it back at once. */ readonly own?: boolean }) {
  const context = contextOf(tools)
  const workOrder = await lockedWorkOrder(tools, original.workOrderId!)
  const { tx } = tools
  const moves = await readGroup(tx, original)
  const reversed = (await tx.stockMove.count({ where: { reversalOfId: { in: moves.map((move) => move.id) } } })) > 0
  let hideFacts: { code: string; atWorkOrder: string; cut: string; baseUom: string } | null = null
  // Giving an issued hide back to stock must leave what was cut of it: under the cut log's own lock. (A return's reversal
  // takes the hide back to the work order: it needs no cut lock, and takes the stock lock as postMoves does.)
  if (original.hideId && original.reason === 'ISSUE') {
    await lockHideCuts(tx, context.tenantId, original.siteId, original.hideId)
    const hide = (await readHides(tx, [original.hideId])).get(original.hideId)
    const item = (await readItems(tx, [original.itemId])).get(original.itemId)
    const at = (await readAtWorkOrder(tx, workOrder.siteId, workOrder.id, { hideId: original.hideId, itemId: original.itemId })).reduce((sum, row) => sum.plus(new Dec(row.quantity)), ZERO)
    const cut = (await readCuts(tx, workOrder.siteId, workOrder.id, [original.hideId])).get(original.hideId) ?? '0'
    hideFacts = { code: hide?.code ?? original.hideId, atWorkOrder: at.toFixed(4), cut, baseUom: item?.baseUom ?? '' }
  }
  const picked = moves.map((move) => ({ ...move, baseQuantity: move.baseQuantity.toString() }))
  const [short] = original.reason === 'ISSUE' ? shortAtWork(picked, await readAtWorkOrder(tx, workOrder.siteId, workOrder.id, { itemId: { in: [...new Set(moves.map((move) => move.itemId))] } })) : []
  const shortOf = short ? (await readItems(tx, [short.itemId])).get(short.itemId) : undefined
  const given = original.reason === 'ISSUE' ? await givenBy(tools, moves.map((move) => move.id)) : null
  const refusal = reversalRefusal(picked, { reversed, workOrderNumber: workOrder.number, hide: hideFacts, short: short ? { label: shortOf?.code ?? short.itemId, baseUom: shortOf?.baseUom ?? '', ...short } : null })
  if (refusal) refused(refusal)
  if (options.undo) {
    const own = moves.every((move) => (context.audience === 'floor' ? move.deviceId === context.deviceId && move.createdById === context.actorId : context.audience === 'office' && move.deviceId === null && move.createdById === context.actorId))
    const latest = own ? await latestMoveOf(tx, context, workOrder.siteId) : null
    const undo = undoRefusal(picked, latest)
    if (undo) refused(undo)
  }
  // B-W2b-100: a REMNANT's tag must still lie where it came back (else the reversal is refused in words).
  if (original.reason === 'REMNANT') await assertRemnantMoveReversible(tx, moves.map((move) => move.id))
  const drafts: MoveDraft[] = moves.map((move) => ({
    ...reversalOf({ ...move, quantity: move.quantity.toString(), baseQuantity: move.baseQuantity.toString() }, options.note),
    uom: move.uom,
  }))
  if (original.reason === 'ISSUE') {
    // B-W2a-11: what the issue counted against the work order's reservations goes back to those still ACTIVE.
    const item = (await readItems(tx, [original.itemId])).get(original.itemId)
    const lot = original.lotId ? (await readLots(tx, [original.lotId])).get(original.lotId) : undefined
    const hide = original.hideId ? (await readHides(tx, [original.hideId])).get(original.hideId) : undefined
    await giveBackIssue(
      tools,
      {
        workOrder,
        itemId: original.itemId,
        itemColourId: original.itemColourId,
        label: item?.code ?? original.itemId,
        baseUom: item?.baseUom ?? '',
        lot: lot ? { id: lot.id, code: lot.code } : null,
        hide: hide ? { id: hide.id, code: hide.code } : null,
      },
      sumOf(picked),
      moves.map((move) => move.id),
    )
  }
  const posted = await postMoves(tools, drafts, { key: options.key, issuePath: () => 'body', holdSaid: options.undo || options.own === true, byHand: true })
  // B-W2b-100: the hide's tagged pieces follow (after the mirror moves: a piece goes VOID only once its move is reversed).
  if (original.hideId && original.reason === 'ISSUE') await remnantsOnIssueReversed(tools, original.hideId, workOrder.id)
  else if (original.hideId) for (const move of moves) await remnantsOnMoveReversed(tools, move)
  if (given) await reopenGiven(tools, given, moves.map((move) => move.id), workOrder.companyId, options.note)
  else if (original.reason !== 'ISSUE') await settleGiven(tools, { workOrderId: workOrder.id, itemId: original.itemId, itemColourId: original.itemColourId, companyId: workOrder.companyId })
  tools.audit({
    action: options.undo ? 'inventory.undoIssue' : 'inventory.reverseIssue',
    recordType: 'WorkOrder',
    recordId: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    after: { reversedId: moves[0]!.id, of: original.reason, moveIds: posted.map((move) => move.id), baseQuantity: sumOf(posted) },
    reason: options.note,
  })
  tools.emit({
    type: 'inventory.pick_reversed',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: {
      workOrderId: workOrder.id,
      number: workOrder.number,
      reversedId: moves[0]!.id,
      of: original.reason as 'ISSUE' | 'RETURN' | 'REMNANT',
      undo: options.undo,
      moveIds: posted.map((move) => move.id),
      postedBy: postedBy(context).audience,
    },
  })
  return { reversal: { reversedId: moves[0]!.id, of: original.reason as 'ISSUE' | 'RETURN' | 'REMNANT', workOrderId: workOrder.id, number: workOrder.number, baseQuantity: sumOf(posted), moves: posted } }
}

/** The poster's own last issue, undone before its next stock action (the floor's Undo strip; the office's own too). */
export async function undoIssue(caller: CommandCaller, moveId: string, idempotencyKey?: string) {
  const { move } = await pickedMove(caller, moveId, INVENTORY_ISSUE)
  const { result } = await command(caller, { name: 'inventory.undoIssue', idempotencyKey, input: { moveId } }, (tools) =>
    reverseGroup(tools, move, { undo: true, note: UNDO_NOTE, key: keyFor('inventory.undoIssue', idempotencyKey) }),
  )
  return result
}

/** The office's reversal of any issue or return of a work order, with the reason. */
export async function reversePick(caller: CommandCaller, moveId: string, body: { readonly note: string }, idempotencyKey?: string) {
  const { context, move } = await pickedMove(caller, moveId, INVENTORY_REVERSE)
  if (context.audience !== 'office') throw new ForbiddenError()
  const { result } = await command(caller, { name: 'inventory.reverseIssue', idempotencyKey, input: { moveId, ...body } }, (tools) =>
    reverseGroup(tools, move, { undo: false, note: body.note.trim(), key: keyFor('inventory.reverseIssue', idempotencyKey) }),
  )
  return result
}

