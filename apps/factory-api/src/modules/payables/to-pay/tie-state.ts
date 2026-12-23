import { inOrder } from '../history'
import type { Reader } from '../store'
import { RECORD } from '../store'

/**
 * What was said about a supplier's credit note and the claims it may be for, as its own history keeps it (no column but the claim it names now):
 *
 *   TIED     it is for this claim: a person said it, or the app did by itself (`byItself`: supplier, order and sum are the same)
 *   UNTIED   it was not: the tie is taken off, and what it closed is open again
 *   NOT_FOR  a person said that it is not for this claim, before anybody tied it
 */
export const TIE_ACTIONS = { TIED: 'payables.settleClaim', UNTIED: 'payables.untieClaim', NOT_FOR: 'payables.notForClaim' } as const

export interface Tie {
  readonly claimId: string
  readonly byItself: boolean
  /** The tie closed the claim (false: it was closed before the credit note came). */
  readonly claimClosed: boolean
  readonly byId: string
}
export interface Said {
  /** The tie that stands, or the last one that stood. */
  readonly tie: Tie | null
  /** The claims it is not for. */
  readonly notFor: ReadonlySet<string>
}
const NOTHING: Said = { tie: null, notFor: new Set() }

/** What was said about each of these credit notes. */
export async function saidOf(db: Reader, creditIds: readonly string[]): Promise<(creditId: string) => Said> {
  const said = new Map<string, { tie: Tie | null; notFor: Set<string> }>()
  if (creditIds.length > 0) {
    const rows = await db.auditLog.findMany({ where: { recordType: RECORD, recordId: { in: [...creditIds] }, action: { in: Object.values(TIE_ACTIONS) } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, action: true, actorId: true, after: true } })
    for (const row of inOrder(rows)) {
      const after = (row.after ?? {}) as { supplierClaimId?: unknown; byItself?: unknown; claimClosed?: unknown }
      if (typeof after.supplierClaimId !== 'string') continue
      const now = said.get(row.recordId) ?? { tie: null, notFor: new Set<string>() }
      if (row.action === TIE_ACTIONS.TIED) {
        now.tie = { claimId: after.supplierClaimId, byItself: after.byItself === true, claimClosed: after.claimClosed === true, byId: row.actorId }
        now.notFor.delete(after.supplierClaimId)
      } else now.notFor.add(after.supplierClaimId)
      said.set(row.recordId, now)
    }
  }
  return (creditId) => said.get(creditId) ?? NOTHING
}
