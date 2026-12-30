import { z } from 'zod'
import { oksView } from './chat/oks-contract'
import { CHAT_WAIT_PROBLEMS, CHAT_WAIT_STATES } from '@nexus/factory-domain/threads/chat/waiting'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { grainedJson } from '@nexus/factory-domain/money/marked'
import { AUTHOR_KINDS, MAX_ATTACHMENTS, MAX_BODY_LENGTH, MAX_MENTIONS, MESSAGE_AUDIENCES, MESSAGE_CHANNELS, MESSAGE_DIRECTIONS, RECORD_TYPE, THREAD_STATUSES } from '@nexus/factory-domain/threads/rules'
import { BROUGHT_MAIL_ASKS } from '@nexus/factory-domain/threads/brought-mail'
import { FOLLOW_REASONS } from '@nexus/factory-domain/threads/followers'
import { TIMELINE_ASKABLE_KINDS, TIMELINE_KINDS } from '@nexus/factory-domain/threads/timeline'
import { WAITING_SIDES } from '@nexus/factory-domain/threads/view-gates' // B-TH-047
import { CONTACT_STEPS } from '@nexus/factory-domain/threads/designer/contact' // the designer's wall
import { SHOW_TO } from '@nexus/factory-domain/threads/chat/floor-bridge' // next round PR-11: mayHide
// ---- B-TH-049: the typed amount (price grain). B-TH-050: messages that point at messages.
import { currency } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { notMoney } from '@nexus/factory-domain/money/marked' // B-CP-020: pricesInWordsOk only looks like money
import { MESSAGE_AMOUNT_MAX } from '@nexus/factory-domain/threads/price-check'
// ---- end B-TH-049 / B-TH-050
import { FILE_AUDIENCES, FILE_KINDS, FILE_STATUSES } from '../files/rules'
// ---- B-TH-079: the feed's audience view, the skipped files of an inbound mail, the mail waiting for a person.
import { HELD_REASONS, SKIP_REASONS } from '@nexus/factory-domain/email-in/rules'
import { MAIL_VERDICTS } from '@nexus/factory-domain/email-in/rules' // tw-s S.5: an inbound mail's checks
import { FEED_AUDIENCES } from '@nexus/factory-domain/threads/timeline'
// ---- B-SA-061: what a message is about (a part of its order).
import { ABOUT_KINDS } from './about'
import { QUIET_LINE_KEYS } from '@nexus/factory-domain/threads/quiet-lines' // owb- po2.3
import { faceView } from './chat/face-view' // owr-s1-2: a quiet line's person as a face (the leaf: chat/contract.ts reads this file)
/** Office only: a file of an inbound mail that was not kept, with why (a signature logo is never listed). */
export const skippedAttachmentView = output({ name: z.string(), contentType: z.string(), sizeBytes: z.number().int(), reason: z.enum(SKIP_REASONS) })
/** Office only: the mails for this conversation that wait for a person (HELD with why, TRIAGE: Mail to sort). */
export const waitingMailView = output({
  count: z.number().int(),
  reasons: z.array(z.enum([...HELD_REASONS, 'TRIAGE'])),
  /** The reader may open them in Mail to sort (email.triage): "Review"; else "A reply waits for a colleague to check it". */
  mayReview: z.boolean(),
})
// ---- tw-s S.5 (the thread rebuild; Z2 "Email details"): office only — an inbound mail's header From, To and Cc (lower case), its
// subject and SES's checks, as Mail to sort names them (email-in contract: from, verdicts).
export const inboundMailView = output({
  from: output({ address: z.string().nullable(), name: z.string().nullable() }),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  subject: z.string().nullable(),
  verdicts: output({ spf: z.enum(MAIL_VERDICTS), dkim: z.enum(MAIL_VERDICTS), dmarc: z.enum(MAIL_VERDICTS) }),
})
// ---- end tw-s S.5
/** The audience view ("View ▾"): ALL, PARTNER ("With the customer") or OFFICE ("Office notes"); outside the office it only narrows. */
const feedAudience = z.enum(FEED_AUDIENCES).default('ALL')
// ---- end B-TH-079

/**
 * The record threads' contracts (plan A1 §2.3, §3.7; A2 SCR-006 record panels: thread, timeline, files). A record is
 * named in the path (`/threads/<recordType>/<recordId>`); its thread exists once its first message was written. Pages
 * run newest first: send back `nextCursor` as `cursor` for the next one. What a portal or link session may not see is
 * left out of its answer (who in the office wrote a message, whom a note mentioned, the thread's last activity).
 */

const recordParams = input({ recordType: z.string().regex(RECORD_TYPE), recordId: id() })
const page = {
  /** `nextCursor` of the previous page. */
  cursor: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}

export const threadView = output({
  id: id(),
  recordType: z.string(),
  recordId: id(),
  companyId: id().nullable(),
  siteId: id().nullable(),
  /** The record's party: the only one its shared messages reach. */
  partyId: id().nullable(),
  status: z.enum(THREAD_STATUSES),
  /** Office only. */
  lastMessageAt: instant().nullable().optional(),
  version: z.number().int(),
  createdAt: instant(),
})
export type ThreadView = z.infer<typeof threadView>

/** A file attached to a message, as far as the reader may see it (the download is GET /files/:id/download). */
export const attachmentView = output({
  id: id(),
  kind: z.enum(FILE_KINDS),
  originalName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  status: z.enum(FILE_STATUSES),
  /**
   * B-TH-083: a measurement sheet this office reader may not open — no name ("Measurement sheet — you cannot open it").
   * B-CP-023: PRICED — a file that shows prices, for a reader who does not see prices — no name ("Priced document — you cannot open it").
   */
  locked: z.enum(['MEASUREMENTS', 'PRICED']).optional(),
  /**
   * owr-s1-23 (look r6 r7 cv-C3, design chat.js:56 "0:08"): a voice note's length in whole seconds (StoredFile.durationSeconds, kept from
   * the length the upload announced), only for a voice note that kept one (absent on every other file and on a voice note sent before
   * it). The office's read since owr-s1-23; the portal's since owr-s1-25 (the Owner's 2A: the partner role reads the column).
   */
  seconds: z.number().int().min(1).max(120).optional(),
  /**
   * Session 5 N23, office only: true on a paper of a chat with the floor that the customer is not given yet — the office checks it and
   * shows it to the customer (POST /chat/bridges/:groupId/files/:fileId/show); absent on every other file and at the other doors.
   */
  waitsForOffice: z.literal(true).optional(),
  /**
   * Session 5 N23, office only: true on a paper of a chat with the floor that the customer reads and the floor does not yet ("Show to the
   * floor", the same route); never on a priced file; absent on every other file and at the other doors.
   */
  waitsForFloor: z.literal(true).optional(),
  /** Session 5 N23, office only, beside one of the two above: this reader may show it (chat/bridge-walls mayShowBridgeFile) and the file is ready. */
  mayShow: z.literal(true).optional(),
  /**
   * Next round PR-11 (the Owner's answer D2 = A), office only: a paper of a chat with the floor that Show let through and this reader may
   * hide again from that side — `brand` (a floor person's paper the customer reads) or `floor` (the customer's or the office's paper the
   * floor reads): POST /chat/bridges/:groupId/files/:fileId/hide. The same people as `mayShow`; absent on every other file and at the
   * other doors.
   */
  mayHide: z.enum(SHOW_TO).optional(),
})
export type AttachmentView = z.infer<typeof attachmentView>

