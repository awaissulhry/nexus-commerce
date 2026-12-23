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
