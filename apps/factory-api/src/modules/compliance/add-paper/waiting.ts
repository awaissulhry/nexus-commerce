import type { OpenPaper } from '@nexus/factory-domain/compliance/add-paper/rules'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { clearedBy } from '@nexus/factory-domain/quality/release/basket'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { basketFacts, type BasketFact } from '../../production/baskets/board-store'
import { readFinalHeader } from '../../production/baskets/check-state'
import { reachesWorkOrder } from '../../production/work-orders/scope'
import { systemView } from '../../production/scans/access'
import { readCells } from '../../production/serials/store'
import { certificateOf } from '../../quality/final/facts'
import { officeOf } from '../certificates/certificates'
import { boxesForPaper } from '../../shipping/papers-needed/boxes-waiting'
import { openPapersOfWorkOrder } from './read'

/**
 * The pieces that passed their check and lie still because a paper is missing, and the packed boxes that can not leave without it, told to the one who can add it ("Today": insights/sources/
 * missing-papers.ts). One line a product and kind of paper, with how many baskets wait: a declaration or a paper for the user (who keeps the
 * declarations), a certificate (who keeps the certificates), over the work order's company, site and customer: the same people the release
 * names. Read, never remembered: gone the moment the paper is there.
 */

/** Work orders asked for their papers in one read (each is a walk through its product's papers). */
const ORDERS_AT_ONCE = 50

export interface PaperWait {
  readonly style: { readonly id: string; readonly code: string; readonly name: string }
  readonly papers: 'DECLARATION' | 'USER_INFORMATION' | 'BOTH' | 'CERTIFICATE'
  readonly place: { readonly companyId: string; readonly siteId: string; readonly partyId: string | null }
  /** The baskets, the one that waits longest first. */
  readonly baskets: readonly { readonly id: string; readonly code: string }[]
  /** The packed boxes that can not leave without it (../../shipping/papers-needed/boxes-waiting.ts), the one that leaves first is the first. */
  readonly boxes: readonly { readonly id: string; readonly number: string; readonly customer: string; readonly pieces: number; readonly leaves: BusinessDate | null }[]
  readonly since: Date
  /** Whose work it is. */
  readonly right: Permission
}

export const paperNamed = (papers: readonly OpenPaper[]): 'DECLARATION' | 'USER_INFORMATION' | 'BOTH' | null =>
  papers.length === 0 ? null : papers.length > 1 ? 'BOTH' : papers[0]!.kind === 'USER_INFORMATION' ? 'USER_INFORMATION' : 'DECLARATION'

