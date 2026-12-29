import { papersInItalian } from '@nexus/factory-domain/quality/release/checks-it'
import type { Prisma, FactoryClient } from '@nexus/factory-db'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { OverrideNeededError, overrideOutcome, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { GATES_OVERRIDE } from '@nexus/factory-domain/compliance/requirements/permissions'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { QUALITY_GARMENTS_RELEASE, QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
// owr-ov-d (BLOCKS D9, D11): release from an inspection that did not pass, and overs above a cell's pieces, with a reason.
import { QUALITY_GARMENTS_OVERS_OVERRIDE, QUALITY_GARMENTS_RELEASE_OVERRIDE } from '@nexus/factory-domain/shipping/overrides/permissions'
import { inspectionLabel } from '@nexus/factory-domain/quality/final/rules'
import { atQuality, lotToPick } from './waits-inspection'
import { lotBasketsOf } from '@nexus/factory-domain/quality/final/lots'
import {
  fourEyesWords,
  judgedAgain,
  LABELS_OUTSIDE,
  openChecks,
  releasable,
  releaseStops,
  releaseSummary,
  reversalImpact,
  secondPersonText,
  type SecondPersonReason,
} from '@nexus/factory-domain/quality/release/rules'
import { labelMayWait } from '@nexus/factory-domain/quality/release/basket'
import { labelsOwed, saysItIsOnIt } from '@nexus/factory-domain/production/serials/owed'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
// owr-ov-d1 (BLOCKS D15): the override kit — PPE papers not on file are a warning, "The papers travel", with a reason.
import { passChecks } from '../../../platform/overrides/overrides'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companyDay } from '../../../core/zones'
import { asTenantSystem, assertFloorReady } from '../../production/serials/facts'
import { noteOfRelease, recordLabelNote } from '../../production/serials/owed'
import { labelStopOf } from '../../production/serials/stop'
import { lockLabelCells, readCells, type LabelHeader } from '../../production/serials/store'
import { lockBundleForScan } from '../../production/bundles/store'
import { lockBundleScans, scanWorkOrderLock } from '../../production/scans/store'
import { holdOnRelease } from '../holds/checks'
import { releaseBar } from '../inspections-bar' // N33
import { benchHolds } from './bench-hold'
import { finalWorkOrder, inspectorOf, mayOn, officeOf, postedBy, signerOf, type FinalHeader, type Inspector } from './access'
// B-PR-06: the brand wall (a release per cell follows its cell's work order).
import { viaCell } from '../../production/work-orders/scope'
import { cellGate, cellText, certificatesAhead, documentBlockers, identityOf, inspectorSigner, madeAny, makerCheck, ReleaseRefusedError, ruleInForce, type Identity, paperOf } from './facts'
import { callerIdentity, qualityNumber, signatureOf } from './inspections'
// B-W2b-254 (PRD-272): the one compliance gate at the final release (QHS-051 as a requirement); refusals become GateEvents.
import { finalReleaseGate } from '../../compliance/gates/at-steps'
import { recordRefusals } from '../../compliance/gates/gate'
import {
  decidedChecksOf,
  labelsOfCell,
  lockRelease,
  lockSerials,
  makersOf,
  readInspection,
  readRelease,
  readReleases,
  readReversals,
  readWorkOrderInspections,
  releasedFrom,
  releasedPerCell,
  shippedOfCell,
  type Makers,
  type ReleaseRow,
  type Reader,
} from './store'
import { ALONE_WORDS } from '@nexus/factory-domain/approvals/alone'
import { madeAlone, madeAloneSays } from './alone'

/**
 * The quality release of inspected garments (B-W1-45; QHS-051, QHS-058, QHS-073, QHS-300, PLT-097; Owner answer Q1 (a);
 * design ins-release, dec-sod, dec-release, floor.final release). quality.garments.release over the work order: the
 * office (step-up) or the site's floor inspector (PIN); ONE command():
 *
 *   the basket's scan lock, when the inspection is of ONE basket (does the check still speak of it: basket-check.ts) →
 *   the work order's release lock (the triggers take it too: two releases of one work order read the caps in turn) →
 *   the serials named, FOR UPDATE (a SERIAL style) → the gate (facts.ts cellGate: the cell and lot caps, the serials,
 *   the garment labels, the certificate gate today, the DoC and leaflet, the material lots on hold, who made the
 *   garments, four eyes) → 409 with every open check in words → the QualityRelease (the certificate that covers the cell
 *   today; the database writes why a second person signed) → its serials MADE → RELEASED → audit → event.
 *
 * Reads: the work order's final state (`GET /quality/final/work-orders/:id`: cells, the gate per cell for the viewer,
 * inspections, makers, the rule in force), the releases list with the reversed view and the on-hold filter (Q3 (a)), one
 * release with its gate at the release (the certificates it names) and its reversals.
 */

/** The day a certificate must be good on: the company's, as the database counts it. */
const gateDay = (db: Pick<FactoryClient | CommandTx, 'company'>, header: Pick<LabelHeader, 'companyId'>, now = serverClock.now()) => companyDay(db, header.companyId, now)

/** The floor's system-view reads (the office reads them in the transaction): the documents and the people. */
export interface PreRead {
  readonly documents: Awaited<ReturnType<typeof documentBlockers>> | null
  readonly certificates: Awaited<ReturnType<typeof certificatesAhead>>
  readonly releaser: Identity
  readonly inspector: Identity | null
}

export async function preRead(caller: CommandCaller, header: LabelHeader, inspectorRow: { inspectorWorkerId: string | null; inspectorUserId: string | null } | null): Promise<PreRead> {
  const context = inspectorOf(caller)
  const reader = context.audience === 'office' ? caller : asTenantSystem(caller)
  return reader.withClient(async (client) => ({
    documents: context.audience === 'office' ? null : await documentBlockers(client, header),
    certificates: context.audience === 'office' ? null : await certificatesAhead(client, header, await gateDay(client, header)),
    releaser: await identityOf(client, signerOf(context)),
    inspector: inspectorRow ? await identityOf(client, inspectorSigner(inspectorRow)) : null,
  }))
}

export interface ReleaseBody {
  readonly inspectionId: string
  readonly workOrderSizeId: string
  readonly quantity: number
  readonly serialIds?: readonly string[] | undefined
  readonly note?: string | null | undefined
  /** owr-ov-d1 (BLOCKS D15): "The papers travel" — PPE papers not on file passed with the reason (compliance.gates.override). */
  readonly override?: OverrideInput | undefined
}

export async function releaseGarments(caller: CommandCaller, body: ReleaseBody, options: { readonly sign: () => void | Promise<void>; readonly idempotencyKey?: string | undefined }) {
  const context = inspectorOf(caller)
  const inspection = await caller.withClient((client) => readInspection(client, body.inspectionId))
  if (!inspection || !(mayOn(context, QUALITY_INSPECTIONS_VIEW, inspection) || mayOn(context, QUALITY_GARMENTS_RELEASE, inspection))) throw new NotFoundError('Inspection not found.', 'Collaudo non trovato.')
  const header = await finalWorkOrder(caller, inspection.workOrderId, QUALITY_GARMENTS_RELEASE, 'Inspection not found.') // B-PR-06
  if (context.audience === 'floor') await assertFloorReady(caller, header.siteId)
  const serialIds = [...new Set(body.serialIds ?? [])]
  if (serialIds.length !== (body.serialIds ?? []).length) throw new ValidationError('Name each serial once.', [{ path: 'body/serialIds', ...inWords('Each serial once.', 'Ogni matricola una sola volta.') }], 'Indica ogni matricola una sola volta.')
  const pre = await preRead(caller, header, inspection)
  // Every check before the signature: a release the gate refuses never asks for the code or the PIN.
  const before = await caller.withClient(async (db) =>
    cellGate(db, {
      tenantId: context.tenantId,
      header,
      cellId: body.workOrderSizeId,
      inspection,
      quantity: body.quantity,
      serialIds,
      releaser: pre.releaser,
      inspector: pre.inspector,
      documents: pre.documents ?? (await documentBlockers(db, header)),
      certificates: pre.certificates,
      today: await gateDay(db, header),
    }),
  ).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Not a cell of this work order.') throw new ValidationError('Not a cell of this work order.', [{ path: 'body/workOrderSizeId', ...inWords('Not a cell of this work order.', 'Questo colore e taglia non è di questo ordine di lavoro.') }])
    throw error
  })
  // B-W2b-254: W1's checks keep their words; a certificate refusal is recorded as CERT-COVERAGE's GateEvent, the gate adds the other requirements.
  const compliance = await finalReleaseGate(caller, { id: header.id, number: header.number, companyId: header.companyId, siteId: header.siteId, styleId: header.styleId, labelTemplateId: header.labelTemplateId }, body.workOrderSizeId, {
    certificateRefusal: before.certificate.allowed ? null : before.facts.certificate.words,
  })
  // owr-ov-d1 (BLOCKS D15): the papers (DOCUMENTS) are a warning for whoever may pass them (compliance.gates.override); every
  // other open check stops the release as before (with the papers listed too).
  const mayPassPapers = mayOn(context, GATES_OVERRIDE, header)
  // owr-ov-d2 (BLOCKS D13): a batch style's garment labels sewn or printed outside Nexus — a warning for who releases.
  // owr-ov-d (BLOCKS D9, D11): an OPEN or FAILED inspection (quality.garments.release.override; a second person always releases it)
  // and overs above the cell's pieces within the lot (quality.garments.overs.override).
  const mayUnpassed = mayOn(context, QUALITY_GARMENTS_RELEASE_OVERRIDE, header)
  const mayOverCell = mayOn(context, QUALITY_GARMENTS_OVERS_OVERRIDE, header)
  // Why these garments have no label: a reason passes a printer that is away, never the certificate or a rule of the label (serials/stop).
  const lacksLabel = before.facts.tracking === 'BATCH' && openChecks(before.checks).some((check) => check.code === 'LABELS')
  const stop = lacksLabel ? await labelStopOf(caller, header, { cellId: body.workOrderSizeId, tracking: 'BATCH', printer: null, certificateSaid: !before.certificate.allowed }) : null
  const held = stop !== null && !labelMayWait(stop.wait) ? stop.refusal : null
  const checks = held ? before.checks.map((check) => (check.code === 'LABELS' ? { code: check.code, state: check.state, message: held.message, ...(before.facts.certificate.waits && check.messageIt ? { messageIt: check.messageIt } : {}), fix: held.fix } : check)) : before.checks
  const may: ReleaseMay = (tracking) => ({ papers: mayPassPapers, labelsOutside: tracking === 'BATCH' && held === null, unpassed: mayUnpassed, overCell: mayOverCell })
  const split = releaseStops(checks, may(before.facts.tracking))
  if (split.stops.length > 0) {
    await recordRefusals(caller, compliance.pending, options.idempotencyKey)
    throw new ReleaseRefusedError(checks)
  }
  const unpassed = overrideOutcome(split.warnings, body.override).refused
  if (unpassed.length > 0) throw new OverrideNeededError(unpassed)
  if (compliance.refusal) {
    await recordRefusals(caller, compliance.refusal.gateRefusals, options.idempotencyKey)
    throw compliance.refusal
  }
  await options.sign()

  const { result } = await command(caller, { name: 'quality.garments.release', idempotencyKey: options.idempotencyKey, input: body }, (tools) => releaseInCommand(tools, { context, header, pre, may }, body))
  const release = await caller.withClient((db) => readRelease(db, result.id))
  return { release: await caller.withClient((db) => releaseView(db, release!, header.number)), words: `Released ${body.quantity} garment(s) of ${result.cell} (${result.number}): packing allowed.` }
}

