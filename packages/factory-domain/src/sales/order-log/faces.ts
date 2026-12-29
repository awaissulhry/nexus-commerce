import { PRINT_BACK_ACTION } from '../../production/print-start/take-back'
import { DRAWING_PAGES_ACTION } from '../../production/print-start/pages'
import { PRINT_DRAWING_ACTION } from '../../production/print-start/untold'
import { PRICE_BACK_ACTION, PRICE_GIVEN_ACTION } from '../order-price/rules'
import { CONFIRM_AGAIN_ACTION, CONFIRM_BACK_ACTION } from '../orders/confirm-back'
import { CANCEL_BACK_ACTION, CLOSE_BACK_ACTION, REFUSE_BACK_ACTION } from '../orders/end-back'
/**
 * The ONE order log, three faces (owb- order workflow, research R-base D; design plan § 5zk C, § 5zl; prototype core.js whoFace
 * and P_WHAT). The log is the AuditLog rows of one order's records (the order, its lines, its request, its shipments, its
 * files); this file says WHO each reader sees on a row and WHICH rows a customer may read. Pure: the API reads the rows (in
 * the tenant's scope, for ONE record, after the brand wall) and the names, and passes them in; the builder
 * (./build, owb-b3) makes the answer.
 *
 *   office  a person by name: an office user, a customer's person; a floor worker by name only where the site's PERFORMANCE
 *           gate is open (apps/factory-api people/privacy/worker-gate — its rule is pure already: the API passes its `open`
 *           here as `workerNamesOpen`), else the DEPARTMENT the work was done in, never the worker
 *   portal  "The factory" for ANY factory person (office or floor), never a name; the customer's own colleague by name; and
 *           only the rows of the ALLOW-list below — never a hide-list: a new kind of row stays hidden until it is put here
 *   floor   "You" for the device's own worker, "Office" for the office (and the customer: the floor never reads a customer's
 *           name), the DEPARTMENT for another worker — never a colleague's name on the floor
 *   SYSTEM  a row the system wrote (a scheduler, a rule), in every door
 */

/** Who wrote an audit row (AuditLog.audience). */
export const LOG_AUDIENCES = ['OFFICE', 'FLOOR', 'PARTNER', 'LINK', 'SYSTEM'] as const
export type LogAudience = (typeof LOG_AUDIENCES)[number]

/** The three doors that read the log. */
export const LOG_DOORS = ['office', 'portal', 'floor'] as const
export type LogDoor = (typeof LOG_DOORS)[number]

export const WHO_FACES = ['PERSON', 'THE_FACTORY', 'YOU', 'OFFICE', 'DEPARTMENT', 'SYSTEM'] as const
export type WhoFace = (typeof WHO_FACES)[number]

/** The `who` of a log row (OrderLogRow.who). */
export interface WhoOfRow {
  readonly face: WhoFace
  /** A name only on PERSON; null on every other face. */
  readonly name: string | null
  /** The department's number on DEPARTMENT (when known); else null. */
  readonly departmentNo: number | null
}

/** What the face rule reads of a row, as the API looked it up. */
export interface LogActorRow {
  readonly audience: LogAudience
  readonly actorId: string
  /**
   * The actor's name: an office user's, a customer person's (a partner or link session), a worker's. The rule decides whether
   * it is shown; the API may leave a worker's name null where the gate is closed (worker-gate `lookup` returns no id then).
   */
  readonly actorName: string | null
  /** PARTNER and LINK rows: the party of the person who wrote it. */
  readonly actorPartyId?: string | null
  /** FLOOR rows: the department of the station the work was done at, when known. */
  readonly departmentNo?: number | null
}

/** The reader's side of the rule. */
export interface FaceGate {
  /** office: the site's PERFORMANCE gate is open (people/privacy worker-gate `open`): a worker may be named. */
  readonly workerNamesOpen: boolean
  /** portal: the reader's party (its own colleagues show by name). */
  readonly viewerPartyId?: string | null
  /** floor: the device's signed-in worker ("You"). */
  readonly viewerWorkerId?: string | null
}

const face = (kind: WhoFace, name: string | null = null, departmentNo: number | null = null): WhoOfRow => ({ face: kind, name: kind === 'PERSON' ? name : null, departmentNo: kind === 'DEPARTMENT' ? departmentNo : null })

/** Who a reader of `door` sees on one row. */
export function whoFaceOf(row: LogActorRow, door: LogDoor, gate: FaceGate): WhoOfRow {
  if (row.audience === 'SYSTEM') return face('SYSTEM')
  const department = row.departmentNo ?? null
  switch (door) {
    case 'office':
      if (row.audience === 'FLOOR') return gate.workerNamesOpen && row.actorName ? face('PERSON', row.actorName) : face('DEPARTMENT', null, department)
      return face('PERSON', row.actorName)
    case 'portal': {
      const ownParty = (row.audience === 'PARTNER' || row.audience === 'LINK') && !!gate.viewerPartyId && row.actorPartyId === gate.viewerPartyId
      return ownParty ? face('PERSON', row.actorName) : face('THE_FACTORY')
    }
    case 'floor':
      if (row.audience === 'FLOOR') return gate.viewerWorkerId && row.actorId === gate.viewerWorkerId ? face('YOU') : face('DEPARTMENT', null, department)
      return face('OFFICE')
  }
}

/**
 * The floor's face of many rows at once (owb- S5's basket read calls it: `floorFaceOf(rows, gate)`): "You", "Office" or the
 * department, never a name.
 */
export function floorFaceOf(rows: readonly LogActorRow[], gate: Pick<FaceGate, 'viewerWorkerId'>): WhoOfRow[] {
  return rows.map((row) => whoFaceOf(row, 'floor', { workerNamesOpen: false, viewerWorkerId: gate.viewerWorkerId ?? null }))
}

