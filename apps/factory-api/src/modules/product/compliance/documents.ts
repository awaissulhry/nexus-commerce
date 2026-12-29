import type { FastifyRequest } from 'fastify'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { ComplianceDocumentDetail, UploadDocumentBody } from '@nexus/factory-domain/product/compliance/contracts'
import { DECLARATIONS_MANAGE, STYLE_COMPLIANCE_READERS, STYLE_COMPLIANCE_VIEW } from '@nexus/factory-domain/product/compliance/permissions'
import {
  SAME_FILE_OTHER_PAPER,
  classificationOf,
  DOCUMENT_CONTENT_TYPE,
  DOCUMENT_RETENTION_YEARS,
  DOCUMENT_WORDS,
  documentUploadProblems,
  issuePlan,
  type DocumentFacts,
  type DocumentKind,
  type DocumentStatus,
} from '@nexus/factory-domain/product/compliance/rules'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { completeUpload, downloadFile, requestUpload, retainFilesInCommand, systemCallerOf } from '../../../platform/files/files'
import type { FileView } from '../../../platform/files/contract'
import { addYears } from '../../../platform/files/rules'
import { processFiles } from '../../../platform/files/service'
import { officeOf } from '../../compliance/certificates/certificates'
import { assertMayWrite, lockStyle } from '../styles/store'
import { putCopiesBackInCommand, takeCopiesOffInCommand, type PaperOf, type WentOut } from '../../shipping/documents/taken-back'
import { assertSignedFile } from './signed-file'
import {
  assertTabReader,
  complianceCommand,
  currentFileOf,
  DOCUMENT_SELECT,
  documentFactsOf,
  FILE_SELECT,
  readDocumentFiles,
  readDocuments,
  readLabel,
  readMaker,
  readVisibleStyle,
  STYLE_SELECT,
  styleFactsOf,
  type DocumentRow,
  type FileRow,
  type Reader,
} from './read'

/**
 * The signed EU Declaration of Conformity and the user information leaflet of a style revision (B-W1-20; LOG-020;
 * Reg. (EU) 2016/425 art. 8(3)(7)(8), art. 15, Annex II 1.4, Annex IX). The DoC GENERATOR is W2b (PRD-292): here the
 * Owner uploads the PDF signed by hand, per style revision and language, through the files platform:
 *
 *   announce   POST …/compliance/documents: the style must be PPE; ONE command finds the ComplianceDocument of that
 *              style, kind, language and style revision NUMBER, or makes it DRAFT (the maker it names: the revision's
 *              garment label's, else the brand's, else the company's; the style's standard); then files.requestUpload
 *              for a DOCUMENT file (application/pdf) on it → the presigned PUT
 *   confirm    POST …/documents/:documentId/files/:fileId/complete: files.completeUpload (the store's HEAD) → AVAILABLE,
 *              then ONE command on the document (its version moves): a DRAFT becomes ISSUED (the older revisions'
 *              issued ones of that kind and language SUPERSEDED; a late upload for an older revision is superseded at
 *              once), an issued one gets a new version (the earlier file is kept); the file is kept ten years
 *              (art. 8(3)); events style.compliance_document_issued | _replaced
 *   read       the documents, one with every file version, a version's 60-second download
 *
 * A file that did not match what was announced is QUARANTINED by the files platform and changes nothing here. Confirming
 * a file again changes nothing either.
 */

const WITHDRAWN = (kind: DocumentKind, language: string, revision: number) =>
  new InvalidStateError(`The ${DOCUMENT_WORDS[kind]} in ${language} for version ${revision} was withdrawn; a withdrawn document takes no new version.`, `Questo documento (${language}, versione ${revision}) è stato ritirato: non prende una versione nuova.`)

function mayUpload(context: RequestContext, companyId: string | null): void {
  assertMayWrite(context, DECLARATIONS_MANAGE, companyId)
  // The file itself is the files platform's (files.upload); checked first, so no DRAFT is left without its upload.
  if (!can(actorOf(context), FILES_UPLOAD, { companyId })) throw new ForbiddenError()
}

