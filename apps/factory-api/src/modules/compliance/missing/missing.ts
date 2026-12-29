import type { Prisma } from '@nexus/factory-db'
import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import { isPaper, neededOn, PAPER_KEEPER, paperActs, urgencyOf, type MissingPaper } from '@nexus/factory-domain/compliance/missing/rules'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { StyleComplianceView } from '@nexus/factory-domain/product/compliance/contracts'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { OPEN_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ownDay } from '../../../core/today'
import { styleCompliance } from '../../product/compliance/read'
import { workOrderWhere } from '../../production/work-orders/scope'
import { officeOf } from '../declarations/common'
import { declarationsCoverage } from '../declarations/read'
import { ASK, tasksAsked } from './ask'
import { keepersReader } from './keepers'

/**
 * GET /compliance/missing (compliance.certificates.view): for every product with an open order or work order that the reader reaches, the
 * papers its goods still need — before the day they are needed. The answer of each product is the compliance step's own
 * (product/compliance styleCompliance), asked for the day the goods are needed, so a certificate that ends before that day is said now; a
 * second question for today says whether it already stops the work. No rule of its own: what stops the work is decided there.
 *
 * Two narrower questions, with the same answer: `salesOrderId`, the papers of ONE order (not a cancelled or closed one; only its own goods
 * and days count; an order the reader does not reach is not found); and `styleIds` with `neededBy`, for goods nobody ordered yet — an order
 * that is still being written asks before "Confirm" what its goods will wait for.
 *
 * The brand wall: only the orders and work orders of the customers the reader reaches count, and an order's number shows only to who sees
 * orders.
 */

/** Products looked at in one answer: each is a full question to the compliance step. */
export const MOST_PRODUCTS = 60
const MOST_LINES = 1000

const day = (at: Date | null): BusinessDate | null => (at ? at.toISOString().slice(0, 10) : null)

