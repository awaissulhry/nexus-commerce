import { languagesOf, openPapers, type OpenPaper } from '@nexus/factory-domain/compliance/add-paper/rules'
import { can } from '@nexus/factory-domain/core/permissions'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DECLARATIONS_MANAGE, STYLE_COMPLIANCE_READERS } from '@nexus/factory-domain/product/compliance/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { assertTabReader, readVisibleStyle, styleCompliance, type Reader } from '../../product/compliance/read'
import { readFinalHeader } from '../../production/baskets/check-state'
import { reachesWorkOrder } from '../../production/work-orders/scope'
import { documentBlockers } from '../../quality/final/facts'
import type { LabelHeader } from '../../production/serials/store'
import { countryOf } from '../gates/facts'
import { officeOf } from '../certificates/certificates'

/**
 * GET /compliance/papers-to-add?styleId=&workOrderId=: the signed declaration and the paper for the user that this product still needs, each
 * with its languages. With a work order: exactly what the release of its pieces waits for (quality/final documentBlockers: its own revision,
 * the languages its garment label prints), so what the window asks is what opens the release. Without one: of the work order whose checked
 * pieces wait longest for a paper; when none waits for one, the product's released revision, as its Compliance tab says. A work order out of the reader's reach changes nothing: the product's own answer.
 */

/** The languages a person most likely has the paper in: the order's own, then of the country it goes to, then the company's. */
async function likelyLanguages(db: Reader, header: { readonly companyId: string; readonly salesOrderId: string | null } | null): Promise<(string | null)[]> {
  if (!header) return []
  const order = header.salesOrderId ? await db.salesOrder.findUnique({ where: { id: header.salesOrderId }, select: { language: true, shipTo: true } }) : null
  const company = await db.company.findUnique({ where: { id: header.companyId }, select: { locale: true } })
  return [order?.language ?? null, ...languagesOf(countryOf(order?.shipTo)), company?.locale.slice(0, 2) ?? null]
}

const orderOf = async (db: Reader, workOrderId: string): Promise<string | null> => {
  const size = await db.workOrderSize.findFirst({ where: { workOrderId, salesOrderLineId: { not: null } }, orderBy: { id: 'asc' }, select: { salesOrderLine: { select: { orderId: true } } } })
  return size?.salesOrderLine?.orderId ?? null
}

/** What a work order's pieces still wait for of the two signed papers (also the bell's and Today's question: ../../quality/final/paper-waits.ts). */
export async function openPapersOfWorkOrder(db: Reader, header: Pick<LabelHeader, 'id' | 'companyId' | 'styleId' | 'styleRevisionId' | 'labelTemplateId'>): Promise<OpenPaper[]> {
  return openPapers(await documentBlockers(db, header), await likelyLanguages(db, { companyId: header.companyId, salesOrderId: await orderOf(db, header.id) }))
}

/** Work orders asked for their papers in one read, at most. */
const ORDERS_LOOKED_AT = 50

/**
 * The work order of this product whose checked pieces wait longest FOR A PAPER, among those the reader reaches, with its papers; null: none
 * waits for one. One that waits for a second person, or for a check somebody undid, is not it: the window would say that nothing is missing.
 */
async function waitingOrder(db: Reader, styleId: string, reaches: (header: FinalHeader) => boolean): Promise<{ readonly header: FinalHeader; readonly papers: OpenPaper[] } | null> {
  const signed = await db.inspection.findMany({ where: { bundleId: { not: null }, status: 'PASSED', releases: { none: {} }, workOrder: { styleId } }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }], select: { workOrderId: true } })
  for (const workOrderId of [...new Set(signed.map((row) => row.workOrderId))].slice(0, ORDERS_LOOKED_AT)) {
    const header = await readFinalHeader(db, workOrderId)
    if (!header || header.styleId !== styleId || !reaches(header)) continue
    const papers = await openPapersOfWorkOrder(db, header)
    if (papers.length > 0) return { header, papers }
  }
  return null
}
type FinalHeader = NonNullable<Awaited<ReturnType<typeof readFinalHeader>>>

export async function papersToAdd(caller: CommandCaller, query: { readonly styleId: string; readonly workOrderId?: string | undefined }) {
  const context = officeOf(caller)
  assertTabReader(context)
  const found = await caller.withClient(async (db) => {
    const style = await readVisibleStyle(db, context, query.styleId, STYLE_COMPLIANCE_READERS)
    // A work order without one customer is reached by who reaches every customer, as everywhere (production/work-orders/scope.ts).
    const reaches = (header: FinalHeader) => STYLE_COMPLIANCE_READERS.some((right) => reachesWorkOrder(actorOf(context), right, header))
    const asked = query.workOrderId ? await readFinalHeader(db, query.workOrderId) : null
    const named = asked && asked.styleId === style.id && reaches(asked) ? { header: asked, papers: await openPapersOfWorkOrder(db, asked) } : null
    const own = named ?? (await waitingOrder(db, style.id, reaches))
    const revision = own?.header.styleRevisionId ? await db.styleRevision.findUnique({ where: { id: own.header.styleRevisionId }, select: { id: true, revision: true } }) : null
    return { style, revision, papers: own?.papers ?? null, mayAdd: can(actorOf(context), DECLARATIONS_MANAGE, { companyId: style.companyId }) && can(actorOf(context), FILES_UPLOAD, { companyId: style.companyId }) }
  })
  const style = { id: found.style.id, code: found.style.code, name: found.style.name }
  if (found.papers !== null) return { style, revision: found.revision, papers: found.papers, mayAdd: found.mayAdd }
  const tab = await styleCompliance(caller, query.styleId, {})
  return { style, revision: tab.revision ? { id: tab.revision.id, revision: tab.revision.revision } : null, papers: openPapers(tab.checks, []), mayAdd: found.mayAdd }
}
