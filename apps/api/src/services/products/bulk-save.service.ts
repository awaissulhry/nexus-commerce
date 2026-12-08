/**
 * One sheet OPERATION — a fill, a paste, an undo — saved as ONE request and ONE transaction.
 *
 * Why this exists (measured 2026-09-29 on a 250-variation family, eBay · IT, "Description theme"): the sheet saved a
 * fill as one `PATCH /api/products/bulk` per row, all at once. Every one of those requests rebuilt the WHOLE family's
 * readiness inside its own Serializable transaction, so 250 requests rewrote the same 251 readiness rows at the same
 * time: 42 deadlocks (P2034), 56 aborted transactions (P2039 / 25P02), 85 pool timeouts (P2028), 163 client timeouts,
 * 26 confirmed saves — and 15 rows saved while the browser was told they failed.
 *
 * Here the same rows are ONE transaction:
 *   - each UNIT is exactly what one `PATCH /api/products/bulk` carried (its changes, its destination, its own version
 *     token), and runs through the SAME writer (`applyProductBulkEdits`) — no second implementation of a cell write;
 *   - independent platform values share the row writer's validation and one guarded set write; each unit keeps its
 *     original token and receipt. An unsupported or failed batch rolls back before the original units run separately;
 *   - other units run in their own SAVEPOINT (`inSavepoint`): a refused unit is undone alone and reported;
 *   - work the units share happens ONCE at commit: the family readiness rebuild (the producers are keyed by family)
 *     and the read-cache refresh (`afterDatabaseCommitBatch`);
 *   - a lost race with ANOTHER writer restarts the whole transaction (`inDatabaseTransaction`), never half of it.
 *
 * Each unit's answer is the status and body its own PATCH would have answered, so the sheet reads a unit exactly as it
 * reads the single-row route today: per-cell `errors[]`, `409` with `currentVersion` / `versionOf`, `createdListings`.
 * One difference, on purpose: a unit that failed unexpectedly answers 500 with `nothingSaved: true`, because its
 * savepoint was rolled back — the single-row route's 500 could not promise that, so the client had to guess.
 *
 * One addition: `contentVersionReceipts` (`pim/content-version-receipts.ts`) on a saved unit — every content row the
 * unit actually wrote, its own edits, its formulas' and the shared-text cascade's alike, with the owner/content pair
 * before the unit's first write and the pair at the END of the operation, read once for all units inside this
 * transaction after every unit ran. A refused unit has none; a restarted attempt starts with none.
 *
 * SAFE-2 (Bulk Operations):
 *   - `sends` — what the operation sent to the channels, for the toast and the footer: rows queued (they leave after their
 *     30 s hold), rows held (a paused listing, a draft: sent on resume or Publish), and listings the master price cascade
 *     refused (another currency, the product's floor or ceiling, the seller's minimum or maximum price on Amazon).
 *     Counted where each row is born and each refusal decided (`outbound-tally.ts`); a unit rolled back counts nothing.
 *   - every `BulkOperation` row of the operation carries its `operationId` (the client's, else one made here) and the
 *     person, so a history lists the operation once.
 *   - `startDrafts: false` (the bulk page): a channel change on a product with no listing there is refused by name; no
 *     draft listing is started.
 *
 * SAFE-3 (Bulk Operations):
 *   - a cap: one operation may queue at most `BULK_SAVE_MAX_LIVE_PUSHES` rows for live listings. The operation that
 *     goes past it is refused whole (422 `LIVE_PUSH_CAP`, `nothingSaved: true`): a 500-family price change no longer
 *     floods the channels' rate limits for an hour unseen.
 *   - a rehearsal (`countProductBulkSaveReach`, `POST /api/products/bulk-save/reach`): the SAME operation runs through
 *     the same writer, doors and cascades, its tally is read, and the whole transaction is rolled back on purpose. So
 *     "reaches 1,180 live listings on 9 markets · 12 held · 3 refused" is the count the save itself would take, never a
 *     second guess of it. Nothing is kept: no row, no audit, no `BulkOperation`; every after-commit effect (queue jobs,
 *     events, cache and readiness refreshes) is dropped with the transaction (`lib/database-context.ts`).
 *
 * SAFE-4 (Bulk Operations) — one lock, once, in order. Every stock writer locks its products FIRST, sorted by id
 * (`lockProductStock`, `stock-lock.ts`). The operation used to take the same product locks one unit at a time, in the
 * order of its units (each master price locks its product; each row update locks its row), and held them to the commit:
 * a multi-product stock writer holding one product and waiting for another could meet it in the opposite order — a
 * deadlock, and one deadlock restarts the whole operation. Now the transaction's first lock takes every product of
 * every family the operation names, in ONE sorted `lockProductStock`: a stock writer waits once, at its first
 * statement, and the two never wait on each other. A unit can reach its whole family (a parent's cascade, family
 * writes), so the whole family is locked.
 *
 * And a limit on how long that lock is held (lead ruling, 2026-12-08: a sale must never fail because of a bulk save).
 * Measured on a real PostgreSQL: a 400-product master price fill held its products for 15–18 s, while a stock writer's
 * transaction gives up after 5 s (Prisma's default). So one request may hold at most `BULK_SAVE_MAX_CASCADE_PRODUCTS`
 * products whose changes reach their listings (a master price, a shared or translated text; a parent's `cascade`
 * counts its children), OR any number inside ONE family (a studio save is one family: its behaviour does not change).
 * Above it the operation is refused whole (422 `CASCADE_PART_TOO_BIG`, nothing saved); the bulk page sends such
 * operations in parts of whole families. The reach count keeps the same limit (it holds the same locks).
 */
