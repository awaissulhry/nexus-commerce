/**
 * HIST-3 (Bulk Operations, 2026-12-08) — a roll back puts back only what still holds the run's value.
 *
 * 🔴 WHAT WAS WRONG (P3 P1-8). `rollbackBulkActionJob` wrote every item's `beforeState` back with no check: a price
 * set by hand after the run was overwritten by the run's old price and sent to every channel; a stock roll back
 * computed its change from the stale `Product.totalStock` and booked it as an adjustment, so the sales made since
 * the run came back as stock (oversold); and every write was recorded under the robot name `bulk-action-rollback`.
 *
 * Now, for each item the run changed, the roll back compares the product's value NOW with the value the run SET
 * (`afterState`):
 *   - the same  → the value the run replaced (`beforeState`) is put back;
 *   - different → the item is left as it is and listed with the reason ("changed since this run");
 *   - no record of either value (an old row) → left as it is: nothing can prove it still holds the run's value.
 * A stock run is never rolled back: stock moved since (sales, returns, counts) — count it instead.
 *
 * Pure: the service reads the rows and writes; this file decides. The same decision runs for the preview and, again
 * under the product's lock, for each write.
 */
import { transferCanonical } from '@nexus/shared/catalog-transfer'

/** The run types a roll back can put back. A stock run is refused (`STOCK_ROLLBACK_REFUSAL`). */
export const ROLLBACK_TYPES: ReadonlySet<string> = new Set(['PRICING_UPDATE', 'STATUS_UPDATE', 'ATTRIBUTE_UPDATE'])

/** A stock run is never rolled back. */
export const STOCK_ROLLBACK_REFUSAL = 'Stock moved since — count it instead.'

/** A status roll back changes the Nexus status only (master-status.service.ts): the channels keep what they show. */
export const STATUS_ROLLBACK_NOTE = 'Nexus status only — channels unchanged.'

/** Why a run cannot be rolled back at all, in plain words; `null` when it can. */
export function rollbackRefusal(job: {
  status: string
  rollbackJobId: string | null
  isRollbackable: boolean
  actionType: string
}): string | null {
  if (job.rollbackJobId) return 'This run was already rolled back.'
  if (!job.isRollbackable) return 'A roll back cannot itself be rolled back.'
  if (job.actionType === 'INVENTORY_UPDATE') return STOCK_ROLLBACK_REFUSAL
  if (!ROLLBACK_TYPES.has(job.actionType)) return 'This kind of run cannot be rolled back.'
  if (job.status !== 'COMPLETED' && job.status !== 'PARTIALLY_COMPLETED') return 'Only a finished run can be rolled back.'
  return null
}

type State = Record<string, unknown> | null | undefined

const asState = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

/** The one value an item's state holds for its run type (an attribute's value under its own name). */
export function stateValue(actionType: string, state: State): unknown {
  const s = asState(state)
  if (!s) return undefined
  if (actionType === 'PRICING_UPDATE') return 'basePrice' in s ? s.basePrice : undefined
  if (actionType === 'STATUS_UPDATE') return 'status' in s ? s.status : undefined
  if (actionType === 'ATTRIBUTE_UPDATE') return 'value' in s ? s.value : undefined
  return undefined
}

/** The attribute an ATTRIBUTE_UPDATE item changed; `null` when the item kept none. */
export function stateAttribute(state: State): string | null {
  const name = asState(state)?.attributeName
  return typeof name === 'string' && name.length > 0 ? name : null
}

const cents = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 100) : Number.NaN
}

/** Two values of one run type are the same value (a price to the cent; anything else as canonical JSON). */
export function sameValue(actionType: string, a: unknown, b: unknown): boolean {
  if (actionType === 'PRICING_UPDATE') {
    const x = cents(a)
    const y = cents(b)
    return x === y && !Number.isNaN(x as number)
  }
  return transferCanonical(a ?? null) === transferCanonical(b ?? null)
}

const STATUS_WORDS: Record<string, string> = { ACTIVE: 'Active', INACTIVE: 'Inactive', DRAFT: 'Draft' }

/** A value as a reason sentence shows it. */
export function shownValue(actionType: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty'
  if (actionType === 'PRICING_UPDATE') {
    const n = Number(value)
    return Number.isFinite(n) ? n.toFixed(2) : String(value)
  }
  if (actionType === 'STATUS_UPDATE' && typeof value === 'string') return STATUS_WORDS[value] ?? value
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 57)}…` : value
  const text = JSON.stringify(value)
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

export type RollbackVerdict = {
  /** True: `value` goes back. False: the item is left as it is, for `reason`. */
  putBack: boolean
  /** The product's value now. */
  now: unknown
  /** The value the roll back puts back (the one the run replaced). */
  value: unknown
  reason: string | null
}

/**
 * The decision for one item the run changed: put back the value it replaced, or leave it and say why.
 * `now` is the product's state read the same way the run recorded its own (`extractItemState`).
 */
export function rollbackVerdict(actionType: string, before: State, after: State, now: State): RollbackVerdict {
  const nowValue = stateValue(actionType, now)
  const oldValue = stateValue(actionType, before)
  const setValue = stateValue(actionType, after)
  const left = (reason: string): RollbackVerdict => ({ putBack: false, now: nowValue, value: oldValue, reason })

  if (!asState(before) || !asState(after) || oldValue === undefined || setValue === undefined) {
    return left('This run kept no record of the value it replaced — left as it is.')
  }
  if (actionType === 'ATTRIBUTE_UPDATE') {
    const name = stateAttribute(before)
    if (!name || stateAttribute(after) !== name) return left('This run kept no record of the field it changed — left as it is.')
  }
  if (sameValue(actionType, oldValue, setValue)) return left('This run did not change it — nothing to put back.')
  if (!sameValue(actionType, nowValue, setValue)) {
    if (sameValue(actionType, nowValue, oldValue)) return left('It already holds the old value — nothing to put back.')
    return left(
      `Changed since this run (now ${shownValue(actionType, nowValue)}; the run set ${shownValue(actionType, setValue)}) — left as it is.`,
    )
  }
  return { putBack: true, now: nowValue, value: oldValue, reason: null }
}

/** The field a run changed, as History names it. */
export function rollbackField(actionType: string, before: State): string {
  if (actionType === 'PRICING_UPDATE') return 'Base price'
  if (actionType === 'STATUS_UPDATE') return 'Status'
  return stateAttribute(before) ?? 'Attribute'
}