/** The document of this style as the caller may see it (its style's view; the tab's reads pass both reader rights, owb-b-f1d), or not found. */
async function readVisibleDocument(client: Reader, context: RequestContext, styleId: string, documentId: string, readers: readonly Permission[] = [STYLE_COMPLIANCE_VIEW]): Promise<DocumentRow> {
  await readVisibleStyle(client, context, styleId, readers)
  if (!isUuid(documentId)) throw new NotFoundError('Document not found.', 'Il documento non si trova.')
  // B-W2b-257: W1's routes see the signed documents only (a generated draft is the DoC generator's).
  const row = await client.complianceDocument.findFirst({ where: { id: documentId, styleId, origin: 'SIGNED' }, select: DOCUMENT_SELECT })
  if (!row) throw new NotFoundError('Document not found.', 'Il documento non si trova.')
  return row
}

function detailOf(row: DocumentRow, files: readonly FileRow[]): ComplianceDocumentDetail {
  const facts = documentFactsOf(row, files)
  const current = row.status === 'ISSUED' || row.status === 'SUPERSEDED' ? currentFileOf(files.filter((file) => file.recordId === row.id)) : null
  return {
    ...facts,
    styleId: row.styleId,
    companyId: row.companyId,
    makerPartyId: row.makerPartyId,
    makerName: row.makerName,
    makerAddress: row.makerAddress,
    standards: row.standards,
    createdAt: toUtcIso(row.createdAt),
    files: files
      .filter((file) => file.recordId === row.id)
      .map((file) => ({
        id: file.id,
        originalName: file.originalName,
        contentType: file.contentType,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
        status: file.status,
        quarantineReason: file.quarantineReason,
        availableAt: file.availableAt ? toUtcIso(file.availableAt) : null,
        retainUntil: file.retainUntil ? toUtcIso(file.retainUntil) : null,
        createdAt: toUtcIso(file.createdAt),
        current: current !== null && file.id === current.id,
      })),
  }
}

async function detailWith(client: Reader, documentId: string): Promise<ComplianceDocumentDetail> {
  const row = await client.complianceDocument.findUniqueOrThrow({ where: { id: documentId }, select: DOCUMENT_SELECT })
  return detailOf(row, await readDocumentFiles(client, [row.id]))
}

/** GET …/compliance/documents: the style's documents, every revision (filtered by kind, language, revision). */
export async function listDocuments(
  caller: CommandCaller,
  styleId: string,
  query: { kind?: DocumentKind | undefined; language?: string | undefined; revisionId?: string | undefined },
): Promise<DocumentFacts[]> {
  const context = officeOf(caller)
  assertTabReader(context) // owb-b-f1d
  return caller.withClient(async (client) => {
    await readVisibleStyle(client, context, styleId, STYLE_COMPLIANCE_READERS)
    let revision: number | undefined
    if (query.revisionId !== undefined) {
      const found = await client.styleRevision.findFirst({ where: { id: query.revisionId, styleId }, select: { revision: true } })
      if (!found) throw new ValidationError('The version is not valid.', [{ path: 'querystring/revisionId', ...inWords('Not a version of the style.', 'Non è una versione del modello.') }], 'La versione non è valida.')
      revision = found.revision
    }
    const { facts } = await readDocuments(client, styleId, { kind: query.kind, language: query.language })
    return revision === undefined ? facts : facts.filter((document) => document.revision === revision)
  })
}

/** GET …/compliance/documents/:documentId: the document with every file version, newest first. */
export async function getDocument(caller: CommandCaller, styleId: string, documentId: string): Promise<ComplianceDocumentDetail> {
  const context = officeOf(caller)
  assertTabReader(context) // owb-b-f1d
  return caller.withClient(async (client) => {
    const row = await readVisibleDocument(client, context, styleId, documentId, STYLE_COMPLIANCE_READERS)
    return detailOf(row, await readDocumentFiles(client, [row.id]))
  })
}

