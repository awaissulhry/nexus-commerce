import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'
import { presignedView } from '../../files/contract'
import { floorFileView } from '../../files/floor-view' // owr-f1-wall2: moved there (one floor file view)
import { FLOOR_CHAT_LIMITS, FLOOR_FACES, FLOOR_MENTIONS, FLOOR_MESSAGE_KINDS, FLOOR_SEARCH_KINDS } from './rules'

/**
 * The floor chat's routes (owr-s5-1; registered by modules/production/floornotes — the route loader does not look under
 * platform/threads, which has its own routes file). Floor only, floor.work at the device's own site; every route but the state asks
 * the site's FLOOR_CHAT gate first (409 `gate/FLOOR_CHAT`). No field carries money, a customer's name or a person's id: a face is
 * YOU · OFFICE · WORKER (a name only where the site names workers) · FLOOR (nameless); session 5 N23, in a chat with the brand (key
 * `bridge:<groupId>`) only: CUSTOMER (a person of the brand, by the name they post under) and WORKER by the shown name.
 */

const keyParams = input({ key: z.string().min(1).max(64) })
const face = z.enum(FLOOR_FACES)
const mention = z.enum(FLOOR_MENTIONS)
const kind = z.enum(FLOOR_MESSAGE_KINDS)
const picture = output({ fileId: id(), src: z.string(), expiresAt: instant().nullable() })
const reminder = output({ code: z.string(), it: z.string(), en: z.string() })

export const floorChatStateContract = defineContract({ response: { 200: output({ on: z.boolean() }) } })

const lastView = output({ face, name: z.string().nullable(), kind, text: z.string(), mention: mention.nullable(), erased: z.boolean(), at: instant() })

export const floorChatListContract = defineContract({
  response: {
    200: output({
      chats: z.array(
        output({
          /** "everybody", the basket's id, or `bridge:<groupId>` (session 5 N23): the key of GET/POST /floor/chat/:key/messages. */
          key: z.string(),
          kind: z.enum(['EVERYBODY', 'BASKET', 'BRIDGE']),
          /** The basket's code; a chat with the brand's name (the office's words); null for "Floor · everybody" (the web's words). */
          title: z.string().nullable(),
          /** The customer's CODE · what the basket is; a chat with the brand: the customer's CODE (· the order's number); null for "Floor · everybody". */
          sub: z.string().nullable(),
          basketId: id().nullable(),
          picture: picture.nullable(),
          last: lastView.nullable(),
          lastAt: instant().nullable(),
        }),
      ),
    }),
  },
})

/**
 * owr-s5-9 (prototype chat.js:56 the bubble's `0:${pad2(m.secs)}`, :90 hitRow "Voice · 0:06"): a voice note's length in whole seconds,
 * 1 to FLOOR_CHAT_LIMITS.voiceSeconds (StoredFile.durationSeconds, kept from the device's length at the upload); null for a photo and for
 * a voice note kept before it (no length is made up).
 */
const seconds = z.number().int().min(1).max(FLOOR_CHAT_LIMITS.voiceSeconds).nullable()

/**
 * A photo or a voice message of a message: `src` is a presigned GET that lives 60 seconds (inline, served as "photo" or
 * "voice-message": never the uploaded name), only for an AVAILABLE file; null while it is being checked, or when the store cannot
 * give a link now (read the chat again for fresh links). owr-s5-9 `seconds`: a voice note's length (null for a photo).
 */
const fileRef = output({ id: id(), kind: z.enum(['PHOTO', 'AUDIO']), src: z.string().nullable(), expiresAt: instant().nullable(), seconds })
const quoteView = output({ id: id(), face, name: z.string().nullable(), kind, text: z.string(), erased: z.boolean() })
/**
 * owr-s5-20 step 9 (look S5-4 (1); P/chat.js chatBubble the name, then the person's department: "Petra Printer · Patch & print"): a
 * WORKER's department — the one their phone picked in its open session (FloorSession.departmentId), as the chips draw it; null for every
 * other face, at a site that names nobody, and when no open session picked one.
 */
const authorDepartment = output({ number: z.number().int(), name: z.string(), shortName: z.string(), nameI18n: z.record(z.string(), z.string()) })
const messageView = output({
  id: id(),
  at: instant(),
  face,
  name: z.string().nullable(),
  department: authorDepartment.nullable(),
  kind,
  text: z.string(),
  cut: z.boolean(),
  files: z.array(fileRef),
  quote: quoteView.nullable(),
  mention: mention.nullable(),
  erased: z.boolean(),
})

/**
 * owr-s5-7 step 3 (prototype chat.js:201/204 `cd-pin`): the chat's newest pinned message (by its time; one deleted for everyone is
 * passed over), the line above the bubbles. Pinned in the office (threads pins, B-TH-091): the floor only reads it — never who pinned
 * it. Its words cut as a list row's; `face` + `name` by the ONE allow-list (a name only where the site names workers).
 */
const pinnedView = output({ messageId: id(), text: z.string(), face, name: z.string().nullable(), kind })

