/**
 * The measures of a garment made to one person's measures, on the phone of who makes it. They are a person's body data, so the paper in the basket
 * stays the rule; a screen shows them only while all of this is true:
 *
 *   the work       a live basket of an order that may be worked on: not voided, not on hold, not cancelled
 *   the step       the basket stands at a step where the garment is laid out or cut (the two departments whose kind of work is CUTTING: Pattern, Cutting)
 *   the place      the device stands in that step's department
 *   the hands      this very person has the basket started there now: it runs, or it was paused today. Given to them or lying beside them is not enough
 *   the skill      they have what the step asks: here a missing skill stops, also at a site where it only warns. A step that asks none stops nobody
 *   the record     the garment names a record of measures; a sheet that came as a file is on paper only
 *
 * What is shown is the numbers of the garment's own points and the person's height. Never who the person is, a photo, their weight or a note: and the
 * floor's page of such a basket leaves their name out of what the customer and the office wrote (./person-left-out.ts).
 */
export const MEASURES_STOPS = ['NOT_TO_MEASURE', 'OTHER_WORK', 'NOT_OPEN', 'OTHER_DEPARTMENT', 'NOT_STARTED', 'NO_SKILL', 'ON_PAPER'] as const
export type MeasuresStop = (typeof MEASURES_STOPS)[number]

export interface MeasuresFacts {
  readonly toMeasure: boolean
  /** The kind of work of the department of the step it stands at; null: ready, or a step of no department. */
  readonly stepKind: string | null
  readonly stepDepartmentId: string | null
  readonly hereDepartmentId: string | null
  /** The basket is live and its order may be worked on. */
  readonly workOpen: boolean
  /** This person has it started at that step (`inHands`). */
  readonly startedByMe: boolean
  /** The step asks a skill that this person does not have. */
  readonly skillMissing: boolean
  readonly hasRecord: boolean
}

/** Why the measures do not open here; null: they do. */
export function measuresStop(facts: MeasuresFacts): MeasuresStop | null {
  if (!facts.toMeasure) return 'NOT_TO_MEASURE'
  if (facts.stepKind !== 'CUTTING' || facts.stepDepartmentId === null) return 'OTHER_WORK'
  if (!facts.workOpen) return 'NOT_OPEN'
  if (facts.hereDepartmentId !== facts.stepDepartmentId) return 'OTHER_DEPARTMENT'
  // Asked before the start: nobody is told to start a basket whose measures would not open for them.
  if (facts.skillMissing) return 'NO_SKILL'
  if (!facts.startedByMe) return 'NOT_STARTED'
  return facts.hasRecord ? null : 'ON_PAPER'
}

/** A stretch of work of this person on the basket is in their hands: it runs, or it was paused on this very day (`today`). */
export function inHands(stretch: { readonly open: 'RUNNING' | 'PAUSED' | null; readonly pauses: readonly { readonly at: Date; readonly to: Date | null }[] }, isToday: (at: Date) => boolean): boolean {
  if (stretch.open === 'RUNNING') return true
  const pause = stretch.pauses.at(-1)
  return stretch.open === 'PAUSED' && pause !== undefined && isToday(pause.at)
}

export interface GarmentMeasure {
  readonly code: string
  /** The point's name; null: the person's height, which the screen names in its own language. */
  readonly name: string | null
  readonly value: string
  readonly unit: string
}

/** The code the person's height is kept under, beside the points of the garment. */
const HEIGHT = 'height'
/** A weight, whatever a garment calls the point: nobody cuts by it. */
const isWeight = (code: string, unit: string): boolean => code.toLowerCase() === 'weight' || ['kg', 'g', 'lb'].includes(unit.toLowerCase())

/** The rows of the screen: the garment's points in their order, those that were measured, then the height. Whatever else the record holds is left out. */
export function garmentMeasures(points: readonly { readonly code: string; readonly name: string }[], values: Readonly<Record<string, { readonly value: string; readonly unit: string }>>): GarmentMeasure[] {
  const rows = points.flatMap(({ code, name }) => {
    const measured = values[code]
    return measured && !isWeight(code, measured.unit) ? [{ code, name: code === HEIGHT ? null : name, value: measured.value, unit: measured.unit }] : []
  })
  const height = values[HEIGHT]
  return height && !rows.some((row) => row.code === HEIGHT) ? [...rows, { code: HEIGHT, name: null, value: height.value, unit: height.unit }] : rows
}