// ---- B-TH-050 (thread-G20): a message another points at, as a card shows it ("In reply to Anna, 14 Nov: …", "Corrects …").
// ---- tw-s S.1 (thread rebuild W-030 / W-031; walls R1, R2): what the quote draws — who wrote it, erased, the files THIS reader may open.
// Words only: a quote never carries an amount nor a file's name or preview.
export const linkedMessageView = output({
  id: id(),
  /** Null: a floor worker the site's gate keeps back. */
  authorName: z.string().nullable(),
  excerpt: z.string(),
  at: instant(),
  /** tw-s: who wrote it; a floor worker the gate keeps back is a WORKER with no name ("A person on the floor"). */
  authorKind: z.enum(AUTHOR_KINDS).optional(),
  /** tw-s, office only (never read on a shared-only read: the partner role has no grant on it); null for a floor worker the gate keeps back. */
  authorId: id().nullable().optional(),
  /** tw-s, office only: OFFICE (a note) or PARTNER (shared with the customer or supplier). */
  audience: z.enum(MESSAGE_AUDIENCES).optional(),
  /** tw-s: erased after a privacy request ("Message removed", no name). */
  erased: z.boolean().optional(),
  /** tw-s, portal only: the reader wrote it in the portal. */
  mine: z.boolean().optional(),
  /** tw-s: how many of its files THIS reader may open — a locked one (priced without the price grain, a measurement sheet) or a walled one never counts. */
  fileCount: z.number().int().min(0).optional(),
  /** tw-s: the first of those files (never a locked or walled one); null: none. */
  firstFile: output({ id: id(), kind: z.enum(FILE_KINDS), contentType: z.string() }).nullable().optional(),
  /** owr-s1-1 (THE face rule), portal only: a factory writer not given to the customer — `authorName` null, the web draws "The factory". */
  authorHidden: z.boolean().optional(),
  /** owr-s1-2 (R18, D1 a): deleted for everyone — `excerpt` '' and no file, for every reader ("This message was deleted"). */
  deleted: z.boolean().optional(),
  /** owr-s1-2 (the S1 lead's change): the quoted writer's Face key for this reader (the profile route's: `u:` · `factory:<n>` · `c:`; null: system). */
  authorFaceKey: z.string().nullable().optional(),
})
/** B-TH-050: what a new message answers or corrects — one at most, a message of the same conversation. */
export const messageLinkInput = {
  /** "Reply" on a message: the message it answers. */
  replyToMessageId: id().optional(),
  /** "Correct": the message it corrects (messages are never edited; the old one shows "Corrected below"). */
  correctsMessageId: id().optional(),
}
// ---- end B-TH-050

// ---- B-SA-061 ("Discuss"; R10 item 6): the part of its order a message is about — on a sales order's thread only: a line,
// shipment, invoice, deposit request, gate, change request or work order of THAT order (a work order: one that makes a line of
// it, and only in an office note). Anything else is refused in words ("Not a part of this record."), never stored.
export const aboutInput = input({ kind: z.enum(ABOUT_KINDS), id: id() })
export const aboutView = output({ kind: z.enum(ABOUT_KINDS), id: id() })
// ---- end B-SA-061

// owb- po2.3 (order workflow; design § 5zi F): a quiet line's event — its key (factory-domain threads/quiet-lines QUIET_LINE_KEYS), its
// arguments (ids and short values; `by`: CUSTOMER or FACTORY, never a person) and how many lines of one side and key inside 10 minutes
// it stands for (grouped at read time). null: an ordinary message.
export const quietEventView = output({
  key: z.enum(QUIET_LINE_KEYS),
  args: z.record(z.string(), z.union([z.string(), z.number()])),
  count: z.number().int().min(1),
  /**
   * owr-s1-2 (S1-contract § 1 "Quiet lines"): quiet.personAdded / quiet.personTakenOut — the person added or taken out, as a face (THE
   * face rule; null: unknown). The portal never reads the person's id in `args`.
   */
  whom: faceView.nullable().optional(),
})
/**
 * owr-s1-c2 (finish audit CHAT row 2; prototype chat.js:47 sysLine, core.js:491): the PORTAL's quiet line names who made the change
 * when THE face rule lets the portal name them — the reader (`you`: "You …"), one of the customer's own people, an office person the
 * owner gave to the customer — as a face (`who`); anyone else (an office person not given to it, a floor worker, the system): null, the
 * side's words ("The factory"). Only the name and `you` — no id. A line's quiet line names the line (its words and pieces, never a price), as the office's does.
 */
export const portalQuietEventView = quietEventView.extend({
  /** The name and whether it is the reader — never an id, never a face key (the portal draws "You …" or "<name> …"). */
  who: output({ name: z.string(), you: z.boolean() }).nullable().optional(),
  line: output({ words: z.string(), pieces: z.number().int() }).nullable().optional(),
})
/** owb-po-f1b: the office's quiet line also names the person who caused it (`who`: their display name; null when none was kept). The
 * portal's feed answers `quietEventView` (partner/contract.ts): never `who`. */
export const officeQuietEventView = quietEventView.extend({
  who: z.string().nullable().optional(),
  /** owr-s1-14 (look r10; prototype chat.js:49 `sysLine`: "You added a line"): the person who caused it, by id — the office reader's own
   * change reads "You …". The office only (the office reads its people's ids); never on the portal's feed. */
  whoId: id().nullable().optional(),
  /**
   * owr-s1-1 (S1-contract § 1; look row r10, walk 110), the office only: the line a Lines save's quiet line names (quiet.lineAdded /
   * lineChanged / lineTakenOut) — its words and pieces ("You added a line: <words>, <n> piece(s)"); null when the line is not this
   * order's (or gone). Never a price; never on the portal's feed.
   */
  line: output({ words: z.string(), pieces: z.number().int() }).nullable().optional(),
})


