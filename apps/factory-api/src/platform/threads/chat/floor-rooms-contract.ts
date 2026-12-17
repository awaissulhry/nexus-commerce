import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { FLOOR_KINDS } from '@nexus/factory-domain/threads/chat/floor-chat'

/**
 * Session 5 (Owner round 2026-12-17, wish N24) — the office's routes of the rooms the floor reads (./floor-rooms.ts): "Floor · everybody"
 * of a site and the room of a team. No amount anywhere; the office reads its own colleagues' names and, where the site's PERFORMANCE gate
 * is open, the floor worker's (as every office read of a floor worker: B-W2b-F3).
 */

const lastView = output({
  messageId: id(),
  at: instant(),
  /** USER (an office person), WORKER, SYSTEM (a station or the system). */
  authorKind: z.string(),
  /** Who wrote it as the office reads them; null where the site's PERFORMANCE gate keeps a worker back (`authorHidden`). */
  authorName: z.string().nullable(),
  authorHidden: z.boolean(),
  excerpt: z.string(),
  /** "Update" · "Question" (Message.floorKind); null: a plain message. */
  floorKind: z.enum(FLOOR_KINDS).nullable(),
  /** The message was deleted for everyone (no words). */
  erased: z.boolean(),
})

export const floorRoomRowView = output({
  /** EVERYBODY: "Floor · everybody" of the site; TEAM: a team's room. */
  kind: z.enum(['EVERYBODY', 'TEAM']),
  /** The conversation's record: FloorRoom or TeamRoom (read and write it at /threads/<recordType>/<recordId> and …/notes). */
  recordType: z.enum(['FloorRoom', 'TeamRoom']),
  /** The room's id; null: a room not made yet (POST /chat/floor-rooms makes it). */
  recordId: id().nullable(),
  site: output({ id: id(), code: z.string(), name: z.string() }),
  /** The team of a TEAM row; null for "Floor · everybody". */
  team: output({ id: id(), name: z.string() }).nullable(),
  last: lastView.nullable(),
  lastAt: instant().nullable(),
  /** Messages new to the reader (their own read mark; never their own messages). */
  unread: z.number().int(),
  /** The reader may write here (threads.post over the room's company and site, every customer). */
  mayWrite: z.boolean(),
})

export const floorRoomsContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: { 200: output({ rooms: z.array(floorRoomRowView) }) },
})

/** { teamId }: a team's room; { siteId }: a site's "Floor · everybody" — one of them (both or neither: 400). */
const openAnswer = output({ recordType: z.enum(['FloorRoom', 'TeamRoom']), recordId: id(), created: z.boolean() })
export const openFloorRoomContract = defineContract({
  body: input({ teamId: id().optional(), siteId: id().optional() }),
  response: { 200: openAnswer, 201: openAnswer },
})