/** POST …/compliance/documents: the document (made DRAFT when new) and the presigned upload of its signed PDF. */
export async function uploadDocument(caller: CommandCaller, styleId: string, body: UploadDocumentBody, idempotencyKey?: string) {
  const context = officeOf(caller)
  const problems = documentUploadProblems(body)
  if (problems.length > 0) throw new ValidationError('The upload is not valid.', problems.map((problem) => ({ path: `body/${problem.path}`, message: problem.message })), 'Il caricamento non è valido.')
  const style = await caller.withClient((client) => readVisibleStyle(client, context, styleId))
  mayUpload(context, style.companyId)
  if (!classificationOf(styleFactsOf(style)).documentsRequired) {
    throw new InvalidStateError(`Style ${style.code} is not PPE: it has no Declaration of Conformity or user information leaflet.`, `Il modello ${style.code} non è un DPI: non ha una dichiarazione di conformità né una nota informativa.`)
  }

  const { result: documentId } = await complianceCommand(
    caller,
    { name: 'product.compliance.prepareDocument', idempotencyKey, input: { styleId, ...body } },
    async ({ tx, audit, context: inside }) => {
      // The style row first: two first uploads of one document take turns (the second finds the first one's row).
      await lockStyle(tx, styleId)
      const current = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: STYLE_SELECT })
      const revision = await tx.styleRevision.findFirst({ where: { id: body.revisionId, styleId }, select: { id: true, revision: true, labelTemplateId: true } })
      if (!revision) throw new ValidationError('The upload is not valid.', [{ path: 'body/revisionId', ...inWords('Not a version of the style.', 'Non è una versione del modello.') }], 'Il caricamento non è valido.')
      const announced = { revisionId: revision.id, originalName: body.originalName, sizeBytes: body.sizeBytes, sha256: body.sha256, ...(body.holdsBoth ? { holdsBothPapers: true } : {}) }
      // One file is one paper: the declaration given twice would open what waits for the other one. A PDF that really holds both papers passes
      // with somebody's word for it, kept in the history.
      const other = await tx.complianceDocument.findMany({ where: { styleId, kind: { not: body.kind }, origin: 'SIGNED', status: { not: 'WITHDRAWN' } }, select: { id: true, kind: true } })
      const twin = other.length === 0 ? null : await tx.storedFile.findFirst({ where: { recordType: 'ComplianceDocument', recordId: { in: other.map((entry) => entry.id) }, sha256: body.sha256, status: 'AVAILABLE' }, select: { recordId: true } })
      if (twin && !body.holdsBoth) {
        const as = DOCUMENT_WORDS[other.find((entry) => entry.id === twin.recordId)!.kind as DocumentKind]
        throw new ValidationError('The upload is not valid.', [{ path: 'body/sha256', ...inWords(`This very file is here already as the ${as}: choose the signed ${DOCUMENT_WORDS[body.kind]}, or say that this PDF holds both papers.`, 'Questo stesso file è già qui come l’altro documento: scegli quello giusto, o indica che questo PDF contiene tutti e due.') }, { path: `refusal/${SAME_FILE_OTHER_PAPER}`, ...inWords('The same file is the other paper already.', 'Lo stesso file è già l’altro documento.') }], 'Il caricamento non è valido.')
      }

      const existing = await tx.complianceDocument.findFirst({
        // B-W2b-257: the signed document of that revision; a generated draft beside it never takes the signed upload.
        where: { styleId, kind: body.kind, language: body.language, revision: revision.revision, origin: 'SIGNED' },
        select: DOCUMENT_SELECT,
      })
      if (existing) {
        if (existing.status === 'WITHDRAWN') throw WITHDRAWN(body.kind, body.language, revision.revision)
        const number = body.number ?? undefined
        if (number !== undefined && number !== existing.number) {
          if (existing.status !== 'DRAFT') {
            throw new ValidationError('The upload is not valid.', [
              { path: 'body/number', ...inWords(`This document is ${existing.status} with number ${existing.number ?? '(none)'}; an issued document's number never changes.`, `Questo documento è già emesso con il numero ${existing.number ?? '(nessuno)'}: il numero non cambia mai.`) },
            ], 'Il caricamento non è valido.')
          }
          await tx.complianceDocument.update({ where: { id: existing.id }, data: { number }, select: { id: true } })
        }
        // A new version announced (or the first upload of a draft tried again): the file's own row is the files platform's.
        audit({
          recordType: 'ComplianceDocument',
          recordId: existing.id,
          companyId: existing.companyId,
          before: { number: existing.number },
          after: { number: number ?? existing.number, status: existing.status, upload: announced },
        })
        return existing.id
      }

      const label = await readLabel(tx, revision.labelTemplateId)
      const maker = await readMaker(tx, current, label)
      if (!maker) {
        throw new InvalidStateError(
          `The maker the document names is not known: set a garment label template on version ${revision.revision}, or give the ${current.brandPartyId ? 'brand' : 'company'} its registered address (Reg. (EU) 2016/425 Annex IX 2).`, `Non si sa chi è il fabbricante da scrivere: imposta l’etichetta del capo sulla versione ${revision.revision}, o dai ${current.brandPartyId ? 'al marchio' : 'alla società'} la sua sede legale.`,
        )
      }
      const id = newId()
      const row = await tx.complianceDocument.create({
        data: {
          id,
          companyId: current.companyId,
          styleId,
          kind: body.kind,
          language: body.language,
          revision: revision.revision,
          number: body.number ?? null,
          status: 'DRAFT',
          makerPartyId: maker.makerPartyId,
          makerName: maker.makerName,
          makerAddress: maker.makerAddress,
          standards: current.ppeStandard ? [current.ppeStandard] : [],
          createdById: inside.audience === 'office' ? inside.actorId : null,
        },
        select: DOCUMENT_SELECT,
      })
      audit({
        recordType: 'ComplianceDocument',
        recordId: id,
        companyId: row.companyId,
        after: {
          styleId,
          kind: row.kind,
          language: row.language,
          revision: row.revision,
          number: row.number,
          status: row.status,
          makerPartyId: row.makerPartyId,
          makerName: row.makerName,
          standards: row.standards,
          upload: announced,
        },
      })
      return id
    },
  )

  const { file, upload } = await requestUpload(
    processFiles(),
    caller,
    {
      companyId: style.companyId,
      recordType: 'ComplianceDocument',
      recordId: documentId,
      kind: 'DOCUMENT',
      originalName: body.originalName,
      contentType: body.contentType,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
    },
    idempotencyKey,
    { viaModule: true },
  )
  const document = await caller.withClient(async (client) => {
    const row = await client.complianceDocument.findUniqueOrThrow({ where: { id: documentId }, select: DOCUMENT_SELECT })
    return documentFactsOf(row, await readDocumentFiles(client, [documentId]))
  })
  return { document, file, upload }
}

