/**
 * The boxes a packing bench starts with: without a carton in the list a packer cannot close the first box. "Fill in the usual things"
 * (platform/admin/setup) makes them for a company that has no carton or box in use; each one may be changed, switched off or left out, and
 * any other one is added under Warehouse › Shipping. The sizes are inner ones, in centimetres; the weights are kilograms, as decimal strings.
 * No cost: that is the company's own to say. Pure.
 */
export const USUAL_CARTON_IDS = ['JACKET', 'SUIT', 'FIVE_SUITS'] as const
export type UsualCartonId = (typeof USUAL_CARTON_IDS)[number]

export interface UsualCarton {
  readonly id: UsualCartonId
  /** The name it is made with, in the company's language (it prints on the packing list). */
  readonly name: { readonly en: string; readonly it: string }
  readonly innerLengthCm: string
  readonly innerWidthCm: string
  readonly innerHeightCm: string
  readonly tareKg: string
  /** The most it may weigh when it is full, its own weight with it. */
  readonly maxWeightKg: string
}

export const USUAL_CARTONS: readonly UsualCarton[] = Object.freeze([
  { id: 'JACKET', name: { en: 'Box for 1 jacket', it: 'Scatola per 1 giacca' }, innerLengthCm: '45', innerWidthCm: '35', innerHeightCm: '12', tareKg: '0.3', maxWeightKg: '5' },
  { id: 'SUIT', name: { en: 'Box for 1 suit', it: 'Scatola per 1 tuta' }, innerLengthCm: '60', innerWidthCm: '40', innerHeightCm: '15', tareKg: '0.5', maxWeightKg: '8' },
  { id: 'FIVE_SUITS', name: { en: 'Box for 5 suits', it: 'Scatola per 5 tute' }, innerLengthCm: '60', innerWidthCm: '40', innerHeightCm: '60', tareKg: '1.2', maxWeightKg: '30' },
])

/** What a company has: a carton or a box that is in use makes the list its own; a name it knows is not made again. */
interface KnownBox {
  readonly kind: string
  readonly name: string
  readonly active: boolean
}
const isBox = (row: Pick<KnownBox, 'kind'>): boolean => row.kind === 'CARTON' || row.kind === 'BOX'

/** The cartons and boxes in use. */
export const boxesInUse = (types: readonly KnownBox[]): number => types.filter((row) => isBox(row) && row.active).length

/** The usual cartons to make: none while one of the company's own is in use. */
export function missingCartons(types: readonly KnownBox[], language: 'en' | 'it'): readonly UsualCarton[] {
  if (boxesInUse(types) > 0) return []
  const taken = new Set(types.map((row) => row.name.trim().toLowerCase()))
  return USUAL_CARTONS.filter((carton) => !taken.has(carton.name[language].toLowerCase()))
}

type CartonValues = { readonly kind: string; readonly name: string } & Readonly<Record<'innerLengthCm' | 'innerWidthCm' | 'innerHeightCm' | 'tareKg' | 'maxWeightKg', string | null>>

/** The row is still one of these as it was made: a page may mark it "usual" until somebody changes it. */
export const isUsualCarton = (row: CartonValues): boolean =>
  row.kind === 'CARTON' &&
  USUAL_CARTONS.some((carton) => (row.name === carton.name.en || row.name === carton.name.it) && (['innerLengthCm', 'innerWidthCm', 'innerHeightCm', 'tareKg', 'maxWeightKg'] as const).every((field) => row[field] !== null && Number(row[field]) === Number(carton[field])))
