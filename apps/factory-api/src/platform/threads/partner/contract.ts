import { z } from 'zod'
import { CARD_KINDS } from '../chat/card-kinds'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { CHAT_WAIT_PROBLEMS, CHAT_WAIT_STATES } from '@nexus/factory-domain/threads/chat/waiting'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { MAX_ATTACHMENTS, MAX_BODY_LENGTH, MESSAGE_CHANNELS, RECORD_TYPE, THREAD_STATUSES } from '@nexus/factory-domain/threads/rules'
import { COMPOSER_REASONS, PARTNER_SIDES, PARTNER_THREADS_MAX, PARTNER_THREADS_PAGE } from '@nexus/factory-domain/threads/partner/rules'
import { attachmentView } from '../contract'
import { oksView } from '../chat/oks-contract'
import { linkedMessageView } from '../contract' // B-TH-050
import { portalQuietEventView } from '../contract' // owb- po2.3; owr-s1-c2: + who, line
import { MAX_MENTIONS } from '@nexus/factory-domain/threads/rules' // owr-s1-3 s3.2
import { faceView } from '../chat/contract' // owr-s1-3 s3.2
import { FLOOR_KINDS } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24

/**
 * A record's thread as the partner sees it (B-W2b-168; COL-059, COL-060; design portal.frame › thread, portal.customer.home
 * › recent-messages): the routes `/portal/threads…` of a portal session. Only what is shared with the party: our messages
 * and theirs, by mail or in the portal, never an internal note, never who in the office wrote what beyond the name on the
 * message, never the thread's last activity (internal notes move it). Pages run newest first: send back `nextCursor`.
 */

const recordParams = input({ recordType: z.string().regex(RECORD_TYPE), recordId: id() })

/** The record as the partner knows it (RefPair: their reference first, ours second). */
export const partnerRecordView = output({
  type: z.string(),
  id: id(),
  theirRef: z.string().nullable(),
  ourRef: z.string().nullable(),
  /** One line under it (the order a document belongs to; the account's name). */
  subtitle: z.string().nullable(),
  /** Its status code (the portal says it in the partner's words). */
  status: z.string().nullable(),
  // ---- TH-5 follow-up (B-TH-253): the record's date as its partner view gives it (a project's target date, an order's date; the
  // portal search already sends the same one), null when it has none. Optional for older answers.
  date: instant().nullable().optional(),
  // ---- end TH-5 follow-up
})

