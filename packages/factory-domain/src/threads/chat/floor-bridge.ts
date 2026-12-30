import { said } from '../../core/errors'
import { lettersOf, toneOf, type Face } from './faces'
import type { FloorWords } from './floor-chat'
import type { ChatWords } from './words'

/**
 * Session 5 of the Owner round 2026-12-17, wish N23 — the team leader talks with the brand, ALWAYS through the office (Owner pick
 * Q1 = A: ONE chat the office opens, is always in, reads all and can close; the messages go out at once). The chat is a chat group of
 * ONE brand that the office opened WITH the floor (a "floor bridge": factory-db chat.prisma ChatFloorBridge), the floor people in it
 * added by the office under a SHOWN NAME (ChatFloorMember.shownName) — the only name the brand ever reads. Pure rules here:
 *
 *   keys       the floor's chat key `bridge:<groupId>`; a floor person's face key `floor:<member row id>` (never the worker's id)
 *   shown name 1 to 40 characters, trimmed (the database's rule too); the default is role words + the department ("Team leader ·
 *              Cutting"; a person who leads no team "Floor · Cutting"): no personal data unless the office types a name
 *   faces      a floor person as the office and the brand see them: side FACTORY, the shown name, role "Factory floor", no account
 *              (no user id: no profile, never mentionable), never hidden
 *   files      what of a bridge's files reaches the floor: photos and voice messages at once; any other file only when the office
 *              shared it with the floor (its FLOOR mark); a file marked as showing prices never. The mirror, what of a floor person's
 *              files reaches the BRAND: a photo and a voice message at once; a PAPER (a PDF, a Word or Excel paper, a CSV, a text) waits
 *              for the office (it can show another brand's goods: the brand wall) until the office shares it with the customer; its NAME
 *              never goes: the brand reads every file of the floor under a plain name (sentByTheFloor, floor-chat floorFileName)
 * Nothing here reads a database.
 */

