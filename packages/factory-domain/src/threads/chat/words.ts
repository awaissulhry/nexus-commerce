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

/** The two doors a refusal is said in: the office (Italian impersonal or "tu") and the portal (Italian "voi"). */
export interface DoorWords {
  readonly office: ChatWords
  readonly portal: ChatWords
}
const both = (words: ChatWords): DoorWords => ({ office: words, portal: words })

/**
 * owr-s1-2 (groups, people, delete for everyone / for me): the refusals of the chat's writes, at `refusal/<CODE>`, in both doors' words
 * (the brief's table: office and portal words where they differ). The office answers in English (the API's words); the portal in the
 * person's own language.
 */
export const CHAT_REFUSALS = Object.freeze({
  GROUP_NAME: both({ en: 'The name of a group has 1 to 60 characters.', it: 'Il nome di un gruppo ha da 1 a 60 caratteri.' }),
  NOT_IN_PICK_LIST: {
    office: { en: "Pick only from the customer's people and the factory people the owner gave to this customer.", it: 'Scegli solo tra le persone del cliente e le persone della fabbrica che il titolare ha dato a questo cliente.' },
    portal: { en: 'Pick only from your own people and the factory people the owner gave to your brand.', it: 'Scegliete solo tra le vostre persone e le persone della fabbrica che il titolare ha dato al vostro marchio.' },
  },
  NOT_YOUR_GROUP: both({ en: 'Only the person who made this group, or the owner, changes it.', it: 'Solo chi ha creato il gruppo, o il titolare, lo cambia.' }),
  GROUP_FACTORY_WROTE: both({ en: 'You can delete your group only before the factory writes in it.', it: 'Potete eliminare il vostro gruppo solo prima che la fabbrica ci scriva.' }),
  GROUP_PHOTO: {
    office: { en: 'Pick a photo of this group.', it: 'Scegli una foto di questo gruppo.' },
    portal: { en: 'Pick a photo of this group.', it: 'Scegliete una foto di questo gruppo.' },
  },
  MAKER_STAYS: both({ en: 'The person who made the group stays in it.', it: 'Chi ha creato il gruppo resta nel gruppo.' }),
  GENERAL_HAS_EVERYBODY: {
    office: { en: 'Everybody of this customer is in the general chat.', it: 'Tutte le persone di questo cliente sono nella chat generale.' },
    portal: { en: 'Everybody of your brand is in the general chat.', it: 'Tutte le persone del vostro marchio sono nella chat generale.' },
  },
  DELETE_OWN_ONLY: both({ en: 'You can delete for everyone only your own messages.', it: 'Potete eliminare per tutti solo i vostri messaggi.' }),
  SYSTEM_LINE: both({ en: 'This line cannot be deleted.', it: 'Questa riga non si può eliminare.' }),
  GROUP_DELETED: both(CHAT_WORDS.GROUP_DELETED),
  // ---- session 5 (Owner round 2026-12-17, N23; Q1 = A): a chat with the factory floor is the office's to shape (who is in it, its name,
  // its picture, its deletion), and the floor never reads a price (a customer's words that look like one are refused there).
  BRIDGE_OFFICE_PICKS: {
    office: { en: 'Only the office changes who is in a chat with the factory floor.', it: "Solo l'ufficio cambia chi è in una chat con il reparto." },
    portal: { en: 'The factory keeps who is in this chat with its floor, its name and its picture.', it: 'La fabbrica gestisce chi è in questa chat con il suo reparto, il nome e la foto.' },
  },
  BRIDGE_PRICE: {
    office: { en: 'Factory floor people read this chat: prices go in the order chat.', it: "Le persone del reparto leggono questa chat: i prezzi vanno nella chat dell'ordine." },
    portal: { en: 'Factory floor people read this chat: prices go in the order chat.', it: "Le persone del reparto leggono questa chat: i prezzi vanno nella chat dell'ordine." },
  },
  // The floor reads this chat and an email's answer comes back with no price check: none goes out of it (the portal sends none anyway).
  BRIDGE_NO_MAIL: {
    office: { en: 'No email goes out of a chat with the factory floor. Write in the chat, or send the email from the order.', it: "Da una chat con il reparto non parte nessuna email. Scrivi nella chat, o invia l'email dall'ordine." },
    portal: { en: 'No email goes out of a chat with the factory floor.', it: 'Da una chat con il reparto non parte nessuna email.' },
  },
  // "Show to the brand" · "Show to the floor" (the office only; the portal never asks it).
  BRIDGE_FILE_NOT_READY: both({ en: 'This file cannot be shown: it is not ready, did not pass the check, or was taken out.', it: 'Questo file non si può mostrare: non è pronto, non ha superato il controllo o è stato tolto.' }),
  BRIDGE_FILE_NOT_WAITING: both({ en: 'This file does not wait for the office.', it: "Questo file non aspetta l'ufficio." }),
  BRIDGE_FILE_OTHERS: both({ en: "This file comes from another customer's record: it is never shown here.", it: 'Questo file viene dal record di un altro cliente: qui non si mostra mai.' }),
  // ---- end session 5
  // ---- next round PR-11 (D2 = A): "Hide from the brand" · "Hide from the floor", the way back of Show (the office only).
  BRIDGE_HIDE_NOT_READY: both({ en: 'This file cannot be hidden now: it is not ready, did not pass the check, or was taken out.', it: 'Questo file ora non si può nascondere: non è pronto, non ha superato il controllo o è stato tolto.' }),
  BRIDGE_FILE_BRANDS_OWN: both({ en: 'The customer sent this file: it stays with the customer.', it: 'Il cliente ha inviato questo file: resta al cliente.' }),
  BRIDGE_FILE_FLOORS_OWN: both({ en: 'The floor sent this file: it stays with the floor.', it: 'Il reparto ha inviato questo file: resta al reparto.' }),
  BRIDGE_FILE_NOT_SHOWN_HERE: both({ en: 'Only a paper shown in this chat is hidden here. Photos and voice messages reach everybody in the chat.', it: 'Qui si nasconde solo un documento mostrato in questa chat. Foto e messaggi vocali arrivano a tutti nella chat.' }),
  // ---- end PR-11
} satisfies Record<string, DoorWords>)
export type ChatRefusalCode = keyof typeof CHAT_REFUSALS

