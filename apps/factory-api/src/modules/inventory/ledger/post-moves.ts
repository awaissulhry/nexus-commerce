import type { ItemKind, Prisma, StockMoveReason, StockValuationMethod, Uom } from '@nexus/factory-db'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { inWords, ConflictError, ForbiddenError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import {
  balancesFromSums,
  changesSiteStock,
  locatedKeyOf,
  moveProblems,
  quantityText,
  reversalProblems,
  shortfalls,
  type ItemTracking,
  type LocatedKey,
  type Shortfall,
} from '@nexus/factory-domain/inventory/ledger/moves'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { costBasis, valuationKey, valueOfMove, type CostBasis, type ValuationMethod } from '@nexus/factory-domain/inventory/ledger/valuation'
// B-W2b-407 (FIN-044): a lot's cost with the landed cost posted on it.
import { lotUnitCostWithLanded } from '@nexus/factory-domain/costing/landed/rules'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools, CommandTx } from '../../../core/command'
// B-W2b-407
import { landedForLotCost } from '../../costing/landed/lot-cost'
import { hardLockOn, honourPeriodLocks, lockDayOf, lockDaysOf, PeriodLockedError, type DatedWrite } from '../../accounting/period-guard'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
// B-W2b-22: the one valuation of a finished garment (its company's frozen standard in force on the day).
import { standardCostFor } from '../finished/post'
import { averageOnShelf, presentsOnShelf, waitsForPrice } from './waits'
import { mayAt, postedBy, stockContextOf, type StockContext } from './access'
// owr-ov-f: the override kit in the ledger's one writer (BLOCKS F22 a lot's concession, F33 a blocked place).
import { type CheckResult, type OverrideInput, inBoth } from '@nexus/factory-domain/core/overrides'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { lawWords, lawWordsIt, lotConcessionCode, lotLawOf, oneCheckPerCode } from '@nexus/factory-domain/inventory/issue/overrides'
import { INVENTORY_COUNTS_MANAGE } from '@nexus/factory-domain/inventory/counts/permissions'
import { QUALITY_LOTS_OVERRIDE } from '@nexus/factory-domain/inventory/overrides/permissions'
import { QUALITY_LOTS_RELEASE } from '@nexus/factory-domain/quality/lab/permissions'
import { passChecks } from '../../../platform/overrides/overrides'
import { remnantsFollowTransfers } from '../remnants/lifecycle'
// B-W2b-289 (SCM-177, SCM-181): what each kind of place holds, and a blocked place, said before the database's guard.
import { areasOf } from '../locations-depth/areas'
import { fromGoodsIn, protectiveGarments } from '../locations-depth/good-garments'
import { placeRefusals, type ByHand } from '../locations-depth/moves'
// B-W2b-314 (SCM-196): a posting date apart from the time it happened.
import { honourPostingDate, postingDateColumn } from '../posting/store'
import { withUnit } from '@nexus/factory-domain/product/units/words'
import { companyZones } from '../../../core/zones'

/**
 * postMoves(): the ONE writer of the stock ledger (plan A1 §2.1, §2.6; SCM-189, SCM-192, SCM-194), called INSIDE the
 * caller's command() by every module that moves stock: receipts (B-W1-32, 33), opening stock (B-W1-35), issues and
 * returns (B-W1-39), and this module's transfers, adjustments, counts, scraps and reversals.
 *
 *   const posted = await postMoves(tools, [{ siteId, reason: 'TRANSFER', itemId, lotId, hideId, fromLocationId,
 *     toLocationId, quantity: '53.2' }], { key: `inventory.transfer:${idempotencyKey}` })
 *
 * In the caller's transaction (READ COMMITTED, command()'s; each statement sees what committed before it), in order:
 *   1. every move gets its base quantity (factory-domain inventory/ledger/units, on product/units: computed for a unit
 *      the item converts, the caller's for a HIDE or ROLL, a mismatch refused), and is checked against the domain
 *      (factory-domain inventory/ledger moves) and the rows it names (site,
 *      item, colour, lot, hide, locations, receipt line, the move it reverses), with the same rules as the
 *      …_supply_guards trigger, so the caller gets a clear 400 (paths `moves/<i>/<field>`, or the caller's) instead of a
 *      trigger message that a Prisma model call can lose. A floor device posts only at its own site and never a cost;
 *   2. the stock it takes is locked with the trigger's own transaction lock (one per location and stock key, sorted, so
 *      two batches never deadlock), its balance read under the lock, and a move that would take a location below zero
 *      is a 409 (InsufficientStockError) before any insert (SCM-194: two scans never take the same hide);
 *   3. the moves are inserted in order (the trigger checks each again), each with its idempotency key: `<key>:<n>` from
 *      the caller's command key, or the draft's own, or `move:<id>`; a key used before is a 409;
 *   4. office and system callers value every move that enters or leaves the site's stock in the same command
 *      (StockValuation, key `move:<id>`, factory-domain valuation's basis: the draft's cost, a reversal's original,
 *      the lot's, the item's standard cost); the floor's are valued after their event by the worker
 *      (valuation.ts floorMoveValuationHandler). A reversal of a move not valued yet values that move first;
 *   5. one audit row per move and per valuation (values marked with the cost grain), and one `inventory.moved` event
 *      per move.
 * It returns the posted moves as plain JSON (never a cost). Permissions are the caller's: postMoves checks none but the
 * floor's site.
 */

export const MAX_MOVES_PER_POST = 500

export interface MoveDraft {
  readonly siteId: string
  readonly reason: StockMoveReason
  readonly itemId: string
  /** Left out: the lot's colour (a lot is one colour); null: no colour. */
  readonly itemColourId?: string | null
  /** Left out: the hide's lot. */
  readonly lotId?: string | null
  readonly hideId?: string | null
  readonly fromLocationId?: string | null
  readonly toLocationId?: string | null
  /** Above 0, in `uom`: a decimal string. */
  readonly quantity: string
  /** Default the item's base unit. */
  readonly uom?: Uom
  /**
   * In the item's base unit. Computed for a unit the item converts (m² for an item in ft², its purchase or consumption
   * unit): one sent must match it. Required for a unit of the item's own size (HIDE, SIDE, ROLL, CONE, BOX, SET).
   */
  readonly baseQuantity?: string
  readonly receiptLineId?: string | null
  /** W2b (B-W2b-19): a SHIPMENT move names the shipment line its garments leave with (and only it: the trigger). */
  readonly shipmentLineId?: string | null
  /** W2b (B-W2b-16): a CUSTOMER_RETURN move names the return line its goods came back on, and that line's customer. */
  readonly returnLineId?: string | null
  readonly returnPartyId?: string | null
  /** W2b (B-W2b-326): a move of a transfer between sites names its line (the ship's TRANSFER, the receipt's TRANSFER_OUT and TRANSFER_IN, a difference written off). */
  readonly transferLineId?: string | null
  readonly workOrderId?: string | null
  /** Which garment it is, when somebody said it: its own number (one piece), and the move that brought the piece onto its hold place. */
  readonly garmentSerial?: string | null
  readonly ofMoveId?: string | null
  readonly reference?: string | null
  /** Why: required for ADJUSTMENT, COUNT, SCRAP and a reversal. */
  readonly note?: string | null
  /** B-W2b-14/15: the code of the reason list the move was made for (WRITE_OFF, ADJUSTMENT, the floor's SCRAP list, a SUPPLIER_RETURN's CLAIM code…), no spaces. */
  readonly reasonCode?: string | null
  readonly reversalOfId?: string | null
  /** When it happened (a floor scan: the device's time). Default the command's time. */
  readonly occurredAt?: Date
  /** The move's own idempotency key (instead of `<key>:<n>`). */
  readonly idempotencyKey?: string
  /** Office and system only: the cost to value it at (a receipt's purchase price, a typed cost). */
  readonly cost?: { readonly method: ValuationMethod; readonly unitCost: string } | null
}

