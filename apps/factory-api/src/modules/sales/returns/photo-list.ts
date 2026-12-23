import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { Words } from '@nexus/factory-domain/sales/portal-returns/rules'
import { SALES_RETURNS_INSPECT } from '@nexus/factory-domain/sales/returns/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { smallAddresses } from '../../product/images/small-pictures'
import { nameInstead } from '../../brand-privacy/facts'
import { ownersOf, removedFactsOf, type RemovedFacts } from '../file-acts/acts'
import { caseChangeRefusal, FILE_ACT_REFUSALS } from '../file-acts/rules'
import { mayOn, officeReturn } from './access'
import { officePhotosOf } from './grid'
import { LINE_RECORD, RETURN_RECORD, type Reader } from './store'

/**
 * s4 (session 4 of the Owner round 2026-12-17, N30): the photos of one row of a return (or of the whole return) with their names, as the
 * photos window lists them when it opens: the live ones in their order, then the ones taken out (file-acts: the bytes stay), the newest
 * first, each with when and by whom, and why it may not be taken out or put back now. The customer's twin: portal-returns/photo-list.ts.
 *
 *   GET /sales/returns/:returnId/photos?lineId=   sales.returns.view over the return, files.read over its company (else none), past the
 *                                                content wall (grid.ts officePhotosOf); the acts are POST /files/:fileId/remove | put-back
 */

/** The columns of a listed photo (and what its small picture needs). */
export const LISTED_PHOTO = { id: true, createdAt: true, seriesId: true, originalName: true, contentType: true, sizeBytes: true, storeAccountId: true, thumbnailKey: true, visibility: true, updatedAt: true } as const

export interface ListedPhoto {
  readonly id: string
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly visibility: readonly string[]
}

/** The answer's photos, in the order of `ids`. */
export function photoItems(rows: readonly ListedPhoto[], live: readonly string[], facts: ReadonlyMap<string, RemovedFacts>, small: ReadonlyMap<string, { url: string; expiresAt: string }>, heldOf: (photo: ListedPhoto, removedBy: RemovedFacts['removedBy'] | null) => Words | null, /** The office's list only. */ from: ReadonlyMap<string, PhotoFrom> = new Map()) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const out = [...facts].sort(([, one], [, other]) => other.removedAt.getTime() - one.removedAt.getTime()).map(([id]) => id)
  return [...live, ...out].flatMap((id) => {
    const row = byId.get(id)
    if (!row) return []
    const fact = facts.get(id) ?? null
    return [
      {
        id: row.id,
        name: row.originalName,
        contentType: row.contentType,
        sizeBytes: row.sizeBytes,
        shared: row.visibility.includes('PARTNER') || row.visibility.includes('LINK'),
        small: small.get(id) ?? null,
        removed: fact && { at: toUtcIso(fact.removedAt), by: fact.removedBy },
        held: heldOf(row, fact?.removedBy ?? null),
        ...(from.has(id) ? { from: from.get(id)! } : {}),
      },
    ]
  })
}

/** Whose photo it is, for the office: the customer's (its person by name; a designer reads the brand instead) or ours, and when it came. Who pays hangs on it. */
export interface PhotoFrom {
  readonly side: 'CUSTOMER' | 'FACTORY'
  readonly name: string
  readonly at: string
  /** Ours, but from before the goods came: what the customer sent us another way (a mail), added here. Our dock saw nothing yet. */
  readonly beforeGoods: boolean
}
async function whoseOf(db: Reader, actor: ReturnType<typeof actorOf>, rma: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly receivedAt: Date | null }, rows: readonly { readonly id: string; readonly seriesId: string | null; readonly createdAt: Date }[]): Promise<Map<string, PhotoFrom>> {
  if (rows.length === 0) return new Map()
  const owners = await ownersOf(db, rows)
  const ids = [...new Set([...owners.values()].flatMap((owner) => owner.actorId ?? []))]
  // A person of the floor is no user of the office: a photo of the dock is ours, without a name.
  const names = new Map(ids.length === 0 ? [] : (await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  const instead = await nameInstead(db, actor, rma, rma.id)
  return new Map(
    rows.map((row) => {
      const owner = owners.get(row.id)
      const name = (owner?.actorId ? names.get(owner.actorId) : undefined) ?? ''
      return [row.id, { side: owner?.side ?? 'FACTORY', name: owner?.side === 'CUSTOMER' ? (instead ?? name) : name, at: toUtcIso(row.createdAt), beforeGoods: owner?.side !== 'CUSTOMER' && (rma.receivedAt === null || row.createdAt < rma.receivedAt) }]
    }),
  )
}

/** The records a window's photos are on: the row, or the whole return. */
export async function photoRecordOf(db: Reader, returnId: string, lineId: string | null | undefined): Promise<{ readonly type: typeof RETURN_RECORD | typeof LINE_RECORD; readonly id: string }> {
  if (!lineId) return { type: RETURN_RECORD, id: returnId }
  const line = isUuid(lineId) ? await db.returnLine.findFirst({ where: { id: lineId, returnId }, select: { id: true } }) : null
  if (!line) throw new NotFoundError('Return line not found.')
  return { type: LINE_RECORD, id: line.id }
}

const INSPECT_HELD: Words = { en: 'Your role does not change photos.', it: 'Il suo ruolo non modifica le foto.' }

/** GET /sales/returns/:returnId/photos (see the module's head). */
export async function returnPhotoList(caller: CommandCaller, returnId: string, query: { readonly lineId?: string | undefined }) {
  const { context, rma } = await officeReturn(caller, returnId)
  const actor = actorOf(context)
  const read = await caller.withClient(async (client) => {
    const record = await photoRecordOf(client, rma.id, query.lineId)
    const lines = new Map(record.type === LINE_RECORD ? [[record.id, rma.id]] : [])
    const idsOf = async (status: 'AVAILABLE' | 'REMOVED') => ((await officePhotosOf(client, actor, [rma], lines, status)).get(record.id) ?? []).map((photo) => photo.id)
    const live = await idsOf('AVAILABLE')
    const out = await idsOf('REMOVED')
    const rows = live.length + out.length ? await client.storedFile.findMany({ where: { id: { in: [...live, ...out] } }, select: LISTED_PHOTO }) : []
    return { live, rows, from: await whoseOf(client, actor, rma, rows), facts: await removedFactsOf(client, 'office', null, rows.filter((row) => out.includes(row.id))) }
  })
  const closed = caseChangeRefusal('office', { kind: 'RETURN', status: rma.status })
  const held = !mayOn(context, SALES_RETURNS_INSPECT, rma) ? INSPECT_HELD : closed ? FILE_ACT_REFUSALS[closed] : null
  return { photos: photoItems(read.rows, read.live, read.facts, await smallAddresses(caller, read.rows), () => held, read.from) }
}
