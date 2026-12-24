/** The search over a size: its SKU, its name or its barcode. One rule for the list's filter and for the hint on the row. */
export const sizeSearch = (search: string) => ({
  deletedAt: null,
  OR: [
    { sku: { contains: search, mode: 'insensitive' as const } },
    { name: { contains: search, mode: 'insensitive' as const } },
    { gtin: { contains: search } },
  ],
})
