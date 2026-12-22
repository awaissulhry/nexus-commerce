import { isApiError, issuePath } from '../../../../lib/api/errors'
import { readWords, words, writeWords, type DepthAbilities, type Words } from '../queue/shared/depth'
import type { BoxLabel } from './api'

/** The shipment's "Box label" panel (box labels, 2026-12-22; preview.html 3b), its rules. Pure. */

export type Typed = Readonly<Record<string, string>>

export interface BoxLabelModel {
  readonly label: BoxLabel
  /** What was typed and not saved, by row. */
  readonly typed: Typed
  readonly can: Pick<DepthAbilities, 'manage' | 'pack' | 'printLabels'>
  /** The boxes a save on this page made out of date: they were printed before it. */
  readonly outdated: readonly number[]
  readonly busy: 'save' | 'print' | null
  readonly problem: Words | null
  /** The last read failed: what is shown may be old. */
  readonly unread: Words | null
  /** The site has no label printer that takes the labels: the PDF is the way. */
  readonly noPrinter: boolean
  readonly done: Words | null
}
export interface BoxLabelActions {
  readonly onType?: (rowId: string, value: string) => void
  readonly onSave?: () => void
  readonly onPrint?: () => void
  readonly onPdf?: () => void
  readonly onRead?: () => void
}

/**
 * What stands on the shipment: nothing without shipping.manage, before the first read, and when the label has no row to type; the
 * rows; or that they could not be read (with rows read before, the panel stays and says it too).
 */
export function panelOf(read: { readonly manage: boolean; readonly label: BoxLabel | null; readonly unread: Words | null }): 'hidden' | 'unread' | 'rows' {
  if (!read.manage) return 'hidden'
  if (hasPanel(read.label)) return 'rows'
  return read.unread ? 'unread' : 'hidden'
}
/** Why the rows were not read; null: this person may not see them (nothing to say, no panel). */
export const unreadWords = (error: unknown): Words | null => (isApiError(error) && error.kind === 'forbidden' ? null : readWords(error))

/** Nothing to type on this customer's label: no panel. */
export const hasPanel = (label: BoxLabel | null): label is BoxLabel => label !== null && label.values.length > 0

export const shownValue = (model: Pick<BoxLabelModel, 'label' | 'typed'>, rowId: string): string => model.typed[rowId] ?? model.label.values.find((row) => row.rowId === rowId)?.value ?? ''

/** The rows whose value is another one than kept; an empty one goes as null (left off the label). */
export const changedValues = (label: BoxLabel, typed: Typed): { readonly rowId: string; readonly value: string | null }[] =>
  label.values.flatMap((row) => {
    const value = typed[row.rowId]?.trim()
    return value === undefined || value === (row.value ?? '') ? [] : [{ rowId: row.rowId, value: value === '' ? null : value }]
  })

export function saveHeld(model: BoxLabelModel): Words | null {
  if (!model.label.editable) return words('held.left')
  if (model.busy) return words('held.busy')
  return changedValues(model.label, model.typed).length === 0 ? words('held.nothing') : null
}
export function printHeld(model: BoxLabelModel): Words | null {
  if (!model.can.pack) return words('held.noPack')
  if (!model.can.printLabels) return words('held.noPrint')
  if (changedValues(model.label, model.typed).length > 0) return words('held.saveFirst')
  return model.busy ? words('held.busy') : null
}
/** The PDF needs no label printer, only the right to pack. */
export function pdfHeld(model: BoxLabelModel): Words | null {
  if (!model.can.pack) return words('held.noPack')
  if (changedValues(model.label, model.typed).length > 0) return words('held.saveFirst')
  return model.busy ? words('held.busy') : null
}

/** The boxes that were current before the save and are due after it. */
export const madeOutdated = (before: BoxLabel, after: BoxLabel, already: readonly number[]): readonly number[] => {
  const was = new Set(before.due.map((box) => box.number))
  return after.due.map((box) => box.number).filter((number) => already.includes(number) || !was.has(number))
}
/** True: every due box was printed before a change made here (else some may never have been printed). */
export const allOutdated = (model: Pick<BoxLabelModel, 'label' | 'outdated'>): boolean => model.label.due.every((box) => model.outdated.includes(box.number))

export const needsPrinter = (error: unknown): boolean => isApiError(error) && error.kind === 'invalid' && error.issues.some((issue) => issuePath(issue).replace(/\./g, '/') === 'body/printerId')

/** A failed save or print: the shipment pages' own words (warehouse-shipments-depth). */
export const panelProblem = (error: unknown): Words => {
  const { key, params } = writeWords(error, 'problem.write', [])
  return words(key, params)
}
