import type { Prisma } from '@nexus/factory-db'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { SUGGESTED_KEEP_MONTHS } from '@nexus/factory-domain/privacy/retention/retention'
import type { RetentionType } from './type'

/**
 * The health in a call for a person who is hurt (GDPR arts. 5(1)(e), 9): who called, the free words, the answer's words, its photos and voice
 * notes. A closed call keeps them as long as the rule says, then they go for good (HelpCall.healthErasedAt; the database erases only a
 * closed call of this kind, all at once, once). The call stays: when, where, who came, and the report that was made of it, which has its own
 * term. An open call is never due. Its files are deleted in the same step; the hourly purge
 * (../../requests/purge.ts) takes them out of the store.
 */
const CLOSED = ['SOLVED', 'CANCELLED'] as const

const dueWhere = (scope: Parameters<RetentionType['due']>[1], before: Date): Prisma.HelpCallWhereInput => ({
  AND: [{ station: scope.companyId !== null ? { companyId: scope.companyId } : scope.exceptCompanies.length > 0 ? { companyId: { notIn: [...scope.exceptCompanies] } } : {} }, { type: { code: SAFETY_CODE }, healthErasedAt: null, status: { in: [...CLOSED] }, OR: [{ solvedAt: { lt: before } }, { solvedAt: null, cancelledAt: { lt: before } }] }],
})

const hurtCalls: RetentionType = {
  recordType: 'HelpCall',
  companyScoped: true,
  actions: ['ANONYMISE'],
  countsFrom: `the time a call for a hurt person was closed (an open call and every other kind of call is never due; suggested period ${SUGGESTED_KEEP_MONTHS.HelpCall} months, as the accident records, unverified)`,
  does: { ANONYMISE: 'Erases the health in a closed call for a hurt person — who called, the words, the photos and voice notes — for good; when and where it was, who came and the report made of it stay.' },
  holdsAll: null,
  async due(db, scope, cut, _now, take) {
    const where = dueWhere(scope, cut.instant)
    const [total, rows] = await Promise.all([db.helpCall.count({ where }), db.helpCall.findMany({ where, select: { id: true }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take })])
    return { total, ids: rows.map((row) => row.id) }
  },
  async apply(tx, action, ids, now) {
    if (action !== 'ANONYMISE' || ids.length === 0) return { applied: 0, held: null }
    const { count } = await tx.helpCall.updateMany({
      where: { id: { in: [...ids] }, type: { code: SAFETY_CODE }, healthErasedAt: null, status: { in: [...CLOSED] } },
      data: { workerId: null, employeeId: null, note: null, resolutionNote: null, healthErasedAt: now, version: { increment: 1 }, updatedAt: now },
    })
    await tx.storedFile.updateMany({ where: { recordType: 'HelpCall', recordId: { in: [...ids] }, status: { not: 'DELETED' }, legalHold: false, OR: [{ retainUntil: null }, { retainUntil: { lte: now } }] }, data: { status: 'DELETED', deletedAt: now } })
    return { applied: count, held: null }
  },
}

export const HURT_CALL_TYPES: readonly RetentionType[] = [hurtCalls]