/** POST …/documents/:documentId/files/:fileId/complete: the file confirmed, then the document issued or given its new version. */
export async function completeDocumentFile(
  caller: CommandCaller,
  styleId: string,
  documentId: string,
  fileId: string,
  idempotencyKey?: string,
): Promise<{ document: ComplianceDocumentDetail; file: FileView; wentOut: WentOut | null }> {
  const context = officeOf(caller)
  const { row, before } = await caller.withClient(async (client) => {
    const found = await readVisibleDocument(client, context, styleId, documentId)
    const file = isUuid(fileId) ? await client.storedFile.findFirst({ where: { id: fileId, recordType: 'ComplianceDocument', recordId: documentId, kind: 'DOCUMENT' }, select: { ...FILE_SELECT, storeAccountId: true, storageKey: true } }) : null
    if (!file) throw new NotFoundError('File not found.', 'Il file non si trova.')
    return { row: found, before: file }
  })
  mayUpload(context, row.companyId)
  if (row.status === 'WITHDRAWN') throw WITHDRAWN(row.kind as DocumentKind, row.language, row.revision)

  // Looked into before it is confirmed: a file refused here never was the paper in force.
  if (before.status === 'PENDING_UPLOAD') await assertSignedFile(caller, before)
  const file = await completeUpload(processFiles(), caller, fileId, idempotencyKey, { viaModule: true })
  /** `wentOut`: a new version was put in its place, and the shipments that left with the version before. */
  const answer = async (wentOut: WentOut | null = null) => ({ document: await caller.withClient((client) => detailWith(client, documentId)), file, wentOut })
  if (file.status !== 'AVAILABLE') return answer()
  if (before.status === 'AVAILABLE' && row.status !== 'DRAFT') return answer() // confirmed before: nothing to do again
  if (file.contentType !== DOCUMENT_CONTENT_TYPE) throw new ConflictError('Only a PDF is the signed document.', 'Il documento firmato è solo un PDF.')

  const { result } = await complianceCommand(
    caller,
    { name: 'product.compliance.confirmDocument', idempotencyKey, input: { styleId, documentId, fileId }, record: { type: 'ComplianceDocument', id: documentId } },
    async (tools) => {
      const { tx, audit, emit, now } = tools
      const document = await tx.complianceDocument.findUniqueOrThrow({ where: { id: documentId }, select: DOCUMENT_SELECT })
      const style = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { code: true } })
      const kind = document.kind as DocumentKind
      const common = { styleId, code: style.code, documentId, kind, language: document.language, revision: document.revision, fileId }
      const keep = async () =>
        retainFilesInCommand(tools, [fileId], addYears(now, DOCUMENT_RETENTION_YEARS), `Reg. (EU) 2016/425 art. 8(3): the ${DOCUMENT_WORDS[kind]} is kept ten years.`)

      if (document.status === 'WITHDRAWN') throw WITHDRAWN(kind, document.language, document.revision)
      if (document.status !== 'DRAFT') {
        const files = await readDocumentFiles(tx, [documentId])
        const previous = currentFileOf(files.filter((entry) => entry.id !== fileId))
        await keep()
        // The version before goes off the shipments that are still here: a customer never reads two. (An attach that runs meanwhile waits for this row.)
        if (previous) await tx.$queryRaw`SELECT "id" FROM "StoredFile" WHERE "id" = ${previous.id}::uuid FOR NO KEY UPDATE`
        const off = previous && previous.sha256 !== file.sha256 ? await copiesOff(tools, actorOf(context), previous, { styleId, revision: document.revision }) : null
        audit({ action: 'product.compliance.replaceDocument', recordType: 'ComplianceDocument', recordId: documentId, companyId: document.companyId, before: { fileId: previous?.id ?? null }, after: { fileId, ...offOf(off) } })
        emit({ type: 'style.compliance_document_replaced', subject: documentId, companyId: document.companyId, payload: { ...common, previousFileId: previous?.id ?? null } })
        return { wentOut: off?.wentOut ?? null }
      }

      // B-W2b-257: only signed documents supersede each other (a generated draft is never issued before GATE-PPE-TEXTS).
      const siblings = await tx.complianceDocument.findMany({ where: { styleId, kind: document.kind, language: document.language, origin: 'SIGNED' }, select: { id: true, kind: true, language: true, revision: true, status: true } })
      const plan = issuePlan(
        siblings.map((entry) => ({ ...entry, kind: entry.kind as DocumentKind, status: entry.status as DocumentStatus })),
        { id: documentId, kind, language: document.language, revision: document.revision },
      )
      await tx.complianceDocument.update({ where: { id: documentId }, data: { status: 'ISSUED', issuedAt: now }, select: { id: true } })
      if (plan.supersededAtOnce) await tx.complianceDocument.update({ where: { id: documentId }, data: { status: 'SUPERSEDED' }, select: { id: true } })
      audit({
        action: 'product.compliance.issueDocument',
        recordType: 'ComplianceDocument',
        recordId: documentId,
        companyId: document.companyId,
        before: { status: 'DRAFT' },
        after: { status: plan.supersededAtOnce ? 'SUPERSEDED' : 'ISSUED', issuedAt: toUtcIso(now), fileId },
      })
      for (const id of plan.supersede) {
        await tx.complianceDocument.update({ where: { id }, data: { status: 'SUPERSEDED', version: { increment: 1 } }, select: { id: true } })
        audit({
          action: 'product.compliance.supersedeDocument',
          recordType: 'ComplianceDocument',
          recordId: id,
          companyId: document.companyId,
          before: { status: 'ISSUED' },
          after: { status: 'SUPERSEDED', by: documentId, revision: document.revision },
        })
      }
      await keep()
      emit({ type: 'style.compliance_document_issued', subject: documentId, companyId: document.companyId, payload: { ...common, supersededDocumentIds: plan.supersede } })
      return { wentOut: null }
    },
  )
  return answer(result.wentOut)
}

