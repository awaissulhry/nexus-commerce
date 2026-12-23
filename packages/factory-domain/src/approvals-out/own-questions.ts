import { priceQuestion } from '../sales/order-price/rules'
import { inLanguage } from '../threads/two-languages'

/**
 * The questions the app writes itself (nobody typed them): kept in the language of the customer's card, read in the language of whoever reads them,
 * on both sides. A design's question holds both languages from the start (threads/two-languages). A question a person typed stays as it was typed.
 */

/** "We changed your order": the question of a changed order, by its revision. */
export const revisedQuestion = (revision: number, language: string | null): string =>
  language === 'it' ? `Abbiamo cambiato il vostro ordine (versione ${revision}). Accettate la nuova versione?` : `We changed your order (version ${revision}). Do you accept the new version?`

const REVISED = /^(?:Abbiamo cambiato il vostro ordine \((?:versione|revisione)|We changed your order \((?:version|revision)) (\d+)\)\./ // "revision": asked before the word was "version"

export function questionIn(asked: string, locale: 'it' | 'en'): string {
  const question = inLanguage(asked, locale)
  if (question === priceQuestion('it') || question === priceQuestion('en')) return priceQuestion(locale)
  const revision = REVISED.exec(question)?.[1]
  return revision !== undefined && [revisedQuestion(Number(revision), 'it'), revisedQuestion(Number(revision), 'en')].includes(question.replace(/\(revision(e?) /, '(version$1 ')) ? revisedQuestion(Number(revision), locale) : question
}