/** Which open checks this person may pass with a reason, by how the style traces its garments (quality/release releaseStops). */
export type ReleaseMay = (tracking: string) => { readonly papers: boolean; readonly labelsOutside: boolean; readonly unpassed: boolean; readonly overCell: boolean }

export interface ReleaseWork {
  readonly context: Inspector
  readonly header: FinalHeader
  readonly pre: PreRead
  readonly may: ReleaseMay
  /** The makers of the work order, read in this command already. */
  readonly makers?: Makers | undefined
}

/**
 * One release, inside the caller's command (the caller proved the signature before it): the locks, the holds, the gate read again, the
 * row, its serials, audits and event. A release from the check of ONE basket carries that basket and is of its colour and size.
 */
export async function releaseInCommand(tools: CommandTools, work: ReleaseWork, body: ReleaseBody): Promise<{ readonly id: string; readonly number: string; readonly cell: string }> {
  const { context, header, pre, may } = work
  const serialIds = [...new Set(body.serialIds ?? [])]
  const { tx, now } = tools
  // A check of ONE basket is judged behind the basket's own lock (the scans' lock order, before the release's): a move back of it in
  // this moment is waited for, and the gate below then reads that the check no longer speaks of it.
  const judged = (await readInspection(tx, body.inspectionId))!
  if (judged.bundleId) {
    await scanWorkOrderLock(tx, context.tenantId, header.id)
    await lockBundleForScan(tx, judged.bundleId)
    await lockBundleScans(tx, context.tenantId, header.siteId, judged.bundleId)
  }
  await lockRelease(tx, context.tenantId, header.id)
  if (serialIds.length > 0) await lockSerials(tx, serialIds)
  // B-W2a-F1 hook (quality/holds checks.ts): a hold of the work order or of a serial named, or the work order ON_HOLD, in
  // words (the database's QualityRelease_ and GarmentSerial_awaits_quality_hold, and wave 5's QualityRelease_awaits_hold).
  const held = await holdOnRelease(tx, tools.context, { workOrderId: header.id, serialIds })
  if (held) throw new ReleaseRefusedError([{ code: held.subjectType === 'GarmentSerial' ? 'SERIALS' : 'WORK_ORDER', state: 'OPEN', message: held.message, fix: 'Quality releases the hold in the office (Quality › Holds); then release the garments.' }])
  const current = (await readInspection(tx, body.inspectionId))!
  const basket = current.bundleId ? await tx.bundle.findUnique({ where: { id: current.bundleId }, select: { code: true, workOrderSizeId: true } }) : null
  if (basket && basket.workOrderSizeId !== body.workOrderSizeId) throw new ValidationError(`This check judged basket ${basket.code}: release its own colour and size.`, [{ path: 'body/workOrderSizeId', ...inWords(`Basket ${basket.code} is of another colour and size.`, `Il cesto ${basket.code} ha un altro colore e un’altra taglia.`) }], `Questo collaudo ha controllato il cesto ${basket.code}: rilascia il suo colore e la sua taglia.`)
  const gate = await cellGate(tx, {
    tenantId: context.tenantId,
    header,
    cellId: body.workOrderSizeId,
    inspection: current,
    quantity: body.quantity,
    serialIds,
    releaser: pre.releaser,
    inspector: pre.inspector,
    documents: pre.documents ?? (await documentBlockers(tx, header)),
    certificates: pre.certificates,
    today: await gateDay(tx, header, now),
    makers: work.makers,
  })
  const inside = releaseStops(gate.checks, may(gate.facts.tracking))
  if (inside.stops.length > 0) throw new ReleaseRefusedError(gate.checks)
  // owr-ov-d1 (BLOCKS D15) + owr-ov-d2 (D13): every audit row of the release carries the warnings passed and the reason.
  await passChecks(tools, inside.warnings, body.override)
  const id = newId()
  const signer = signerOf(context)
  const certificateIds = gate.certificate.outcome === 'covered' && gate.certificate.certificate ? [gate.certificate.certificate.id] : []
  const number = await qualityNumber(tools, 'RELEASE', header.companyId, { type: 'QualityRelease', id })
  const signature = signatureOf({ releaseId: id, number, inspectionId: current.id, workOrderSizeId: body.workOrderSizeId, quantity: body.quantity, serialIds, certificateIds, signer, at: toUtcIso(now) })
  const row = await tx.qualityRelease.create({
    data: {
      id,
      number,
      companyId: header.companyId,
      siteId: header.siteId,
      workOrderId: header.id,
      workOrderSizeId: body.workOrderSizeId,
      inspectionId: current.id,
      bundleId: current.bundleId,
      quantity: body.quantity,
      certificateIds,
      releasedById: signer.userId,
      releasedByWorkerId: signer.workerId,
      releasedAt: now,
      signatureSha256: signature,
      saidAlone: gate.alone,
      note: body.note?.trim() || null,
      createdAt: now,
      createdById: context.actorId,
    },
    select: { id: true, secondPersonReasons: true },
  })
  // "The label is on the garment already": these garments are owed none. Every other reason leaves it owed (production/serials/owed).
  if (saysItIsOnIt(body.override?.reason) && inside.warnings.some((warning) => warning.code === LABELS_OUTSIDE)) {
    await lockLabelCells(tx, context.tenantId, header.siteId, [body.workOrderSizeId])
    const bare = labelsOwed(gate.facts.cell.netReleased + body.quantity, gate.facts.labels.printed)
    await recordLabelNote(tools, header, { id: noteOfRelease(id), kind: 'ELSEWHERE', cellId: body.workOrderSizeId, quantity: Math.min(body.quantity, bare), reason: body.override!.reason.trim(), bundleId: current.bundleId })
  }
  for (const serialId of serialIds) {
    await tx.garmentSerial.update({ where: { id: serialId }, data: { status: 'RELEASED', releaseId: id, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  }
  const reasons = (row.secondPersonReasons ?? []) as SecondPersonReason[]
  tools.audit({
    recordType: 'QualityRelease',
    recordId: id,
    companyId: header.companyId,
    siteId: header.siteId,
    after: { number, inspectionId: current.id, ...(current.bundleId ? { bundleId: current.bundleId } : {}), workOrderSizeId: body.workOrderSizeId, quantity: body.quantity, serialIds, certificateIds, secondPersonReasons: reasons, ...(gate.alone ? { alone: true } : {}), signatureSha256: signature, releasedBy: postedBy(context), checks: gate.checks.map((check) => ({ code: check.code, state: check.state, message: check.message })) },
  })
  for (const serialId of serialIds) tools.audit({ recordType: 'GarmentSerial', recordId: serialId, companyId: header.companyId, siteId: header.siteId, before: { status: 'MADE' }, after: { status: 'RELEASED', releaseId: id } })
  tools.emit({
    type: 'quality.garments_released',
    subject: id,
    companyId: header.companyId,
    siteId: header.siteId,
    payload: { releaseId: id, releaseNumber: number, inspectionId: current.id, workOrderId: header.id, number: header.number, partyId: header.partyId /* B-PR-09 */, workOrderSizeId: body.workOrderSizeId, quantity: body.quantity, serialIds, secondPersonReasons: reasons, postedBy: postedBy(context) },
  })
  return { id, number, cell: cellText(gate.cell) }
}

// ---- the views --------------------------------------------------------------------------------------------------------------

export async function releaseView(db: Reader, row: ReleaseRow, number: string) {
  const reversals = await readReversals(db, { releaseId: row.id })
  const reversed = reversals.reduce((sum, entry) => sum + entry.quantity, 0)
  const inspections = reversals.length === 0 ? [] : await readWorkOrderInspections(db, row.workOrderId)
  const checks = await decidedChecksOf(db, inspections)
  // Only a check of the baskets it was released from answers for garments taken back.
  const baskets = lotBasketsOf(inspections.find((entry) => entry.id === row.inspectionId)?.lotBaskets).map((basket) => basket.bundleId)
  const holds = (entry: (typeof reversals)[number]) => !judgedAgain({ since: entry.reversedAt, bundleId: row.bundleId, workOrderSizeId: row.workOrderSizeId, baskets, garments: entry.quantity }, checks)
  const held = reversals.filter(holds).reduce((sum, entry) => sum + entry.quantity, 0)
  const certificates = row.certificateIds.length ? await db.certificate.findMany({ where: { id: { in: row.certificateIds } }, select: { id: true, number: true, standard: true, ppeClass: true, status: true, validTo: true } }) : []
  const serials = await db.garmentSerial.findMany({ where: { releaseId: row.id }, select: { id: true, serial: true, status: true, shipmentLineId: true }, orderBy: { serial: 'asc' } })
  const reasons = (row.secondPersonReasons ?? []) as SecondPersonReason[]
  return {
    id: row.id,
    /** Its own number (REL-2026-0088); null for one made before the company's RELEASE series existed. */
    releaseNumber: row.number,
    workOrderId: row.workOrderId,
    number,
    workOrderSizeId: row.workOrderSizeId,
    /** The one basket it released (taken back whole); null: garments of a lot. */
    bundleId: row.bundleId,
    inspectionId: row.inspectionId,
    companyId: row.companyId,
    siteId: row.siteId,
    quantity: row.quantity,
    reversed,
    /** Garments of it taken back and on hold until an inspection passes after the reversal (Q3 (a)). */
    onHold: held,
    releasedBy: { kind: row.releasedByWorkerId ? ('FLOOR' as const) : ('OFFICE' as const), userId: row.releasedById, workerId: row.releasedByWorkerId },
    releasedAt: toUtcIso(row.releasedAt),
    signatureSha256: row.signatureSha256,
    secondPerson: { reasons, words: row.saidAlone ? ALONE_WORDS.made.en : reasons.length ? `A second person released it: ${secondPersonText(reasons)}.` : 'The inspector, who made none of the garments, released it alone.', alone: row.saidAlone },
    /** The gate at the release: the certificates it named, as they were on file (their status now beside). */
    certificates: certificates.map((certificate) => ({ id: certificate.id, number: certificate.number, standard: certificate.standard, ppeClass: certificate.ppeClass, statusNow: certificate.status, validTo: certificate.validTo.toISOString().slice(0, 10) })),
    serials: serials.map((serial) => ({ id: serial.id, serial: serial.serial, status: serial.status, packed: serial.shipmentLineId !== null })),
    reversals: reversals.map((entry) => ({
      id: entry.id,
      quantity: entry.quantity,
      reasonCode: entry.reasonCode,
      reason: entry.reason,
      serialIds: entry.serialIds,
      serialsTo: entry.serialsTo,
      /** A quick undo: the releaser's own, before the next step was reported (no reason, no register entry). */
      quiet: entry.quiet,
      reversedById: entry.reversedById,
      reversedByWorkerId: entry.reversedByWorkerId,
      reversedAt: toUtcIso(entry.reversedAt),
      onHold: holds(entry),
    })),
    note: row.note,
  }
}

/** GET /quality/releases/:id (office): the release, its gate snapshot, its reversals, and what a reversal would do now. */
export async function getRelease(caller: CommandCaller, releaseId: string) {
  const context = officeOf(caller)
  const row = await caller.withClient((db) => readRelease(db, releaseId))
  if (!row || !mayOn(context, QUALITY_INSPECTIONS_VIEW, row)) throw new NotFoundError('Release not found.', 'Rilascio non trovato.')
  const header = await finalWorkOrder(caller, row.workOrderId, QUALITY_INSPECTIONS_VIEW, 'Release not found.') // B-PR-06
  return caller.withClient(async (db) => {
    const view = await releaseView(db, row, header.number)
    const counts = (await releasedPerCell(db, [row.workOrderSizeId])).get(row.workOrderSizeId)!
    const shipped = await shippedOfCell(db, row.workOrderSizeId)
    const impact = reversalImpact({ released: row.quantity, reversed: view.reversed, cell: { netReleased: counts.released - counts.reversed, onDraft: shipped.onDraft, packed: shipped.packed, shipped: shipped.shipped } })
    const entries = await db.ppeRegisterEntry.findMany({ where: { sourceType: 'QualityReleaseReversal', sourceId: { in: view.reversals.map((entry) => entry.id) } }, select: { id: true, reference: true, status: true, sourceId: true } })
    return { release: view, reverseImpact: impact, registerEntries: entries.map((entry) => ({ id: entry.id, reference: entry.reference, status: entry.status, reversalId: entry.sourceId })) }
  })
}

export interface ReleaseQuery {
  readonly companyId?: string | undefined
  readonly siteId?: string | undefined
  readonly workOrderId?: string | undefined
  /** B-PR-06: the customer filter. */
  readonly partyId?: string | undefined
  /** The reversed-release view (design dec-reversal; Q3 (a)): releases with garments taken back. */
  readonly reversed?: boolean | undefined
  /** Garments taken back and still on hold (no inspection passed since). */
  readonly onHold?: boolean | undefined
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
  readonly limit: number
}

/** GET /quality/releases (office): newest first, within the caller's companies and sites. */
export async function listReleases(caller: CommandCaller, query: ReleaseQuery) {
  const context = officeOf(caller)
  const scope = scopeWhere(actorOf(context), QUALITY_INSPECTIONS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.QualityReleaseWhereInput
  const where: Prisma.QualityReleaseWhereInput = {
    AND: [
      scope,
      // B-PR-06: a release per cell follows the cell's work order (its customer; none: only who reaches every customer).
      viaCell(actorOf(context), QUALITY_INSPECTIONS_VIEW) as Prisma.QualityReleaseWhereInput,
      {
        ...(query.companyId ? { companyId: query.companyId } : {}),
        ...(query.siteId ? { siteId: query.siteId } : {}),
        ...(query.workOrderId ? { workOrderId: query.workOrderId } : {}),
        ...(query.partyId ? { workOrderSize: { is: { workOrder: { is: { partyId: query.partyId } } } } } : {}),
        ...(query.reversed || query.onHold ? { reversals: { some: {} } } : {}),
      },
      releaseBar(context, query.f),
    ],
  }
  return caller.withClient(async (db) => {
    const rows = await readReleases(db, where, query.onHold ? 1000 : query.limit)
    const numbers = new Map((await db.workOrder.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.workOrderId))] } }, select: { id: true, number: true } })).map((row) => [row.id, row.number]))
    const views = []
    for (const row of rows) {
      const view = await releaseView(db, row, numbers.get(row.workOrderId) ?? '')
      if (query.onHold && view.onHold === 0) continue
      views.push(view)
      if (views.length >= query.limit) break
    }
    return { releases: views }
  })
}