/**
 * POST …/documents/:documentId/files/:fileId/take-back | put-back: a wrong file is taken back at once, and that has its own way back. The file
 * is kept (ten years, as every one); it is no paper any more: the one confirmed before it is in force again, or none, and then what waits for
 * the paper waits anew. A new one follows on the same document. Goods released meanwhile stay released: that is taken back at their basket.
 */
export async function takeBackDocumentFile(caller: CommandCaller, styleId: string, documentId: string, fileId: string, back: boolean, idempotencyKey?: string): Promise<{ document: ComplianceDocumentDetail; wentOut: WentOut | null; inForce: boolean }> {
  const context = officeOf(caller)
  const row = await caller.withClient((client) => readVisibleDocument(client, context, styleId, documentId))
  mayUpload(context, row.companyId)
  if (row.status === 'WITHDRAWN') throw WITHDRAWN(row.kind as DocumentKind, row.language, row.revision)
  const { result } = await complianceCommand(
    caller,
    { name: back ? 'product.compliance.putBackDocumentFile' : 'product.compliance.takeBackDocumentFile', idempotencyKey, input: { styleId, documentId, fileId }, record: { type: 'ComplianceDocument', id: documentId } },
    async (tools) => {
      const { tx, audit, emit, now } = tools
      const files = await readDocumentFiles(tx, [documentId])
      const file = files.find((entry) => entry.id === fileId)
      if (!file) throw new NotFoundError('File not found.', 'Il file non si trova.')
      if (file.status !== (back ? 'REMOVED' : 'AVAILABLE')) throw new InvalidStateError(back ? 'This file is not taken back.' : 'This file is no signed paper in force or before it.', back ? 'Questo file non è stato ripreso.' : 'Questo file non è un documento firmato in vigore, né lo è stato.')
      const style = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { code: true } })
      const before = currentFileOf(files)
      await tx.storedFile.update({ where: { id: fileId }, data: { status: back ? 'AVAILABLE' : 'REMOVED', updatedAt: now, version: { increment: 1 } }, select: { id: true } })
      const after = currentFileOf(await readDocumentFiles(tx, [documentId]))
      // The copies on the shipments that are still here follow the paper in force: what is no paper any more goes off, what is one again comes back.
      // Put back while a newer right paper is in force it is an older version: nothing moves then.
      const inForce = after?.id === fileId
      const gone = back ? (inForce && before?.id !== fileId ? before : null) : file
      const off = gone ? await copiesOff(tools, actorOf(context), gone, { styleId, revision: row.revision }) : null
      if (after && after.id !== before?.id && (!back || inForce)) await putCopiesBackInCommand(tools, await copiesThatWent(tx, documentId, after.id))
      audit({ recordType: 'ComplianceDocument', recordId: documentId, companyId: row.companyId, before: { inForce: before?.id ?? null }, after: { fileId, inForce: after?.id ?? null, ...offOf(off) } })
      emit({ type: 'style.compliance_document_taken_back', subject: documentId, companyId: row.companyId, payload: { styleId, code: style.code, documentId, kind: row.kind as DocumentKind, language: row.language, revision: row.revision, fileId, inForceFileId: after?.id ?? null } })
      return { wentOut: back ? null : (off?.wentOut ?? null), inForce }
    },
  )
  return { document: await caller.withClient((client) => detailWith(client, documentId)), ...result }
}