import { randomUUID } from 'node:crypto'
import prisma from '../../db.js'
import { activeDatabaseTransaction, inDatabaseTransaction, inSavepoint } from '../../lib/database-context.js'
import { lockProductStock } from '../stock-lock.js'
import type { Prisma } from '@prisma/client'
import { applyProductBulkEdits, ProductBulkError, type ProductBulkContext, type ProductBulkInput } from './bulk-edit.service.js'
import { platformBatchGroup, UnsupportedPlatformBatch, writePlatformBatch } from './bulk-edit-platform-batch.js'
import { EbayFamilyClearOperation } from './ebay-family-clear.js'
import { ContentReceiptLedger } from '../pim/content-version-receipts.js'
import { collectContentReceipts, readFinalContentPairs } from '../pim/content-version-receipt-capture.js'
import { applyWithStamps, SHEET_SAVE_RESTARTS } from './sheet-stamp-door.js'
import { addTally, countSendsInto, emptyTally, sendsOf, type OutboundSends, type OutboundTally } from '../outbound-tally.js'

/** A 500-row fill of 2 languages is 1,000 units; anything far beyond a sheet's page is not a sheet operation. */
export const BULK_SAVE_MAX_UNITS = 2_000
export const BULK_SAVE_MAX_CHANGES = 10_000
/** One operation may hold many rows; the row writer's own 60 s bound was set for one row. */
const BULK_SAVE_TIMEOUT_MS = 120_000
/**
 * SAFE-3 — rows for live listings one operation may queue. Amazon sends price, quantity and content patches through one
 * rate bucket per account, and eBay through one: past this many, the stock sends of the next hour wait behind it.
 */
export const BULK_SAVE_MAX_LIVE_PUSHES = 2_000
/**
 * SAFE-4 — products whose changes reach their listings one request may hold (unless they are all one family). Sized so
 * the lock stays far under a stock writer's 5 s: 25 measured on this machine in the PR, production is slower per query.
 */
export const BULK_SAVE_MAX_CASCADE_PRODUCTS = 25

export interface BulkSaveUnit extends ProductBulkInput {
  /** The client's name for this unit (row + destination); echoed back so the client needs no ordering contract. */
  key: string
}

export interface BulkSaveInput {
  /** The client's id for this operation (also its Idempotency-Key); echoed back. */
  operationId?: string
  /** SAFE-2 — `false`: a channel change on a product with no listing there is refused; no draft is started. */
  startDrafts?: boolean
  /** HIST-2b — which page sent the save (`BULK_SAVE_SOURCES`), stored on every BulkOperation row; absent: null. */
  source?: BulkSaveSource
  units: BulkSaveUnit[]
}

/** HIST-2b — the pages that send a sheet save, by name (History › Edits shows them as From). */
export const BULK_SAVE_SOURCES = ['studio', 'bulk-operations'] as const
export type BulkSaveSource = typeof BULK_SAVE_SOURCES[number]

