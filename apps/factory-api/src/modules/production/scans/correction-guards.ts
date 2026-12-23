import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { movedIntoAt, standingForStart } from '@nexus/factory-domain/production/baskets/place'
import { guardFindings, type GuardFinding } from '@nexus/factory-domain/production/guards/rules'
import type { Counts, ScanFact } from '@nexus/factory-domain/production/scans/rules'
import { basketInCommand } from '../baskets/second-done'
import { guardSettingsFor } from '../guards/store'
import { lookBeforeMore } from './hooks/checklist'
import type { OperationRow, Reader } from './store'

/**
 * owr-s5-ov-c3 (BLOCKS.md C38, a BUG: "corrections are judged by W1's strict caps over the work order's operations; they ignore the
 * site's FREE/WARN rules, the basket's own route and the TL override") — a correction is judged as the report itself is
 * (production/guards, B-W2b-46; owb-fl2's route and place): the site's checks before a scan counts (ProductionSettings.quantityGuard,
 * skippedOperationRule: FREE / WARN / STRICT) over the BASKET's route (its route edits: a skipped step is no step), and a basket a hand
 * move had put INTO the target's step when it was reported (factory-domain baskets/place movedIntoAt) is capped by its own garments.
 *
 *   ask       never held by them: a request, not a count (scans.ts; W1's strict caps no longer refuse it either)
 *   approve   (corrections.ts) STRICT findings hold the approval until the approver — a team leader with their PIN, or the office with
 *             production.scan.correct: the people who override a held report — passes them with a reason (the override kit, the
 *             findings' own codes PREVIOUS_NOT_REPORTED / MORE_THAN_PASSED / LESS_THAN_TAKEN); WARN findings let it count and tell the
 *             team leaders (guards/checks recordGuards, as a report); FREE: nothing
 * More good garments at a Quality step where nobody looked at the garment (a report of bad ones asks nobody) hold it the same way.
 * The line check (WRONG_BUNDLE) is the report's own (where it was scanned): a correction does not ask it again. More than the bundle's
 * own (live) garments stays refused, in W1's words (factory-domain scans/rules correctionCountsRefusal `guarded`); four eyes stay hard.
 */

export interface CorrectionGuards {
  /** STRICT findings, as the override kit's warnings (passed with a reason). */
  readonly checks: readonly CheckResult[]
  /** WARN findings: the correction counts, the team leaders are told. */
  readonly flagged: readonly GuardFinding[]
  /** What reached the target's step (the record's cap). */
  readonly cap: number
}

const NO_LINES = { station: null, workOrder: null, lineHasKind: false } as const

/** The site's checks of a correction of `target` to `counts`, on the reader given (a command's tx, or a client before the PIN). */
export async function correctionGuards(
  db: Reader,
  input: {
    readonly siteId: string
    readonly workOrder: { readonly id: string; readonly number: string; readonly styleId: string; readonly companyId: string }
    /** The bundle and its live garments (bundles/flow). */
    readonly bundle: { readonly id: string; readonly code: string; readonly quantity: number }
    readonly operations: readonly OperationRow[]
    /** The flow's standing scans. */
    readonly standing: ReadonlyMap<string, ScanFact>
    readonly target: ScanFact
    readonly counts: Counts
  },
): Promise<CorrectionGuards> {
  const basket = await basketInCommand(db, input.bundle.id, input.operations, input.standing)
  const operation = basket.route.find((entry) => entry.id === input.target.workOrderOperationId) ?? input.operations.find((entry) => entry.id === input.target.workOrderOperationId)
  if (!operation) return { checks: [], flagged: [], cap: input.bundle.quantity }
  // Steps after this one that the basket goes through again took what the old count passed: they count anew, so they hold nothing.
  const again = standingForStart(basket.route, input.standing, input.bundle.id, basket.moves)
  const standing = new Map([...input.standing].filter(([key, scan]) => again.has(key) || (basket.route.find((entry) => entry.id === scan.workOrderOperationId)?.seq ?? 0) <= operation.seq))
  const result = guardFindings({
    operations: basket.route,
    operation,
    bundleId: input.bundle.id,
    bundle: { code: input.bundle.code, quantity: input.bundle.quantity },
    workOrder: input.workOrder,
    standing,
    counts: input.counts,
    settings: await guardSettingsFor(db, input.siteId),
    lines: NO_LINES,
    movedInto: movedIntoAt(basket.route, input.standing, input.bundle.id, basket.moves, input.target),
  })
  const look = await lookBeforeMore(db, { workOrder: input.workOrder, route: basket.route, operationId: operation.id, bundleId: input.bundle.id, moves: basket.moves }, { was: input.target.goodQuantity, now: input.counts.good })
  return {
    checks: [...result.findings.filter((finding) => finding.mode === 'STRICT').map((finding) => ({ code: finding.refusal.code, words: finding.refusal.message, overridable: true })), ...look],
    flagged: result.findings.filter((finding) => finding.mode === 'WARN'),
    cap: result.cap,
  }
}
