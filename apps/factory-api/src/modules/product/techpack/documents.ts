import { createHash } from 'node:crypto'
import { ConflictError, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { MakePdfBody, StylePdfsView, TechPackPdfView } from '@nexus/factory-domain/product/techpack/contracts'
import { techPackPaper } from '@nexus/factory-domain/product/techpack/paper'
import { changesSince, newestPerReader, pdfLabels, pdfRows, type HistoryFacts, type PdfFacts } from '@nexus/factory-domain/product/techpack/pdfs'
import { PRODUCT_TECHPACKS_MAKE } from '@nexus/factory-domain/product/techpack/permissions'
import { audienceOfLayout, copyPartyProblem, defaultSections, layoutOf, orderedSections, sectionProblems, TECH_PACK_SECTIONS, type CopyParty } from '@nexus/factory-domain/product/techpack/rules'
import { formatTechPackCode, techPackAddress, techPackCodeOf } from '@nexus/factory-domain/product/techpack/scan'
import { fingerprintTextOf } from '@nexus/factory-domain/product/techpack/view'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { processEmail } from '../../../platform/email-out/service'
import { putGeneratedFile, readStoredFile, recordGeneratedFile, tenantOf } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { contextOf, readStyleFor as readBomStyle } from '../bom/store'
import type { Reader } from './facts'
import { renderTechPack } from './pdf'
import { companyOfCopy, composeTechPack, notAllowedFor, readTechPackTarget } from './techpack'
import { readsLibrary } from '../materials/pick'

/**
 * The tech pack PDF (B-W2b-230; PRD-131 PDF for subcontractors and brands, PRD-133 per audience, PRD-138 the QR to the current
 * version on every page), a generated document (factory-db GeneratedDocument kind TECH_PACK of the StyleRevision; B-W2b-218
 * added the kind), kept as the other generated documents are (quality/inspection-docs versions.ts):
 *
 *   1. OUTSIDE any transaction: the audience's view (the server leaves out what the audience never gets; a PDF never carries
 *      money), its fingerprint (SHA-256 of what it says and who it is for); the same as the newest version of the SAME
 *      audience and language: nothing is made, that version comes back (made false). Else the version's id is chosen now (its
 *      QR code is printed on every page), the pictures' bytes read (AVAILABLE JPEG and PNG, at most 12, 4 MB each), the PDF
 *      painted and put in the file store (a DOCUMENT of the revision, OFFICE only: a partner gets it through a share or the
 *      portal, never by this file);
 *   2. ONE command: the revision's advisory lock `factory.tech-pack|<tenant>|<revision>`, the versions read again (made
 *      meanwhile with the same contents: that one; another version number than the one printed: 409, make it again), the
 *      StoredFile row, the GeneratedDocument row (layout = the audience's, number = the code printed under the QR), the audit
 *      row on the revision and style.tech_pack_made.
 *
 *   POST /product/styles/:styleId/revisions/:revisionId/tech-pack/pdf        product.techpacks.make over the copy's company
 *   GET  …/tech-pack/versions                                                product.bom.view: every version (no file bytes)
 *   GET  …/tech-pack/versions/:documentId/pdf                                product.bom.view: one version's PDF (inline)
 *   GET  /product/styles/:styleId/tech-pack/pdfs                             owr-s4-7s: every PDF of the style (all revisions,
 *                                                                            newest first, "N.x", Superseded, Draft revision,
 *                                                                            parts) and what changed since each reader's newest
 *
 * owr-s4-7s (round 38): the make answers the design's label "N.x" and the PDF's pages; a private-label style's Customer copy names
 * its brand by itself; nothing ticked = the reader's default parts (rules.ts READER_SECTIONS); an ARCHIVED product: 409 "This
 * product is archived. No new PDF is made of it."; a person without the make right (the designer): 403 "Only the production
 * manager or the owner makes a PDF." (the route asks the BOM's read right, the handler the make right). Same contents as the
 * newest of that reader and language: that PDF again (S4 lead Q7, today's rule). The buyer keeps making PDFs (lead 68: today's
 * rights).
 */

/** owr-s4-7s: the make's refusals in the design's words. */
export const MAKE_WORDS = Object.freeze({
  ARCHIVED: 'This product is archived. No new PDF is made of it.',
  NO_RIGHT: 'Only the production manager or the owner makes a PDF.',
})
const MAKE_ACTION = 'product.techpack.make'

const KIND = 'TECH_PACK' as const
const RECORD = 'StyleRevision'
const MAX_PICTURES = 12
const MAX_PICTURE_BYTES = 4 * 1024 * 1024
const PRINTABLE = new Set(['image/jpeg', 'image/png'])

const fingerprintOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

const VERSION_COLUMNS = { id: true, version: true, layout: true, language: true, number: true, fingerprint: true, fileId: true, companyId: true, createdAt: true, createdById: true } as const

export const readVersions = (db: Reader, revisionId: string) =>
  db.generatedDocument.findMany({ where: { recordType: RECORD, recordId: revisionId, kind: KIND }, select: VERSION_COLUMNS, orderBy: { version: 'desc' } })

type VersionRow = Awaited<ReturnType<typeof readVersions>>[number]

const versionView = (row: VersionRow, createdBy: string | null) => ({
  id: row.id,
  version: row.version,
  audience: audienceOfLayout(row.layout),
  language: row.language,
  code: techPackCodeOf(row.id),
  createdAt: toUtcIso(row.createdAt),
  createdBy,
})

/** The office people's names by id (owr-s4-14b: the product history reads them too). */
export async function namesOf(db: Reader, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  return new Map((await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
}

/** The party a partner copy is for, as the rules read it (of the copy's company or every company), or null. */
async function partyOf(caller: CommandCaller, partyId: string | undefined, companyId: string): Promise<(CopyParty & { readonly name: string }) | null> {
  if (partyId === undefined) return null
  const row = await caller.withClient((client) => client.party.findUnique({ where: { id: partyId }, select: { id: true, code: true, roles: true, status: true, companyId: true, legalName: true, tradeName: true } }))
  if (!row || (row.companyId !== null && row.companyId !== companyId)) return null
  return { id: row.id, code: row.code, roles: [...row.roles], status: row.status, name: row.tradeName ?? row.legalName }
}

/** The pictures a version prints: the view's (sketches and pages), AVAILABLE JPEG or PNG within the limits, their bytes read. */
export async function pictureBytes(caller: CommandCaller, fileIds: readonly string[]): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>()
  const wanted = [...new Set(fileIds)].filter(isUuid)
  if (wanted.length === 0) return out
  const rows = await caller.withClient((client) =>
    client.storedFile.findMany({ where: { id: { in: wanted } }, select: { id: true, status: true, contentType: true, sizeBytes: true, sha256: true, storeAccountId: true, storageKey: true } }),
  )
  const printable = wanted
    .map((id) => rows.find((row) => row.id === id))
    .filter((row): row is NonNullable<typeof row> => row !== undefined && row.status === 'AVAILABLE' && PRINTABLE.has(row.contentType) && row.sizeBytes <= MAX_PICTURE_BYTES)
    .slice(0, MAX_PICTURES)
  for (const row of printable) {
    try {
      const body = await processFiles().storage.read(caller, row.storeAccountId, row.storageKey, row.sizeBytes)
      if (body && createHash('sha256').update(body).digest('hex') === row.sha256) out.set(row.id, body)
    } catch {
      // Left out of the PDF: its caption says what it was.
    }
  }
  return out
}

/** POST …/tech-pack/pdf: a new version of the revision's tech pack for an audience and a language (or the newest again). */
export async function makeTechPackPdf(caller: CommandCaller, styleId: string, revisionId: string, body: MakePdfBody, idempotencyKey?: string): Promise<{ status: 200 | 201; pdf: TechPackPdfView }> {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const target = await readTechPackTarget(caller, styleId, revisionId)
  const { style, revision } = target
  if (style.status === 'ARCHIVED') throw new DomainError('conflict', MAKE_WORDS.ARCHIVED, [{ path: 'refusal/ARCHIVED', message: MAKE_WORDS.ARCHIVED }])
  const companyId = companyOfCopy(context, style, body.companyId, 'body')
  if (companyId === null) throw new ValidationError('The company is not valid.', [{ path: 'body/companyId', message: `Style ${style.code} is every company's: say which company keeps the copy.` }])
  if (!can(actor, PRODUCT_TECHPACKS_MAKE, { companyId })) throw new ForbiddenError(MAKE_WORDS.NO_RIGHT)

  // The sections: asked (each once, the caller's to see), else every one the caller may see.
  const notAllowed = notAllowedFor(actor, style.companyId)
  const allowed = new Set(TECH_PACK_SECTIONS.filter((section) => notAllowed[section] === undefined))
  if (body.sections !== undefined) {
    const problems = sectionProblems(body.sections, allowed, notAllowed)
    if (problems.length > 0) throw new ValidationError('The sections are not valid.', problems)
  }
  // owr-s4-7s: nothing ticked = the reader's default parts (round 38 TECH_DEF), those the caller may see.
  const sections = body.sections === undefined || body.sections.length === 0 ? defaultSections(body.audience).filter((section) => allowed.has(section)) : orderedSections(body.sections)

  // owr-s4-7s: a private-label style's Customer copy names its brand by itself (the design has no party pick).
  const partyId = body.partyId ?? (body.audience === 'BRAND' && style.brandPartyId !== null ? style.brandPartyId : undefined)
  const party = await partyOf(caller, partyId, companyId)
  const problem = copyPartyProblem(body.audience, { code: style.code, brandPartyId: style.brandPartyId }, party, partyId !== undefined)
  if (problem) throw new ValidationError('The copy is not valid.', [problem])
  const partyRef = party ? { code: party.code, name: party.name } : null

  // A PDF never carries money: costs are not even read.
  const { view } = await composeTechPack(caller, target, { audience: body.audience, language: body.language, sections, companyId, partyId: party?.id ?? null })
  const fingerprint = fingerprintOf(fingerprintTextOf(view, partyRef))
  const layout = layoutOf(body.audience)
  const sameKind = (row: VersionRow) => row.layout === layout && row.language === body.language
  const before = await caller.withClient((client) => readVersions(client, revision.id))
  const newestOfKind = before.find(sameKind)
  const answer = async (row: VersionRow, made: boolean, pages: number | null) => {
    const names = await caller.withClient((client) => namesOf(client, [row.createdById]))
    const all = await caller.withClient((client) => readVersions(client, revision.id))
    const label = labelOf(all, revision.revision, row.id)
    return { version: versionView(row, row.createdById ? (names.get(row.createdById) ?? null) : null), label, pages: pages ?? (await caller.withClient((client) => makeFacts(client, [revision.id]))).get(row.id)?.pages ?? null, made, fileId: row.fileId, address: techPackAddress(processEmail().webOrigin, techPackCodeOf(row.id)) }
  }
  if (newestOfKind && newestOfKind.fingerprint === fingerprint) return { status: 200, pdf: await answer(newestOfKind, false, null) }

  const id = newId()
  const code = techPackCodeOf(id)
  const printedCode = formatTechPackCode(code)
  const address = techPackAddress(processEmail().webOrigin, code)
  const version = (before[0]?.version ?? 0) + 1
  const timeZone = (await caller.withClient((client) => client.company.findUnique({ where: { id: companyId }, select: { timezone: true } })))?.timezone ?? 'Europe/Rome'
  const printedAt = serverClock.now()
  const label = labelOf([...before, { id, version }], revision.revision, id)
  const paper = techPackPaper(view, { version, label, printedAt, timeZone, qr: address, code: printedCode, party: partyRef })
  const pictures = await pictureBytes(caller, [...(view.sketches ?? []), ...(view.construction?.pages ?? [])].map((picture) => picture.fileId))
  const rendered = await renderTechPack(paper, pictures)
  const file = await putGeneratedFile(processFiles(), caller, {
    companyId,
    recordType: RECORD,
    recordId: revision.id,
    kind: 'DOCUMENT',
    originalName: `${paper.meta.title}.pdf`,
    contentType: 'application/pdf',
    body: rendered.body,
    visibility: ['OFFICE'],
  })

  const { result } = await command(
    caller,
    { name: 'product.techpack.make', idempotencyKey, input: { styleId, revisionId, ...body } },
    async (tools) => {
      const { tx, now } = tools
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.tech-pack', ${tenantOf(context)}::uuid, ${revision.id}::uuid), 0))`
      const versions = await readVersions(tx, revision.id)
      const meanwhile = versions.find(sameKind)
      if (meanwhile && meanwhile.fingerprint === fingerprint) return { id: meanwhile.id, made: false }
      if ((versions[0]?.version ?? 0) + 1 !== version) throw new ConflictError(`Another tech pack version of revision ${revision.revision} was made meanwhile: make the PDF again.`)
      const stored = await recordGeneratedFile(tools, file, { details: { documentType: KIND, number: printedCode, language: body.language, layout } })
      await tx.generatedDocument.create({
        data: { id, companyId, siteId: null, recordType: RECORD, recordId: revision.id, kind: KIND, version, fingerprint, language: body.language, layout, number: printedCode, fileId: stored.id, createdAt: now, createdById: context.audience === 'office' ? context.actorId : null },
        select: { id: true },
      })
      tools.audit({
        action: 'product.techpack.make',
        recordType: RECORD,
        recordId: revision.id,
        companyId,
        after: { generatedDocumentId: id, version, label, pages: rendered.pages, audience: body.audience, language: body.language, layout, sections: [...sections], /** A material's supplier stands on it. */ suppliers: (view.bom?.sections ?? []).some((section) => section.lines.some((line) => Boolean(line.supplierParty))), partyId: party?.id ?? null, fileId: stored.id, fingerprint, code: printedCode },
      })
      tools.emit({
        type: 'style.tech_pack_made',
        subject: style.id,
        companyId,
        payload: { styleId: style.id, code: style.code, revisionId: revision.id, revision: revision.revision, generatedDocumentId: id, version, audience: body.audience, language: body.language },
      })
      return { id, made: true }
    },
  )
  // Plain JSON out of the command; the version as it is stored.
  const kept = (await caller.withClient((client) => readVersions(client, revision.id))).find((row) => row.id === result.id)!
  return { status: result.made ? 201 : 200, pdf: await answer(kept, result.made, result.made ? rendered.pages : null) }
}

/** The label "N.x" of one version among its revision's versions (pdfs.ts: the n-th PDF of the revision, from 0). */
function labelOf(versions: readonly { readonly id: string; readonly version: number }[], revision: number, id: string): string {
  const facts = versions.map((row): PdfFacts => ({ id: row.id, revisionId: 'r', revision, version: row.version, audience: null, language: '', createdAt: '', releasedAt: null }))
  return pdfLabels(facts).get(id) ?? `${revision}.0`
}

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

/** What each make's audit row kept (owr-s4-7s): the number of parts and of pages, by GeneratedDocument id. */
async function makeFacts(db: Reader, revisionIds: readonly string[]): Promise<Map<string, { parts: number | null; pages: number | null; suppliers: boolean | null }>> {
  if (revisionIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { action: MAKE_ACTION, recordType: RECORD, recordId: { in: [...revisionIds] } }, select: { after: true } })
  const out = new Map<string, { parts: number | null; pages: number | null; suppliers: boolean | null }>()
  for (const row of rows) {
    const after = record(row.after)
    const id = typeof after?.['generatedDocumentId'] === 'string' ? after['generatedDocumentId'] : null
    if (!id) continue
    out.set(id, { parts: Array.isArray(after?.['sections']) ? after['sections'].length : null, pages: typeof after?.['pages'] === 'number' ? after['pages'] : null, suppliers: typeof after?.['suppliers'] === 'boolean' ? after['suppliers'] : null })
  }
  return out
}

/**
 * The product's records whose audit rows are its history (the tech pack's "What changed"): the style and its parts. owr-s4-14b: also
 * the product's "What changed" on Versions & changes (product/history), which reads it without `since` (null: every row, the newest
 * 500) and with each row's record, before, audience and person.
 */
export async function historyOf(db: Reader, styleId: string, revisionIds: readonly string[], since: Date | null): Promise<HistoryFacts[]> {
  const [images, artwork, lines, steps, placements, colourways] = await Promise.all([
    db.styleImage.findMany({ where: { styleId }, select: { id: true } }),
    db.styleArtwork.findMany({ where: { styleId }, select: { id: true } }),
    revisionIds.length === 0 ? Promise.resolve([]) : db.bomLine.findMany({ where: { revisionId: { in: [...revisionIds] } }, select: { id: true } }),
    revisionIds.length === 0 ? Promise.resolve([]) : db.routingOperation.findMany({ where: { revisionId: { in: [...revisionIds] } }, select: { id: true } }),
    revisionIds.length === 0 ? Promise.resolve([]) : db.protectorPlacement.findMany({ where: { revisionId: { in: [...revisionIds] } }, select: { id: true } }),
    db.colourway.findMany({ where: { styleId }, select: { id: true } }),
  ])
  const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id)
  const of = (recordType: string, recordIds: readonly string[]) => (recordIds.length === 0 ? [] : [{ recordType, recordId: { in: [...recordIds] } }])
  const rows = await db.auditLog.findMany({
    where: {
      ...(since === null ? {} : { at: { gt: since } }),
      OR: [...of('Style', [styleId]), ...of('StyleRevision', revisionIds), ...of('StyleImage', ids(images)), ...of('StyleArtwork', ids(artwork)), ...of('BomLine', ids(lines)), ...of('RoutingOperation', ids(steps)), ...of('ProtectorPlacement', ids(placements)), ...of('Colourway', ids(colourways))],
    },
    select: { action: true, recordType: true, recordId: true, at: true, actorId: true, audience: true, before: true, after: true },
    orderBy: { at: 'desc' },
    take: 500,
  })
  const names = await namesOf(db, rows.filter((row) => row.audience === 'OFFICE').map((row) => row.actorId))
  return rows.map((row) => ({
    action: row.action,
    recordType: row.recordType,
    recordId: row.recordId,
    at: toUtcIso(row.at),
    by: row.audience === 'OFFICE' ? (names.get(row.actorId) ?? null) : null,
    actorId: row.actorId,
    audience: row.audience,
    before: row.before,
    after: row.after,
  }))
}

