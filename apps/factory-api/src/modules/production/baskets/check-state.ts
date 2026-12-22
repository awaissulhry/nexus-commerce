import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { standingScans } from '@nexus/factory-domain/production/scans/rules'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { garmentsAtCheck, isPaperWait, releaseWaits, type ReleaseWait } from '@nexus/factory-domain/quality/release/basket'
import { QUALITY_INSPECTIONS_OVERRIDE } from '@nexus/factory-domain/shipping/overrides/permissions'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { finalReleaseGate } from '../../compliance/gates/at-steps'
import { inspectorOf, mayOn, type FinalHeader } from '../../quality/final/access'
import { netReleasedOf, type StandingCheck } from '../../quality/final/basket-check'
import { cellGate, documentBlockers, madeAny } from '../../quality/final/facts'
import { preRead } from '../../quality/final/releases'
import { makersOf, readInspection } from '../../quality/final/store'
import { whoClears } from '../../quality/final/who-clears'
import { systemView } from '../scans/access'
import { bundleFlowOf } from '../bundles/flow'
import { readBundle } from '../bundles/store'
import { readBundleScans, readOperations, type Reader } from '../scans/store'
import { gatedLabel } from '../serials/labels'
import { LABEL_HEADER } from '../serials/store'
import { needSecondPerson } from './check-list-store'
import type { CheckStanding, CheckRights } from './check-state-contract'
import { readEdits } from './store'

/**
 * The final check of a basket as a screen shows it (the basket's page, the phone's home, the office's Quality check): what this reader may
 * do, the check that stands, its release — or what the release waits for now, and who can clear it. The same gate the press asks
 * (quality/final cellGate, the compliance gate), read, never remembered: a paper added a minute ago waits for nobody any more.
 */

export const readFinalHeader = async (db: Reader, workOrderId: string): Promise<FinalHeader | null> => (isUuid(workOrderId) ? db.workOrder.findUnique({ where: { id: workOrderId }, select: { ...LABEL_HEADER, partyId: true } }) : null)

/** The garments a press at the quality step would sign (quality/release garmentsAtCheck, as ./check-once.ts reads it), for a basket the caller has not read. */
export async function garmentsNow(db: Reader, bundleId: string): Promise<number> {
  const bundle = (await readBundle(db, bundleId))!
  const operations = await readOperations(db, bundle.workOrderId)
  const flow = await bundleFlowOf(db, bundle, operations, standingScans(await readBundleScans(db, bundleId)))
  const route = basketRoute(operations, (await readEdits(db, [bundleId])).get(bundleId) ?? [])
  const step = passStepOf(route)
  return step ? Math.max(0, garmentsAtCheck(bundle, route, step.id, flow) - (await netReleasedOf(db, bundleId))) : flow.quantity
}

/** What this reader may do with a check at the quality step; `statementNeeded`: the site's records cannot tell who made the garments; `secondName`: the rule asks another person for the release. */
export async function checkRightsOf(caller: CommandCaller, header: FinalHeader, basket: { readonly workOrderSizeId: string; readonly garments: number }): Promise<CheckRights> {
  const context = inspectorOf(caller)
  const mayPass = mayOn(context, QUALITY_INSPECTIONS_RECORD, header) && mayOn(context, QUALITY_GARMENTS_RELEASE, header)
  return {
    mayPass,
    mayOverFault: mayPass && mayOn(context, QUALITY_INSPECTIONS_OVERRIDE, header),
    statementNeeded: mayPass && (await caller.withClient((db: Reader) => makersOf(db, header.id))).unnamed,
    secondName: (await caller.withClient((db: Reader) => needSecondPerson(db, context.tenantId, [{ bundleId: header.id, workOrderId: header.id, workOrderSizeId: basket.workOrderSizeId, overridden: false }]))).size > 0,
    garments: basket.garments,
  }
}

export async function checkStandingOf(caller: CommandCaller, header: FinalHeader, basket: { readonly workOrderSizeId: string }, check: StandingCheck): Promise<CheckStanding> {
  const context = inspectorOf(caller)
  const mine = (worker: string | null, user: string | null) => (context.audience === 'floor' ? worker === context.actorId : user === context.actorId)
  const base = { inspectionId: check.inspectionId, passedAt: toUtcIso(check.decidedAt), mine: mine(check.inspectorWorkerId, check.inspectorUserId), garments: check.lotSize, faults: check.overrideReason }
  if (check.release) {
    return { ...base, release: { id: check.release.id }, waits: [], secondPerson: null, mayRelease: false }
  }
  const now = serverClock.now()
  const inspection = (await caller.withClient((db: Reader) => readInspection(db, check.inspectionId)))!
  const pre = await preRead(caller, header, inspection)
  const gate = await caller.withClient(async (db: Reader) =>
    cellGate(db, { tenantId: context.tenantId, header, cellId: basket.workOrderSizeId, inspection, quantity: inspection.lotSize, serialIds: [], releaser: pre.releaser, inspector: pre.inspector, documents: pre.documents ?? (await documentBlockers(db, header)), today: businessDate(now) }),
  )
  const compliance = await finalReleaseGate(caller, gatedLabel(header), basket.workOrderSizeId, { certificateRefusal: gate.certificate.allowed ? null : gate.facts.certificate.words })
  const waits: ReleaseWait[] = [...releaseWaits(gate.checks).filter((wait) => wait.code !== 'MAKER'), ...(compliance.refusal ? [{ code: 'COMPLIANCE' as const, message: compliance.refusal.message, fix: 'Add what is missing (Rules and papers), then release the basket.' }] : [])]
  const second = gate.reasons.length > 0
  const people = await systemView(caller).withClient((db: Reader) =>
    whoClears(
      db,
      { tenantId: context.tenantId, workOrderId: header.id, number: header.number, companyId: header.companyId, siteId: header.siteId, partyId: header.partyId },
      { inspectionId: check.inspectionId, inspector: pre.inspector ?? pre.releaser, codes: [...waits.map((wait) => wait.code), ...(second ? (['SECOND_PERSON'] as const) : [])], reader: context.audience === 'floor' ? 'FLOOR' : 'OFFICE', now },
    ),
  )
  const peopleOf = (code: ReleaseWait['code']) => {
    const who = people.get(code)
    return { people: who?.people ?? [], toldAt: who?.toldAt ? toUtcIso(who.toldAt) : null }
  }
  return {
    ...base,
    release: null,
    waits: waits.map((wait) => ({ ...wait, paper: isPaperWait(wait.code), ...peopleOf(wait.code) })),
    secondPerson: second ? peopleOf('SECOND_PERSON') : null,
    mayRelease: waits.length === 0 && mayOn(context, QUALITY_GARMENTS_RELEASE, header) && !madeAny(pre.releaser, gate.makers),
  }
}