export interface BulkSaveUnitResult {
  key: string
  /** What this unit's own `PATCH /api/products/bulk` would have answered. */
  status: number
  body: Record<string, unknown>
}

export interface BulkSaveResult {
  /** The client's operation id, else the one made for this operation (stamped on its `BulkOperation` rows). */
  operationId: string
  /** Units that committed (their `body.errors` may still refuse single cells, exactly as a 200 PATCH can). */
  saved: number
  /** Units that were undone and answered with a refusal. */
  failed: number
  elapsedMs: number
  /** SAFE-2 — what the saved units sent to the channels: queued · held · refused (and why); SAFE-3 — on how many live listings and markets. */
  sends: OutboundSends
  units: BulkSaveUnitResult[]
}

/** SAFE-3 — what an operation WOULD do (`countProductBulkSaveReach`): the save's own answer, with nothing kept. */
export interface BulkSaveReach extends BulkSaveResult {
  rehearsal: true
  /** `BULK_SAVE_MAX_LIVE_PUSHES`: the save of this operation is refused when `sends.queued` is above it. */
  livePushCap: number
  overCap: boolean
}

export class BulkSaveError extends Error {
  constructor(readonly statusCode: number, readonly details: Record<string, unknown>) {
    super(typeof details.error === 'string' ? details.error : 'Bulk save failed')
  }
}

/** Shape check only: every unit's CONTENT is judged by the row writer, which owns those rules. */
export function parseBulkSaveInput(body: unknown): BulkSaveInput {
  const input = body as { operationId?: unknown; startDrafts?: unknown; source?: unknown; units?: unknown } | null
  if (!input || typeof input !== 'object') throw new BulkSaveError(400, { error: 'Send { units: [...] }.' })
  if (input.operationId !== undefined && (typeof input.operationId !== 'string' || !input.operationId.trim() || input.operationId.length > 200)) {
    throw new BulkSaveError(400, { error: 'operationId must be a short non-empty string, or be omitted.' })
  }
  if (input.startDrafts !== undefined && typeof input.startDrafts !== 'boolean') throw new BulkSaveError(400, { error: 'startDrafts must be true or false, or be omitted.' })
  if (input.source !== undefined && !(BULK_SAVE_SOURCES as readonly unknown[]).includes(input.source)) {
    throw new BulkSaveError(400, { error: `source must be ${BULK_SAVE_SOURCES.map((v) => `'${v}'`).join(' or ')}, or be omitted.` })
  }
  if (!Array.isArray(input.units) || input.units.length === 0) throw new BulkSaveError(400, { error: 'units must be a non-empty array.' })
  if (input.units.length > BULK_SAVE_MAX_UNITS) {
    throw new BulkSaveError(413, { error: `One save may hold at most ${BULK_SAVE_MAX_UNITS} rows; this one has ${input.units.length}.` })
  }
  const keys = new Set<string>()
  let changes = 0
  for (const [index, raw] of input.units.entries()) {
    const unit = raw as { key?: unknown; changes?: unknown } | null
    if (!unit || typeof unit !== 'object') throw new BulkSaveError(400, { error: `units[${index}] must be an object.` })
    if (typeof unit.key !== 'string' || !unit.key.trim()) throw new BulkSaveError(400, { error: `units[${index}].key must be a non-empty string.` })
    if (keys.has(unit.key)) throw new BulkSaveError(400, { error: `units[${index}].key "${unit.key}" is used twice.` })
    keys.add(unit.key)
    if (!Array.isArray(unit.changes) || unit.changes.length === 0) throw new BulkSaveError(400, { error: `units[${index}].changes must be a non-empty array.` })
    changes += unit.changes.length
  }
  if (changes > BULK_SAVE_MAX_CHANGES) {
    throw new BulkSaveError(413, { error: `One save may hold at most ${BULK_SAVE_MAX_CHANGES} cells; this one has ${changes}.` })
  }
  return {
    operationId: typeof input.operationId === 'string' ? input.operationId : undefined,
    ...(typeof input.startDrafts === 'boolean' ? { startDrafts: input.startDrafts } : {}),
    ...(input.source !== undefined ? { source: input.source as BulkSaveSource } : {}),
    units: input.units as BulkSaveUnit[],
  }
}