// ---- the actions: one word and one icon each ----------------------------------------------------------------------------------

/**
 * The audit actions of the warehouse leg (S3 ss1), "Take it back" (S1 po1.2) and the picture (owb-b3): the base names them
 * here so the allow-list and the faces hold them before their commands land. A command writes its audit row with these names
 * (`tools.audit({ action: … })`, or its command name equal to it).
 */
export const PICTURE_SET_ACTION = 'orders.picture.set'
/** The baskets of a line show another design than the one they were printed with (a row on the line: its file). */
export const NEW_DESIGN_ON_FLOOR_ACTION = 'production.newDesignOnFloor'
export const TAKE_BACK_ACTION = 'portalOrdering.takeBack'
/** A sent order answered with a quote names the order made from it: kept in its history, and no row of the log (the order's own "Confirmed" says it). */
export const ORDER_OF_QUOTE_ACTION = 'portalOrdering.orderOfQuote'
export const LEG_ARRIVED_ACTION = 'shipping.warehouseLeg.arrived'
export const LEG_FORWARDED_ACTION = 'shipping.warehouseLeg.forwarded'
export const LEG_LABEL_ACTION = 'shipping.warehouseLeg.label'
/** Some pieces went out of our warehouse on their own. */
export const PART_SENT_ACTION = 'shipping.warehousePart.sent'
/**
 * owr-s2-2 P10 (prototype files.js:79-90 flog "File asked" / "File arrived" / "File ask cancelled"): the customer's ask to the factory
 * for a file (CustomerFileAsk), written on the ask's ORDER record (SalesOrder or PortalOrderRequest) so the ONE log shows it to both
 * doors: asked (after { askId, what }), answered with a file (after { askId, what, fileId, fileName }), withdrawn (after { askId, what }).
 */
export const FILE_ASK_ACTION = 'orders.customerFileAsk.ask'
export const FILE_ASK_ANSWER_ACTION = 'orders.customerFileAsk.answer'
export const FILE_ASK_WITHDRAW_ACTION = 'orders.customerFileAsk.withdraw'
/**
 * owr-s2-9b (prototype files.js:101-104 flog "File accepted" / "File asked again"): the customer's answer to the file that came — accepted
 * (after { askId, what, fileId }) or asked again with its why (after { askId, nextAskId, what, why, fileId }): both doors read it.
 */
export const FILE_ASK_ACCEPT_ACTION = 'orders.customerFileAsk.accept'
export const FILE_ASK_AGAIN_ACTION = 'orders.customerFileAsk.askAgain'
/**
 * owb-of-wf3 (walk fix; the Owner 2026-11-30 "Follow the design": prototype core.js:496 canEditOrder, the office adds a piece to a
 * draft, a SENT or a confirmed order; P_WHAT shows "Line added" to the customer): a line the OFFICE added to a SENT request
 * (apps/factory-api portal-ordering requests.ts addSentLine). On the customer's ALLOW-list but NOT own-rows-only: once the order is
 * sent, the factory's added line is the customer's news ("Lines added" by "The factory"); the factory's lines on a draft stay inside.
 */
export const SENT_LINE_ADDED_ACTION = 'portalOrdering.addSentLine'
/**
 * owb-of-wf5 (walk fix; the Owner 2026-11-30 "Follow the design": prototype core.js:496 canEditOrder — the office edits a SENT order's
 * cells and takes a line out as on a confirmed one; P_WHAT shows "Sizes · piece n", "Pieces · piece n", "Material · piece n", "Product ·
 * piece n", "Note on the order · piece n" and "Line taken out" to the customer): a line the OFFICE changed or took out of a SENT request
 * (apps/factory-api portal-ordering requests.ts, the SENT branch of changeLine / changeCustomLine / removeLine). On the customer's
 * ALLOW-list but NOT own-rows-only, as SENT_LINE_ADDED_ACTION: once the order is sent, the factory's change is the customer's news ("Line
 * changed" / "Line taken out" by "The factory"); the factory's changes on a draft stay inside.
 */
export const SENT_LINE_CHANGED_ACTION = 'portalOrdering.changeSentLine'
export const SENT_LINE_REMOVED_ACTION = 'portalOrdering.removeSentLine'
/**
 * s2-sent-lines (session 2 PR 4 of 2026-12-17): the office put a line taken out of a SENT request back (after { seq, line: its words }), or
 * changed how many people a made-to-measure row of it is for (before / after { seq, people: how many }; never a name). The customer's news
 * as the two above: on its ALLOW-list, not own-rows-only.
 */
export const SENT_LINE_PUT_BACK_ACTION = 'portalOrdering.putBackSentLine'
export const SENT_PEOPLE_CHANGED_ACTION = 'portalOrdering.changeSentPeople'
/**
 * owb-of-wf5: the office changed the subject or the wanted day of a SENT request (requests.ts changeHeader, its SENT branch). OFFICE only:
 * the design's log rows "Subject" and "Wanted date" are not on P_WHAT (the customer reads the new subject and day on its order itself),
 * so it is on no customer list and reads "A change" (OTHER) in the office's log.
 */
