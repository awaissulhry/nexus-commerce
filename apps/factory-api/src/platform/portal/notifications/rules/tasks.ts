import type { Prisma } from '@nexus/factory-db'
import { events as portalEvents } from '@nexus/factory-domain/portal/events'
import { isTaskFor } from '@nexus/factory-domain/portal/tasks/rules'
import { taskById } from '../../tasks/store'
// th3b follow-up 5 (threads plan §0.5): the customer's own numbers in the task's news, never the office's series.
// owr-s3-21: in both languages.
import { partnerTaskLabelsOf } from '../../tasks/partner-label'
import type { PartnerDraft, PartnerRule } from './types'

/**
 * The one task list's news (B-W2b-167; design portal.frame "The same task list feeds Home, the rail badges and the reminder
 * e-mails"):
 *   partner_task.opened     ASSIGNMENT "<Company> asks you: <the request>" to the people the request is for (its kind's
 *                           verb: their role and capabilities), e-mailed by the kind's topic (confirm an order: ORDERS…)
 *   partner_task.reminded   ASSIGNMENT "Reminder: <the request> (by 5 Nov)", e-mailed by the REMINDERS setting
 * Only while the request is still OPEN when the fan-out runs. th3b follow-up 5 (§0.5): the record as the partner reads it
 * (../../tasks/partner-label.ts: a customer's own numbers), never the office's label the task keeps.
 *
 * owr-s3-21: a label whose words differ by language (an approval's "Revised order · #12 · revision 2" / "Ordine modificato · #12 ·
 * revisione 2") goes in BOTH languages (`params.label`): the sentence, the bell's record and the mails read the reader's
 * (factory-domain portal/notifications/messages noticeLabelOf). The notification's own `recordLabel` keeps one text (the English).
 */

const payloadOf = (type: string) => portalEvents.find((event) => event.type === type)!.payload

async function draftsOf(context: Parameters<PartnerRule['drafts']>[0], taskId: string, messageKey: 'portal.task.opened' | 'portal.task.reminded'): Promise<PartnerDraft[]> {
  const task = await taskById(context.tx, taskId)
  if (!task || task.status !== 'OPEN') return []
  const label = (await partnerTaskLabelsOf(context.tx, task.partyId, [task])).get(task.id)?.words ?? null // th3b follow-up 5
  const params: Record<string, Prisma.InputJsonValue | null> = { kind: task.kind, taskId: task.id, dueAt: task.dueAt ? task.dueAt.toISOString() : null }
  if (label && label.it !== label.en) params.label = { it: label.it, en: label.en } // owr-s3-21
  return [
    {
      partyId: task.partyId,
      companyId: task.companyId,
      record: { type: task.recordType, id: task.recordId, label: label?.en ?? task.recordLabel },
      messageKey,
      params,
      anchor: `task:${task.id}`,
      forReader: (reader) => isTaskFor(reader.actor, task),
    },
  ]
}

export const TASK_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalTasks.opened',
    events: ['partner_task.opened'],
    async drafts(context, raw) {
      const payload = payloadOf('partner_task.opened').parse(raw) as { taskId: string }
      return draftsOf(context, payload.taskId, 'portal.task.opened')
    },
  },
  {
    name: 'portalTasks.reminded',
    events: ['partner_task.reminded'],
    async drafts(context, raw) {
      const payload = payloadOf('partner_task.reminded').parse(raw) as { taskId: string }
      return draftsOf(context, payload.taskId, 'portal.task.reminded')
    },
  },
])
