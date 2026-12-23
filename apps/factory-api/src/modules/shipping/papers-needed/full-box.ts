import { z } from 'zod'
import type { CommandTx } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { lawHoldsFor } from '../documents/law'
import { readDocuments } from '../documents/read'
import { readShipment } from '../store'
import { askFor } from './ask'
import { askedOn, openAskOf, titlesOf } from './read'

/**
 * A box on the floor with every piece in it that waits for nothing but a paper of the law. The packer can not make it and may not know who does,
 * so the app asks: the SAME task "Ask Quality…" makes (./ask.ts), one for each paper, once for a shipment. Somebody asked for it already: that task
 * stays the only one.
 */

export interface MissingPaper {
  readonly paper: 'DECLARATION' | 'LEAFLET'
  readonly styleId: string
  readonly product: string
}

const KINDS = [
  ['DECLARATION_OF_CONFORMITY', 'DECLARATION'],
  ['USER_INFORMATION', 'LEAFLET'],
] as const

/** The papers of the law that keep a shipment here, by product: none where that law does not hold (goods for a customer outside the EU). */
export async function lawPapersMissing(db: CommandTx, shipmentId: string): Promise<readonly MissingPaper[]> {
  const shipment = await readShipment(db, shipmentId)
  if (!shipment || !(await lawHoldsFor(db, shipment))) return []
  const { facts, documents } = await readDocuments(db, shipment)
  const missing = (styleId: string, revision: number | null, kind: string) => documents.documents.some((document) => document.kind === kind && document.style?.id === styleId && document.style.revision === revision && document.state === 'MISSING')
  const out = new Map<string, MissingPaper>()
  for (const style of facts.styles.filter((entry) => entry.documentsRequired)) {
    for (const [kind, paper] of KINDS) if (missing(style.styleId, style.revision, kind)) out.set(`${style.styleId}|${paper}`, { paper, styleId: style.styleId, product: style.name })
  }
  return [...out.values()]
}

/** Who has the open task to make one of them, or null: nobody was asked, or nobody may make it. */
export async function askedToMake(db: CommandTx, missing: readonly MissingPaper[]): Promise<string | null> {
  for (const { paper, styleId, product } of missing) {
    const open = await openAskOf(db, askedOn(paper, styleId, null)!, titlesOf(paper, product))
    const person = open?.assigneeId ? await db.user.findUnique({ where: { id: open.assigneeId }, select: { displayName: true } }) : null
    if (person) return person.displayName
  }
  return null
}

/** A packed box that stands on the floor for nothing but a paper. */
export interface BoxForPaper {
  readonly shipmentId: string
  readonly number: string
  readonly customer: string
  readonly pieces: number
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
  /** When its last piece went in. */
  readonly since: Date
  readonly missing: readonly MissingPaper[]
}

/** Shipments looked at in one read: more than a packing table ever has open. */
const OPEN_AT_ONCE = 300

/** The full boxes that wait for a paper of the law, the oldest first (Today of who makes it: compliance/add-paper/waiting.ts). As the tenant's system. */
export async function boxesForPaper(db: CommandTx): Promise<readonly BoxForPaper[]> {
  const open = await db.shipment.findMany({
    where: { status: 'DRAFT', parcels: { some: {} } },
    select: { id: true, number: true, companyId: true, siteId: true, partyId: true, lines: { select: { quantity: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: OPEN_AT_ONCE,
  })
  if (open.length === 0) return []
  const scans = new Map((await db.parcelLine.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: open.map((shipment) => shipment.id) } }, _sum: { quantity: true }, _max: { updatedAt: true } })).map((row) => [row.shipmentId, row]))
  const out: BoxForPaper[] = []
  for (const { id, lines, ...shipment } of open) {
    const pieces = lines.reduce((sum, line) => sum + line.quantity, 0)
    const scan = scans.get(id)
    if (pieces === 0 || !scan || (scan._sum.quantity ?? 0) < pieces) continue
    const missing = await lawPapersMissing(db, id)
    if (missing.length === 0) continue
    const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { tradeName: true, legalName: true } })
    out.push({ ...shipment, shipmentId: id, customer: party?.tradeName?.trim() || party?.legalName || '', pieces, since: scan._max.updatedAt ?? new Date(0), missing })
  }
  return out.sort((a, b) => a.since.getTime() - b.since.getTime())
}

/** Every piece of the shipment is scanned into a box. */
async function allIn(db: CommandTx, shipmentId: string): Promise<boolean> {
  const { _sum: pieces } = await db.shipmentLine.aggregate({ where: { shipmentId }, _sum: { quantity: true } })
  const { _sum: scanned } = await db.parcelLine.aggregate({ where: { shipmentId }, _sum: { quantity: true } })
  return (pieces.quantity ?? 0) > 0 && (scanned.quantity ?? 0) >= (pieces.quantity ?? 0)
}

export const FULL_BOX_HANDLER = 'shipping.askForPaperOfFullBox'
const changed = z.object({ shipmentId: z.uuid(), status: z.string() })

export function fullBoxHandler(): EventHandler {
  return defineHandler({
    name: FULL_BOX_HANDLER,
    events: ['shipment.packing_changed'],
    async handle(event, { caller }) {
      const { shipmentId, status } = changed.parse(event.payload)
      if (status !== 'DRAFT') return
      const missing = await caller.withClient(async (db) => ((await allIn(db, shipmentId)) ? lawPapersMissing(db, shipmentId) : []))
      // Once for this shipment and paper, whatever is scanned after.
      for (const { paper, styleId } of missing) await askFor(caller, { paper, styleId, shipmentId }, `full-box:${shipmentId}:${styleId}:${paper}`, 'APP')
    },
  })
}