export const SENT_HEADER_CHANGED_ACTION = 'portalOrdering.changeSentHeader'
/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, N11): a file of the order's family renamed, replaced by a new version, removed (its
 * bytes stay) or put back — by the office (its own command's row) or by the customer in the portal (the person's own row, written after
 * the system's write as every portal file write). Both doors read them (the portal: only rows on a file shared with it). The system's
 * own write of a portal act carries another action (not named here: the office reads it as "A change" by the system, as before).
 */
export const FILE_RENAMED_ACTION = 'files.rename'
export const FILE_REPLACED_ACTION = 'files.requestVersion'
export const FILE_REMOVED_ACTION = 'files.remove'
export const FILE_PUT_BACK_ACTION = 'files.putBack'
export const PORTAL_FILE_RENAMED_ACTION = 'portal.files.rename'
export const PORTAL_FILE_REPLACED_ACTION = 'portal.files.replace'
export const PORTAL_FILE_REMOVED_ACTION = 'portal.files.remove'
export const PORTAL_FILE_PUT_BACK_ACTION = 'portal.files.putBack'

/**
 * s2-lines-tabs (session 2 PR 3 of 2026-12-17, O1): the new lines a customer asks for after Confirm, each a row on its sales order (asked,
 * changed, withdrawn by the customer; confirmed or refused by the factory). Both doors read them; no row of them holds a price.
 */
export const LINE_ASKED_ACTION = 'orders.lineAsked'
export const LINE_ASK_CHANGED_ACTION = 'orders.lineAskChanged'
export const LINE_ASK_WITHDRAWN_ACTION = 'orders.lineAskWithdrawn'
export const LINE_ASK_CONFIRMED_ACTION = 'orders.lineAskConfirmed'
export const LINE_ASK_REFUSED_ACTION = 'orders.lineAskRefused'
/** s2-lines-tabs (plan item 8): a confirmed line's customer's note or material in words changed (never a price). */
export const LINE_DETAILS_CHANGED_ACTION = 'orders.changeLineDetails'
/** s2-lines-tabs: a confirmed line's own delivery address changed: said as `orders.changeShipTo` is ("Deliver to"), the line, never the address. */
export const LINE_SHIP_TO_CHANGED_ACTION = 'orders.changeLineShipTo'

/** N16 (owner round 2026-12-17, Session 3): the audit actions of the step shown, set by hand and undone (api sales/orders/step-set.ts). */
export const STEP_SET_ACTION = 'orders.setStep'
export const STEP_UNDO_ACTION = 'orders.undoStep'
export const STEP_ACTIONS: ReadonlySet<string> = new Set([STEP_SET_ACTION, STEP_UNDO_ACTION])

/**
 * N22 (owner round 2026-12-17, Session 6): the customer's Admin shares prices, addresses or its customers' contact details with the
 * designers on this order, and stops it (api modules/brand-privacy; after { what }, before { what } on the stop). Both doors read them.
 */
export const DESIGNERS_SHARE_ACTION = 'brandPrivacy.share'
export const DESIGNERS_STOP_ACTION = 'brandPrivacy.stop'

/**
 * A confirmed order changed by the office: its lines or its own details (api sales/orders/amend.ts; after { changes: [{ change, seq,
 * piecesBefore, piecesAfter }], pieces: { before, after } }). ONE audit action, several words: ./build amendedRow reads which.
 */
export const AMEND_ACTION = 'orders.amend'
/** What is left of lines will not be made, and such lines opened again (api sales/orders/close-lines.ts); a charge put on the order. */
export const LINES_CLOSED_ACTION = 'orders.closeLines'
export const LINES_REOPENED_ACTION = 'orders.reopenLines'
export const CHARGE_ADDED_ACTION = 'orders.addCharge'

/** The words of the log (factory-web lib/change-log: `action.<KEY>` in its catalogue, EN + IT). */
export const ORDER_LOG_ACTIONS = [
  'DRAFT_STARTED',
  'DRAFT_CHANGED',
  'DRAFT_DELETED',
  'DRAFT_BROUGHT_BACK',
  'LINES_ADDED',
  'LINE_CHANGED',
  'LINE_TAKEN_OUT',
  // s2-sent-lines: a line taken out put back — on the customer's ALLOW-list when the office did it on a SENT order.
  'LINE_PUT_BACK',
  'PEOPLE_CHANGED',
  'PRICES_TAKEN',
  'FILE_ADDED',
  'ARTWORK_SHARED',
  'SENT',
  'TAKEN_BACK',
  'WITHDRAWN',
  'REFUSED',
  'CONFIRMED',
  // A sent order answered with a quote: we made an offer, nothing is confirmed yet (./build offerRow). On the customer's list as the accept is.
  'OFFER_MADE',
  'PROMISE_MOVED',
  'PICTURE_SET',
  'DELIVER_TO',
  'CHANGE_ACCEPTED',
  'READY',
  'CANCELLED',
  'CLOSED',
  'SHIPPED',
  'AT_OUR_WAREHOUSE',
  'LABEL_RECEIVED',
  'SENT_ON',
  'DELIVERED',
  // owr-s2-2 P10: the customer's ask to the factory for a file — on the customer's ALLOW-list (both doors read it).
  'FILE_ASKED',
  'FILE_ARRIVED',
  'FILE_ASK_CANCELLED',
  // owr-s2-9b: the customer's answer to the file that came — on the customer's ALLOW-list (both doors read it).
  'FILE_ACCEPTED',
  'FILE_ASKED_AGAIN',
  // s3-files (N11): a file renamed, replaced, removed or put back — on the customer's ALLOW-list (both doors read it).
  'FILE_RENAMED',
  'FILE_REPLACED',
  'FILE_REMOVED',
  'FILE_PUT_BACK',
  // owb-b7 (S2 ask 09:18, S5 ask 09:28; the base's allow-list): OFFICE words only — none of their actions is on the customer's
  // ALLOW-list below (the customer never reads the floor restriction, who answered a notice, a download, who was given the order,
  // a basket's move or a route change).
  'RESTRICTION_CHANGED',
  'TASK_MADE',
  'NOTICE_ANSWERED',
  'FILES_DOWNLOADED',
  'DESIGNER_GIVEN',
  // The designer's wall: the customer asked the office for help with the graphics; the designer gave the design to the office.
  'GRAPHICS_ASKED',
  'DESIGN_READY',
  // The confirm, and the start of the work, taken back.
  'CONFIRM_TAKEN_BACK',
  // Our no, a cancel and a close, taken back.
  'NO_TAKEN_BACK',
  'CANCEL_TAKEN_BACK',
  'CLOSE_TAKEN_BACK',
  // The price of the order set, and taken back: never an amount.
  'PRICE_GIVEN',
  'PRICE_TAKEN_BACK',
  // Which part is paid when: for who hears of payments (./payments), never an amount.
  'PAYMENT_PLAN',
  'PRINT_STARTED',
  'DRAWING_PRINTED',
  'PAGES_CHOSEN',
  'PRINT_TAKEN_BACK',
  'DESIGNER_CONTACT',
  'DESIGNER_PASS',
  'CHANGED_ON_FLOOR',
  // Quality (or the team leader's "Work again") sent a basket back: a move too, with why (./build sentBackRow); the office's only.
  'SENT_BACK_ON_FLOOR',
  // A new design reached the baskets; who sees a file changed. Office only.
  'DESIGN_ON_FLOOR',
  'FILE_READERS_CHANGED',
  // owr-s5-29/30 (S5, S2's yes 2026-12-02): the office kept a floor photo inside (P fplus.js:215 fphKeep, internal) — office only.
  'FLOOR_PHOTO_KEPT',
  // owr-s5-33 (S5, S2's yes 2026-12-02): the office shared a floor photo with the customer (P fplus.js:213 fphShare). owr-s5-35 (S2's
  // yes, look11): OFFICE words only — P's customer log shows a row only when P_WHAT names its `what` (core.js:458/460 portalSees),
  // and P_WHAT has no 'Photo': never on the ALLOW-list below (the customer gets the photo itself, not a log row).
  'FLOOR_PHOTO_SHARED',
  // owr-s2-bgf3 (th9 step 11; prototype rec.js CHG_ICON "Step" rows: the order's Changes names a stage set by hand): office only.
  'STAGE_BY_HAND',
  'STAGE_BY_HAND_CLEARED',
  // s2-lines-tabs: a new line the customer asks for — on the customer's ALLOW-list (both doors read it).
  'LINE_ASKED',
  'LINE_ASK_CHANGED',
  'LINE_ASK_WITHDRAWN',
  'LINE_ASK_CONFIRMED',
  'LINE_ASK_REFUSED',
  // N16 (owner round 2026-12-17, Session 3; D1): the step shown, set by hand and undone — the office's words. The customer reads a step
  // shown to it (after.shown) as STEP_SHOWN, a plain "Status" (./build.ts): never "by hand", never who or why.
  'STEP_BY_HAND',
  'STEP_BY_HAND_UNDONE',
  'STEP_SHOWN',
  // N22: what the designers see of this order, shared and stopped by the customer's Admin — on the customer's ALLOW-list.
  'DESIGNERS_SHARED',
  'DESIGNERS_STOPPED',
  // The office's change of a confirmed order: the pieces from → to, or the order's own details. Office words (not on the ALLOW-list).
  'PIECES_CHANGED',
  'ORDER_CHANGED',
  'LINES_CLOSED',
  'LINES_REOPENED',
  'CHARGE_ADDED',
  // A question of ours to the customer, and what became of it (./questions). The office's only.
  'CUSTOMER_ASKED',
  'CUSTOMER_ANSWERED',
  'CUSTOMER_SAID_YES',
  'CUSTOMER_SAID_YES_CHANGES',
  'CUSTOMER_SAID_NO',
  'CUSTOMER_YES_WRITTEN',
  'CUSTOMER_NO_WRITTEN',
  'CUSTOMER_ANSWER_TAKEN_BACK',
  'CUSTOMER_ANSWER_COUNTS',
  'QUESTION_TAKEN_BACK',
  'OTHER',
] as const
export type OrderLogAction = (typeof ORDER_LOG_ACTIONS)[number]

export interface ActionFace {
  readonly key: OrderLogAction
  /** ONE lucide icon (kebab-case id; design § 5zl "one icon per kind of change"). */
  readonly icon: string
}

/** The face of an action key: its icon. */
export const ACTION_ICONS: Readonly<Record<OrderLogAction, string>> = Object.freeze({
  DRAFT_STARTED: 'file-plus',
  DRAFT_CHANGED: 'pencil',
  DRAFT_DELETED: 'list-minus',
  DRAFT_BROUGHT_BACK: 'undo-2',
  LINES_ADDED: 'list-plus',
  LINE_CHANGED: 'pencil-line',
  LINE_TAKEN_OUT: 'list-minus',
  LINE_PUT_BACK: 'undo-2', // s2-sent-lines: an icon the log already draws
  PEOPLE_CHANGED: 'users',
  PRICES_TAKEN: 'tag',
  FILE_ADDED: 'paperclip',
  ARTWORK_SHARED: 'palette',
  SENT: 'send',
  TAKEN_BACK: 'rotate-ccw',
  WITHDRAWN: 'undo-2',
  REFUSED: 'circle-x',
  CONFIRMED: 'circle-check',
  OFFER_MADE: 'tag',
  PROMISE_MOVED: 'calendar-clock',
  PICTURE_SET: 'image',
  DELIVER_TO: 'map-pin',
  CHANGE_ACCEPTED: 'git-pull-request',
  READY: 'package-check',
  CANCELLED: 'ban',
  CLOSED: 'archive',
  SHIPPED: 'truck',
  AT_OUR_WAREHOUSE: 'warehouse',
  LABEL_RECEIVED: 'file-text',
  SENT_ON: 'forward',
  DELIVERED: 'check-check',
  // owr-s2-2 P10: icons the log already draws (factory-web lib/change-log LOG_ICONS): no new icon.
  FILE_ASKED: 'file-plus',
  FILE_ARRIVED: 'paperclip',
  FILE_ASK_CANCELLED: 'undo-2',
  // owr-s2-9b: icons the log already draws (LOG_ICONS): no new icon.
  FILE_ACCEPTED: 'circle-check',
  FILE_ASKED_AGAIN: 'rotate-ccw',
  // s3-files: icons the log already draws (LOG_ICONS): no new icon.
  FILE_RENAMED: 'pencil',
  FILE_REPLACED: 'file-plus',
  FILE_REMOVED: 'archive',
  FILE_PUT_BACK: 'undo-2',
  RESTRICTION_CHANGED: 'lock',
  TASK_MADE: 'list-checks',
  NOTICE_ANSWERED: 'hand-coins',
  FILES_DOWNLOADED: 'download',
  DESIGNER_GIVEN: 'user-plus',
  GRAPHICS_ASKED: 'image',
  DESIGN_READY: 'image',
  // Icons the log already draws (LOG_ICONS): no new icon.
  CONFIRM_TAKEN_BACK: 'rotate-ccw',
  NO_TAKEN_BACK: 'rotate-ccw',
  CANCEL_TAKEN_BACK: 'rotate-ccw',
  CLOSE_TAKEN_BACK: 'rotate-ccw',
  PRICE_GIVEN: 'tag',
  PRICE_TAKEN_BACK: 'rotate-ccw',
  PAYMENT_PLAN: 'calendar-clock',
  PRINT_STARTED: 'circle-check',
  DRAWING_PRINTED: 'image',
  PAGES_CHOSEN: 'image',
  PRINT_TAKEN_BACK: 'rotate-ccw',
  DESIGNER_CONTACT: 'lock',
  DESIGNER_PASS: 'send',
  CHANGED_ON_FLOOR: 'factory',
  SENT_BACK_ON_FLOOR: 'factory',
  DESIGN_ON_FLOOR: 'image',
  FILE_READERS_CHANGED: 'lock',
  FLOOR_PHOTO_KEPT: 'lock',
  FLOOR_PHOTO_SHARED: 'send',
  STAGE_BY_HAND: 'factory',
  STAGE_BY_HAND_CLEARED: 'factory',
  // s2-lines-tabs: icons the log already draws (LOG_ICONS): no new icon.
  LINE_ASKED: 'list-plus',
  LINE_ASK_CHANGED: 'pencil-line',
  LINE_ASK_WITHDRAWN: 'undo-2',
  LINE_ASK_CONFIRMED: 'circle-check',
  LINE_ASK_REFUSED: 'circle-x',
  // N16: icons the log already draws (LOG_ICONS): no new icon.
  STEP_BY_HAND: 'arrow-left-right',
  STEP_BY_HAND_UNDONE: 'undo-2',
  STEP_SHOWN: 'arrow-left-right',
  // N22: icons the log already draws (LOG_ICONS): no new icon.
  DESIGNERS_SHARED: 'users',
  DESIGNERS_STOPPED: 'lock',
  // Icons the log already draws (LOG_ICONS): no new icon.
  PIECES_CHANGED: 'pencil-line',
  ORDER_CHANGED: 'pencil',
  LINES_CLOSED: 'list-minus',
  LINES_REOPENED: 'undo-2',
  CHARGE_ADDED: 'tag',
  CUSTOMER_ASKED: 'send',
  CUSTOMER_ANSWERED: 'circle-check',
  CUSTOMER_SAID_YES: 'circle-check',
  CUSTOMER_SAID_YES_CHANGES: 'circle-check',
  CUSTOMER_SAID_NO: 'circle-x',
  CUSTOMER_YES_WRITTEN: 'circle-check',
  CUSTOMER_NO_WRITTEN: 'circle-x',
  CUSTOMER_ANSWER_TAKEN_BACK: 'rotate-ccw',
  CUSTOMER_ANSWER_COUNTS: 'circle-check',
  QUESTION_TAKEN_BACK: 'undo-2',
  OTHER: 'history',
})

/** The audit action → its word key. An action not here reads as OTHER (office only: OTHER is never on the allow-list). */
const ACTION_KEYS: Readonly<Record<string, OrderLogAction>> = Object.freeze({
  'portalOrdering.createDraft': 'DRAFT_STARTED',
  'portalOrdering.changeDraft': 'DRAFT_CHANGED',
  'portalOrdering.holdDiscard': 'DRAFT_DELETED',
  'portalOrdering.bringBack': 'DRAFT_BROUGHT_BACK',
  'portalOrdering.addLines': 'LINES_ADDED',
  'portalOrdering.addCustomLine': 'LINES_ADDED',
  [SENT_LINE_ADDED_ACTION]: 'LINES_ADDED', // owb-of-wf3
  'portalOrdering.reorder': 'LINES_ADDED',
  'portalOrdering.changeLine': 'LINE_CHANGED',
  'portalOrdering.changeCustomLine': 'LINE_CHANGED',
  [SENT_LINE_CHANGED_ACTION]: 'LINE_CHANGED', // owb-of-wf5
  'portalOrdering.removeLine': 'LINE_TAKEN_OUT',
  [SENT_LINE_REMOVED_ACTION]: 'LINE_TAKEN_OUT', // owb-of-wf5
  'portalOrdering.putBackLine': 'LINE_PUT_BACK', // s2-sent-lines: a draft's, the office's log only
  [SENT_LINE_PUT_BACK_ACTION]: 'LINE_PUT_BACK', // s2-sent-lines
  [SENT_PEOPLE_CHANGED_ACTION]: 'PEOPLE_CHANGED', // s2-sent-lines
  'portalOrdering.addPeople': 'PEOPLE_CHANGED',
  'portalOrdering.changePerson': 'PEOPLE_CHANGED',
  'portalOrdering.removePerson': 'PEOPLE_CHANGED',
  'portalOrdering.takePrices': 'PRICES_TAKEN',
  'portalOrdering.upload': 'FILE_ADDED',
  'files.completeUpload': 'FILE_ADDED',
  'orders.shareArtwork': 'ARTWORK_SHARED',
  'portalOrdering.send': 'SENT',
  [TAKE_BACK_ACTION]: 'TAKEN_BACK',
  'portalOrdering.withdraw': 'WITHDRAWN',
  'portalOrdering.refuse': 'REFUSED',
  'portalOrdering.accept': 'CONFIRMED',
  'portalOrdering.confirm': 'CONFIRMED',
  'orders.make': 'CONFIRMED',
  'orders.makeManual': 'CONFIRMED',
  'orders.approvalYes': 'CONFIRMED',
  [CONFIRM_AGAIN_ACTION]: 'CONFIRMED',
  [CONFIRM_BACK_ACTION]: 'CONFIRM_TAKEN_BACK',
  [REFUSE_BACK_ACTION]: 'NO_TAKEN_BACK',
  [CANCEL_BACK_ACTION]: 'CANCEL_TAKEN_BACK',
  [CLOSE_BACK_ACTION]: 'CLOSE_TAKEN_BACK',
  [PRICE_GIVEN_ACTION]: 'PRICE_GIVEN',
  [PRICE_BACK_ACTION]: 'PRICE_TAKEN_BACK',
  'orders.schedule': 'PAYMENT_PLAN',
  'orders.carrySchedule': 'PAYMENT_PLAN',
  'orders.changePromise': 'PROMISE_MOVED',
  [PICTURE_SET_ACTION]: 'PICTURE_SET',
  'orders.changeShipTo': 'DELIVER_TO',
  'orders.changeRequestAccepted': 'CHANGE_ACCEPTED',
  'orders.markReady': 'READY',
  'orders.cancel': 'CANCELLED',
  'orders.close': 'CLOSED',
  'shipping.ship': 'SHIPPED',
  'shipping.left': 'SHIPPED',
  [LEG_ARRIVED_ACTION]: 'AT_OUR_WAREHOUSE',
  [LEG_LABEL_ACTION]: 'LABEL_RECEIVED',
  [LEG_FORWARDED_ACTION]: 'SENT_ON',
  [PART_SENT_ACTION]: 'SENT_ON',
  'shipping.recordPod': 'DELIVERED',
  'shipping.carrierPod': 'DELIVERED',
  'shipping.collectionDelivered': 'DELIVERED',
  // owr-s2-2 P10
  [FILE_ASK_ACTION]: 'FILE_ASKED',
  [FILE_ASK_ANSWER_ACTION]: 'FILE_ARRIVED',
  [FILE_ASK_WITHDRAW_ACTION]: 'FILE_ASK_CANCELLED',
  // owr-s2-9b
  [FILE_ASK_ACCEPT_ACTION]: 'FILE_ACCEPTED',
  [FILE_ASK_AGAIN_ACTION]: 'FILE_ASKED_AGAIN',
  // s2-lines-tabs
  [LINE_ASKED_ACTION]: 'LINE_ASKED',
  [LINE_ASK_CHANGED_ACTION]: 'LINE_ASK_CHANGED',
  [LINE_ASK_WITHDRAWN_ACTION]: 'LINE_ASK_WITHDRAWN',
  [LINE_ASK_CONFIRMED_ACTION]: 'LINE_ASK_CONFIRMED',
  [LINE_ASK_REFUSED_ACTION]: 'LINE_ASK_REFUSED',
  [LINE_DETAILS_CHANGED_ACTION]: 'LINE_CHANGED',
  [LINE_SHIP_TO_CHANGED_ACTION]: 'DELIVER_TO',
  // s3-files (N11)
  [FILE_RENAMED_ACTION]: 'FILE_RENAMED',
  [FILE_REPLACED_ACTION]: 'FILE_REPLACED',
  [FILE_REMOVED_ACTION]: 'FILE_REMOVED',
  [FILE_PUT_BACK_ACTION]: 'FILE_PUT_BACK',
  [PORTAL_FILE_RENAMED_ACTION]: 'FILE_RENAMED',
  [PORTAL_FILE_REPLACED_ACTION]: 'FILE_REPLACED',
  [PORTAL_FILE_REMOVED_ACTION]: 'FILE_REMOVED',
  [PORTAL_FILE_PUT_BACK_ACTION]: 'FILE_PUT_BACK',
  // ---- owb-b7: office rows only (never CUSTOMER_ALLOWED_ACTIONS) ----
  // S2 owb-of1 (ask 09:18): Restrict on the floor or open it again (before/after floorRestricted); a customer's "I paid" notice
  // answered (after { noticeId, state }); Download all (after { files, leftOut }); the order given to the designer (after { userId, added }).
  'orders.restrict': 'RESTRICTION_CHANGED',
  'orders.paymentNotice.answer': 'NOTICE_ANSWERED',
  'orders.files.zip': 'FILES_DOWNLOADED',
  'orders.designer.give': 'DESIGNER_GIVEN',
  'orders.designer.ask': 'GRAPHICS_ASKED',
  'orders.design.ready': 'DESIGN_READY',
  'production.printAndStart': 'PRINT_STARTED',
  [PRINT_DRAWING_ACTION]: 'DRAWING_PRINTED',
  [DRAWING_PAGES_ACTION]: 'PAGES_CHOSEN',
  [PRINT_BACK_ACTION]: 'PRINT_TAKEN_BACK',
  'orders.designer.contact': 'DESIGNER_CONTACT',
  'orders.designer.pass': 'DESIGNER_PASS',
  // S5 owb-fl2 (ask 09:28): a basket moved on the floor, the move taken back, its route changed, its route set back to normal —
  // ONE office word "Changed on the floor" (_owb-fl-common § 4).
  'production.baskets.move': 'CHANGED_ON_FLOOR',
  'production.baskets.moveUndo': 'CHANGED_ON_FLOOR',
  'production.baskets.route': 'CHANGED_ON_FLOOR',
  'production.baskets.routeNormal': 'CHANGED_ON_FLOOR',
  [NEW_DESIGN_ON_FLOOR_ACTION]: 'DESIGN_ON_FLOOR',
  'files.setVisibility': 'FILE_READERS_CHANGED',
  // S5 owr-s5-30 (S2's yes 2026-12-02): Keep inside of a floor photo on the order's From the floor (its order row: after { fileId }
  // only — never a file name or words).
  'production.keepFloorPhoto': 'FLOOR_PHOTO_KEPT',
  // owr-s2-bgf3: the stage set by hand (production/brand/stage.ts: the order's own row, R6) — office words, never on the customer's
  // ALLOW-list (a floor step, who and why stay inside; the customer reads a plain stage).
  'production.setBrandStage': 'STAGE_BY_HAND',
  'production.clearBrandStage': 'STAGE_BY_HAND_CLEARED',
  // N16 (Session 3): the step shown, set by hand (api sales/orders/step-set.ts) — before/after `step`, never `status`.
  [STEP_SET_ACTION]: 'STEP_BY_HAND',
  [STEP_UNDO_ACTION]: 'STEP_BY_HAND_UNDONE',
  // N22
  [DESIGNERS_SHARE_ACTION]: 'DESIGNERS_SHARED',
  [DESIGNERS_STOP_ACTION]: 'DESIGNERS_STOPPED',
  // One change of one line says it by its own word (./build amendedRow): this is the word when nothing more is known of it.
  [AMEND_ACTION]: 'LINE_CHANGED',
  [LINES_CLOSED_ACTION]: 'LINES_CLOSED',
  [LINES_REOPENED_ACTION]: 'LINES_REOPENED',
  [CHARGE_ADDED_ACTION]: 'CHARGE_ADDED',
  // A question to the customer: the row says it by what it did (./questions questionActOf); these are the words when nothing more is known of it.
  'partners.approvals.ask': 'CUSTOMER_ASKED',
  'approvalsOut.answer': 'CUSTOMER_ANSWERED',
  'approvalsOut.decideForParty': 'CUSTOMER_YES_WRITTEN',
  'approvalsOut.reverse': 'CUSTOMER_ANSWER_TAKEN_BACK',
  'approvalsOut.undoReverse': 'CUSTOMER_ANSWER_COUNTS',
  // A to-do on the order: that one was made, never its words (they are for the people it is for).
  'tasks.create': 'TASK_MADE',
  'partners.approvals.withdraw': 'QUESTION_TAKEN_BACK',
  // ---- end owb-b7 ----
  // S5 owr-s5-33 (S2's yes 2026-12-02; P fplus.js:213 fphShare { what 'Photo', from 'From the floor', to 'Shared with the customer' }):
  // Share with the customer of a floor photo (production/baskets/from-the-floor.ts shareFloorPhoto). Its ONE row is the copy's own
  // audit row: the copy is a file of the order (FILE_PARENTS), so no second row on the order is written (it would show twice).
  // owr-s5-35: an OFFICE row only (never on CUSTOMER_ALLOWED_ACTIONS: P's portalSees has no 'Photo').
  'production.shareFloorPhoto': 'FLOOR_PHOTO_SHARED',
})

/** Who on the floor sees an order: its department, or the named workers alone ("Restrict on the floor"). */
export const FLOOR_READERS = ['DEPARTMENT', 'NAMED'] as const
export type FloorReaders = (typeof FLOOR_READERS)[number]

/**
 * Steps of the machine inside an act that has a row of its own: an upload that begins (the file added says it), the copy without its hidden data, the
 * message that a change writes, the tasks that follow a payment plan, the way through the floor that a confirmed order gets, what a first price does to
 * the order ("Price set" says it). A person did nothing there, so the log does not say "A change".
 */
export const SILENT_ACTIONS = ['files.requestUpload', 'files.recordStrippedCopy', 'sales.orderChangeNotes', 'orders.payRequestTasks', 'production.structuresAtConfirm', 'orders.firstPrice'] as const

/** The per-action map: an audit action → its word key and ONE lucide icon. */
export function actionFaceOf(action: string): ActionFace {
  const key = ACTION_KEYS[action] ?? 'OTHER'
  return { key, icon: ACTION_ICONS[key] }
}

/** Every audit action the log names, with its face (the web's word check reads it). */
export const ACTION_FACES: Readonly<Record<string, ActionFace>> = Object.freeze(Object.fromEntries(Object.entries(ACTION_KEYS).map(([action, key]) => [action, { key, icon: ACTION_ICONS[key] }])))

// ---- the customer's ALLOW-list ----------------------------------------------------------------------------------------------

/**
 * The audit actions a customer may read in the order's log — an ALLOW-list, never a hide-list (prototype P_WHAT, round 36
 * finding A3-08): the life of the order (sent, taken back, withdrawn or refused, confirmed, ready, cancelled), promise date
 * moves, where it is delivered, a change the factory accepted, the picture, artwork the factory shared, the shipments (shipped,
 * at the factory's warehouse, the label, sent on, delivered), the customer's own files. Never: a hold or its reason, Rush, a
 * cost, a price, a team, a worker, a basket's move, a floor step, a route change, an office note, a credit or approval step.
 * S2 owns this list after the base: a new kind of row reaches a customer only when it is added here (S1 and S4 ask).
 */
export const CUSTOMER_ALLOWED_ACTIONS: ReadonlySet<string> = new Set([
  'portalOrdering.createDraft',
  'portalOrdering.changeDraft',
  'portalOrdering.addLines',
  'portalOrdering.addCustomLine',
  SENT_LINE_ADDED_ACTION, // owb-of-wf3: the office's line on a SENT order (never own-rows-only: the factory wrote it)
  'portalOrdering.reorder',
  'portalOrdering.changeLine',
  'portalOrdering.changeCustomLine',
  SENT_LINE_CHANGED_ACTION, // owb-of-wf5: the office's change of a SENT order's line (never own-rows-only: the factory wrote it)
  'portalOrdering.removeLine',
  SENT_LINE_REMOVED_ACTION, // owb-of-wf5: the office took a line out of a SENT order (never own-rows-only)
  SENT_LINE_PUT_BACK_ACTION, // s2-sent-lines: the office put a line of a SENT order back (never own-rows-only)
  SENT_PEOPLE_CHANGED_ACTION, // s2-sent-lines: the office changed how many people a row of a SENT order is for (never own-rows-only)
  'portalOrdering.upload',
  'portalOrdering.send',
  TAKE_BACK_ACTION,
  'portalOrdering.withdraw',
  'portalOrdering.refuse',
  'portalOrdering.accept',
  'portalOrdering.confirm',
  'orders.make',
  'orders.makeManual',
  'orders.approvalYes',
  CONFIRM_AGAIN_ACTION,
  CONFIRM_BACK_ACTION, // its state only: why and who stay the office's
  'orders.changePromise',
  PICTURE_SET_ACTION,
  'orders.changeShipTo',
  'orders.changeRequestAccepted',
  'orders.shareArtwork',
  'orders.markReady',
  'orders.cancel',
  // N16 (Session 3; D1): a step by hand the office SHOWED the customer (after.shown, ./build.ts stepShownToCustomer), read as a plain
  // "Status" (STEP_SHOWN) — never who set it or why.
  STEP_SET_ACTION,
  STEP_UNDO_ACTION,
  'shipping.ship',
  'shipping.left',
  LEG_ARRIVED_ACTION,
  LEG_LABEL_ACTION,
  LEG_FORWARDED_ACTION,
  PART_SENT_ACTION,
  'shipping.recordPod',
  'shipping.carrierPod',
  'shipping.collectionDelivered',
  // owr-s2-2 P10: the customer's own asks for a file, the factory's answer with a file shared with it, its withdrawal.
  FILE_ASK_ACTION,
  FILE_ASK_ANSWER_ACTION,
  FILE_ASK_WITHDRAW_ACTION,
  // owr-s2-9b: the customer's own answer to the file that came (accepted, or asked again with its why).
  FILE_ASK_ACCEPT_ACTION,
  FILE_ASK_AGAIN_ACTION,
  // s2-lines-tabs: the customer's own new lines and the factory's answer to each.
  LINE_ASKED_ACTION,
  LINE_ASK_CHANGED_ACTION,
  LINE_ASK_WITHDRAWN_ACTION,
  LINE_ASK_CONFIRMED_ACTION,
  LINE_ASK_REFUSED_ACTION,
  LINE_DETAILS_CHANGED_ACTION,
  LINE_SHIP_TO_CHANGED_ACTION,
  // s3-files (N11): a file shared with the customer renamed, replaced, removed or put back, by either side (the builder keeps a FILE row
  // only when the file is shared with it: visibleFileIds).
  FILE_RENAMED_ACTION,
  FILE_REPLACED_ACTION,
  FILE_REMOVED_ACTION,
  FILE_PUT_BACK_ACTION,
  PORTAL_FILE_RENAMED_ACTION,
  PORTAL_FILE_REPLACED_ACTION,
  PORTAL_FILE_REMOVED_ACTION,
  PORTAL_FILE_PUT_BACK_ACTION,
  // N22: its own Admin shared something with the designers on this order, or stopped it.
  DESIGNERS_SHARE_ACTION,
  DESIGNERS_STOP_ACTION,
])

/**
 * The allowed actions a customer reads only when its OWN people wrote the row ("lines added or taken out by the customer"; the
 * draft's header; its own uploads): the same action by the factory stays inside.
 */
export const CUSTOMER_OWN_ROWS_ONLY: ReadonlySet<string> = new Set([
  'portalOrdering.createDraft',
  'portalOrdering.changeDraft',
  'portalOrdering.addLines',
  'portalOrdering.addCustomLine',
  'portalOrdering.reorder',
  'portalOrdering.changeLine',
  'portalOrdering.changeCustomLine',
  'portalOrdering.removeLine',
  'portalOrdering.upload',
])

/** A customer (the reader's party) may read this row: its action is allowed, and an own-rows-only action was written by its own people. */
export function customerMayRead(row: Pick<LogActorRow, 'audience' | 'actorPartyId'> & { readonly action: string }, viewerPartyId: string): boolean {
  if (!CUSTOMER_ALLOWED_ACTIONS.has(row.action)) return false
  if (!CUSTOMER_OWN_ROWS_ONLY.has(row.action)) return true
  return (row.audience === 'PARTNER' || row.audience === 'LINK') && row.actorPartyId === viewerPartyId
}
