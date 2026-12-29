import { languageOfParty, productNamesByCode } from '../../../platform/portal/product-name'
import type { FastifyRequest } from 'fastify'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { linkDocuments } from '@nexus/factory-domain/shipping/documents/documents'
import { downloadFile, getFile, systemCallerOf } from '../../../platform/files/files'
import type { FilesRuntime } from '../../../platform/files/service'
import { linkSessionOf, linkUnavailable, type LinkSession } from '../../../platform/links/authenticator'
import { useLink } from '../../../platform/links/use'
import { readShipment } from '../store'
import { firstOrderRefOf, liveNoteNumberOf } from '../shipments/orders-of'
import { annulledNotesOf, documentsCommand, readDocuments, replacedPapersOf, sharedFilesOf } from './read'
import { walledForOutside } from '../../../platform/files/content-wall' // fix-wall-1

/**
 * A party's link session on its shipment's documents (B-W1-49; A2 SCR-101; SAL-099, PLT-007). The link authenticator has
 * opened a live DOCUMENT_VIEW link of ONE Shipment of ONE party; any other link is the one 404 of every link that opens
 * nothing. Reading never uses the link (only POST /link/open counts an open).
 *
 *   list       in the link's OWN scope (the partner role: its party's wall), the shipment and its files shared with the
 *              party's links: exactly what the link lists. Then, in the tenant's system scope, what each of them is (the
 *              office's documents, matched by SHA-256): DDT, DoC, leaflet, or OTHER. A carrier label (a Parcel's file),
 *              the packing list and every office file are never shared with the party, so never listed.
 *   download   one of those files only: its evidence on the link (DOWNLOADED, not a use; B-W2b-163) and an audit row (who:
 *              the link; what: the file), then platform/files' own download
 *              (the link's files.read, its audience rule: shared with its party's links, of its record), presigned 60 s.
 */

function shipmentLinkOf(request: FastifyRequest): LinkSession {
  const link = linkSessionOf(request)
  if (link.purpose !== 'DOCUMENT_VIEW' || link.record.type !== 'Shipment') throw linkUnavailable()
  return link
}

/** The link's shipment and its shared files, read in the link's own scope; null when its wall hides the shipment. */
async function seenByLink(request: FastifyRequest, link: LinkSession) {
  const seen = await request.withClient(async (client) => {
    const shipment = await client.shipment.findUnique({ where: { id: link.record.id }, select: { id: true, number: true, status: true, shippedAt: true, deliveredAt: true } })
    if (!shipment) return null
    return { shipment, shared: await sharedFilesOf(client, { id: shipment.id, partyId: link.partyId }) }
  })
  if (!seen) return null
  // fix-wall-1: a file whose content is another customer's (an old copy of a mixed lot's photo) is neither listed nor downloaded.
  const walled = await walledForOutside(request, seen.shared.map((file) => file.id))
  return walled.size === 0 ? seen : { ...seen, shared: seen.shared.filter((file) => !walled.has(file.id)) }
}

/** GET /shipping/link/documents: the shipment's documents the link shows. */
export async function linkDocumentsOf(request: FastifyRequest) {
  const link = shipmentLinkOf(request)
  const seen = await seenByLink(request, link)
  if (!seen) throw linkUnavailable()
  const system = systemCallerOf(request)(link.tenantId)
  const documents = await system.withClient(async (client) => {
    const shipment = await readShipment(client, link.record.id)
    return shipment ? { name: { noteNumber: await liveNoteNumberOf(client, shipment.id), orderRef: await firstOrderRefOf(client, shipment) }, now: (await readDocuments(client, shipment)).documents.documents, annulled: await annulledNotesOf(client, shipment.id), replaced: await replacedPapersOf(client, shipment.id) } : { now: [], annulled: [], replaced: [] }
  })
  const papers = linkDocuments(seen.shared, documents.now, documents.annulled, documents.replaced)
  // Who opens the link signed in nowhere: a product by the name of the customer's language.
  const names = await system.withClient(async (client) => productNamesByCode(client, papers.flatMap((entry) => entry.style?.code ?? []), await languageOfParty(client, link.partyId)))
  return {
    shipment: {
      name: documents.name ?? { noteNumber: null, orderRef: null },
      status: seen.shipment.status,
      shippedAt: seen.shipment.shippedAt ? toUtcIso(seen.shipment.shippedAt) : null,
      deliveredAt: seen.shipment.deliveredAt ? toUtcIso(seen.shipment.deliveredAt) : null,
    },
    link: { expiresAt: toUtcIso(link.expiresAt), usesLeft: Math.max(0, link.maxUses - link.uses) },
    documents: papers.map((entry) => ({ ...entry, style: entry.style ? { ...entry.style, name: names.get(entry.style.code) ?? entry.style.name } : null })),
  }
}

/** POST /shipping/link/documents/:fileId/download: one of the link's files, logged, then presigned (60 s). */
export async function downloadLinkDocument(files: FilesRuntime, request: FastifyRequest, fileId: string, idempotencyKey: string | undefined) {
  const link = shipmentLinkOf(request)
  const seen = await seenByLink(request, link)
  if (!seen) throw linkUnavailable()
  if (!seen.shared.some((file) => file.id === fileId)) throw new NotFoundError('File not found.')
  await documentsCommand(request, { name: 'shipping.downloadDocument', idempotencyKey, input: { fileId } }, async (tools) => {
    // B-W2b-163 (the B-W1-49 gap): a download is evidence on the link too (DOWNLOADED; a DOCUMENT_VIEW download uses nothing).
    const use = await useLink(tools, request, { action: 'download' })
    tools.audit({ recordType: 'StoredFile', recordId: fileId, companyId: link.companyId, after: { linkId: link.id, shipmentId: link.record.id, evidenceId: use.evidenceId } })
    return { fileId }
  })
  const callers = { caller: request, system: systemCallerOf(request) }
  return { file: await getFile(request, fileId), download: await downloadFile(files, callers, fileId) }
}