/** Quality at this site: who says that goods on hold are good after all. */
export const maySayGood = (context: StockContext, companyId: string | null, siteId: string): boolean =>
  context.audience === 'office' && companyId !== null && (mayAt(context, QUALITY_LOTS_RELEASE, { companyId, siteId }) || mayAt(context, QUALITY_LOTS_OVERRIDE, { companyId, siteId }))

export interface PostOptions {
  /** The command's key, `<command>:<Idempotency-Key>`: move n's key is `<key>:<n>`. */
  readonly key?: string | null
  /** Where a move's issues point: default `moves/<index>`. */
  readonly issuePath?: (index: number) => string
  /** B-W2a-F8: the body's reason a move dated inside a SOFT-locked month is posted anyway (`periodLockOverride`). */
  readonly periodLockOverride?: PeriodLockOverride | null | undefined
  /**
   * owr-ov-dundo (BLOCKS D44): "Undo shipped" (modules/shipping/undo) reverses its shipment's SHIPMENT moves; no other caller passes
   * it (a shipment's move is never reversed on its own).
   */
  readonly shipmentUndo?: boolean
  /**
   * B-W2b-314 (SCM-196): the day every move of this post counts on in the books (YYYY-MM-DD, office and system), apart
   * from when it happened: not after the day it is entered, not further back than the company's back-dating limit (in
   * words, at `postingDatePath`, default `body/postingDate`), never in a closed month (the period lock reads this day).
   */
  readonly postingDate?: string | null | undefined
  readonly postingDatePath?: string
  /**
   * owr-ov-f (the override kit; design/finish-audit-2026-12-03 BLOCKS F22, F33): set by a command that offers "Do it anyway…"
   * (null: offered, none given). Then, for an office person with the right, an ISSUE of a lot in plain quarantine or blocked
   * (LOT_QUARANTINE / LOT_BLOCKED, quality.lots.override; never REJECTED, chromium VI not passed, a PPE part) and a move in or
   * out of a place blocked for another reason than a count (LOCATION_BLOCKED, inventory.counts.manage) are warnings: refused
   * 409 `override/<CODE>` without it, posted with it (passChecks: the reason on every audit row, the triggers read the codes).
   * Left out: refused as before.
   */
  readonly override?: OverrideInput | null | undefined
  /** owr-ov-f: the calling command's own warnings, passed in the same answer as the ledger's (with `override`). */
  readonly checks?: readonly CheckResult[]
  /**
   * owr-ov-fweb (BLOCKS F39): places whose block the calling command passed already with its reason (LOCATION_BLOCKED in its own
   * passChecks, so the database's trigger reads it): their moves are not refused here. A place a count blocks still is.
   */
  readonly passedPlaces?: readonly string[]
  /**
   * The word that takes goods without a lot off their hold place was said: a second person's yes to the count or the correction, or the
   * one who put them there takes it back at once. Left out: only Quality does (../locations-depth/moves).
   */
  readonly holdSaid?: boolean
  /**
   * A person moves, corrects, counts or gives goods by hand (to a work order, to a workshop; also when such a move is taken back): a finished garment leaves a hold place only by the
   * word that a material needs, too. Left out: the garment's own act moves it (its inspection, its return, its shipment), by its own rules.
   * An object: a decision of a quality report moves it (../locations-depth/moves ByHand).
   */
  readonly byHand?: ByHand
  /** These goods come from the good garments of another plant (a transfer): nobody is asked before they go among the good garments here. */
  readonly fromGood?: (index: number) => boolean
}

/** A posted move as postMoves answers it (plain JSON, never a cost). */
export interface PostedMove {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly reason: StockMoveReason
  readonly itemId: string
  readonly itemColourId: string | null
  readonly lotId: string | null
  readonly hideId: string | null
  readonly fromLocationId: string | null
  readonly toLocationId: string | null
  readonly quantity: string
  readonly uom: Uom
  readonly baseQuantity: string
  readonly receiptLineId: string | null
  readonly workOrderId: string | null
  readonly reference: string | null
  readonly note: string | null
  /** B-W2b-15: the code of the reason list it was made for, or null. */
  readonly reasonCode: string | null
  readonly reversalOfId: string | null
  readonly idempotencyKey: string
  readonly occurredAt: string
  /** Its value was written in this command (false: a transfer, an item without a cost, or a floor move). */
  readonly valued: boolean
  /** B-W2b-314: the day it counts on in the books when it is not the day it happened, else null. */
  readonly postingDate: string | null
}

/** A move would take a location below zero (SCM-194). A 409, before the insert. */
export class InsufficientStockError extends ConflictError {
  override name = 'InsufficientStockError'
  override readonly issues: readonly Issue[]
  constructor(message: string, issues: readonly Issue[], it?: string) {
    super(message, it)
    this.issues = issues
  }
}

// ---- the rows a batch names --------------------------------------------------------------------------------------------

// owr-ov-f (BLOCKS F22, F40): isPpeComponent — a lot of a PPE part not released is never issued, and its words say why.
const ITEM_SELECT = { id: true, code: true, tracking: true, baseUom: true, purchaseUom: true, purchaseFactor: true, consumptionUom: true, consumptionFactor: true, currency: true, kind: true, isPpeComponent: true } as const
type ItemRow = {
  id: string
  code: string
  isPpeComponent: boolean
  /** B-W2b-289: what a place may hold is read by the item's kind. */
  kind: ItemKind
  tracking: ItemTracking
  baseUom: Uom
  purchaseUom: Uom
  purchaseFactor: Prisma.Decimal
  consumptionUom: Uom
  consumptionFactor: Prisma.Decimal
  currency: string
  standardCost?: Prisma.Decimal | null
}
// owr-ov-f (BLOCKS F22, F40): the chromium VI test — a lot without its PASS is never issued under concession.
const LOT_SELECT = { id: true, siteId: true, itemId: true, itemColourId: true, code: true, qualityStatus: true, receiptLineId: true, requiresCrViTest: true, crViStatus: true, ownerPartyId: true } as const
const HIDE_SELECT = { id: true, siteId: true, lotId: true, itemId: true, code: true, state: true } as const
// B-W2b-289: its kind and block too.
const LOCATION_SELECT = { id: true, siteId: true, code: true, status: true, kind: true, parentId: true, blockedAt: true, blockReason: true, blockedUntil: true, site: { select: { timezone: true } } } as const
export const LEDGER_SELECT = {
  id: true,
  companyId: true,
  siteId: true,
  reason: true,
  itemId: true,
  itemColourId: true,
  lotId: true,
  hideId: true,
  fromLocationId: true,
  toLocationId: true,
  quantity: true,
  uom: true,
  baseQuantity: true,
  receiptLineId: true,
  workOrderId: true,
  reference: true,
  note: true,
  reasonCode: true,
  reversalOfId: true,
  idempotencyKey: true,
  occurredAt: true,
  createdAt: true,
  createdById: true,
  deviceId: true,
} as const satisfies Prisma.StockMoveSelect
export type LedgerRow = Prisma.StockMoveGetPayload<{ select: typeof LEDGER_SELECT }>

