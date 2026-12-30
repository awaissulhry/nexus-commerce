import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { saidAloneWords } from '@nexus/factory-domain/insights/words'
import { can } from '@nexus/factory-domain/core/permissions'
import { actorOf } from '../../../core/context'
import { peopleNames } from '../../../platform/approvals/store'
import { officeOf } from '../../people/employees/access'
import type { Source } from './common'

/**
 * One person said yes to their own asks while nobody else in the company could (platform/approvals/alone). A second person who reads the history
 * finds one line here, once: opening the list answers it (platform/admin/alone lookedAtAlone). Who said them never sees it: where each of two people
 * is alone for things of their own, each reads of the other's, and the look of the one leaves their own for the other.
 */
export const saidAlone: Source = async ({ caller }) => {
  const context = officeOf(caller)
  const rows = await caller.withClient(async (db) => {
    const waiting = await db.$queryRaw<{ id: string; name: string; at: Date; by: string }[]>`
      SELECT DISTINCT ON (c."id") c."id"::text AS "id", c."legalName" AS "name", (e.value #>> '{}')::timestamptz AS "at", e.key AS "by"
        FROM "Company" c, jsonb_each("factory_alone_untold"(c."tenantId", c."id", ${context.actorId}::uuid)) e
       WHERE c."aloneSaidAt" IS NOT NULL ORDER BY c."id", (e.value #>> '{}')::timestamptz DESC`
    const mine = waiting.filter((row) => can(actorOf(context), 'audit.read', { companyId: row.id }))
    const names = await peopleNames(db, mine.map((row) => row.by))
    return mine.map((row) => ({ ...row, who: names.get(row.by) ?? null }))
  })
  const candidates: AttentionCandidate[] = rows.map((row) => ({
    kind: 'SAID_ALONE' as const,
    state: 'OPEN',
    severity: 'MEDIUM' as const,
    record: { type: 'Company', id: row.id, label: row.name },
    scope: { companyId: row.id, siteId: null, partyId: null },
    ...saidAloneWords({ name: row.who ?? '-', company: row.name }),
    due: null,
    since: row.at,
    condition: ['OPEN'],
  }))
  return { kind: 'SAID_ALONE', candidates, complete: true }
}