/** What the papers in force with this very content are for (one PDF may be the paper of several products, or both papers of one). */
async function papersWithContent(tx: Reader, sha256: string): Promise<PaperOf[]> {
  const same = await tx.storedFile.findMany({ where: { recordType: 'ComplianceDocument', kind: 'DOCUMENT', sha256, status: 'AVAILABLE' }, select: { recordId: true } })
  const issued = same.length === 0 ? [] : await tx.complianceDocument.findMany({ where: { id: { in: same.map((entry) => entry.recordId) }, status: { in: ['ISSUED', 'SUPERSEDED'] } }, select: { id: true, styleId: true, revision: true } })
  const files = await readDocumentFiles(tx, issued.map((entry) => entry.id))
  return issued.filter((entry) => currentFileOf(files.filter((file) => file.recordId === entry.id))?.sha256 === sha256).map((entry) => ({ styleId: entry.styleId, revision: entry.revision }))
}

/** The copies of a file that is no longer the paper in force, off the shipments that are still here. */
async function copiesOff(tools: CommandTools, actor: ReturnType<typeof actorOf>, file: { readonly id: string; readonly sha256: string }, paperOf: PaperOf) {
  const taken = await takeCopiesOffInCommand(tools, actor, { sha256: file.sha256, paperOf, stillPaperOf: await papersWithContent(tools.tx, file.sha256) })
  return { fileId: file.id, ...taken }
}
/** What the history of the paper keeps of it, so that the copies come back with their file. */
const offOf = (off: { readonly fileId: string; readonly copies: readonly string[] } | null) => (off && off.copies.length > 0 ? { copiesOf: off.fileId, copies: [...off.copies] } : {})

