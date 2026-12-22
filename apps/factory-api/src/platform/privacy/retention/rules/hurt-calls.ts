import type { Prisma } from '@nexus/factory-db'
import { CALL_ANSWER_KIND, CALL_SEND_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { SUGGESTED_KEEP_MONTHS } from '@nexus/factory-domain/privacy/retention/retention'
import type { CommandTx } from '../../../../core/command'
import { hurtRefusals } from '../../../floor-sync/hurt'
import type { Reader, RetentionType } from './type'

/**
 * The health in a call for a person who is hurt (GDPR arts. 5(1)(e), 9): who called, the free words, the answer's words, its photos and voice
 * notes, and whatever else names the person: the device it came from (a phone is one person's), the work in their hands, where they went, who
 * closed it where that was the caller, the waiting time booked for it. A closed call keeps them as long as the rule says, then they go for good
 * (HelpCall.healthErasedAt; the database erases only a closed call of this kind whose term has passed, all at once, once). The call stays:
 * when, at which station it hung, who came. Never due: an open call; one that an accident's report was made of (kept with the report, as long as the accident
 * papers are kept); one with a file on legal hold or kept until a later day (it is due again when that ends).
 *
 * A refused one that is over (a call that never arrived, a refused answer to one: platform/floor-sync/hurt.ts) goes whole after the same term,
 * whether somebody closed it or not: it is no record of the call, and it cannot be without its device. The earlier calls of an accident are kept as long as the last one's report.
 *
 * Its files are deleted in the same step; the hourly purge (../../requests/purge.ts) takes them out of the store. The history of the call
 * keeps who pressed what, as for every record; it never held the words (production/calls historyWords).
 */
const CLOSED = ['SOLVED', 'CANCELLED'] as const
const DUE = { type: { code: SAFETY_CODE }, healthErasedAt: null, incident: null, status: { in: [...CLOSED] } } satisfies Prisma.HelpCallWhereInput

/** The calls with a file that somebody holds: those wait whole. */
async function heldCalls(db: Reader, now: Date, ids?: readonly string[]): Promise<string[]> {
  const rows = await db.storedFile.findMany({
    where: { recordType: 'HelpCall', ...(ids ? { recordId: { in: [...ids] } } : {}), status: { not: 'DELETED' }, OR: [{ legalHold: true }, { retainUntil: { gt: now } }] },
    distinct: ['recordId'],
    select: { recordId: true },
  })
  return rows.map((row) => row.recordId)
}

const dueWhere = (scope: Parameters<RetentionType['due']>[1], before: Date, held: readonly string[]): Prisma.HelpCallWhereInput => ({
  AND: [
    { station: scope.companyId !== null ? { companyId: scope.companyId } : scope.exceptCompanies.length > 0 ? { companyId: { notIn: [...scope.exceptCompanies] } } : {} },
    DUE,
    { OR: [{ solvedAt: { lt: before } }, { solvedAt: null, cancelledAt: { lt: before } }] },
    held.length > 0 ? { id: { notIn: [...held] } } : {},
  ],
})

/** One call's health, whole. Who closed it goes only where it is the person who called; its waiting stays as paid time, without the call. */
async function erase(tx: CommandTx, id: string, now: Date): Promise<number> {
  const count = await tx.$executeRaw`
    UPDATE "HelpCall" SET
      "seenById" = nullif("seenById", coalesce("workerId", "createdById")), "onTheWayById" = nullif("onTheWayById", coalesce("workerId", "createdById")),
      "solvedById" = nullif("solvedById", coalesce("workerId", "createdById")), "cancelledById" = nullif("cancelledById", coalesce("workerId", "createdById")),
      "workerId" = NULL, "employeeId" = NULL, "createdById" = NULL, "note" = NULL, "resolutionNote" = NULL, "deviceId" = NULL, "clientEventId" = NULL,
      "workOrderId" = NULL, "bundleId" = NULL, "place" = NULL, "healthErasedAt" = ${now}, "version" = "version" + 1, "updatedAt" = ${now}
    WHERE "id" = ${id}::uuid AND "healthErasedAt" IS NULL`
  if (count === 0) return 0
  await tx.offStandardEntry.updateMany({ where: { helpCallId: id }, data: { helpCallId: null, source: 'SYSTEM', version: { increment: 1 }, updatedAt: now } })
  await tx.storedFile.updateMany({ where: { recordType: 'HelpCall', recordId: id, status: { not: 'DELETED' } }, data: { status: 'DELETED', deletedAt: now } })
  return count
}

/** The calls of an accident a report was made of: the person called again, the report names the last call, and all of them stay with it. */
async function reportedCalls(db: Reader): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE kept("id", "tenantId") AS (
      SELECT i."helpCallId", i."tenantId" FROM "Incident" i WHERE i."helpCallId" IS NOT NULL
      UNION
      SELECT c."id", c."tenantId" FROM "HelpCall" c JOIN kept k ON c."tenantId" = k."tenantId" AND c."outcomeRecordType" = 'HelpCall' AND c."outcomeRecordId" = k."id")
    SELECT DISTINCT "id"::text AS "id" FROM kept`
  return rows.map((row) => row.id)
}

/** The refused ones that were over before this day (platform/floor-sync/hurt.ts), whether somebody closed them or not. */
async function refusedDue(db: Reader, scope: Parameters<RetentionType['due']>[1], before: Date): Promise<string[]> {
  const rows = await db.floorRefusedAction.findMany({
    where: {
      ...(scope.companyId !== null ? { companyId: scope.companyId } : scope.exceptCompanies.length > 0 ? { companyId: { notIn: [...scope.exceptCompanies] } } : {}),
      kind: { in: [CALL_SEND_KIND, CALL_ANSWER_KIND] },
      serverTime: { lt: before },
    },
    select: { id: true },
    orderBy: [{ serverTime: 'asc' }, { id: 'asc' }],
  })
  const hurt = await hurtRefusals(db, rows.map((row) => row.id))
  return rows.filter((row) => { const ended = hurt.get(row.id)?.endedAt; return ended !== undefined && ended !== null && ended.getTime() < before.getTime() }).map((row) => row.id)
}

const hurtCalls: RetentionType = {
  recordType: 'HelpCall',
  companyScoped: true,
  actions: ['ANONYMISE'],
  countsFrom: `the time a call for a hurt person was closed (never due: an open call, one an accident report was made of, one with a file on hold, and every other kind of call; suggested period ${SUGGESTED_KEEP_MONTHS.HelpCall} months, as the accident records, unverified)`,
  does: {
    ANONYMISE:
      'Erases the health in a closed call for a hurt person — who called and from which device, the words, the photos and voice notes — for good; when it was, at which station, and who came stay. A refused call or answer of this kind goes whole after the same time. The history keeps what was pressed and when, never the words. The id of who pressed stays in the history: it is hidden from every reader, not erased.',
  },
  holdsAll: null,
  async due(db, scope, cut, now, take) {
    const where = dueWhere(scope, cut.instant, [...(await heldCalls(db, now)), ...(await reportedCalls(db))])
    const [total, rows] = await Promise.all([db.helpCall.count({ where }), db.helpCall.findMany({ where, select: { id: true }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take })])
    const refused = await refusedDue(db, scope, cut.instant)
    return { total: total + refused.length, ids: [...rows.map((row) => row.id), ...refused].slice(0, take) }
  },
  async apply(tx, action, ids, now) {
    if (action !== 'ANONYMISE' || ids.length === 0) return { applied: 0, held: null }
    const held = [...(await heldCalls(tx, now, ids)), ...(await reportedCalls(tx))]
    const rows = await tx.helpCall.findMany({ where: { AND: [{ id: { in: [...ids], notIn: held } }, DUE] }, select: { id: true } })
    let applied = 0
    for (const row of rows) applied += await erase(tx, row.id, now)
    // The rest of them are refused ones: the database takes only those, only after their term (factory_refused_hurt_calls_away).
    const [refused] = await tx.$queryRaw<{ gone: number }[]>`SELECT "factory_refused_hurt_calls_away"(${[...ids]}::uuid[]) AS gone`
    applied += refused?.gone ?? 0
    return { applied, held: null }
  },
}

export const HURT_CALL_TYPES: readonly RetentionType[] = [hurtCalls]
