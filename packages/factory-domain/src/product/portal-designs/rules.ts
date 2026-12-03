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
