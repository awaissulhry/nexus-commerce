import type { FactoryClient } from '@nexus/factory-db'
import { CERTIFICATE_CHECK, checkWaitsWords, HOLDING_STATUSES } from '@nexus/factory-domain/compliance/type-changes/rules'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'
import { certificatesOfCells, madeToMeasureOf } from '../certificates/of-cell'
import { certificatesTouched } from './detect'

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
  return reviews.map(({ status, createdAt, certificate, revision }) => waitOf(certificate, { id: revision.id, revision: revision.revision, product: revision.style.name }, status, createdAt))
}

function waitOf(certificate: { readonly id: string; readonly number: string }, version: { readonly id: string; readonly revision: number; readonly product: string }, status: string, since: Date): CertificateWait {
  const waits = { product: version.product, revision: version.revision, status }
  return {
    revisionId: version.id,
    certificateId: certificate.id,
    certificateNumber: certificate.number,
    status,
    since,
    refused: status === 'REFUSED',
    said: checkWaitsWords({ ...waits, certificateNumber: certificate.number }),
    saidPlain: checkWaitsWords({ ...waits, certificateNumber: null }),
  }
}

/**
 * The questions that versions which are still a draft would open when they are put into use (./detect.ts, inside that release): the press that starts the work
 * may put them into use itself, so whoever presses reads them before.
 */
async function certificateWaitsToCome(db: FactoryClient | CommandTx, revisionIds: readonly (string | null)[]): Promise<CertificateWait[]> {
  const ids = [...new Set(revisionIds.filter((id): id is string => id !== null))]
  const drafts = ids.length === 0 ? [] : await db.styleRevision.findMany({ where: { id: { in: ids }, status: 'DRAFT' }, select: { id: true, revision: true, createdAt: true, styleId: true, style: { select: { name: true } } }, orderBy: { id: 'asc' } })
  const found: CertificateWait[] = []
  for (const draft of drafts) {
    const inUse = await db.styleRevision.findFirst({ where: { styleId: draft.styleId, status: 'RELEASED' }, select: { id: true } })
    const touched = await certificatesTouched(db, { styleId: draft.styleId, revisionId: draft.id, previousRevisionId: inUse?.id ?? null })
    found.push(...touched.map(({ certificate }) => waitOf(certificate, { id: draft.id, revision: draft.revision, product: draft.style.name }, 'OPEN', draft.createdAt)))
  }
  return found
}

/**
 * The same of these sizes of work orders: only the certificates that cover one of them today. A version has a question at each certificate of its style
 * (one for black, one for red, one of another customer): an order hears only of its own. `beforeStart`: of a version
 * that is still a draft also what it would ask once it is put into use.
 */
export async function certificateWaitsOfCells(db: FactoryClient | CommandTx, workOrderSizeIds: readonly string[], day: BusinessDate, options: { readonly beforeStart?: boolean } = {}): Promise<CertificateWait[]> {
  const ids = [...new Set(workOrderSizeIds)]
  if (ids.length === 0) return []
  const cells = await db.workOrderSize.findMany({ where: { id: { in: ids } }, select: { id: true, colourwayId: true, size: true, measurementProfileId: true, workOrder: { select: { kind: true, styleId: true, styleRevisionId: true } } } })
  const versionOf = (cell: (typeof cells)[number]) => cell.workOrder.styleRevisionId
  const waits = [...(await certificateWaits(db, cells.map(versionOf))), ...(options.beforeStart ? await certificateWaitsToCome(db, cells.map(versionOf)) : [])]
  if (waits.length === 0) return []
  const asked = cells.filter((cell) => waits.some((wait) => wait.revisionId === versionOf(cell)))
  const answers = await certificatesOfCells(db, new Map(asked.map((cell) => [cell.id, { styleId: cell.workOrder.styleId, colourwayId: cell.colourwayId, size: cell.size, madeToMeasure: madeToMeasureOf(cell.workOrder, cell), measurementProfileId: cell.measurementProfileId }])), day)
  const covering = new Set(asked.flatMap((cell) => { const answer = answers.get(cell.id); return answer?.outcome === 'covered' && answer.certificate ? [`${versionOf(cell)}|${answer.certificate.id}`] : [] }))
  return waits.filter((wait) => covering.has(`${wait.revisionId}|${wait.certificateId}`))
}

/** The same BEFORE work of them starts: a person who starts them all the same writes why. A warning, never the stop: that stays the label and the release of the finished piece. */
export const certificateProblems = async (db: FactoryClient | CommandTx, made: { readonly sizeIds: readonly string[]; /** May this person read certificates? Else the words name no number. */ readonly numbers: boolean }, day: BusinessDate): Promise<ExtraProblem[]> =>
  (await certificateWaitsOfCells(db, made.sizeIds, day, { beforeStart: true })).map((wait) => {
    const said = made.numbers ? wait.said : wait.saidPlain
    // The way to the check, for who may open the certificate.
    return { code: CERTIFICATE_CHECK, override: CERTIFICATE_CHECK, workOrderNumber: null, words: said.en, said, ...(made.numbers ? { params: { certificateId: wait.certificateId } } : {}) }
  })
