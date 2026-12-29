import type { OpenPaper } from '@nexus/factory-domain/compliance/add-paper/rules'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { HOLDING_STATUSES } from '@nexus/factory-domain/compliance/type-changes/rules'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { clearedBy } from '@nexus/factory-domain/quality/release/basket'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companyDay } from '../../../core/zones'
import { basketFacts, type BasketFact } from '../../production/baskets/board-store'
import { readFinalHeader } from '../../production/baskets/check-state'
import { reachesWorkOrder } from '../../production/work-orders/scope'
import { systemView } from '../../production/scans/access'
import { readCells } from '../../production/serials/store'
import { certificateOf } from '../../quality/final/facts'
import { releasedPerCell } from '../../quality/final/store'
import { officeOf } from '../certificates/certificates'
import { certificateWaits } from '../type-changes/waiting'
import { boxesForPaper } from '../../shipping/papers-needed/boxes-waiting'
import { openPapersOfWorkOrder } from './read'

/**
 * The pieces that passed their check and lie still because a paper is missing, and the packed boxes that can not leave without it, told to the one who can add it ("Today": insights/sources/
 * missing-papers.ts). One line a product and kind of paper, with how many baskets wait: a declaration or a paper for the user (who keeps the
 * declarations), a certificate, or the answer that a changed product waits for (who keeps the certificates), over the work order's company, site and customer: the same people the release
 * names. Read, never remembered: gone the moment the paper is there.
 */

/**
 * The orders whose version changed what a certificate covers, and nobody answered yet: their question stands on Today from the day the order is open, not only
 * when a finished piece lies still for its label, and until the last basket is released: an order can be completed while baskets still wait for their check.
 */
