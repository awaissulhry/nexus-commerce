import { isApiError, issuePath } from '../../../../lib/api/errors'
import { readWords, words, writeWords, type DepthAbilities, type Words } from '../queue/shared/depth'
import type { Carton } from '../cartons/api'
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
  /** The shipment's boxes; null: not read (the panel then claims nothing about them). */
  readonly boxes: readonly LabelledBox[] | null
  readonly done: Words | null
}
export interface BoxLabelActions {
  readonly onType?: (rowId: string, value: string) => void
  readonly onSave?: () => void
  readonly onPrint?: () => void
  /** The labels of these boxes once more. */
  readonly onPrintAgain?: (parcelIds: readonly string[]) => void
  readonly onPdf?: () => void
  readonly onRead?: () => void
}

/**
 * What stands on the shipment: nothing without shipping.manage, before the first read, and when there is no row to type and no label
 * to print; the panel; or that they could not be read (with rows read before, the panel stays and says it too).
 */
export function panelOf(read: { readonly manage: boolean; readonly label: BoxLabel | null; readonly unread: Words | null; readonly printed?: boolean; readonly boxes?: BoxLabelModel['boxes'] }): 'hidden' | 'unread' | 'rows' {
  if (!read.manage) return 'hidden'
  // Labels printed here just now, or before: the panel stays, to say so and to print them again.
  if (hasPanel(read.label) || (read.label && (read.printed || againOf({ label: read.label, boxes: read.boxes ?? null }).length > 0))) return 'rows'
  return read.unread ? 'unread' : 'hidden'
}
/** Why the rows were not read; null: this person may not see them (nothing to say, no panel). */
export const unreadWords = (error: unknown): Words | null => (isApiError(error) && error.kind === 'forbidden' ? null : readWords(error))

export type LabelledBox = Pick<Carton, 'id' | 'seq' | 'closed' | 'garments' | 'marksCurrent' | 'marksPrintedBefore' | 'marksPrintedAt'>
/**
 * Why some or all labels cannot be printed now (factory-domain labelPrintable; the API's `due` names those that can): no box, boxes the
 * bench has begun and not closed, boxes with nothing in them; or that all are printed. Null: nothing to say, or nothing known of the boxes.
 */
export function nothingToPrint(model: Pick<BoxLabelModel, 'label' | 'boxes'>): { readonly key: 'none' | 'open' | 'empty' | 'current'; readonly boxes: readonly number[] } | null {
  const { label } = model
  if (!model.boxes || !label.editable) return null
  if (model.boxes.length === 0) return { key: 'none', boxes: [] }
  const due = new Set(label.due.map((box) => box.number))
  const left = model.boxes.filter((box) => !box.closed && box.marksPrintedAt === null && !due.has(box.seq))
  const begun = left.filter((box) => box.garments > 0)
  if (begun.length > 0) return { key: 'open', boxes: begun.map((box) => box.seq) }
  if (left.length > 0) return { key: 'empty', boxes: left.map((box) => box.seq) }
  return due.size === 0 ? { key: 'current', boxes: [] } : null
}

/**
 * The boxes whose label is printed and good, until the goods leave: a label that was lost, torn or opened only as a PDF prints again, for all of
 * them or for one.
 */
export const againOf = (model: Pick<BoxLabelModel, 'label' | 'boxes'>): readonly { readonly parcelId: string; readonly number: number }[] =>
  model.label.editable ? (model.boxes ?? []).filter((box) => box.marksPrintedAt !== null && box.garments > 0 && !model.label.due.some((due) => due.parcelId === box.id)).map((box) => ({ parcelId: box.id, number: box.seq })) : []

/** A row to type, or a label to print; neither: no panel. */
export const hasPanel = (label: BoxLabel | null): label is BoxLabel => label !== null && (label.values.length > 0 || label.due.length > 0)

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
/** True: every due box was printed once, so its label is out of date (else some may never have been printed). */
export function allOutdated(model: Pick<BoxLabelModel, 'label' | 'outdated' | 'boxes'>): boolean {
  const printed = new Set([...model.outdated, ...(model.boxes ?? []).filter((box) => box.marksPrintedBefore).map((box) => box.seq)])
  return model.label.due.every((box) => printed.has(box.number))
}

/**
 * What the panel says of the labels to print: all printed once and out of date since; not printed yet, of boxes the office packed in a
 * draft (a label printed now stays good after "Mark packed" unless something on it changes); or not printed yet or out of date.
 */
export function dueKind(model: Pick<BoxLabelModel, 'label' | 'outdated' | 'boxes'>): 'before' | 'draft' | 'other' {
  if (allOutdated(model)) return 'before'
  const open = new Set((model.boxes ?? []).filter((box) => !box.closed && !box.marksPrintedBefore).map((box) => box.seq))
  return model.label.shipment.status === 'DRAFT' && model.label.due.every((box) => open.has(box.number)) ? 'draft' : 'other'
}

export const needsPrinter = (error: unknown): boolean => isApiError(error) && error.kind === 'invalid' && error.issues.some((issue) => issuePath(issue).replace(/\./g, '/') === 'body/printerId')

/** A failed save or print: the shipment pages' own words (warehouse-shipments-depth). */
export const panelProblem = (error: unknown): Words => {
  const { key, params } = writeWords(error, 'problem.write', [])
  return words(key, params)
}
