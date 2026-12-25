/**
 * Money that the server kept back. A person without the right to see it gets the answer WITHOUT that number (the key is not there:
 * apps/api/src/lib/auth/field-filter.ts). `null` is something else: nobody knows the number.
 */
export const HIDDEN_WORD = 'Hidden'
export const HIDDEN_WHY = 'You may not see what things cost us. Ask an owner for the right to see money.'
/** The same in a tile, where the other tiles have one or two short lines. */
export const HIDDEN_HINT = 'ask an owner for the right to see money'

/** Did the server keep this number back? */
export const isHidden = (value: unknown): value is undefined => value === undefined

/** The words of a number that may be kept back: "Hidden", or what the page makes of it. */
export const shownOr = <T,>(value: T | undefined, words: (value: T) => string): string => (value === undefined ? HIDDEN_WORD : words(value))
