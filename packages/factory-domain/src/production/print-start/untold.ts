import type { Words } from '../../sales/portal-ordering/rules'
import type { ExtraProblem } from './checks'

/**
 * What the window of "Print and start" says beside its questions, before the press. "Make the rest" and "Start the rest" have no window: they ask
 * the same, each with a tick of its own, so nobody starts what nobody told them. Pure.
 */
export interface Untold {
  /** The newest design still waits for the customer's answer, or they were asked about the picture before, with a yes or without one. */
  readonly design: { readonly waits: boolean; readonly before: boolean }
  /** Ordered in one leather, cut in another (product/leathers/rules cutInstead). */
  readonly leathers: readonly { readonly name: Words; readonly cut: readonly string[]; readonly lines: readonly number[] }[]
  /** The made-to-measure lines, with whose measures each is cut to; null: this person may not see whose. */
  readonly riders: readonly { readonly line: number; readonly name: string | null }[]
}

/** The history's word for the press that prints the approved drawing. */
export const PRINT_DRAWING_ACTION = 'production.printDrawing'

/** The last word of the customer about the design is no yes, or was taken back, and nobody asked again. Asked at every door, the print's window too. */
export const designNotAgreed = (answer: 'REFUSED' | 'CHANGE' | 'BACK'): ExtraProblem =>
  ask('DESIGN_NO', answer === 'BACK'
    ? { en: 'The customer’s answer about the design was taken back. Nobody asked them again since.', it: 'La risposta del cliente sulla grafica è stata ritirata. Da allora nessuno gliel’ha più chiesto.' }
    : answer === 'REFUSED'
    ? { en: 'The customer said no to the design. Nobody asked them again since.', it: 'Il cliente ha detto di no alla grafica. Da allora nessuno gliel’ha più chiesto.' }
    : { en: 'The customer said yes to the design, but with a change. Nobody asked them again since.', it: 'Il cliente ha detto di sì alla grafica, ma con una modifica. Da allora nessuno gliel’ha più chiesto.' })

/** A product by its line and its name, as a person looks for it. */
export interface NamedLine {
  readonly line: number
  readonly name: string
}
const namesOf = (lines: readonly NamedLine[]): Words => ({ en: lines.map(({ line, name }) => `line ${line} · ${name}`).join(', '), it: lines.map(({ line, name }) => `riga ${line} · ${name}`).join(', ') })

/** The approved drawing of the whole order, that no paper of these lines shows; `without`: the products with no page. Asked at every door; nothing once it was printed. */
export const drawingNotPrinted = (without: readonly NamedLine[]): ExtraProblem =>
  ask('DRAWING_NOT_PRINTED', {
    en: `The approved drawing is of the whole order: it does not print by itself.${without.length > 0 ? ` Without a page: ${namesOf(without).en}.` : ''}`,
    it: `Il disegno approvato è di tutto l’ordine: non si stampa da solo.${without.length > 0 ? ` Senza pagina: ${namesOf(without).it}.` : ''}`,
  })

/** These products have a page of a drawing that the customer's last word is not about; `waits`: they were asked about another one and have not answered. Every door. */
export const pageBefore = (lines: readonly NamedLine[], waits: boolean): ExtraProblem =>
  ask('PAGE_BEFORE', waits
    ? { en: `The page that prints is from the drawing before the question that waits: ${namesOf(lines).en}.`, it: `La pagina che si stampa è del disegno prima della domanda in attesa: ${namesOf(lines).it}.` }
    : { en: `The page that prints is from a drawing before the customer’s last yes: ${namesOf(lines).en}.`, it: `La pagina che si stampa è di un disegno prima dell’ultimo sì del cliente: ${namesOf(lines).it}.` })

/** The order has an approved drawing, and these products start without a page of it. Every door, each time. */
export const noPage = (lines: readonly NamedLine[]): ExtraProblem =>
  ask('NO_PAGE', { en: `No page of the approved drawing prints for ${namesOf(lines).en}.`, it: `Nessuna pagina del disegno approvato si stampa per ${namesOf(lines).it}.` })

const ask = (code: ExtraProblem['code'], said: Words): ExtraProblem => ({ code, override: code, workOrderNumber: null, words: said.en, said })
const both = (parts: readonly Words[]): Words => ({ en: parts.map((part) => part.en).join(' '), it: parts.map((part) => part.it).join(' ') })
const linesOf = (lines: readonly number[]): Words => ({ en: `Line ${lines.join(', ')}`, it: `Riga ${lines.join(', ')}` })

export function untoldProblems(facts: Untold): ExtraProblem[] {
  const { design, leathers, riders } = facts
  return [
    ...(design.waits ? [ask('DESIGN_WAITS', { en: 'The customer has not approved the design yet.', it: 'Il cliente non ha ancora approvato la grafica.' })] : []),
    ...(design.before ? [ask('DESIGN_BEFORE', { en: 'The customer was asked about the picture before this one.', it: 'La domanda al cliente era per l’immagine precedente.' })] : []),
    ...(leathers.length > 0
      ? [ask('LEATHER_NOT_FOLLOWED', both(leathers.map(({ name, cut, lines }) => ({
          en: cut.length > 0 ? `${linesOf(lines).en}: ordered in ${name.en}, cut in ${cut.join(', ')}.` : `${linesOf(lines).en}: ordered in ${name.en}, and its list of materials does not have it.`,
          it: cut.length > 0 ? `${linesOf(lines).it}: ordinato in ${name.it}, si taglia ${cut.join(', ')}.` : `${linesOf(lines).it}: ordinato in ${name.it}, e la sua lista dei materiali non ce l’ha.`,
        }))))]
      : []),
    ...(riders.length > 0
      ? [ask('MADE_FOR', both(riders.map(({ line, name }) => ({
          en: name === null ? `Line ${line} is cut to the measures of one person. You may not see whose: ask Sales if they are the right ones.` : `Line ${line} is cut to the measures of ${name}.`,
          it: name === null ? `La riga ${line} si taglia sulle misure di una persona. Non puoi vedere di chi: chiedi alle vendite se sono quelle giuste.` : `La riga ${line} si taglia sulle misure di ${name}.`,
        }))))]
      : []),
  ]
}
