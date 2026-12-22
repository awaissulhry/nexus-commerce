import { FLOOR_BRIDGE_LIMITS, cleanShownName, floorFaceKey, isFloorFaceKey } from '@nexus/factory-domain/threads/chat/floor-bridge'
import type { Translate } from '../../i18n/messages'
import { GROUP_NAME_MAX, groupNameOf, nameOk } from '../groups/model'
import type { ChatTarget, Face, Preview } from '../model'
import { faceName, firstNameOf, refusalOf } from '../profile/model'
import type { Bridge, FloorMember, FloorPick, FloorQuestion, FloorRoom } from './schemas'

/**
 * Session 5 of the Owner round 2026-12-17 — the CHAT WITH THE FLOOR in the panel, the pure part (N23, N24; pictures office-bridge-new,
 * office-bridge, portal-bridge): what the new-chat window sends and why it waits, who is in the chat (the office reads the floor person's
 * real name and the name the customer reads; the customer reads that name only), the sub line and the banner of each door, the rooms the
 * floor reads ("Floor · everybody", a team) and the floor's questions. No React, no call.
 */

export const CHAT_BRIDGE_NS = 'chat-bridge'
export type { Bridge, FloorMember, FloorPick, FloorQuestion, FloorRoom } from './schemas'

// ── the new-chat window (picture office-bridge-new) ──────────────────────────────────────────────────────────────────────────────

/** What the window starts from: the order it was opened on, a customer, or nothing (the Customer select stands first). */
export interface BridgeStart {
  readonly party: { readonly id: string; readonly name: string } | null
  readonly order: { readonly id: string; readonly number: string; readonly subject: string | null } | null
}

/** A floor person picked: the name the customer will read can be typed over. */
export interface PickedFloor {
  readonly workerId: string
  readonly name: string
  readonly sub: string
  readonly shownName: string
}

/** "Team Tilde · Seed plant A1" (no team: the place alone). */
export function floorPlaceOf(pick: Pick<FloorPick, 'team' | 'site'>): string {
  return [pick.team, pick.site.name].filter(Boolean).join(' · ')
}

export function pickedFloorOf(pick: FloorPick): PickedFloor {
  return { workerId: pick.workerId, name: pick.name, sub: floorPlaceOf(pick), shownName: pick.suggestedName }
}

/**
 * The name the window offers: "Knee sliders 2027 — floor", for all orders "All orders — floor" — never the customer's name (the floor
 * reads the chat's name; who the customer is stands beside it everywhere); cut to what a group's name may be.
 */
export function bridgeNameOf(about: string, t: Translate): string {
  const whole = t('new.nameOf', { about })
  if ([...whole].length <= GROUP_NAME_MAX) return whole
  const room = GROUP_NAME_MAX - ([...whole].length - [...about].length)
  return t('new.nameOf', { about: `${[...about].slice(0, Math.max(1, room - 1)).join('').trimEnd()}…` })
}

export interface OpenState {
  readonly partyId: string | null
  readonly name: string
  readonly people: readonly string[]
  readonly floor: readonly PickedFloor[]
  readonly orderId: string | null
  readonly busy: boolean
}

/** Why "Open the chat" waits, as a words key; null: it opens. */
export function openHeld(state: OpenState): string | null {
  if (state.busy) return 'new.busy'
  if (!state.partyId) return 'new.pickCustomer'
  if (!nameOk(state.name)) return 'new.nameNeeded'
  if (state.floor.length === 0) return 'new.floorNeeded'
  if (state.floor.some((person) => shownNameBad(person.shownName))) return 'new.shownNeeded'
  return null
}

export const SHOWN_NAME_MAX = FLOOR_BRIDGE_LIMITS.shownName
export const FLOOR_PEOPLE_MAX = FLOOR_BRIDGE_LIMITS.floorPeople

/** Nothing typed, or longer than the customer's line takes. */
export const shownNameBad = (typed: string): boolean => {
  const name = cleanShownName(typed)
  return name.length === 0 || name.length > SHOWN_NAME_MAX
}

export interface OpenBridgeBody {
  readonly partyId: string
  readonly name: string
  readonly people: readonly string[]
  readonly salesOrderId: string | null
  readonly floorPeople: readonly { readonly workerId: string; readonly shownName: string }[]
}

export function openBodyOf(state: OpenState): OpenBridgeBody {
  return { partyId: state.partyId ?? '', name: groupNameOf(state.name), people: [...state.people].slice(0, 50), salesOrderId: state.orderId, floorPeople: floorBodyOf(state.floor) }
}
export const floorBodyOf = (floor: readonly PickedFloor[]): { workerId: string; shownName: string }[] => floor.map((person) => ({ workerId: person.workerId, shownName: cleanShownName(person.shownName) }))

