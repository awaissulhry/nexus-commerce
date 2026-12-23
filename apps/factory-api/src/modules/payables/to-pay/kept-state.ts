import type { KeptFacts } from '@nexus/factory-domain/payables/to-pay/claims'
import type { CommandTools } from '../../../core/command'
import { inOrder, nextStep } from '../history'
import type { Reader } from '../store'

/**
 * What was kept back for a claim of broken goods when an invoice was paid less it, as the claim's own history says it (no column: each step is a
 * row of who, when and how much). Read under the claim's row lock before anything changes it (./claims.ts lockClaims), in the order of the steps, never
 * of the clock (../history.ts). And each step is only of its own payment, and of its own credit note.
 *
 *   TAKEN     the claim's sum was kept back from the payment of an invoice
 *   BACK      that payment was taken back: nothing is kept any more
 *   SETTLED   the supplier's credit note for the claim is settled with that payment
 *   UNSETTLED that credit note was for something else: what was kept back waits again
 *   DONE      a person said that what stayed open is paid (or came in): the rest beside the credit note, or all of it when none comes
 *   UNDONE    that word was taken back
 */
export const KEPT_ACTIONS = { TAKEN: 'payables.claimTakenOff', BACK: 'payables.claimPutBack', SETTLED: 'payables.claimKeptSettled', UNSETTLED: 'payables.claimKeptUnsettled', DONE: 'payables.claimRestDone', UNDONE: 'payables.claimRestUndone' } as const
export const CLAIM_RECORD = 'SupplierClaim'
/** The place of the next step in a claim's history, under the claim's row lock. */
export const keptStep = (tools: Pick<CommandTools, 'tx'>, claimId: string): Promise<number> => nextStep(tools, CLAIM_RECORD, claimId, Object.values(KEPT_ACTIONS))

export interface Kept extends KeptFacts {
  readonly claimId: string
  readonly invoiceId: string
  readonly since: string
  readonly creditId: string | null
}

/** A money value in a history row: marked with its grain (money/marked markMoney). */
const cents = (value: unknown): number | null => {
  const plain = value !== null && typeof value === 'object' ? (value as { value?: unknown }).value : value
  return typeof plain === 'number' && Number.isSafeInteger(plain) ? plain : null
}

/** What stands kept back for each of these claims; none: nothing was, or the payment went back. */
export async function keptOf(db: Reader, claimIds: readonly string[]): Promise<Map<string, Kept>> {
  const kept = new Map<string, Kept>()
  if (claimIds.length === 0) return kept
  const rows = await db.auditLog.findMany({ where: { recordType: CLAIM_RECORD, recordId: { in: [...claimIds] }, action: { in: Object.values(KEPT_ACTIONS) } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, action: true, at: true, after: true } })
  for (const row of inOrder(rows)) {
    const after = (row.after ?? {}) as { supplierInvoiceId?: unknown; kept?: unknown; creditNoteId?: unknown; credited?: unknown }
    const now = kept.get(row.recordId)
    if (row.action === KEPT_ACTIONS.TAKEN) {
      const amount = cents(after.kept)
      if (typeof after.supplierInvoiceId === 'string' && amount !== null) kept.set(row.recordId, { claimId: row.recordId, invoiceId: after.supplierInvoiceId, amount, since: row.at.toISOString(), creditId: null, credited: null, done: false })
    } else if (!now || after.supplierInvoiceId !== now.invoiceId) continue
    else if (row.action === KEPT_ACTIONS.BACK) kept.delete(row.recordId)
    else if (row.action === KEPT_ACTIONS.SETTLED) kept.set(row.recordId, { ...now, creditId: typeof after.creditNoteId === 'string' ? after.creditNoteId : null, credited: cents(after.credited) })
    else if (row.action === KEPT_ACTIONS.UNSETTLED) {
      if (after.creditNoteId === now.creditId) kept.set(row.recordId, { ...now, creditId: null, credited: null })
    } else kept.set(row.recordId, { ...now, done: row.action === KEPT_ACTIONS.DONE })
  }
  return kept
}

/** The same for every claim of these suppliers, in these companies. */
export async function keptOfSuppliers(db: Reader, sides: readonly { readonly companyId: string; readonly partyId: string }[]): Promise<Kept[]> {
  if (sides.length === 0) return []
  const claims = await db.supplierClaim.findMany({ where: { partyId: { in: [...new Set(sides.map((side) => side.partyId))] }, companyId: { in: [...new Set(sides.map((side) => side.companyId))] } }, select: { id: true }, orderBy: { id: 'asc' } })
  return [...(await keptOf(db, claims.map((claim) => claim.id))).values()]
}