/** The words of a delete that came after the e-mail went out (the answer's `words`; the lead's settle keeps the short line). */
// owr-s1-11: "email", never "e-mail" (the word rule; the web's del.mailed since owr-s1-10b).
export const MAILED_WORDS: ChatWords = Object.freeze({ en: 'The email was sent already.', it: "L'email è già stata inviata." })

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
  WORK_ORDER_OVER: {
    office: { en: 'This work is finished: the floor reads no new note about it.', it: 'Questo lavoro è finito: il reparto non legge più note nuove.' },
    portal: { en: 'This work is finished: the floor reads no new note about it.', it: 'Questo lavoro è finito: il reparto non legge più note nuove.' },
  },
  BASKET_GONE: {
    office: { en: 'This basket is finished or gone: pick another one.', it: 'Questo cesto è finito o non c’è più: scegline un altro.' },
    portal: { en: 'This basket is finished or gone: pick another one.', it: 'Questo cesto è finito o non c’è più: scegline un altro.' },
  },
  ALREADY_WENT: {
    office: { en: 'It went already. You can delete it for everyone.', it: 'È già partito. Puoi eliminarlo per tutti.' },
    portal: { en: 'It went already. You can delete it for everyone.', it: 'È già partito. Potete eliminarlo per tutti.' },
  },
  NO_SHARE_RIGHT: {
    office: { en: 'Showing this file to the customer needs the right to share files. Ask a colleague who has it.', it: 'Per mostrare questo file al cliente serve il diritto di condividere i file. Chiedi a un collega che lo ha.' },
    portal: { en: 'Showing this file to the customer needs the right to share files. Ask a colleague who has it.', it: 'Per mostrare questo file al cliente serve il diritto di condividere i file. Chiedete a un collega che lo ha.' },
  },
  SAME_FILE_HERE: {
    office: { en: 'The same file is in the factory already, so it does not go out as a new one. Ask a colleague who may share files.', it: 'Lo stesso file è già in fabbrica, quindi non parte come file nuovo. Chiedi a un collega che può condividere i file.' },
    portal: { en: 'The same file is in the factory already, so it does not go out as a new one. Ask a colleague who may share files.', it: 'Lo stesso file è già in fabbrica, quindi non parte come file nuovo. Chiedete a un collega che può condividere i file.' },
  },
  SAME_FILE_ASK: {
    office: { en: 'The same file is in the factory already. Is it right for this customer?', it: 'Lo stesso file è già in fabbrica. È giusto per questo cliente?' },
    portal: { en: 'The same file is in the factory already. Is it right for this customer?', it: 'Lo stesso file è già in fabbrica. È giusto per questo cliente?' },
  },
  PICTURE_STAYS: {
    office: { en: 'The customer cannot open this picture: its type keeps the place and the camera it was taken with (HEIC, for example). Send it as a JPEG or a PNG.', it: 'Il cliente non può aprire questa immagine: il suo tipo conserva il luogo e la fotocamera dello scatto (per esempio HEIC). Inviala come JPEG o PNG.' },
    portal: { en: 'The customer cannot open this picture: its type keeps the place and the camera it was taken with (HEIC, for example). Send it as a JPEG or a PNG.', it: 'Il cliente non può aprire questa immagine: il suo tipo conserva il luogo e la fotocamera dello scatto (per esempio HEIC). Inviatela come JPEG o PNG.' },
  },
  FLOOR_FILE_STAYS: {
    office: { en: 'A file with prices, a person’s measurements or a photo of a person’s body stays in the office: the floor never gets it.', it: 'Un file con prezzi, con le misure di una persona o con una foto del suo corpo resta in ufficio: il reparto non lo riceve mai.' },
    portal: { en: 'A file with prices, a person’s measurements or a photo of a person’s body stays in the office: the floor never gets it.', it: 'Un file con prezzi, con le misure di una persona o con una foto del suo corpo resta in ufficio: il reparto non lo riceve mai.' },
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