async function openQuestions(db: FactoryClient, now: Date) {
  const orders = await db.workOrder.findMany({
    // A repair is of a garment that has its label, and Quality releases it by no final check.
    where: { kind: { not: 'REPAIR' }, status: { in: ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'] }, styleRevision: { is: { typeChangeReviews: { some: { status: { in: [...HOLDING_STATUSES] }, certificate: { status: { in: ['VALID', 'SUSPENDED'] } } } } } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, status: true, styleRevisionId: true, companyId: true, siteId: true, partyId: true },
  })
  const waiting = await withGarmentsToRelease(db, orders.filter((order) => order.status === 'COMPLETED').map((order) => order.id), now)
  // The orders in work first: only so many are looked at in one read.
  return [...orders.filter((order) => order.status !== 'COMPLETED'), ...orders.filter((order) => order.status === 'COMPLETED' && waiting.has(order.id))]
}
/** Of these orders: those whose baskets hold more garments of a size than Quality released of it (what was lost on the way is in no basket). */
async function withGarmentsToRelease(db: FactoryClient, workOrderIds: readonly string[], now: Date): Promise<ReadonlySet<string>> {
  if (workOrderIds.length === 0) return new Set()
  const { facts, more } = await basketFacts(db, { workOrderId: { in: [...workOrderIds] } }, now, {}, true)
  // Too many baskets to count them all: a question too many is better than one that nobody reads.
  if (more) return new Set(workOrderIds)
  const released = await releasedPerCell(db, facts.map((fact) => fact.workOrderSizeId))
  const here = new Map<string, number>()
  for (const fact of facts) here.set(fact.workOrderSizeId, (here.get(fact.workOrderSizeId) ?? 0) + fact.garments)
  return new Set(facts.filter(({ workOrderSizeId }) => here.get(workOrderSizeId)! > released.get(workOrderSizeId)!.released - released.get(workOrderSizeId)!.reversed).map((fact) => fact.workOrderId))
}
/** The same question for the same people: one version, one place, one customer. */
const askedBy = (order: { readonly styleRevisionId: string | null; readonly companyId: string; readonly siteId: string; readonly partyId: string | null }): string => [order.styleRevisionId, order.companyId, order.siteId, order.partyId].join('|')

/** Work orders asked for their papers in one read (each is a walk through its product's papers). */
const ORDERS_AT_ONCE = 50

export interface PaperWait {
  readonly style: { readonly id: string; readonly code: string; readonly name: string }
  readonly papers: 'DECLARATION' | 'USER_INFORMATION' | 'BOTH' | 'CERTIFICATE' | 'CERTIFICATE_CHECK'
  /** CERTIFICATE_CHECK: the certificate that covers the pieces; what their version changes of it waits for an answer, and no label is printed before. */
  readonly certificate?: { readonly id: string; readonly number: string } | undefined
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
    const questions = actor.grants.some((grant) => grant.permissions.includes(CERTIFICATES_MANAGE)) ? await openQuestions(db, now) : []
    if (signed.length === 0 && packed.length === 0 && questions.length === 0) return { waits: [], complete: true }
    const sinceOf = new Map(signed.map((row) => [row.bundleId!, row.decidedAt ?? now]))
    const { facts, more } = await basketFacts(db, { id: { in: [...sinceOf.keys()] } }, now, {}, true)
    const mine = facts.filter((fact) => fact.waitsRelease && (adds(clearedBy('DOCUMENTS'), fact) || adds(clearedBy('CERTIFICATE'), fact)))
    const byOrder = new Map<string, BasketFact[]>()
    for (const fact of mine) byOrder.set(fact.workOrderId, [...(byOrder.get(fact.workOrderId) ?? []), fact])
    const waits = new Map<string, PaperWait>()
    const add = (style: PaperWait['style'], papers: PaperWait['papers'], right: Permission, baskets: readonly BasketFact[], question?: { readonly certificate?: PaperWait['certificate']; readonly since: Date; readonly place: PaperWait['place'] }) => {
      const first = question?.place ?? baskets[0]
      if (!first || !adds(right, first)) return
      const certificate = question?.certificate
      const key = `${style.id}|${papers}${certificate ? `:${certificate.id}` : ''}|${first.companyId}|${first.siteId}|${first.partyId ?? ''}`
      const known = waits.get(key)
      const all = [...(known?.baskets ?? []), ...baskets.map((fact) => ({ id: fact.bundleId, code: fact.code }))]
      const since = [known?.since, ...(baskets.length === 0 ? [question?.since] : []), ...baskets.map((fact) => sinceOf.get(fact.bundleId))].filter((at): at is Date => at !== undefined).sort((a, b) => a.getTime() - b.getTime())[0] ?? now
      waits.set(key, { boxes: known?.boxes ?? [], style, papers, ...(certificate ? { certificate } : {}), right, since, place: { companyId: first.companyId, siteId: first.siteId, partyId: first.partyId }, baskets: all.sort((a, b) => (sinceOf.get(a.id)?.getTime() ?? 0) - (sinceOf.get(b.id)?.getTime() ?? 0)) })
    }
    const orders = [...byOrder]
    // The orders with an open question that no piece lies still for come after: one that asks nothing new is not looked at.
    const early = questions.filter((order) => !byOrder.has(order.id))
    const questionsOf = new Map<string, string[]>()
    for (const change of await certificateWaits(db, early.map((order) => order.styleRevisionId))) questionsOf.set(change.revisionId, [...(questionsOf.get(change.revisionId) ?? []), change.certificateId])
    const asked = new Set<string>()
    const earlyOf = new Map(early.map((order) => [order.id, (questionsOf.get(order.styleRevisionId ?? '') ?? []).map((certificateId) => `${askedBy(order)}|${certificateId}`)]))
    let looked = 0
    for (const [workOrderId, baskets] of [...orders.slice(0, ORDERS_AT_ONCE), ...early.map((order): [string, BasketFact[]] => [order.id, []])]) {
      if (baskets.length === 0 && ((earlyOf.get(workOrderId) ?? []).every((question) => asked.has(question)) || ++looked > ORDERS_AT_ONCE)) continue
      const header = await readFinalHeader(db, workOrderId)
      const style = header ? await db.style.findUnique({ where: { id: header.styleId }, select: { id: true, code: true, name: true } }) : null
      if (!header || !style) continue
      const named = baskets.length === 0 ? null : paperNamed(await openPapersOfWorkOrder(db, header))
      if (named) add(style, named, clearedBy('DOCUMENTS'), baskets)
      const cells = new Map((await readCells(db, workOrderId)).map((cell) => [cell.id, cell]))
      const bare = new Set<string>()
      const changes = await certificateWaits(db, [header.styleRevisionId])
      const changed = new Map<string, Set<string>>()
      const lying = new Set(baskets.map((fact) => fact.workOrderSizeId))
      // Every size of an order with an open question: one certificate may cover some of them only.
      for (const cellId of changes.length > 0 ? cells.keys() : lying) {
        const cell = cells.get(cellId)
        if (!cell) continue
        const answer = await certificateOf(db, header, cell, await companyDay(db, header.companyId, now))
        if (!answer.allowed && lying.has(cellId)) bare.add(cellId)
        const covering = answer.outcome === 'covered' ? answer.certificate?.id : undefined
        if (covering && changes.some((change) => change.certificateId === covering)) changed.set(covering, (changed.get(covering) ?? new Set()).add(cellId))
      }
      const uncovered = baskets.filter((fact) => bare.has(fact.workOrderSizeId))
      if (uncovered.length > 0) add(style, 'CERTIFICATE', clearedBy('CERTIFICATE'), uncovered)
      for (const [certificateId, sizes] of changed) {
        const change = changes.find((entry) => entry.certificateId === certificateId)!
        const place = { companyId: header.companyId, siteId: header.siteId, partyId: header.partyId }
        const lie = baskets.filter((fact) => sizes.has(fact.workOrderSizeId))
        // The answer was no: nobody can answer it any more, a certificate for this version is missing.
        if (change.refused) add(style, 'CERTIFICATE', clearedBy('CERTIFICATE'), lie, { since: change.since, place })
        else add(style, 'CERTIFICATE_CHECK', clearedBy('CERTIFICATE'), lie, { certificate: { id: certificateId, number: change.certificateNumber }, since: change.since, place })
        asked.add(`${askedBy(header)}|${certificateId}`)
      }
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
    return { waits: [...waits.values()].sort((a, b) => a.since.getTime() - b.since.getTime()), complete: !more && orders.length <= ORDERS_AT_ONCE && looked <= ORDERS_AT_ONCE }
  })
}
