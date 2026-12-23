import type { Prisma } from '@nexus/factory-db'
import { SUGGESTED_KEEP_MONTHS } from '@nexus/factory-domain/privacy/retention/retention'
import type { RetentionType, SweepScope } from './type'

/**
 * The proof of an answer (GDPR art. 5(1)(e)): beside the name a person signed with, an answer keeps the hashed client address and the browser.
 * They prove who answered, for as long as the paper the answer decided is kept; after that they go, and the name and the answer stay with it.
 *
 *   ApprovalRequest   an approval's answer that stands (answerIpHash, answerUserAgent), counted from the answer
 *   LinkEvidence      what was done with a link: opened, accepted, signed for (ipHash, userAgent), counted from that moment. Append-only: the
 *                     database empties the two columns through its one door, and only inside an APPLY sweep of a switched-on rule
 *
 * An answer that waited some seconds in the portal (ApprovalAnswerHold) needs no rule: it keeps nothing after its end.
 *
 * GATE-PRIVACY: the period is a suggestion (SUGGESTED_KEEP_MONTHS: c.c. art. 2220, ten years, as the papers themselves) until the privacy
 * consultant confirms it, and until then no rule is shorter (LEAST_KEEP_MONTHS; the database too); a rule only reports until a person switches it on.
 */

/** The company of a scope, where every row has one. */
const companyOf = (scope: SweepScope): { companyId?: string | { notIn: string[] } } =>
  scope.companyId !== null ? { companyId: scope.companyId } : scope.exceptCompanies.length > 0 ? { companyId: { notIn: [...scope.exceptCompanies] } } : {}

const approvalAnswers: RetentionType = {
  recordType: 'ApprovalRequest',
  companyScoped: true,
  actions: ['ANONYMISE'],
  countsFrom: `the time the customer or supplier answered (an open, withdrawn or expired request holds no answer; suggested period ${SUGGESTED_KEEP_MONTHS.ApprovalRequest} months, as the papers it decides, until the privacy consultant confirms)`,
  does: { ANONYMISE: 'Empties the hashed address and the browser of an answer; who signed it, when, and what they answered stay with the record it decided.' },
  holdsAll: null,
  async due(db, scope, cut, _now, take) {
    const where: Prisma.ApprovalRequestWhereInput = { ...companyOf(scope), answeredAt: { lt: cut.instant }, OR: [{ answerIpHash: { not: null } }, { answerUserAgent: { not: null } }] }
    const [total, rows] = await Promise.all([db.approvalRequest.count({ where }), db.approvalRequest.findMany({ where, select: { id: true }, orderBy: [{ answeredAt: 'asc' }, { id: 'asc' }], take })])
    return { total, ids: rows.map((row) => row.id) }
  },
  async apply(tx, action, ids) {
    if (action !== 'ANONYMISE' || ids.length === 0) return { applied: 0, held: null }
    // Only the two columns (no updatedAt, no version: the database compares everything else with what was there).
    const applied = await tx.$executeRaw`UPDATE "ApprovalRequest" SET "answerIpHash" = NULL, "answerUserAgent" = NULL
      WHERE id = ANY(${[...ids]}::uuid[]) AND ("answerIpHash" IS NOT NULL OR "answerUserAgent" IS NOT NULL)`
    return { applied, held: null }
  },
}

const linkProof: RetentionType = {
  recordType: 'LinkEvidence',
  companyScoped: true,
  actions: ['ANONYMISE'],
  countsFrom: `the time the link was opened or used (suggested period ${SUGGESTED_KEEP_MONTHS.LinkEvidence} months, as the papers the links are for, until the privacy consultant confirms)`,
  does: { ANONYMISE: 'Empties the hashed address and the browser of what was done with a link; what was done, when, and the name typed stay.' },
  holdsAll: null,
  async due(db, scope, cut, _now, take) {
    const where: Prisma.LinkEvidenceWhereInput = { link: companyOf(scope), at: { lt: cut.instant }, OR: [{ ipHash: { not: null } }, { userAgent: { not: null } }] }
    const [total, rows] = await Promise.all([db.linkEvidence.count({ where }), db.linkEvidence.findMany({ where, select: { id: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }], take })])
    return { total, ids: rows.map((row) => row.id) }
  },
  async apply(tx, action, ids) {
    if (action !== 'ANONYMISE' || ids.length === 0) return { applied: 0, held: null }
    const [door] = await tx.$queryRaw<{ emptied: number }[]>`SELECT "factory_link_proof_emptied"(${[...ids]}::uuid[]) AS emptied`
    return { applied: door?.emptied ?? 0, held: null }
  },
}

export const ANSWER_TYPES: readonly RetentionType[] = [approvalAnswers, linkProof]
