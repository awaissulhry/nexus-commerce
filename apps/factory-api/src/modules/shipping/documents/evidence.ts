import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { saidInOne, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { identityAt } from '@nexus/factory-domain/parties/tax'
import {
  completeProblems,
  evidenceKindWords,
  evidenceNeed,
  filingProblems,
  missingWords,
  needChangeProblems,
  stateAfterFiling,
  stateAfterReopen,
  stateWhenNeeded,
  summary,
  EVIDENCE_KINDS,
  type EvidenceKind,
  type TransportEvidenceStatus,
} from '@nexus/factory-domain/shipping/evidence/evidence'
import { SHIPPING_EVIDENCE_MANAGE } from '@nexus/factory-domain/shipping/shipments/permissions'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { siteDay } from '../../../core/zones'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import type { FilesRuntime } from '../../../platform/files/service'
import { officeContextOf } from '../access'
import { countryOf, leavingFrom } from '../customs/facts'
import { wayOf } from '../warehouse-leg/way'
import { readShipment, type ShipmentHeader } from '../store'
import { officeShipment } from '../shipments/shipments'
import { LIVE_FILE_STATUS } from '../../../platform/files/live' // s3-files (N11)

/**
 * Intra-EU transport evidence (B-W2a-48; LOG-090; art. 41 DL 331/1993, Reg. (EU) 282/2011 art. 45a; design
 * warehouse.shipments Export "intra-EU evidence files (art. 41 DL 331/93: POD, CMR, carrier invoice; W2a)"): the papers
 * are files of the shipment (StoredFile recordType "Shipment", kind ATTACHMENT, kept ten years), each filed through these
 * routes with its kind, kept as the file's category (W2b, B-W2b-19: StoredFile.category CMR | CARRIER_INVOICE | POD |
 * OTHER; W2a named it in an audit row); the shipment keeps the state (factory-domain shipping/evidence). Office only.
 *
 *   GET  /shipping/shipments/:id/evidence                       shipping.view: the state, why it is needed, the papers,
 *                                                                what is missing
 *   POST /shipping/shipments/:id/evidence/papers                shipping.evidence.manage + files.upload: a paper (its kind),
 *                                                                then the presigned PUT
 *   POST /shipping/shipments/:id/evidence/papers/:fileId/complete   confirmed: AWAITED → PARTIAL
 *   POST /shipping/shipments/:id/evidence/complete              a person says the papers are enough (COMPLETE, at + by)
 *   POST /shipping/shipments/:id/evidence/reopen                COMPLETE back (a paper found wrong), with the reason
 *   POST /shipping/shipments/:id/evidence/needed                the office says it does (or does not) need it, with the
 *                                                                reason (the automatic call was wrong)
 *
 * When the goods leave, the leaving command sets AWAITED for a zero-rated intra-EU sale (`markAwaitedInCommand`).
 * Every write is one command on the Shipment (its version bump locks the row).
 */

const PAPER = 'shipping.evidencePaper'
/** Ten years (art. 2220 c.c.; the VAT records' evidence). */
const RETAIN_YEARS = 10

export interface Paper {
  readonly fileId: string
  readonly kind: EvidenceKind
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly status: string
  readonly createdAt: string
}

/** The papers filed for a shipment: its files with an evidence category (B-W2b-19), not deleted. */
async function papersOf(db: CommandTx, shipmentId: string): Promise<Paper[]> {
  const files = await db.storedFile.findMany({
    where: { recordType: 'Shipment', recordId: shipmentId, category: { in: [...EVIDENCE_KINDS] }, status: LIVE_FILE_STATUS /* s3-files */ },
    select: { id: true, category: true, originalName: true, contentType: true, sizeBytes: true, status: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return files.map((file) => ({ fileId: file.id, kind: file.category as EvidenceKind, originalName: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes, status: file.status, createdAt: toUtcIso(file.createdAt) }))
}

const available = (papers: readonly Paper[]) => papers.filter((paper) => paper.status === 'AVAILABLE')

async function evidenceRow(db: CommandTx, shipmentId: string) {
  const row = await db.shipment.findUnique({ where: { id: shipmentId }, select: { transportEvidence: true, transportEvidenceAt: true, transportEvidenceById: true, transportEvidenceNote: true } })
  return row ?? { transportEvidence: 'NOT_NEEDED' as const, transportEvidenceAt: null, transportEvidenceById: null, transportEvidenceNote: null }
}

/** The customer's tax mode in force today; null: it has no tax details yet. */
async function taxModeToday(db: CommandTx, partyId: string, today: BusinessDate) {
  const rows = await db.partyTaxIdentity.findMany({ where: { partyId }, select: { taxMode: true, validFrom: true } })
  return identityAt(rows.map((row) => ({ taxMode: row.taxMode, validFrom: row.validFrom.toISOString().slice(0, 10) })), today)?.taxMode ?? null
}

/** Some pieces of it that go on their own: from which warehouse, to whom (../warehouse-parts). */
export interface PieceWay {
  readonly partId: string
  readonly siteId: string
  readonly shipTo: unknown
}
/** The same, that left and stands. */
interface SentPiece extends PieceWay {
  readonly pieces: number
  readonly sentAt: Date
}

/** Whether the shipment's sale needs the evidence (the order's VAT treatment, where it goes, the country it leaves). */
async function needOf(db: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'salesOrderId' | 'siteId' | 'shipTo' | 'shippedAt'>, piece?: PieceWay) {
  const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { taxMode: true, partyId: true } })
  // An order made before the customer had tax details: what the customer is today, else undecided (the proof is kept).
  const taxMode = order ? (order.taxMode ?? (await taxModeToday(db, order.partyId, await siteDay(db, shipment.siteId, serverClock.now())))) : 'IT_B2B'
  // The sale is the way to the customer: out of our warehouse once the goods lie there.
  const way = piece ?? (await wayOf(db, shipment))
  const { from } = await leavingFrom(db, way.siteId)
  const shipTo = way.shipTo as { country?: unknown; postalCode?: unknown; city?: unknown } | null
  const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
  // B-W2b-GF2: the postal code and town tell a special fiscal territory apart (an export, never art. 41).
  return evidenceNeed({ taxMode, shipToCountry: text(shipTo?.country), shipToPostalCode: text(shipTo?.postalCode), shipToCity: text(shipTo?.city), companyCountry: from })
}

/** Pieces of it that left our warehouse on their own and stand (../warehouse-parts), but one. */
const piecesOnTheirWay = async (db: CommandTx, shipmentId: string, but?: string): Promise<SentPiece[]> =>
  (await db.shipmentWarehousePart.findMany({ where: { shipmentId, takenBackAt: null, ...(but ? { id: { not: but } } : {}) }, select: { id: true, warehouseSiteId: true, shipTo: true, pieces: true, sentAt: true }, orderBy: { seq: 'asc' } })).map((part) => ({ partId: part.id, siteId: part.warehouseSiteId, shipTo: part.shipTo, pieces: part.pieces, sentAt: part.sentAt }))

/** Whether the shipment needs it, its own way first, then the way of pieces that left on their own; and the country it is about. */
async function needOfAll(db: CommandTx, shipment: ShipmentHeader) {
  const own = await needOf(db, shipment)
  if (!own.needed)
    for (const piece of await piecesOnTheirWay(db, shipment.id)) {
      const need = await needOf(db, shipment, piece)
      if (need.needed) return { ...need, country: countryOf(piece.shipTo) }
    }
  return { ...own, country: countryOf(shipment.shipTo) }
}

/** A proof that was complete and is asked again because more goods went to another state of the EU. */
interface AskedAgain {
  /** When it was complete, and who said so: papers filed until then prove nothing of what left after it. */
  readonly since: Date
  readonly byId: string | null
  /** The pieces it is asked again for; null: the rest of the shipment. */
  readonly partId: string | null
}
async function askedAgainOf(db: CommandTx, shipmentId: string): Promise<AskedAgain | null> {
  const last = await db.auditLog.findFirst({ where: { recordType: 'Shipment', recordId: shipmentId, action: { in: ['shipping.evidenceAwaited', 'shipping.evidenceComplete', 'shipping.evidenceForgotten'] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true, before: true, after: true } })
  if (last?.action !== 'shipping.evidenceAwaited') return null
  const before = last.before as { transportEvidence?: string; completedAt?: string; completedById?: string | null } | null
  if (before?.transportEvidence !== 'COMPLETE' || !before.completedAt) return null
  return { since: new Date(before.completedAt), byId: before.completedById ?? null, partId: (last.after as { partId?: string } | null)?.partId ?? null }
}
/** The papers that count for what is asked now: all of them, or, asked again, those filed since it was complete. */
const papersThatCount = (papers: readonly Paper[], again: AskedAgain | null): Paper[] => available(papers).filter((paper) => again === null || new Date(paper.createdAt).getTime() > again.since.getTime())

/** The record's evidence part (also the answer of every write here). */
export async function evidenceView(db: CommandTx, shipment: ShipmentHeader) {
  const row = await evidenceRow(db, shipment.id)
  const papers = await papersOf(db, shipment.id)
  const again = await askedAgainOf(db, shipment.id)
  const kinds = papersThatCount(papers, again).map((paper) => paper.kind)
  const need = await needOfAll(db, shipment)
  const status = row.transportEvidence as TransportEvidenceStatus
  // Pieces that went on their own and are not proven yet, by name: the page says of whom a paper is still to come.
  const toProve: { partId: string; name: string | null; city: string | null; country: string | null; pieces: number; sentAt: string }[] = []
  if (status === 'AWAITED' || status === 'PARTIAL')
    for (const piece of await piecesOnTheirWay(db, shipment.id)) {
      if (again !== null && piece.sentAt.getTime() <= again.since.getTime()) continue
      if (!(await needOf(db, shipment, piece)).needed) continue
      const place = piece.shipTo as { name?: unknown; city?: unknown } | null
      toProve.push({ partId: piece.partId, name: typeof place?.name === 'string' ? place.name : null, city: typeof place?.city === 'string' ? place.city : null, country: countryOf(piece.shipTo), pieces: piece.pieces, sentAt: toUtcIso(piece.sentAt) })
    }
  return {
    shipmentId: shipment.id,
    number: shipment.number,
    shipmentStatus: shipment.status,
    version: shipment.version,
    status,
    completedAt: row.transportEvidenceAt ? toUtcIso(row.transportEvidenceAt) : null,
    completedById: row.transportEvidenceById,
    note: row.transportEvidenceNote,
    need: need.words,
    neededBySale: need.needed,
    toCountry: need.country,
    toProve,
    papersCountSince: again && status !== 'COMPLETE' ? toUtcIso(again.since) : null,
    onFile: kinds.length > 0 ? summary(kinds) : null,
    missing: missingWords(status, kinds),
    papers: papers.map((paper) => ({ ...paper, kindWords: evidenceKindWords(paper.kind) })),
  }
}

export type EvidenceView = Awaited<ReturnType<typeof evidenceView>>

function changed(tools: CommandTools, shipment: ShipmentHeader, from: TransportEvidenceStatus, to: TransportEvidenceStatus, papers: number) {
  if (from === to) return
  tools.emit({ type: 'shipment.evidence_changed', subject: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, payload: { shipmentId: shipment.id, number: shipment.number, from, to, papers, partyId: shipment.partyId /* B-SA-004 */ } })
}

/**
 * Inside the leaving command (after the shipment is SHIPPED), and when goods are sent on from our warehouse: AWAITED for a zero-rated intra-EU sale. Answers the
 * state it set, or null when the sale needs none. `piece`: asked of the way of some pieces that leave on their own. A proof that was complete
 * is asked again: it proves nothing of goods that left after it.
 */
export async function markAwaitedInCommand(tools: CommandTools, shipment: ShipmentHeader, piece?: PieceWay): Promise<TransportEvidenceStatus | null> {
  const need = await needOf(tools.tx, shipment, piece)
  if (!need.needed) return null
  const row = await evidenceRow(tools.tx, shipment.id)
  if (row.transportEvidence === 'COMPLETE') {
    // Complete was said of what had left until then. These goods left after it: their proof is still to come.
    const papers = available(await papersOf(tools.tx, shipment.id)).length
    const to = stateAfterReopen(papers)
    await tools.tx.shipment.update({ where: { id: shipment.id }, data: { transportEvidence: to, transportEvidenceAt: null, transportEvidenceById: null }, select: { id: true } })
    const place = piece?.shipTo as { name?: unknown; city?: unknown } | null | undefined
    tools.audit({
      action: 'shipping.evidenceAwaited',
      recordType: 'Shipment',
      recordId: shipment.id,
      companyId: shipment.companyId,
      siteId: shipment.siteId,
      before: { transportEvidence: 'COMPLETE', completedAt: row.transportEvidenceAt ? toUtcIso(row.transportEvidenceAt) : null, completedById: row.transportEvidenceById },
      after: { transportEvidence: to, ...(piece ? { partId: piece.partId, city: typeof place?.city === 'string' ? place.city : null, country: countryOf(piece.shipTo) } : {}) },
    })
    changed(tools, shipment, 'COMPLETE', to, papers)
    return to
  }
  if (row.transportEvidence !== 'NOT_NEEDED') return null
  await tools.tx.shipment.update({ where: { id: shipment.id }, data: { transportEvidence: 'AWAITED' }, select: { id: true } })
  tools.audit({ action: 'shipping.evidenceAwaited', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { transportEvidence: 'NOT_NEEDED' }, after: { ...(piece ? { partId: piece.partId } : {}), transportEvidence: 'AWAITED' }, reason: need.words })
  changed(tools, shipment, 'NOT_NEEDED', 'AWAITED', 0)
  return 'AWAITED'
}

/**
 * Inside the command that takes pieces back: a proof that was awaited for THEM is awaited no more, unless other pieces that stand need it. One the
 * shipment itself began (its own way, or papers filed already) stays.
 */
export async function forgetAwaitedInCommand(tools: CommandTools, shipment: ShipmentHeader, partId: string): Promise<void> {
  const row = await evidenceRow(tools.tx, shipment.id)
  const again = await askedAgainOf(tools.tx, shipment.id)
  if (again && again.partId !== null && row.transportEvidence !== 'COMPLETE') {
    // It was asked again only for pieces that all are here again (whichever of them came back last), and nothing was filed for them: what was
    // complete is complete again.
    if (again.byId === null || papersThatCount(await papersOf(tools.tx, shipment.id), again).length > 0) return
    for (const piece of await piecesOnTheirWay(tools.tx, shipment.id, partId)) if (piece.sentAt.getTime() > again.since.getTime() && (await needOf(tools.tx, shipment, piece)).needed) return
    await tools.tx.shipment.update({ where: { id: shipment.id }, data: { transportEvidence: 'COMPLETE', transportEvidenceAt: again.since, transportEvidenceById: again.byId }, select: { id: true } })
    tools.audit({ action: 'shipping.evidenceForgotten', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { transportEvidence: row.transportEvidence }, after: { transportEvidence: 'COMPLETE', partId } })
    changed(tools, shipment, row.transportEvidence as TransportEvidenceStatus, 'COMPLETE', available(await papersOf(tools.tx, shipment.id)).length)
    return
  }
  if (row.transportEvidence !== 'AWAITED') return
  const last = await tools.tx.auditLog.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, action: 'shipping.evidenceAwaited' }, orderBy: { at: 'desc' }, select: { after: true } })
  if (typeof (last?.after as { partId?: unknown } | null)?.partId !== 'string') return
  for (const piece of await piecesOnTheirWay(tools.tx, shipment.id, partId)) if ((await needOf(tools.tx, shipment, piece)).needed) return
  await tools.tx.shipment.update({ where: { id: shipment.id }, data: { transportEvidence: 'NOT_NEEDED' }, select: { id: true } })
  tools.audit({ action: 'shipping.evidenceForgotten', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { transportEvidence: 'AWAITED' }, after: { transportEvidence: 'NOT_NEEDED', partId } })
  changed(tools, shipment, 'AWAITED', 'NOT_NEEDED', 0)
}

