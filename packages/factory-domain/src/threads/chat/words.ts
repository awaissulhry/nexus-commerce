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
