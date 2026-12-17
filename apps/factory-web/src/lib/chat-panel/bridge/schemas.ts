import { z } from 'zod'
import { FLOOR_KINDS } from '@nexus/factory-domain/threads/chat/floor-chat'
import { chatKeySchema, conversationRowSchema } from '../schemas'

/**
 * Session 5 of the Owner round 2026-12-17 (N23, N24) — the office's answers about the floor: a chat with the floor (fa
 * platform/threads/chat/bridge-contract.ts), the rooms the floor reads (chat/floor-rooms-contract.ts) and the floor's questions that wait
 * (threads/contract.ts floorQuestionsContract). Zod only: no call, no React.
 */

const site = z.object({ id: z.string(), name: z.string() })

/** A floor person the office may put in a chat with a brand (GET /chat/floor-pick-list: the ones who lead a team first). */
export const floorPickSchema = z.object({
  workerId: z.string(),
  name: z.string(),
  site,
  team: z.string().nullable(),
  department: z.string().nullable(),
  /** Leads a team. */
  leads: z.boolean(),
  /** "Team leader · Molding", else "Floor · Molding": the name the brand reads unless the office types another. */
  suggestedName: z.string(),
})
export const floorPickListSchema = z.object({ people: z.array(floorPickSchema) })

/** A floor person of the chat as the office reads them: the real name and the name the brand reads. */
export const floorMemberSchema = z.object({
  memberId: z.string(),
  workerId: z.string(),
  name: z.string(),
  shownName: z.string(),
  site,
  addedAt: z.string(),
  endedAt: z.string().nullable(),
})
export const bridgeSchema = z.object({
  groupId: z.string(),
  partyId: z.string(),
  companyId: z.string(),
  salesOrderId: z.string().nullable(),
  openedAt: z.string(),
  floorPeople: z.array(floorMemberSchema),
})
export const openBridgeSchema = z.object({ group: z.object({ key: chatKeySchema, version: z.number() }), row: conversationRowSchema.nullable(), bridge: bridgeSchema })

const FLOOR_ROOM_TYPES = ['FloorRoom', 'TeamRoom'] as const
export const floorRoomSchema = z.object({
  kind: z.enum(['EVERYBODY', 'TEAM']),
  recordType: z.enum(FLOOR_ROOM_TYPES),
  /** null: the room is not made yet (POST /chat/floor-rooms makes it). */
  recordId: z.string().nullable(),
  site: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  team: z.object({ id: z.string(), name: z.string() }).nullable(),
  last: z
    .object({
      messageId: z.string(),
      at: z.string(),
      authorKind: z.string(),
      authorName: z.string().nullable(),
      authorHidden: z.boolean(),
      excerpt: z.string(),
      floorKind: z.enum(FLOOR_KINDS).nullable(),
      erased: z.boolean(),
    })
    .nullable(),
  lastAt: z.string().nullable(),
  unread: z.number(),
  mayWrite: z.boolean(),
})
export const floorRoomsSchema = z.object({ rooms: z.array(floorRoomSchema) })
export const openRoomSchema = z.object({ recordType: z.enum(FLOOR_ROOM_TYPES), recordId: z.string(), created: z.boolean() })

/** A question of the floor no office person answered yet (GET /threads/floor-questions). */
export const floorQuestionSchema = z.object({
  messageId: z.string(),
  recordType: z.string(),
  recordId: z.string(),
  label: z.string().nullable(),
  companyId: z.string().nullable().optional(),
  siteId: z.string().nullable().optional(),
  basketCode: z.string().nullable(),
  authorName: z.string().nullable(),
  authorHidden: z.boolean(),
  excerpt: z.string(),
  at: z.string(),
  minutes: z.number(),
})
export const floorQuestionsSchema = z.object({ rows: z.array(floorQuestionSchema), count: z.number(), complete: z.boolean() })

export type FloorPick = z.infer<typeof floorPickSchema>
export type FloorMember = z.infer<typeof floorMemberSchema>
export type Bridge = z.infer<typeof bridgeSchema>
export type OpenBridgeAnswer = z.infer<typeof openBridgeSchema>
export type FloorRoom = z.infer<typeof floorRoomSchema>
export type FloorQuestion = z.infer<typeof floorQuestionSchema>