/** GET /shipping/shipments/:shipmentId/evidence */
export async function getEvidence(caller: CommandCaller, shipmentId: string) {
  const shipment = await officeShipment(caller, shipmentId)
  return { evidence: await caller.withClient((client) => evidenceView(client, shipment)) }
}

/** A command on the shipment (its version bump locks the row), answering the evidence as it is then. */
async function onShipment(caller: CommandCaller, shipment: ShipmentHeader, spec: { name: `shipping.${string}`; idempotencyKey: string | undefined; input: unknown; version: number | undefined }, work: (tools: CommandTools, current: ShipmentHeader) => Promise<void>) {
  const { result } = await command(caller, { name: spec.name, idempotencyKey: spec.idempotencyKey, input: spec.input, record: { type: 'Shipment', id: shipment.id, expectedVersion: spec.version } }, async (tools) => {
    const current = await readShipment(tools.tx, shipment.id)
    if (!current) throw new NotFoundError('Shipment not found.')
    await work(tools, current)
    return { evidence: await evidenceView(tools.tx, (await readShipment(tools.tx, shipment.id))!) }
  })
  return result
}

export interface PaperBody {
  readonly kind: EvidenceKind
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
}

/** POST /shipping/shipments/:shipmentId/evidence/papers: a paper and its kind, then the presigned PUT. */
export async function announcePaper(files: FilesRuntime, caller: CommandCaller, shipmentId: string, body: PaperBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_EVIDENCE_MANAGE)
  if (!can(actorOf(context), FILES_UPLOAD, { companyId: shipment.companyId, siteId: shipment.siteId, partyId: shipment.partyId })) throw new ForbiddenError('Filing a paper needs the right to upload files over the company.', 'Per archiviare un documento serve il diritto di caricare file per la società.')
  const row = await caller.withClient((client) => evidenceRow(client, shipment.id))
  const problems = filingProblems(shipment.status, row.transportEvidence as TransportEvidenceStatus)
  if (problems.length > 0) throw new InvalidStateError(saidInOne(problems))
  const retainUntil = new Date(files.clock.now().getTime())
  retainUntil.setUTCFullYear(retainUntil.getUTCFullYear() + RETAIN_YEARS)
  const upload = await requestUpload(
    files,
    caller,
    { companyId: shipment.companyId, recordType: 'Shipment', recordId: shipment.id, kind: 'ATTACHMENT', originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256, retainUntil: retainUntil.toISOString() },
    idempotencyKey,
  )
  // B-W2b-19: the paper's kind is the file's category (set here, on the shipment's own file; the audit row keeps who and when).
  await command(caller, { name: PAPER, ...(idempotencyKey ? { idempotencyKey: `${idempotencyKey}:kind` } : {}), input: { shipmentId, fileId: upload.file.id, kind: body.kind } }, async (tools) => {
    const file = await tools.tx.storedFile.findFirst({ where: { id: upload.file.id, recordType: 'Shipment', recordId: shipment.id }, select: { category: true } })
    if (!file) throw new NotFoundError('The paper is not a file of this shipment.')
    if (file.category === body.kind) {
      tools.audit({ action: 'shipping.evidencePaperAgain', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { fileId: upload.file.id } })
      return { fileId: upload.file.id }
    }
    await tools.tx.storedFile.update({ where: { id: upload.file.id }, data: { category: body.kind }, select: { id: true } })
    tools.audit({ action: PAPER, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { category: file.category }, after: { fileId: upload.file.id, kind: body.kind, originalName: upload.file.originalName } })
    return { fileId: upload.file.id }
  })
  return upload
}

