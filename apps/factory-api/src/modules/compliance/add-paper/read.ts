import { languagesOf, openPapers, type OpenPaper } from '@nexus/factory-domain/compliance/add-paper/rules'
import { can } from '@nexus/factory-domain/core/permissions'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DECLARATIONS_MANAGE, STYLE_COMPLIANCE_READERS } from '@nexus/factory-domain/product/compliance/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { assertTabReader, readVisibleStyle, styleCompliance, type Reader } from '../../product/compliance/read'
import { readFinalHeader } from '../../production/baskets/check-state'
import { documentBlockers } from '../../quality/final/facts'
import type { LabelHeader } from '../../production/serials/store'
import { countryOf } from '../gates/facts'
import { officeOf } from '../certificates/certificates'

/**
 * GET /compliance/papers-to-add?styleId=&workOrderId=: the signed declaration and the paper for the user that this product still needs, each
 * with its languages. With a work order: exactly what the release of its pieces waits for (quality/final documentBlockers: its own revision,
 * the languages its garment label prints), so what the window asks is what opens the release. Without one: of the work order whose checked
 * pieces wait longest; when none waits, the product's released revision, as its Compliance tab says. A work order out of the reader's reach changes nothing: the product's own answer.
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

/** The work order of this product whose checked pieces wait longest for their release. */
const waitingOrderOf = async (db: Reader, styleId: string): Promise<string | null> =>
  (await db.inspection.findFirst({ where: { bundleId: { not: null }, status: 'PASSED', releases: { none: {} }, workOrder: { styleId } }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }], select: { workOrderId: true } }))?.workOrderId ?? null

/** What a work order's pieces still wait for of the two signed papers (also the bell's and Today's question: ../../quality/final/paper-waits.ts). */
export async function openPapersOfWorkOrder(db: Reader, header: Pick<LabelHeader, 'id' | 'companyId' | 'styleId' | 'styleRevisionId' | 'labelTemplateId'>): Promise<OpenPaper[]> {
  return openPapers(await documentBlockers(db, header), await likelyLanguages(db, { companyId: header.companyId, salesOrderId: await orderOf(db, header.id) }))
}

export async function papersToAdd(caller: CommandCaller, query: { readonly styleId: string; readonly workOrderId?: string | undefined }) {
  const context = officeOf(caller)
  assertTabReader(context)
  const found = await caller.withClient(async (db) => {
    const style = await readVisibleStyle(db, context, query.styleId, STYLE_COMPLIANCE_READERS)
    const workOrderId = query.workOrderId ?? (await waitingOrderOf(db, style.id))
    const header = workOrderId ? await readFinalHeader(db, workOrderId) : null
    const place = header ? { companyId: header.companyId, siteId: header.siteId, ...(header.partyId ? { partyId: header.partyId } : {}) } : null
    const own = header && header.styleId === style.id && STYLE_COMPLIANCE_READERS.some((right) => can(actorOf(context), right, place!)) ? header : null
    const revision = own?.styleRevisionId ? await db.styleRevision.findUnique({ where: { id: own.styleRevisionId }, select: { id: true, revision: true } }) : null
    return { style, revision, papers: own ? await openPapersOfWorkOrder(db, own) : null, mayAdd: can(actorOf(context), DECLARATIONS_MANAGE, { companyId: style.companyId }) && can(actorOf(context), FILES_UPLOAD, { companyId: style.companyId }) }
  })
  const style = { id: found.style.id, code: found.style.code, name: found.style.name }
  if (found.papers !== null) return { style, revision: found.revision, papers: found.papers, mayAdd: found.mayAdd }
  const tab = await styleCompliance(caller, query.styleId, {})
  return { style, revision: tab.revision ? { id: tab.revision.id, revision: tab.revision.revision } : null, papers: openPapers(tab.checks, []), mayAdd: found.mayAdd }
}