const ids = (values: Iterable<string | null | undefined>): string[] => [...new Set([...values].filter((value): value is string => typeof value === 'string' && isUuid(value)))]
const byId = <Row extends { id: string }>(rows: readonly Row[]) => new Map(rows.map((row) => [row.id, row]))

/** A draft with its lot and colour filled in from its hide and lot (a scanned hide tag is enough). */
export interface KeyedDraft extends MoveDraft {
  readonly itemColourId: string | null
  readonly lotId: string | null
  readonly hideId: string | null
}

/** Fills each key's lot from its hide and its colour from its lot, where the caller left them out. */
export async function completeKeys<Key extends { readonly itemColourId?: string | null; readonly lotId?: string | null; readonly hideId?: string | null }>(
  tx: CommandTx,
  keys: readonly Key[],
): Promise<(Key & { readonly itemColourId: string | null; readonly lotId: string | null; readonly hideId: string | null })[]> {
  const hides = byId(await tx.hide.findMany({ where: { id: { in: ids(keys.filter((key) => key.lotId === undefined).map((key) => key.hideId)) } }, select: { id: true, lotId: true } }))
  const withLots = keys.map((key) => ({ ...key, hideId: key.hideId ?? null, lotId: key.lotId !== undefined ? key.lotId : (key.hideId ? hides.get(key.hideId)?.lotId : undefined) ?? null }))
  const lots = byId(await tx.lot.findMany({ where: { id: { in: ids(withLots.filter((key) => key.itemColourId === undefined).map((key) => key.lotId)) } }, select: { id: true, itemColourId: true } }))
  return withLots.map((key) => ({ ...key, itemColourId: key.itemColourId !== undefined ? key.itemColourId : (key.lotId ? lots.get(key.lotId)?.itemColourId : null) ?? null }))
}

// ---- locks and balances ------------------------------------------------------------------------------------------------

/**
 * Takes the …_supply_guards trigger's own transaction lock for each location and stock key (the same hash), sorted:
 * concurrent batches of the same stock wait for each other here, and the trigger's lock is then already held.
 */
