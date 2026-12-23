import type { CopyablePart } from '../styles/copy'

/**
 * A new product, in one press (apps/factory-api product/new-product; the window of Products › New product). Pure.
 *
 *   LIKE     a copy of a product that is made already: its sizes come along, and the parts that are ticked
 *   DESIGN   the draft that a customer's order or the portal made, filled from a product like it: never one more product
 *   EMPTY    a name and a kind; everything else later
 *
 * "Make it" also releases it when the person may release: it can be ordered and made at once. What is empty may stay empty (NOTHING_STOPS);
 * what the law asks, or what is plainly wrong, keeps it a draft and is said in words.
 */

export const NEW_PRODUCT_PARTS = ['COLOURS', 'ROUTING', 'BOM', 'LABELS', 'MEASUREMENTS', 'PICTURES'] as const
export type NewProductPart = (typeof NEW_PRODUCT_PARTS)[number]
/** What is ticked when the window opens: everything but the pictures (the new design comes later). The sizes always come along. */
export const PARTS_TICKED: readonly NewProductPart[] = Object.freeze(['COLOURS', 'ROUTING', 'BOM', 'LABELS', 'MEASUREMENTS'])
/** The parts the copy itself takes: the colours stand on the product (left out on their own), the pictures move in the file store after it. */
export const partsToCopy = (parts: readonly NewProductPart[]): CopyablePart[] => parts.filter((part): part is Exclude<NewProductPart, 'COLOURS' | 'PICTURES'> => part !== 'COLOURS' && part !== 'PICTURES')

/**
 * What may be missing at a release and stops nobody: materials, their amounts and colours, a route, the minutes of a step. A tick passes each
 * (core/overrides OVERRIDE_TICK_CODES), no words are asked. Never here: what a law asks (the leather and the class of a protective product), a
 * number that is wrong rather than missing, a blocked material.
 */
export const NOTHING_STOPS = ['NO_LINES', 'NO_STEPS', 'MINUTES_NOT_POSITIVE', 'QUANTITY_NOT_POSITIVE', 'SIZE_QUANTITY_MISSING', 'SIZE_QUANTITIES_ALL_ZERO', 'COLOUR_MISSING'] as const
export type MayStayEmpty = (typeof NOTHING_STOPS)[number]
export const mayStayEmpty = (code: string): code is MayStayEmpty => (NOTHING_STOPS as readonly string[]).includes(code)

/**
 * Why "the certificate covers it too" is not written although it was ticked: the product is not in use yet (a draft can still get another
 * leather), or what a type examination looks at is not the same as on the product it was made like.
 */
export const COVER_WAITS = ['NOT_IN_USE', 'OTHER_PARTS'] as const
export type CoverWaits = (typeof COVER_WAITS)[number]

/** Whether a draft may be filled from another product: never used, one draft revision, no material and no step of its own. */
export type FillRefusal = 'NOT_DRAFT' | 'HAS_PARTS' | 'SAME_PRODUCT' | 'OTHER_COMPANY'
export function fillRefusal(facts: { readonly status: string; readonly revisions: readonly { readonly status: string }[]; readonly lines: number; readonly steps: number; readonly sameProduct: boolean; readonly sameCompany: boolean }): FillRefusal | null {
  if (facts.sameProduct) return 'SAME_PRODUCT'
  if (!facts.sameCompany) return 'OTHER_COMPANY'
  if (facts.status !== 'DRAFT' || facts.revisions.some((revision) => revision.status !== 'DRAFT')) return 'NOT_DRAFT'
  return facts.lines + facts.steps > 0 ? 'HAS_PARTS' : null
}
export const FILL_REFUSALS: Readonly<Record<FillRefusal, { readonly en: string; readonly it: string }>> = Object.freeze({
  NOT_DRAFT: { en: 'This product is in use already. Change it on its own page.', it: 'Questo prodotto è già in uso. Cambialo nella sua pagina.' },
  HAS_PARTS: { en: 'This product has materials or a route of its own already. Change them on its own page.', it: 'Questo prodotto ha già materiali o un percorso suoi. Cambiali nella sua pagina.' },
  SAME_PRODUCT: { en: 'Choose another product to take the parts from.', it: 'Scegli un altro prodotto da cui prendere le parti.' },
  OTHER_COMPANY: { en: 'That product belongs to another company.', it: 'Quel prodotto è di un’altra azienda.' },
})

/** A source's colours onto a draft's own: by equal words, else by the same library colour, else one onto one when each has just one. */
export function matchColours(source: readonly { readonly id: string; readonly name: string; readonly colourId: string | null }[], own: readonly { readonly id: string; readonly name: string; readonly colourId: string | null }[]): Map<string, string> {
  const plain = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const out = new Map<string, string>()
  const taken = new Set<string>()
  const pair = (test: (from: (typeof source)[number], to: (typeof own)[number]) => boolean) => {
    for (const from of source) {
      const to = out.has(from.id) ? undefined : own.find((colour) => !taken.has(colour.id) && test(from, colour))
      if (!to) continue
      out.set(from.id, to.id)
      taken.add(to.id)
    }
  }
  pair((from, to) => plain(from.name) === plain(to.name))
  pair((from, to) => from.colourId !== null && from.colourId === to.colourId)
  if (out.size === 0 && source.length === 1 && own.length === 1) pair(() => true)
  return out
}

/** A product the new one may be like, as the guess reads it. */
export interface LikeCandidate {
  readonly styleId: string
  readonly productType: string
  readonly productTypeProfileId: string | null
  /** The day this customer last ordered it; null: never. */
  readonly orderedByCustomer: string | null
  /** The day anybody last ordered it; null: never. */
  readonly ordered: string | null
  /** It has a route and materials to take. */
  readonly complete: boolean
}

/**
 * The app's guess of the product a design is like: of the same kind (its own type before the same garment), one that has something to give, the
 * one this customer ordered last, else anybody. null: no product of the kind.
 */
export function guessLike(design: { readonly productType: string; readonly productTypeProfileId: string | null }, candidates: readonly LikeCandidate[]): string | null {
  const rank = (row: LikeCandidate): readonly (string | number)[] => [Number(row.complete), Number(design.productTypeProfileId !== null && row.productTypeProfileId === design.productTypeProfileId), row.orderedByCustomer ?? '', row.ordered ?? '']
  const same = candidates.filter((row) => row.productType === design.productType)
  const best = [...same].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)]
    for (let index = 0; index < x.length; index += 1) if (x[index] !== y[index]) return x[index]! < y[index]! ? 1 : -1
    return a.styleId < b.styleId ? -1 : 1
  })
  return best[0]?.styleId ?? null
}
