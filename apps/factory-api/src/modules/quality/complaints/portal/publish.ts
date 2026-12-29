import { FILES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import { QUALITY_CAPA_VIEW } from '@nexus/factory-domain/quality/capa/permissions'
import { QUALITY_COMPLAINTS_MANAGE } from '@nexus/factory-domain/quality/complaints/permissions'
import { COMPLAINT_RECORD, type ComplaintStatus } from '@nexus/factory-domain/quality/complaints/rules'
import { publishHeld, shareHeld } from '@nexus/factory-domain/sales/portal-returns/rules'
import { command, type CommandCaller, type CommandTools } from '../../../../core/command'
import { actorOf } from '../../../../core/context'
import { companyLegalOf } from '../../../../platform/documents/documents'
import { putGeneratedFile, recordGeneratedFile } from '../../../../platform/files/files'
import type { FilesRuntime } from '../../../../platform/files/service'
import { capasOf, portalOnFor } from '../../../sales/portal-returns/store'
import { customerEditionOf } from '../../capa/report'
import type { Reader } from '../../capa/store'
import { officeComplaint } from '../access'
import { keepLetterInCommand, prepareLetter } from '../answer'
import { recordOf } from '../log'
import { lockComplaint, touchComplaint } from '../store'

/**
 * The office's two acts that reach the customer outside (B-W2b-192, follow-ups of B-W2b-113 and B-W2b-108):
 *
 *   POST /quality/complaints/:id/answer/publish {version}   CO5:02 — the answer letter as written (B-W2b-113's Answer tab)
 *        published to the customer: the same letter version kept (GeneratedDocument COMPLAINT_ANSWER, shared with the
 *        customer's party), the complaint ANSWERED with answeredAt, answerDocumentId, answeredById and answeredVia PORTAL in
 *        ONE update, no mail (B-W2b-113's send stays EMAIL). The portal's Quality role and the claim link that opened the
 *        complaint read it. Only for a customer whose portal is on, or a complaint that came by a claim link.
 *   POST /quality/complaints/:id/share-eight-d {capaId?}    CO5:01 — "Share with the customer" of the 8D: the newest 8D
 *        report kept on the complaint's CAPA (B-W2b-108, an OFFICE file of the Capa) goes onto the complaint as the customer's
 *        own edition (capa/report.ts customerEditionOf: the same report with their own complaint numbers, never the office's
 *        CAPA, NCR and complaint series; the brand wall), shared with the customer's party for the portal and its links
 *        (GeneratedDocument EIGHT_D of the complaint, with the fingerprint of the kept report it is the edition of); a CAPA
 *        that changed since the kept version is refused (REPORT_OUTDATED);
 *        the CAPA's own file stays the office's. The same report shared twice is answered `made: false`.
 *
 * quality.complaints.manage over the complaint; the share also files.manage over its company (sharing a file) and
 * quality.capa.view over the CAPA. Each is ONE command(); the publish locks the complaint at the screen's version.
 */

const held = (code: string, words: string) => new DomainError('invalid_state', words, [{ path: `held/${code}`, message: words }])

export async function publishAnswer(files: FilesRuntime, caller: CommandCaller, complaintId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const { context, complaint: seen } = await officeComplaint(caller, complaintId, QUALITY_COMPLAINTS_MANAGE)
  const portalOn = await caller.withClient((db) => portalOnFor(db, seen.partyId))
  const first = publishHeld({ status: seen.status as ComplaintStatus, answerText: seen.answerText, answerLanguage: seen.answerLanguage, portalOn, channel: seen.channel })
  if (first) throw held(first.code, first.words)
  const problems: Issue[] = legalProblems(await companyLegalOf(caller, seen.companyId)).map((issue) => ({ ...issue, path: `letter/${issue.path}` }))
  if (seen.answerFileIds.length > 0) {
    const attached = await caller.withClient((db) => db.storedFile.findMany({ where: { id: { in: seen.answerFileIds } }, select: { originalName: true, visibility: true, partyId: true, status: true } }))
    for (const file of attached) if (file.status !== 'AVAILABLE' || !file.visibility.includes('PARTNER') || file.partyId !== seen.partyId) problems.push({ path: 'fileIds', ...inWords(`${file.originalName} is not shared with the customer: share it first.`, `${file.originalName} non è condiviso con il cliente: prima condividilo.`) })
  }
  if (problems.length > 0) throw new DomainError('conflict', problems.length === 1 ? problems[0]!.message : 'The answer letter cannot be published as it stands.', problems, problems.length === 1 ? undefined : { en: 'The answer letter cannot be published as it stands.', it: 'La lettera di risposta così non si può pubblicare.' })
  const prepared = await prepareLetter(files, caller, context, seen)
  const { result } = await command(caller, { name: 'complaints.publishAnswer', idempotencyKey, input: { complaintId, ...body } }, async (tools) => {
    const row = await lockComplaint(tools, seen.id, body.version)
    const again = publishHeld({ status: row.status as ComplaintStatus, answerText: row.answerText, answerLanguage: row.answerLanguage, portalOn, channel: row.channel })
    if (again) throw held(again.code, again.words)
    const kept = await keepLetterInCommand(tools, row, prepared)
    const from = row.status as ComplaintStatus
    const after = await touchComplaint(tools, row, { status: 'ANSWERED', answeredAt: tools.now, answerDocumentId: kept.id, answeredById: context.actorId, answeredVia: 'PORTAL' })
    tools.audit({
      action: 'complaints.publishAnswer',
      recordType: COMPLAINT_RECORD,
      recordId: row.id,
      companyId: row.companyId,
      before: { status: from, answeredAt: row.answeredAt ? toUtcIso(row.answeredAt) : null, version: row.version },
      after: { status: 'ANSWERED', answeredAt: toUtcIso(tools.now), answerDocumentId: kept.id, version: kept.version, via: 'PORTAL', language: row.answerLanguage, files: row.answerFileIds.length, rowVersion: after.version },
    })
    tools.emit({ type: 'complaint.changed', subject: row.id, companyId: row.companyId, payload: { complaintId: row.id, number: row.number, fields: ['answer'] } })
    tools.emit({ type: 'complaint.status_changed', subject: row.id, companyId: row.companyId, payload: { complaintId: row.id, number: row.number, from, to: 'ANSWERED' } })
    tools.emit({ type: 'complaint_answer.published', subject: row.id, companyId: row.companyId, payload: { complaintId: row.id, number: row.number, partyId: row.partyId, documentId: kept.id, version: kept.version } })
    return { document: { id: kept.id, version: kept.version, fileId: kept.fileId } }
  })
  return { complaint: await recordOf(caller, seen.id), document: result.document }
}

// ---- B-TH-031 (WALL-G06, W15; Owner rule 2026-11-16 "one brand must not be able to see anything related to any other brand") --
/**
 * Why the CAPA's 8D may not go to this complaint's customer (null: it may): the CAPA is written for another customer
 * (OTHER_CUSTOMER), it answers complaints of other customers too (OTHER_CUSTOMERS_COMPLAINTS), or the kept report was made
 * while a complaint of another customer was one of its sources and printed its number (REPORT_OUTDATED: keep a new version).
 * The words are the office's: they name the other customer's records (the office sees the real reason; nothing reaches the
 * customer). The report prints only the named customer's complaints (capa/report.ts), so an 8D written for this customer is
 * never refused for a source of another customer that came later.
 */
async function eightDWallProblem(
  db: Reader,
  capa: { readonly id: string; readonly number: string; readonly customerId: string | null },
  report: { readonly createdAt: Date },
  partyId: string,
): Promise<{ code: string; words: string } | null> {
  if (capa.customerId !== null && capa.customerId !== partyId) {
    const other = await db.party.findUnique({ where: { id: capa.customerId }, select: { legalName: true, tradeName: true } })
    const name = other ? other.tradeName?.trim() || other.legalName : 'another customer'
    return { code: 'OTHER_CUSTOMER', words: `${capa.number} is written for ${name}: an 8D goes only to its own customer.` }
  }
  if (capa.customerId !== null) return null
  const sources = await db.capaSource.findMany({ where: { capaId: capa.id, recordType: COMPLAINT_RECORD }, select: { recordId: true } })
  const complaints = sources.length === 0 ? [] : await db.complaint.findMany({ where: { id: { in: sources.map((source) => source.recordId) } }, select: { number: true, partyId: true }, orderBy: { number: 'asc' } })
  const others = complaints.filter((row) => row.partyId !== partyId)
  if (others.length > 0) {
    return { code: 'OTHER_CUSTOMERS_COMPLAINTS', words: `${capa.number} also answers ${others.map((row) => row.number).join(', ')} of another customer: write this customer's own 8D (name the customer on it), or take those complaints off first.` }
  }
  // A complaint of another customer taken off after the kept version: that version still prints its number.
  const removed = await db.auditLog.findMany({ where: { recordType: 'Capa', recordId: capa.id, action: 'quality.removeCapaSource', at: { gte: report.createdAt } }, select: { before: true } })
  const removedIds = removed.flatMap((row) => {
    const before = row.before as { recordType?: unknown; recordId?: unknown } | null
    return before && before.recordType === COMPLAINT_RECORD && typeof before.recordId === 'string' && isUuid(before.recordId) ? [before.recordId] : []
  })
  const printed = removedIds.length === 0 ? [] : await db.complaint.findMany({ where: { id: { in: removedIds } }, select: { number: true, partyId: true }, orderBy: { number: 'asc' } })
  const stale = printed.filter((row) => row.partyId !== partyId)
  if (stale.length > 0) {
    return { code: 'REPORT_OUTDATED', words: `The kept 8D report of ${capa.number} still names ${stale.map((row) => row.number).join(', ')} of another customer: keep a new version first.` }
  }
  return null
}

/** The customer's edition of this kept 8D that the complaint has already (its file), or null: the same report is shared once. */
async function sharedEditionOf(db: Reader | CommandTools['tx'], complaintId: string, report: { readonly fingerprint: string; readonly language: string }): Promise<string | null> {
  const editions = await db.generatedDocument.findMany({ where: { recordType: COMPLAINT_RECORD, recordId: complaintId, kind: 'EIGHT_D', fingerprint: report.fingerprint, language: report.language }, select: { fileId: true }, orderBy: { version: 'desc' } })
  const file = editions.length === 0 ? null : await db.storedFile.findFirst({ where: { id: { in: editions.map((edition) => edition.fileId) }, status: 'AVAILABLE' }, select: { id: true } })
  return file?.id ?? null
}

export async function shareEightD(files: FilesRuntime, caller: CommandCaller, complaintId: string, body: { readonly capaId?: string | undefined }, idempotencyKey?: string) {
  const { context, complaint } = await officeComplaint(caller, complaintId, QUALITY_COMPLAINTS_MANAGE)
  if (!can(actorOf(context), FILES_MANAGE, { companyId: complaint.companyId })) throw new ForbiddenError('Sharing a file with the customer needs the right to share files over the company.', 'Per condividere un file con il cliente serve il permesso di condividere i file della società.')
  const facts = await caller.withClient(async (db) => {
    const capas = await db.capaSource.findMany({ where: { recordType: COMPLAINT_RECORD, recordId: complaint.id }, select: { capaId: true } })
    const wanted = body.capaId ? capas.find((source) => source.capaId === body.capaId) : null
    if (body.capaId && (!isUuid(body.capaId) || !wanted)) return null
    const capa = wanted
      ? await db.capa.findUnique({ where: { id: wanted.capaId }, select: { id: true, number: true, type: true, companyId: true, customerId: true, status: true } })
      : await (async () => {
          const newest = (await capasOf(db, [complaint.id])).get(complaint.id)
          return newest ? db.capa.findUnique({ where: { id: newest.id }, select: { id: true, number: true, type: true, companyId: true, customerId: true, status: true } }) : null
        })()
    const report = capa ? await db.generatedDocument.findFirst({ where: { recordType: 'Capa', recordId: capa.id, kind: 'EIGHT_D' }, select: { id: true, version: true, fileId: true, createdAt: true, fingerprint: true, language: true }, orderBy: { version: 'desc' } }) : null
    const shared = report ? await sharedEditionOf(db, complaint.id, report) : null
    return { capa, report, shared }
  })
  if (!facts) throw new NotFoundError('That CAPA was not opened from this complaint.', 'Quella CAPA non è nata da questo reclamo.')
  if (facts.capa && !can(actorOf(context), QUALITY_CAPA_VIEW, { companyId: facts.capa.companyId, ...(facts.capa.customerId ? { partyId: facts.capa.customerId } : {}) })) throw new NotFoundError('That CAPA was not opened from this complaint.', 'Quella CAPA non è nata da questo reclamo.')
  const problem = shareHeld({ capaType: facts.capa ? (facts.capa.type as 'CAPA' | 'EIGHT_D') : null, reportFileId: facts.report?.fileId ?? null })
  if (problem) throw held(problem.code, problem.words)
  const capa = facts.capa!
  const report = facts.report!
  // B-TH-031 (WALL-G06, W15): the brand wall — an 8D goes to a customer only when it is that customer's alone.
  const wall = await caller.withClient((db) => eightDWallProblem(db, capa, report, complaint.partyId))
  if (wall) throw held(wall.code, wall.words)
  if (facts.shared) return { complaint: await recordOf(caller, complaint.id), shared: { fileId: facts.shared, sourceFileId: report.fileId, capaNumber: capa.number, version: report.version, made: false } }
  const edition = await customerEditionOf(caller, capa.id, report, complaint.partyId)
  if (!edition) throw held('REPORT_OUTDATED', `${capa.number} changed after its 8D report was kept (version ${report.version}): keep a new version first.`)
  const prepared = await putGeneratedFile(files, caller, { companyId: complaint.companyId, recordType: COMPLAINT_RECORD, recordId: complaint.id, kind: 'DOCUMENT', originalName: edition.fileName, contentType: 'application/pdf', body: edition.pdf, visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: complaint.partyId })
  const { result } = await command(caller, { name: 'complaints.shareEightD', idempotencyKey, input: { complaintId, capaId: capa.id, fileId: report.fileId } }, async (tools) => {
    // One share at a time on a complaint (a closed one too): the next version, and never the same report twice.
    await tools.tx.$queryRaw`SELECT "id" FROM "Complaint" WHERE "id" = ${complaint.id}::uuid FOR UPDATE`
    const meanwhile = await sharedEditionOf(tools.tx, complaint.id, report)
    if (meanwhile) return { fileId: meanwhile, made: false }
    const file = await recordGeneratedFile(tools, prepared, { details: { documentType: 'EIGHT_D', capaId: capa.id, number: capa.number, version: report.version, sharedWith: complaint.partyId } })
    const last = await tools.tx.generatedDocument.findFirst({ where: { recordType: COMPLAINT_RECORD, recordId: complaint.id, kind: 'EIGHT_D' }, select: { version: true }, orderBy: { version: 'desc' } })
    await tools.tx.generatedDocument.create({
      data: { id: newId(), companyId: complaint.companyId, siteId: null, recordType: COMPLAINT_RECORD, recordId: complaint.id, kind: 'EIGHT_D', version: (last?.version ?? 0) + 1, fingerprint: report.fingerprint, language: edition.language, number: edition.number, fileId: file.id, createdAt: tools.now, createdById: context.actorId },
      select: { id: true },
    })
    tools.audit({ action: 'complaints.shareEightD', recordType: COMPLAINT_RECORD, recordId: complaint.id, companyId: complaint.companyId, after: { fileId: file.id, sourceFileId: report.fileId, capaId: capa.id, capaNumber: capa.number, reportVersion: report.version } })
    tools.emit({ type: 'complaint_document.shared', subject: complaint.id, companyId: complaint.companyId, payload: { complaintId: complaint.id, number: complaint.number, partyId: complaint.partyId, capaId: capa.id, fileId: file.id, sourceFileId: report.fileId } })
    return { fileId: file.id, made: true }
  })
  return { complaint: await recordOf(caller, complaint.id), shared: { fileId: result.fileId, sourceFileId: report.fileId, capaNumber: capa.number, version: report.version, made: result.made } }
}
