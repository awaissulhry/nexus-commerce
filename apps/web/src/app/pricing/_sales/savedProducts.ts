/**
 * A window that is opened with saved products: a rule, a sale, "Buy more", a planned price. It finds them in the list of Prices.
 * What it does not find is `lost`: it is shown and it stays saved, for a list that is empty or too short says something else than
 * the person did (an empty list of a rule was "all products", 27 December 2026). Pure: `savedProducts.vitest.test.ts`.
 */
import type { PriceRow } from '../_lib/answers'
import { nameOfSize } from '../_lib/model'
import { many } from '../_lib/words'
import { pickedOf, type PickedProduct } from './ProductPicker'

export interface Saved { products: PickedProduct[]; /** Ids (of "Buy more": SKUs) that are not in the list any more. */ lost: string[] }
const sizesOf = (row: PriceRow, sizes: PriceRow['sizes']): PickedProduct[] => sizes.map((z) => ({ ...pickedOf(row), id: z.productId, size: nameOfSize(z), sizes: 1 }))

/** `whole`: all sizes of a product that were saved one by one are shown as the product. A rule keeps them one by one: a size that comes later is not in it. */
export function savedProducts(ids: readonly string[], rows: readonly PriceRow[], whole = true): Saved {
  const wanted = new Set(ids), found = new Set<string>()
  const products = rows.flatMap((r): PickedProduct[] => {
    if (wanted.has(r.key) || wanted.has(r.familyId)) { for (const id of [r.key, r.familyId, ...r.sizes.map((z) => z.productId)]) found.add(id); return [pickedOf(r)] }
    const sizes = r.sizes.filter((z) => wanted.has(z.productId))
    for (const z of sizes) found.add(z.productId)
    return !sizes.length ? [] : whole && sizes.length === r.sizes.length ? [pickedOf(r)] : sizesOf(r, sizes)
  })
  return { products, lost: [...wanted].filter((id) => !found.has(id)) }
}

/** "Buy more" keeps the SKUs of sizes, letter for letter. */
export function savedSkus(skus: readonly string[], rows: readonly PriceRow[]): Saved {
  const wanted = new Set(skus), found = new Set<string>()
  const products = rows.flatMap((r) => { const sizes = r.sizes.filter((z) => wanted.has(z.sku)); for (const z of sizes) found.add(z.sku); return r.sizes.length === 1 && sizes.length ? [pickedOf(r)] : sizesOf(r, sizes) })
  return { products, lost: [...wanted].filter((sku) => !found.has(sku)) }
}

export const lostWords = (n: number, what = 'product'): string => `${many(n, `${what} is`, `${what}s are`)} not in this list any more`