/** POST /shipping/shipments/:shipmentId/evidence/papers/:fileId/complete: the upload confirmed; AWAITED → PARTIAL. */
export async function completePaper(files: FilesRuntime, caller: CommandCaller, shipmentId: string, fileId: string, body: { version?: number | undefined }, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_EVIDENCE_MANAGE)
  const paper = isUuid(fileId) ? (await caller.withClient((client) => papersOf(client, shipment.id))).find((entry) => entry.fileId === fileId) : undefined
  if (!paper) throw new NotFoundError('Paper not found on this shipment.')
  const file = await completeUpload(files, caller, fileId, idempotencyKey)
  if (file.status !== 'AVAILABLE') return { file, evidence: await caller.withClient(async (client) => evidenceView(client, (await readShipment(client, shipment.id))!)) }
  const answer = await onShipment(caller, shipment, { name: 'shipping.evidenceFiled', idempotencyKey: idempotencyKey ? `${idempotencyKey}:state` : undefined, input: { shipmentId, fileId }, version: body.version }, async (tools, current) => {
    const row = await evidenceRow(tools.tx, current.id)
    const from = row.transportEvidence as TransportEvidenceStatus
    const to = stateAfterFiling(from)
    const papers = available(await papersOf(tools.tx, current.id)).length
    if (to !== from) await tools.tx.shipment.update({ where: { id: current.id }, data: { transportEvidence: to }, select: { id: true } })
    tools.audit({ action: 'shipping.evidenceFiled', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { transportEvidence: from }, after: { transportEvidence: to, fileId, kind: paper.kind, papers } })
    changed(tools, current, from, to, papers)
  })
  return { file, ...answer }
}

