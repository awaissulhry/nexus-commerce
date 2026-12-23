import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { writtenMessageOf } from '@nexus/factory-domain/sales/orders/written-message'
import { draftFilesByPart } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { requestFileActsOf, THE_FACTORY, type SenderFace } from '../file-acts/acts'
import { isFactoryDesigner } from '@nexus/factory-domain/threads/designer/contact'
import { withoutContacts } from '@nexus/factory-domain/threads/designer/no-contacts'
import { personHidden } from '../../brand-privacy/mask'
import { DRAFT_FILE_COLUMNS, draftFilesWhere } from '../portal-ordering/store'
import type { Reader } from './store'

/**
 * What both order pages say at their top (owner round 2026-12-17, Session 3 PR 2), for both doors, read in the tenant's scope:
 *
 *   message     N32: what the customer wrote when it sent the order — its subject, text, described lines and files — from the Draft / Sent
 *               order (the request) the order was confirmed from, or the request itself. Its files are the request's own LIVE ones as PR 1's
 *               tiles (who sent each, what this reader may change: ../file-acts): a priced one only for a reader who sees prices, for the
 *               office only with files.read over the company, on the portal only what is shared with its party and past the content wall;
 *               never a measurement sheet (its part is another). null: nothing written (an order typed from the catalogue).
 *   picture     N9: who chose the order's picture and when; the portal names its own people, the factory's side is "The factory".
 *
 * THE WALL: the caller's own read found the order or request; here every row is read again by its id AND its customer (`partyId`).
 */

export interface HeadReader {
  readonly door: 'office' | 'portal'
  readonly preview: boolean
  readonly actor: Actor
}

/** Who did it, from the reader's side: the customer's person by name; the factory's by name in the office, "The factory" on the portal. */
async function faceOf(db: Reader, door: HeadReader['door'], partyId: string, userId: string | null): Promise<SenderFace | null> {
  if (userId === null) return null
  const user = await db.user.findUnique({ where: { id: userId }, select: { displayName: true, audience: true, partyId: true } })
  if (user?.audience === 'PARTNER' && user.partyId === partyId) return { side: 'CUSTOMER', name: user.displayName }
  return { side: 'FACTORY', name: door === 'portal' ? THE_FACTORY : (user?.displayName ?? THE_FACTORY) }
}

const REQUEST_HEAD = { id: true, companyId: true, partyId: true, status: true, salesOrderId: true, subject: true, note: true, sentAt: true, sentById: true } as const

/** The message card of an order (`orderId`: of the request it was confirmed from, the first one) or of a Draft / Sent order (`requestId`). */
export async function messageOf(db: Reader, reader: HeadReader, record: { readonly partyId: string } & ({ readonly orderId: string } | { readonly requestId: string })) {
  const request = await db.portalOrderRequest.findFirst({
    where: { partyId: record.partyId, ...('orderId' in record ? { salesOrderId: record.orderId } : { id: record.requestId }) },
    select: REQUEST_HEAD,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (!request) return null
  const scope = { companyId: request.companyId, partyId: request.partyId }
  const portal = reader.door === 'portal'
  const described = await db.portalOrderRequestLine.findMany({ where: { requestId: request.id, kind: 'DESCRIBED', removedAt: null }, select: { seq: true, kind: true, description: true }, orderBy: { seq: 'asc' } })
  const stored = portal || can(reader.actor, FILES_READ, scope)
    ? await db.storedFile.findMany({
        where: { AND: [draftFilesWhere([request.id], []), can(reader.actor, grainPermission('price') as Permission, scope) ? {} : { priced: false }, portal ? { partyId: request.partyId, visibility: { has: 'PARTNER' } } : {}] },
        select: DRAFT_FILE_COLUMNS,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 200,
      })
    : []
  const walled = portal ? await contentWalledFor(db, request.partyId, stored.map((file) => file.id)) : new Set<string>()
  const files = draftFilesByPart(stored.filter((file) => !walled.has(file.id)), request.id).references
  const written = writtenMessageOf({ subject: request.subject, note: request.note, lines: described, hasFiles: files.length > 0 })
  if (!written) return null
  const acts = await requestFileActsOf(db, reader, request, files)
  // The designer's wall: the brief is theirs to read, a way to a person in it is not; who sent it is the customer, by its name.
  const designer = !portal && isFactoryDesigner(reader.actor, scope)
  const read = (text: string): string => (designer ? withoutContacts(text) : text)
  const person = request.sentAt ? await faceOf(db, reader.door, request.partyId, request.sentById) : null
  const nameless = designer && person?.side === 'CUSTOMER' && personHidden(reader.actor, scope, 'orderId' in record ? record.orderId : record.requestId)
  const customer = nameless ? await db.party.findUnique({ where: { id: request.partyId }, select: { legalName: true, tradeName: true } }) : null
  return {
    subject: written.subject === null ? null : read(written.subject),
    text: written.text === null ? null : read(written.text),
    lines: written.lines.map((line) => ({ ...line, words: read(line.words) })),
    sentAt: request.sentAt ? toUtcIso(request.sentAt) : null,
    sentBy: person && customer ? { ...person, name: customer.tradeName ?? customer.legalName } : person,
    files: files.map((file) => ({
      id: file.id,
      lineId: file.lineId,
      originalName: file.originalName,
      kind: file.kind,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      status: file.status,
      version: file.version,
      createdAt: toUtcIso(file.createdAt),
      locked: false,
      ...(acts.get(file.id) ?? {}),
    })),
  }
}

/** Who chose the picture of an order or request of this customer, and when (both null: none chosen, the first line's design is drawn). */
export async function pictureSetOf(db: Reader, door: HeadReader['door'], record: { readonly type: 'SalesOrder' | 'PortalOrderRequest'; readonly id: string; readonly partyId: string }): Promise<{ pictureSetBy: SenderFace | null; pictureSetAt: string | null }> {
  const args = { where: { id: record.id, partyId: record.partyId }, select: { pictureSetAt: true, pictureSetById: true } } as const
  const row = record.type === 'SalesOrder' ? await db.salesOrder.findFirst(args) : await db.portalOrderRequest.findFirst(args)
  if (!row?.pictureSetAt) return { pictureSetBy: null, pictureSetAt: null }
  return { pictureSetBy: await faceOf(db, door, record.partyId, row.pictureSetById), pictureSetAt: toUtcIso(row.pictureSetAt) }
}
