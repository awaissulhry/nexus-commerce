import type { FactoryClient } from '@nexus/factory-db'
import { CERTIFICATE_CHECK, checkWaitsWords, HOLDING_STATUSES } from '@nexus/factory-domain/compliance/type-changes/rules'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import type { CommandTx } from '../../../core/command'

export interface CertificateWait {
  readonly revisionId: string
  readonly certificateId: string
  readonly certificateNumber: string
  readonly status: string
  readonly since: Date
  readonly said: { readonly en: string; readonly it: string }
}

/**
 * What these versions change of their certificates and nobody checked yet (or the notified body refused): the class label of their pieces is refused until
 * the answer is there (./reviews classLabelHoldFor), so no such piece can be released. Read by whatever speaks of these pieces: the start of the work, the
 * product's papers, Today, the order. In the scope of who asks; it names no customer.
 */
export async function certificateWaits(db: FactoryClient | CommandTx, revisionIds: readonly (string | null)[]): Promise<CertificateWait[]> {
  const ids = [...new Set(revisionIds.filter((id): id is string => id !== null))]
  if (ids.length === 0) return []
  const reviews = await db.typeChangeReview.findMany({
    where: { revisionId: { in: ids }, status: { in: [...HOLDING_STATUSES] }, certificate: { status: { in: ['VALID', 'SUSPENDED'] } } },
    select: { status: true, createdAt: true, certificate: { select: { id: true, number: true } }, revision: { select: { id: true, revision: true, style: { select: { name: true } } } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return reviews.map(({ status, createdAt, certificate, revision }) => ({
    revisionId: revision.id,
    certificateId: certificate.id,
    certificateNumber: certificate.number,
    status,
    since: createdAt,
    said: checkWaitsWords({ product: revision.style.name, revision: revision.revision, certificateNumber: certificate.number, status }),
  }))
}

/** The same BEFORE work of them starts: a person who starts them all the same writes why. A warning, never the stop: that stays the label and the release of the finished piece. */
export const certificateProblems = async (db: FactoryClient | CommandTx, revisionIds: readonly (string | null)[]): Promise<ExtraProblem[]> =>
  (await certificateWaits(db, revisionIds)).map(({ said }) => ({ code: CERTIFICATE_CHECK, override: CERTIFICATE_CHECK, workOrderNumber: null, words: said.en, said }))