/** POST /shipping/shipments/:shipmentId/evidence/complete: a person says the papers are enough. */
export async function completeEvidence(caller: CommandCaller, shipmentId: string, body: { version?: number | undefined; note?: string | null | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_EVIDENCE_MANAGE)
  return onShipment(caller, shipment, { name: 'shipping.evidenceComplete', idempotencyKey, input: { shipmentId, ...body }, version: body.version }, async (tools, current) => {
    const row = await evidenceRow(tools.tx, current.id)
    const from = row.transportEvidence as TransportEvidenceStatus
    // Asked again for goods that left later: the papers of those before prove nothing of them.
    const papers = papersThatCount(await papersOf(tools.tx, current.id), await askedAgainOf(tools.tx, current.id))
    const problems = completeProblems(from, papers.map((paper) => paper.kind))
    if (problems.length > 0) throw new InvalidStateError(saidInOne(problems))
    const note = body.note?.trim() ? body.note.trim() : row.transportEvidenceNote
    await tools.tx.shipment.update({ where: { id: current.id }, data: { transportEvidence: 'COMPLETE', transportEvidenceAt: tools.now, transportEvidenceById: context.actorId, transportEvidenceNote: note }, select: { id: true } })
    tools.audit({ action: 'shipping.evidenceComplete', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { transportEvidence: from }, after: { transportEvidence: 'COMPLETE', papers: papers.map((paper) => ({ fileId: paper.fileId, kind: paper.kind })) } })
    changed(tools, current, from, 'COMPLETE', papers.length)
  })
}

