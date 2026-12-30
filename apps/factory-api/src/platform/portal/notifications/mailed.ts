import type { FactoryClient } from '@nexus/factory-db'
import { frequencyOf } from '@nexus/factory-domain/portal/notifications/topics'
import { KIND_RULES, type PartnerTaskKind } from '@nexus/factory-domain/portal/tasks/kinds'
import { isTaskFor } from '@nexus/factory-domain/portal/tasks/rules'
import type { CommandTx } from '../../../core/command'
import { partyReaders } from '../tasks/people'
import { preferencesOf } from './settings'

/**
 * The addresses the notice mail of a request goes to at once (./fan-out.ts `partner_task.opened`: the party's portal people the request
 * is for, its topic as it happens), lower case: the link's mail of a quiet ask leaves them out, so nobody gets two mails of one ask.
 */
export async function noticeMailedTo(client: FactoryClient | CommandTx, tenantId: string, task: { readonly kind: PartnerTaskKind; readonly companyId: string; readonly partyId: string }, now: Date): Promise<ReadonlySet<string>> {
  const mailed = new Set<string>()
  for (const reader of await partyReaders(client, tenantId, task.partyId, task.companyId, now)) {
    if (isTaskFor(reader.actor, task) && frequencyOf(KIND_RULES[task.kind].topic, await preferencesOf(client, reader.personId), reader.guest) === 'INSTANT') mailed.add(reader.email.trim().toLowerCase())
  }
  return mailed
}