/** The copies that went the last time this file stopped being the paper in force (the history of the paper says them). */
async function copiesThatWent(tx: Reader, documentId: string, fileId: string): Promise<string[]> {
  const actions = ['product.compliance.takeBackDocumentFile', 'product.compliance.putBackDocumentFile', 'product.compliance.replaceDocument']
  const rows = await tx.auditLog.findMany({ where: { recordType: 'ComplianceDocument', recordId: documentId, action: { in: actions } }, select: { after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 50 })
  const last = rows.map((row) => row.after as { copiesOf?: string; copies?: string[] } | null).find((after) => after?.copiesOf === fileId)
  return last?.copies ?? []
}

/** GET …/documents/:documentId/files/:fileId/download: a 60-second presigned GET (files.read too, the files platform's check); one taken back too. */
export async function downloadDocumentFile(request: FastifyRequest, styleId: string, documentId: string, fileId: string) {
  const context = officeOf(request)
  assertTabReader(context) // owb-b-f1d
  await request.withClient(async (client) => {
    await readVisibleDocument(client, context, styleId, documentId, STYLE_COMPLIANCE_READERS)
    const file = isUuid(fileId) ? await client.storedFile.findFirst({ where: { id: fileId, recordType: 'ComplianceDocument', recordId: documentId, kind: 'DOCUMENT' }, select: { id: true } }) : null
    if (!file) throw new NotFoundError('File not found.', 'Il file non si trova.')
  })
  return downloadFile(processFiles(), { caller: request, system: systemCallerOf(request) }, fileId, { takenBack: true })
}