export async function missingPapers(caller: CommandCaller, query: { readonly styleId?: string | undefined; readonly salesOrderId?: string | undefined; readonly styleIds?: readonly string[] | undefined; readonly neededBy?: BusinessDate | undefined }) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const now = new Date()
  const today = await caller.withClient((db) => ownDay(db, null, now))
  const demand = await caller.withClient(async (db) => {
    if (query.styleIds) return { lines: [], workOrders: [] }
    const reach = scopeWhere(actor, CERTIFICATES_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput
    if (query.salesOrderId && !(await db.salesOrder.findFirst({ where: { AND: [reach, { id: query.salesOrderId }] }, select: { id: true } }))) throw new NotFoundError('Sales order not found.', 'Ordine cliente non trovato.')
    const which: Prisma.SalesOrderWhereInput = query.salesOrderId ? { id: query.salesOrderId, status: { notIn: ['CANCELLED', 'CLOSED'] } } : { status: { in: [...OPEN_STATUSES] } }
    const lines = await db.salesOrderLine.findMany({
      where: { takenOut: false, closedShortAt: null, ...(query.styleId ? { styleId: query.styleId } : {}), order: { AND: [reach, which] } },
      orderBy: [{ id: 'desc' }],
      take: MOST_LINES,
      select: { styleId: true, promiseDate: true, requestedDate: true, order: { select: { id: true, number: true, companyId: true, partyId: true, promiseDate: true, requestedDate: true } } },
    })
    const workOrders = query.salesOrderId ? [] : await db.workOrder.findMany({
      where: { AND: [workOrderWhere(actor, CERTIFICATES_VIEW), query.styleId ? { styleId: query.styleId } : {}, { status: { in: ['DRAFT', 'RELEASED', 'IN_PROGRESS'] } }] },
      orderBy: [{ id: 'desc' }],
      take: MOST_LINES,
      select: { id: true, styleId: true, dueDate: true },
    })
    return { lines, workOrders }
  })

  const wanted = new Map<string, { days: (BusinessDate | null)[]; orders: Map<string, { id: string; number: string; companyId: string; partyId: string; day: BusinessDate | null }>; workOrders: number }>()
  const of = (styleId: string) => {
    if (!wanted.has(styleId)) wanted.set(styleId, { days: [], orders: new Map(), workOrders: 0 })
    return wanted.get(styleId)!
  }
  for (const line of demand.lines) {
    const at = day(line.promiseDate ?? line.order.promiseDate ?? line.requestedDate ?? line.order.requestedDate)
    const entry = of(line.styleId)
    entry.days.push(at)
    const known = entry.orders.get(line.order.id)
    const first = known?.day && at ? (known.day < at ? known.day : at) : (known?.day ?? at)
    entry.orders.set(line.order.id, { id: line.order.id, number: line.order.number, companyId: line.order.companyId, partyId: line.order.partyId, day: first })
  }
  for (const styleId of new Set(query.styleIds ?? [])) of(styleId).days.push(query.neededBy ?? null)
  for (const row of demand.workOrders) {
    const entry = of(row.styleId)
    entry.workOrders += 1
    entry.days.push(day(row.dueDate))
  }

  // The products whose goods are needed first are looked at first.
  const order = [...wanted.entries()].map(([styleId, entry]) => ({ styleId, entry, day: neededOn(entry.days, today) })).sort((a, b) => (a.day ?? '9999').localeCompare(b.day ?? '9999') || a.styleId.localeCompare(b.styleId))
  const looked = order.slice(0, MOST_PRODUCTS)
  const found: { styleId: string; entry: (typeof order)[number]['entry']; day: BusinessDate | null; then: StyleComplianceView; lacks: Set<string> }[] = []
  let complete = 0
  for (const { styleId, entry, day: needed } of looked) {
    const then = await styleCompliance(caller, styleId, { date: needed ?? today })
    const missing = then.blockers.filter((blocker) => isPaper(blocker.code))
    if (missing.length === 0) {
      if (then.blockers.length === 0) complete += 1
      continue
    }
    // Asked for a later day: does it lack today already? Only the certificate has a last day.
    const sameToday = needed === null || needed === today || !missing.some((blocker) => blocker.code === 'CERTIFICATE')
    const lacks = new Set((sameToday ? then : await styleCompliance(caller, styleId, { date: today })).blockers.map((blocker) => blocker.code))
    found.push({ styleId, entry, day: needed, then, lacks })
  }

  const coverage = found.length > 0 ? await declarationsCoverage(caller, query.styleId ? { styleId: query.styleId } : {}) : null
  const styleIds = found.map((one) => one.styleId)
  const made = await caller.withClient((db) =>
    styleIds.length === 0
      ? Promise.resolve([])
      : db.complianceDocument.findMany({ where: { styleId: { in: styleIds }, kind: { in: ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] }, status: 'DRAFT', origin: 'GENERATED', translationOfId: null }, orderBy: [{ createdAt: 'desc' }], select: { id: true, styleId: true, kind: true, revision: true, language: true, createdAt: true } }),
  )
  const keepers = found.length > 0 ? await keepersReader(caller, context.tenantId, now) : () => []
  const asked = await tasksAsked(caller, styleIds)

  const products = found.map(({ styleId, entry, day: needed, then, lacks }) => {
    const { style, revision } = then
    const companyId = style.companyId ?? [...entry.orders.values()][0]?.companyId ?? null
    const may = (permission: (typeof PAPER_KEEPER)[MissingPaper]) => can(actor, permission, companyId ? { companyId } : {})
    const orders = [...entry.orders.values()].sort((a, b) => (a.day ?? '9999').localeCompare(b.day ?? '9999') || a.number.localeCompare(b.number))
    return {
      style: { id: style.id, code: style.code, name: style.name, companyId: style.companyId },
      revision: revision ? { id: revision.id, revision: revision.revision } : null,
      day: needed,
      orders: orders.filter((one) => can(actor, ORDERS_VIEW, { companyId: one.companyId, partyId: one.partyId })).slice(0, 5).map(({ id, number, day: at }) => ({ id, number, day: at })),
      ordersCount: orders.length,
      workOrdersCount: entry.workOrders,
      papers: then.blockers.flatMap((blocker) => {
        if (!isPaper(blocker.code)) return []
        const paper = blocker.code
        const draft = made.find((row) => row.styleId === styleId && row.kind === paper && row.revision === revision?.revision) ?? null
        const who = keepers(PAPER_KEEPER[paper], companyId)
        // The languages the shipment itself waits for (the product's label, and every language a paper of it exists in): never more, as a
        // paper made in one more language is one more the shipment waits for. Nothing asks one yet: what its countries need.
        const stopped = blocker.problems.flatMap((problem) => (problem.path.startsWith(`documents/${paper}/`) ? [problem.path.split('/')[2]!] : []))
        const languages = stopped.length > 0 ? stopped : (coverage?.rows.find((row) => row.style.id === styleId && row.kind === paper)?.cells.filter((cell) => cell.state !== 'ISSUED' && cell.state !== 'NOT_NEEDED').map((cell) => cell.language) ?? [])
        return [
          {
            paper,
            stops: [...blocker.blocks],
            endsBefore: !lacks.has(paper),
            urgency: urgencyOf({ stops: blocker.blocks, day: needed, today, lacksToday: lacks.has(paper) }),
            languages,
            made: draft ? { documentId: draft.id, language: draft.language, at: toUtcIso(draft.createdAt) } : null,
            who: who.slice(0, 3).map(({ id, name }) => ({ id, name })),
            asked: asked.get(`${styleId}|${paper}`) ?? null,
            acts: paperActs({ paper, made: draft !== null, may, mayAsk: can(actor, ASK), someoneKeeps: who.some((one) => one.id !== context.actorId) }),
          },
        ]
      }),
    }
  })
  const rank = { NOW: 0, SOON: 1, LATER: 2 } as const
  const soonest = (product: (typeof products)[number]) => Math.min(...product.papers.map((paper) => rank[paper.urgency]))
  products.sort((a, b) => soonest(a) - soonest(b) || (a.day ?? '9999').localeCompare(b.day ?? '9999') || a.style.code.localeCompare(b.style.code))
  return { today, products, complete, more: order.length > MOST_PRODUCTS || demand.lines.length >= MOST_LINES || demand.workOrders.length >= MOST_LINES }
}
