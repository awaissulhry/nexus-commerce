import type { ReactNode } from 'react'
import { NEW_DESIGN_NAME_MAX } from '@nexus/factory-domain/product/portal-designs/rules'
import { PRODUCT_TYPES, type ProductType } from '@nexus/factory-domain/product/styles/rules'
import type { GridListOption } from '../lines-grid/model'

/**
 * Session 2 PR 2 (N13, N5) — THE product cell, pure: what a line's product is in the grid AND in the orders sheet — a picture (or
 * its kind's sign), a name and a kind word: the factory's own types (`productType.*` of the `products` catalogue), else "Other" and
 * the customer's own words ("cardboard tags 5 × 9 cm"). Its list in the cell: "Your designs" and "The factory's range" (picture +
 * kind), then New… (a name and a kind) and Other (own words) — the lists come from routes scoped to this customer (the brand wall:
 * the host reads the customer's own catalogue, never another brand's products).
 */

export const PRODUCT_CELL_NS = 'product-cell'
export { PRODUCT_TYPES, type ProductType }

/** A product the customer may order: its own design or one of the factory's range. */
export interface ProductChoice {
  readonly id: string
  readonly name: string
  readonly code?: string | null
  readonly kind: ProductType | null
  /** The factory's own name of the kind ("Suit tag"), where the read gives it. */
  readonly kindName?: string | null
  /** The customer's own design (Your designs); false: the factory's range. */
  readonly own: boolean
  readonly picture?: string | null
}

/** What the cell shows: a product of the list (picture, name, kind), or Other with the customer's words, or nothing yet. */
export type ProductFace =
  | { readonly kind: 'product'; readonly name: string; readonly type: ProductType | null; readonly kindName?: string | null; readonly own: boolean | null; readonly picture: string | null }
  | { readonly kind: 'other'; readonly words: string; readonly type: ProductType | null; readonly picture: string | null }
  | { readonly kind: 'none' }

/** The kind's word key in the `products` catalogue ("Race suit" · "Tuta"); null: not known. */
export const kindKeyOf = (type: ProductType | null | undefined): string | null => (type && (PRODUCT_TYPES as readonly string[]).includes(type) ? `productType.${type}` : null)

/** A typed name on the product's own: a product (name or code), else the customer's own words, else nothing. */
export function productFaceOf(line: { readonly product?: { readonly name: string; readonly code?: string | null; readonly type?: ProductType | null; readonly own?: boolean | null; readonly picture?: string | null } | null; readonly words?: string | null; readonly type?: ProductType | null; readonly picture?: string | null }): ProductFace {
  if (line.product) {
    const name = line.product.name.trim() || line.product.code?.trim() || ''
    return { kind: 'product', name, type: line.product.type ?? null, own: line.product.own ?? null, picture: line.product.picture ?? null }
  }
  const words = line.words?.trim() ?? ''
  if (words !== '') return { kind: 'other', words, type: line.type ?? null, picture: line.picture ?? null }
  return { kind: 'none' }
}

/** A product's kind in words: the factory's own name of it ("Suit tag"), else the type's word; "Other" says nothing of a product: none. */
export const productKindWords = (product: { readonly type: ProductType | null; readonly kindName?: string | null }, kindWord: (type: ProductType) => string): string | null => product.kindName?.trim() || (product.type && product.type !== 'OTHER' ? kindWord(product.type) : null)

/**
 * The cell's two lines in words: "Race suit No. 27" over "Your design · Race suit"; Other: the words over "Your words". `owner` (the
 * office's door): the customer's name — its own design reads "Race suit · Seed Racing".
 */
export function faceWords(face: ProductFace, t: (key: string) => string, kindWord: (type: ProductType) => string, owner: string | null = null): { readonly name: string; readonly sub: string } {
  if (face.kind === 'none') return { name: '', sub: '' }
  if (face.kind === 'other') {
    const kind = face.type ? kindWord(face.type) : null
    return { name: face.words, sub: kind ? `${t('sub.yourWords')} · ${kind}` : t('sub.yourWords') }
  }
  const kind = productKindWords(face, kindWord)
  const parts = face.own === null ? [kind] : !face.own ? [t('sub.range'), kind] : owner ? [kind, owner] : [t('sub.yourDesign'), kind]
  return { name: face.name, sub: parts.filter((word): word is string => !!word).join(' · ') }
}

/** The list in the cell: Your designs, then The factory's range (each with its kind), A → Z within each. `leading`: the picture's tile. */
export function productOptionsOf(choices: readonly ProductChoice[], t: (key: string) => string, kindWord: (type: ProductType) => string, leading?: (choice: ProductChoice) => ReactNode): GridListOption[] {
  const byName = (a: ProductChoice, b: ProductChoice) => a.name.localeCompare(b.name)
  const option = (choice: ProductChoice, group: string): GridListOption => {
    const kind = productKindWords({ type: choice.kind, kindName: choice.kindName }, kindWord)
    return {
      value: choice.id,
      label: choice.name.trim() || choice.code || choice.id,
      group,
      ...(kind ? { sub: kind } : {}),
      ...(choice.code ? { searchText: choice.code } : {}),
      ...(leading ? { leading: leading(choice) } : {}),
    }
  }
  return [...choices.filter((choice) => choice.own).sort(byName).map((choice) => option(choice, t('group.own'))), ...choices.filter((choice) => !choice.own).sort(byName).map((choice) => option(choice, t('group.range')))]
}

/** The orders sheet's order row (N13): the first product and how many more — "Race suit No. 27" · "+2 more" (null: one only); null: no product named. */
export function productsSummaryOf(names: readonly string[], t: (key: string, params?: Record<string, string | number>) => string): { readonly first: string; readonly more: string | null } | null {
  const distinct = [...new Set(names.map((name) => name.trim()).filter((name) => name !== ''))]
  if (distinct.length === 0) return null
  return { first: distinct[0]!, more: distinct.length > 1 ? t('summary.more', { count: distinct.length - 1 }) : null }
}

/** A kind a new product may be: one of the factory's own product types (its id), in the reader's words. */
export interface NewProductKind {
  readonly id: string
  readonly words: string
}
/** New… (a small window): a name (1–60) and a kind are enough; the picture if the person wants one. */
export interface NewProduct {
  readonly name: string
  readonly kindId: string
  readonly picture?: File | null
}
export const NEW_PRODUCT_NAME_MAX = NEW_DESIGN_NAME_MAX
/** Why the new product cannot be added yet (a message key), else null. */
export function newProductHeld(draft: { readonly name: string; readonly kindId: string }): string | null {
  if (draft.name.trim() === '') return 'new.needName'
  if (draft.name.trim().length > NEW_PRODUCT_NAME_MAX) return 'new.tooLong'
  if (draft.kindId === '') return 'new.needKind'
  return null
}
