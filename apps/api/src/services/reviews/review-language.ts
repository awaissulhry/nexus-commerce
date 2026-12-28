/**
 * Reviews — a review's language guessed from its own words, for the rows the AI never read (`Review.language` is filled
 * by the sentiment read at ingest or by "Translate"; older rows, eBay's included, have none). Only to say "Italian (from
 * the text)" and to offer "Translate to English" only for text that is not English — never stored, never sent anywhere.
 *
 * The guess itself lives in packages/shared/message-language.ts since the Messages area reads it too.
 */
export { guessLanguage } from '@nexus/shared/message-language'