/** GET /product/styles/:styleId/tech-pack/pdfs (owr-s4-7s, round 38 "PDFs made" and "n changes since PDF 1.0"). */
export async function stylePdfs(caller: CommandCaller, styleId: string): Promise<StylePdfsView> {
  await readBomStyle(caller, styleId) // product.bom.view over the style's company and brand: brand B's is not found
  return caller.withClient(async (db) => {
    const revisions = await db.styleRevision.findMany({ where: { styleId }, select: { id: true, revision: true, releasedAt: true } })
    const revisionOf = new Map(revisions.map((row) => [row.id, row]))
    const documents =
      revisions.length === 0
        ? []
        : await db.generatedDocument.findMany({ where: { recordType: RECORD, recordId: { in: revisions.map((row) => row.id) }, kind: KIND }, select: { id: true, recordId: true, version: true, layout: true, language: true, createdAt: true, createdById: true } })
    const facts: PdfFacts[] = documents.map((row) => ({
      id: row.id,
      revisionId: row.recordId,
      revision: revisionOf.get(row.recordId)?.revision ?? 0,
      version: row.version,
      audience: audienceOfLayout(row.layout),
      language: row.language,
      createdAt: toUtcIso(row.createdAt),
      releasedAt: revisionOf.get(row.recordId)?.releasedAt ? toUtcIso(revisionOf.get(row.recordId)!.releasedAt!) : null,
    }))
    const made = await makeFacts(db, revisions.map((row) => row.id))
    const people = await namesOf(db, documents.map((row) => row.createdById))
    const makerOf = new Map(documents.map((row) => [row.id, row.createdById]))
    const newest = newestPerReader(facts)
    const oldest = newest.reduce<string | null>((min, pdf) => (min === null || pdf.createdAt < min ? pdf.createdAt : min), null)
    const history = oldest === null ? [] : await historyOf(db, styleId, revisions.map((row) => row.id), new Date(oldest))
    const labels = pdfLabels(facts)
    return {
      pdfs: pdfRows(facts).map((pdf) => {
        const maker = makerOf.get(pdf.id) ?? null
        return {
          id: pdf.id,
          revisionId: pdf.revisionId,
          revision: pdf.revision,
          version: pdf.version,
          label: pdf.label,
          audience: pdf.audience,
          language: pdf.language,
          parts: made.get(pdf.id)?.parts ?? null,
          createdAt: pdf.createdAt,
          createdBy: maker ? (people.get(maker) ?? null) : null,
          draft: pdf.draft,
          superseded: pdf.superseded,
        }
      }),
      changes: newest.flatMap((pdf) => {
        if (pdf.audience === null) return []
        const lines = changesSince(history, pdf.createdAt)
        return [{ audience: pdf.audience, since: labels.get(pdf.id) ?? '', count: lines.length, lines: lines.slice(0, 50) }]
      }),
    }
  })
}

