import { FACTORY_ROLE, type ChatWords } from './words'

/**
 * THE one face rule of the chat (owr- S1 THE CHAT, owr-s1-1 step 2; LF2 plan/S1-contract.md § 0 "The face rule", § 1 Face; the walls
 * "a factory person NOT given to the brand shows as 'The factory' on the portal" and "never a floor person on the portal"). Pure:
 * the API (platform/threads/chat/faces.ts facesOf) reads the people; this file decides what each reader sees of them.
 *
 *   the office    every office and portal person by name; a portal person's `company` is their customer's name
 *   the portal    its own people by name, their `company` the customer's own name (owr-s1-11: "Buyer · Seed Racing", prototype
 *                 core.js:79-80, chat.js:44 `listFace`); never another customer's person (no face at all); a factory person only when given to the
 *                 customer (an open PartyOfficePerson row: the owner's pool), else HIDDEN — no user id, no name ("The factory"),
 *                 key `factory:<n>`, tone slate, letters F, never mentionable; a factory face's `company` is the factory's name
 *   everybody     a floor person never gets a face (a Worker is no User; a person known to be floor-only is left out); a system
 *                 or nameless author on the portal is a hidden face too
 *
 * The tone is stable per person (from the id), the letters are the name's first letters (D13: no photos).
 */

export const FACE_TONES = ['blue', 'emerald', 'orange', 'pink', 'violet', 'cyan', 'yellow', 'red'] as const
export type FaceTone = (typeof FACE_TONES)[number] | 'slate'
export const FACE_SIDES = ['FACTORY', 'CUSTOMER'] as const
export type FaceSide = (typeof FACE_SIDES)[number]

export interface Face {
  /** Stable in one answer: `u:<userId>` for a named person, `factory:<n>` for a hidden factory person. */
  readonly key: string
  /** Null: a hidden factory person (the portal only). */
  readonly userId: string | null
  /** Null: draw "The factory". */
  readonly name: string | null
  readonly side: FaceSide
  readonly role: ChatWords | null
  readonly company: string | null
  readonly letters: string
  readonly tone: FaceTone
  readonly hidden: boolean
  /** The reader. */
  readonly you: boolean
}

/** A person as the API read them: the facts a face is made of. */
export interface FacePerson {
  readonly userId: string
  readonly name: string
  /** OFFICE: a factory person; PARTNER: a portal person of `partyId`. */
  readonly audience: 'OFFICE' | 'PARTNER'
  readonly partyId: string | null
  /** Known to work on the floor only: never a face. */
  readonly floor?: boolean
  /** The person's role in words (a portal person's role; a factory person's: FACTORY_ROLE until S2's role words are shared). */
  readonly role: ChatWords | null
  /** Given to the portal reader's customer (an open PartyOfficePerson row of that party); read for the portal door only. */
  readonly pooled: boolean
}

export interface FaceReader {
  readonly door: 'OFFICE' | 'PORTAL'
  /** The reader's own person (the session's). */
  readonly userId: string
  /** The portal reader's own customer; null for the office. */
  readonly partyId: string | null
  /** The portal: the factory's company name (a factory face's company). */
  readonly companyName: string | null
  /** Each customer's name by its party id (a portal face's company): the office's customers; the portal's own customer only. */
  readonly customerNames?: ReadonlyMap<string, string>
}

/** A name's letters (1–2, upper case); a name with none: "?". */
export function lettersOf(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter((word) => word !== '')
  if (words.length === 0) return '?'
  const first = words[0]!.charAt(0)
  const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : ''
  return `${first}${last}`.toUpperCase()
}

/** A person's tone, stable for their id. */
export function toneOf(id: string): FaceTone {
  let sum = 0
  for (let index = 0; index < id.length; index += 1) sum = (sum * 31 + id.charCodeAt(index)) % 1_000_003
  return FACE_TONES[sum % FACE_TONES.length]!
}

/** The hidden factory face number `n` (a factory person not given to the customer, a system or nameless author). */
export function hiddenFace(n: number, reader: Pick<FaceReader, 'door' | 'companyName'>): Face {
  return { key: `factory:${n}`, userId: null, name: null, side: 'FACTORY', role: FACTORY_ROLE, company: reader.door === 'PORTAL' ? reader.companyName : null, letters: 'F', tone: 'slate', hidden: true, you: false }
}

/**
 * The face of one person for this reader, or null: no face at all (a floor person; on the portal, another customer's person).
 * `hiddenNumber` gives the number of a hidden face (stable per person in one answer: facesOf numbers them).
 */
export function faceOf(person: FacePerson, reader: FaceReader, hiddenNumber: (userId: string) => number): Face | null {
  if (person.floor === true) return null
  const you = person.userId === reader.userId
  const named = (side: FaceSide, company: string | null, role: ChatWords | null): Face => ({ key: `u:${person.userId}`, userId: person.userId, name: person.name, side, role, company, letters: lettersOf(person.name), tone: toneOf(person.userId), hidden: false, you })
  if (person.audience === 'PARTNER') {
    if (reader.door === 'PORTAL') return person.partyId !== null && person.partyId === reader.partyId ? named('CUSTOMER', reader.customerNames?.get(person.partyId) ?? null, person.role) : null
    return named('CUSTOMER', person.partyId ? (reader.customerNames?.get(person.partyId) ?? null) : null, person.role)
  }
  if (reader.door === 'PORTAL') return person.pooled ? named('FACTORY', reader.companyName, person.role ?? FACTORY_ROLE) : hiddenFace(hiddenNumber(person.userId), reader)
  return named('FACTORY', null, person.role ?? FACTORY_ROLE)
}
