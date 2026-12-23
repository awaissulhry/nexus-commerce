import { THREADS_POST } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { outsideAsksWords } from '@nexus/factory-domain/insights/words'
import { answersOutside, isOutsideAskRecord } from '@nexus/factory-domain/threads/chat/account'
import { recordLabelOf } from '../../../platform/threads/labels'
import { waitingRowsOf } from '../../../platform/threads/waiting-list'
import { officeContextOf } from '../viewer'
import { capped, SOURCE_LIMIT, type Source } from './common'

/**
 * Somebody outside who is no customer wrote and waits for our answer: the accountant on the accounting page, a supplier or a workshop on its own
 * page, on an order or on a job (platform/threads/waiting-list.ts: the one rule of what waits, and who may read it). One row for each
 * conversation, for who answers there; gone with our answer, or when the conversation is marked done. Oldest first; never the words of it.
 */
export const outsideAsks: Source = async ({ caller, viewer }) => {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const sides = [await waitingRowsOf(db, context, { side: 'ADVISER' }), await waitingRowsOf(db, context, { side: 'SUPPLIER' })]
    const found = sides.flatMap((side) => side.rows).filter((row) => isOutsideAskRecord(row.recordType)).sort((a, b) => a.at.getTime() - b.at.getTime())
    const { rows, complete } = capped(found, SOURCE_LIMIT)
    const parties = new Map((rows.length === 0 ? [] : await db.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, roles: true, legalName: true, tradeName: true } })).map((party) => [party.id, party]))
    const candidates: AttentionCandidate[] = []
    for (const row of rows) {
      const party = parties.get(row.partyId)
      const right = party ? answersOutside(row.recordType, party.roles) : null
      // Who only reads cannot answer: no row.
      if (!party || !right || !can(viewer.actor, THREADS_POST, row)) continue
      const name = party.tradeName ?? party.legalName
      const label = row.recordType === 'Party' ? name : ((await recordLabelOf(db, row.recordType, row.recordId)) ?? name)
      candidates.push({
        kind: 'OUTSIDE_ASKS',
        state: row.recordType === 'Party' ? 'OWN' : 'RECORD',
        severity: 'MEDIUM',
        record: { type: row.recordType, id: row.recordId, label },
        scope: { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId },
        ...outsideAsksWords({ name, number: row.recordType === 'Party' ? null : label }),
        due: null,
        since: row.at,
        act: [right],
      })
    }
    return { kind: 'OUTSIDE_ASKS', candidates, complete: complete && sides.every((side) => side.complete) }
  })
}