export const messageView = output({
  id: id(),
  /** owb- po2.3: a quiet line's event; null: an ordinary message. */
  event: officeQuietEventView.nullable().optional(), // owb-po-f1b: + who
  threadId: id(),
  direction: z.enum(MESSAGE_DIRECTIONS),
  audience: z.enum(MESSAGE_AUDIENCES),
  channel: z.enum(MESSAGE_CHANNELS),
  author: output({
    kind: z.enum(AUTHOR_KINDS),
    /** Office only. */
    id: id().nullable().optional(),
    name: z.string().nullable(),
    /** owr-s1-1 (THE face rule), a portal or link read only: a factory writer not given to the customer, a system or nameless one — no name ("The factory"). */
    hidden: z.boolean().optional(),
  }),
  /** Office only: a floor worker wrote it and the site's PERFORMANCE gate keeps back who (no id, no name). */
  authorHidden: z.boolean().optional(),
  /** Office only: the tablets read this note too (B-W2b-F5). */
  forFloor: z.boolean().optional(),
  body: z.string(),
  /** The sanitised HTML of an inbound mail; null otherwise. */
  bodyHtml: z.string().nullable(),
  /** Office only: the people the note mentioned. */
  mentions: z.array(id()).optional(),
  /** The attached files the reader may see, in order; the others are left out. */
  attachments: z.array(attachmentView),
  /** B-TH-231 (B-TH-029): Office only (tw-s S.3) — how many attached files the reader may not see (left out above; absent when none): "One file you cannot open". */
  hiddenAttachments: z.number().int().min(1).optional(),
  // ---- B-TH-049 (N7, T8-F04): the price typed in the amount field (minor units of its currency); office only, and only for a reader
  // holding the price grain (money.price: the answer drops it for everyone else). Null: the note has none.
  amount: money.price(output({ value: z.number().int(), currency: z.string() }).nullable()),
  // ---- B-TH-050 (thread-G20): office only — what it answers or corrects, and the newest message that corrects it ("Corrected below").
  replyTo: linkedMessageView.nullable().optional(),
  corrects: linkedMessageView.nullable().optional(),
  correctedBy: output({ id: id(), at: instant() }).nullable().optional(),
  // ---- end B-TH-049 / B-TH-050
  // ---- B-SA-061: office only — the part of its order the message is about (null: none, or a work order this reader does not reach).
  about: aboutView.nullable().optional(),
  // ---- B-TH-079 (thread-G09, thread-G10): erased after a privacy request ("Message removed after a privacy request"; never an
  // attachment-only message), and — office only — the files of an inbound mail that were not kept.
  erased: z.boolean().optional(),
  skippedAttachments: z.array(skippedAttachmentView).optional(),
  // ---- end B-TH-079
  // ---- tw-s S.5: office only — on an inbound mail, its details ("Email details"; null: the mail is not found). Never on a portal or link read.
  mail: inboundMailView.nullable().optional(),
  /** Office only: a mail that somebody of ours put in by hand (./brought-mail.ts), and who. Absent: every other message. */
  broughtBy: output({ id: id(), name: z.string().nullable() }).optional(),
  // ---- owr-s1-2 (R18, D1 a; S1-contract § 1 "Message reads change"): deleted for everyone — `body` '', `bodyHtml` null, no files, no
  // mentions, no amount, for every reader; the Owner alone (threads.erased.read, office reads) also reads who (`deleted.byName`) and
  // the old text (`deletedText`). Absent: not deleted. A message deleted for the reader alone is not in the page at all.
  deleted: output({ at: instant(), byName: z.string().nullable().optional() }).nullable().optional(),
  deletedText: z.string().optional(),
  /**
   * owr-s1-2 (the S1 lead's contract change; look rows r19, r20): the writer's Face key for this reader — the key the profile route opens:
   * `u:<userId>` named · `factory:<n>` hidden (THE face rule: on the portal a factory person not given to the customer) · `c:<16 hex>` a
   * mail sender with no account · null for a system or quiet line. Never a `u:` key of an office person outside the owner's pool on the portal.
   */
  authorFaceKey: z.string().nullable().optional(),
  // ---- end owr-s1-2
  // ---- session 5 (Owner round 2026-12-17, N24): office only — what a floor post is ("Update" · "Question": Message.floorKind, set by the
  // floor's composer in a floor room, a team room, a floor bridge or a basket's chat; never changed after); null: a plain message.
  floorKind: z.enum(['UPDATE', 'QUESTION']).nullable().optional(),
  // ---- owr-s1-3 s3.5 (S1-contract § 4 "For the floor"): office only, an order's page read `withFloor` — a note of one of the order's work
  // orders for the floor (a floor note, or a basket's chat message: then `basketCode`, the design's "For the floor · B-<code>"). Absent:
  // a message of the order's own thread.
  // `open`: the work order still takes a note for the floor (an answer to this message can go there).
  floor: output({ workOrderId: id(), workOrderNumber: z.string(), basketCode: z.string().nullable(), open: z.boolean() }).nullable().optional(),
  /** What people said under it with one tap; absent: nobody. */
  oks: oksView.optional(),
  /** Office only, a message we sent the customer: somebody of the customer has opened the chat since. The company, never who or when. */
  seen: z.boolean().optional(),
  at: instant(),
})
export type MessageView = z.infer<typeof messageView>

/**
 * One message of the reader for the customer that has not gone (chat/waiting.ts): it waits (`inMs`, by the server's clock), it is going, or it could not
 * go (`problem`). Its writer's alone: no colleague and nobody of the customer reads it anywhere.
 */
export const waitingView = output({
  id: id(),
  state: z.enum(CHAT_WAIT_STATES),
  body: z.string(),
  attachments: z.array(attachmentView),
  at: instant(),
  inMs: z.number().int(),
  problem: z.enum(CHAT_WAIT_PROBLEMS).nullable(),
  /** SENT: the message it became. */
  messageId: id().nullable(),
  replyToMessageId: id().nullable(),
  /** The writer's own message it corrects, and the part of its order it is about (absent: none): Undo puts all of it back into the box. */
  correctsMessageId: id().optional(),
  about: aboutView.optional(),
  /** The writer is reminded so many days after it went (absent: no reminder asked). */
  remindInDays: z.number().int().optional(),
})

