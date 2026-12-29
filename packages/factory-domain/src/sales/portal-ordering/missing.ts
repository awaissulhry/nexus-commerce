/**
 * What a product of our range can lack before a customer finds it: it is not in use, no colour of it has a size in use, or it has no price for
 * them. In the order they are put right.
 */
export const MISSING_THINGS = ['NOT_IN_USE', 'NO_SIZES', 'NO_PRICE'] as const
export type MissingThing = (typeof MISSING_THINGS)[number]
