/**
 * Returns — short sentences that a buyer reads, in the five languages of our texts: who pays the way back, and the ready reasons for
 * a "no". The team sees the English; the buyer gets their own language. Pure.
 *
 * A reason that a person typed goes out as it was typed: nobody translates it by guessing. The window says in which language the
 * buyer reads.
 */
type Words = Record<'it' | 'de' | 'fr' | 'es' | 'en', string>

export const PAYS_WORDS: Record<keyof Words, Record<'US' | 'BUYER', string>> = {
  en: { US: 'The return costs you nothing.', BUYER: 'You pay the cost of the return.' },
  it: { US: 'Il reso per lei è gratuito.', BUYER: 'Le spese di restituzione sono a suo carico.' },
  de: { US: 'Die Rücksendung ist für Sie kostenlos.', BUYER: 'Die Kosten der Rücksendung tragen Sie.' },
  fr: { US: 'Le retour est gratuit pour vous.', BUYER: 'Les frais de retour sont à votre charge.' },
  es: { US: 'La devolución es gratis para usted.', BUYER: 'Los gastos de devolución corren por su cuenta.' },
}

/** The four ready reasons of the window "Say no" (web returns/_asks/Answer.tsx shows the English ones). */
export const REFUSALS: readonly Words[] = [
  { en: 'The days to send it back are over.', it: 'Il termine per il reso è scaduto.', de: 'Die Frist für die Rückgabe ist abgelaufen.', fr: 'Le délai de retour est dépassé.', es: 'El plazo de devolución ha terminado.' },
  { en: 'It was worn, not only tried on.', it: 'L’articolo è stato usato, non solo provato.', de: 'Der Artikel wurde getragen, nicht nur anprobiert.', fr: 'L’article a été porté, et pas seulement essayé.', es: 'El artículo se ha usado, no solo probado.' },
  { en: 'It was not bought from us.', it: 'L’articolo non è stato acquistato da noi.', de: 'Der Artikel wurde nicht bei uns gekauft.', fr: 'L’article n’a pas été acheté chez nous.', es: 'El artículo no se compró en nuestra tienda.' },
  { en: 'It is a sealed product that was opened.', it: 'È un prodotto sigillato che è stato aperto.', de: 'Es ist ein versiegelter Artikel, der geöffnet wurde.', fr: 'C’est un produit scellé qui a été ouvert.', es: 'Es un producto precintado que se ha abierto.' },
]
const same = (text: string) => text.trim().replace(/[.\s]+$/, '').toLowerCase()
/** A ready reason in the language of the buyer; anything a person typed stays as it is. */
export const refusalIn = (reason: string, language: keyof Words): string => REFUSALS.find((r) => same(r.en) === same(reason))?.[language] ?? reason
