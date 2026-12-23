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
  /** The day the person was measured. */
  readonly takenOn: string
  /** Somebody of the maker looked at it and confirmed it. */
  readonly checked: boolean
  readonly measures: Readonly<Record<string, { readonly value: string; readonly unit: string }>>
  /** The points that the factory's own list of this garment asks (height and weight are always asked). Left out: not read. */
  readonly asked?: readonly string[]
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

/** A point as every list may write it: "Chest girth" is the chest. The points with a name of their own (the girth of a hand) keep it. */
const NAMED: ReadonlySet<string> = new Set([BODY, ...Object.values(BY_STANDARD)].flatMap(({ points }) => points))
const codeOf = (point: string): string => {
  const code = point.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return NAMED.has(code) ? code : code.replace(/_(?:girth|circumference)$/, '')
}
const isMeasure = (value: string): boolean => /^\d{1,4}(?:\.\d{1,2})?$/.test(value) && !/^[0.]+$/.test(value)

/** The measures of the record that the label says; null: one it cannot do without is missing. */
export function designationMeasures(standardCode: string | null, person: PersonMeasures): LabelBodyMeasures | null {
  const { points, needs } = designationOf(standardCode)
  const written = new Map(Object.entries(person.measures).flatMap(([point, entry]) => (isMeasure(entry.value) && entry.unit !== '' ? [[codeOf(point), entry] as const] : [])))
  if (!needs.every((group) => group.some((point) => written.has(point)))) return null
  return Object.fromEntries(points.flatMap((point) => (written.has(point) ? [[point, { min: written.get(point)!.value, max: written.get(point)!.value, unit: written.get(point)!.unit }] as const] : [])))
}

export interface PersonOnLabel {
  /** NO_POINT: the list the measures are written from has no such point. CHANGED: the person was measured again, not the same, and the measures the garment was cut to are not enough for its label. */
  readonly state: 'READY' | 'MISSING' | 'NO_POINT' | 'TO_CHECK' | 'CHANGED'
  /** The revision it is about; null: the garment names no record of measures. */
  readonly profileId: string | null
  /** READY only. */
  readonly measures: LabelBodyMeasures | null
  /** CHANGED only: when, and which measures differ (their codes, never a number). */
  readonly again: { readonly takenOn: string; readonly points: readonly string[] } | null
  /** MISSING: the measures to add (one name of each that is needed). NO_POINT: the ones the factory's own list does not ask, so nobody can write them. */
  readonly lacks: readonly string[]
}

/** One length as a number of millimetres; another unit as it is written. */
const sizeOf = ({ value, unit }: { readonly value: string; readonly unit: string }): string => (unit === 'cm' ? `${Number(value) * 10} mm` : `${Number(value)} ${unit}`)
/** The measures that two records both hold, and hold differently. */
function differentPoints(one: PersonMeasures, other: PersonMeasures): string[] {
  const theirs = new Map(Object.entries(other.measures).map(([point, entry]) => [codeOf(point), entry]))
  return Object.entries(one.measures).flatMap(([point, entry]) => {
    const there = theirs.get(codeOf(point))
    return there && isMeasure(entry.value) && isMeasure(there.value) && sizeOf(entry) !== sizeOf(there) ? [codeOf(point)] : []
  })
}

/**
 * The label says the measures the garment was CUT to, and no others: a garment cut to a chest of 100 is not one of 110 because the person was
 * measured again. A record is never changed, so a later confirmed one may lend what the cut one lacks (a height, or that somebody confirmed
 * it), and only where every measure that both hold is the same. Where the person was measured again and it differs, somebody says which one
 * the garment is cut to. `revisions`: the garment's own first, then the later ones, the newest first.
 */
export function personOnLabel(standardCode: string | null, revisions: readonly PersonMeasures[]): PersonOnLabel {
  const waits = (state: PersonOnLabel['state'], profileId: string | null, { again = null, lacks = [] }: Partial<Pick<PersonOnLabel, 'again' | 'lacks'>> = {}): PersonOnLabel => ({ state, profileId, measures: null, again, lacks })
  const [cut, ...later] = revisions
  if (!cut) return waits('MISSING', null)
  const same = later.filter((other) => differentPoints(cut, other).length === 0)
  // What nobody confirmed is not said: of a cut record that waits for its look only what the later one holds itself.
  const lent = (lender: PersonMeasures) => designationMeasures(standardCode, cut.checked ? { ...cut, measures: { ...lender.measures, ...cut.measures } } : lender)
  const measures = (cut.checked ? designationMeasures(standardCode, cut) : null) ?? same.filter((other) => other.checked).map(lent).find((said) => said !== null) ?? null
  if (measures) return { state: 'READY', profileId: cut.profileId, measures, again: null, lacks: [] }
  const newest = later[0]
  if (newest && !same.includes(newest)) return waits('CHANGED', newest.profileId, { again: { takenOn: newest.takenOn, points: differentPoints(cut, newest) } })
  // A look at the newest one is enough; else a measure is added to it.
  const unseen = newest ?? cut
  const enough = !unseen.checked && (unseen === cut ? designationMeasures(standardCode, cut) : lent(unseen)) !== null
  if (enough) return waits('TO_CHECK', unseen.profileId)
  const written = new Set([cut, unseen].flatMap((record) => Object.entries(record.measures).flatMap(([point, entry]) => (isMeasure(entry.value) ? [codeOf(point)] : []))))
  const lacks = designationOf(standardCode).needs.filter((group) => !group.some((point) => written.has(point)))
  const asked = cut.asked === undefined ? null : new Set([...cut.asked.map(codeOf), 'height'])
  const unasked = asked === null ? [] : lacks.filter((group) => !group.some((point) => asked.has(point)))
  return unasked.length > 0 ? waits('NO_POINT', null, { lacks: unasked.map((group) => group[0]!) }) : waits('MISSING', unseen.profileId, { lacks: lacks.map((group) => group[0]!) })
}