/** A message as the partner reads it. */
export const partnerMessageView = output({
  id: id(),
  /** COMPANY: we sent it; PARTNER: they wrote it (by mail or in the portal). */
  side: z.enum(PARTNER_SIDES),
  /** owb- po2.3: a quiet line's event (key, args, count — grouped at read time); null: an ordinary message. */
  event: portalQuietEventView.nullable().optional(),
  /** EMAIL: by mail (our mail, or their reply to it); PORTAL: written in the portal; APP: by us in the app. */
  channel: z.enum(MESSAGE_CHANNELS),
  author: output({
    /**
     * The person's name. owr-s1-1 (THE face rule): null for a message of ours whose writer is not given to this customer, a system
     * message or a nameless one — then `hidden` (the web draws "The factory"), old messages too.
     */
    name: z.string().nullable(),
    /** The reader wrote it in the portal. */
    mine: z.boolean(),
    /** owr-s1-1: a factory writer the portal does not name ("The factory"). Optional for the web's typed demo data. */
    hidden: z.boolean().optional(),
    /** The designer's wall: the office wrote it for one of its designers ("from our designer"); never who. */
    fromDesigner: z.boolean().optional(),
  }),
  /**
   * owr-s1-2 (the S1 lead's contract change; look rows r19, r20): the writer's Face key — the key the profile route opens: `u:<userId>`
   * named (one of your people, a factory person given to your brand) · `factory:<n>` "The factory" · `c:<16 hex>` a mail sender with no
   * account · null for a system or quiet line. Never a `u:` key of an office person outside the owner's pool.
   */
  authorFaceKey: z.string().nullable().optional(),
  /**
   * owr-s1-c2 (the finish walk W3; prototype ui.js:97 msgFace: `role + ' · Seed Factory A'`): a NAMED factory writer's role in words
   * (the face's role), drawn before the factory's name ("Designer · Seed Factory A"); null / absent: none (the customer's own people,
   * "The factory", a system line).
   */
  authorRole: output({ en: z.string(), it: z.string() }).nullable().optional(),
  body: z.string(),
  /** The sanitised HTML of a reply by mail; null otherwise. */
  bodyHtml: z.string().nullable(),
  /** The attached files the reader may see (shared with the party, available), in order; the others are left out. */
  attachments: z.array(attachmentView),
  /**
   * Session 5 N23: a floor person's paper rides on this message and waits for the office ("A file waits for the office.":
   * fd/threads/chat/floor-bridge PAPER_WAITS_WORDS.portal) — never its name, size, id or how many; absent: nothing waits.
   */
  fileWaits: z.literal(true).optional(),
  /** A mail of theirs that the factory put into the chat by hand (never who did). */
  byHand: z.literal(true).optional(),
  /** On the reader's side's own message: somebody of the factory opened the chat since (the company, never who). Absent: sent. */
  seen: z.literal(true).optional(),
  /** What people said under it with one tap (the reader's own colleagues by name, the factory's only counted); absent: nobody. */
  oks: oksView.optional(),
  /** Session 5 N24: "Update" · "Question" on a floor person's post in a chat with the floor; absent: a plain message. */
  floorKind: z.enum(FLOOR_KINDS).optional(),
  // ---- B-TH-050 (thread-G20): the shared message it answers or corrects, and the newest shared message that corrects it ("Corrected
  // below"). A shared message points only at a shared one (the database's rule): never at an office note or a mail taken back.
  // tw-s S.1: a portal quote says who wrote it (its kind), erased, `mine` and the files the reader may open — never the office-only
  // `authorId` or `audience` (not read on a shared-only read).
  replyTo: linkedMessageView.nullable().optional(),
  corrects: linkedMessageView.nullable().optional(),
  correctedBy: output({ id: id(), at: instant() }).nullable().optional(),
  // ---- end B-TH-050
  // ---- B-TH-079 (thread-G09): its writer was erased after a privacy request ("Message removed after a privacy request").
  erased: z.boolean().optional(),
  // ---- owr-s1-2 (R18, D1 a): deleted for everyone — `body` '', `bodyHtml` null, no files ("This message was deleted"); absent: not
  // deleted. A message the person deleted for themselves is not on the page at all.
  deleted: output({ at: instant() }).nullable().optional(),
  // ---- owr-s1-3 s3.2 (S1-contract § 4 "Mentions"): the people of this chat the message names, through the face rule (a factory person
  // not given to the brand is "The factory": no id). Absent: it names nobody.
  mentions: z.array(faceView).optional(),
  at: instant(),
})
export type PartnerMessageView = z.infer<typeof partnerMessageView>

const composerView = output({
  /** The person may write now. */
  canPost: z.boolean(),
  /** Why not (PREVIEW, NO_COMMENT: the person's access reads only, CLOSED: we closed the conversation). */
  reason: z.enum(COMPOSER_REASONS).nullable(),
  /** The reason in the person's language; null when they may write. */
  words: z.string().nullable(),
  /** Our mail on this thread carries its reply address: "You can also answer our e-mails". */
  replyByEmail: z.boolean(),
  /** That sentence in the person's language, or null. */
  hint: z.string().nullable(),
  // ---- B-TH-085 (T6-F07): whether the person may attach files now, and why not in words (the outside uploads' sentence while the
  // virus scanner does not run here, their access, a closed conversation). Optional for the web's typed demo data.
  uploads: output({ open: z.boolean(), words: z.string().nullable() }).optional(),
})

/**
 * One message of the person for the factory in its ten seconds (../chat/portal-waiting.ts): theirs alone. `inMs`: how long it still waits, by the server's
 * clock; `problem`: why it could not go.
 */
