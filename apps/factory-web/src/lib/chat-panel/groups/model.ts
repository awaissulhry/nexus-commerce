import type { ChatDoor } from '../door'
import type { Face } from '../model'

/**
 * owr-s1-6 step 6.1 — NEW GROUP, the pure part (prototype chat.js:108-113 `chatList` form, core.js:674 `topicNew`; css v2.css:503,
 * :695-697): who sees the button, the name rule (trimmed 1–60, contract § 3 `GROUP_NAME`), the picks (a person chip toggles), what the
 * form sends, and the words of each refusal. No React, no call.
 */

/** BASE-LANDED's rights (the server refuses anyway): the office's `threads.groups.manageOwn` (sales + owner) — the owner's
 * `threads.groups.manage` also opens it; the portal's `portal.chatGroups.manage` (the buyer; an admin follows). owr-s1-c5 (finish audit
 * CHAT row 10, P chat.js:112): every other customer person holds `portal.chatGroups.start` — New group with only a name. */
export const OFFICE_GROUP_RIGHTS = ['threads.groups.manageOwn', 'threads.groups.manage'] as const
export const PORTAL_GROUP_RIGHT = 'portal.chatGroups.manage'
export const PORTAL_GROUP_START_RIGHT = 'portal.chatGroups.start'

/** The list head's "New group" shows only for a reader who may make a group (never on the floor: the floor has no groups). */
export function mayMakeGroups(door: ChatDoor, permissions: readonly string[]): boolean {
  if (door === 'floor') return false
  if (door === 'portal') return permissions.includes(PORTAL_GROUP_RIGHT) || permissions.includes(PORTAL_GROUP_START_RIGHT)
  return OFFICE_GROUP_RIGHTS.some((right) => permissions.includes(right))
}

/**
 * Whether the New group form shows "Who is in it?" (P chat.js:110: the owner, sales and the customer's buyer). The office: every reader
 * who makes groups; the portal: the buyer only — anyone else starts a group with only themselves in it (owr-s1-c5).
 */
export function mayPickPeople(door: ChatDoor, permissions: readonly string[]): boolean {
  if (door === 'floor') return false
  if (door === 'portal') return permissions.includes(PORTAL_GROUP_RIGHT)
  return mayMakeGroups(door, permissions)
}

export const GROUP_NAME_MAX = 60
/** The name as it is sent: trimmed, inner runs of spaces kept as one. */
export const groupNameOf = (typed: string): string => typed.trim().replace(/\s+/g, ' ')
/** A name the server takes: 1–60 characters once trimmed. */
export const nameOk = (typed: string): boolean => {
  const name = groupNameOf(typed)
  return name.length >= 1 && [...name].length <= GROUP_NAME_MAX
}

/** A person chip pressed: in the picks it goes out, else it goes in (order kept). */
export function togglePick(picks: readonly string[], userId: string): string[] {
  return picks.includes(userId) ? picks.filter((id) => id !== userId) : [...picks, userId]
}

/**
 * The chips of "Who is in it?": the pick list minus the reader (the maker is in by itself) and minus a hidden face (the server never
 * lists one; a face with no id cannot be picked).
 */
export function chipsOf(pick: readonly Face[]): Face[] {
  return pick.filter((face) => !face.you && !face.hidden && face.userId !== null)
}

/** Only picks that are still on the pick list are sent (a customer change drops the old customer's people). */
export function picksToSend(picks: readonly string[], pick: readonly Face[]): string[] {
  const allowed = new Set(chipsOf(pick).map((face) => face.userId as string))
  return picks.filter((id) => allowed.has(id)).slice(0, 50)
}

/** A customer of the office's Customer select (`GET /parties?role=CUSTOMER,BRAND&status=ACTIVE`). */
export interface CustomerOption {
  readonly id: string
  readonly name: string
}

/** The form's state, as the view draws it. */
export interface NewGroupState {
  readonly door: ChatDoor
  /** Office only: the customers to pick from; null while they are read. */
  readonly customers: readonly CustomerOption[] | null
  readonly partyId: string | null
  readonly name: string
  /** The pick list of the chosen customer (portal: its own); null while it is read; 'failed' when the read failed. */
  readonly pick: readonly Face[] | null | 'failed'
  readonly picks: readonly string[]
  readonly busy: boolean
  /** The words key of the last refusal (or a failed read), shown under the row. */
  readonly refusal: string | null
}

/** Start is held while the name is empty, while the office has no customer, or while a start runs. Its reason, as a words key. */
export function startHeld(state: Pick<NewGroupState, 'door' | 'partyId' | 'name' | 'busy'>): string | null {
  if (state.busy) return 'groups.busy'
  if (state.door === 'office' && !state.partyId) return 'groups.pickCustomer'
  if (!nameOk(state.name)) return 'groups.nameNeeded'
  return null
}

/** What Start sends (contract § 3): the office names the customer; the portal never (its own party). */
export function startBody(state: Pick<NewGroupState, 'door' | 'partyId' | 'name' | 'picks' | 'pick'>): { readonly partyId?: string; readonly name: string; readonly people: readonly string[] } {
  const people = picksToSend(state.picks, Array.isArray(state.pick) ? state.pick : [])
  const name = groupNameOf(state.name)
  return state.door === 'office' ? { partyId: state.partyId ?? '', name, people } : { name, people }
}

/** The words of a refusal of POST /chat/groups (contract § 3), as this screen says them. */
export function startRefusalKey(code: string | null): string {
  switch (code) {
    case 'GROUP_NAME':
      return 'groups.refused.name'
    case 'NOT_IN_PICK_LIST':
      return 'groups.refused.notInPickList'
    case 'NOT_FOUND':
      return 'groups.refused.customer'
    default:
      return 'groups.refused.other'
  }
}

/** This part's own words (`messages/<locale>/chat-groups.json`). */
export const CHAT_GROUPS_NS = 'chat-groups'
