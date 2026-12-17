import { lettersOf, toneOf, type Face } from './faces'
import type { ChatWords } from './words'

/**
 * Session 5 of the Owner round 2026-12-17, wish N23 — the team leader talks with the brand, ALWAYS through the office (Owner pick
 * Q1 = A: ONE chat the office opens, is always in, reads all and can close; the messages go out at once). The chat is a chat group of
 * ONE brand that the office opened WITH the floor (a "floor bridge": factory-db chat.prisma ChatFloorBridge), the floor people in it
 * added by the office under a SHOWN NAME (ChatFloorMember.shownName) — the only name the brand ever reads. Pure rules here:
 *
 *   keys       the floor's chat key `bridge:<groupId>`; a floor person's face key `floor:<member row id>` (never the worker's id)
 *   shown name 1 to 40 characters, trimmed (the database's rule too); the default is role words + the department ("Team leader ·
 *              Cutting"): no personal data unless the office types a name
 *   faces      a floor person as the office and the brand see them: side FACTORY, the shown name, role "Factory floor", no account
 *              (no user id: no profile, never mentionable), never hidden
 *   files      what of a bridge's files reaches the floor: photos and voice messages at once; any other file only when the office
 *              shared it with the floor (its FLOOR mark); a file marked as showing prices never
 * Nothing here reads a database.
 */

export const FLOOR_BRIDGE_LIMITS = Object.freeze({
  /** The shown name's length (ChatFloorMember_guard holds the same). */
  shownName: 40,
  /** The floor people one write adds. */
  floorPeople: 20,
  /** The floor people one pick list gives. */
  pickList: 200,
})

// ---- keys ----------------------------------------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const BRIDGE_KEY_PREFIX = 'bridge:'
export const FLOOR_FACE_PREFIX = 'floor:'

/** The floor's chat key of a bridge. */
export const bridgeKeyOf = (groupId: string): string => `${BRIDGE_KEY_PREFIX}${groupId}`

/** The group of a floor chat key `bridge:<groupId>`, or null (not a bridge's key). */
export function groupIdOfBridgeKey(key: string): string | null {
  if (!key.startsWith(BRIDGE_KEY_PREFIX)) return null
  const id = key.slice(BRIDGE_KEY_PREFIX.length)
  return UUID.test(id) ? id.toLowerCase() : null
}

/** A floor person's face key: their member row's id (never the worker's). */
export const floorFaceKey = (memberId: string): string => `${FLOOR_FACE_PREFIX}${memberId}`

/** Is this a floor person's face key (`floor:<uuid>`)? */
export const isFloorFaceKey = (key: string): boolean => key.startsWith(FLOOR_FACE_PREFIX) && UUID.test(key.slice(FLOOR_FACE_PREFIX.length))

// ---- the shown name --------------------------------------------------------------------------------------------------------------

/** The role words of a floor person's face (the brand's and the office's): "Factory floor". */
export const FLOOR_MEMBER_ROLE: ChatWords = Object.freeze({ en: 'Factory floor', it: 'Reparto' })

/** The default shown name's role words. */
export const TEAM_LEADER_WORDS: ChatWords = Object.freeze({ en: 'Team leader', it: 'Caposquadra' })

/** A shown name as typed: one line, inner spaces as one, no space at either end. */
export function cleanShownName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/** What is wrong with a (cleaned) shown name, in words; null: it may be shown. */
export function shownNameProblem(name: string): string | null {
  if (name.length === 0) return 'Say the name the customer reads for this floor person.'
  if (name.length > FLOOR_BRIDGE_LIMITS.shownName) return `The name the customer reads has at most ${FLOOR_BRIDGE_LIMITS.shownName} characters.`
  return null
}

/**
 * The name the office is offered for a floor person: the role words and their department ("Team leader · Cutting"), cut to the limit;
 * without a department the role words alone. Never the person's own name (the office types one when it wants to).
 */
export function suggestedShownName(department: string | null | undefined, locale: 'en' | 'it' = 'en'): string {
  const role = TEAM_LEADER_WORDS[locale]
  const place = cleanShownName(department ?? '')
  const whole = place ? `${role} · ${place}` : role
  return whole.length <= FLOOR_BRIDGE_LIMITS.shownName ? whole : `${whole.slice(0, FLOOR_BRIDGE_LIMITS.shownName - 1).trimEnd()}…`
}

// ---- the face --------------------------------------------------------------------------------------------------------------------

/**
 * A floor person in a bridge as the office and the brand see them: their shown name, side FACTORY, "Factory floor"; no user id (no
 * account: no profile, never mentionable), never hidden, never "you" (the office and the portal are not on the floor).
 */
export function floorMemberFace(member: { readonly id: string; readonly shownName: string }): Face {
  const key = floorFaceKey(member.id)
  return { key, userId: null, name: member.shownName, side: 'FACTORY', role: FLOOR_MEMBER_ROLE, company: null, letters: lettersOf(member.shownName), tone: toneOf(key), hidden: false, you: false }
}

// ---- files -----------------------------------------------------------------------------------------------------------------------

/**
 * Does a file of a bridge reach its floor people (the Owner's pick in N23: "photos and voice reach the floor at once; other files only
 * after the office ticks Show to the floor")? A photo or a voice message: yes; any other kind: only with its FLOOR mark; a file marked as
 * showing prices: never (the money wall).
 */
export function bridgeFileReachesFloor(file: { readonly kind: string; readonly visibility: readonly string[]; readonly priced: boolean }): boolean {
  if (file.priced) return false
  return file.kind === 'PHOTO' || file.kind === 'AUDIO' || file.visibility.includes('FLOOR')
}
