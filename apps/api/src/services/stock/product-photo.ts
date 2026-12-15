/** A product's one list photo: its own first photo, else its family's (a size often has none of its own). */
const FIRST_PHOTO = { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 } as const

/** Spread into a `product.select`. */
export const PRODUCT_PHOTO = { images: FIRST_PHOTO, parent: { select: { images: FIRST_PHOTO } } } as const

type WithPhoto = { images?: Array<{ url: string }> | null; parent?: { images?: Array<{ url: string }> | null } | null }
export const photoUrl = (p: WithPhoto | null | undefined): string | null => p?.images?.[0]?.url ?? p?.parent?.images?.[0]?.url ?? null
