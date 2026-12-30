import { SYSTEM_SAYS } from './system-says'
import { z } from 'zod'
import { defineEvent, /* B-SA-002 */ livePartyId } from '../events/define'
import { MESSAGE_AUDIENCES, MESSAGE_DIRECTIONS } from './rules'
import { CONTACT_STEPS } from './designer/contact'
import { DESIGNER_PASS_KINDS, DESIGNER_PASS_STATES } from './designer/passes'

/**
 * The record threads' events (plan A1 §3.4, §3.5; features COL-001, COL-006, COL-077). apps/factory-api's
 * platform/threads emits them in the transaction that writes the message:
 *   thread.message_posted   a message entered a record's thread (an internal note now; the email steps' sent and
 *                           received mail later): the record's thread and timeline panels refresh on the office
 *                           screens that may read the record's thread. It names no text. B-SA-002: it names the record's
 *                           customer for the office's live wall only (`partyId`, below), never in the live fields.
 *   thread.user_mentioned   one per person a note mentions: the notification centre (COL-006, PLT-138) turns it into
 *                           that person's notification. No live rule: a live message reaches everyone who may read
 *                           the thread, not one person.
 */
export const events = [
  defineEvent({
    type: 'thread.message_posted',
    context: 'threads',
    description: 'A message entered the thread of a record.',
    payload: z.strictObject({
      threadId: z.uuid(),
      messageId: z.uuid(),
      recordType: z.string(),
      recordId: z.uuid(),
      direction: z.enum(MESSAGE_DIRECTIONS),
      audience: z.enum(MESSAGE_AUDIENCES),
      // B-TH-045 (production lane T6): the batch one action wrote several messages in (a note to N records, the answer to N
      // orders of one customer): their notifications fold into ONE bell item per reader. Absent: a message of its own.
      batchId: z.uuid().optional(),
      // B-SA-002 (Sales page plan P17'): the customer of the thread's record, so an office person limited to some customers is
      // sent the live message of their customers' threads (events/live.ts): the thread's party, or a work order's, hold's or
      // NCR's WALL party (platform/threads/records.ts wallScopeOf); none (null) for a record of several customers or of none —
      // then only people of every customer receive it. Set by the API from the thread row, never a caller's value; never in the
      // live fields (party ids never reach the browser); optional, so an older event still parses.
      partyId: livePartyId(),
      // ---- B-SA-051 (Sales page plan R9 "ONE bell mechanism", P8; 13-backend B7; review C-7): a CHANGE NOTE — a SYSTEM office note
      // about a change of a sales order (the system line on the order's thread, B-SA-052; its floor note on each open work order,
      // B-SA-053). The followers' bell (platform/notifications/rules/threads.ts) tells everyone on the order of it, folded into ONE
      // item per reader and change (notifications/rules.ts orderChangeBatch), and never the person who made it. Set by the API from
      // the writing command (platform/threads/threads.ts writeMessage `change`), never a caller's value; none of them in the live
      // fields (no person, no count reaches a screen through the live channel); optional, so an older event still parses.
      //   causedById  the office person whose command made the change; null: nobody of the office (the customer withdrew, the
      //               system moved it). Present (even null) exactly on a change note.
      //   orderId     the sales order changed: the thread's own record on the order's thread; on a work order's thread the order
      //               whose change it carries (its followers read "WO-0142: its order SO-0142 changed — …").
      //   stillToDo   the steps still to do after the change (Still to do, counted by the writer): "2 steps still to do".
      causedById: z.uuid().nullable().optional(),
      orderId: z.uuid().optional(),
      stillToDo: z.number().int().min(0).optional(),
      // B-SA-052: the office people a notice of the SAME act already told (B-PR-32 tells the supervisor and the backup of the
      // customer's own withdrawal): the change note's bell leaves them out, so one act is one bell item per person.
      alreadyTold: z.array(z.uuid()).max(50).optional(),
      // Nobody is on the record and the goods are printed or being cut: who is told instead (platform/notifications/never-nobody.ts).
      alsoTell: z.array(z.uuid()).max(50).optional(),
      // ---- end B-SA-051
      // owr-s3-asks (N14 item 8): the approval request this message is the partner's answer to (written by its settle): the followers'
      // bell leaves out whoever the answer's own notice told, so one answer is one bell item per person. Set by the API only.
      approvalRequestId: z.uuid().optional(),
      // The designer's wall: the office's press "Send" on what a designer handed over has an Undo: the customer's bell and mail wait its seconds
      // and tell nothing when the message was taken back (portal/notifications/undo-wait). Set by the API only.
      undoable: z.literal(true).optional(),
    }),
    live: { permission: 'threads.read', fields: ['threadId', 'messageId', 'recordType', 'recordId'] },
  }),
  defineEvent({
    type: 'thread.user_mentioned',
    context: 'threads',
    description: 'An internal note on a record mentioned a person, who should be told.',
    payload: z.strictObject({
      threadId: z.uuid(),
      messageId: z.uuid(),
      recordType: z.string(),
      recordId: z.uuid(),
      userId: z.uuid(),
      authorId: z.uuid().nullable(),
      // B-TH-045: as thread.message_posted's batchId ("mentioned you on 12 orders" is one bell item).
      batchId: z.uuid().optional(),
      // A note of the system: what its notice says (./system-says.ts).
      says: z.strictObject({ key: z.enum(SYSTEM_SAYS), supplier: z.string().max(300) }).optional(),
    }),
  }),
  // B-W2a-20 (COL-011): someone followed, unfollowed or muted a record, or was added as its follower. The record's side
  // panel and the band's Follow toggle read its followers again. It names the record only.
  // ---- the designer's wall (threads/designer/contact): what goes between a factory designer and a customer goes through the office. Ids and
  // words of the kind only: never what the designer wrote, never the customer's name.
  //   designer_waits     a designer handed something over (words, a design, the wish to write): it waits for one press of the office
  //   designer_answered  the office sent it, did not, or passed the customer's words on; or the designer took it back
  //   designer_contact   the office opened, changed or stopped a contact (recordId null: for all orders of the customer)
  //   designer_wrote     a designer the office lets write wrote to the customer (the office reads along)
  defineEvent({
    type: 'thread.designer_waits',
    context: 'threads',
    description: 'Something of a factory designer waits for the office before it goes to the customer.',
    payload: z.strictObject({ passId: z.uuid(), kind: z.enum(DESIGNER_PASS_KINDS), recordType: z.string(), recordId: z.uuid(), userId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'threads.read', fields: ['recordType', 'recordId'] },
  }),
  defineEvent({
    type: 'thread.designer_answered',
    context: 'threads',
    description: "The office answered what a factory designer handed over, or passed the customer's words on to them.",
    payload: z.strictObject({ passId: z.uuid(), kind: z.enum(DESIGNER_PASS_KINDS), state: z.enum(DESIGNER_PASS_STATES), recordType: z.string(), recordId: z.uuid(), userId: z.uuid(), byId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'threads.read', fields: ['recordType', 'recordId'] },
  }),
  defineEvent({
    type: 'thread.designer_contact',
    context: 'threads',
    description: 'The office opened, changed or stopped the contact of a factory designer with a customer.',
    payload: z.strictObject({ actId: z.uuid(), step: z.enum(CONTACT_STEPS), recordType: z.string().nullable(), recordId: z.uuid().nullable(), userId: z.uuid(), byId: z.uuid().nullable(), partyId: livePartyId() }),
    live: { permission: 'threads.read', fields: ['recordType', 'recordId'] },
  }),
  defineEvent({
    type: 'thread.designer_wrote',
    context: 'threads',
    description: 'A factory designer the office lets write wrote to the customer: the office is told.',
    payload: z.strictObject({ messageId: z.uuid(), recordType: z.string(), recordId: z.uuid(), userId: z.uuid(), partyId: livePartyId() }),
  }),
  // ---- end the designer's wall
  // What the office wrote for a customer waits ten seconds on the server (threads/chat/waiting): its own handler sends it when its time comes.
  // Ids and the time only; no live rule (its writer's page knows it, nobody else reads it).
  defineEvent({
    type: 'thread.message_waits',
    context: 'threads',
    description: 'A message for the customer of a chat waits its ten seconds: it goes at `goesAt`, unless its writer takes it back.',
    payload: z.strictObject({ waitId: z.uuid(), recordType: z.string(), recordId: z.uuid(), goesAt: z.string() }),
  }),
  // It could not go when its time came (the chat closed, its writer lost the right …): its writer is told, whoever of the two sides they are.
  defineEvent({
    type: 'thread.message_not_sent',
    context: 'threads',
    description: 'A message of a chat that waited its ten seconds could not go: its words wait for their writer, who is told.',
    payload: z.strictObject({ waitId: z.uuid() }),
  }),
  defineEvent({
    type: 'thread.followers_changed',
    context: 'threads',
    description: "A record's followers changed (someone followed, unfollowed or muted it, or was added).",
    // B-SA-002: the record's customer for the office's live wall (as thread.message_posted's partyId).
    payload: z.strictObject({ recordType: z.string(), recordId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'threads.read', fields: ['recordType', 'recordId'] },
  }),
  // ---- B-TH-068 (threads plan TH-5, PROJ-G05): a colleague added by hand to a record (reason ADDED) — the notification centre
  // tells the person added ("Marco added you to …", platform/notifications/rules/projects.ts). No live rule: the bell's own
  // notification.created refreshes the screens. Ids only.
  defineEvent({
    type: 'thread.follower_added',
    context: 'threads',
    description: 'An office person was added by a colleague to the followers of a record (a project, an order …).',
    payload: z.strictObject({ recordType: z.string(), recordId: z.uuid(), userId: z.uuid(), byId: z.uuid() }),
  }),
  // ---- end B-TH-068
  // ---- B-CP-079 (customer page plan C7, D12): a customer asked its factory designer from a portal thread — the office-only note
  // that mentions the designer (and the backup) is written; its mentions tell them (thread.user_mentioned). Ids only, no live rule:
  // the note's own thread.message_posted refreshes the record's screens; the customer is never told of it.
  defineEvent({
    type: 'thread.factory_designer_asked',
    context: 'threads',
    description: "A customer asked its factory designer from a portal thread: an office-only note on the record mentions the designer and the backup.",
    payload: z.strictObject({ threadId: z.uuid(), messageId: z.uuid(), noteId: z.uuid(), recordType: z.string(), recordId: z.uuid() }),
  }),
  // ---- end B-CP-079
  // ---- owr-s1-2 (S1 THE CHAT, R18, D1 a): a message deleted FOR EVERYONE (a MessageErasure: its text stays in the database for the
  // owner; every read blanks it). Ids only — never its words; the live channel tells the open screens to read the thread again. A
  // message deleted for one person only ("for me") raises no event (nobody else's screen changes).
  defineEvent({
    type: 'thread.message_deleted',
    context: 'threads',
    description: 'A message of a thread was deleted for everyone: every read blanks it (the owner alone still reads its old text).',
    payload: z.strictObject({ threadId: z.uuid(), messageId: z.uuid(), recordType: z.string(), recordId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'threads.read', fields: ['threadId', 'messageId', 'recordType', 'recordId'] },
  }),
  // ---- end owr-s1-2
  // A conversation was marked done, or is open work again: whoever counts what waits counts again. No bell, and the customer is never told.
  defineEvent({
    type: 'thread.done_changed',
    context: 'threads',
    description: 'The office marked a conversation done, or opened it again.',
    payload: z.strictObject({ threadId: z.uuid(), recordType: z.string(), recordId: z.uuid(), done: z.boolean(), partyId: livePartyId() }),
    live: { permission: 'threads.read', fields: ['recordType', 'recordId'] },
  }),
  // One tap under a message ("OK", "Later"; or taken back). Ids only: the open screens read the chat again. No bell and no mail.
  defineEvent({
    type: 'thread.message_ok',
    context: 'threads',
    description: 'Somebody said OK or Later under a message, or took it back.',
    payload: z.strictObject({ threadId: z.uuid(), messageId: z.uuid(), recordType: z.string(), recordId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'threads.read', fields: ['threadId', 'messageId', 'recordType', 'recordId'] },
  }),
] as const