export const partnerWaitingView = output({
  id: id(),
  state: z.enum(CHAT_WAIT_STATES),
  body: z.string(),
  attachments: z.array(output({ id: id(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number().int(), seconds: z.number().int().optional() })),
  at: instant(),
  inMs: z.number().int(),
  problem: z.enum(CHAT_WAIT_PROBLEMS).nullable(),
  messageId: id().nullable(),
  replyToMessageId: id().nullable(),
})

export const partnerThreadView = output({
  /** The person's own messages that have not gone yet (absent: none). */
  waiting: z.array(partnerWaitingView).optional(),
  record: partnerRecordView,
  /** Null: no message yet (the first post makes the thread). */
  thread: output({ id: id(), status: z.enum(THREAD_STATUSES) }).nullable(),
  messages: z.array(partnerMessageView),
  nextCursor: z.string().nullable(),
  composer: composerView,
  /** B-TH-027: the person's own reading ("New since your last visit"); null: no message yet. Always sent; optional for the web's typed demo data. */
  reading: output({ lastReadMessageId: id().nullable(), newCount: z.number().int(), firstNewMessageId: id().nullable() }).nullable().optional(),
  /** The designer's wall: who of the factory's designers writes with the customer on this order now (first names); absent: none. */
  designers: z.array(z.string()).optional(),
  /** On an order, its newest page: the sent order whose talk came before this one (absent: none). */
  before: output({ type: z.literal('PortalOrderRequest'), id: id() }).optional(),
  /** On a sent order that became an order: nothing new is written here; the order, with the customer's own number of it. */
  now: output({ type: z.literal('SalesOrder'), id: id().nullable(), number: z.string().nullable() }).optional(),
})

// ---- B-TH-027: the person read the conversation up to a message (default the newest shared with them) ---------------------
export const markPartnerReadContract = defineContract({
  params: recordParams,
  body: input({ messageId: id().optional() }),
  response: { 200: output({ reading: output({ lastReadMessageId: id().nullable(), newCount: z.number().int(), firstNewMessageId: id().nullable() }) }) },
})
// ---- end B-TH-027

export const readPartnerThreadContract = defineContract({
  params: recordParams,
  querystring: input({
    /** `nextCursor` of the previous page. */
    cursor: z.string().max(80).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: { 200: partnerThreadView },
})

// ---- B-TH-085 (threads plan TH-7, G1; T6, P-CUS-NEW.files): the customer attaches files from its portal ------------------------
/** A file the portal announces: its name, type, size and SHA-256; "This is a measurement sheet" ticked or not. */
export const partnerFileBody = {
  originalName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** T6-F08: "This is a measurement sheet" — body data, opened in the office only by who holds the measurements right. */
  measurementSheet: z.boolean().optional(),
  /**
   * owr-s1-3 s3.3: a voice message's length in seconds, required for a sound (audio/webm, ogg, mp4, mpeg, aac, wav: filed as AUDIO, its own
   * cap of 200 apart from the 50 files) — at most 120 (400 refusal/VOICE_TOO_LONG otherwise). Checked, never stored, never answered.
   */
  durationSeconds: z.number().positive().optional(),
}
/** The file as the portal follows it (PENDING_UPLOAD → after the virus scan AVAILABLE; QUARANTINED: held). */
export const partnerFileView = output({ id: id(), originalName: z.string(), kind: z.string(), sizeBytes: z.number().int(), status: z.string(), measurementSheet: z.boolean() })
/** The announce's answer: the file and where to PUT its bytes (5 minutes). */
export const partnerUploadAnswer = output({ file: partnerFileView, upload: output({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant() }) })
export const announcePartnerFileContract = defineContract({ params: recordParams, body: input(partnerFileBody), response: { 201: partnerUploadAnswer } })
export const completePartnerFileContract = defineContract({ params: input({ recordType: z.string().regex(RECORD_TYPE), recordId: id(), fileId: id() }), response: { 200: output({ file: partnerFileView }) } })
// ---- end B-TH-085

export const postPartnerMessageContract = defineContract({
  params: recordParams,
  body: input({
    body: z.string().max(MAX_BODY_LENGTH),
    /** Files of this record shared with you (available) to attach. */
    attachments: z.array(id()).max(MAX_ATTACHMENTS).optional(),
    /** B-CP-079: also ask your factory designer (409 in words when it cannot be asked here; nothing is posted then). */
    askFactoryDesigner: z.boolean().optional(),
    // ---- pt-s S.1 (S.6, the portal reply link): the shared message of this record's conversation the post answers (409 in words when
    // it cannot be answered here; nothing is posted then). No correctsMessageId: a portal person never corrects (the strict input
    // refuses an unknown key).
    replyToMessageId: id().optional(),
    // ---- end pt-s S.1
    // ---- owr-s1-3 s3.2: the people of this chat the post names (each one offered by the chat's people read; anyone else → 400
    // refusal/MENTION_NOT_IN_CHAT "Not in the list? Add the person first.", and nothing is posted).
    mentions: z.array(id()).max(MAX_MENTIONS).optional(),
  }),
  response: {
    201: output({
      thread: output({ id: id(), status: z.enum(THREAD_STATUSES) }),
      /** pt-s S.4: with `replyTo` as the portal read quotes it (no author id, no audience; `mine` for the writer's own post). */
      message: partnerMessageView,
      /** B-CP-079: asked (the name: "We asked Giulia Verdi."), or posted without the ask (the day's asks used up), in words; null: not asked for. */
      designerAsk: output({ asked: z.boolean(), name: z.string().nullable(), words: z.string() }).nullable().optional(),
    }),
  },
})

/** POST /portal/threads/:recordType/:recordId/messages/waiting (portal.comment): checked as a post, then it waits its ten seconds. */
export const waitingPartnerMessageContract = defineContract({ params: recordParams, body: postPartnerMessageContract.body, response: { 201: output({ waiting: partnerWaitingView, designerAsk: output({ asked: z.boolean(), name: z.string().nullable(), words: z.string() }).nullable() }) } })
/** POST /portal/threads/waiting/:waitId/undo and …/send: its writer's alone; how it stands then. */
export const partnerWaitingActContract = defineContract({ params: z.strictObject({ waitId: z.string() }), response: { 200: output({ waiting: partnerWaitingView }) } })

// ---- what waits for the customer's answer in a chat (../chat/cards.ts) ------------------------------------------------------------
const cardWords = output({ it: z.string(), en: z.string() })
export const chatCardView = output({
  id: id(),
  kind: z.enum(CARD_KINDS),
  /** The questions its one answer is for (several designs are one card), each at the version read. */
  requests: z.array(output({ id: id(), version: z.number().int(), /** Its files as this card was made: the yes says what it was for. */ files: z.array(id()) })),
  /** What it is about, in both languages; null: an amount goes with it and this person sees none. */
  about: cardWords.nullable(),
  question: z.string().nullable(),
  facts: z.array(output({ label: z.string(), value: z.string() })),
  pictures: z.array(output({ id: id(), originalName: z.string(), contentType: z.string() })),
  files: z.number().int(),
  /** An amount goes with it (never which, to a person who sees none). */
  priced: notMoney(z.boolean()),
  money: money.price(output({ currency: z.string(), now: z.number().int(), before: z.number().int().nullable(), /** On top of the order; else what the order comes to. */ extra: notMoney(z.boolean()) }).nullable()),
  /** Whether the reader answers it, or somebody else of theirs (`who`, by name; none: nobody can now). */
  answers: z.enum(['YOU', 'COLLEAGUE']),
  who: z.array(z.string()),
  /** "Yes" is one tap here; else its own window opens. */
  oneTap: z.boolean(),
  dueAt: instant(),
})
/** GET /portal/chat/threads/:recordType/:recordId/cards (threads.read). */
export const chatCardsContract = defineContract({ params: recordParams, response: { 200: output({ cards: z.array(chatCardView), /** What this reader answered here a moment ago and can still take back (POST /portal/approvals/holds/undo). */ said: output({ holdIds: z.array(id()), yes: z.number().int(), change: z.number().int(), inMs: z.number().int() }).nullable() }) } })

/** The party's conversations, newest message first (the Messages list; Home's "recent messages from us"). */
export const listPartnerThreadsContract = defineContract({
  querystring: input({
    /** company: the conversations with a message of ours, each by our newest one (Home's "Recent messages from us"); default any. */
    from: z.enum(['any', 'company']).default('any'),
    limit: z.coerce.number().int().min(1).max(PARTNER_THREADS_MAX).default(PARTNER_THREADS_PAGE),
  }),
  response: {
    200: output({
      conversations: z.array(
        output({
          record: partnerRecordView,
          thread: output({ id: id(), status: z.enum(THREAD_STATUSES) }),
          /** Its newest shared message (of ours, with from=company). */
          last: output({
            id: id(),
            side: z.enum(PARTNER_SIDES),
            channel: z.enum(MESSAGE_CHANNELS),
            authorName: z.string().nullable(),
            /** owr-s1-1 (THE face rule): a factory writer the portal does not name — `authorName` null, the web draws "The factory". */
            authorHidden: z.boolean().optional(),
            /** owr-s1-2 (R18): deleted for everyone — `excerpt` '' and no files. */
            deleted: z.boolean().optional(),
            /** The start of its text, one line. */
            excerpt: z.string(),
            attachmentCount: z.number().int(),
            at: instant(),
          }),
          /** B-TH-027: messages new to the person (after their own mark). Always sent; optional for the web's typed demo data. */
          newCount: z.number().int().optional(),
        }),
      ),
    }),
  },
})
