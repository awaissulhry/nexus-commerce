import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { QUALITY_HOLDS_RELEASE, QUALITY_HOLDS_VIEW } from '@nexus/factory-domain/quality/holds/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { listWorkOrderHoldsIn } from '../../production/holds/holds'
import { workOrderWhere } from '../../production/work-orders/scope'
import { listHolds } from '../holds/reads'
import { officeOf } from '../ncr/ncr'
import { holdsAnywhere, mayAt, WORKORDERS_HOLD, WORKORDERS_VIEW } from './access'

/**
 * GET /quality/problems/stopped: everything that stands still because somebody stopped it, in one list: the quality holds (quality/holds, its
 * own list and walls) and the plain holds of work orders (production/holds). Each row says how it goes on: a plain hold is let go in one press
 * and put back in one; a quality hold is let go by its own rules (its checks, a second person, the signature), or by the answer of its problem.
 * A reader of one kind only sees that kind.
 */

const SHOWN = 200

export async function listStopped(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  const sees = { quality: holdsAnywhere(context, QUALITY_HOLDS_VIEW), plain: holdsAnywhere(context, WORKORDERS_VIEW) }
  if (!sees.quality && !sees.plain) throw new ForbiddenError('Your role does not see what is on hold.', 'Il tuo ruolo non vede che cosa è bloccato.')
  const quality = sees.quality ? await listHolds(caller, { status: 'ACTIVE', ...(query.siteId ? { siteId: query.siteId } : {}) } as Parameters<typeof listHolds>[1]) : { holds: [], truncated: false }
  const problems = new Map<string, { id: string; number: string }>()
  const { plain, more } = await caller.withClient(async (client) => {
    const ids = quality.holds.flatMap((hold) => (hold.ncrId ? [hold.ncrId] : []))
    for (const row of await client.nonconformance.findMany({ where: { id: { in: ids } }, select: { id: true, number: true } })) problems.set(row.id, row)
    if (!sees.plain) return { plain: [], more: false }
    const rows = await client.workOrderHold.findMany({
      where: { status: 'ACTIVE', workOrder: { is: workOrderWhere(actorOf(context), WORKORDERS_VIEW) }, ...(query.siteId ? { siteId: query.siteId } : {}) },
      orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
      take: SHOWN + 1,
      select: { id: true, companyId: true, siteId: true, workOrder: { select: { id: true, number: true, party: { select: { legalName: true, tradeName: true } } } } },
    })
    const views = new Map((await listWorkOrderHoldsIn(client, rows.slice(0, SHOWN).map((row) => row.id))).map((view) => [view.id, view]))
    return { plain: rows.slice(0, SHOWN).flatMap((row) => (views.has(row.id) ? [{ row, view: views.get(row.id)! }] : [])), more: rows.length > SHOWN }
  })
  const holds = [
    ...quality.holds.map((hold) => ({
      id: hold.id,
      version: hold.version,
      kind: 'QUALITY' as const,
      siteId: hold.siteId,
      what: hold.subjects.map((subject) => subject.label).filter(Boolean).slice(0, 3).join(', ') || hold.subjectWords,
      goods: hold.subjectWords,
      workOrder: null,
      customer: null,
      reasonCode: hold.reasonCode,
      reason: hold.reason,
      words: hold.reasonNote ?? hold.note,
      since: hold.placedAt,
      owner: hold.owner?.name ?? null,
      problem: hold.ncrId ? (problems.get(hold.ncrId) ?? null) : null,
      mayLetGo: mayAt(context, hold)(QUALITY_HOLDS_RELEASE),
    })),
    ...plain.map(({ row, view }) => ({
      id: row.id,
      version: view.version,
      kind: view.kind === 'BRAND' ? ('CUSTOMER' as const) : ('PLAIN' as const),
      siteId: row.siteId,
      what: row.workOrder.number,
      goods: null,
      workOrder: { id: row.workOrder.id, number: row.workOrder.number },
      customer: row.workOrder.party ? (row.workOrder.party.tradeName ?? row.workOrder.party.legalName) : null,
      reasonCode: view.reasonCode,
      reason: view.reason,
      words: view.note,
      since: view.placedAt,
      owner: view.placedBy?.name ?? null,
      problem: null,
      mayLetGo: mayAt(context, row)(WORKORDERS_HOLD),
    })),
  ].sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id))
  return { holds, more: more || quality.truncated, sees, at: toUtcIso(new Date()) }
}