// ---- B-TH-027 (threads plan G10): the reader's own read mark ------------------------------------------------------------
/** The reader's own reading of a thread: their mark, what is new to them after it, the first new message. Never anyone else's. */
export const readingView = output({
  lastReadMessageId: id().nullable(),
  newCount: z.number().int(),
  /** "New since your last visit" sits above this message; null: nothing new. */
  firstNewMessageId: id().nullable(),
})
// ---- end B-TH-027

// ---- B-TH-028: who answers the conversation (null: the record's own, by the chain) ------------------------------------------
export const ownerView = output({ id: id(), name: z.string(), active: z.boolean(), source: z.enum(['SET', 'ASSIGNEE', 'SUPERVISOR', 'MAKER']) })
export const setOwnerContract = defineContract({
  params: recordParams,
  body: input({ /** An active office person who may read the conversation; null: the record's own (its assignee, supervisor or maker). */ ownerId: id().nullable() }),
  response: { 200: output({ owner: ownerView.nullable() }) },
})
// ---- end B-TH-028

export const readThreadContract = defineContract({
  params: recordParams,
  querystring: input({
    ...page,
    /* B-TH-079 */ audience: feedAudience,
    /**
     * owr-s1-3 s3.5 (S1-contract § 4): the office's sales order page also holds the `forFloor` notes of the order's work orders (those the
     * reader may read), on the same cursor, each with `floor`. Ignored on any other record and outside the office.
     */
    withFloor: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  }),
  response: {
    200: output({
      /** Null: the record has no message yet (or none this reader may see). */
      thread: threadView.nullable(),
      /** B-SA-048: the record whose conversation this is, when the one asked has none of its own (a change request: its order). */
      place: output({ type: z.string(), id: id() }).nullable().optional(),
      messages: z.array(messageView),
      nextCursor: z.string().nullable(),
      /** B-TH-027: the reader's own reading (office and portal people; null for a link or before the first message). */
      reading: readingView.nullable().optional(),
      // ---- B-TH-028: who answers and what waits (the office only: a portal or link reader is never told either)
      head: output({
        owner: output({ id: id(), name: z.string(), active: z.boolean(), source: z.enum(['SET', 'ASSIGNEE', 'SUPERVISOR', 'MAKER']) }).nullable(),
        waiting: output({
          on: z.enum(['US', 'CUSTOMER']),
          since: instant(),
          /** Working minutes since, on the record's company calendar (clock minutes without a calendar: `calendar` false). */
          workingMinutes: z.number().int(),
          calendar: z.boolean(),
          /** Over the rule's threshold: a request after 1 working day, any other record after 3. */
          amber: z.boolean(),
          thresholdDays: z.number().int(),
        }).nullable(),
      }).optional(),
      // ---- end B-TH-028
      /** Office only, an order's newest page: the sent order whose talk came before this one (./talk-before.ts); absent: none, or not for this reader. */
      before: output({ type: z.literal('PortalOrderRequest'), id: id() }).optional(),
      /** Office only, a sent order that became an order: nothing new is written here. `id`, `number`: null when the reader may not open that order. */
      now: output({ type: z.literal('SalesOrder'), id: id().nullable(), number: z.string().nullable() }).optional(),
      /**
       * Office only, a sales order's page with its floor: whom a message for the floor can reach now — nobody yet (no work was started), nobody any
       * more, or the work that is being made with its baskets. Absent: any other record, or work this person does not reach.
       */
      floorWork: output({ state: z.enum(['NOT_STARTED', 'OVER', 'RUNS']), work: z.array(output({ id: id(), number: z.string(), name: z.string(), baskets: z.array(output({ id: id(), name: z.string() })) })) }).optional(),
      /** Office only, the newest page: nobody of the customer (or supplier) can sign in to the portal now (./portal-reader.ts). Absent: somebody can. */
      noPortal: z.literal(true).optional(),
      /** Office only: the reader's own messages for the customer that have not gone yet (absent: none). */
      waiting: z.array(waitingView).optional(),
      // ---- B-TH-079: office only — mail for this conversation that waits for a person (null: none).
      waitingMail: waitingMailView.nullable().optional(),
      // ---- B-TH-093: office only — marked done, when and by whom (null: open work). A portal or link reader is never told.
      done: output({ at: instant(), by: output({ id: id(), name: z.string().nullable() }) }).nullable().optional(),
      /**
       * The designer's wall: only for a factory designer — the contact the office gave them with this record's customer. Below WRITE the
       * messages are the office's alone (never the customer's words), and what they send stays with the office.
       */
      contact: z.enum(CONTACT_STEPS).optional(),
    }),
  },
})

// ---- B-TH-027: mark read, mark unread, the counts of a page of records -----------------------------------------------------
export const markReadContract = defineContract({
  params: recordParams,
  body: input({
    /** Read up to this message (default: the newest the reader may read); the mark only moves forward. */
    messageId: id().optional(),
    /** Office: the messages that name the reader and stood on their screen; what told them of these is done. */
    onScreen: z.array(id()).max(50).optional(),
  }),
  response: { 200: output({ reading: readingView }) },
})
export const markUnreadContract = defineContract({
  params: recordParams,
  body: input({ /** New again from this message on. */ messageId: id() }),
  response: { 200: output({ reading: readingView }) },
})
export const unreadContract = defineContract({
  body: input({
    records: z.array(input({ recordType: z.string().regex(RECORD_TYPE), recordId: id() })).min(1).max(200),
    /** B-OP-061 (order page dock A2): also say, per record, whether the reader may read its thread (`readable` on each row). */
    readable: z.boolean().optional(),
  }),
  response: {
    200: output({
      counts: z.array(
        output({
          recordType: z.string(),
          recordId: id(),
          newCount: z.number().int(),
          lastAt: instant().nullable(),
          /**
           * B-OP-061: only when asked — the reader may read the record's thread (GET /threads/<type>/<id>'s check; a record with no
           * thread yet by the record's own scope). An unknown record and another customer's both answer false: no difference to read.
           */
          readable: z.boolean().optional(),
        }),
      ),
    }),
  },
})
// ---- end B-TH-027

