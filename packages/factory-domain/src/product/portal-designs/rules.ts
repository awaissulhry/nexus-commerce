import { declaredNo } from '../styles/protection'
import type { PPE_CATEGORIES, PRODUCT_TYPES } from '../styles/rules'

/**
 * owr-s4-f8 (finish audit PORTAL H10 + PRODUCTS row 3; prototype prod.js:153-167 `prodNew` and :43, :64, :147-151): the customer's
 * "A new design… → Ask the factory" makes a DRAFT PRODUCT of the customer (not a draft order), which then stands in its "Your designs"
 * with "The factory works on it" until the factory makes it ACTIVE. Pure rules: the six kinds of the window (core.js:201 KIND_WORD), what
 * each makes, and the name's length.
 */

/** The kinds the portal window offers, in its order (core.js:201: Race suit · Jacket · Gloves · Hoodie · T-shirt · Molded part). */
export const NEW_DESIGN_KINDS = ['suit', 'jacket', 'gloves', 'hoodie', 'tee', 'molded'] as const
export type NewDesignKind = (typeof NEW_DESIGN_KINDS)[number]
/** The name's length (the window's field; "For example: Race suit 2027, blue"). */
export const NEW_DESIGN_NAME_MAX = 60

export interface NewDesignFacts {
  /** The style's product type (the API's kinds). */
  readonly productType: (typeof PRODUCT_TYPES)[number]
  /** The factory's own product type of this name, when the factory has one (its defaults: a size scale, a PPE standard…). */
  readonly typeName: string
  /** A protective kind starts as PPE category II (its standard and class are the factory's to set). */
  readonly ppeCategory: (typeof PPE_CATEGORIES)[number]
  /** A customer's race suit is made to measure (P's suits: one per rider). */
  readonly mtmAllowed: boolean
}

export const NEW_DESIGN_FACTS: Readonly<Record<NewDesignKind, NewDesignFacts>> = Object.freeze({
  suit: { productType: 'SUIT', typeName: 'Race suit', ppeCategory: 'CATEGORY_II', mtmAllowed: true },
  jacket: { productType: 'JACKET', typeName: 'Jacket', ppeCategory: 'CATEGORY_II', mtmAllowed: false },
  gloves: { productType: 'GLOVES', typeName: 'Gloves', ppeCategory: 'CATEGORY_II', mtmAllowed: false },
  hoodie: { productType: 'OTHER', typeName: 'Hoodie', ppeCategory: 'NOT_PPE', mtmAllowed: false },
  tee: { productType: 'OTHER', typeName: 'T-shirt', ppeCategory: 'NOT_PPE', mtmAllowed: false },
  molded: { productType: 'OTHER', typeName: 'Molded part', ppeCategory: 'NOT_PPE', mtmAllowed: false },
})

// ---- s2-grid (session 2 PR 1, the Owner's plan item 3: "New… (name + kind + picture if you want)") ------------------------------------

/** The product types whose garments are protective (PPE category II until the factory sets their standard and class). */
const PROTECTIVE_TYPES: ReadonlySet<string> = new Set(['SUIT', 'JACKET', 'TROUSERS', 'GLOVES', 'VEST'])

/**
 * A new design of one of the factory's OWN product types (ProductTypeProfile; the window's list of kinds): the type's product type, its
 * PPE category when the type names one (else category II for a protective kind, not PPE for the others), made to measure for a suit.
 */
export function designFactsOfType(type: { readonly productType: (typeof PRODUCT_TYPES)[number]; readonly defaultPpeCategory: (typeof PPE_CATEGORIES)[number] | null }): Omit<NewDesignFacts, 'typeName'> {
  return {
    productType: type.productType,
    ppeCategory: type.defaultPpeCategory ?? (PROTECTIVE_TYPES.has(type.productType) ? 'CATEGORY_II' : 'NOT_PPE'),
    mtmAllowed: type.productType === 'SUIT',
  }
}

/**
 * What was really said about its protection: by the factory's own product type, or by our fixed list for a thing that protects nobody (a
 * T-shirt, a hoodie, other goods). A kind that usually protects (a jacket, gloves) is a guess: nobody said it yet (undefined). The same for
 * riding clothing and for whatever is not harmless for sure, by its name or its kind (a back protector, or a word nobody knows, among the other
 * goods), where the kind says less: that is declared for each product (../styles/protection).
 */
export function saidProtection(name: string, fixed: Pick<NewDesignFacts, 'productType' | 'typeName' | 'ppeCategory'> | null | undefined, type: { readonly productType: string; readonly name: string; readonly defaultPpeCategory: NewDesignFacts['ppeCategory'] | null } | null | undefined): NewDesignFacts['ppeCategory'] | undefined {
  const says = type?.defaultPpeCategory ?? (fixed?.ppeCategory === 'NOT_PPE' ? 'NOT_PPE' : undefined)
  return says !== undefined && declaredNo({ productType: type?.productType ?? fixed?.productType ?? 'OTHER', name }, says, type?.name ?? fixed?.typeName) !== null ? undefined : says
}

/** The words of a new design's picture that could not be used (the design is made; the picture is said in words). */
export const NEW_DESIGN_PICTURE_WORDS = Object.freeze({
  NOT_A_DRAFT_PICTURE: { it: 'Scegliete un’immagine (JPEG, PNG o WebP) di una delle vostre bozze.', en: 'Pick a picture (JPEG, PNG or WebP) of one of your drafts.' },
  NO_KIND: { it: 'Scegliete il tipo del nuovo design.', en: 'Choose the kind of the new design.' },
  KIND_NOT_FOUND: { it: 'Scegliete uno dei tipi della fabbrica.', en: 'Choose one of the factory’s kinds.' },
})
