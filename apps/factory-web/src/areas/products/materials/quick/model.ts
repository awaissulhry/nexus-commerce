import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import { TANNAGES, type Tannage } from '@nexus/factory-domain/product/materials/rules'
import { bodyOf, draftFor, draftProblems, plain, type ItemKind, type Uom } from '../model'
import type { NewMaterialBody } from '../api'

/**
 * A NEW MATERIAL IN THREE ANSWERS, where a page needs one the library does not have: how it is called, what it is, what it is counted in. The
 * rest (supplier, price, how it is bought) has its usual start and is typed later on the material's own page. Its code is made from its name.
 * Leather asks four facts more, each a pick: its animal, its tannage, its selection and its thickness stand on papers later, so none is
 * chosen beforehand and none is guessed. Pure.
 */
export interface LeatherAnswers {
  readonly animal: string
  readonly tannage: Tannage | null
  readonly grade: string
  readonly min: string
  readonly max: string
}
export const NO_LEATHER: LeatherAnswers = Object.freeze({ animal: '', tannage: null, grade: '', min: '', max: '' })

export interface NewThing {
  readonly name: string
  readonly kind: ItemKind | null
  readonly uom: Uom | null
  /** Leather only. */
  readonly leather?: LeatherAnswers
}

/** What usually comes in the product's colours; a protector, a label or a box is one for all of them. */
const COLOURED: readonly ItemKind[] = ['LEATHER', 'TEXTILE', 'LINING', 'THREAD', 'TRIM']
export const comesInColours = (kind: ItemKind | null): boolean => kind !== null && COLOURED.includes(kind)
/** What a person can answer to "What is it?": never a part we make ourselves (that is a product). The commonest first. */
export const THING_KINDS: readonly ItemKind[] = ['LEATHER', 'TEXTILE', 'LINING', 'TRIM', 'HARDWARE', 'THREAD', 'LABEL', 'PROTECTOR', 'PADDING', 'MEMBRANE', 'PACKAGING']

const BY_AREA: readonly Uom[] = ['FT2', 'M2', 'DM2']
const BY_LENGTH: readonly Uom[] = ['M', 'M2', 'KG']
const BY_PIECE: readonly Uom[] = ['PCS', 'PAIR', 'SET', 'M', 'KG', 'L']
const UNITS: Readonly<Partial<Record<ItemKind, readonly Uom[]>>> = { LEATHER: BY_AREA, TEXTILE: BY_LENGTH, LINING: BY_LENGTH, MEMBRANE: BY_LENGTH, PADDING: BY_LENGTH, THREAD: ['M', 'PCS', 'KG'] }
/** The units a kind is counted in, the usual one first. */
export const unitsOfKind = (kind: ItemKind | null): readonly Uom[] => (kind ? (UNITS[kind] ?? BY_PIECE) : [])

/** Another answer to "What is it?": the unit stays when the new kind is counted in it too, else it is the kind's usual one. */
export const withKind = (thing: NewThing, kind: ItemKind): NewThing => ({ ...thing, kind, uom: thing.uom && unitsOfKind(kind).includes(thing.uom) ? thing.uom : (unitsOfKind(kind)[0] ?? null) })

/** The words offered where the library has no leather yet; what it has comes before them. */
export const KNOWN_ANIMALS = ['bovine', 'goat', 'kangaroo', 'sheep', 'buffalo', 'deer'] as const
const KNOWN_GRADES = ['A', 'B', 'C'] as const
const KNOWN_THICKNESSES = [['0.8', '1.0'], ['0.9', '1.1'], ['1.0', '1.2'], ['1.1', '1.3'], ['1.2', '1.4'], ['1.4', '1.6']] as const
export const NO_FACTS: LeatherFacts = { animals: [], tannages: [], grades: [], thicknesses: [] }