/**
 * A saved unit of facts only, guarded by the caller's token on the Product (`versionOf: 'product'` with the version read
 * back): the row writer's compare-and-swap passed at that token, so the Product held it when the unit began. A formula
 * the facts fed then wrote content after the fact had moved the Product; its receipts start from the caller's token.
 * A unit with content edits proves its own owners where it writes them (`content-bulk-write.ts`).
 */
function proveFactOwner(ledger: ContentReceiptLedger, unit: ProductBulkInput, body: Record<string, unknown>): void {
  const productId = unit.changes[0]?.id
  if (ledger.isEmpty || unit.expectedVersion === undefined || !productId || body.versionOf !== 'product' || typeof body.currentVersion !== 'number' || !((body.updated as number) > 0)) return
  if (unit.changes.some(change => change.id !== productId || change.contentAddress !== undefined)) return
  ledger.ownerVerifiedAt({ kind: 'product', id: productId }, unit.expectedVersion)
}

/** SAFE-3 — the cap's refusal. The count stops at the first row past the cap, so the words say "more than". */
function livePushCapError(): BulkSaveError {
  const cap = BULK_SAVE_MAX_LIVE_PUSHES.toLocaleString('en-GB')
  return new BulkSaveError(422, {
    code: 'LIVE_PUSH_CAP',
    error: `This change sends more than ${cap} updates to live listings. One change may send at most ${cap}. Nothing was saved. Split it into smaller changes.`,
    livePushCap: BULK_SAVE_MAX_LIVE_PUSHES,
    nothingSaved: true,
  })
}

/** Thrown at the end of a rehearsal: it rolls the whole transaction back on purpose and carries the answers out. */
class Rehearsal extends Error {
  constructor(readonly units: BulkSaveUnitResult[]) { super('A rehearsal is rolled back on purpose.') }
}

type BulkChange = ProductBulkInput['changes'][number]
/** A change that reaches the product's following listings: the master price, or a shared or translated text (not a listing's own pin). */
const reachesListings = (change: BulkChange) => change.field === 'basePrice' || change.contentAddress?.tier === 'source' || change.contentAddress?.tier === 'language'

/**
 * SAFE-4 — before any unit writes (see the header): refuse a part too big to hold, then lock every product of every family
 * the units name, in ONE sorted statement.
 */
async function lockOperationFamilies(units: readonly ProductBulkInput[]): Promise<void> {
  // A malformed cell (not an object) is the row writer's to refuse inside its own unit: it never fails the operation here.
  const changes = units.flatMap(unit => Array.isArray(unit.changes) ? unit.changes : []).filter((change): change is BulkChange => !!change && typeof change === 'object')
  const named = [...new Set(changes.map(change => change.id))].filter((id): id is string => typeof id === 'string' && id.length > 0)
  if (!named.length) return
  const roots = [...new Set((await prisma.product.findMany({ where: { id: { in: named } }, select: { id: true, parentId: true } })).map(row => row.parentId ?? row.id))]
  const family = await prisma.product.findMany({ where: { OR: [{ id: { in: roots } }, { parentId: { in: roots } }] }, select: { id: true, parentId: true } })
  if (roots.length > 1) {
    const reaching = new Set<string>()
    for (const change of changes.filter(reachesListings)) {
      reaching.add(change.id)
      if (change.cascade) for (const member of family) if (member.parentId === change.id) reaching.add(member.id)
    }
    if (reaching.size > BULK_SAVE_MAX_CASCADE_PRODUCTS) {
      throw new BulkSaveError(422, {
        code: 'CASCADE_PART_TOO_BIG',
        error: `This change sends prices or shared text to the listings of ${reaching.size} products in ${roots.length} families. One change may do that for at most ${BULK_SAVE_MAX_CASCADE_PRODUCTS} products, or for one family of any size. Nothing was saved. Split it into smaller changes.`,
        limit: BULK_SAVE_MAX_CASCADE_PRODUCTS,
        products: reaching.size,
        families: roots.length,
        nothingSaved: true,
      })
    }
  }
  await lockProductStock(activeDatabaseTransaction() as Prisma.TransactionClient, family.map(row => row.id))
}

/** The error a unit answers when the writer failed in a way it did not name (logged with the unit's key). */
const UNEXPECTED = 'This row could not be saved. The other rows of this change were saved; try this row again.'

export function applyProductBulkSave(input: BulkSaveInput, callerContext: ProductBulkContext): Promise<BulkSaveResult> {
  return saveOrRehearse(input, callerContext, false)
}