// ---- the work order's final state ---------------------------------------------------------------------------------------------

const READ_ONCE_METHODS: ReadonlySet<string> = new Set(['findUnique', 'findFirst', 'findMany', 'groupBy', 'aggregate'])

/**
 * gh-s4-speed-final-qc (speed sweep S6): a reader that answers the same read (model, method and arguments) a second time in
 * one request from its first answer. Each cell's gate reads the work order's cells, style, inspections, lots, makers, rule
 * and certificate coverage again (about 20 reads a cell); through it they are read once for the work order. Only the read
 * below uses it, made per request: the release command reads its gate in its own transaction, as before.
 */
function readOnce<Db extends Reader>(db: Db): Db {
  const answers = new Map<string, Promise<unknown>>()
  return new Proxy(db, {
    get(client, model) {
      const delegate = Reflect.get(client, model) as unknown
      // A raw read ($queryRaw: the makers) runs on the client itself.
      if (typeof model === 'string' && model.startsWith('$') && typeof delegate === 'function') return delegate.bind(client) as unknown
      if (typeof model !== 'string' || !delegate || typeof delegate !== 'object') return delegate
      return new Proxy(delegate, {
        get(target, method) {
          const read = Reflect.get(target, method) as unknown
          if (typeof read !== 'function' || typeof method !== 'string' || !READ_ONCE_METHODS.has(method)) return read
          return (args: unknown) => {
            const key = `${model}.${method} ${JSON.stringify(args, (_name, value: unknown) => (typeof value === 'bigint' ? `${value}n` : value))}`
            if (!answers.has(key)) answers.set(key, Promise.resolve((read as (args: unknown) => unknown).call(target, args)))
            return answers.get(key)!
          }
        },
      })
    },
  })
}