export const postNoteContract = defineContract({
  params: recordParams,
  body: input({
    body: z.string().max(MAX_BODY_LENGTH),
    /** Office users to tell (COL-006); each must be able to read the thread. */
    mentions: z.array(id()).max(MAX_MENTIONS).optional(),
    /** Files of this record to attach (AVAILABLE, and readable by the writer). */
    attachments: z.array(id()).max(MAX_ATTACHMENTS).optional(),
    /** "For the floor": the tablets working on the work order read it too. A work order's note only; default false, it stays in the office. */
    forFloor: z.boolean().optional(),
    /**
     * B-TH-049: a price in its own field, never in the words — minor units (cents) of an ISO 4217 currency. Only a reader holding
     * the price grain sends it (money.price: refused otherwise); never with "For the floor". A floor note whose words look like a
     * price is held (409 refusal/FLOOR_PRICE, the reason named).
     */
    amount: money.price(input({ value: z.number().int().min(0).max(MESSAGE_AMOUNT_MAX), currency: currency() })),
    // B-TH-050: the message it answers or corrects (an office note corrects an office note; a correction of a floor note goes to the floor).
    ...messageLinkInput,
    // B-SA-061: the part of its order the note is about (a sales order's note only).
    about: aboutInput.optional(),
    /**
     * B-CP-020 (customer page plan O5, L3): the writer's "Send it anyway" — an office note whose words look like a price is held once
     * (409 refusal/NAMES_A_PRICE, the warning names no amount) and goes with this; a note for the floor stays held (FLOOR_PRICE).
     */
    pricesInWordsOk: notMoney(z.boolean().optional()),
  }),
  response: { 201: output({ thread: threadView, message: messageView }) },
})

// ---- B-TH-044 (G15): a reply the record's party reads in its portal, with no mail (OUTBOUND on the PORTAL channel). One action that
// replies on several records sends the same batchId with each (B-TH-045: one bell item per reader).
export const postReplyContract = defineContract({
  params: recordParams,
  body: input({
    body: z.string().max(MAX_BODY_LENGTH),
    /** Files of this record already shared with its party (AVAILABLE, readable by the writer). */
    attachments: z.array(id()).max(MAX_ATTACHMENTS).optional(),
    /** The batch of one action that replies on several records (the same id on each call). */
    // B-SA-073: every reply of one batch is on a record of ONE customer, at most 50 records (409 in words otherwise).
    batchId: id().optional(),
    // B-TH-050: the shared message it answers, or the portal reply of ours it corrects (a mail is corrected by mail).
    ...messageLinkInput,
    /** B-SA-073: the writer's tick "This text names no other customer" (a reply whose text names one is held without it, 409). */
    namesNoOtherCustomer: z.boolean().optional(),
    /** The writer's tick for a file the factory has already: "It is right for this customer" (held without it, 409 refusal/SAME_FILE_ASK). */
    sameFileOk: z.boolean().optional(),
    /** B-SA-061: the part of its order the reply is about (a sales order's only; never a work order: office only). */
    about: aboutInput.optional(),
    /** B-CP-020 (customer page plan O5, L3): "Send it anyway" for a reply whose words look like a price (409 refusal/NAMES_A_PRICE without it). */
    pricesInWordsOk: notMoney(z.boolean().optional()),
    /**
     * owr-s1-3 s3.2 (S1-contract § 4 "Mentions"): the people of this chat the reply names — each one its people read offers, else 400
     * refusal/MENTION_NOT_IN_CHAT ("Not in the list? Add the person first.") and nothing is sent. The answer's `mentions` names them.
     */
    mentions: z.array(id()).max(MAX_MENTIONS).optional(),
  }),
  response: { 201: output({ thread: threadView, message: messageView }) },
})

/**
 * POST /threads/:recordType/:recordId/replies/waiting (threads.post, as a reply): the message is checked as a reply to the customer, and waits ten
 * seconds before it goes. The body is the reply's own (no batch); its files may still be the office's own: they are shown to the customer when it goes
 * (refusal/NO_SHARE_RIGHT without the right to share them). `remindInDays`: the writer is reminded at this message so many days after it went, unless the
 * customer answered; taken back or not sent, there is no reminder.
 */
export const waitingReplyContract = defineContract({ params: recordParams, body: postReplyContract.body.omit({ batchId: true }).extend({ remindInDays: z.number().int().min(1).max(60).optional() }), response: { 201: output({ waiting: waitingView }) } })
/** POST /threads/uploads/:fileId/discard: the writer's own upload that went nowhere (./chat/unused-upload.ts). */
export const discardUploadContract = defineContract({ params: z.strictObject({ fileId: z.string() }), response: { 200: output({ discarded: z.boolean() }) } })
/** GET /threads/:recordType/:recordId/replies/files?ids=: what the box says about these files before the press (threads.post). */
export const filesLookContract = defineContract({
  params: recordParams,
  querystring: z.strictObject({ ids: z.string().max(800) }),
  response: { 200: output({ files: z.array(output({ fileId: id(), word: z.enum(['GOES', 'ASK', 'STAYS', 'NO']) })) }) },
})
/** POST /threads/waiting/:waitId/undo and …/send: its writer's alone (404 for anybody else); the answer says how it stands then. */
export const waitingActContract = defineContract({ params: z.strictObject({ waitId: z.string() }), response: { 200: output({ waiting: waitingView }) } })
// ---- end B-TH-044

// ---- "They wrote a mail…" (./brought-mail.ts): a mail of the customer put in by hand. A dropped file is the request's body as it is (raw bytes).
const leftOutView = z.array(output({ name: z.string(), reason: z.enum(SKIP_REASONS) }))
const mailPutIn = { 201: output({ threadId: id(), messageId: id(), leftOut: leftOutView, subject: z.string().nullable(), text: z.string() }) }
export const putWordsInContract = defineContract({
  params: recordParams,
  body: input({
    text: z.string().max(100_000),
    contactId: id(),
    /** When they wrote it. */
    at: instant(),
    /** "It is the right mail" (409 refusal/NAMES_OTHER_CUSTOMER without it). */
    sure: z.boolean().optional(),
  }),
  response: mailPutIn,
})
export const lookAtMailContract = defineContract({
  params: recordParams,
  response: {
    200: output({
      from: output({ address: z.string(), name: z.string().nullable() }),
      contactId: id().nullable(),
      at: instant().nullable(),
      body: z.string(),
      cut: z.boolean(),
      files: z.array(output({ key: z.string(), name: z.string(), sizeBytes: z.number().int() })),
      leftOut: leftOutView,
      asks: z.array(z.enum(BROUGHT_MAIL_ASKS)),
      invoices: z.array(z.string()),
    }),
  },
})
export const invoicesOfMailContract = defineContract({ params: recordParams, response: { 200: output({ files: z.array(output({ name: z.string(), content: z.string() })) }) } })
export const putMailInContract = defineContract({
  params: recordParams,
  querystring: z.strictObject({ contactId: id().optional(), at: instant().optional(), sure: z.enum(['true']).optional(), /** The keys (…/read) of its files that show prices, with a comma between. */ priced: notMoney(z.string().regex(/^[0-9a-f]{64}(,[0-9a-f]{64}){0,19}$/).optional()) }),
  response: mailPutIn,
})

