import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { MoveFact } from '@nexus/factory-domain/production/baskets/place'
import type { RouteMarks } from '@nexus/factory-domain/production/baskets/route'
import { checklistHold, openSteps } from '@nexus/factory-domain/production/checklists/rules'
import { notCheckedRefusal, signAgainRefusal, waitsForInspectionRefusal } from '@nexus/factory-domain/quality/final/lots'
import type { ScanOperation, ScanRefusal } from '@nexus/factory-domain/production/scans/rules'
import { firstLookCheck, packPointsCheck, passStepOf, pointsTicked, tileDone } from '@nexus/factory-domain/quality/final/tiles'
import { lookFirstRefusal } from '@nexus/factory-domain/quality/release/basket'
import type { CommandTools } from '../../../../core/command'
import { passChecks } from '../../../../platform/overrides/overrides'
import type { CheckWay } from '../../../quality/final/basket-check'
import { inspectionStateOf } from '../../../quality/final/waits-inspection'
import { refuse } from '../access'
import type { OperationRow, Reader, ScanHeader } from '../store'
import { readTicks } from '../../checklists/store'
import { basketStepsAt, firstLookAt, ticksThatCount } from '../../checklists/tiles'

/**
 * B-W2b-47 hook of the scans' report (modules/production/checklists; MES-102; design floor.operation "Steps in this
 * operation": "held Finish until all required steps are ticked"): one named line in scans.ts, inside the report's command
 * under the bundle's scan lock (a tick takes the same lock). An operation with no steps costs a few reads and holds nothing.
 *
 * The tiles of the final check (checklists/tiles.ts): at the quality step a plain Done waits until somebody ticked the garment's points; who
 * ticked and who says Done may be two people, and the signature is the release's (baskets/check-once.ts, or the inspection's page). At packing the hang
 * tag, the paper for the user and the bag are looked at there or nowhere: the Done waits for them; an entry for someone who could not
 * scan (`hand`) passes them with a reason, on the record.
 */
export async function checklistHoldInCommand(
  tools: CommandTools,
  report: {
    readonly bundleId: string
    readonly bundleCode: string
    readonly operationId: string
    readonly workOrder: ScanHeader
    /** The basket's own route. */
    readonly route: readonly (OperationRow & RouteMarks)[]
    readonly moves: readonly MoveFact[]
    /** Entered for a person by a team leader or the office: the kit's reason, when one was given. */
    readonly hand: { readonly override: OverrideInput | undefined } | null
    /** The garments that go on as good. None: nobody has to say that they are. */
    readonly good: number
    /** The final inspection itself writes this Done (baskets/passed-lot.ts), or the check signed in the same press (baskets/check-once.ts). */
    readonly inspected?: boolean | undefined
  },
): Promise<void> {
  const at = await basketStepsAt(tools.tx, { workOrder: report.workOrder, route: report.route, operationId: report.operationId, bundleId: report.bundleId, moves: report.moves })
  if (!report.inspected) await inspectionHold(tools, report, at.way)
  if (at.steps.length === 0) return
  const ticks = ticksThatCount(at, await readTicks(tools.tx, report.bundleId, report.operationId))
  const own = at.steps.filter((step) => !step.tile)
  const held = checklistHold(openSteps(own, ticks), { bundleCode: report.bundleCode })
  if (held) refuse(held)
  if (at.way !== null) {
    // Somebody looked at the garment, and their ticks say so. A check signed in the same press has its own answers.
    const open = report.inspected || report.good === 0 ? null : firstLookAt(at, ticks)?.open
    if (!open) return
    if (report.hand) await passChecks(tools, [firstLookCheck(open.message)], report.hand.override)
    else refuse(lookFirstRefusal(report.bundleCode, open.message))
    return
  }
  const tiles = at.steps.filter((step) => step.points)
  const answered = pointsTicked(tiles, ticks, null)
  const open = tiles.filter((tile) => !tileDone(tile, answered))
  if (open.length === 0) return
  if (report.hand) await passChecks(tools, [packPointsCheck(open)], report.hand.override)
  else refuse(checklistHold(open, { bundleCode: report.bundleCode })!)
}

/** More good garments by a corrected count, at a step where nobody looked at them: the approver says why, as for a Done entered for a person. */
export async function lookBeforeMore(db: Reader, at: Parameters<typeof basketStepsAt>[1], good: { readonly was: number; readonly now: number }): Promise<CheckResult[]> {
  if (good.now <= good.was || passStepOf(at.route)?.id !== at.operationId) return []
  const here = await basketStepsAt(db, at)
  const open = firstLookAt(here, ticksThatCount(here, await readTicks(db, at.bundleId, at.operationId)))?.open
  return open ? [firstLookCheck(open.message)] : []
}

/** A product with a final inspection of its own page: see quality/final/waits-inspection.ts. */
async function inspectionHold(tools: CommandTools, report: Parameters<typeof checklistHoldInCommand>[1], way: CheckWay | null): Promise<void> {
  const refused = await inspectionRefusal(tools.tx, report, way)
  if (refused) refuse(refused)
}

type AtStep = { readonly workOrder: { readonly id: string; readonly styleId: string; readonly companyId: string }; readonly bundleId: string; readonly bundleCode: string; readonly route: readonly ScanOperation[]; readonly operationId: string }

async function inspectionRefusal(db: Reader, at: AtStep, way: CheckWay | null): Promise<ScanRefusal | null> {
  const state = await inspectionStateOf(db, { workOrder: at.workOrder, bundleId: at.bundleId, route: at.route, operationId: at.operationId, way })
  if (state === 'WAITS') return waitsForInspectionRefusal(at.bundleCode)
  if (state === 'SIGN') return signAgainRefusal(at.bundleCode)
  return state === 'NOT_CHECKED' ? notCheckedRefusal(at.bundleCode) : null
}

/** The same answer before anybody counts: what a report of this basket at this step would be refused with (null: nothing of its check). */
export async function inspectionRefusalAt(db: Reader, at: AtStep & Pick<Parameters<typeof basketStepsAt>[1], 'route' | 'moves'>): Promise<ScanRefusal | null> {
  if (passStepOf(at.route)?.id !== at.operationId) return inspectionRefusal(db, at, null)
  const here = await basketStepsAt(db, at)
  const refused = await inspectionRefusal(db, at, here.way)
  if (refused || here.way?.way !== 'TILES') return refused
  const open = firstLookAt(here, ticksThatCount(here, await readTicks(db, at.bundleId, at.operationId)))?.open
  return open ? lookFirstRefusal(at.bundleCode, open.message) : null
}
