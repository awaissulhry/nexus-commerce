import type { LabelBodyMeasures } from './render'

/**
 * The garment label of a piece made to one person's measures (it has no size): it says "made to measure", and on a protective garment the
 * body it is made for, as the size designation of protective clothing asks (EN ISO 13688). These are that person's own measures, so the
 * label says only what the designation needs, never their name, and only measures that somebody of the maker confirmed. Without them the
 * label waits. Pure.
 */
export interface PersonMeasures {
  /** The revision of the record of measures. */
  readonly profileId: string
  /** Somebody of the maker looked at it and confirmed it. */
  readonly checked: boolean
  readonly measures: Readonly<Record<string, { readonly value: string; readonly unit: string }>>
}

/** In the languages the label's other fixed words have; another one: in English. */
export const MADE_TO_MEASURE_WORDS: Readonly<Record<string, string>> = Object.freeze({ it: 'Su misura', en: 'Made to measure', de: 'Maßanfertigung', fr: 'Sur mesure', es: 'A medida' })

/** What a designation says, in its order, and what it cannot do without: one of each group. */
interface Designation {
  readonly points: readonly string[]
  readonly needs: readonly (readonly string[])[]
}
const one = (points: readonly string[]): Designation => ({ points, needs: [points] })
const BODY: Designation = { points: ['chest', 'bust', 'height', 'waist'], needs: [['height'], ['chest', 'bust', 'waist']] }
/** Gloves and boots are worn on one part of the body, and say that part. */
const BY_STANDARD: Readonly<Record<string, Designation>> = Object.freeze({
  'EN 13594': one(['hand', 'hand_girth', 'hand_circumference', 'hand_length']),
  'EN 13634': one(['foot', 'foot_length', 'foot_girth']),
})
export const designationOf = (standardCode: string | null): Designation => (standardCode !== null && Object.hasOwn(BY_STANDARD, standardCode) ? BY_STANDARD[standardCode]! : BODY)

const codeOf = (point: string): string => point.trim().toLowerCase().replace(/[\s-]+/g, '_')
const isMeasure = (value: string): boolean => /^\d{1,4}(?:\.\d{1,2})?$/.test(value) && !/^[0.]+$/.test(value)

/** The measures of the record that the label says; null: one it cannot do without is missing. */
export function designationMeasures(standardCode: string | null, person: PersonMeasures): LabelBodyMeasures | null {
  const { points, needs } = designationOf(standardCode)
  const written = new Map(Object.entries(person.measures).flatMap(([point, entry]) => (isMeasure(entry.value) && entry.unit !== '' ? [[codeOf(point), entry] as const] : [])))
  if (!needs.every((group) => group.some((point) => written.has(point)))) return null
  return Object.fromEntries(points.flatMap((point) => (written.has(point) ? [[point, { min: written.get(point)!.value, max: written.get(point)!.value, unit: written.get(point)!.unit }] as const] : [])))
}

export interface PersonOnLabel {
  readonly state: 'READY' | 'MISSING' | 'TO_CHECK'
  /** The revision it is about; null: the garment names no record of measures. */
  readonly profileId: string | null
  /** READY only. */
  readonly measures: LabelBodyMeasures | null
}

/**
 * Which revision the label speaks from: the one the garment was cut to; where that one lacks something or nobody confirmed it, the newest
 * later one of the same person that has it all (a revision is never changed, so a missing measure is written in a new one). `revisions`: the
 * garment's own first, then the later ones, the newest first.
 */
export function personOnLabel(standardCode: string | null, revisions: readonly PersonMeasures[]): PersonOnLabel {
  const said = revisions.map((revision) => ({ revision, measures: designationMeasures(standardCode, revision) }))
  const ready = said.find(({ revision, measures }) => revision.checked && measures !== null)
  if (ready) return { state: 'READY', profileId: ready.revision.profileId, measures: ready.measures }
  // One that only waits for its look is the shorter way; else the newest one is where a measure is added.
  const waits = said.find(({ measures }) => measures !== null)
  if (waits) return { state: 'TO_CHECK', profileId: waits.revision.profileId, measures: null }
  return { state: 'MISSING', profileId: (revisions[1] ?? revisions[0])?.profileId ?? null, measures: null }
}
