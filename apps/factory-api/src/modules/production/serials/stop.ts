import type { LabelRefusal, GarmentTracking } from '@nexus/factory-domain/production/serials/rules'
import { labelMayWait, labelWaitOf, type LabelWait } from '@nexus/factory-domain/quality/release/basket'
import type { CommandCaller } from '../../../core/command'
import { labelPrintGate, type LabelGate } from '../../compliance/gates/at-steps'
import { cellLabelRefusal, type ForWhom } from './facts'
import { gatedLabel } from './labels'
import type { LabelHeader } from './store'

/**
 * Why the garments of a cell get no label now, as ONE answer for every page that releases garments (the quick check of a basket, the check's
 * own page): what no reason passes comes first, whatever else is missing. A garment whose certificate does not hold it, or whose label a rule
 * refuses, is not released because the printer happens to be away too.
 *
 *   the certificate      none covers it, or a change to the approved type waits for its answer (asked also of an order without a label)
 *   a rule               the label print's own gate (compliance/gates)
 *   the printer          none here, or one with smaller labels
 *   the label            what the office still writes on it: the body measures of the size, a language, its room
 */
export interface LabelStop {
  readonly refusal: LabelRefusal
  readonly wait: LabelWait
}

export interface LabelStopQuestion {
  readonly cellId: string
  readonly tracking: GarmentTracking
  /** What the printer says (facts.ts pressPrinter); null: it prints, or nobody asked. */
  readonly printer: LabelRefusal | null
  /** The resolution of the printer the label goes to (facts.ts dpiOf): what its dots cannot print is said here; null: a PDF, or none. */
  readonly dpi?: number | null
  readonly forWhom?: ForWhom | undefined
  readonly gate?: LabelGate | undefined
  /** The release says itself that no certificate covers the garment: it is not said twice. */
  readonly certificateSaid: boolean
}

export async function labelStopOf(caller: CommandCaller, header: LabelHeader, question: LabelStopQuestion): Promise<LabelStop | null> {
  const named = header.labelTemplateId !== null
  const label = await cellLabelRefusal(caller, header, question.cellId, question.tracking, question.forWhom, question.dpi)
  const rule = named ? (question.gate ?? (await labelPrintGate(caller, gatedLabel(header), [question.cellId]))).refusalFor(question.cellId) : null
  const own = label && !(label.code === 'CERTIFICATE' && question.certificateSaid) ? label : null
  const stops = [question.printer, own, rule].flatMap((refusal) => (refusal ? [{ refusal, wait: labelWaitOf(refusal, named) }] : []))
  return stops.find((stop) => !labelMayWait(stop.wait)) ?? stops[0] ?? null
}

/** The facts a screen says beside why a label cannot print; null: there are none. */
export const labelWhyOf = (why: LabelRefusal['why']) =>
  why ? { size: why.size ?? null, scaleId: why.scaleId ?? null, profileId: why.profileId ?? null, again: why.again ? { takenOn: why.again.takenOn, points: [...why.again.points] } : null, lacks: [...(why.lacks ?? [])], open: [...(why.open ?? [])], languages: [...(why.languages ?? [])], parts: [...(why.parts ?? [])], materials: (why.materials ?? []).map(({ key: _, ...material }) => material), printer: why.printer ? { ...why.printer } : null, label: why.label ? { ...why.label } : null } : null
