import { overrideField } from '@nexus/factory-domain/core/contracts'
import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { GROUP_ICONS, GROUP_TONES } from '@nexus/factory-domain/threads/chat/conversations'
import { FLOOR_BRIDGE_LIMITS, SHOW_TO } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { THREAD_STATUSES } from '@nexus/factory-domain/threads/rules'
import { fileView } from '../../files/contract'
import { threadView } from '../contract'
import { chatKeyView, conversationRowView } from './contract'

/**
 * Session 5 (Owner round 2026-12-17, wish N23; Q1 = A) — the office's routes of a chat with the floor (./bridges.ts). The office reads
 * the floor people's real names here; the brand never reads these answers (it reads the shown name in the chat's own reads).
 */

const site = output({ id: id(), name: z.string() })

/** A floor person the office may put in a chat with a brand (the list: the ones who lead a team first). */
export const floorPickView = output({
  workerId: id(),
  name: z.string(),
  site,
  team: z.string().nullable(),
  department: z.string().nullable(),
  /** Leads a team. */
  leads: z.boolean(),
  /** "Team leader · <department>", else "Floor · <department>": the name the brand reads unless the office types another. */
  suggestedName: z.string(),
})

/** A floor person of a chat with the floor, as the office reads them. */
export const floorMemberView = output({
  memberId: id(),
  workerId: id(),
  /** The real name (the office's only). */
  name: z.string(),
  /** The name the brand reads. */
  shownName: z.string(),
  site,
  addedAt: instant(),
  endedAt: instant().nullable(),
})

export const bridgeView = output({
  groupId: id(),
  partyId: id(),
  companyId: id(),
  salesOrderId: id().nullable(),
  openedAt: instant(),
  floorPeople: z.array(floorMemberView),
})

const floorPersonInput = input({
  workerId: id(),
  /** 1–40 characters once trimmed; left out: the pick list's suggestion. */
  shownName: z.string().max(200).optional(),
})
const floorPeopleInput = z.array(floorPersonInput).min(1).max(FLOOR_BRIDGE_LIMITS.floorPeople)
const bridgeParams = input({ groupId: id() })

/** GET /chat/floor-pick-list?partyId= (office). */
export const floorPickListContract = defineContract({ querystring: input({ partyId: id() }), response: { 200: output({ people: z.array(floorPickView) }) } })

/** POST /chat/bridges (office): the group, the bridge and its floor people in ONE command. */
export const openBridgeContract = defineContract({
  body: input({
    partyId: id(),
    /** 1–60 characters once trimmed (400 refusal/GROUP_NAME). */
    name: z.string().max(200),
    tone: z.enum(GROUP_TONES).optional(),
    icon: z.enum(GROUP_ICONS).optional(),
    /** The group pick list's people (400 refusal/NOT_IN_PICK_LIST); the opener is in it anyway. */
    people: z.array(id()).max(50).optional(),
    salesOrderId: id().nullable().optional(),
    floorPeople: floorPeopleInput,
  }),
  response: { 201: output({ group: output({ key: chatKeyView, version: z.number().int() }), row: conversationRowView.nullable(), bridge: bridgeView }) },
})

/** GET /chat/bridges/:groupId (office). */
export const readBridgeContract = defineContract({ params: bridgeParams, response: { 200: bridgeView } })

/** PUT /chat/bridges/:groupId/status (office): close the chat, open it again (the version as read: edit-conflict guard). */
export const setBridgeStatusContract = defineContract({ params: bridgeParams, body: input({ status: z.enum(THREAD_STATUSES), version: z.number().int().min(1) }), response: { 200: output({ thread: threadView }) } })

/** POST /chat/bridges/:groupId/floor-people (office). */
export const addFloorPeopleContract = defineContract({ params: bridgeParams, body: input({ floorPeople: floorPeopleInput }), response: { 200: bridgeView } })

/** DELETE /chat/bridges/:groupId/floor-people/:memberId (office). */
export const endFloorPersonContract = defineContract({ params: input({ groupId: id(), memberId: id() }), response: { 200: bridgeView } })

/** POST /chat/bridges/:groupId/files/:fileId/show (office): a waiting paper shown to the brand or to the floor (the file's version as read). */
export const showBridgeFileContract = defineContract({
  params: input({ groupId: id(), fileId: id() }),
  body: input({ to: z.enum(SHOW_TO), version: z.number().int().min(1), override: overrideField().optional() }),
  response: { 200: output({ file: fileView }) },
})

/** Next round PR-11 (D2 = A): POST /chat/bridges/:groupId/files/:fileId/hide (office): a paper Show let through, hidden again from the brand or the floor. */
export const hideBridgeFileContract = defineContract({
  params: input({ groupId: id(), fileId: id() }),
  body: input({ from: z.enum(SHOW_TO), version: z.number().int().min(1) }),
  response: { 200: output({ file: fileView }) },
})
