import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { handActRefusal, handReasonText, type HandStation, type OnBehalfReasonCode } from '@nexus/factory-domain/production/onbehalf/rules'
import { clientIdReusedRefusal } from '@nexus/factory-domain/production/scans/rules'
import type { CommandCaller } from '../../../core/command'
import { readBundle, readBundleByCode } from '../bundles/store'
import { ownTeamChecks } from '../dispatch/own-team'
import { floorOrOffice, mayScan, refuse, systemView } from '../scans/access'
import type { OnBehalf } from '../scans/hooks/onbehalf'
import { workStationOf, readHeader, readScanByClient, type Reader } from '../scans/store'
import { hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "Done for", "Start for", "Office does the same"; § 4) — what a hand entry
 * for a person checks BEFORE its command, one rule for both acts (report.ts Done for, start.ts Start for) and both places:
 *
 *   the team leader on their device   the device's site; the station picked, else the device's own (a phone has none); the own-team check
 *                                     (G8, dispatch/own-team.ts): another team's basket or person is a warning passed with a reason,
 *                                     another team's restricted order refuses
 *   the office                        the basket's site, with production.scan.behalf there and the brand wall (another customer's basket
 *                                     is not found); the station only when picked; no team of its own, so no own-team check
 *
 * Then factory-domain onbehalf/rules handActRefusal: the station, the person (an active worker of the site, never the one entering
 * it), their notice in force (BEHALF_NO_NOTICE), the note an "Other" needs. A resend (the row of the same client scan id stands)
 * answers what was recorded first, whatever changed since; the same id for another person is another entry (CLIENT_ID_REUSED).
 *
 * From the offline queue nobody can be asked: an entry kept on the device already says why (its reason tile), and that reason passes
 * the own-team warnings (`queued`); the audit row says so (`overridden`). A restricted order of another team still refuses.
 */

export interface HandEntryInput {
  readonly clientScanId: string
  readonly code?: string | undefined
  readonly bundleId?: string | undefined
  readonly stationId?: string | undefined
  readonly workerId?: string | undefined
  readonly reasonCode: OnBehalfReasonCode
  readonly note?: string | undefined
  readonly override?: OverrideInput | undefined
}

export interface HandEntry {
  /** The basket named, when it is one of the site's (an unknown one is answered by the act itself). */
  readonly basket: { readonly id: string; readonly workOrderId: string } | null
  readonly onBehalf: OnBehalf
  /** The own-team warnings, and what passes them (the body's override; from the queue, the entry's own reason). */
  readonly checks: readonly CheckResult[]
  readonly override: OverrideInput | undefined
  /** The office: the basket's site; null: the floor. */
  readonly officeSiteId: string | null
}

/** The basket an entry names, or null (an unknown one is answered by the act itself, in its own words). */
async function basketOf(db: Reader, input: HandEntryInput): Promise<{ readonly id: string; readonly siteId: string; readonly workOrderId: string } | null> {
  if (input.bundleId !== undefined) return isUuid(input.bundleId) ? readBundle(db, input.bundleId) : null
  return input.code !== undefined ? readBundleByCode(db, input.code.trim().toUpperCase()) : null
}

export async function handEntry(caller: CommandCaller, input: HandEntryInput, options: { readonly queued?: boolean | undefined } = {}): Promise<HandEntry> {
  const context = floorOrOffice(caller)
  const office = context.audience === 'office'
  const reader = office ? systemView(caller) : caller
  const person = input.workerId ?? null
  const note = input.note?.trim() || null
  const basket = await reader.withClient((db: Reader) => basketOf(db, input))
  if (office) {
    const workOrder = basket ? await reader.withClient((db: Reader) => readHeader(db, basket.workOrderId)) : null
    if (!workOrder || !mayScan(context, PRODUCTION_SCAN_BEHALF, workOrder)) throw new NotFoundError('Basket not found.', 'Cesto non trovato.')
  }
  const siteId = context.audience === 'floor' ? context.siteId : basket!.siteId
  const deviceId = context.audience === 'floor' ? context.deviceId : null
  const facts = await reader.withClient(async (db: Reader) => {
    const picked = input.stationId ? await db.station.findFirst({ where: { id: input.stationId, siteId, status: 'ACTIVE' }, select: { id: true } }) : null
    const own = !input.stationId && deviceId ? await workStationOf(db, deviceId) : null
    const station: HandStation = input.stationId ? (picked ? 'HERE' : 'UNKNOWN') : own ? 'HERE' : 'NONE'
    const worker = person ? await db.worker.findFirst({ where: { id: person, siteId, status: 'ACTIVE' }, select: { id: true } }) : null
    const self = office ? ((await db.worker.findFirst({ where: { siteId, userId: context.actorId }, select: { id: true } }))?.id ?? null) : context.actorId
    return {
      scanSubject: await scanSubjectFor(db, siteId),
      station,
      stationId: input.stationId ?? own,
      leadId: self,
      personHere: worker !== null,
      acknowledged: worker ? await hasAcknowledgedNotice(db, siteId, worker.id) : false,
      sent: await readScanByClient(db, deviceId, input.clientScanId),
    }
  })
  const onBehalf: OnBehalf = { workerId: person, stationId: facts.stationId, reasonCode: input.reasonCode, reason: handReasonText(office ? 'OFFICE' : 'LEAD', input.reasonCode, note) }
  const officeSiteId = office ? siteId : null
  const here = basket && basket.siteId === siteId ? { id: basket.id, workOrderId: basket.workOrderId } : null
  if (facts.sent) {
    if (facts.sent.workerId !== person) refuse(clientIdReusedRefusal(input.clientScanId))
    return { basket: here, onBehalf, checks: [], override: input.override, officeSiteId }
  }
  const refusal = handActRefusal({ scanSubject: facts.scanSubject, leadId: facts.leadId, workerId: person, personHere: facts.personHere, acknowledged: facts.acknowledged, station: facts.station, reasonCode: input.reasonCode, note })
  if (refusal) refuse(refusal)
  const checks = here ? await ownTeamChecks(caller, context, { bundleIds: [here.id], personId: person }) : []
  const override = options.queued && checks.length > 0 ? { codes: [...new Set([...(input.override?.codes ?? []), ...checks.map((check) => check.code)])], reason: input.override?.reason ?? onBehalf.reason } : input.override
  return { basket: here, onBehalf, checks, override, officeSiteId }
}
