import { priceQuestion } from '../sales/order-price/rules'

/**
 * The questions the app writes itself (nobody typed them): kept in the language of the customer's card, read in the language of whoever reads them,
 * on both sides. A question a person typed stays as it was typed.
 */

/** "We changed your order": the question of a changed order, by its revision. */
export const revisedQuestion = (revision: number, language: string | null): string =>
  language === 'it' ? `Abbiamo cambiato il vostro ordine (revisione ${revision}). Accettate la nuova versione?` : `We changed your order (revision ${revision}). Do you accept the new version?`

const REVISED = /^(?:Abbiamo cambiato il vostro ordine \(revisione|We changed your order \(revision) (\d+)\)\./

export function questionIn(question: string, locale: 'it' | 'en'): string {
  if (question === priceQuestion('it') || question === priceQuestion('en')) return priceQuestion(locale)
  const revision = REVISED.exec(question)?.[1]
  return revision !== undefined && [revisedQuestion(Number(revision), 'it'), revisedQuestion(Number(revision), 'en')].includes(question) ? revisedQuestion(Number(revision), locale) : question
}
