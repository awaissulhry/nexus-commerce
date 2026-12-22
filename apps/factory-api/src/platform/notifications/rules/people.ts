import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { events as peopleEvents } from '@nexus/factory-domain/people/events'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { workerGatesFor } from '../../../modules/people/privacy/worker-gate'
import { openWorkOfWorkers } from '../../../modules/production/terminal/timing'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'

/**
 * Somebody left with baskets on their name: the leaders of the team they were in last hear it in one line, so nobody looks for the work
 * (`leaver.ended` DONE → SYSTEM to the office account of each leader who still leads it). Quiet: only when there are such baskets.
 *
 * Who works on what is said only where the site may show it (people/privacy worker-gate): with the switch off nothing is counted and
 * nothing is told. A leader without an office account has no bell; they see the baskets on the tablet as every day.
 */

const payloadOf = (type: string) => peopleEvents.find((event) => event.type === type)!.payload

export const PEOPLE_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'people.freeBaskets',
    events: ['leaver.ended'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf('leaver.ended').parse(raw) as unknown as { caseId: string; employeeId: string; outcome: string }
      if (payload.outcome !== 'DONE') return []
      const { tx } = context
      const person = await tx.employee.findUnique({ where: { id: payload.employeeId }, select: { firstName: true, lastName: true, status: true, companyId: true, siteId: true } })
      // Came back meanwhile: the baskets are theirs again.
      if (!person || person.status !== 'LEFT') return []
      const membership = await tx.teamMember.findFirst({ where: { employeeId: payload.employeeId }, orderBy: [{ since: 'desc' }, { id: 'desc' }], select: { teamId: true, team: { select: { name: true } } } })
      if (!membership) return []
      const leaders = await tx.teamMember.findMany({ where: { teamId: membership.teamId, isLead: true, until: null, employeeId: { not: payload.employeeId }, employee: { userId: { not: null } } }, select: { employee: { select: { userId: true } } } })
      if (leaders.length === 0) return []
      const workers = await tx.worker.findMany({ where: { employeeId: payload.employeeId }, select: { id: true, siteId: true } })
      const gates = await workerGatesFor(tx, workers.map((worker) => worker.siteId))
      const baskets = new Set<string>()
      for (const worker of workers) {
        if (!gates.at(worker.siteId).open) continue
        for (const row of (await openWorkOfWorkers(tx, worker.siteId, [worker.id], context.now)).get(worker.id) ?? []) if (row.bundleId) baskets.add(row.bundleId)
      }
      if (baskets.size === 0) return []
      const drafts: Draft[] = []
      for (const userId of new Set(leaders.flatMap((leader) => (leader.employee.userId ? [leader.employee.userId] : [])))) {
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, WORKORDERS_VIEW, { companyId: person.companyId, siteId: person.siteId })) continue
        drafts.push({
          userId,
          category: 'SYSTEM',
          record: { type: 'Team', id: membership.teamId, label: membership.team.name },
          companyId: person.companyId,
          anchor: `leaver:${payload.caseId}`,
          messageKey: 'notifications.people.freeBaskets',
          params: { title: `${person.firstName} ${person.lastName}`.trim(), count: baskets.size },
          actorId: null,
        })
      }
      return drafts
    },
  },
])