/** The floor people the "+ Add a floor person" offers (the server's order: who leads a team first): not the ones in the chat or in the window already. */
export function floorToAdd(pick: readonly FloorPick[], inside: readonly { readonly workerId: string }[]): FloorPick[] {
  const there = new Set(inside.map((person) => person.workerId))
  return pick.filter((person) => !there.has(person.workerId))
}

/** One line of the "+ Add a floor person" list, as the DS list takes it. */
export interface FloorOption {
  readonly value: string
  readonly label: string
  readonly note: string
  readonly searchText: string
  readonly group?: string
}

/** The list's lines: the name over "Team Tilde · Seed plant A1 · Molding"; with both kinds of people, under "Team leaders" and "Other floor people". */
export function floorOptionsOf(people: readonly FloorPick[], t: Translate): FloorOption[] {
  const both = people.some((person) => person.leads) && people.some((person) => !person.leads)
  return people.map((person) => {
    const note = [floorPlaceOf(person), person.department].filter(Boolean).join(' · ')
    return { value: person.workerId, label: person.name, note, searchText: `${person.name} ${note}`, ...(both ? { group: t(person.leads ? 'new.leaders' : 'new.others') } : {}) }
  })
}

/** The floor people in the chat today (a person taken out keeps their messages, not their place). */
export const insideFloor = (bridge: Pick<Bridge, 'floorPeople'> | null | undefined): FloorMember[] => (bridge?.floorPeople ?? []).filter((person) => person.endedAt === null)

/** The words of a refusal of the window and of the floor people's add / take out. */
export function bridgeRefusalKey(error: unknown): string {
  switch (refusalOf(error)) {
    case 'GROUP_NAME':
      return 'refused.name'
    case 'NOT_IN_PICK_LIST':
      return 'refused.notInPickList'
    case 'GROUP_DELETED':
      return 'refused.deleted'
    case 'NOT_YOUR_GROUP':
      return 'refused.notYours'
    case 'NOT_FOUND':
      return 'refused.notFound'
    case 'FLOOR_ROOM_CLOSED':
      return 'refused.roomClosed'
    default:
      return 'refused.other'
  }
}

/**
 * The words of a refusal of "Open the chat": the window's own key was used already and something was changed since (the first answer was
 * lost on its way) — the chat is there, and a second one is never made.
 */
export const openRefusalKey = (error: unknown): string => (refusalOf(error) === 'STALE' ? 'refused.used' : bridgeRefusalKey(error))

// ── the chat (pictures office-bridge, portal-bridge) ─────────────────────────────────────────────────────────────────────────────

/** One chip of "In it:". `floor`: a person of the floor (violet). */
export interface InsideChip {
  readonly key: string
  readonly words: string
  readonly floor: boolean
}

type InsideFace = Pick<Face, 'key' | 'name' | 'hidden' | 'you' | 'side' | 'company'>

/**
 * "In it:" — the customer's people and the office first, then the floor. The office reads `Tilde → “Team leader · Molding”` (the real
 * name, then what the customer reads); without the right to read the real names, the shown name alone. The customer reads "Bianca (you)",
 * "Sam · Seed Company A", "Team leader · Molding · Factory floor".
 */
export function insideChips(people: readonly InsideFace[], door: 'office' | 'portal', bridge: Pick<Bridge, 'floorPeople'> | null, t: Translate): InsideChip[] {
  const real = realNamesOf(bridge)
  const chips = people.map((face): InsideChip => {
    const name = faceName(face, t('factory'))
    if (isFloorFaceKey(face.key)) {
      const person = real.get(face.key)
      if (door === 'portal') return { key: face.key, floor: true, words: t('inside.floorPortal', { shown: name }) }
      return { key: face.key, floor: true, words: person ? t('inside.floorOffice', { name: firstNameOf(person.name), shown: person.shownName }) : name }
    }
    const first = face.hidden ? name : firstNameOf(name)
    if (face.you) return { key: face.key, floor: false, words: t('inside.you', { name: first }) }
    return { key: face.key, floor: false, words: door === 'portal' && face.side === 'FACTORY' && !face.hidden && face.company ? `${first} · ${face.company}` : first }
  })
  // The pictures' order at both doors: the customer's people, then the office's (the reader first on their own side), the floor last.
  const customers = new Set(people.filter((face) => face.side === 'CUSTOMER').map((face) => face.key))
  const rank = (chip: InsideChip): number => (chip.floor ? 2 : customers.has(chip.key) ? 0 : 1)
  const mine = new Set(people.filter((face) => face.you).map((face) => face.key))
  return [...chips].sort((a, b) => rank(a) - rank(b) || Number(mine.has(b.key)) - Number(mine.has(a.key)))
}