/**
 * Who a note on the record may mention (COL-006; A2 SCR-006's composer): every ACTIVE person whose roles let them read
 * the record's thread, by name. Names only: no address, no role.
 */
export const mentionablePeopleContract = defineContract({
  params: recordParams,
  // T7 (production lane agreement): `tag`, a small label a module gives (the record's production supervisor), in the reader's
  // language; absent: none. Tagged people come first.
  response: { 200: output({ people: z.array(output({ id: id(), name: z.string(), /* T7 */ tag: z.string().optional() })) }) },
})

export const setStatusContract = defineContract({
  params: recordParams,
  body: input({
    status: z.enum(THREAD_STATUSES),
    /** The thread's version as read (edit-conflict guard). */
    version: z.number().int().min(1),
    /** Why (for the audit log). */
    reason: z.string().trim().min(3).max(500).optional(),
  }),
  response: { 200: output({ thread: threadView }) },
})

/**
 * `id` is null for a floor worker the site's PERFORMANCE gate keeps back (B-W2b-F4): `actorHidden`. `name`: an office person's
 * (B-W2b-399), else null (a floor worker is never named here).
 */
const actorView = output({ audience: z.enum(['OFFICE', 'FLOOR', 'PARTNER', 'LINK', 'SYSTEM']), id: id().nullable(), name: z.string().nullable() })

/**
 * B-W2b-399 (PLT-076): one changed field of a change, "price 480 → 520" (platform/threads/timeline/field-lines.ts): the values
 * only for a reader who may see them (`hidden: 'VALUES'` otherwise), money only with its grain (a field of a grain the reader
 * lacks is not listed).
 */
export const fieldLineView = output({ field: z.string(), from: grainedJson(), to: grainedJson(), hidden: z.enum(['GRAIN', 'VALUES']).nullable() })

/** One entry of the record's timeline (COL-002): a message, a change (an audit row of the record) or a file. */
export const timelineEntry = z.discriminatedUnion('kind', [
  output({
    kind: z.literal('message'),
    /** The message's id. */
    id: id(),
    at: instant(),
    direction: z.enum(MESSAGE_DIRECTIONS),
    audience: z.enum(MESSAGE_AUDIENCES),
    channel: z.enum(MESSAGE_CHANNELS),
    author: output({ kind: z.enum(AUTHOR_KINDS), id: id().nullable(), name: z.string().nullable() }),
    /** A floor worker wrote it and the site's PERFORMANCE gate keeps back who (no id, no name). */
    authorHidden: z.boolean(),
    /** owr-s1-2: the writer's Face key (the profile route's); null: a system or quiet line, a floor worker. */
    authorFaceKey: z.string().nullable().optional(),
    /** The start of its text, one line. */
    excerpt: z.string(),
    attachmentCount: z.number().int(),
    // ---- B-TH-079: erased after a privacy request (never an attachment-only message); an inbound mail's files not kept.
    erased: z.boolean(),
    skippedAttachments: z.array(skippedAttachmentView),
    // ---- owr-s1-2 (R18, D1 a): deleted for everyone — `excerpt` '' and no files for every reader; the Owner alone reads who and the old text.
    deleted: output({ at: instant(), byName: z.string().nullable().optional() }).nullable().optional(),
    deletedText: z.string().optional(),
  }),
  output({
    kind: z.literal('change'),
    /** The audit row's id. */
    id: id(),
    at: instant(),
    /** The command (`files.completeUpload`). */
    action: z.string(),
    actor: actorView,
    /** A floor worker did it and the site's PERFORMANCE gate keeps back who. */
    actorHidden: z.boolean(),
    /** The status move it recorded, if any. */
    status: output({ from: z.string().nullable(), to: z.string().nullable() }).nullable(),
    /** The fields it changed; money ones only with their grain. */
    fields: z.array(z.string()),
    /** B-W2b-399: the same fields as lines from → to. */
    lines: z.array(fieldLineView),
    /** The values, only with audit.read over the row (and money only with its grain), and not while the gate keeps back a worker the row is about; null otherwise. */
    before: grainedJson(),
    after: grainedJson(),
    reason: z.string().nullable(),
  }),
  output({
    kind: z.literal('file'),
    /** The file's id. */
    id: id(),
    /** When it became available. */
    at: instant(),
    fileKind: z.enum(FILE_KINDS),
    originalName: z.string(),
    status: z.enum(FILE_STATUSES),
    visibility: z.array(z.enum(FILE_AUDIENCES)),
  }),
  // ---- B-TH-072: a project's linked record moved or was decided (asked with kinds=linked): one line per record per day, only of a
  // record the reader may open; its status move, the action and the office person — never a value.
  output({
    kind: z.literal('linked'),
    /** The linked record's audit row. */
    id: id(),
    at: instant(),
    recordType: z.string(),
    recordId: id(),
    /** Its number or code (SR-0042). */
    label: z.string(),
    action: z.string(),
    status: output({ from: z.string().nullable(), to: z.string().nullable() }).nullable(),
    actorName: z.string().nullable(),
    /** How many moves of the record that day this line stands for. */
    folded: z.number().int(),
  }),
  // ---- end B-TH-072
])
export type TimelineEntryView = z.infer<typeof timelineEntry>

export const timelineContract = defineContract({
  params: recordParams,
  querystring: input({
    ...page,
    /** B-TH-079: the audience view of its messages (changes and files are not filtered by it; "Changes" is kinds=change). */
    audience: feedAudience,
    /** Filter chips: a comma-separated list of message, change, file. Default every kind. B-TH-072: `linked` only when asked (a project). */
    kinds: z
      .string()
      .max(40)
      .optional()
      .transform((value, context) => {
        if (value === undefined || value.trim() === '') return [...TIMELINE_KINDS] as (typeof TIMELINE_ASKABLE_KINDS)[number][]
        const kinds = [...new Set(value.split(',').map((kind) => kind.trim()))]
        const unknown = kinds.filter((kind) => !(TIMELINE_ASKABLE_KINDS as readonly string[]).includes(kind))
        if (unknown.length > 0) context.addIssue({ code: 'custom', message: `Expected ${TIMELINE_ASKABLE_KINDS.join(', ')}.` })
        return kinds as (typeof TIMELINE_ASKABLE_KINDS)[number][]
      }),
  }),
  response: {
    200: output({
      entries: z.array(timelineEntry),
      nextCursor: z.string().nullable(),
      // ---- B-TH-079: messages new to the reader that this view hides ("1 new message hidden by this view · Show all"); 0 on All.
      hiddenNew: z.number().int(),
      /** Mail for this conversation that waits for a person (null: none). */
      waitingMail: waitingMailView.nullable(),
    }),
  },
})

