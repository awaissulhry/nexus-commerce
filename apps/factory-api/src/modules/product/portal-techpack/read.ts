import type { FastifyInstance, FastifyRequest } from 'fastify'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { audienceOfLayout } from '@nexus/factory-domain/product/techpack/rules'
import { isSuperseded, pdfLabels, type PdfFacts } from '@nexus/factory-domain/product/techpack/pdfs'
import { brandTechPacks } from '@nexus/factory-domain/sales/portal-samples/rules'
import { processFiles } from '../../../platform/files/service'
import { portalReader } from '../../sales/portal-orders/access'
import { openTechPack } from '../../sales/portal-samples/download'

/**
 * owr-s4-7s step 5 (round 38 techPortalCard, techPdfGet; R75 a; walk 134): the customer, on the page of its OWN design, reads the
 * PDFs made for the reader Customer — never another reader's, never another customer's.
 *
 *   GET  /portal/catalogue/:styleId/tech-packs                          only a style whose brand is the session's party
 *        (Style.brandPartyId; a range style, another brand's and an unknown id: the same 404); the BRAND layout only, made in the
 *        portal's company (sales/portal-samples rules brandTechPacks: the ONE rule of the brand copies, imported); each with the
 *        design's label "N.x", its language, its parts and "Superseded" (a newer Customer PDF in the same language). Newest
 *        first. No person, no factory code.
 *   POST /portal/catalogue/:styleId/tech-packs/:documentId/download      a PDF of THIS style only (else the same 404), opened by
 *        today's brand-copy open (sales/portal-samples download.ts openTechPack: its checks, its audit row, a 60 s address).
 *
 * Read in the tenant's scope as the person (the portal's inTenant), the party checked here.
 */

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

export async function catalogueTechPacks(app: FastifyInstance, request: FastifyRequest, styleId: string) {
  const reader = portalReader(app, request)
  const companyId = reader.session.company.id
  const partyId = reader.session.partyId
  const notFound = () => new NotFoundError('Product not found.', 'Il prodotto non si trova.')
  if (!isUuid(styleId)) throw notFound()
  return reader.inTenant(async (client) => {
    const style = await client.style.findUnique({ where: { id: styleId }, select: { id: true, brandPartyId: true, companyId: true } })
    if (!style || style.brandPartyId !== partyId || (style.companyId !== null && style.companyId !== companyId)) throw notFound()
    const revisions = await client.styleRevision.findMany({ where: { styleId }, select: { id: true, revision: true, status: true } })
    if (revisions.length === 0) return { packs: [] }
    const documents = await client.generatedDocument.findMany({
      where: { recordType: 'StyleRevision', recordId: { in: revisions.map((row) => row.id) }, kind: 'TECH_PACK' },
      select: { id: true, recordId: true, version: true, layout: true, language: true, fingerprint: true, createdAt: true, companyId: true },
    })
    const revisionOf = new Map(revisions.map((row) => [row.id, row]))
    // The labels count every PDF of the revision (the factory's numbering, as the design shows it).
    const facts: PdfFacts[] = documents.map((row) => ({ id: row.id, revisionId: row.recordId, revision: revisionOf.get(row.recordId)?.revision ?? 0, version: row.version, audience: audienceOfLayout(row.layout), language: row.language, createdAt: toUtcIso(row.createdAt), releasedAt: null }))
    const labels = pdfLabels(facts)
    const mine = brandTechPacks(
      style,
      partyId,
      companyId,
      documents.map((row) => ({ id: row.id, revisionId: row.recordId, version: row.version, layout: row.layout, language: row.language, fingerprint: row.fingerprint, createdAt: toUtcIso(row.createdAt), companyId: row.companyId })),
      revisions.map((row) => ({ id: row.id, revision: row.revision, status: row.status })),
    )
    const customerFacts = facts.filter((pdf) => mine.some((pack) => pack.id === pdf.id))
    const makes = await client.auditLog.findMany({ where: { action: 'product.techpack.make', recordType: 'StyleRevision', recordId: { in: revisions.map((row) => row.id) } }, select: { after: true } })
    const parts = new Map<string, number>()
    for (const make of makes) {
      const after = record(make.after)
      if (typeof after?.['generatedDocumentId'] === 'string' && Array.isArray(after['sections'])) parts.set(after['generatedDocumentId'], after['sections'].length)
    }
    return {
      packs: customerFacts
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.version - a.version))
        .map((pdf) => ({ id: pdf.id, label: labels.get(pdf.id) ?? '', language: pdf.language, parts: parts.get(pdf.id) ?? null, createdAt: pdf.createdAt, superseded: isSuperseded(pdf, customerFacts) })),
    }
  })
}

export async function downloadCatalogueTechPack(app: FastifyInstance, request: FastifyRequest, styleId: string, documentId: string, body: { readonly mode: 'download' | 'preview' }, idempotencyKey: string | undefined) {
  const reader = portalReader(app, request)
  const notFound = () => new NotFoundError('Tech pack not found.', 'La scheda tecnica non si trova.')
  if (!isUuid(styleId) || !isUuid(documentId)) throw notFound()
  // A PDF of THIS style only; openTechPack then checks the rest (the BRAND layout, the company, the party's own style).
  const ofStyle = await reader.inTenant(async (client) => {
    const document = await client.generatedDocument.findUnique({ where: { id: documentId }, select: { recordType: true, recordId: true, kind: true } })
    if (!document || document.kind !== 'TECH_PACK' || document.recordType !== 'StyleRevision') return false
    const revision = await client.styleRevision.findUnique({ where: { id: document.recordId }, select: { styleId: true } })
    return revision?.styleId === styleId
  })
  if (!ofStyle) throw notFound()
  const opened = await openTechPack(app, processFiles(), request, documentId, body, idempotencyKey)
  const { styleCode: _code, name: _name, ...techPack } = opened.techPack
  return { techPack, download: opened.download }
}
