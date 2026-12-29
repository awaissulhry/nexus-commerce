import type { Prisma } from '@prisma/client'

/**
 * What a person types in the search of the products grid: every word counts, in any order ("giacca storm" finds "Giacca moto
 * Storm"), and every sign is only a sign. In the database "%" and "_" stand for anything: "%" found the whole catalogue.
 */
export const searchWords = (search: string): string[] => search.trim().split(/\s+/).filter(Boolean).slice(0, 10).map((word) => word.replace(/[\\%_]/g, '\\$&'))
/** One field or another holds the word: small and big letters are the same, but in a bar code there are none. */
const holds = (word: string, fields: ReadonlyArray<'sku' | 'name' | 'brand'>): Prisma.ProductWhereInput => ({
  OR: [...fields.map((field): Prisma.ProductWhereInput => ({ [field]: { contains: word, mode: 'insensitive' } })), { gtin: { contains: word } }],
})

/** The search over a main product: its SKU, its name, its brand or its barcode. */
export const productSearch = (search: string): Prisma.ProductWhereInput => ({ AND: searchWords(search).map((word) => holds(word, ['sku', 'name', 'brand'])) })
/** The search over a size: its SKU, its name or its barcode. One rule for the list's filter and for the hint on the row. */
export const sizeSearch = (search: string): Prisma.ProductWhereInput => ({ deletedAt: null, AND: searchWords(search).map((word) => holds(word, ['sku', 'name'])) })