// ---- followers (B-W2a-20; COL-011; design shell.panels popup followers) ------------------------------------------------

const followersView = output({
  record: output({ type: z.string(), id: id() }),
  /** Every follower, muted ones included (the list shows at most 200). */
  count: z.number().int(),
  /** My own follow: the band's Follow toggle. */
  me: output({ following: z.boolean(), muted: z.boolean(), reason: z.enum(FOLLOW_REASONS).nullable() }),
  followers: z.array(
    output({
      userId: id(),
      name: z.string(),
      me: z.boolean(),
      /** Why they first followed it: made it, were given something on it, were mentioned, chose to, were added (B-TH-068: ADDED). */
      reason: z.enum(FOLLOW_REASONS),
      /** Muted: the record's news does not reach them (a mention still does). */
      muted: z.boolean(),
      since: instant(),
      /** The colleague who added them, when someone else did. */
      addedBy: output({ id: id(), name: z.string() }).nullable(),
      // B-TH-068: a portal person of the record's outside company (a project's brand member), not one of our colleagues.
      outside: z.boolean(),
    }),
  ),
})

export const followersContract = defineContract({ params: recordParams, response: { 200: followersView } })

export const setMyFollowContract = defineContract({
  params: recordParams,
  body: input({
    /** False: unfollow (the follow is removed; a later mention follows again). */
    following: z.boolean(),
    /** True: keep following without the record's news (M on a notification); nothing follows me again on its own. */
    muted: z.boolean().default(false),
  }),
  response: { 200: followersView },
})

export const addFollowerContract = defineContract({
  params: recordParams,
  body: input({ /** An active colleague who may read the record's thread. */ userId: id() }),
  response: { 200: followersView },
})

// ---- B-TH-047 (N10, N25, X-G06): conversations waiting on us across records — "Customer replies" (Incoming) and "Supplier replies"
// (Purchasing › Orders). Each row only for a reader who may open its record (threads.read and the type's own view permission).
const waitingRowView = output({
  recordType: z.string(),
  recordId: id(),
  /** The record as a chip shows it (its number, code or name). */
  label: z.string(),
  companyId: id().nullable(),
  /** The customer or supplier the conversation is with (the record's party). */
  party: output({ id: id(), code: z.string(), name: z.string() }),
  /** The message that waits: the customer's or supplier's newest shared one. */
  lastMessage: output({ id: id(), at: instant(), channel: z.enum(MESSAGE_CHANNELS), authorName: z.string().nullable(), excerpt: z.string() }),
  /** Since when it waits on us, in working minutes on the record's company calendar (`calendar` false: clock minutes); amber over the rule's days. */
  waiting: output({ since: instant(), workingMinutes: z.number().int(), calendar: z.boolean(), amber: z.boolean(), thresholdDays: z.number().int() }),
})
export const waitingContract = defineContract({
  querystring: input({
    /** CUSTOMER: the customer wrote last ("Customer replies"); SUPPLIER: the supplier did ("Supplier replies"). */
    side: z.enum(WAITING_SIDES),
    /** One record type of the side only (e.g. PurchaseOrder). */
    recordType: z.string().regex(RECORD_TYPE).optional(),
    companyId: id().optional(),
    partyId: id().optional(),
    /** N33 (Incoming's filter bar on "Customer replies"): several customers, comma separated; each conversation's own wall stays. */
    partyIds: z
      .string()
      .max(1500)
      .transform((value) => value.split(','))
      .pipe(z.array(id()).min(1).max(30))
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    /** `next` of the page before, as it came. */
    cursor: z.string().min(1).max(200).optional(),
  }),
  response: {
    200: output({
      rows: z.array(waitingRowView),
      /** Every conversation of the side that waits on us and the reader may open (oldest first). */
      count: z.number().int(),
      /** false: more conversations wait than one read keeps (the list and its count are partial). */
      complete: z.boolean(),
      next: z.string().nullable(),
    }),
  },
})
// ---- end B-TH-047

