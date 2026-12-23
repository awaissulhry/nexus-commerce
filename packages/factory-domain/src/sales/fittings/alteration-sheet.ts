import type { BusinessDate } from '../../core/time'
import { formatDate } from '../../documents/format'
import type { DocumentLanguage } from '../../documents/model'
import { sizeOnPaper } from '../../product/styles/to-measure'
import type { EightDReport, EightDSection } from '../../quality/capa/report'

/**
 * The sheet that goes with a garment to the person who alters it: what to change, point by point, as the fitting found it, and the words that the
 * office wrote for this sheet. It names the garment by its numbers and nobody by name: whoever sews needs no more. What the fitter noted for
 * themselves is not on it. Printed when it is asked for and kept nowhere: the changes stay on the fitting. Painted by the CAPA module's renderer.
 */
export interface AlterationSheet {
  readonly language: DocumentLanguage
  readonly date: BusinessDate
  readonly company: string
  /** The repair's number. */
  readonly number: string
  readonly garment: { readonly serial: string | null; readonly style: string | null; readonly colour: string | null; readonly size: string | null }
  readonly fittedOn: BusinessDate
  readonly points: readonly { readonly name: string; readonly change: string }[]
  /** Written for whoever sews; null: the changes say it all. */
  readonly words: string | null
}

const WORDS = {
  it: {
    title: 'Scheda di modifica',
    file: 'scheda-modifica',
    number: 'Riparazione',
    serial: 'Numero del capo',
    noSerial: 'senza numero',
    style: 'Modello',
    colour: 'Colore',
    size: 'Taglia',
    fitted: 'Prova del',
    printed: 'Stampata il',
    change: 'Cosa modificare',
    point: 'Punto',
    by: 'Modifica',
    done: 'Fatto',
    also: 'Da sapere',
    goes: 'Questa scheda resta con il capo. A lavoro finito va distrutta.',
    page: (page: number, pages: number) => `Pagina ${page} di ${pages}`,
  },
  en: {
    title: 'Alteration sheet',
    file: 'alteration-sheet',
    number: 'Repair',
    serial: "The garment's number",
    noSerial: 'no number',
    style: 'Style',
    colour: 'Colour',
    size: 'Size',
    fitted: 'Fitting of',
    printed: 'Printed on',
    change: 'What to change',
    point: 'Point',
    by: 'Change',
    done: 'Done',
    also: 'Good to know',
    goes: 'This sheet stays with the garment. When the work is done, destroy it.',
    page: (page: number, pages: number) => `Page ${page} of ${pages}`,
  },
} as const

/** Nothing to print: no point to change, and nobody wrote what to do. */
export const sheetIsEmpty = (sheet: Pick<AlterationSheet, 'points' | 'words'>): boolean => sheet.points.length === 0 && (sheet.words ?? '').trim() === ''

export function alterationSheet(input: AlterationSheet): EightDReport {
  const w = WORDS[input.language]
  const day = (date: BusinessDate) => formatDate(date, input.language)
  const lines = (input.words ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')
  const sections: EightDSection[] = [
    ...(input.points.length > 0
      ? [{ heading: w.change, lines: [], table: { columns: [{ label: w.point, width: 0.5, align: 'left' as const }, { label: w.by, width: 0.3, align: 'right' as const }, { label: w.done, width: 0.2, align: 'left' as const }], rows: input.points.map((point) => [point.name, point.change, '[   ]']) } }]
      : []),
    ...(lines.length > 0 ? [{ heading: input.points.length > 0 ? w.also : w.change, lines, table: null }] : []),
    { heading: '', lines: [w.goes], table: null },
  ]
  return {
    language: input.language,
    meta: { title: `${w.title} ${input.number}`, subject: input.number, createdAt: `${input.date}T00:00:00.000Z` },
    title: w.title,
    sample: null,
    company: { name: input.company, lines: [], legal: '' },
    facts: [
      { label: w.number, value: input.number },
      { label: w.serial, value: input.garment.serial ?? w.noSerial },
      { label: w.style, value: input.garment.style ?? '-' },
      { label: w.colour, value: input.garment.colour ?? '-' },
      { label: w.size, value: input.garment.size ? sizeOnPaper(input.garment.size, input.language) : '-' },
      { label: w.fitted, value: day(input.fittedOn) },
      { label: w.printed, value: day(input.date) },
    ],
    sections,
    page: w.page,
    fileName: `${w.file}-${input.number.toLowerCase()}.pdf`,
  }
}
