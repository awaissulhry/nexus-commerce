import type { FactoryClient } from '@nexus/factory-db'
import { CERTIFICATE_CHECK, checkWaitsWords, HOLDING_STATUSES } from '@nexus/factory-domain/compliance/type-changes/rules'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'
import { certificatesOfCells, madeToMeasureOf } from '../certificates/of-cell'

export interface CertificateWait {
  readonly revisionId: string
  readonly certificateId: string
  readonly certificateNumber: string
  readonly status: string
  readonly since: Date
  /** The answer was no: nobody is asked any more, a certificate for this version is needed. */
  readonly refused: boolean
  readonly said: Said
  /** The same without the certificate's number, for who may not read certificates. */
  readonly saidPlain: Said
}
interface Said {
  readonly en: string
  readonly it: string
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
  return reviews.map(({ status, createdAt, certificate, revision }) => {
    const waits = { product: revision.style.name, revision: revision.revision, status }
    return {
      revisionId: revision.id,
      certificateId: certificate.id,
      certificateNumber: certificate.number,
      status,
      since: createdAt,
      refused: status === 'REFUSED',
      said: checkWaitsWords({ ...waits, certificateNumber: certificate.number }),
      saidPlain: checkWaitsWords({ ...waits, certificateNumber: null }),
    }
  })
}

/**
 * The same of these sizes of work orders: only the certificates that cover one of them today. A version has a question at each certificate of its style
 * (one for black, one for red, one of another customer): an order hears only of its own. `revisions`: the version a work order is released to, by its id,
 * while its row does not name it yet.
 */
export async function certificateWaitsOfCells(db: FactoryClient | CommandTx, workOrderSizeIds: readonly string[], day: BusinessDate, revisions: ReadonlyMap<string, string | null> = new Map()): Promise<CertificateWait[]> {
  const ids = [...new Set(workOrderSizeIds)]
  if (ids.length === 0) return []
  const cells = await db.workOrderSize.findMany({ where: { id: { in: ids } }, select: { id: true, colourwayId: true, size: true, measurementProfileId: true, workOrder: { select: { id: true, kind: true, styleId: true, styleRevisionId: true } } } })
  const versionOf = (cell: (typeof cells)[number]) => cell.workOrder.styleRevisionId ?? revisions.get(cell.workOrder.id) ?? null
  const waits = await certificateWaits(db, cells.map(versionOf))
  if (waits.length === 0) return []
  const asked = cells.filter((cell) => waits.some((wait) => wait.revisionId === versionOf(cell)))
  const answers = await certificatesOfCells(db, new Map(asked.map((cell) => [cell.id, { styleId: cell.workOrder.styleId, colourwayId: cell.colourwayId, size: cell.size, madeToMeasure: madeToMeasureOf(cell.workOrder, cell), measurementProfileId: cell.measurementProfileId }])), day)
  const covering = new Set(asked.flatMap((cell) => { const answer = answers.get(cell.id); return answer?.outcome === 'covered' && answer.certificate ? [`${versionOf(cell)}|${answer.certificate.id}`] : [] }))
  return waits.filter((wait) => covering.has(`${wait.revisionId}|${wait.certificateId}`))
}

/** The same BEFORE work of them starts: a person who starts them all the same writes why. A warning, never the stop: that stays the label and the release of the finished piece. */
export const certificateProblems = async (db: FactoryClient | CommandTx, made: { readonly sizeIds: readonly string[]; readonly revisions: ReadonlyMap<string, string | null>; /** May this person read certificates? Else the words name no number. */ readonly numbers: boolean }, day: BusinessDate): Promise<ExtraProblem[]> =>
  (await certificateWaitsOfCells(db, made.sizeIds, day, made.revisions)).map((wait) => {
    const said = made.numbers ? wait.said : wait.saidPlain
    return { code: CERTIFICATE_CHECK, override: CERTIFICATE_CHECK, workOrderNumber: null, words: said.en, said }
  })
