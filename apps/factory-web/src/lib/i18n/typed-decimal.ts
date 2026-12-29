import type { Locale } from './locales'

/**
 * A number a person types: kept with a point, as the server takes it, and shown with the mark of their language. A field that kept what it shows would
 * turn the comma an Italian types into a point under their fingers.
 */
export const typedPlain = (text: string): string => text.replace(',', '.')
export const typedShown = (plain: string, locale: Locale): string => (locale === 'it' ? plain.replace('.', ',') : plain)