/** POST /shipping/shipments/:shipmentId/evidence/reopen: COMPLETE back, with the reason. */
export async function reopenEvidence(caller: CommandCaller, shipmentId: string, body: { version?: number | undefined; reason: string }, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_EVIDENCE_MANAGE)
  return onShipment(caller, shipment, { name: 'shipping.evidenceReopen', idempotencyKey, input: { shipmentId, ...body }, version: body.version }, async (tools, current) => {
    const row = await evidenceRow(tools.tx, current.id)
    if (row.transportEvidence !== 'COMPLETE') throw new InvalidStateError(`The transport evidence is ${row.transportEvidence}: only COMPLETE evidence is reopened.`, 'Si riapre solo una prova di trasporto completa: questa non lo è.')
    const papers = available(await papersOf(tools.tx, current.id)).length
    const to = stateAfterReopen(papers)
    await tools.tx.shipment.update({ where: { id: current.id }, data: { transportEvidence: to, transportEvidenceAt: null, transportEvidenceById: null }, select: { id: true } })
    tools.audit({ action: 'shipping.evidenceReopen', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { transportEvidence: 'COMPLETE', completedAt: row.transportEvidenceAt ? toUtcIso(row.transportEvidenceAt) : null }, after: { transportEvidence: to }, reason: body.reason })
    changed(tools, current, 'COMPLETE', to, papers)
  })
}

/** POST /shipping/shipments/:shipmentId/evidence/needed: the office says the shipment does (or does not) need it. */
export async function setEvidenceNeeded(caller: CommandCaller, shipmentId: string, body: { version?: number | undefined; needed: boolean; reason: string }, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_EVIDENCE_MANAGE)
  return onShipment(caller, shipment, { name: 'shipping.evidenceNeeded', idempotencyKey, input: { shipmentId, ...body }, version: body.version }, async (tools, current) => {
    const row = await evidenceRow(tools.tx, current.id)
    const from = row.transportEvidence as TransportEvidenceStatus
    const papers = available(await papersOf(tools.tx, current.id)).length
    const problems = needChangeProblems(current.status, from, body.needed, papers)
    if (problems.length > 0) throw new InvalidStateError(saidInOne(problems))
    const to: TransportEvidenceStatus = body.needed ? stateWhenNeeded(papers) : 'NOT_NEEDED'
    await tools.tx.shipment.update({ where: { id: current.id }, data: { transportEvidence: to }, select: { id: true } })
    tools.audit({ action: 'shipping.evidenceNeeded', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { transportEvidence: from }, after: { transportEvidence: to, needed: body.needed }, reason: body.reason })
    changed(tools, current, from, to, papers)
  })
}
