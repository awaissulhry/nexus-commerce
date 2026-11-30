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
} satisfies Record<string, DoorWords>)
export type ChatRefusalCode = keyof typeof CHAT_REFUSALS

/** The words of a delete that came after the e-mail went out (the answer's `words`; the lead's settle keeps the short line). */
export const MAILED_WORDS: ChatWords = Object.freeze({ en: 'The e-mail was sent already.', it: "L'e-mail è già stata inviata." })

/**
 * The role slot of a hidden factory face (a factory person not given to the customer, a system or nameless author): the web draws
 * "The factory" from `hidden`; this pair fills only the role. Until S2 exports its role words (modules/sales/portal-orders
 * factory-people.ts ROLE_WORDS: LF2/shared-asks.md), every factory face's role is this pair too.
 */
export const FACTORY_ROLE: ChatWords = Object.freeze({ en: 'The factory', it: 'La fabbrica' })