export async function paperWaits(caller: CommandCaller): Promise<{ readonly waits: PaperWait[]; readonly complete: boolean }> {
  const actor = actorOf(officeOf(caller))
  const adds = (right: Permission, fact: Pick<BasketFact, 'companyId' | 'siteId' | 'partyId'>) =>
    // No one customer: only who reaches every customer reads its product and its baskets.
    reachesWorkOrder(actor, right, { companyId: fact.companyId, siteId: fact.siteId, partyId: fact.partyId })
  if (!actor.grants.some((grant) => grant.permissions.includes(DECLARATIONS_MANAGE) || grant.permissions.includes(CERTIFICATES_MANAGE))) return { waits: [], complete: true }
  const now = serverClock.now()
  return systemView(caller).withClient(async (db) => {
    const signed = await db.inspection.findMany({ where: { bundleId: { not: null }, status: 'PASSED', releases: { none: {} } }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }], select: { bundleId: true, decidedAt: true } })
    const packed = await boxesForPaper(db)
    if (signed.length === 0 && packed.length === 0) return { waits: [], complete: true }
    const sinceOf = new Map(signed.map((row) => [row.bundleId!, row.decidedAt ?? now]))
    const { facts, more } = await basketFacts(db, { id: { in: [...sinceOf.keys()] } }, now, {}, true)
    const mine = facts.filter((fact) => fact.waitsRelease && (adds(clearedBy('DOCUMENTS'), fact) || adds(clearedBy('CERTIFICATE'), fact)))
    const byOrder = new Map<string, BasketFact[]>()
    for (const fact of mine) byOrder.set(fact.workOrderId, [...(byOrder.get(fact.workOrderId) ?? []), fact])
    const waits = new Map<string, PaperWait>()
    const add = (style: PaperWait['style'], papers: PaperWait['papers'], right: Permission, baskets: readonly BasketFact[]) => {
      const first = baskets[0]
      if (!first || !adds(right, first)) return
      const key = `${style.id}|${papers}|${first.companyId}|${first.siteId}|${first.partyId ?? ''}`
      const known = waits.get(key)
      const all = [...(known?.baskets ?? []), ...baskets.map((fact) => ({ id: fact.bundleId, code: fact.code }))]
      const since = [known?.since, ...baskets.map((fact) => sinceOf.get(fact.bundleId))].filter((at): at is Date => at !== undefined).sort((a, b) => a.getTime() - b.getTime())[0] ?? now
      waits.set(key, { boxes: known?.boxes ?? [], style, papers, right, since, place: { companyId: first.companyId, siteId: first.siteId, partyId: first.partyId }, baskets: all.sort((a, b) => (sinceOf.get(a.id)?.getTime() ?? 0) - (sinceOf.get(b.id)?.getTime() ?? 0)) })
    }
    const orders = [...byOrder]
    for (const [workOrderId, baskets] of orders.slice(0, ORDERS_AT_ONCE)) {
      const header = await readFinalHeader(db, workOrderId)
      const style = header ? await db.style.findUnique({ where: { id: header.styleId }, select: { id: true, code: true, name: true } }) : null
      if (!header || !style) continue
      const named = paperNamed(await openPapersOfWorkOrder(db, header))
      if (named) add(style, named, clearedBy('DOCUMENTS'), baskets)
      const cells = new Map((await readCells(db, workOrderId)).map((cell) => [cell.id, cell]))
      const bare = new Set<string>()
      for (const cellId of new Set(baskets.map((fact) => fact.workOrderSizeId))) {
        const cell = cells.get(cellId)
        if (cell && !(await certificateOf(db, header, cell, businessDate(now))).allowed) bare.add(cellId)
      }
      const uncovered = baskets.filter((fact) => bare.has(fact.workOrderSizeId))
      if (uncovered.length > 0) add(style, 'CERTIFICATE', clearedBy('CERTIFICATE'), uncovered)
    }
    for (const box of packed) {
      const right = clearedBy('DOCUMENTS')
      if (!adds(right, box)) continue
      const byStyle = new Map<string, string[]>()
      for (const { styleId, paper } of box.missing) byStyle.set(styleId, [...(byStyle.get(styleId) ?? []), paper])
      for (const [styleId, missing] of byStyle) {
        const style = await db.style.findUniqueOrThrow({ where: { id: styleId }, select: { id: true, code: true, name: true } })
        const papers = missing.length > 1 ? 'BOTH' : missing[0] === 'LEAFLET' ? 'USER_INFORMATION' : 'DECLARATION'
        const key = `${style.id}|${papers}|${box.companyId}|${box.siteId}|${box.partyId}`
        const known = waits.get(key)
        const boxes = [...(known?.boxes ?? []), { id: box.shipmentId, number: box.number, customer: box.customer, pieces: box.pieces, leaves: box.leaves }]
        waits.set(key, { style, papers, right, place: { companyId: box.companyId, siteId: box.siteId, partyId: box.partyId }, baskets: known?.baskets ?? [], boxes, since: known && known.since < box.since ? known.since : box.since })
      }
    }
    return { waits: [...waits.values()].sort((a, b) => a.since.getTime() - b.since.getTime()), complete: !more && orders.length <= ORDERS_AT_ONCE }
  })
}
