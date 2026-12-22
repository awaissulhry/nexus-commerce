import { bodyOf, draftFor, draftProblems, type ItemKind, type Uom } from '../model'
import type { NewMaterialBody } from '../api'

/**
 * A NEW MATERIAL IN THREE ANSWERS, where a page needs one the library does not have: how it is called, what it is, what it is counted in. The
 * rest (supplier, price, how it is bought) has its usual start and is typed later on the material's own page. Its code is made from its name.
 * Leather is not made here: its animal, tannage, grade and thickness must be known, and nobody may guess them. Pure.
 */
export interface NewThing {
  readonly name: string
  readonly kind: ItemKind | null
  readonly uom: Uom | null
}

/** What a person can answer to "What is it?": never a part we make ourselves (that is a product). The commonest first. */
export const THING_KINDS: readonly ItemKind[] = ['LEATHER', 'TEXTILE', 'LINING', 'TRIM', 'HARDWARE', 'THREAD', 'LABEL', 'PROTECTOR', 'PADDING', 'MEMBRANE', 'PACKAGING']

const BY_LENGTH: readonly Uom[] = ['M', 'M2', 'KG']
const BY_PIECE: readonly Uom[] = ['PCS', 'PAIR', 'SET', 'M', 'KG', 'L']
const UNITS: Readonly<Partial<Record<ItemKind, readonly Uom[]>>> = { LEATHER: [], TEXTILE: BY_LENGTH, LINING: BY_LENGTH, MEMBRANE: BY_LENGTH, PADDING: BY_LENGTH, THREAD: ['M', 'PCS', 'KG'] }
/** The units a kind is counted in, the usual one first. */
export const unitsOfKind = (kind: ItemKind | null): readonly Uom[] => (kind ? (UNITS[kind] ?? BY_PIECE) : [])

/** Another answer to "What is it?": the unit stays when the new kind is counted in it too, else it is the kind's usual one. */
export const withKind = (thing: NewThing, kind: ItemKind): NewThing => ({ ...thing, kind, uom: thing.uom && unitsOfKind(kind).includes(thing.uom) ? thing.uom : (unitsOfKind(kind)[0] ?? null) })

/** Needs more than three answers: its own full form asks them. */
export const needsFullForm = (thing: NewThing): boolean => thing.kind !== null && unitsOfKind(thing.kind).length === 0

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
  return { ...draftFor(thing.kind, companyId, { name: thing.name.trim(), code: codeOf(thing.name, turn) }), baseUom: thing.uom, purchaseUom: thing.uom, consumptionUom: thing.uom }
}

/** Why "Make it" waits (a key), or null. */
export function thingHeld(thing: NewThing, busy: boolean): string | null {
  if (thing.name.trim() === '') return 'bom.new.held.name'
  if (!thing.kind) return 'bom.new.held.kind'
  if (needsFullForm(thing)) return 'bom.new.held.leather'
  const draft = draftOf(thing, null, 1)
  if (!draft || draftProblems(draft).length > 0) return 'bom.new.held.unit'
  return busy ? 'held.busy' : null
}
