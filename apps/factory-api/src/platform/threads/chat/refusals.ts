import { DomainError, type ErrorCode } from '@nexus/factory-domain/core/errors'
import { CHAT_REFUSALS, type ChatRefusalCode } from '@nexus/factory-domain/threads/chat/words'

/**
 * The chat writes' refusals (owr- S1 THE CHAT, owr-s1-2; S1-contract § 0 "Errors"): `{ message, issues: [{ path: 'refusal/<CODE>',
 * message }] }` with the words of factory-domain threads/chat/words CHAT_REFUSALS — the office's in English (the API's words), the
 * portal's in the person's language (Italian "voi"). Never a name of another customer.
 */

const CODE_OF: Readonly<Record<ChatRefusalCode, ErrorCode>> = Object.freeze({
  GROUP_NAME: 'validation_failed',
  NOT_IN_PICK_LIST: 'validation_failed',
  NOT_YOUR_GROUP: 'forbidden',
  GROUP_FACTORY_WROTE: 'conflict',
  GROUP_PHOTO: 'validation_failed',
  MAKER_STAYS: 'conflict',
  GENERAL_HAS_EVERYBODY: 'conflict',
  DELETE_OWN_ONLY: 'forbidden',
  SYSTEM_LINE: 'conflict',
  GROUP_DELETED: 'conflict',
  // session 5 (N23): a chat with the floor is the office's to shape; a customer's price words never reach the floor.
  BRIDGE_OFFICE_PICKS: 'conflict',
  BRIDGE_PRICE: 'conflict',
  BRIDGE_NO_MAIL: 'conflict',
  BRIDGE_FILE_NOT_READY: 'conflict',
  BRIDGE_FILE_NOT_WAITING: 'conflict',
  BRIDGE_FILE_OTHERS: 'conflict',
  // next round PR-11 (D2 = A): Hide, the way back of Show.
  BRIDGE_HIDE_NOT_READY: 'conflict',
  BRIDGE_FILE_BRANDS_OWN: 'conflict',
  BRIDGE_FILE_FLOORS_OWN: 'conflict',
  BRIDGE_FILE_NOT_SHOWN_HERE: 'conflict',
})

/** Who is refused: the office, or a portal person in their language. */
export type RefusedDoor = { readonly door: 'OFFICE' } | { readonly door: 'PORTAL'; readonly locale: string | null }

export function chatRefusal(code: ChatRefusalCode, door: RefusedDoor): DomainError {
  const words = door.door === 'PORTAL' ? CHAT_REFUSALS[code].portal : CHAT_REFUSALS[code].office
  const message = door.door === 'PORTAL' && door.locale === 'it' ? words.it : words.en
  return new DomainError(CODE_OF[code], message, [{ path: `refusal/${code}`, message }])
}

export const OFFICE_DOOR: RefusedDoor = Object.freeze({ door: 'OFFICE' })
