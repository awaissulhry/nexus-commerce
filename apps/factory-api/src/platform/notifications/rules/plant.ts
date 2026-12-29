import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { events as plantEvents } from '@nexus/factory-domain/plant/events'
import { PLANT_JOBS_WORK, PLANT_REQUESTS_TRIAGE, PLANT_VIEW } from '@nexus/factory-domain/plant/permissions'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'
import { machineListWords } from '../../../modules/plant/said'
import { listWords, readerWords, type ListWords } from '../reader-words'

/**
 * The plant's notices to maintenance (B-W2a-35; QHS-178, QHS-184; design plant.requests "Home › Notifications"), quiet:
 *   maintenance_request.reported   to the people who triage the machine's requests (plant.requests.triage over its company
 *                                  and site): ALERT when it was marked unsafe or the machine stopped, else SYSTEM; never
 *                                  the office reporter themselves. Routing to the technician on shift and escalation are
 *                                  Plant settings (W2b).
 *   maintenance_job.assigned       ASSIGNMENT to the office technician a job was given to (not when they took it
 *                                  themselves); a floor technician sees it on the tablet's My jobs.
 *   maintenance_job.moved          handed back running: SYSTEM "it works again" to the office people who reported the machine, not
 *                                  the technician who handed it back.
 * Each re-checks that the person still reaches Home (home.view: the bell) and may do it now.
 */

const payloadOf = (type: string) => plantEvents.find((event) => event.type === type)!.payload

const TITLE_MAX = 80

/** What a machine has, as it was reported: the symptom that was tapped, else the words somebody typed. */
export const problemWords = (request: { readonly description: string | null; readonly symptom: { readonly labelIt: string; readonly labelEn: string; readonly labelI18n?: unknown } | null }): ListWords =>
  request.symptom ? listWords(request.symptom) : { it: request.description ?? 'un problema', en: request.description ?? 'a problem' }

/** The same, with a description that the app wrote itself ("Locked as unsafe from the office …") in each language too. */
export const reportedWords = async (tx: RuleContext['tx'], request: Parameters<typeof problemWords>[0]): Promise<ListWords> =>
  request.symptom === null && request.description !== null ? machineListWords(tx, request.description) : problemWords(request)

export const PLANT_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'plant.reported',
    events: ['maintenance_request.reported'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf('maintenance_request.reported').parse(raw) as unknown as { requestId: string; machineId: string; assetNumber: string; unsafe: boolean; down: boolean }
      const request = await context.tx.maintenanceRequest.findUnique({ where: { id: payload.requestId }, select: { companyId: true, siteId: true, reportedById: true, onTheWayById: true, description: true, symptom: { select: { labelIt: true, labelEn: true, labelI18n: true } } } })
      if (!request) return []
      const scope = { companyId: request.companyId, siteId: request.siteId }
      const people = await context.people()
      const inWords = await readerWords(context.tx, request.companyId, people)
      const problem = await reportedWords(context.tx, request)
      const drafts: Draft[] = []
      for (const userId of people) {
        // Never the person who reported it, nor the one who answers it already (a call for help they took themselves).
        if (userId === request.reportedById || userId === request.onTheWayById) continue
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, PLANT_REQUESTS_TRIAGE, scope)) continue
        drafts.push({
          userId,
          category: payload.unsafe || payload.down ? 'ALERT' : 'SYSTEM',
          record: { type: 'Machine', id: payload.machineId, label: payload.assetNumber },
          companyId: request.companyId,
          anchor: `request:${payload.requestId}`,
          messageKey: payload.unsafe ? 'notifications.plant.unsafe' : 'notifications.plant.reported',
          params: { title: inWords(userId, problem).slice(0, TITLE_MAX), requestId: payload.requestId, unsafe: payload.unsafe, down: payload.down },
          actorId: request.reportedById,
        })
      }
      return drafts
    },
  },
  {
    name: 'plant.jobAssigned',
    events: ['maintenance_job.assigned'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf('maintenance_job.assigned').parse(raw) as unknown as { jobId: string; number: string; assigneeId: string | null; assignedById: string | null }
      if (payload.assigneeId === null) return []
      const job = await context.tx.maintenanceJob.findUnique({ where: { id: payload.jobId }, select: { companyId: true, siteId: true, assigneeId: true, problem: true, status: true } })
      // Given to someone else meanwhile, or done: nothing to tell.
      if (!job || job.assigneeId !== payload.assigneeId || job.status === 'CLOSED' || job.status === 'CANCELLED') return []
      const reader = await context.reader(payload.assigneeId)
      if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, PLANT_JOBS_WORK, { companyId: job.companyId, siteId: job.siteId })) return []
      const inWords = await readerWords(context.tx, job.companyId, [payload.assigneeId])
      const problem = await machineListWords(context.tx, job.problem)
      return [
        {
          userId: payload.assigneeId,
          category: 'ASSIGNMENT',
          record: { type: 'MaintenanceJob', id: payload.jobId, label: payload.number },
          companyId: job.companyId,
          anchor: `job:${payload.jobId}`,
          messageKey: 'notifications.assigned.job',
          params: { actorId: payload.assignedById, title: inWords(payload.assigneeId, problem).slice(0, TITLE_MAX), jobId: payload.jobId },
          actorId: payload.assignedById,
        },
      ]
    },
  },
  {
    name: 'plant.worksAgain',
    events: ['maintenance_job.moved'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf('maintenance_job.moved').parse(raw) as unknown as { jobId: string; machineId: string; move: string; machineAfter: string | null }
      if (payload.move !== 'handBack' || payload.machineAfter !== 'RUNNING') return []
      const job = await context.tx.maintenanceJob.findUnique({
        where: { id: payload.jobId },
        select: { companyId: true, siteId: true, status: true, problem: true, handedBackById: true, machine: { select: { assetNumber: true } }, requests: { select: { reportedById: true, merged: { select: { reportedById: true } } } } },
      })
      // Opened again meanwhile: nothing to tell.
      if (!job || (job.status !== 'HANDED_BACK' && job.status !== 'CLOSED')) return []
      const reporters = new Set(job.requests.flatMap((request) => [request.reportedById, ...request.merged.map((one) => one.reportedById)]).filter((id): id is string => id !== null && id !== job.handedBackById))
      const inWords = await readerWords(context.tx, job.companyId, [...reporters])
      const problem = await machineListWords(context.tx, job.problem)
      const drafts: Draft[] = []
      for (const userId of reporters) {
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, PLANT_VIEW, { companyId: job.companyId, siteId: job.siteId })) continue
        drafts.push({
          userId,
          category: 'SYSTEM',
          record: { type: 'Machine', id: payload.machineId, label: job.machine.assetNumber },
          companyId: job.companyId,
          anchor: `job:${payload.jobId}`,
          messageKey: 'notifications.plant.worksAgain',
          params: { title: inWords(userId, problem).slice(0, TITLE_MAX), jobId: payload.jobId },
          actorId: job.handedBackById,
        })
      }
      return drafts
    },
  },
])
