import { certificateGate, garmentRequest, type CertifiedGarment } from '@nexus/factory-domain/compliance/cert-gate/gate'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { answerOf, gateRequestFor, measuresFor, type GateAnswer } from './gate'

/**
 * Does a certificate cover this garment? The ONE question of every step that has a garment of a work order in its hands: the print, the release of
 * the work order, the garment label, the final check, the shipment. Nobody asks the gate with a size on their own.
 *
 *   in a size          the certificate covers that size (and the colour, on the day)
 *   made to measure    the certificate has to ALLOW made to measure; its size says only where the pattern starts and is never asked. A product with
 *                      sizes whose garment names a record of measures: also those measures — the revision it was cut to — inside the body measures
 *                      of the covered sizes, as far as they were taken: a body that is known to be outside stops. No record named (the measures
 *                      are in the order's files), a measure nobody took, or a product without sizes: nothing to compare
 *
 * `db` has to be able to read measures: on the floor that is the tenant's system view (its own role may not see a person's body).
 */
export interface CoveredCell {
  readonly styleId: string
  readonly colourwayId: string
  readonly size: string
  /** `madeToMeasureOf` of its work order. */
  readonly madeToMeasure: boolean
  /** The revision of the measures it was cut to. */
  readonly measurementProfileId: string | null
}

type Reader = FactoryClient | CommandTx

/** A garment is made to one person's measures: its work order says so, or it names a record of measures, or it has no size but "to measure". */
export const madeToMeasureOf = (workOrder: { readonly kind: string }, cell: { readonly size: string; readonly measurementProfileId: string | null }): boolean =>
  workOrder.kind === 'MADE_TO_MEASURE' || cell.measurementProfileId !== null || cell.size === TO_MEASURE_SIZE

/** The answers of many cells, by the caller's own keys: the coverages are read once for each product. */
export async function certificatesOfCells(db: Reader, cells: ReadonlyMap<string, CoveredCell>, day: BusinessDate): Promise<Map<string, GateAnswer>> {
  const answers = new Map<string, GateAnswer>()
  for (const styleId of new Set([...cells.values()].map((cell) => cell.styleId))) {
    const own = [...cells].filter(([, cell]) => cell.styleId === styleId)
    const first = own[0]![1]
    const { request } = await gateRequestFor(db, { styleId, colourwayId: first.colourwayId, size: first.size }, day)
    const records = request.style.sizes.length === 0 ? [] : own.flatMap(([, cell]) => (cell.madeToMeasure && cell.measurementProfileId ? [cell.measurementProfileId] : []))
    const measures = await measuresFor(db, styleId, records)
    for (const [key, cell] of own) {
      const garment: CertifiedGarment = { colourwayId: cell.colourwayId, size: cell.size, madeToMeasure: cell.madeToMeasure, measures: (cell.measurementProfileId && measures.get(cell.measurementProfileId)) || null }
      const question = { styleId, colourwayId: cell.colourwayId, ...(cell.madeToMeasure ? { measurementProfileId: cell.measurementProfileId ?? undefined } : { size: cell.size }) }
      answers.set(key, answerOf(question, day, certificateGate(garmentRequest(request, garment))))
    }
  }
  return answers
}

export const certificateOfCell = async (db: Reader, cell: CoveredCell, day: BusinessDate): Promise<GateAnswer> => (await certificatesOfCells(db, new Map([['', cell]]), day)).get('')!