/** The real names by face key (the office's read of the chat; the customer's read never holds one). */
export function realNamesOf(bridge: Pick<Bridge, 'floorPeople'> | null | undefined): ReadonlyMap<string, { readonly name: string; readonly shownName: string }> {
  return new Map((bridge?.floorPeople ?? []).map((person) => [floorFaceKey(person.memberId), { name: person.name, shownName: person.shownName }]))
}

/** The head's sub line: "Seed Racing · SEED-SO-0100"; the customer "Opened by the factory · your order SEED-PO-77" (a phone: "Your order SEED-PO-77"). */
export function bridgeSub(input: { readonly door: 'office' | 'portal'; readonly customer: string; readonly orderRef: string | null; readonly phone: boolean }, t: Translate): string {
  if (input.door === 'office') return [input.customer, input.orderRef ?? t('sub.allOrders')].filter(Boolean).join(' · ')
  if (!input.orderRef) return t('sub.opened')
  return input.phone ? t('sub.yourOrder', { ref: input.orderRef }) : t('sub.openedOrder', { ref: input.orderRef })
}

// ── the rooms the floor reads ────────────────────────────────────────────────────────────────────────────────────────────────────

export const FLOOR_ROOM_TYPES: ReadonlySet<string> = new Set(['FloorRoom', 'TeamRoom'])
/** Is the chat a room the floor reads ("Floor · everybody", a team)? Every note there goes to the floor. */
export const isFloorRoomType = (type: string): boolean => FLOOR_ROOM_TYPES.has(type)

/** "Floor · everybody", "Team Tilde" (with the place when the reader has more than one). */
export function roomTitle(room: Pick<FloorRoom, 'team' | 'site'>, manySites: boolean, t: Translate): string {
  const name = room.team ? room.team.name : t('room.everybody')
  return manySites ? `${name} · ${room.site.name}` : name
}

export const roomKey = (room: Pick<FloorRoom, 'kind' | 'team' | 'site'>): string => (room.team ? `team:${room.team.id}` : `site:${room.site.id}`)

/** The rooms a tab shows: Groups every one (the one for everybody first, then the teams); All and Unread the ones with something new. */
export function roomsForTab(rooms: readonly FloorRoom[], tab: string): FloorRoom[] {
  // Among all chats a room where somebody talked; every room (also one nobody wrote in yet) under Floor.
  const shown = tab === 'FLOOR' ? [...rooms] : tab === 'ALL' ? rooms.filter((room) => room.lastAt !== null) : tab === 'UNREAD' ? rooms.filter((room) => room.unread > 0) : []
  return shown.sort((a, b) => a.site.name.localeCompare(b.site.name) || (a.team ? 1 : 0) - (b.team ? 1 : 0) || (a.team?.name ?? '').localeCompare(b.team?.name ?? ''))
}

/** A room's last line: the writer's first name, then the words (a question says so). */
export function roomPreview(last: FloorRoom['last'], t: Translate): Preview | null {
  if (!last) return null
  const who = last.authorName ? firstNameOf(last.authorName) : last.authorKind === 'USER' ? t('room.office') : t('room.floor')
  if (last.erased) return { who, icon: null, text: t('room.deleted') }
  const words = last.excerpt.trim() || t('room.file')
  return { who, icon: last.excerpt.trim() ? null : 'paperclip', text: last.floorKind === 'QUESTION' ? t('room.question', { words }) : words }
}

export const roomTarget = (room: FloorRoom, recordId: string, title: string): ChatTarget => ({ type: room.recordType, id: recordId, label: title })

// ── the floor's questions (the office's waiting list) ────────────────────────────────────────────────────────────────────────────

/** Who asked: the person, or "Floor" where the place keeps the name back. */
export const askerOf = (row: Pick<FloorQuestion, 'authorName'>, t: Translate): string => row.authorName?.trim() || t('room.floor')

/** The chat a question waits in: its words in the list (a basket's chat names the basket). */
export function questionTarget(row: Pick<FloorQuestion, 'recordType' | 'recordId' | 'label' | 'basketCode'>, t: Translate): ChatTarget {
  const label = row.basketCode ? t('question.basket', { code: row.basketCode }) : row.label?.trim() || t('room.everybody')
  return { type: row.recordType, id: row.recordId, label }
}
