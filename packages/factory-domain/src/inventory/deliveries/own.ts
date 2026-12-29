import type { ItemKind } from '../../product/materials/rules'
import type { Uom } from '../../product/units/units'

/**
 * "IT IS OURS": goods that came without an order of ours, from somebody nobody wrote down, of a thing nobody wrote down (the first truck of a
 * new factory). Who may decide on goods without an order puts them in stock in the press that takes them in; the supplier and the materials
 * are made in the same press from what the person says at the door: a name, what it is, what it is counted in. Everything else is asked later.
 */

/** What a person can answer to "What is it?": never a part we make ourselves. The commonest first. */
export const DOOR_KINDS = ['LEATHER', 'LINING', 'TRIM', 'TEXTILE', 'HARDWARE', 'THREAD', 'LABEL', 'PROTECTOR', 'PADDING', 'MEMBRANE', 'PACKAGING'] as const satisfies readonly ItemKind[]
export type DoorKind = (typeof DOOR_KINDS)[number]

const BY_AREA: readonly Uom[] = ['FT2', 'M2', 'DM2']
const BY_LENGTH: readonly Uom[] = ['M', 'M2', 'KG']
const BY_PIECE: readonly Uom[] = ['PCS', 'PAIR', 'SET', 'M', 'KG', 'L']
const UNITS: Readonly<Partial<Record<DoorKind, readonly Uom[]>>> = { LEATHER: BY_AREA, TEXTILE: BY_LENGTH, LINING: BY_LENGTH, MEMBRANE: BY_LENGTH, PADDING: BY_LENGTH, THREAD: ['M', 'PCS', 'KG'] }
/** The units a kind is counted in, the usual one first. */
export const doorUnits = (kind: DoorKind): readonly Uom[] => UNITS[kind] ?? BY_PIECE

const CODE_LENGTH = { party: 20, material: 34 } as const
/** A code from a name ("Zip, black 60 cm" → ZIP-BLACK-60-CM); `turn` 2, 3 …: the same with a number, when it is taken. */
export function doorCode(of: keyof typeof CODE_LENGTH, name: string, turn = 1): string {
  const plain = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+/, '').slice(0, CODE_LENGTH[of]).replace(/-+$/, '')
  return `${plain || (of === 'party' ? 'SUPPLIER' : 'MATERIAL')}${turn > 1 ? `-${turn}` : ''}`
}

/** The same name, however it was typed. */
export const sameName = (one: string, other: string): boolean => plainName(one) === plainName(other)
const plainName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')

/** Words that say what a thing is, in both languages; the first kind with one of them wins. A guess: the person sees it and changes it. */
const KIND_WORDS: readonly (readonly [DoorKind, readonly string[]])[] = [
  ['LINING', ['fodera', 'fodere', 'lining']],
  ['MEMBRANE', ['membrana', 'membrane']],
  ['PADDING', ['imbottitura', 'ovatta', 'padding', 'wadding']],
  ['PROTECTOR', ['protezione', 'protezioni', 'protettore', 'protettori', 'protector', 'protectors']],
  ['LABEL', ['etichetta', 'etichette', 'label', 'labels']],
  ['PACKAGING', ['scatola', 'scatole', 'busta', 'buste', 'cartone', 'cartoni', 'carton', 'cartons', 'polybag', 'polybags']],
  ['THREAD', ['filo', 'fili', 'filato', 'thread']],
  ['TRIM', ['zip', 'zips', 'cerniera', 'cerniere', 'zipper', 'zippers', 'velcro', 'elastico', 'elastic', 'nastro', 'tape', 'cordino']],
  ['HARDWARE', ['bottone', 'bottoni', 'button', 'buttons', 'fibbia', 'fibbie', 'buckle', 'buckles', 'rivetto', 'rivetti', 'rivet', 'rivets', 'occhiello', 'occhielli', 'eyelet', 'eyelets']],
  ['LEATHER', ['pelle', 'pelli', 'cuoio', 'leather', 'hide', 'hides', 'nappa', 'camoscio', 'suede', 'canguro', 'kangaroo']],
  ['TEXTILE', ['tessuto', 'tessuti', 'cotone', 'cordura', 'fabric', 'cotton', 'denim', 'mesh']],
]
/** What a thing probably is, from its name; null: nothing in it says so. */
export function guessKind(name: string): DoorKind | null {
  const words = new Set(name.toLocaleLowerCase('en').split(/[^\p{L}]+/u))
  return KIND_WORDS.find(([, known]) => known.some((word) => words.has(word)))?.[0] ?? null
}