export const floorChatMessagesContract = defineContract({
  params: keyParams,
  /**
   * `after`: a message of this chat — what came since (oldest first); left out: the newest page. owr-s5-8 `before`: a message of this
   * chat — the page just before it (oldest first, `more` = older ones still exist): the feed's older messages and a jump to an old one
   * (prototype chat.js chatFind / chatJump). A message of another chat reads as an unknown chat (404); both at once: 400.
   */
  querystring: input({ after: id().optional(), before: id().optional() }),
  response: { 200: output({ key: z.string(), messages: z.array(messageView), more: z.boolean(), pinned: pinnedView.nullable() }) },
})

/**
 * owr-s5-7 step 3 — search across the floor chats (prototype chat.js:93-104 chatSearchBar / chatHits / hitRow, :198 the list's
 * search, :204 the open chat's "Search in this chat"): the messages of the chats this device may read — the list's chats (GET
 * /floor/chat: "Floor · everybody" and its baskets, need to know applied), or the ONE chat `key` names (after its walls: 404 "Chat not
 * found." as its messages) — newest first, at most FLOOR_CHAT_LIMITS.results. `q`: words in the text, any case; `kind`: PHOTO or
 * VOICE ("Find in"); neither → no result (never an error). A message deleted for everyone never hits. "From anybody" and the "Chats ·
 * n" title matches are the device's (the list carries the titles). No person id, no customer name, no money.
 */
export const floorChatSearchContract = defineContract({
  querystring: input({
    q: z.string().max(500).optional(),
    kind: z.enum(FLOOR_SEARCH_KINDS).optional(),
    key: z.string().min(1).max(64).optional(),
  }),
  response: {
    200: output({
      results: z.array(
        output({
          /** The chat it is in: "everybody" or the basket's id (a work order's own floor note: the first basket of the list that holds it). */
          key: z.string(),
          messageId: id(),
          /** Its words from a little before the hit (markQ), cut as a list row's. */
          text: z.string(),
          face,
          name: z.string().nullable(),
          kind,
          at: instant(),
          /**
           * owr-s5-8 (prototype chat.js:89 hitRow: a photo hit draws the photo): a PHOTO result's photo — the SAME fileRef as the
           * message view (a 60-second short link, served inline as "photo", only for an AVAILABLE file; else `src` null); null for
           * TEXT and VOICE.
           */
          file: fileRef.nullable(),
          /**
           * owr-s5-9 (prototype chat.js:90 hitRow "Voice · 0:06"): a VOICE result's length in whole seconds — its first voice note's,
           * as the message view gives it; null for TEXT and PHOTO, and for a voice note kept before owr-s5-9 (no length made up).
           */
          seconds,
        }),
      ),
    }),
  },
})

export const floorChatPostBody = input({
  /** The device's own id for the message (A1 §3.8): a resent message is made once. */
  clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.'),
  text: z.string().max(FLOOR_CHAT_LIMITS.text).optional(),
  /** The message it answers: one of THIS chat. */
  replyToMessageId: id().optional(),
  /** Photos and voice messages of this chat, confirmed (POST …/files, then …/complete). */
  fileIds: z.array(id()).max(FLOOR_CHAT_LIMITS.filesPerMessage).optional(),
  /** "@ Designer" · "@ Team leader": on a basket's chat it also sends today's ask. */
  mention: mention.optional(),
  occurredAt: instant().optional(),
})

const postAnswer = output({ key: z.string(), messageId: id(), at: instant(), ask: output({ callId: id(), existing: z.boolean() }).nullable() })

export const floorChatPostContract = defineContract({ params: keyParams, body: floorChatPostBody, response: { 201: postAnswer, 200: postAnswer } })

/**
 * owr-f1-wall (the money wall on the floor chat's answers, contract.vitest "no money field anywhere"): the files platform's view without
 * its `priced` lock flag. A floor chat file is the floor's own upload, never priced: a priced file never goes to a floor (files.ts
 * pricedFileProblem; setPriced takes FLOOR off), write.ts asFloorFile strips the key, and complete takes only a FLOOR file — now the
 * floor's answer cannot carry it either. (owr-f1-wall2: `floorFileView` lives in platform/files/floor-view.ts, for every floor route.)
 */

export const floorChatFileContract = defineContract({
  params: keyParams,
  body: input({
    originalName: z.string().min(1).max(500),
    /** A picture (image/…) or a sound (audio/…). */
    contentType: z.string().min(1).max(200),
    sizeBytes: z.number().int().min(1),
    sha256: z.string(),
    /** A voice message: its length, by the device (at most two minutes); owr-s5-9: kept on the file in whole seconds (0: none said). */
    durationSeconds: z.number().min(0).max(600).optional(),
  }),
  response: { 201: output({ file: floorFileView, upload: presignedView, reminder: reminder.nullable() }) },
})

export const floorChatFileCompleteContract = defineContract({ params: input({ key: z.string().min(1).max(64), fileId: id() }), response: { 200: output({ file: floorFileView }) } })
