import { withMentionWords, type MentionPerson } from '../../record-thread/helpers/model'
import type { ChatPeople } from '../index'

/**
 * owr-s1-7b step 7.2 (S1-contract § 4 "Mentions"; prototype chat.js:132-138) — the pure part of the chat's @: who of a chat a message the
 * customer reads may name. The server checks every id against THE people read of the chat (`mentionable`) and refuses anyone else
 * (400 refusal/MENTION_NOT_IN_CHAT, nothing written); the web offers no one else, so the refusal stays a race (a person taken out meanwhile).
 */

/** A person of the people read (a face with `madeIt`, `mentionable`, `mayTakeOut`). */
export type MentionFace = ChatPeople['people'][number]

/**
 * The people the @ offers: the read's `mentionable` faces only — never the writer (`you`), never a hidden face ("The factory": no name, no
 * id on the portal), never a face without a user id or a name (nothing the server would take).
 */
export function mentionFacesOf(people: readonly MentionFace[]): MentionFace[] {
  return people.filter((face) => face.mentionable && !face.hidden && !face.you && face.userId !== null && (face.name ?? '').trim() !== '')
}

/**
 * As the box knows them: `id` the user id the server checks, `name` the whole name; owr-s1-31 (the full list's row 3, prototype app.js:108):
 * `word` the first name the @ writes ("@Bianca") when nobody else in this chat has it (helpers' withMentionWords).
 */
export function mentionPeopleOf(faces: readonly MentionFace[]): MentionPerson[] {
  return withMentionWords(faces.flatMap((face) => (face.userId && face.name ? [{ id: face.userId, name: face.name }] : [])))
}

/** The chips' people with their faces (a person no longer in the read is left out). */
export function mentionChipsOf(named: readonly MentionPerson[], faces: readonly MentionFace[]): { readonly person: MentionPerson; readonly face: MentionFace }[] {
  return named.flatMap((person) => {
    const face = faces.find((one) => one.userId === person.id)
    return face ? [{ person, face }] : []
  })
}
