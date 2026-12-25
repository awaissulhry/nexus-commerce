/**
 * "What went wrong?": the answers a buyer can press and what would help, in the five languages of the page. The page sends the
 * key; the chat shows the words the buyer pressed, and their English line for the team.
 * (The page's own copy of these words: apps/web/src/app/_outside/buyerWords.ts. A test holds the two together.)
 */
import type { MessageTopic } from '@nexus/shared/messages'
import type { BuyerLanguage } from './buyer-language.js'

export const REASONS = ['SIZE', 'LATE', 'BROKEN', 'PHOTO', 'WRONG_ITEM', 'OTHER'] as const
export const WISHES = ['SIZE', 'MONEY', 'ANSWER', 'NOTHING'] as const
export type Reason = (typeof REASONS)[number]
export type Wish = (typeof WISHES)[number]

interface AnswerWords { reasons: Record<Reason, string>; wishes: Record<Wish, string>; wish: string; photo: string }
export const ANSWER_WORDS: Record<BuyerLanguage, AnswerWords> = {
  en: { reasons: { SIZE: 'Wrong size', LATE: 'Came late', BROKEN: 'Broken', PHOTO: 'Not like the photo', WRONG_ITEM: 'Wrong item', OTHER: 'Something else' }, wishes: { SIZE: 'Another size', MONEY: 'Money back', ANSWER: 'An answer', NOTHING: 'Nothing, only tell you' }, wish: 'What would help', photo: 'A photo' },
  it: { reasons: { SIZE: 'Taglia sbagliata', LATE: 'Arrivato tardi', BROKEN: 'Rotto', PHOTO: 'Diverso dalla foto', WRONG_ITEM: 'Articolo sbagliato', OTHER: 'Altro' }, wishes: { SIZE: 'Un’altra taglia', MONEY: 'Il rimborso', ANSWER: 'Una risposta', NOTHING: 'Niente, volevo solo dirlo' }, wish: 'Che cosa desidera', photo: 'Una foto' },
  de: { reasons: { SIZE: 'Falsche Größe', LATE: 'Kam zu spät', BROKEN: 'Kaputt', PHOTO: 'Nicht wie auf dem Foto', WRONG_ITEM: 'Falscher Artikel', OTHER: 'Etwas anderes' }, wishes: { SIZE: 'Andere Größe', MONEY: 'Geld zurück', ANSWER: 'Eine Antwort', NOTHING: 'Nichts, nur Bescheid sagen' }, wish: 'Wunsch', photo: 'Ein Foto' },
  fr: { reasons: { SIZE: 'Mauvaise taille', LATE: 'Arrivé en retard', BROKEN: 'Cassé', PHOTO: 'Pas comme sur la photo', WRONG_ITEM: 'Mauvais article', OTHER: 'Autre chose' }, wishes: { SIZE: 'Une autre taille', MONEY: 'Un remboursement', ANSWER: 'Une réponse', NOTHING: 'Rien, je voulais juste le dire' }, wish: 'Souhait', photo: 'Une photo' },
  es: { reasons: { SIZE: 'Talla equivocada', LATE: 'Llegó tarde', BROKEN: 'Roto', PHOTO: 'No es como en la foto', WRONG_ITEM: 'Artículo equivocado', OTHER: 'Otra cosa' }, wishes: { SIZE: 'Otra talla', MONEY: 'El reembolso', ANSWER: 'Una respuesta', NOTHING: 'Nada, solo quería decirlo' }, wish: 'Qué desea', photo: 'Una foto' },
}
/** What the chat is about, by the button that was pressed. "Something else": the words themselves say it. */
export const TOPIC_OF: Record<Reason, MessageTopic | null> = { SIZE: 'SIZE', LATE: 'DELIVERY', BROKEN: 'PROBLEM', PHOTO: 'PROBLEM', WRONG_ITEM: 'PROBLEM', OTHER: null }

export interface PressedAnswer { reason: Reason | null; wish: Wish | null; words: string }
/** The message as it stands in the chat: what was pressed first, then the buyer's own words. Empty when nothing was said. */
export function answerText({ reason, wish, words }: PressedAnswer, language: BuyerLanguage): string {
  const say = ANSWER_WORDS[language]
  const pressed = [reason && `${say.reasons[reason]}.`, wish && `${say.wish}: ${say.wishes[wish]}.`].filter(Boolean).join(' ')
  return [pressed, words].filter(Boolean).join('\n\n')
}