/** SAFE-3 — run the operation, count what it reaches, keep nothing (see the header). The cap does not refuse it: it says so. */
export async function countProductBulkSaveReach(input: BulkSaveInput, callerContext: ProductBulkContext): Promise<BulkSaveReach> {
  // Inside a caller's transaction the operation would join it, and the rehearsal's throw could not roll its writes back.
  if (activeDatabaseTransaction()) throw new Error('A reach count runs in its own transaction: it rolls that transaction back.')
  const result = await saveOrRehearse(input, callerContext, true)
  return { ...result, rehearsal: true, livePushCap: BULK_SAVE_MAX_LIVE_PUSHES, overCap: result.sends.queued > BULK_SAVE_MAX_LIVE_PUSHES }
}

async function saveOrRehearse(input: BulkSaveInput, callerContext: ProductBulkContext, rehearse: boolean): Promise<BulkSaveResult> {
  const t0 = Date.now()
  const operationId = input.operationId ?? randomUUID()
  const context: ProductBulkContext = {
    ...callerContext, operationId,
    ...(input.startDrafts !== undefined ? { startDrafts: input.startDrafts } : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
  }
  let tally = emptyTally()
  let markets = 0
  /** A held unit's (or batch's) count joins the operation's; past the cap a save stops here and rolls back whole. */
  const keep = (from: OutboundTally) => {
    addTally(tally, from)
    if (!rehearse && tally.queued > BULK_SAVE_MAX_LIVE_PUSHES) throw livePushCapError()
  }
  const run = () => inDatabaseTransaction(prisma, async () => {
    // Built inside the transaction: a restarted attempt starts from an empty list.
    const results: BulkSaveUnitResult[] = []
    tally = emptyTally()
    markets = 0
    // SAFE-4 — before any unit writes: the part's size, then the operation's products, once, in id order.
    await lockOperationFamilies(input.units)
    const familyOperation = new EbayFamilyClearOperation()
    const replyOwners = new Map<string, string>()
    // Each saved unit's content writes (built inside this attempt, so a restarted attempt starts with none).
    const ledgers = new Map<BulkSaveUnitResult, ContentReceiptLedger>()
    for (let index = 0; index < input.units.length; index++) {
      // Once a family clear has moved sibling owners, later units need their original per-owner proof.
      // The no-clear path retains its existing independent set-write batch.
      const group = familyOperation.hasEffects ? [] : platformBatchGroup(input.units, index)
      if (group.length) {
        const batchTally = emptyTally()
        const batch = await inSavepoint(() => countSendsInto(batchTally, async () => {
          let prepared: BulkSaveUnitResult[] | undefined
          await applyProductBulkEdits({ ...group[0], expectedVersion: undefined, changes: group.flatMap(unit => unit.changes) },
            { ...context, contentPerRow: true, ifMatch: undefined, formulaWriteToken: undefined, formulaCascade: false }, async plan => {
              prepared = await writePlatformBatch(group, plan, context)
              return { success: true, updated: plan.changes.length }
            })
          if (!prepared) throw new UnsupportedPlatformBatch('The row writer did not prepare this group.')
          return prepared
        }))
        if ('value' in batch) {
          keep(batchTally)
          results.push(...batch.value)
          index += group.length - 1
          continue
        }
        if (!(batch.error instanceof UnsupportedPlatformBatch) && !(batch.error instanceof ProductBulkError && batch.error.statusCode < 500)) {
          context.logger.warn({ err: batch.error }, '[products/bulk-save] batch rolled back; retrying its original units separately')
        }
        // Savepoint rollback restores reads and commit effects too. Preserve every original unit/token for fallback.
        // Do not retry an unsupported suffix on every row of the same group.
        for (const { key, ...unit } of group) results.push(await saveUnit(key, unit))
        index += group.length - 1
        continue
      }
      const { key, ...unit } = input.units[index]
      results.push(await saveUnit(key, unit))
    }
    // SAFE-3 — on how many markets the live listings are (one read, inside this transaction: a rehearsal sees them too).
    markets = tally.live.size === 0 ? 0 : new Set((await prisma.channelListing.findMany({ where: { id: { in: [...tally.live] } }, select: { channel: true, marketplace: true } }))
      .map(listing => `${listing.channel}:${listing.marketplace}`)).size
    // A rehearsal has its count: roll everything back now (nothing below is needed to answer it).
    if (rehearse) throw new Rehearsal(results)
    async function saveUnit(key: string, unit: ProductBulkInput): Promise<BulkSaveUnitResult> {
      const unitContext = { ...context, contentPerRow: true, ifMatch: undefined, formulaWriteToken: undefined, formulaCascade: false }
      // Each try of the unit (a stamped unit may try twice, `sheet-stamp-door.ts`) has its own family fork and ledger: kept
      // only when its savepoint held, so a refused try contributes nothing.
      let pendingFamily = familyOperation.fork()
      let ledger = new ContentReceiptLedger()
      let unitTally = emptyTally()
      let tried = unit
      const outcome = await applyWithStamps(unit, unitContext, (attempt) => {
        pendingFamily = familyOperation.fork()
        ledger = new ContentReceiptLedger()
        unitTally = emptyTally()
        tried = attempt
        return countSendsInto(unitTally, () => collectContentReceipts(ledger, () => applyProductBulkEdits(attempt, { ...unitContext, ebayFamilyOperation: pendingFamily })))
      })
      if ('value' in outcome) {
        const body = outcome.value as Record<string, unknown>
        const result = { key, status: 200, body: outcome.writtenAt === undefined ? body : { ...body, writtenAt: outcome.writtenAt } }
        if (!unit.dryRun) {
          keep(unitTally)
          familyOperation.commit(pendingFamily)
          if (pendingFamily.answerListingId) replyOwners.set(key, pendingFamily.answerListingId)
          proveFactOwner(ledger, tried, result.body)
          if (!ledger.isEmpty) ledgers.set(result, ledger)
        }
        return result
      }
      const error = outcome.error
      if (error instanceof ProductBulkError && error.statusCode < 500) {
        return { key, status: error.statusCode, body: error.details }
      }
      // Rolled back to its savepoint, so the client may say "not saved" (never "unknown"); the raw text stays in `detail`.
      context.logger.error({ err: error, unit: key }, '[products/bulk-save] a unit failed unexpectedly and was rolled back')
      const detail = error instanceof ProductBulkError ? String(error.details.message ?? error.message) : error instanceof Error ? error.message : String(error)
      return { key, status: 500, body: { error: UNEXPECTED, detail, nothingSaved: true } }
    }
    // After every unit, still inside the transaction: each receipt's final pair, one read per table for all units.
    if (ledgers.size) {
      const finalOf = await readFinalContentPairs([...ledgers.values()].flatMap(ledger => ledger.identities()))
      for (const [result, ledger] of ledgers) {
        // A receipt is never needed to save: one that cannot be completed is withheld (the sheet keeps its old pairs,
        // which refuse until it reads), never allowed to fail the operation.
        try { result.body.contentVersionReceipts = ledger.receipts(finalOf) }
        catch (error) { context.logger.warn({ err: error, unit: result.key }, '[products/bulk-save] content receipts withheld') }
      }
    }
    if (familyOperation.hasEffects) {
      const versions = new Map((await prisma.channelListing.findMany({ where: { id: { in: familyOperation.affectedListingIds() } }, select: { id: true, version: true } }))
        .map(row => [row.id, row.version]))
      for (const result of results) if (result.status === 200) {
        const owner = replyOwners.get(result.key), version = owner ? versions.get(owner) : undefined
        if (version !== undefined && result.body.versionOf === 'channelListing') result.body.currentVersion = version
        if (Array.isArray(result.body.familyListings)) result.body.familyListings = result.body.familyListings.map(row => {
          const receipt = row as { listingId: string; version: number }
          return versions.has(receipt.listingId) ? { ...receipt, version: versions.get(receipt.listingId) } : receipt
        })
      }
    }
    return results
  }, { timeoutMs: BULK_SAVE_TIMEOUT_MS, memoReads: true, restarts: SHEET_SAVE_RESTARTS })
  const units = rehearse
    ? await run().then(() => { throw new Error('A rehearsal must roll back.') }, (error: unknown) => { if (error instanceof Rehearsal) return error.units; throw error })
    : await run()
  const failed = units.filter(unit => unit.status >= 400).length
  return { operationId, saved: units.length - failed, failed, elapsedMs: Date.now() - t0, sends: sendsOf(tally, markets), units }
}
