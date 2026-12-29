import { pointWords } from '@nexus/factory-domain/compliance/cert-gate/points'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { certificatesOfCells } from '../../compliance/certificates/of-cell'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * What the start of a made-to-measure piece says of it before the leather is cut, by whatever door ("Print and start the work", "Make one first",
 * "Make the rest", a work order released by hand). Each is passed by a person; the law's own questions are the certificate's
 * (compliance/certificates/of-cell).
 *
 *   NO_START_SIZE          nobody wrote the size its pattern starts from: the product's own is used, by name
 *   MEASURES_NOT_COMPARED  its certificate covers made to measure, and these measures of the person were not compared with the covered sizes: a tick
 *   NO_MEASURE_COMPARED    not one main measure was compared (the chest, the bust or the waist): nobody can say that this body is one the
 *                          certificate stands for, so somebody says why it is made all the same
 */
export const NO_START_SIZE = 'NO_START_SIZE'
export const MEASURES_NOT_COMPARED = 'MEASURES_NOT_COMPARED'
export const NO_MEASURE_COMPARED = 'NO_MEASURE_COMPARED'

type Reader = FactoryClient | CommandTx
type Unit = { readonly id: string }
const said = (words: Words) => ({ workOrderNumber: null, words: words.en, said: words })

export async function unitProblems(db: Reader, lines: readonly Unit[], day: BusinessDate): Promise<ExtraProblem[]> {
  return [...(await startSizeProblems(db, lines)), ...(await comparedProblems(db, lines, day))]
}

/** Each made-to-measure line without a start size, with the size that is used (work-orders/store readOrderLines): leather and label follow it. */
async function startSizeProblems(db: Reader, lines: readonly Unit[]): Promise<ExtraProblem[]> {
  const units = await db.salesOrderLine.findMany({
    where: { id: { in: lines.map((line) => line.id) }, kind: 'MADE_TO_MEASURE', baseSize: null },
    select: { seq: true, style: { select: { baseSize: true, sizes: true } } },
    orderBy: { seq: 'asc' },
  })
  return units.flatMap(({ seq, style }): ExtraProblem[] => {
    // A product with no sizes has none to start from: nothing is guessed.
    const size = style ? (style.baseSize ?? style.sizes[0]) : undefined
    if (!size) return []
    const words = { en: `Line ${seq}: no start size is written. ${sizeShown(size, 'en')} is used.`, it: `Riga ${seq}: non è scritta la taglia di partenza. Si usa la ${sizeShown(size, 'it')}.` }
    return [{ code: NO_START_SIZE, override: NO_START_SIZE, ...said(words), params: { line: seq, size } }]
  })
}

/** What of each person's measures was not compared with the certificate. The words name the places on the body, never a number. */
async function comparedProblems(db: Reader, lines: readonly Unit[], day: BusinessDate): Promise<ExtraProblem[]> {
  const units = await db.salesOrderLine.findMany({
    where: { id: { in: lines.map((line) => line.id) }, kind: 'MADE_TO_MEASURE', measurementProfileId: { not: null } },
    select: { id: true, seq: true, styleId: true, colourwayId: true, measurementProfileId: true },
    orderBy: { seq: 'asc' },
  })
  if (units.length === 0) return []
  const answers = await certificatesOfCells(db, new Map(units.map((unit) => [unit.id, { styleId: unit.styleId, colourwayId: unit.colourwayId, size: '', madeToMeasure: true, measurementProfileId: unit.measurementProfileId }])), day)
  return units.flatMap(({ id, seq }): ExtraProblem[] => {
    const compared = answers.get(id)?.compared
    if (!compared || (compared.main && compared.not.length === 0)) return []
    const points = (locale: 'en' | 'it') => compared.not.map((point) => pointWords(point)[locale]).join(', ')
    if (compared.main) {
      const words = { en: `Line ${seq}: not compared with the certificate: ${points('en')}.`, it: `Riga ${seq}: non confrontato con il certificato: ${points('it')}.` }
      return [{ code: MEASURES_NOT_COMPARED, override: MEASURES_NOT_COMPARED, ...said(words), params: { line: seq } }]
    }
    const words =
      compared.not.length === 0
        ? { en: `Line ${seq}: the sizes of this product say no body measures. Nothing of the person was compared with the certificate.`, it: `Riga ${seq}: le taglie di questo prodotto non dicono le misure del corpo. Niente della persona è stato confrontato con il certificato.` }
        : { en: `Line ${seq}: no main measure of the person was compared with the certificate. Missing: ${points('en')}.`, it: `Riga ${seq}: nessuna misura principale della persona è stata confrontata con il certificato. Mancano: ${points('it')}.` }
    return [{ code: NO_MEASURE_COMPARED, override: NO_MEASURE_COMPARED, ...said(words), params: { line: seq } }]
  })
}
