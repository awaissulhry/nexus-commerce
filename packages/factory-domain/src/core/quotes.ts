/**
 * Words that a person typed, inside or after a sentence of ours: word for word and in the quotation marks of the reader's language, because they may be in
 * another language than the sentence. Ours first, theirs after it.
 */
export const inQuoteMarks = (typed: string, locale: 'it' | 'en'): string => (locale === 'it' ? `«${typed.trim()}»` : `“${typed.trim()}”`)
