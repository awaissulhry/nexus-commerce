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
  readonly points: readonly SheetPoint[]
  /** Written for whoever sews; null: the changes say it all. */
  readonly words: string | null
  /** The fitter noted something about the whole that is not in `words`. */
  readonly noted: boolean
  /** A protective garment: it is checked after the work. */
  readonly safetyCheck: boolean
}

export interface SheetPoint {
  readonly code: string
  readonly name: string
  readonly change: string
  /** The fitter noted something at this point ("left side only") that is not in `words`: whoever sews has to ask, for the note itself is private. */
  readonly noted: boolean
}

const AROUND = new Set(['neck', 'chest', 'bust', 'underbust', 'waist', 'belly', 'hip', 'hips', 'seat', 'bicep', 'biceps', 'upper_arm', 'elbow', 'forearm', 'wrist', 'hand', 'thigh', 'knee', 'calf', 'ankle'])
const ALONG = new Set(['shoulder', 'shoulders', 'shoulder_width', 'back_width', 'back_length', 'front_length', 'torso', 'torso_length', 'jacket_length', 'nape_to_waist', 'sleeve', 'sleeve_length', 'arm', 'arm_length', 'inside_leg', 'inseam', 'outside_leg', 'outseam', 'rise', 'leg_length', 'reach', 'arm_reach'])
/** Which measure of the body a point is, from its code: all around it, a length, or not known. The change is of that measure, never of half of it. */
export function measureKind(code: string): 'AROUND' | 'LENGTH' | 'BODY' {
  const normal = code.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return AROUND.has(normal) ? 'AROUND' : ALONG.has(normal) || normal.startsWith('riding_') ? 'LENGTH' : 'BODY'
}

const WORDS = {
  it: {
    title: 'Scheda di modifica',
    file: 'scheda-modifica',
    number: 'Riparazione',
    serial: 'Numero del capo',
    noSerial: (number: string) => `nessuno: scrivi ${number} sul capo`,
    style: 'Modello',
    colour: 'Colore',
    size: 'Taglia',
    fitted: 'Prova del',
    printed: 'Stampata il',
    change: 'Cosa modificare',
    point: 'Punto',
    kind: 'Quale misura',
    AROUND: 'misura del corpo, giro completo',
    LENGTH: 'misura del corpo, lunghezza',
    BODY: 'misura del corpo',
    by: 'Modifica',
    noted: (point: string) => `${point}: qui chi ha fatto la prova ha annotato qualcosa. Chiedi all’ufficio prima di tagliare.`,
    notedAll: 'Chi ha fatto la prova ha annotato qualcosa per l’ufficio: chiedi prima di tagliare.',
    safety: 'Capo protettivo: finito il lavoro va al controllo di sicurezza.',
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
    noSerial: (number: string) => `none: write ${number} on the garment`,
    style: 'Style',
    colour: 'Colour',
    size: 'Size',
    fitted: 'Fitting of',
    printed: 'Printed on',
    change: 'What to change',
    point: 'Point',
    kind: 'Which measure',
    AROUND: 'body measure, all around',
    LENGTH: 'body measure, length',
    BODY: 'body measure',
    by: 'Change',
    noted: (point: string) => `${point}: the fitter noted something here. Ask the office before you cut.`,
    notedAll: 'The fitter noted something for the office: ask before you cut.',
    safety: 'Protective garment: after the work it goes to the safety check.',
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
      ? [
          {
            heading: w.change,
            lines: [],
            table: {
              columns: [
                { label: w.point, width: 0.42, align: 'left' as const },
                { label: w.kind, width: 0.28, align: 'left' as const },
                { label: w.by, width: 0.18, align: 'right' as const },
                { label: w.done, width: 0.12, align: 'left' as const },
              ],
              rows: input.points.flatMap((point) => [[point.name, w[measureKind(point.code)], point.change, '[   ]'], ...(point.noted ? [[w.noted(point.name), '', '', '']] : [])]),
            },
          },
        ]
      : []),
    ...(lines.length > 0 ? [{ heading: input.points.length > 0 ? w.also : w.change, lines, table: null }] : []),
    { heading: '', lines: [...(input.noted ? [w.notedAll] : []), ...(input.safetyCheck ? [w.safety] : []), w.goes], table: null },
  ]
  return {
    language: input.language,
    meta: { title: `${w.title} ${input.number}`, subject: input.number, createdAt: `${input.date}T00:00:00.000Z` },
    title: w.title,
    sample: null,
    company: { name: input.company, lines: [], legal: '' },
    facts: [
      { label: w.number, value: input.number },
      { label: w.serial, value: input.garment.serial ?? w.noSerial(input.number) },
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
