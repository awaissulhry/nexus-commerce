import { wordsOfRefusal, type BothWords, type DomainError } from '@nexus/factory-domain/core/errors'

/**
 * A refusal that does not leave as an error but stands in a good answer (one row of a press on many: "this one was not sent, because …").
 * There the web reads one sentence, so the row says it as the error would have: in both languages, or in the reader's own.
 */
type Refusal = Pick<DomainError, 'message' | 'words' | 'issues'>

/** The refusal in both languages; a sentence that has only one (often the reader's already) stands in both. */
export const saidInBoth = (error: Refusal): BothWords => wordsOfRefusal(error.message, error.words, error.issues) ?? { en: error.message, it: error.message }

/** The refusal as this reader reads it. */
export const saidTo = (error: Refusal, locale: 'it' | 'en'): string => saidInBoth(error)[locale]