export async function lockStock(tx: CommandTx, tenantId: string, keys: readonly LocatedKey[]): Promise<void> {
  const unique = [...new Map(keys.map((key) => [locatedKeyOf(key), key])).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  for (const [, key] of unique) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.stock', ${tenantId}::uuid, ${key.siteId}::uuid, ${key.locationId}::uuid,
      ${key.itemId}::uuid, coalesce(${key.itemColourId}::uuid::text, '-'), coalesce(${key.lotId}::uuid::text, '-'), coalesce(${key.hideId}::uuid::text, '-')), 0))`
  }
}

/** The balances of these keys now (read after their locks: what committed before). Missing keys are 0. */
export async function readBalances(tx: CommandTx, keys: readonly LocatedKey[]): Promise<Map<string, Decimal>> {
  const balances = new Map<string, Decimal>(keys.map((key) => [locatedKeyOf(key), ZERO]))
  if (keys.length === 0) return balances
  const where = { siteId: { in: ids(keys.map((key) => key.siteId)) }, itemId: { in: ids(keys.map((key) => key.itemId)) } }
  const locations = ids(keys.map((key) => key.locationId))
  // One query after another: a transaction's client has one connection (pg refuses concurrent queries on it).
  const into = await tx.stockMove.groupBy({ by: ['toLocationId', 'siteId', 'itemId', 'itemColourId', 'lotId', 'hideId'], where: { ...where, toLocationId: { in: locations } }, _sum: { baseQuantity: true } })
  const outOf = await tx.stockMove.groupBy({ by: ['fromLocationId', 'siteId', 'itemId', 'itemColourId', 'lotId', 'hideId'], where: { ...where, fromLocationId: { in: locations } }, _sum: { baseQuantity: true } })
  const sum = (row: { siteId: string; itemId: string; itemColourId: string | null; lotId: string | null; hideId: string | null; _sum: { baseQuantity: Prisma.Decimal | null } }, locationId: string) => ({
    siteId: row.siteId,
    itemId: row.itemId,
    itemColourId: row.itemColourId,
    lotId: row.lotId,
    hideId: row.hideId,
    locationId,
    quantity: row._sum.baseQuantity?.toString() ?? '0',
  })
  for (const balance of balancesFromSums(
    into.map((row) => sum(row, row.toLocationId!)),
    outOf.map((row) => sum(row, row.fromLocationId!)),
    { keepZero: true },
  )) {
    const id = locatedKeyOf(balance)
    if (balances.has(id)) balances.set(id, balance.onHand)
  }
  return balances
}

// ---- postMoves ---------------------------------------------------------------------------------------------------------

export async function postMoves(tools: CommandTools, drafts: readonly MoveDraft[], options: PostOptions = {}): Promise<PostedMove[]> {
  const context = stockContextOf({ factoryContext: tools.context, withClient: () => Promise.reject(new Error('postMoves runs inside a command')) })
  const { tx } = tools
  const at = options.issuePath ?? ((index: number) => `moves/${index}`)
  if (drafts.length === 0) throw new ValidationError('Post at least one move.', [{ path: 'moves', ...inWords('Expected at least one move.', 'Serve almeno un movimento.') }], 'Registra almeno un movimento.')
  if (drafts.length > MAX_MOVES_PER_POST) throw new ValidationError(`At most ${MAX_MOVES_PER_POST} moves at once.`, [{ path: 'moves', ...inWords(`At most ${MAX_MOVES_PER_POST}.`, `Al massimo ${MAX_MOVES_PER_POST}.`) }], `Al massimo ${MAX_MOVES_PER_POST} movimenti in una volta.`)
  if (context.audience === 'floor') {
    if (drafts.some((draft) => draft.siteId !== context.siteId)) throw new ForbiddenError('A floor device moves stock only at its own site.', 'Un tablet sposta merce solo nel suo stabilimento.')
    if (drafts.some((draft) => draft.cost)) throw new ForbiddenError('A floor device never sets a cost.', 'Un tablet non scrive mai un costo.')
  }

  const keyed = await completeKeys(tx, drafts)
  const facts = await readFacts(tx, context, keyed)
  // Each move's unit and base quantity (the product units module): computed for a unit the item converts, the caller's
  // for a unit of the item's own size (a hide, a roll), refused when they disagree. A reversal keeps its original's.
  const sizing = keyed.map((move) => {
    const item = facts.items.get(move.itemId)
    if (!item) return { move, problem: null }
    const uom = move.uom ?? item.baseUom
    if (move.reversalOfId && move.baseQuantity !== undefined) return { move: { ...move, uom }, problem: null }
    const units = { baseUom: item.baseUom, purchaseUom: item.purchaseUom, purchaseFactor: item.purchaseFactor.toString(), consumptionUom: item.consumptionUom, consumptionFactor: item.consumptionFactor.toString() }
    const base = baseQuantityOf({ quantity: move.quantity, uom, baseQuantity: move.baseQuantity }, units)
    return base.problem ? { move, problem: base.problem } : { move: { ...move, uom, baseQuantity: base.baseQuantity }, problem: null }
  })
  const moves = sizing.map((entry) => entry.move)
  // owr-ov-f: what an office person may pass here with a reason, by the right each names, at the move's site. owr-ov-ffloor:
  // a floor person too, on the floor's sheet (FloorDoItAnyway), by the same rights (the team leader's narrow pass rights).
  const offers = options.override !== undefined && (context.audience === 'office' || context.audience === 'floor')
  const mayPassAt = (permission: Permission, siteId: string): boolean => {
    const site = facts.sites.get(siteId)
    return offers && site !== undefined && mayAt(context, permission, { companyId: site.companyId, siteId })
  }
  const concessions: CheckResult[] = []
  const problems = sizing.flatMap((entry, index) =>
    (entry.problem ? [entry.problem] : checkDraft(entry.move, index, facts, moves, mayPassAt(QUALITY_LOTS_OVERRIDE, entry.move.siteId) ? concessions : null, options.shipmentUndo === true)).map((issue) => ({
      path: `${at(index)}/${issue.path}`,
      message: issue.message,
    })),
  )
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These moves break the stock rules.', problems, problems.length === 1 ? undefined : 'Questi movimenti non rispettano le regole del magazzino.')
  // B-W2b-289: a place of a kind that does not hold the item (400), a blocked place (409), in words. owr-ov-f (F33): a place
  // blocked for another reason than a count is a warning for an office person with inventory.counts.manage.
  const passed = new Set(options.passedPlaces ?? [])
  const passedHere = (index: number): boolean => [moves[index]!.fromLocationId, moves[index]!.toLocationId].some((id) => id !== null && id !== undefined && passed.has(id))
  // What lies on hold without a lot leaves its hold place for an ordinary one only by Quality's word (a warning for them).
  const { places, clean } = await placeFactsOf(tx, facts, moves, options)
  const blocked = placeRefusals(
    moves,
    places,
    at,
    (index) => mayPassAt(INVENTORY_COUNTS_MANAGE, moves[index]!.siteId) || passedHere(index),
    (index) => mayPassAt(QUALITY_LOTS_RELEASE, moves[index]!.siteId) || mayPassAt(QUALITY_LOTS_OVERRIDE, moves[index]!.siteId),
    (index) => options.holdSaid === true || maySayGood(context, facts.sites.get(moves[index]!.siteId)?.companyId ?? null, moves[index]!.siteId),
    options.byHand,
    clean,
  )
  // owr-ov-f: every warning of the act (the caller's and the ledger's), passed with the person's reason or refused in one 409. A
  // code the caller named already keeps the caller's words.
  if (options.override !== undefined) {
    const named = new Set((options.checks ?? []).map((check) => check.code))
    await passChecks(tools, oneCheckPerCode([...(options.checks ?? []), ...[...concessions, ...blocked].filter((check) => !named.has(check.code))]), options.override)
  }

  const rows = moves.map((move, index) => rowOf(move, index, facts, context, tools.now, options.key ?? null))
  const keys = rows.map((row) => row.idempotencyKey)
  if (new Set(keys).size !== keys.length) throw new ConflictError('Two moves of this batch have the same idempotency key.', 'Due di questi movimenti sono lo stesso, mandato due volte.')
  const used = await tx.stockMove.findMany({ where: { idempotencyKey: { in: keys } }, select: { idempotencyKey: true } })
  if (used.length > 0) throw new ConflictError(`This move was posted already (idempotency key ${used[0]!.idempotencyKey}).`, 'Questo movimento è già registrato.')
  // B-W2b-314 (SCM-196): the posting date within the company's back-dating limit, in words before the database's trigger.
  const postingDay = options.postingDate ?? null
  if (postingDay !== null) {
    await honourPostingDate(tools, rows, postingDay, options.postingDatePath ?? 'body/postingDate')
    for (const row of rows) row.postingDate = postingDateColumn(postingDay)
  }
  // B-W2a-F1: an office or system move dated inside a HARD period lock of its company is refused in words (409) before
  // the database's StockMove_period_lock; B-W2a-F8: inside a SOFT one it needs the caller's override reason. The floor's
  // moves are dated now and the floor reads no lock (the trigger skips them).
  if (context.audience !== 'floor') {
    const zoneOf = await companyZones(tx)
    // B-W2b-314: the day it counts on (its posting date, else the day it happened at its company), as the database's period lock reads it.
    const written = (row: (typeof rows)[number], index: number, day: DatedWrite['day'], words: string): DatedWrite => ({ companyId: row.companyId, day, refused: `the stock move (${row.reason.toLowerCase().replace(/_/g, ' ')}) dated ${words} is not posted`, path: postingDay ? (options.postingDatePath ?? 'body/postingDate') : `${at(index)}/occurredAt`, record: { type: 'StockMove', id: row.id } })
    const ownDays = rows.map((row) => postingDay ?? lockDayOf(row.occurredAt, zoneOf(row.companyId)))
    // A move dated by its moment: the database refuses it in a HARD lock of Italy's day too. A SOFT one is asked on the company's day alone.
    const italy = postingDay ? [] : rows.flatMap((row, index) => lockDaysOf(row.occurredAt, zoneOf(row.companyId)).slice(1).map((day) => written(row, index, day, `${dayWords(ownDays[index]!)} (${dayWords(day)} in Italy)`)))
    const closed = await hardLockOn(tx, context, italy)
    if (closed) throw new PeriodLockedError(closed.words, closed.write.path)
    await honourPeriodLocks(tools, rows.map((row, index) => written(row, index, ownDays[index]!, dayWords(ownDays[index]!))), options.periodLockOverride)
  }

  // Never below zero: lock what the batch takes, read it, refuse before the insert.
  const takes: LocatedKey[] = rows.filter((row) => row.fromLocationId).map((row) => ({ ...keyOf(row), locationId: row.fromLocationId! }))
  await lockStock(tx, context.tenantId, takes)
  const balances = await readBalances(tx, takes)
  const short = shortfalls((key) => balances.get(locatedKeyOf(key)) ?? ZERO, rows)
  if (short.length > 0) throw insufficient(short, facts, at)

  await tx.stockMove.createMany({ data: rows })
  const valued = context.audience === 'floor' ? new Set<string>() : await valueMovesInCommand(tools, rows, moves, facts)
  // B-W2b-100: a hide's tagged remnant in stock goes where a TRANSFER takes the hide (it says where it lies).
  await remnantsFollowTransfers(tools, rows)

  const by = postedBy(context)
  for (const row of rows) {
    const after = {
      reason: row.reason,
      itemId: row.itemId,
      itemColourId: row.itemColourId,
      lotId: row.lotId,
      hideId: row.hideId,
      fromLocationId: row.fromLocationId,
      toLocationId: row.toLocationId,
      quantity: row.quantity,
      uom: row.uom,
      baseQuantity: row.baseQuantity,
      receiptLineId: row.receiptLineId,
      ...(row.shipmentLineId ? { shipmentLineId: row.shipmentLineId } : {}),
      ...(row.returnLineId ? { returnLineId: row.returnLineId, returnPartyId: row.returnPartyId } : {}),
      // B-W2b-326
      ...(row.transferLineId ? { transferLineId: row.transferLineId } : {}),
      ...(row.garmentSerial ? { garmentSerial: row.garmentSerial } : {}),
      ...(row.ofMoveId ? { ofMoveId: row.ofMoveId } : {}),
      workOrderId: row.workOrderId,
      reference: row.reference,
      note: row.note,
      ...(row.reasonCode ? { reasonCode: row.reasonCode } : {}),
      reversalOfId: row.reversalOfId,
      idempotencyKey: row.idempotencyKey,
      occurredAt: toUtcIso(row.occurredAt),
      ...(postingDay ? { postingDate: postingDay } : {}),
    }
    tools.audit({ action: 'inventory.move', recordType: 'StockMove', recordId: row.id, companyId: row.companyId, siteId: row.siteId, after, ...(row.note ? { reason: row.note } : {}) })
    tools.emit({
      type: 'inventory.moved',
      subject: row.id,
      companyId: row.companyId,
      siteId: row.siteId,
      payload: {
        moveId: row.id,
        reason: row.reason,
        itemId: row.itemId,
        itemColourId: row.itemColourId,
        lotId: row.lotId,
        hideId: row.hideId,
        fromLocationId: row.fromLocationId,
        toLocationId: row.toLocationId,
        baseQuantity: row.baseQuantity,
        reversalOfId: row.reversalOfId,
        postedBy: by.audience,
        changesValue: changesSiteStock(row),
        valued: valued.has(row.id),
      },
    })
  }
  return rows.map((row) => ({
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
    quantity: row.quantity,
    uom: row.uom,
    baseQuantity: row.baseQuantity,
    receiptLineId: row.receiptLineId,
    workOrderId: row.workOrderId,
    reference: row.reference,
    note: row.note,
    reasonCode: row.reasonCode,
    reversalOfId: row.reversalOfId,
    idempotencyKey: row.idempotencyKey,
    occurredAt: toUtcIso(row.occurredAt),
    valued: valued.has(row.id),
    postingDate: postingDay,
  }))
}

interface Facts {
  readonly sites: Map<string, { id: string; companyId: string; code: string }>
  readonly items: Map<string, ItemRow>
  readonly colours: Map<string, { id: string; itemId: string }>
  readonly lots: Map<string, Prisma.LotGetPayload<{ select: typeof LOT_SELECT }>>
  readonly hides: Map<string, Prisma.HideGetPayload<{ select: typeof HIDE_SELECT }>>
  readonly locations: Map<string, Prisma.LocationGetPayload<{ select: typeof LOCATION_SELECT }>>
  readonly lines: Map<string, { id: string; siteId: string; itemId: string; itemColourId: string | null; receipt: { status: string } }>
  readonly originals: Map<string, LedgerRow>
  /** The moves that already have a reversal: original id → reversal id. */
  readonly reversed: Map<string, string>
}

/** Every row the batch names, read with the columns the caller's role may read (the floor never reads a cost). */
async function readFacts(tx: CommandTx, context: StockContext, moves: readonly KeyedDraft[]): Promise<Facts> {
  const itemSelect = context.audience === 'floor' ? ITEM_SELECT : { ...ITEM_SELECT, standardCost: true }
  const reversalIds = ids(moves.map((move) => move.reversalOfId))
  // One query after another on the transaction's one connection (no Promise.all on a transaction client).
  const sites = await tx.site.findMany({ where: { id: { in: ids(moves.map((move) => move.siteId)) } }, select: { id: true, companyId: true, code: true } })
  const items = (await tx.item.findMany({ where: { id: { in: ids(moves.map((move) => move.itemId)) } }, select: itemSelect })) as ItemRow[]
  const colours = await tx.itemColour.findMany({ where: { id: { in: ids(moves.map((move) => move.itemColourId)) } }, select: { id: true, itemId: true } })
  const lots = await tx.lot.findMany({ where: { id: { in: ids(moves.map((move) => move.lotId)) } }, select: LOT_SELECT })
  const hides = await tx.hide.findMany({ where: { id: { in: ids(moves.map((move) => move.hideId)) } }, select: HIDE_SELECT })
  const locations = await tx.location.findMany({ where: { id: { in: ids(moves.flatMap((move) => [move.fromLocationId, move.toLocationId])) } }, select: LOCATION_SELECT })
  const lines = await tx.goodsReceiptLine.findMany({
    where: { id: { in: ids(moves.map((move) => move.receiptLineId)) } },
    select: { id: true, siteId: true, itemId: true, itemColourId: true, receipt: { select: { status: true } } },
  })
  const originals = await tx.stockMove.findMany({ where: { id: { in: reversalIds } }, select: LEDGER_SELECT })
  const reversals = await tx.stockMove.findMany({ where: { reversalOfId: { in: reversalIds } }, select: { id: true, reversalOfId: true } })
  return {
    sites: byId(sites),
    items: byId(items),
    colours: byId(colours),
    lots: byId(lots),
    hides: byId(hides),
    locations: byId(locations),
    lines: byId(lines),
    originals: byId(originals),
    reversed: new Map(reversals.map((row) => [row.reversalOfId!, row.id])),
  }
}

/** The places of the moves by where they stand, the protective garments among the goods, and which of these come straight from goods-in. */
async function placeFactsOf(tx: CommandTx, facts: Facts, moves: readonly KeyedDraft[], options: PostOptions): Promise<{ readonly places: Parameters<typeof placeRefusals>[1]; readonly clean: (index: number) => boolean }> {
  const areas = await areasOf(tx, facts.locations.keys(), [...facts.locations.values()])
  const locations = new Map([...facts.locations].map(([id, row]) => [id, { ...row, ...areas.get(id)! }]))
  const area = (id: string | null | undefined) => (id ? locations.get(id) : undefined)
  // Only a hand that puts a garment among the good ones is asked (../locations-depth/moves).
  const into = moves.filter((move) => (options.byHand ?? false) !== false && facts.items.get(move.itemId)?.kind === 'FINISHED' && area(move.toLocationId)?.finished && !area(move.fromLocationId)?.finished)
  const protective = await protectiveGarments(tx, into.map((move) => move.itemId))
  const clean = new Set<KeyedDraft>()
  for (const move of into) {
    if (options.fromGood?.(moves.indexOf(move)) || (protective.has(move.itemId) && move.reason === 'TRANSFER' && !move.reversalOfId && move.fromLocationId && (await fromGoodsIn(tx, move.itemId, move.fromLocationId)))) clean.add(move)
  }
  return { places: { items: new Map([...facts.items].map(([id, row]) => [id, { ...row, protective: protective.has(id) }])), locations }, clean: (index) => clean.has(moves[index]!) }
}

/** One draft against the domain and the rows it names (paths relative to the draft). */
// owr-ov-f: `concessions` (an office person with quality.lots.override, on a command that offers "Do it anyway…"): an ISSUE of a
// lot in plain quarantine or blocked is collected there as a warning instead of a problem.
function checkDraft(move: KeyedDraft, index: number, facts: Facts, batch: readonly KeyedDraft[], concessions: CheckResult[] | null = null, shipmentUndo = false): Issue[] {
  const site = facts.sites.get(move.siteId)
  if (!site) return [{ path: 'siteId', ...inWords('Not a site of the tenant.', 'Non è un nostro stabilimento.') }]
  const item = facts.items.get(move.itemId)
  if (!item) return [{ path: 'itemId', ...inWords('Not an item of the tenant.', 'Non è un nostro articolo.') }]
  // Sized before (postMoves): the unit and the base quantity are set.
  const uom = move.uom ?? item.baseUom
  const baseQuantity = move.baseQuantity ?? move.quantity
  const problems: Issue[] = moveProblems({ ...move, uom, baseQuantity, lotOwned: move.lotId ? facts.lots.get(move.lotId)?.ownerPartyId != null : false, item: { tracking: item.tracking, baseUom: item.baseUom } })

  if (move.itemColourId && facts.colours.get(move.itemColourId)?.itemId !== move.itemId) problems.push({ path: 'itemColourId', ...inWords('Not a colour of this item.', 'Non è un colore di questo articolo.') })
  const lot = move.lotId ? facts.lots.get(move.lotId) : undefined
  if (move.lotId && (!lot || lot.siteId !== move.siteId || lot.itemId !== move.itemId)) problems.push({ path: 'lotId', ...inWords('Not a lot of this item at this site.', 'Non è un lotto di questo articolo in questo stabilimento.') })
  else if (lot && lot.itemColourId !== move.itemColourId) problems.push({ path: 'itemColourId', ...inWords(`Lot ${lot.code} is of another colour.`, `Il lotto ${lot.code} è di un altro colore.`) })
  const hide = move.hideId ? facts.hides.get(move.hideId) : undefined
  if (move.hideId && (!hide || hide.siteId !== move.siteId || hide.lotId !== move.lotId)) problems.push({ path: 'hideId', ...inWords('Not a hide of this lot at this site.', 'Non è una pelle di questo lotto in questo stabilimento.') })
  for (const side of ['fromLocationId', 'toLocationId'] as const) {
    const locationId = move[side]
    if (!locationId) continue
    const location = facts.locations.get(locationId)
    if (!location || location.siteId !== move.siteId) problems.push({ path: side, ...inWords('Not a location of this site.', 'Non è un’ubicazione di questo stabilimento.') })
    else if (side === 'toLocationId' && location.status === 'ARCHIVED') problems.push({ path: side, ...inWords(`Location ${location.code} is archived; it takes no stock.`, `L’ubicazione ${location.code} è archiviata: non prende merce.`) })
  }

  const reversal = Boolean(move.reversalOfId)
  if (move.reason === 'ISSUE' && !reversal) {
    // owr-ov-f (BLOCKS F40, a bug): the law only where it applies, as the database's words. F22: a plain quarantine or block
    // is a warning for a person who may pass it; REJECTED, chromium VI not passed and a PPE part stay a problem.
    if (lot && lot.qualityStatus !== 'RELEASED') {
      const law = lotLawOf(lot, item.isPpeComponent)
      const words = `Lot ${lot.code} is ${lot.qualityStatus}; only RELEASED stock is issued${law === 'CR_VI' ? ' (REACH Annex XVII entry 47: Cr VI)' : lawWords(law)}.`
      const code = concessions ? lotConcessionCode(lot, item.isPpeComponent) : null
      if (code) concessions!.push({ code, ...inBoth(words, `Il lotto ${lot.code} è ${lot.qualityStatus === 'BLOCKED' ? 'bloccato' : 'in quarantena'}; si preleva solo merce rilasciata${lawWordsIt(law)}.`), overridable: true })
      else problems.push({ path: 'lotId', message: words })
    }
    if (hide && (hide.state === 'CONSUMED' || hide.state === 'SCRAPPED')) problems.push({ path: 'hideId', ...inWords(`Hide ${hide.code} is ${hide.state}; it is not issued.`, `La pelle ${hide.code} non è a magazzino: non si preleva.`) })
  }
  if (move.receiptLineId) {
    const line = facts.lines.get(move.receiptLineId)
    if (!line || line.siteId !== move.siteId) problems.push({ path: 'receiptLineId', ...inWords('Not a goods receipt line of this site.', 'Non è una riga di ricevimento di questo stabilimento.') })
    else {
      if (line.itemId !== move.itemId || line.itemColourId !== move.itemColourId) problems.push({ path: 'receiptLineId', ...inWords('The receipt line is of another item or colour.', 'La riga del ricevimento è di un altro articolo o colore.') })
      if (!reversal && lot && lot.receiptLineId !== line.id) problems.push({ path: 'lotId', ...inWords(`Lot ${lot.code} is not a lot of this receipt line.`, `Il lotto ${lot.code} non è un lotto di questa riga di ricevimento.`) })
      const state = line.receipt.status
      if ((!reversal && state !== 'OPEN') || (reversal && state !== 'POSTED' && state !== 'REVERSED')) {
        problems.push({ path: 'receiptLineId', ...inWords(`The goods receipt is ${state}; its moves are posted while it is OPEN, reversed while it is POSTED.`, 'Il ricevimento non è più al punto giusto per questo: i suoi movimenti si registrano mentre è aperto e si annullano quando è registrato.') })
      }
    }
  }
  if (move.reversalOfId) {
    const original = facts.originals.get(move.reversalOfId)
    if (!original || original.siteId !== move.siteId) problems.push({ path: 'reversalOfId', ...inWords('Not a move of this site.', 'Non è un movimento di questo stabilimento.') })
    else {
      const earlier = batch.slice(0, index).some((other) => other.reversalOfId === move.reversalOfId)
      for (const message of reversalProblems({ id: original.id, reason: original.reason, reversalOfId: original.reversalOfId }, facts.reversed.get(original.id) ?? (earlier ? 'this batch' : null), { withReceipt: true, withShipmentUndo: shipmentUndo })) {
        problems.push({ path: 'reversalOfId', message })
      }
      const mirrors =
        original.reason === move.reason &&
        original.itemId === move.itemId &&
        original.itemColourId === move.itemColourId &&
        original.lotId === move.lotId &&
        original.hideId === move.hideId &&
        original.receiptLineId === (move.receiptLineId ?? null) &&
        original.workOrderId === (move.workOrderId ?? null) &&
        original.fromLocationId === (move.toLocationId ?? null) &&
        original.toLocationId === (move.fromLocationId ?? null) &&
        new Dec(original.baseQuantity.toString()).equals(new Dec(baseQuantity))
      if (!mirrors) problems.push({ path: 'reversalOfId', ...inWords('A reversal is the same move with its locations swapped.', 'Un annullamento è lo stesso movimento con le ubicazioni scambiate.') })
    }
    if (!(move.note ?? '').trim()) problems.push({ path: 'note', ...inWords('A reversal says why.', 'Di’ perché lo annulli.') })
  }
  return problems
}

type MoveRow = Prisma.StockMoveCreateManyInput & {
  id: string
  companyId: string
  siteId: string
  reason: StockMoveReason
  itemId: string
  itemColourId: string | null
  lotId: string | null
  hideId: string | null
  fromLocationId: string | null
  toLocationId: string | null
  quantity: string
  uom: Uom
  baseQuantity: string
  receiptLineId: string | null
  workOrderId: string | null
  reference: string | null
  note: string | null
  reasonCode: string | null
  reversalOfId: string | null
  idempotencyKey: string
  occurredAt: Date
}

function rowOf(move: KeyedDraft, index: number, facts: Facts, context: StockContext, now: Date, key: string | null): MoveRow {
  const item = facts.items.get(move.itemId)!
  const uom = move.uom ?? item.baseUom
  const id = newId()
  const by = postedBy(context)
  return {
    id,
    companyId: facts.sites.get(move.siteId)!.companyId,
    siteId: move.siteId,
    reason: move.reason,
    itemId: move.itemId,
    itemColourId: move.itemColourId,
    lotId: move.lotId,
    hideId: move.hideId,
    fromLocationId: move.fromLocationId ?? null,
    toLocationId: move.toLocationId ?? null,
    quantity: quantityText(move.quantity),
    uom,
    baseQuantity: quantityText(move.baseQuantity ?? move.quantity),
    receiptLineId: move.receiptLineId ?? null,
    ...(move.shipmentLineId ? { shipmentLineId: move.shipmentLineId } : {}),
    ...(move.returnLineId ? { returnLineId: move.returnLineId, returnPartyId: move.returnPartyId ?? null } : {}),
    // B-W2b-326
    ...(move.transferLineId ? { transferLineId: move.transferLineId } : {}),
    ...(move.garmentSerial ? { garmentSerial: move.garmentSerial } : {}),
    ...(move.ofMoveId ? { ofMoveId: move.ofMoveId } : {}),
    workOrderId: move.workOrderId ?? null,
    reference: move.reference?.trim() || null,
    note: move.note?.trim() || null,
    reasonCode: move.reasonCode?.trim() || null,
    reversalOfId: move.reversalOfId ?? null,
    idempotencyKey: move.idempotencyKey ?? (key ? `${key}:${index + 1}` : `move:${id}`),
    occurredAt: move.occurredAt ?? now,
    deviceId: by.deviceId,
    createdAt: now,
    createdById: by.createdById,
  }
}

const keyOf = (move: { siteId: string; itemId: string; itemColourId: string | null; lotId: string | null; hideId: string | null }) => ({
  siteId: move.siteId,
  itemId: move.itemId,
  itemColourId: move.itemColourId,
  lotId: move.lotId,
  hideId: move.hideId,
})

function insufficient(found: readonly Shortfall[], facts: Facts, at: (index: number) => string): InsufficientStockError {
  const describe = (entry: Shortfall) => {
    const item = facts.items.get(entry.itemId)
    const location = facts.locations.get(entry.locationId)
    const lot = entry.lotId ? facts.lots.get(entry.lotId) : undefined
    const hide = entry.hideId ? facts.hides.get(entry.hideId) : undefined
    const of = (words: { readonly lot: string; readonly hide: string }): string => [item?.code ?? entry.itemId, lot ? `${words.lot} ${lot.code}` : null, hide ? `${words.hide} ${hide.code}` : null].filter(Boolean).join(', ')
    const place = location?.code ?? entry.locationId
    return inWords(
      `Location ${place} holds ${withUnit(quantityText(entry.holds), item?.baseUom, 'en')} of ${of({ lot: 'lot', hide: 'hide' })}; the move takes ${quantityText(entry.takes)}. Stock never goes below zero.`.replace('  ', ' '),
      `Nell’ubicazione ${place} di ${of({ lot: 'lotto', hide: 'pelle' })} ci sono ${withUnit(quantityText(entry.holds), item?.baseUom, 'it')}; il movimento ne prende ${quantityText(entry.takes)}. Il magazzino non va mai sotto zero.`.replace('  ', ' '),
    )
  }
  const issues = found.map((entry) => ({ path: `${at(entry.index)}/quantity`, ...describe(entry) }))
  return new InsufficientStockError(
    found.length === 1 ? issues[0]!.message : `${found.length} moves take more than their location holds; stock never goes below zero.`,
    issues,
    found.length === 1 ? issues[0]!.words.it : `${found.length} movimenti prendono più di quanto c’è nella loro ubicazione; il magazzino non va mai sotto zero.`,
  )
}

// ---- valuation in the command -------------------------------------------------------------------------------------------

type ValuedMove = Pick<MoveRow, 'id' | 'companyId' | 'siteId' | 'itemId' | 'lotId' | 'fromLocationId' | 'toLocationId' | 'baseQuantity' | 'reversalOfId'> & { readonly occurredAt?: Date; readonly receiptLineId?: string | null | undefined }

/**
 * Values the moves that enter or leave the site's stock (office and system callers only), in the caller's command:
 * one StockValuation per move (key `move:<id>`), with its audit row (the cost marked with its grain). A reversal of a
 * move that has no value yet (a floor move the handler has not reached) values that move first, so the two cancel. Goods whose
 * price is not known yet take no usual cost (./waits): they have no value until it is.
 * Returns the ids of the moves valued.
 */
export async function valueMovesInCommand(
  tools: Pick<CommandTools, 'tx' | 'audit' | 'now' | 'context'>,
  moves: readonly ValuedMove[],
  drafts: readonly Pick<MoveDraft, 'cost'>[] = [],
  facts?: Pick<Facts, 'items' | 'originals'>,
): Promise<Set<string>> {
  const context = stockContextOf({ factoryContext: tools.context, withClient: () => Promise.reject(new Error('inside a command')) })
  if (context.audience === 'floor') throw new ForbiddenError('A floor device never values stock.', 'Un tablet non dà mai un valore alla merce.')
  const { tx } = tools
  const valued = new Set<string>()
  const changing = moves.map((move, index) => ({ move, cost: drafts[index]?.cost ?? null })).filter(({ move }) => changesSiteStock(move))
  if (changing.length === 0) return valued

  const originalIds = ids(changing.map(({ move }) => move.reversalOfId))
  const originals = facts?.originals ?? byId(await tx.stockMove.findMany({ where: { id: { in: originalIds } }, select: LEDGER_SELECT }))
  const allItems = ids([...changing.map(({ move }) => move.itemId), ...[...originals.values()].map((row) => row.itemId)])
  const items = new Map([...(facts?.items ?? new Map<string, ItemRow>())])
  const missing = allItems.filter((id) => !items.get(id) || items.get(id)!.standardCost === undefined)
  if (missing.length > 0) {
    for (const row of await tx.item.findMany({ where: { id: { in: missing } }, select: { ...ITEM_SELECT, standardCost: true } })) items.set(row.id, row as ItemRow)
  }
  const existing = await tx.stockValuation.findMany({ where: { moveId: { in: [...originalIds, ...changing.map(({ move }) => move.id)] } }, select: { moveId: true, method: true, unitCost: true } })
  const valuationOf = new Map<string, { readonly method: ValuationMethod; readonly unitCost: string }>(
    existing.map((row) => [row.moveId, { method: row.method, unitCost: row.unitCost.toString() }]),
  )
  const lotIds = ids([...changing.map(({ move }) => move.lotId), ...[...originals.values()].map((row) => row.lotId)])
  // B-W2b-309 (SAL-306): a customer's own lot (Lot.ownerPartyId) is never valued (the database refuses it too).
  const ownedLots = new Set((lotIds.length === 0 ? [] : await tx.lot.findMany({ where: { id: { in: lotIds }, ownerPartyId: { not: null } }, select: { id: true } })).map((row) => row.id))
  const lotValuations = new Map<string, { quantity: string; unitCost: string }[]>()
  for (const row of await tx.stockValuation.findMany({ where: { lotId: { in: lotIds } }, select: { siteId: true, lotId: true, quantity: true, unitCost: true } })) {
    const list = lotValuations.get(`${row.siteId}|${row.lotId}`) ?? []
    list.push({ quantity: row.quantity.toString(), unitCost: row.unitCost.toString() })
    lotValuations.set(`${row.siteId}|${row.lotId}`, list)
  }
  // B-W2b-407 (FIN-044): the landed cost standing on each lot (costing/landed/lot-cost.ts).
  const landedOn = await landedForLotCost(tx, lotIds)

  const value = (move: ValuedMove, basis: CostBasis) => {
    const item = items.get(move.itemId)!
    const amount = valueOfMove(move, basis.unitCost, item.currency)!
    const row = {
      id: newId(),
      companyId: move.companyId,
      siteId: move.siteId,
      moveId: move.id,
      itemId: move.itemId,
      lotId: move.lotId,
      quantity: amount.quantity,
      unitCost: amount.unitCost,
      valueAmount: amount.valueAmount,
      currency: item.currency,
      method: basis.method as StockValuationMethod,
      idempotencyKey: valuationKey(move.id),
      createdAt: tools.now,
      createdById: context.audience === 'office' ? context.actorId : null,
    }
    if (move.lotId) {
      const key = `${move.siteId}|${move.lotId}`
      lotValuations.set(key, [...(lotValuations.get(key) ?? []), { quantity: row.quantity, unitCost: row.unitCost }])
    }
    valuationOf.set(move.id, { method: basis.method, unitCost: row.unitCost })
    tools.audit({
      action: 'inventory.value',
      recordType: 'StockValuation',
      recordId: row.id,
      companyId: row.companyId,
      siteId: row.siteId,
      after: { moveId: row.moveId, method: row.method, quantity: row.quantity, currency: row.currency, unitCost: markMoney('cost', row.unitCost), valueAmount: markMoney('cost', row.valueAmount) },
    })
    valued.add(move.id)
    return row
  }
  // B-W2b-22 (B-W2a-F7's open end): an item without Item.standardCost — a FINISHED garment — moved by hand (a write-off, an
  // adjustment, a count) is valued at its company's FROZEN standard in force on the move's day (standardCostFor, the one
  // valuation of a finished garment), when it has one; else it stays unvalued until a freeze in its period values it.
  type Dated = { readonly companyId: string; readonly itemId: string; readonly lotId: string | null; readonly occurredAt?: Date }
  const zoneOf = await companyZones(tx)
  const frozenKey = (move: Dated) => `${move.companyId}|${move.itemId}|${lockDayOf(move.occurredAt!, zoneOf(move.companyId))}`
  const frozen = new Map<string, string | null>()
  for (const move of [...changing.filter(({ cost }) => !cost).map(({ move }): Dated => move), ...originals.values()]) {
    const item = items.get(move.itemId)
    if (move.lotId || !move.occurredAt || !item || (item.standardCost !== null && item.standardCost !== undefined) || frozen.has(frozenKey(move))) continue
    frozen.set(frozenKey(move), (await standardCostFor(tx, move.companyId, move.itemId, lockDayOf(move.occurredAt, zoneOf(move.companyId))))?.unitCost ?? null)
  }
  const usual = (move: Dated): string | null => items.get(move.itemId)?.standardCost?.toString() ?? (move.occurredAt ? (frozen.get(frozenKey(move)) ?? null) : null)
  const asks: ValuedMove[] = changing.filter(({ cost }) => !cost).map(({ move }) => move)
  for (const row of originals.values()) asks.push({ ...row, baseQuantity: row.baseQuantity.toString() })
  const asked = asks.map((move) => ({ ...move, lotId: move.lotId ?? null, toLocationId: move.toLocationId ?? null, costs: usual(move) !== null }))
  const asking = asked.filter((move) => move.costs)
  const waits = asking.length === 0 ? () => false : await waitsForPrice(tx, asking)
  const presents = await presentsOnShelf(tx, asking)
  const average = await averageOnShelf(tx, asked.filter((move) => !move.costs || presents(move)))
  const basisOf = (move: ValuedMove, explicit: MoveDraft['cost'], reversed: { readonly method: ValuationMethod; readonly unitCost: string } | undefined) => {
    const known = costBasis({
      explicit,
      reversed: reversed ?? null,
      lotCost: move.lotId ? lotUnitCostWithLanded(lotValuations.get(`${move.siteId}|${move.lotId}`) ?? [], landedOn(move.siteId, move.lotId, items.get(move.itemId)?.currency ?? '')) : null,
      standardCost: null,
    })
    if (known) return known
    const own = { ...move, lotId: move.lotId ?? null, toLocationId: move.toLocationId ?? null }
    const cost = usual(move)
    if (cost !== null && waits(own)) return null
    return costBasis({ explicit: null, reversed: null, lotCost: cost === null || presents(own) ? average(own) : null, standardCost: cost })
  }

  const rows: ReturnType<typeof value>[] = []
  for (const { move, cost } of changing) {
    if (valuationOf.has(move.id)) continue
    // B-W2b-309 (SAL-306): the customer's own stock, never valued.
    if (move.lotId && ownedLots.has(move.lotId)) continue
    const original = move.reversalOfId ? originals.get(move.reversalOfId) : undefined
    if (original && changesSiteStock(original) && !valuationOf.has(original.id)) {
      const basis = basisOf({ ...original, baseQuantity: original.baseQuantity.toString() }, null, undefined)
      if (basis) rows.push(value({ ...original, baseQuantity: original.baseQuantity.toString() }, basis))
    }
    // Goods that wait for their price are taken back as they came: without a value.
    if (original && changesSiteStock(original) && !valuationOf.has(original.id)) continue
    const basis = basisOf(move, cost, original ? valuationOf.get(original.id) : undefined)
    if (basis) rows.push(value(move, basis))
  }
  if (rows.length > 0) await tx.stockValuation.createMany({ data: rows })
  return valued
}
