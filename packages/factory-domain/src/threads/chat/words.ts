/**
 * The chat's server words (owr- S1 THE CHAT; LF2 plan/S1-contract.md § 0 "Errors": EN + IT here). The portal's Italian says "voi";
 * the office's is impersonal. Refusals ride as `{ message, issues: [{ path: 'refusal/<CODE>', message }] }` (DomainError). The web
 * draws its own screen words (messages/<locale>/**); these are only what the API itself says.
 */

export interface ChatWords {
  readonly en: string
  readonly it: string
}

export const CHAT_WORDS = Object.freeze({
  /** Out of reach: an unknown id, another customer's, a group outside D2 (a), an order behind the order wall, a draft for the office. */
  CHAT_NOT_FOUND: { en: 'Chat not found.', it: 'Chat non trovata.' },
  /** A write on a deleted group (409 refusal/GROUP_DELETED). */
  GROUP_DELETED: { en: 'This group was deleted.', it: 'Questo gruppo è stato eliminato.' },
} satisfies Record<string, ChatWords>)

/**
 * The role slot of a hidden factory face (a factory person not given to the customer, a system or nameless author): the web draws
 * "The factory" from `hidden`; this pair fills only the role. Until S2 exports its role words (modules/sales/portal-orders
 * factory-people.ts ROLE_WORDS: LF2/shared-asks.md), every factory face's role is this pair too.
 */
export const FACTORY_ROLE: ChatWords = Object.freeze({ en: 'The factory', it: 'La fabbrica' })

// ---- owr-s1-3 (S1 THE CHAT, server B; search, @ mentions, voice, "For the floor"): refusals whose Italian differs per door — the office's
// says "tu", the portal's "voi" (the brief's words); the English is the same. None names another customer, a person or a chat the
// reader does not read. The voice cap's words (TOO_MANY_VOICE) live beside TOO_MANY_FILES in ../partner/uploads.ts.
export type ChatDoor = 'office' | 'portal'

export const CHAT_DOOR_WORDS = Object.freeze({
  SEARCH_EMPTY: {
    office: { en: 'Type at least 2 letters, or pick a kind or a person.', it: 'Scrivi almeno 2 lettere, o scegli un tipo o una persona.' },
    portal: { en: 'Type at least 2 letters, or pick a kind or a person.', it: 'Scrivete almeno 2 lettere, o scegliete un tipo o una persona.' },
  },
  MENTION_NOT_IN_CHAT: {
    office: { en: 'Not in the list? Add the person first.', it: 'Non è nella lista? Aggiungi prima la persona.' },
    portal: { en: 'Not in the list? Add the person first.', it: 'Non è nella lista? Aggiungete prima la persona.' },
  },
  VOICE_TOO_LONG: {
    office: { en: 'A voice message runs at most 120 seconds.', it: 'Un messaggio vocale dura al massimo 120 secondi.' },
    portal: { en: 'A voice message runs at most 120 seconds.', it: 'Un messaggio vocale dura al massimo 120 secondi.' },
  },
  // The office's only ("For the floor" is written from the office order chat; the portal never reaches a work order).
  NO_WORK_ORDER: {
    office: { en: 'This order has no work order yet: the floor reads nothing of it.', it: 'Questo ordine non ha ancora un ordine di lavoro: il reparto non ne legge nulla.' },
    portal: { en: 'This order has no work order yet: the floor reads nothing of it.', it: 'Questo ordine non ha ancora un ordine di lavoro: il reparto non ne legge nulla.' },
  },
  PICK_WORK_ORDER: {
    office: { en: 'This order has several work orders: pick the one for the floor.', it: 'Questo ordine ha più ordini di lavoro: scegli quello per il reparto.' },
    portal: { en: 'This order has several work orders: pick the one for the floor.', it: 'Questo ordine ha più ordini di lavoro: scegli quello per il reparto.' },
  },
} satisfies Record<string, Record<ChatDoor, ChatWords>>)
export type ChatDoorRefusal = keyof typeof CHAT_DOOR_WORDS

/** A door refusal's words in a language ('en', else Italian: the factory's own language). */
export function chatDoorWords(code: ChatDoorRefusal, door: ChatDoor, locale: string | null | undefined): string {
  const words = CHAT_DOOR_WORDS[code][door]
  return locale === 'en' ? words.en : words.it
}
// ---- end owr-s1-3
