/**
 * owr-s1-3 (owr- S1 "the chat": search across chats, @ mentions, voice messages, profiles, "For the floor"; LF2 plan.md § 1 group 2,
 * S1-contract § 4): the server's refusals of these routes, in English and Italian, at `refusal/<CODE>` (apps/factory-api
 * platform/threads/chat/*). The office's Italian says "tu", the portal's says "voi". None of them names another customer, a
 * person or a chat the reader does not read. Pure.
 *
 * A file of its own beside server A's `words.ts` (owr-s1-1/2): the two PRs are built at the same time, and a second new file of the
 * same name would not merge cleanly. The lead may fold both into one file after both landed (the keys do not overlap).
 * The voice cap's words (TOO_MANY_VOICE) live beside TOO_MANY_FILES in ../partner/uploads.ts.
 */

export const CHAT_S3_REFUSALS = ['SEARCH_EMPTY', 'MENTION_NOT_IN_CHAT', 'VOICE_TOO_LONG', 'NO_WORK_ORDER', 'PICK_WORK_ORDER'] as const
export type ChatS3Refusal = (typeof CHAT_S3_REFUSALS)[number]

export type ChatDoor = 'office' | 'portal'

interface Words {
  readonly en: string
  readonly it: string
}

/** Each refusal's words per door (the English is the same on both doors; the Italian is "tu" in the office, "voi" on the portal). */
export const CHAT_S3_WORDS: Readonly<Record<ChatS3Refusal, Readonly<Record<ChatDoor, Words>>>> = Object.freeze({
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
})

/** The words of a refusal for a door, in a language ('en', else Italian: the factory's own language). */
export function chatS3Words(code: ChatS3Refusal, door: ChatDoor, locale: string | null | undefined): string {
  const words = CHAT_S3_WORDS[code][door]
  return locale === 'en' ? words.en : words.it
}