export const FLOOR_BRIDGE_LIMITS = Object.freeze({
  /** The shown name's length (ChatFloorMember_guard holds the same). */
  shownName: 40,
  /** The floor people one write adds. */
  floorPeople: 20,
  /** The floor people one pick list gives (a company's leaders first, then everybody else on its floor). */
  pickList: 1000,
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

/** The default shown name's role words: a person who leads a team. */
export const TEAM_LEADER_WORDS: ChatWords = Object.freeze({ en: 'Team leader', it: 'Capo squadra' })
/** The default shown name's words of a person who leads no team (a representative, a printer …): never "Team leader". */
export const FLOOR_PERSON_WORDS: ChatWords = Object.freeze({ en: 'Floor', it: 'Reparto' })

/** A shown name as typed: one line, inner spaces as one, no space at either end. */
export function cleanShownName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/** What is wrong with a (cleaned) shown name, in words; null: it may be shown. */
export function shownNameProblem(name: string): string | null {
  if (name.length === 0) return said('Say the name the customer reads for this floor person.', 'Scrivi il nome che il cliente legge per questa persona del reparto.')
  if (name.length > FLOOR_BRIDGE_LIMITS.shownName) return said(`The name the customer reads has at most ${FLOOR_BRIDGE_LIMITS.shownName} characters.`, `Il nome che il cliente legge ha al massimo ${FLOOR_BRIDGE_LIMITS.shownName} caratteri.`)
  return null
}

/**
 * The name the office is offered for a floor person: the role words and their department ("Team leader · Cutting"; a person who leads no
 * team "Floor · Cutting"), cut to the limit; without a department the role words alone. Never the person's own name (the office types one
 * when it wants to).
 */
export function suggestedShownName(person: { readonly leads: boolean; readonly department: string | null | undefined }, locale: 'en' | 'it' = 'en'): string {
  const { leads, department } = person
  const role = (leads ? TEAM_LEADER_WORDS : FLOOR_PERSON_WORDS)[locale]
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

/** The kinds that go between the floor and the brand at once, both ways (a photo, a voice message); every other kind waits for the office. */
const goesAtOnce = (kind: string): boolean => kind === 'PHOTO' || kind === 'AUDIO'

/**
 * Does a file of a bridge reach its floor people (the Owner's pick in N23: "photos and voice reach the floor at once; other files only
 * after the office ticks Show to the floor")? A photo or a voice message: yes; any other kind: only with its FLOOR mark; a file marked as
 * showing prices: never (the money wall).
 */
export function bridgeFileReachesFloor(file: { readonly kind: string; readonly visibility: readonly string[]; readonly priced: boolean }): boolean {
  if (file.priced) return false
  return goesAtOnce(file.kind) || file.visibility.includes('FLOOR')
}

/**
 * Who a floor person's file of a bridge is shared with when it is sent (the mirror of bridgeFileReachesFloor): a photo or a voice message
 * with the office, the floor and the brand, at once; a paper with the office and the floor only — a PDF from the floor can show another
 * brand's goods, so the office lets it out ("Show to the brand": the file's PARTNER mark).
 */
export function floorUploadAudiences(kind: string): readonly ('OFFICE' | 'FLOOR' | 'PARTNER')[] {
  return goesAtOnce(kind) ? ['OFFICE', 'FLOOR', 'PARTNER'] : ['OFFICE', 'FLOOR']
}

/**
 * Does a file of a chat with the brand still wait for the office: a paper the floor reads and the brand does not (no PARTNER mark)? Until
 * then the brand is given nothing of it: no name, no size, no id, no count, no download.
 */
export function floorPaperWaits(file: { readonly recordType: string; readonly kind: string; readonly visibility: readonly string[] }): boolean {
  return file.recordType === 'ChatGroup' && !goesAtOnce(file.kind) && file.visibility.includes('FLOOR') && !file.visibility.includes('PARTNER')
}

/**
 * The mirror: does a paper of the brand (or of the office, shared with the brand) still wait for the office before the floor reads it — a
 * paper the brand reads and the floor does not (no FLOOR mark), that shows no prices? The office lets it in with the file's own sharing
 * ("Show to the floor"); until then the floor is told only that a file waits: no name, no size, no id.
 */
export function brandPaperWaits(file: { readonly recordType: string; readonly kind: string; readonly visibility: readonly string[]; readonly priced: boolean }): boolean {
  return file.recordType === 'ChatGroup' && !file.priced && !goesAtOnce(file.kind) && file.visibility.includes('PARTNER') && !file.visibility.includes('FLOOR')
}

/** "Show to the brand" · "Show to the floor": the one step the office does on a waiting paper (POST /chat/bridges/:groupId/files/:fileId/show). */
export const SHOW_TO = ['brand', 'floor'] as const
export type ShowTo = (typeof SHOW_TO)[number]

/**
 * May this file of a chat with the floor be shown to `to` now? SHOW: a paper that waits (the one mark is added). SHOWN: `to` reads it already
 * (nothing is written). NOT_READY: still uploading, held by the virus check, deleted or taken out. PRICED: a file that shows prices never
 * goes to the floor, whoever asks (the money wall). NOT_WAITING: nothing here waits (an office note's own file stays the office's).
 */
export type ShowAnswer = 'SHOW' | 'SHOWN' | 'NOT_READY' | 'PRICED' | 'NOT_WAITING'

export function showAnswer(file: { readonly recordType: string; readonly kind: string; readonly visibility: readonly string[]; readonly priced: boolean; readonly status: string }, to: ShowTo): ShowAnswer {
  if (file.status !== 'AVAILABLE') return 'NOT_READY'
  const brandReads = file.visibility.includes('PARTNER')
  if (to === 'brand') return brandReads ? 'SHOWN' : floorPaperWaits(file) ? 'SHOW' : 'NOT_WAITING'
  if (file.priced) return 'PRICED'
  if (file.visibility.includes('FLOOR') || (brandReads && goesAtOnce(file.kind))) return 'SHOWN'
  return brandPaperWaits(file) ? 'SHOW' : 'NOT_WAITING'
}

// ---- next round PR-11, item D1 (the Owner's answer D2 = A, 2026-12-18): who may Show may Hide — hiding only narrows ------------------

/**
 * Whose a paper of a chat with the floor is, by the author kinds of the messages that carry it (`riders`: the file or its first
 * version): the customer's (a PARTY message), a floor person's (WORKER), the office's (USER); UNKNOWN: on no message of the chat.
 */
export type PaperSide = 'BRAND' | 'FLOOR' | 'OFFICE' | 'UNKNOWN'

export function paperSideOf(riders: readonly string[]): PaperSide {
  if (riders.includes('PARTY')) return 'BRAND'
  if (riders.includes('WORKER')) return 'FLOOR'
  if (riders.includes('USER')) return 'OFFICE'
  return 'UNKNOWN'
}

/**
 * "Hide from the brand" · "Hide from the floor" (POST /chat/bridges/:groupId/files/:fileId/hide): the way back of Show, for the same
 * people. It takes away ONLY the mark Show adds, so the paper waits again and Show works again:
 *
 *   HIDE            a paper that was let through here: `brand` drops the PARTNER mark of a floor person's paper; `floor` drops the
 *                   FLOOR mark of the customer's or the office's paper
 *   HIDDEN          that side does not read it (no mark; a file that shows prices never reaches the floor): nothing is written
 *   NOT_READY       uploading, held by the virus check, deleted or taken out
 *   BRANDS_OWN      the customer sent it: it stays with the customer, never hidden from it
 *   FLOORS_OWN      a floor person sent it: it stays with the floor
 *   NOT_SHOWN_HERE  not a paper Show let through here: a photo or a voice message (they reach everybody at once), the office's own file
 *                   shared with the customer by its message, a file on no message; its sharing is changed on the file (files.manage)
 */
export type HideAnswer = 'HIDE' | 'HIDDEN' | 'NOT_READY' | 'BRANDS_OWN' | 'FLOORS_OWN' | 'NOT_SHOWN_HERE'

export function hideAnswer(file: { readonly recordType: string; readonly kind: string; readonly visibility: readonly string[]; readonly priced: boolean; readonly status: string }, from: ShowTo, side: PaperSide): HideAnswer {
  if (file.status !== 'AVAILABLE') return 'NOT_READY'
  if (from === 'brand' && side === 'BRAND') return 'BRANDS_OWN'
  if (from === 'floor' && side === 'FLOOR') return 'FLOORS_OWN'
  // What Show let through: a floor person's paper to the brand; the brand's or the office's paper to the floor.
  if (from === 'brand' ? side !== 'FLOOR' : side !== 'BRAND' && side !== 'OFFICE') return 'NOT_SHOWN_HERE'
  if (goesAtOnce(file.kind)) return 'NOT_SHOWN_HERE'
  const mark = from === 'brand' ? 'PARTNER' : 'FLOOR'
  if (!file.visibility.includes(mark) || (from === 'floor' && file.priced)) return 'HIDDEN'
  return showAnswer({ ...file, visibility: file.visibility.filter((audience) => audience !== mark) }, from) === 'SHOW' ? 'HIDE' : 'NOT_SHOWN_HERE'
}
// ---- end PR-11 D1

/**
 * Did a floor person send this file of a chat with the brand? `riders` are the author kinds of the messages that carry it: one of them a
 * floor person's (WORKER) → yes, whoever sent it on; on no message yet → yes when the floor has it (its FLOOR mark: only a floor upload,
 * and a version of one, stands so). The brand reads such a file under a plain name (floor-chat floorFileName), the paper the office let
 * out too: the uploaded name can hold another customer. A file of the brand or of the office keeps its own name for the brand.
 */
export function sentByTheFloor(file: { readonly recordType: string; readonly visibility: readonly string[] }, riders: readonly string[]): boolean {
  if (file.recordType !== 'ChatGroup') return false
  return riders.length === 0 ? file.visibility.includes('FLOOR') : riders.includes('WORKER')
}

/** The words of a waiting paper, at each door: the floor (on the leader's own bubble), the office (on the file) and the brand (neutral). */
export const PAPER_WAITS_WORDS: Readonly<{ floor: FloorWords; office: ChatWords; portal: ChatWords }> = Object.freeze({
  floor: {
    en: 'This paper waits for the office. The customer gets it after the office checks it.',
    it: "Questo documento aspetta l'ufficio. Il cliente lo riceve dopo il controllo dell'ufficio.",
    ur: 'یہ کاغذ دفتر کا انتظار کر رہا ہے۔ دفتر کی جانچ کے بعد گاہک کو ملے گا۔',
  },
  office: {
    en: 'The customer does not see this paper yet. Check it, then share it with the customer.',
    it: 'Il cliente non vede ancora questo documento. Controllalo, poi condividilo con il cliente.',
  },
  portal: { en: 'A file waits for the office.', it: "Un file aspetta l'ufficio." },
})