/** GET …/tech-pack/versions */
export async function techPackVersions(caller: CommandCaller, styleId: string, revisionId: string) {
  const { revision } = await readTechPackTarget(caller, styleId, revisionId)
  return caller.withClient(async (client) => {
    const rows = await readVersions(client, revision.id)
    const names = await namesOf(client, rows.map((row) => row.createdById))
    return { versions: rows.map((row) => ({ ...versionView(row, row.createdById ? (names.get(row.createdById) ?? null) : null), fileId: row.fileId })) }
  })
}

/** GET …/tech-pack/versions/:documentId/pdf: the stored PDF of one version (another revision's or kind's is not found). */
export async function techPackVersionPdf(caller: CommandCaller, styleId: string, revisionId: string, documentId: string): Promise<{ pdf: Buffer; fileName: string }> {
  const { style, revision } = await readTechPackTarget(caller, styleId, revisionId)
  const row = isUuid(documentId)
    ? await caller.withClient((client) => client.generatedDocument.findUnique({ where: { id: documentId }, select: { recordType: true, recordId: true, kind: true, fileId: true, layout: true } }))
    : null
  if (!row || row.recordType !== RECORD || row.recordId !== revision.id || row.kind !== KIND) throw new NotFoundError('Tech pack version not found.')
  // The factory's own copy may name the supplier of a material: who does not read the library opens it only when it is known to name none.
  if (!readsLibrary(contextOf(caller), style.companyId) && audienceOfLayout(row.layout) === 'INTERNAL') {
    const made = (await caller.withClient((client) => makeFacts(client, [revision.id]))).get(documentId)
    if (made?.suppliers !== false) throw new ForbiddenError('This copy may name suppliers of materials. Ask the office for the workshop’s copy.')
  }
  const file = await caller.withClient((client) => client.storedFile.findUnique({ where: { id: row.fileId }, select: { status: true, originalName: true, sizeBytes: true, storeAccountId: true, storageKey: true } }))
  if (!file || file.status !== 'AVAILABLE') throw new NotFoundError('Tech pack version not found.')
  // B-W2b-F56: missing from the store 404, the store not answering 503 (the files platform's one reader).
  const pdf = await readStoredFile(processFiles(), caller, file, file.sizeBytes)
  return { pdf, fileName: file.originalName }
}
