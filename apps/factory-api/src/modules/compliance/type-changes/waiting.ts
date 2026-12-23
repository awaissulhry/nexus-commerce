import type { FactoryClient } from '@nexus/factory-db'
import { CERTIFICATE_CHECK, checkWaitsWords, HOLDING_STATUSES } from '@nexus/factory-domain/compliance/type-changes/rules'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import type { CommandTx } from '../../../core/command'

/**
 * What a version of a product changes of its certificate and nobody checked yet (or the notified body refused), said BEFORE work of it starts:
 * the class label of these pieces will be refused (./reviews classLabelHoldFor), so a person who starts them all the same writes why. A
 * warning, never the stop: that stays the label and the release of the finished piece.
 */
export async function certificateProblems(db: FactoryClient | CommandTx, revisionIds: readonly (string | null)[]): Promise<ExtraProblem[]> {
  const ids = [...new Set(revisionIds.filter((id): id is string => id !== null))]
  if (ids.length === 0) return []
  const reviews = await db.typeChangeReview.findMany({
    where: { revisionId: { in: ids }, status: { in: [...HOLDING_STATUSES] }, certificate: { status: { in: ['VALID', 'SUSPENDED'] } } },
    select: { status: true, certificate: { select: { number: true } }, revision: { select: { revision: true, style: { select: { name: true } } } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return reviews.map((review) => {
    const said = checkWaitsWords({ product: review.revision.style.name, revision: review.revision.revision, certificateNumber: review.certificate.number, status: review.status })
    return { code: CERTIFICATE_CHECK, override: CERTIFICATE_CHECK, workOrderNumber: null, words: said.en, said }
  })
}