/** The cells each of these checks looked at, by its baskets; one that names no basket says nothing of which, and is left out. */
async function cellsLookedAt(db: Reader, rows: readonly { readonly id: string; readonly bundleId: string | null; readonly lotBaskets: unknown }[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const baskets = new Map(rows.map((row) => [row.id, row.bundleId ? [row.bundleId] : lotBasketsOf(row.lotBaskets).map((entry) => entry.bundleId)]))
  const cellOf = new Map((await db.bundle.findMany({ where: { id: { in: [...new Set([...baskets.values()].flat())] } }, select: { id: true, workOrderSizeId: true } })).map((row) => [row.id, row.workOrderSizeId]))
  return new Map([...baskets].filter(([, ids]) => ids.length > 0).map(([id, ids]) => [id, new Set(ids.flatMap((one) => cellOf.get(one) ?? []))]))
}

/**
 * GET /quality/final/work-orders/:id (office and floor): what the bench and the record show before a release. The cells are read against ONE
 * passed check. A check of ONE basket speaks of its own basket: asked for by name (`inspectionId`) it is answered for itself, with that
 * basket's cell alone, whatever was checked after it. A check of a lot: the newest passed one of a lot; none of a lot: the newest of all.
 * Asked for none (the floor's page of the order): each size in a basket of its own can have a check of its own, and two baskets of one
 * size too: a cell is read against the newest that looked at it and has garments of it left (none: the newest that did), and says which (`cells[].inspectionId`): the release names that one.
 */
export async function workOrderFinal(caller: CommandCaller, workOrderId: string, query: { readonly inspectionId?: string | undefined } = {}) {
  const context = inspectorOf(caller)
  const header = await finalWorkOrder(caller, workOrderId, QUALITY_INSPECTIONS_VIEW)
  const viewer = await callerIdentity(caller)
  const documents = context.audience === 'office' ? null : await asTenantSystem(caller).withClient((client) => documentBlockers(client, header))
  const certificates = context.audience === 'office' ? null : await asTenantSystem(caller).withClient(async (client) => certificatesAhead(client, header, await gateDay(client, header)))
  const inspectorsOf = async (rows: readonly { inspectorWorkerId: string | null; inspectorUserId: string | null }[]) => {
    const reader = context.audience === 'office' ? caller : asTenantSystem(caller)
    return reader.withClient(async (client) => {
      const out: Identity[] = []
      for (const row of rows) out.push(await identityOf(client, inspectorSigner(row)))
      return out
    })
  }
  const inspectionsRows = await caller.withClient((db) => readWorkOrderInspections(db, header.id))
  const asked = query.inspectionId === undefined ? null : (inspectionsRows.find((row) => row.id === query.inspectionId) ?? null)
  if (query.inspectionId !== undefined && !asked) throw new NotFoundError('Inspection not found.', 'Collaudo non trovato.')
  const passed = [...inspectionsRows].reverse().filter((row) => row.status === 'PASSED')
  // The newest that passed; once its garments are all released, an older one whose own baskets still wait for their release.
  const left = passed.length < 2 ? new Map<string, number>() : await caller.withClient(async (db) => new Map(await Promise.all(passed.map(async (row) => [row.id, row.lotSize - (await releasedFrom(db, row.id))] as const))))
  const newest = passed.find((row, index) => (left.get(row.id) ?? 1) > 0 && (index === 0 || row.bundleId !== null || lotBasketsOf(row.lotBaskets).length > 0)) ?? passed[0] ?? null
  const newestPassed = (asked?.bundleId && asked.status === 'PASSED' ? asked : null) ?? (asked && asked.bundleId === null ? (passed.find((row) => row.id === asked.id && lotBasketsOf(row.lotBaskets).length > 0) ?? passed.find((row) => row.bundleId === null)) : null) ?? newest
  const [newestInspector] = newestPassed ? await inspectorsOf([newestPassed]) : [null]
  const askedBasket = asked?.bundleId
  const askedCell = askedBasket ? (await caller.withClient((db) => db.bundle.findUnique({ where: { id: askedBasket }, select: { workOrderSizeId: true } })))?.workOrderSizeId : undefined
  const looked = asked || passed.length < 2 ? null : await caller.withClient((db) => cellsLookedAt(db, passed))
  const signedBy = looked ? await inspectorsOf(passed) : []
  const signerOfCheck = new Map<string, Identity>(passed.flatMap((row, index) => (signedBy[index] ? [[row.id, signedBy[index]] as const] : [])))
  // B-W2a-75: the holds the bench shows (the NCR's number: the floor's role reads no NCR, so as the tenant's system).
  const holds = await (context.audience === 'office' ? caller : asTenantSystem(caller)).withClient((client) => benchHolds(client, header.id))
  return caller.withClient(async (client) => {
    const db = readOnce(client) // gh-s4-speed-final-qc: the cells' gates read the work order's facts once
    const cells = await readCells(db, header.id)
    const docs = documents ?? (await documentBlockers(db, header))
    const rule = await ruleInForce(db, context.tenantId, header.companyId)
    const makers = await makersOf(db, header.id)
    const today = await gateDay(db, header)
    const gateOf = (cellId: string) => ({ tenantId: context.tenantId, header, cellId, numbersOf: asked && asked.status !== 'PASSED' ? asked : null, quantity: null, serialIds: [], releaser: viewer, documents: docs, certificates, today, makers })
    // Their own work stops them, and they are alone: what they may do about it (platform/approvals/alone).
    const made = madeAny(viewer, makers)
    const alone = made && (await madeAlone(db, { identity: viewer, workOrderIds: [header.id], permission: QUALITY_GARMENTS_RELEASE }))
    const cellViews = []
    for (const cell of cells) {
      if (askedCell !== undefined && cell.id !== askedCell) continue
      const own = looked && newestPassed && looked.has(newestPassed.id) ? passed.filter((row) => looked.get(row.id)?.has(cell.id)) : []
      // Of several that looked at it, the newest with garments of it left; none left: the newest.
      const lefts = own.length < 2 ? [] : await Promise.all(own.map(async (row) => releasable((await cellGate(db, { ...gateOf(cell.id), inspection: row, inspector: signerOfCheck.get(row.id) ?? null })).facts)))
      const inspection = own[Math.max(0, lefts.findIndex((garments) => garments > 0))] ?? newestPassed
      const gate = await cellGate(db, { ...gateOf(cell.id), inspection, inspector: inspection === newestPassed ? (newestInspector ?? null) : (signerOfCheck.get(inspection!.id) ?? null) })
      const counts = (await releasedPerCell(db, [cell.id])).get(cell.id)!
      cellViews.push({
        workOrderSizeId: cell.id,
        inspectionId: inspection?.id ?? null,
        colourwayCode: cell.colourwayCode,
        size: cell.size,
        pieces: cell.quantity,
        released: counts.released - counts.reversed,
        labelsPrinted: (await labelsOfCell(db, cell.id)).printed,
        releasable: releasable(gate.facts),
        readySerials: gate.readySerials,
        summary: releaseSummary(gate.checks),
        checks: gate.checks,
        secondPersonReasons: gate.reasons,
      })
    }
    const inspections = []
    for (const [index, row] of inspectionsRows.entries()) {
      inspections.push({ id: row.id, inspectionNumber: row.number, label: inspectionLabel(header.number, index + 1, row.number), status: row.status, lotSize: row.lotSize, released: await releasedFrom(db, row.id), overridden: row.overrideReason !== null, decidedAt: row.decidedAt ? toUtcIso(row.decidedAt) : null })
    }
    return {
      workOrder: { id: header.id, number: header.number, status: header.status, batchNumber: header.batchNumber, companyId: header.companyId, siteId: header.siteId },
      /** The PASSED inspection the cells' gates are read against (null: none yet). */
      inspectionId: newestPassed?.id ?? null,
      inspections,
      cells: cellViews,
      maker: makerCheck(viewer, makers, header.number, alone),
      alone: context.audience === 'office' && made ? await madeAloneSays(db, context, { companyId: header.companyId, workOrderId: header.id, permission: QUALITY_GARMENTS_RELEASE }) : null,
      documents: docs.map((check) => ({ code: check.code, message: check.message, messageIt: papersInItalian([paperOf(check)]) })),
      rule: { rule: rule.rule, source: rule.source, words: fourEyesWords(rule.rule, rule.conditions), customerListed: cells.some((cell) => cell.partyId !== null && rule.partyIds.includes(cell.partyId)) },
      waiting: lotToPick((await atQuality(db, [header.id]))[0], inspectionsRows.filter((row) => row.status === 'OPEN')),
      holds,
    }
  })
}