const same = (value: string): string => value.trim().toLowerCase()
const once = (values: readonly string[]): string[] => values.filter((value, index) => values.findIndex((other) => same(other) === same(value)) === index)
/** A thickness as one pick: "1.1|1.3" (its figures without zeros behind). */
export const thicknessKey = (min: string, max: string): string => `${Number(plain(min))}|${Number(plain(max))}`
export function leatherPicks(facts: LeatherFacts): { readonly animals: string[]; readonly tannages: Tannage[]; readonly grades: string[]; readonly thicknesses: { key: string; min: string; max: string }[] } {
  const ranges = [...facts.thicknesses.map(({ min, max }) => [String(Number(min)), String(Number(max))] as const), ...KNOWN_THICKNESSES].map(([min, max]) => ({ key: thicknessKey(min, max), min, max }))
  return {
    animals: once([...facts.animals, ...KNOWN_ANIMALS]),
    tannages: [...new Set([...facts.tannages, ...TANNAGES])],
    grades: facts.grades.length > 0 ? once(facts.grades) : [...KNOWN_GRADES],
    thicknesses: ranges.filter((range, index) => ranges.findIndex((other) => other.key === range.key) === index),
  }
}

const CODE_LENGTH = 34
/** A code from the name ("Zip, black 60 cm" → ZIP-BLACK-60-CM); `turn` 2, 3 …: the same with a number, when it is taken. */
export function codeOf(name: string, turn = 1): string {
  const plain = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, CODE_LENGTH).replace(/-+$/, '')
  return `${plain || 'MATERIAL'}${turn > 1 ? `-${turn}` : ''}`
}

/** Bought, kept and used in one unit until its own page says otherwise. */
export function bodyOfThing(thing: NewThing, companyId: string | null, turn = 1): NewMaterialBody | null {
  const draft = draftOf(thing, companyId, turn)
  return draft ? bodyOf(draft, { materialsCost: false }) : null
}
function draftOf(thing: NewThing, companyId: string | null, turn: number) {
  if (!thing.kind || !thing.uom) return null
  const { animal, tannage, grade, min, max } = thing.leather ?? NO_LEATHER
  return {
    ...draftFor(thing.kind, companyId, { name: thing.name.trim(), code: codeOf(thing.name, turn) }),
    baseUom: thing.uom,
    purchaseUom: thing.uom,
    consumptionUom: thing.uom,
    ...(thing.kind === 'LEATHER' ? { animalSpecies: animal.trim(), tannage: tannage ?? ('' as const), grade: grade.trim(), thicknessMinMm: plain(min), thicknessMaxMm: plain(max) } : {}),
  }
}

/** What was answered of a leather's facts, as a change; null: nothing yet, or a thickness that is none. */
export function leatherPatch({ animal, tannage, grade, min, max }: LeatherAnswers): Record<string, string> | null {
  const [from, to] = [plain(min), plain(max)]
  if (from !== '' || to !== '') if (!(Number(from) > 0) || !(Number(to) >= Number(from))) return null
  const patch = { ...(animal.trim() ? { animalSpecies: animal.trim() } : {}), ...(tannage ? { tannage } : {}), ...(grade.trim() ? { grade: grade.trim() } : {}), ...(from ? { thicknessMinMm: from, thicknessMaxMm: to } : {}) }
  return Object.keys(patch).length > 0 ? patch : null
}

/** Why "Make it" waits (a key), or null. */
export function thingHeld(thing: NewThing, busy: boolean): string | null {
  if (thing.name.trim() === '') return 'bom.new.held.name'
  if (!thing.kind) return 'bom.new.held.kind'
  if (thing.kind === 'LEATHER') {
    const { animal, tannage, grade, min, max } = thing.leather ?? NO_LEATHER
    if (animal.trim() === '') return 'bom.new.held.animal'
    if (!tannage) return 'bom.new.held.tannage'
    if (grade.trim() === '') return 'bom.new.held.grade'
    if (!(Number(plain(min)) > 0) || !(Number(plain(max)) >= Number(plain(min)))) return 'bom.new.held.thickness'
  }
  const draft = draftOf(thing, null, 1)
  if (!draft || draftProblems(draft).length > 0) return 'bom.new.held.unit'
  return busy ? 'held.busy' : null
}