// ---- session 5 (Owner round 2026-12-17, N24): the floor's questions that wait on the office (waiting-list.ts listFloorQuestions) ----------
const floorQuestionRowView = output({
  messageId: id(),
  /** The conversation: FloorRoom ("Floor · everybody"), TeamRoom, WorkOrder (a basket's chat) or ChatGroup (a chat with the brand). */
  recordType: z.string(),
  recordId: id(),
  /** The conversation as a chip shows it. */
  label: z.string(),
  companyId: id().nullable(),
  siteId: id().nullable(),
  /** A basket's chat: the basket's code; null otherwise. */
  basketCode: z.string().nullable(),
  /** Who asked, as the office reads a floor worker (null where the site's PERFORMANCE gate keeps it back: `authorHidden`). */
  authorName: z.string().nullable(),
  authorHidden: z.boolean(),
  excerpt: z.string(),
  at: instant(),
  /** Clock minutes since it was asked. */
  minutes: z.number().int(),
})
export const floorQuestionsContract = defineContract({
  querystring: input({
    companyId: id().optional(),
    siteId: id().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
  response: {
    200: output({
      rows: z.array(floorQuestionRowView),
      /** Every question that waits and the reader may open (oldest first). */
      count: z.number().int(),
      /** false: more questions wait than one read keeps. */
      complete: z.boolean(),
    }),
  },
})
// ---- end session 5 N24

// ---- B-TH-076 (X-G01; PL5, O-REC-ANY.summary-F01, P-ANY.summary): one summary row for any record — its type in words, its label, its
// state and its parent as a link; the office in its scope, the portal through the partner view only (404 in neutral words otherwise).
const summaryWords = output({ it: z.string(), en: z.string() })
const summaryLink = output({
  recordType: z.string(),
  recordId: id(),
  /** The record type in words ("Delivery note" / "Documento di trasporto"). */
  type: summaryWords,
  /** Its number or code as a chip shows it (the portal: our number, else their reference); null when it has none. */
  label: z.string().nullable(),
})
export const recordSummaryContract = defineContract({
  params: recordParams,
  response: {
    200: output({
      summary: output({
        recordType: z.string(),
        recordId: id(),
        type: summaryWords,
        label: z.string().nullable(),
        /** The portal reader's own reference (their PO number); null in the office answer and when they gave none. */
        theirRef: z.string().nullable(),
        /** Its state code and the state in words; null: a record with no state (a rider's measurements). */
        state: output({ code: z.string(), words: summaryWords }).nullable(),
        /** The record it belongs to (a delivery's order, a receipt's PO), only when the reader may open it; null: none or not theirs. */
        parent: summaryLink.nullable(),
        /** The portal's, an offer that waits for a yes or no: until which day, and who of theirs has the link to answer. null or absent: none waits. */
        waits: output({ until: z.string().nullable(), linkTo: z.string().nullable() }).nullable().optional(),
        // ---- follow-up (th9-web-b)
        /** OFFICE ONLY: the record's party (the customer or supplier its shared messages reach), so "Reply to <party>" is offered before the
         *  first message; null: the record has none (or is never shared). The portal answer never carries it. */
        party: output({ id: id(), name: z.string() }).nullable().optional(),
        // ---- end follow-up (th9-web-b)
      }),
    }),
  },
})
// ---- end B-TH-076

// ---- B-TH-091 (N4, L2-G11; T2-F07, T3-F12, PROJ.thread-F06): pins — a message pinned for everyone on the record (a pointer, never a
// copy of its words). The office reads every pin and who pinned it; a portal reader only the pins of messages shared with it.
const pinView = output({
  messageId: id(),
  pinnedAt: instant(),
  /** Office only: who pinned it. */
  pinnedBy: output({ id: id(), name: z.string().nullable() }).optional(),
  message: output({
    /** Null: a floor worker the site's gate keeps back (tw-s S.2, as the note's card), or no name. */
    authorName: z.string().nullable(),
    /** owr-s1-1 (THE face rule), portal only: a factory writer not given to the customer — no name ("The factory"). */
    authorHidden: z.boolean().optional(),
    /** owr-s1-2 (R18): deleted for everyone — `excerpt` '' and no file count, for every reader. */
    deleted: z.boolean().optional(),
    /** tw-s S.2, office only: who wrote it (a WORKER with no name: "A person on the floor"). */
    authorKind: z.enum(AUTHOR_KINDS).optional(),
    /** One line of its words (empty when it carries files only). */
    excerpt: z.string(),
    at: instant(),
    /** Office only: OFFICE (a note) or PARTNER (shared with the customer or supplier). */
    audience: z.enum(MESSAGE_AUDIENCES).optional(),
    attachmentCount: z.number().int(),
    /** Erased after a privacy request: the line says "removed". */
    removed: z.boolean(),
  }),
})
const pinsAnswer = output({ pins: z.array(pinView) })
const pinParams = input({ recordType: z.string().regex(RECORD_TYPE), recordId: id(), messageId: id() })
export const pinsContract = defineContract({ params: recordParams, response: { 200: pinsAnswer } })
export const pinContract = defineContract({ params: pinParams, response: { 200: pinsAnswer } })
export const unpinContract = defineContract({ params: pinParams, response: { 200: pinsAnswer } })
export const pinRequestNoteContract = defineContract({ params: input({ recordId: id() }), response: { 201: output({ pins: z.array(pinView), /** The office note the request's note became. */ messageId: id() }) } })
// ---- end B-TH-091

// ---- B-TH-092 (N6 = L2-G14; T5-F10, T8-F07, O-SAL-ORD-NEW.form-F07, P-HOME.actions-F02, P-CUS-NEW.message-F02): drafts on the server —
// one per person and record (and the portal's New order), the person's own only, kept until sent or discarded.
const draftView = output({
  /** The record it is for; null for the portal's New order. */
  recordType: z.string().nullable(),
  recordId: id().nullable(),
  /** The composer's mode: OFFICE (an office note) or PARTNER (a reply to the customer or supplier); null: not chosen. */
  audience: z.enum(MESSAGE_AUDIENCES).nullable(),
  body: z.string(),
  /** The composer's other fields as it saved them (subject, wanted date, To and Cc, order lines …). */
  fields: z.record(z.string(), z.unknown()),
  /** The files added to it that the person may still see. */
  attachments: z.array(attachmentView),
  /** "Draft saved 10:42". */
  savedAt: instant(),
  version: z.number().int(),
})
export const draftBody = input({
  audience: z.enum(MESSAGE_AUDIENCES).nullable().optional(),
  /** What was typed (up to 20 000 characters; empty while nothing is typed). */
  body: z.string().max(20000),
  fields: z.record(z.string(), z.unknown()).optional(),
  attachments: z.array(id()).max(50).optional(),
  /** The version last read: a newer one saved meanwhile (another tab) is replaced, and `replacedNewer` says so. */
  version: z.number().int().min(1).optional(),
})
const draftAnswer = output({ draft: draftView.nullable() })
const savedDraftAnswer = output({ draft: draftView, /** Another tab had saved a newer draft, now replaced ("newest wins"). */ replacedNewer: z.boolean() })
const draftListAnswer = output({
  drafts: z.array(output({ recordType: z.string().nullable(), recordId: id().nullable(), audience: z.enum(MESSAGE_AUDIENCES).nullable(), /** "Draft: Spring jackets". */ excerpt: z.string(), savedAt: instant() })),
})
export const getDraftContract = defineContract({ params: recordParams, response: { 200: draftAnswer } })
export const saveDraftContract = defineContract({ params: recordParams, body: draftBody, response: { 200: savedDraftAnswer } })
export const discardDraftContract = defineContract({ params: recordParams, response: { 200: output({ draft: z.null() }) } })
export const listDraftsContract = defineContract({ querystring: input({ recordType: z.string().regex(RECORD_TYPE).optional() }), response: { 200: draftListAnswer } })
// The portal's New order draft and the person's drafts (Home).
export const getRequestDraftContract = defineContract({ response: { 200: draftAnswer } })
export const saveRequestDraftContract = defineContract({ body: draftBody, response: { 200: savedDraftAnswer } })
export const discardRequestDraftContract = defineContract({ response: { 200: output({ draft: z.null() }) } })
export const listPortalDraftsContract = defineContract({ response: { 200: draftListAnswer } })
// ---- end B-TH-092

// ---- B-TH-093 (N18; T1-F13): Done — a work state apart from Close; office only (the portal is never told).
export const doneView = output({ at: instant(), by: output({ id: id(), name: z.string().nullable() }) })
export const setDoneContract = defineContract({
  params: recordParams,
  body: input({ /** true: mark done; false: open work again. */ done: z.boolean() }),
  response: { 200: output({ done: doneView.nullable() }) },
})
// ---- end B-TH-093
