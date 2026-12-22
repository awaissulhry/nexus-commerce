import { holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { events as qualityEvents } from '@nexus/factory-domain/quality/events'
import { clearedBy, isPaperWait, type ReleaseWait } from '@nexus/factory-domain/quality/release/basket'
import { QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { openNoticesOn } from '../../../platform/notifications/store'
import { openPapersOfWorkOrder } from '../../compliance/add-paper/read'
import { paperNamed } from '../../compliance/add-paper/waiting'
import { readFinalHeader } from '../../production/baskets/check-state'
import { reachesWorkOrder } from '../../production/work-orders/scope'

/**
 * Who is told that a basket passed its final check and waits for its release (quality.release_waits; production/baskets/check-once.ts): the
 * office people whose role keeps what is missing — a paper: who keeps the certificates or the declarations; the second person: who may
 * release garments — over the work order's company, site and customer (the brand wall). Never the person who signed the check. A missing
 * label or lot is the floor's and the store's own work: nobody is written to for it.
 */

/** The bell names the paper. */
const PAPER_KEYS = {
  DECLARATION: 'notifications.quality.releaseDeclaration',
  USER_INFORMATION: 'notifications.quality.releaseUserPaper',
  BOTH: 'notifications.quality.releaseBothPapers',
  CERTIFICATE: 'notifications.quality.releaseCertificate',
  OTHER: 'notifications.quality.releasePaper',
} as const

const SECOND_KEY = 'notifications.quality.releaseSecond' as const

const waitsSchema = qualityEvents.find((event) => event.type === 'quality.release_waits')!.payload

export const RELEASE_WAIT_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'quality.releaseWaits',
    events: ['quality.release_waits'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = waitsSchema.parse(raw) as { inspectionId: string; workOrderId: string; code: string; waits: ReleaseWait['code'][] }
      const papers = payload.waits.filter(isPaperWait)
      const asked = papers.length > 0 ? papers : payload.waits.filter((code) => code === 'SECOND_PERSON')
      if (asked.length === 0) return []
      const inspection = await context.tx.inspection.findUnique({ where: { id: payload.inspectionId }, select: { bundleId: true, companyId: true, siteId: true, inspectorUserId: true, workOrder: { select: { partyId: true } } } })
      if (!inspection) return []
      // No one customer: only who reaches every customer is told, as everywhere a work order is read (production/work-orders/scope.ts).
      const place = { companyId: inspection.companyId, siteId: inspection.siteId, partyId: inspection.workOrder.partyId }
      // Which paper, by name: the same answer as the window that adds it (compliance/add-paper).
      const header = papers.includes('DOCUMENTS') ? await readFinalHeader(context.tx, payload.workOrderId) : null
      const named = header ? paperNamed(await openPapersOfWorkOrder(context.tx, header)) : null
      const messageKey = papers.length === 0 ? SECOND_KEY : PAPER_KEYS[named ?? (papers.includes('CERTIFICATE') && papers.length === 1 ? 'CERTIFICATE' : 'OTHER')]
      const drafts: Draft[] = []
      for (const userId of await context.people()) {
        if (userId === inspection.inspectorUserId) continue
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !asked.some((code) => reachesWorkOrder(reader.actor, clearedBy(code), place))) continue
        drafts.push({
          userId,
          category: 'ASSIGNMENT',
          record: { type: 'Inspection', id: payload.inspectionId, label: payload.code },
          companyId: inspection.companyId,
          // Quality check at that basket, where the paper is added and the basket released; who does not work there adds the paper on its own page.
          anchor: inspection.bundleId && reachesWorkOrder(reader.actor, QUALITY_INSPECTIONS_VIEW, place) ? `basket-check:${inspection.bundleId}` : papers.includes('DOCUMENTS') && header ? `add-paper:${header.styleId}` : `release:${payload.inspectionId}`,
          messageKey,
          params: {},
          actorId: inspection.inspectorUserId,
        })
      }
      return drafts
    },
  },
  // The bell rings no longer than the wait: the paper is in (the last one this basket waited for), or the basket was released.
  {
    name: 'quality.releaseWaitOver',
    events: ['style.compliance_document_issued', 'style.compliance_document_replaced', 'style.compliance_document_taken_back', 'quality.garments_released'],
    drafts: async () => [],
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      const payload = raw as { readonly styleId?: string; readonly inspectionId?: string }
      const open = (messageKeys: readonly string[], recordIds: readonly string[]) => openNoticesOn(context.tx, { eventTypes: ['quality.release_waits'], messageKeys, recordType: 'Inspection', recordIds })
      if (payload.inspectionId) return (await open([...Object.values(PAPER_KEYS), SECOND_KEY], [payload.inspectionId])).map((row) => row.id)
      if (!payload.styleId) return []
      const waiting = await context.tx.inspection.findMany({ where: { bundleId: { not: null }, status: 'PASSED', releases: { none: {} }, workOrder: { styleId: payload.styleId } }, select: { id: true, workOrderId: true } })
      const over: string[] = []
      for (const workOrderId of new Set(waiting.map((row) => row.workOrderId))) {
        const header = await readFinalHeader(context.tx, workOrderId)
        if (header && (await openPapersOfWorkOrder(context.tx, header)).length === 0) over.push(...waiting.filter((row) => row.workOrderId === workOrderId).map((row) => row.id))
      }
      // One that also waits for a certificate says so in other words, and stays.
      return (await open([PAPER_KEYS.DECLARATION, PAPER_KEYS.USER_INFORMATION, PAPER_KEYS.BOTH], over)).map((row) => row.id)
    },
  },
])
