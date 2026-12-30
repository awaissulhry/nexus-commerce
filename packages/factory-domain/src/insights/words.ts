import type { RepairTurn } from '../sales/repairs/turn'
import type { ReceiptStop } from '../inventory/receipts/released'
import type { DepositWaitsFor } from '../invoicing/deposit-waits'
import { oneDay } from '../alerts/one-day'
import type { BusinessDate } from '../core/time'
import type { FloorAskCode } from '../production/baskets/signals'

/**
 * The words of Today's rows (B-W1-52; A2 SCR-029 "Needs me now": one sentence, why it is mine, what waits on it). Each is
 * a PHRASE: a message key and its params, which the web renders in the person's language (factory-web
 * messages/<locale>/home.json `today.w.<key>`), and the same phrase in English (`text`, for callers without a catalogue:
 * logs, the print of another app). A phrase carries no amount: an amount is shown only beside the sentence, for a
 * reader who holds its grain (`presentItem` names the figure; the web formats it).
 *
 * Params: a number named `count` picks the plural (`<key>_one` / `<key>_other`); a param named `…Date` is a business date
 * (YYYY-MM-DD) and `…Month` a month (YYYY-MM), formatted by the reader's language; an array named in CODE_WORDS holds
 * codes, each said in words; any other array is a list of numbers or names, joined (at most five, then "and N more").
 */

export type WordValue = string | number | readonly string[]
export type WordParams = Readonly<Record<string, WordValue>>

export interface Phrase {
  readonly key: string
  readonly params: WordParams
  /** The phrase in English. */
  readonly text: string
}

export interface RowWords {
  readonly sentence: Phrase
  /** What waits on it; null when nothing does. */
  readonly blocks: Phrase | null
}

/** The English words of the codes a phrase may list (the web's catalogue has `today.w.code.<param>.<code>`). */
export const CODE_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  checks: { REVISION: 'version', LABEL_TEMPLATE: 'garment label', CERTIFICATE: 'certificate', WORK_CENTRES: 'work centres', BOM: 'bill of materials', CELLS: 'cells', MATERIAL: 'material', BATCH_NUMBER: 'batch number series' },
  reasons: { MARGIN_FLOOR: 'margin under the floor', DISCOUNT_LIMIT: 'discount over the limit', AMOUNT_LIMIT: 'amount over the limit', SPECIAL_ITEM: 'a line without a price' },
  duties: { RISK_ASSESSMENT: 'the risk to decide', CORRECTIVE_ACTION: 'the corrective action', DISTRIBUTORS: 'the distributors to inform', AUTHORITY: 'the authority to notify' },
  entryKind: { COMPLAINT: 'complaint', NON_CONFORMITY: 'non-conformity', RECALL: 'recall' },
  privacyDuties: { register: 'the record of processing activities', publicNotice: 'the public privacy notice', staffNotice: 'the staff notice', portalTerms: 'the portal rules', workerNotice: 'the worker notice', dpia: 'the signed DPIA' },
  complianceChecks: { REVISION: 'no released version', LABEL_TEMPLATE: 'garment label', CERTIFICATE: 'certificate coverage', CERTIFICATE_CHECK: 'a change without a yes for the certificate', DECLARATION_OF_CONFORMITY: 'Declaration of Conformity', USER_INFORMATION: 'user information leaflet' },
  steps: { PRODUCTION: 'production', LABELS: 'garment labels', SHIPPING: 'shipping' },
  heldReason: {
    DMARC_FAIL: 'we could not prove who sent it',
    SPAM: 'it looks like spam',
    UNKNOWN_SENDER: 'its sender is not a contact of the record',
    THREAD_CLOSED: 'the thread it answers is closed',
  },
  // What a supplier changed of its own profile.
  changed: { ADDRESS: 'one address', ADDRESSES: 'some addresses', CONTACT: 'one contact', CONTACTS: 'some contacts', WEBSITE: 'the website' },
  // B-W2b-307: the approval engine's kinds of request (factory-domain approvals/rules APPROVAL_TASK_KINDS).
  taskKind: {
    PURCHASE_ORDER: 'purchase order',
    PURCHASE_ORDER_CHANGE: 'purchase order change',
    SALES_ORDER: 'customer’s order',
    SALES_ORDER_CHANGE: 'change of a customer’s order',
    PRICE_CHANGE: 'price change',
    STOCK_ADJUSTMENT: 'stock adjustment',
    COUNT_VARIANCE: 'count difference',
    MATERIAL_SUBSTITUTION: 'material substitution',
    CREDIT_OVERRIDE: 'credit override',
    CREDIT_WITHOUT_RETURN: 'credit without a return',
    SUPPLIER_BANK_CHANGE: "supplier's bank details change",
    PURCHASE_REQUEST: 'purchase request',
    // B-W2b-377
    PURCHASE_ORDER_COMPLIANCE: 'send without a valid document',
    RECEIPT_OVER_TOLERANCE: 'receipt beyond its tolerance',
    // B-W2b-420
    COST_SHEET: 'cost sheet',
    // B-PR-23
    BRAND_OVERRIDE: 'decision for a customer',
  },
})

/**
 * Every phrase in English, by key (plural forms as `_one` / `_other`). The web's English catalogue holds the same keys
 * (a factory-web test compares them); its Italian one says the same.
 */
export const EN_TEMPLATES: Readonly<Record<string, string>> = Object.freeze({
  listMore: '{shown} and {count} more',

  'ORDER_PROMISE.LATE_one': 'Order {number} for {customer} is {count} day late: it was promised for {promiseDate}.',
  'ORDER_PROMISE.LATE_other': 'Order {number} for {customer} is {count} days late: it was promised for {promiseDate}.',
  'ORDER_PROMISE.FLOOR_SAYS_one': 'The floor says order {number} for {customer} will be {count} day late. It is promised for {promiseDate}.',
  'ORDER_PROMISE.FLOOR_SAYS_other': 'The floor says order {number} for {customer} will be {count} days late. It is promised for {promiseDate}.',
  'ORDER_PROMISE.FLOOR_SAYS_NO_DAY_one': 'The floor says order {number} for {customer} will be {count} day late. It has no promised day.',
  'ORDER_PROMISE.FLOOR_SAYS_NO_DAY_other': 'The floor says order {number} for {customer} will be {count} days late. It has no promised day.',
  'ORDER_PROMISE.AT_RISK_TODAY': 'Order {number} for {customer} is promised for today ({promiseDate}) and is not ready yet.',
  'ORDER_PROMISE.AT_RISK_one': 'Order {number} for {customer} is promised for tomorrow ({promiseDate}) and is not ready yet.',
  'ORDER_PROMISE.AT_RISK_other': 'Order {number} for {customer} is promised for {promiseDate} (in {count} days) and is not ready yet.',
  'ORDER_PROMISE.waitsPieces_one': '{customer} waits for {count} piece.',
  'ORDER_PROMISE.waitsPieces_other': '{customer} waits for {count} pieces.',
  'ORDER_PROMISE.waitsOrder': '{customer} waits for the order.',

  'WORK_ORDER_HELD.HELD_one': 'Work order {number} ({style}) cannot be released: {count} check open ({checks}).',
  'WORK_ORDER_HELD.HELD_other': 'Work order {number} ({style}) cannot be released: {count} checks open ({checks}).',
  'WORK_ORDER_HELD.blocks': 'Production of {orders} waits for it.',

  'LOT_HOLD.QUARANTINE': 'Lot {code} ({item}) waits in quarantine for its release.',
  'LOT_HOLD.QUARANTINE.blocks': 'Its stock cannot be issued to work orders until it is released.',
  'LOT_HOLD.BLOCKED': 'Lot {code} ({item}) is blocked.',
  'LOT_HOLD.BLOCKED_CR_VI': 'Lot {code} ({item}) is blocked: its chromium VI result failed.',
  'LOT_HOLD.BLOCKED.blocks': 'Its stock stays held: reject the lot, or release it again with new evidence.',

  'INVOICE_SDI.REJECTED': 'Invoice {number} for {customer} was rejected by SDI: correct it and send it again by {deadlineDate}.',
  'INVOICE_SDI.REJECTED_NO_DATE': 'Invoice {number} for {customer} was rejected by SDI: correct it and send it again.',
  'INVOICE_SDI.REJECTED.blocks': 'Until it is sent again it counts as never issued.',
  'INVOICE_SDI.ERROR': 'Invoice {number} for {customer} did not reach SDI: send it again.',
  'INVOICE_SDI.ERROR.blocks': 'The customer has no valid invoice yet.',
  'INVOICE_SDI.NOT_DELIVERABLE': 'SDI could not deliver invoice {number} to {customer}, and no courtesy copy went out.',
  'INVOICE_SDI.NOT_DELIVERABLE.blocks': 'The customer finds it only in their tax area until they get a copy.',
  'INVOICE_SDI.NOT_SENT': 'Nobody sent invoice {number} for {customer} to the tax office. Send it by {deadlineDate}.',
  'INVOICE_SDI.NOT_SENT_LATE': 'Nobody sent invoice {number} for {customer} to the tax office. It was due on {deadlineDate}: send it now.',
  'INVOICE_SDI.NOT_SENT.blocks': 'The customer has no valid invoice yet.',
  'INVOICE_SDI.CREDIT_DRAFT': 'The credit note for {customer} on invoice {number} is written and nobody sent it: look at it and issue it.',
  'INVOICE_SDI.CREDIT_DRAFT_FREE': 'A credit note for {customer} is written and nobody sent it: look at it and issue it.',
  'INVOICE_SDI.CREDIT_DRAFT.blocks': 'Until then it does not count for the customer.',
  'INVOICE_SDI.NOTE_ANNULLED': 'The draft invoice for {customer} names the delivery note {number}, which was annulled: delete the draft and make it again from the new note.',
  'INVOICE_SDI.NOTE_ANNULLED.blocks': 'It cannot be issued like this.',
  'INVOICE_SDI.FILES_PENDING': 'Invoice {number} for {customer} is issued, but its XML or PDF is not stored yet.',
  'INVOICE_SDI.FILES_PENDING.blocks': 'It cannot go to SDI without its XML.',

  'QUOTE_APPROVAL.PENDING': 'Quote {number} for {customer} waits for an approval: {reasons}.',
  'QUOTE_APPROVAL.blocks': 'It cannot be sent to the customer until it is decided.',

  'PO_PROPOSAL.CHANGES_PROPOSED': '{supplier} proposed changes to purchase order {number}: accept or refuse them.',
  'PO_PROPOSAL.DECLINED': '{supplier} does not accept purchase order {number}: change it and send it again, or cancel it.',
  'PO_PROPOSAL.blocks': 'Receiving and a new link wait for your answer.',

  'PO_NOT_CONFIRMED.DAYS_one': 'Purchase order {number} to {supplier} is not confirmed {count} day after it was sent.',
  'PO_NOT_CONFIRMED.DAYS_other': 'Purchase order {number} to {supplier} is not confirmed {count} days after it was sent.',
  'PO_NOT_CONFIRMED.HOURS_one': 'Purchase order {number} to {supplier} is not confirmed {count} hour after it was sent.',
  'PO_NOT_CONFIRMED.HOURS_other': 'Purchase order {number} to {supplier} is not confirmed {count} hours after it was sent.',
  'PO_NOT_CONFIRMED.blocks': 'The goods are needed by {neededDate}.',

  'SCAN_CORRECTION.PENDING': 'Basket {bundle}, {operation}: somebody corrected what was counted. Say if it is right.',
  'SCAN_CORRECTION.blocks': "{workOrder}'s progress counts the report as it was until the correction is decided.",

  'SCAN_REFUSAL.REFUSED': 'A scan sent from {device} was refused: {message}',
  'SCAN_REFUSAL.blocks': "{workOrder}'s progress misses it until it is scanned again or discarded.",

  'INVOICE_TO_ISSUE.OPEN_one': '{customer}: {count} DDT of {ddtMonth} not invoiced yet ({ddts}).',
  'INVOICE_TO_ISSUE.OPEN_other': '{customer}: {count} DDTs of {ddtMonth} not invoiced yet ({ddts}).',
  'INVOICE_TO_ISSUE.dueLeft_one': 'The goods left: invoice them ({docType}) by {dueDate}, {count} day left.',
  'INVOICE_TO_ISSUE.dueLeft_other': 'The goods left: invoice them ({docType}) by {dueDate}, {count} days left.',
  'INVOICE_TO_ISSUE.dueToday': 'The goods left: invoice them ({docType}) today, {dueDate}.',
  'INVOICE_TO_ISSUE.dueLate_one': 'The goods left: the invoice ({docType}) was due by {dueDate}, {count} day ago.',
  'INVOICE_TO_ISSUE.dueLate_other': 'The goods left: the invoice ({docType}) was due by {dueDate}, {count} days ago.',
  // B-W2b-GB02 (G148): a shipment that left without a DDT (its immediate invoice travels with it).
  'INVOICE_TO_ISSUE.DEPOSIT.CUSTOMER_TAX': '{customer} paid the deposit of {order}, and its invoice waits: their tax details are missing.',
  'INVOICE_TO_ISSUE.DEPOSIT.CUSTOMER': '{customer} paid the deposit of {order}, and its invoice waits: something is missing at the customer.',
  'INVOICE_TO_ISSUE.DEPOSIT.COMPANY': '{customer} paid the deposit of {order}, and its invoice waits: something is missing at our own company.',
  'INVOICE_TO_ISSUE.DEPOSIT.VAT': '{customer} paid the deposit of {order}, and its invoice waits: the VAT is not clear.',
  'INVOICE_TO_ISSUE.DEPOSIT.OTHER': '{customer} paid the deposit of {order}, and its invoice is not made.',
  'INVOICE_TO_ISSUE.DEPOSIT.dueLeft_one': 'It must go by {dueDate}: {count} day left.',
  'INVOICE_TO_ISSUE.DEPOSIT.dueLeft_other': 'It must go by {dueDate}: {count} days left.',
  'INVOICE_TO_ISSUE.DEPOSIT.dueToday': 'It must go today, {dueDate}.',
  'INVOICE_TO_ISSUE.DEPOSIT.dueLate_one': 'It had to go by {dueDate}, {count} day ago. Tell your adviser.',
  'INVOICE_TO_ISSUE.DEPOSIT.dueLate_other': 'It had to go by {dueDate}, {count} days ago. Tell your adviser.',
  'INVOICE_TO_ISSUE.SHIPMENT': '{customer}: shipment {shipment} left on {shippedDate} without a DDT and is not invoiced yet.',

  'REGISTER_DUTY.OPEN': 'PPE register {entryKind} {reference} ({style}): {duties}.',
  'REGISTER_DUTY.blocks': 'The entry cannot close until these duties are done (Reg. (EU) 2016/425 art. 8).',

  'PRIVACY_DUTY.OPEN_one': '{company}: {count} privacy duty open ({privacyDuties}).',
  'PRIVACY_DUTY.OPEN_other': '{company}: {count} privacy duties open ({privacyDuties}).',
  'DATA_ASKED.LATE_one': '{company}: {count} person asked about their own data, and the time the law gives is over. Answer now.',
  'DATA_ASKED.LATE_other': '{company}: {count} people asked about their own data, and the time the law gives is over. Answer now.',
  'DATA_ASKED.SOON_one': '{company}: {count} person asked about their own data. The answer must go out by {dueDate}.',
  'DATA_ASKED.SOON_other': '{company}: {count} people asked about their own data. The first answer must go out by {dueDate}.',
  'DATA_ASKED.moreSoon_one': 'And {count} more by {dueDate}.',
  'DATA_ASKED.moreSoon_other': 'And {count} more, the first by {dueDate}.',
  'DATA_ASKED.blocks': 'The law gives one month; after it they may turn to the authority.',
  'PRIVACY_DUTY.blocksFloor': 'Floor work that records workers stays off until the worker notice and the DPIA are in place.',
  'PRIVACY_DUTY.blocksPeople': 'People are not told what the system keeps about them.',

  'STYLE_COMPLIANCE.BLOCKED': 'Style {style} is held by its compliance: {complianceChecks}.',
  'STYLE_COMPLIANCE.blocks': 'It holds up the {steps} of open orders (sales orders: {orders}, work orders: {workOrders}).',

  'MAIL_TO_SORT.TRIAGE': '"{subject}" from {sender} reached no record: sort it.',
  'MAIL_TO_SORT.TRIAGE_NO_SUBJECT': 'Mail from {sender} reached no record: sort it.',
  'MAIL_TO_SORT.TRIAGE.blocks': 'Its sender waits: nobody sees it on a record until it is sorted.',
  'MAIL_TO_SORT.HELD': '"{subject}" from {sender} is held: {heldReason}.',
  'MAIL_TO_SORT.HELD_NO_SUBJECT': 'Mail from {sender} is held: {heldReason}.',
  'MAIL_TO_SORT.HELD.blocks': 'It reaches no thread until a person releases it or throws it away.',
  'MAIL_TO_SORT.FAILED': '"{subject}" from {sender} could not be read.',
  'MAIL_TO_SORT.FAILED_NO_SUBJECT': 'Mail from {sender} could not be read.',
  'MAIL_TO_SORT.FAILED.blocks': 'Throw it away, or ask the sender to send it again.',

  // B-W2b-17: an NCR decision waiting for an approval.
  'NCR_DECISION.WAITING_APPROVAL': 'NCR {number} waits for the approval of its decision {code} for {quantity}.',
  'NCR_DECISION.blocks': 'It is not carried out, and the NCR is not decided, until another person approves it.',
  // B-W2b-189: a supplier's profile change and a supplier's document, each waiting for a check.
  'SUPPLIER_CHANGE.WAITING': '{supplier} changed {changed}. Say if it is right.',
  'SUPPLIER_CHANGE.blocks': 'Nothing changes on our side until you approve it; the supplier sees it waiting for our check.',
  'SUPPLIER_DOCUMENT.WAITING': '{supplier} sent {name} for our check.',
  'SUPPLIER_DOCUMENT.blocks': 'It is not shared back and does not count for the required documents until someone accepts it.',

  // B-W2b-190: an order request a customer sent from the portal. Glitch hunt V02-P19: the pieces (`count`) and the lines each in
  // their own number ("8 pieces on 1 line", not "on 1 lines").
  'PORTAL_ORDER_REQUEST.SENT_one': 'Order request {number} from {customer} waits for your decision: {count} piece on {lines} lines.',
  'PORTAL_ORDER_REQUEST.SENT_other': 'Order request {number} from {customer} waits for your decision: {count} pieces on {lines} lines.',
  'PORTAL_ORDER_REQUEST.SENT_ONE_LINE_one': 'Order request {number} from {customer} waits for your decision: {count} piece on 1 line.',
  'PORTAL_ORDER_REQUEST.SENT_ONE_LINE_other': 'Order request {number} from {customer} waits for your decision: {count} pieces on 1 line.',
  'PORTAL_ORDER_REQUEST.blocks': 'It is not an order until you make the order or a quote from it; the customer waits for the answer.',
  // A yes that made no order.
  'QUOTE_ORDER_WAITS.PO_NUMBER_REQUIRED': '{customer} said yes to {number}: the order waits for their number.',
  'QUOTE_ORDER_WAITS.ACCOUNT_ON_HOLD': '{customer} said yes to {number}: the order waits, because they are on hold.',
  'QUOTE_ORDER_WAITS.NO_SALES_ORDER_SERIES': '{customer} said yes to {number}: the order waits, because the numbers for orders are closed at our company.',
  'QUOTE_ORDER_WAITS.NOT_MADE': '{customer} said yes to {number}: the order is not made yet.',
  'QUOTE_ORDER_WAITS.SEVERAL_one': '{customer} said yes to {count} quote: the order waits.',
  'QUOTE_ORDER_WAITS.SEVERAL_other': '{customer} said yes to {count} quotes: their orders wait.',
  'QUOTE_ORDER_WAITS.blocks': 'Nobody begins the work before the order is made.',
  // A return a customer asked for.
  'RETURN_REQUEST.ASKED_one': '{customer} asks to send back {count} piece. Say yes or no.',
  'RETURN_REQUEST.ASKED_other': '{customer} asks to send back {count} pieces. Say yes or no.',
  'RETURN_REQUEST.TOLD': '{customer} tells us about a problem and keeps the goods. Answer them.',
  'RETURN_REQUEST.blocks': 'The customer sends nothing before your yes, and waits for your answer.',
  // B-W2b-183: a customer's change or cancel request from the portal.
  'ORDER_CHANGE_REQUEST.CHANGE_one': '{customer} asks to change {count} size of order {number}.',
  'ORDER_CHANGE_REQUEST.CHANGE_other': '{customer} asks to change {count} sizes of order {number}.',
  'ORDER_CHANGE_REQUEST.CHANGE_DELIVERY': '{customer} asks to change the delivery of order {number}.',
  // s2-lines-tabs (session 2 PR 3, plan item 8): the note, material, colour or address of lines.
  'ORDER_CHANGE_REQUEST.CHANGE_LINES_one': '{customer} asks to change {count} line of order {number}.',
  'ORDER_CHANGE_REQUEST.CHANGE_LINES_other': '{customer} asks to change {count} lines of order {number}.',
  'ORDER_CHANGE_REQUEST.CANCEL': '{customer} asks to cancel order {number}.',
  'ORDER_CHANGE_REQUEST.CANCEL_LINES_one': '{customer} asks to cancel {count} line of order {number}.',
  'ORDER_CHANGE_REQUEST.CANCEL_LINES_other': '{customer} asks to cancel {count} lines of order {number}.',
  'ORDER_CHANGE_REQUEST.blocks': 'The customer waits for your answer: accept it (the order is amended or cancelled) or refuse it with a reason.',
  // B-PR-26: every kind a customer asks (the production asks too), one row per batch, and our counter-offer's answer.
  'ORDER_CHANGE_REQUEST.RUSH': '{customer} asks to make order {number} urgent.',
  'ORDER_CHANGE_REQUEST.RUSH_BY': '{customer} asks to make order {number} urgent, needed by {needByDate}.',
  'ORDER_CHANGE_REQUEST.HOLD': '{customer} asks to pause order {number}.',
  'ORDER_CHANGE_REQUEST.RESUME': '{customer} asks to resume order {number}.',
  'ORDER_CHANGE_REQUEST.SPLIT_SHIPMENT': '{customer} asks to ship what is ready of order {number} first.',
  'ORDER_CHANGE_REQUEST.SAMPLE_ROUND': '{customer} asks for another sample round on order {number}.',
  // B-SA-046: a design change of some lines.
  'ORDER_CHANGE_REQUEST.DESIGN': '{customer} asks to change the design of order {number}.',
  'ORDER_CHANGE_REQUEST.BATCH_CHANGE_one': '{customer} asks to change {count} order.',
  'ORDER_CHANGE_REQUEST.BATCH_CHANGE_other': '{customer} asks to change {count} orders.',
  'ORDER_CHANGE_REQUEST.BATCH_CANCEL_one': '{customer} asks to cancel {count} order.',
  'ORDER_CHANGE_REQUEST.BATCH_CANCEL_other': '{customer} asks to cancel {count} orders.',
  'ORDER_CHANGE_REQUEST.BATCH_RUSH_one': '{customer} asks to make {count} order urgent.',
  'ORDER_CHANGE_REQUEST.BATCH_RUSH_other': '{customer} asks to make {count} orders urgent.',
  'ORDER_CHANGE_REQUEST.BATCH_HOLD_one': '{customer} asks to pause {count} order.',
  'ORDER_CHANGE_REQUEST.BATCH_HOLD_other': '{customer} asks to pause {count} orders.',
  'ORDER_CHANGE_REQUEST.BATCH_RESUME_one': '{customer} asks to resume {count} order.',
  'ORDER_CHANGE_REQUEST.BATCH_RESUME_other': '{customer} asks to resume {count} orders.',
  'ORDER_CHANGE_REQUEST.BATCH_SPLIT_SHIPMENT_one': '{customer} asks to ship what is ready of {count} order first.',
  'ORDER_CHANGE_REQUEST.BATCH_SPLIT_SHIPMENT_other': '{customer} asks to ship what is ready of {count} orders first.',
  'ORDER_CHANGE_REQUEST.BATCH_SAMPLE_ROUND_one': '{customer} asks for another sample round on {count} order.',
  'ORDER_CHANGE_REQUEST.BATCH_SAMPLE_ROUND_other': '{customer} asks for another sample round on {count} orders.',
  // B-SA-046
  'ORDER_CHANGE_REQUEST.BATCH_DESIGN_one': '{customer} asks to change the design of {count} order.',
  'ORDER_CHANGE_REQUEST.BATCH_DESIGN_other': '{customer} asks to change the design of {count} orders.',
  'ORDER_CHANGE_REQUEST.AGREED': '{customer} said yes to our counter-offer on order {number}: accept the request to carry it out.',
  'ORDER_CHANGE_REQUEST.LAPSED': 'Our counter-offer to {customer} on order {number} lapsed: answer the request.',
  'ORDER_CHANGE_REQUEST.blocks_ask': 'The customer waits for your answer: accept it, suggest something else or refuse it, with words they read.',
  'ORDER_CHANGE_REQUEST.blocks_agreed': 'Nothing is carried out until you accept: the counter-offer’s date replaces the one asked.',
  // B-W2b-F13b: a delivery address a customer added in the portal, waiting for our check.
  'DELIVERY_ADDRESS.WAITING': '{customer} added a delivery address for our check: {address}.',
  'DELIVERY_ADDRESS.blocks': 'No order or shipment goes there until you approve it; accepting a request of the customer that names it approves it too.',
  // B-W2b-307: change orders, SMV changes, inspection plan versions and the approval engine's requests.
  // B-SA-044: a work-order change waiting for who may apply it ({cells}: "M 40 → 36, L 20 → 24"; {extra}: "2 M").
  'WORK_ORDER_CHANGE.LOWER': 'Order {order} has fewer pieces now ({cells}). Make work order {number} smaller too?',
  'WORK_ORDER_CHANGE.LOWER_EXTRA': 'Order {order} has fewer pieces now ({cells}). Make work order {number} smaller too? Already cut beyond it: {extra}.',
  'WORK_ORDER_CHANGE.MAKE_MORE': 'Order {order} has more pieces now ({cells}). Make more in work order {number}?',
  'WORK_ORDER_CHANGE.MAKE_MORE_NEW': 'Order {order} has more pieces now ({cells}). Make a work order for them?',
  'WORK_ORDER_CHANGE.blocks': 'The order was changed: its work order keeps the old figures until you apply the change or leave it as is.',
  // The designer's wall: what waits for the office's press.
  'DESIGNER_WAITS.MESSAGE': '{name} wrote something for {customer} ({number}): look and send it.',
  'DESIGNER_WAITS.DESIGN': 'The design of {name} for {customer} is ready ({number}): look and send it.',
  'DESIGNER_WAITS.ASK': '{name} asks to write to {customer} ({number}).',
  'DESIGNER_WAITS.blocks': 'The customer gets nothing of it until you answer.',
  // A worker's question to the designer: what is asked (or the worker's own words), the order, what the basket is.
  'FLOOR_ASK.ASK_LOGO': 'The floor asks: the logo is missing · {number} · {about}',
  'FLOOR_ASK.ASK_PATCH': 'The floor asks: the patch is missing · {number} · {about}',
  'FLOOR_ASK.ASK_TO_PATCH': 'The floor asks: it goes to the patch team · {number} · {about}',
  'FLOOR_ASK.ASK_UNCLEAR': 'The floor asks: the design is not clear · {number} · {about}',
  'FLOOR_ASK.ASK_OTHER': 'The floor asks something · {number} · {about}',
  'FLOOR_ASK.SAID': 'The floor asks: "{said}" · {number} · {about}',
  'FLOOR_ASK.blocks': 'The worker waits for the answer.',
  'MACHINE_BROKEN.NOT_SAFE': '{machine} is not safe and is locked: {wrong}. Nobody goes there yet.',
  'MACHINE_BROKEN.REPORTED': '{machine} is broken: {wrong}. Nobody goes there yet.',
  'MACHINE_BROKEN.CALLED': '{machine} calls for help with a machine: {wrong}.',
  'MACHINE_BROKEN.blocks': 'The work at this machine waits.',
  // Products nobody spoke about yet; one row for each company, by its name, where more than one has some.
  'PRODUCT_PROTECTION.OPEN_one': '{count} product: does it protect the rider?',
  'PRODUCT_PROTECTION.OPEN_other': '{count} products: do they protect the rider?',
  'PRODUCT_PROTECTION.OF_COMPANY_one': '{count} product of {company}: does it protect the rider?',
  'PRODUCT_PROTECTION.OF_COMPANY_other': '{count} products of {company}: do they protect the rider?',
  'PRODUCT_PROTECTION.blocks': 'Their first print and their release wait for the answer.',
  'PRODUCT_PROTECTION.SAID_NO_one': '{count} product can protect the rider, and somebody said no without a reason: look once more.',
  'PRODUCT_PROTECTION.SAID_NO_other': '{count} products can protect the rider, and somebody said no without a reason: look once more.',
  'PRODUCT_PROTECTION.SAID_NO_OF_COMPANY_one': '{count} product of {company} can protect the rider, and somebody said no without a reason: look once more.',
  'PRODUCT_PROTECTION.SAID_NO_OF_COMPANY_other': '{count} products of {company} can protect the rider, and somebody said no without a reason: look once more.',
  'PRODUCT_PROTECTION.SAID_NO.blocks': 'Until then nobody asks for their certificate.',
  // Supplier invoices that need work before anybody can say yes, one row for each company.
  'SUPPLIER_INVOICES.OPEN_one': '{count} supplier invoice of {company} to look at.',
  'SUPPLIER_INVOICES.OPEN_other': '{count} supplier invoices of {company} to look at.',
  'SUPPLIER_INVOICES.blocks_one': '{count} of them is past its day of payment.',
  'SUPPLIER_INVOICES.blocks_other': '{count} of them are past their day of payment.',
  'SELF_INVOICE_DUE.OPEN_one': 'Bill {number} of {supplier} needs its Italian document at the tax office by {dueDate}.',
  'SELF_INVOICE_DUE.OPEN_other': '{count} bills from abroad need their Italian document at the tax office, the first ({number} of {supplier}) by {dueDate}.',
  'SELF_INVOICE_DUE.LATE_one': 'Bill {number} of {supplier} should have its Italian document at the tax office since {dueDate}.',
  'SELF_INVOICE_DUE.LATE_other': '{count} bills from abroad have no Italian document at the tax office. The first ({number} of {supplier}) is late since {dueDate}.',
  'SELF_INVOICE_DUE.blocks': 'The VAT of the month is not whole without it.',
  'why.SELF_INVOICE_DUE.invoices_manage': 'You make the invoices. Does your accountant make these? Say so on the bill, and nobody asks again.',
  // The factory's own mailbox lets no mail out.
  'MAIL_STOPPED.SIGN_IN': 'No mail leaves from {address} any more: the mail service does not let the app in.',
  'MAIL_STOPPED.SIGN_IN.blocks': 'Links for new people do not go, answers to customers wait. Connect the mailbox again.',
  'MAIL_STOPPED.NO_ANSWER': 'No mail leaves from {address} now: the mail service does not answer.',
  'MAIL_STOPPED.NO_ANSWER.blocks': 'Mails wait. The app tries again every few minutes and sends them by itself.',
  'MAIL_STOPPED.LIMIT': "Today's mails from {address} are used up.",
  'MAIL_STOPPED.LIMIT.blocks': 'New mails wait and go by themselves. You can raise the limit on Connections.',
  'ACCIDENT_REPORTED.NEW': 'An accident was reported: read it. {place}, {happenedAt}.',
  'ACCIDENT_REPORTED.NOT_JUDGED': 'The accident of {happenedAt}, {place}: say how serious it is.',
  'ACCIDENT_REPORTED.blocks': 'The law counts in hours: what is written there says if INAIL must know.',
  'INAIL_DEADLINE.DUE_one': 'INAIL must have the report of accident {number} by {dueAt}: {count} hour left.',
  'INAIL_DEADLINE.DUE_other': 'INAIL must have the report of accident {number} by {dueAt}: {count} hours left.',
  'INAIL_DEADLINE.LAST_HOUR': 'INAIL must have the report of accident {number} by {dueAt}: less than one hour left.',
  'INAIL_DEADLINE.LATE': 'The report of accident {number} to INAIL is late: it was due {dueAt}. Send it now.',
  'INAIL_DEADLINE.FATAL_one': 'Accident {number} is fatal, or a life is in danger: INAIL must have the report by {dueAt}, {count} hour left. Write whose report it is.',
  'INAIL_DEADLINE.FATAL_other': 'Accident {number} is fatal, or a life is in danger: INAIL must have the report by {dueAt}, {count} hours left. Write whose report it is.',
  'INAIL_DEADLINE.FATAL_LAST_HOUR': 'Accident {number} is fatal, or a life is in danger: INAIL must have the report by {dueAt}, less than one hour left. Write whose report it is.',
  'INAIL_DEADLINE.FATAL_LATE': 'Accident {number} is fatal, or a life is in danger, and INAIL has no report: it was due {dueAt}. Send it now.',
  'INAIL_DEADLINE.NO_DAYS': 'Accident {number}, lost days: write how many days each hurt person stays away. 0 is an answer.',
  'INAIL_DEADLINE.NO_DAYS.blocks': 'From one day on INAIL must know, and the hours for it start only when the days and the certificate are written there.',
  'INAIL_DEADLINE.NOBODY': 'Accident {number}, lost days: write who was hurt, and how many days they stay away.',
  'INAIL_DEADLINE.CERTIFICATE_AND_DAYS': 'Accident {number}: one report waits for the medical certificate, and for another person write how many days they stay away. 0 is an answer.',
  'INAIL_DEADLINE.NORMAL': 'Accident {number}: the report of the 24 hours is sent. INAIL may want the normal report too: write it there, or that it is not needed.',
  'INAIL_DEADLINE.NOT_NAMED': 'Accident {number}: somebody who was hurt has no name yet. Say who it was.',
  'INAIL_DEADLINE.NOT_NAMED.blocks': 'It cannot be closed before, and a report to INAIL needs the name.',
  'INAIL_DEADLINE.NORMAL.blocks': 'Ask your safety consultant. The answer stays with the accident.',
  'INAIL_DEADLINE.CERTIFICATE': 'Accident {number}: the report to INAIL waits for the medical certificate. Write when it came.',
  'INAIL_DEADLINE.CERTIFICATE.blocks': 'The 48 hours for the report count from the certificate.',
  'INAIL_DEADLINE.blocks': 'Send it on the INAIL portal, then write its protocol number at the accident.',
  'RETURN_TO_INSPECT.HERE_one': '{customer}, return {number}: {count} piece is here and waits to be looked at.',
  'RETURN_TO_INSPECT.HERE_other': '{customer}, return {number}: {count} pieces are here and wait to be looked at.',
  'RETURN_TO_INSPECT.blocks': 'The customer gets no answer before somebody looked at them.',
  'GARMENT_ON_HOLD.WAITS_one': '{garment}: {count} piece in quarantine at {place}.',
  'GARMENT_ON_HOLD.WAITS_other': '{garment}: {count} pieces in quarantine at {place}.',
  'GARMENT_ON_HOLD.RETURNED_one': '{garment}: {count} piece in quarantine at {place} (return {returns}).',
  'GARMENT_ON_HOLD.RETURNED_other': '{garment}: {count} pieces in quarantine at {place} (return {returns}).',
  'GARMENT_ON_HOLD.MAYBE_one': '{garment}: {count} piece in quarantine at {place}. It may be of return {returns}: look at the garment.',
  'GARMENT_ON_HOLD.MAYBE_other': '{garment}: {count} pieces in quarantine at {place}. They may be of return {returns}: look at the garments.',
  'GARMENT_ON_HOLD.MAYBE_MORE_one': '{garment}: {count} piece in quarantine at {place}. It may be of return {returns}, among others: look at the garment.',
  'GARMENT_ON_HOLD.MAYBE_MORE_other': '{garment}: {count} pieces in quarantine at {place}. They may be of return {returns}, among others: look at the garments.',
  'GARMENT_ON_HOLD.blocks': 'Nobody can sell it. You say what comes next: it is good and goes to its shelf, with your reason, or it is scrapped.',
  'RETURN_TURN.DECIDE_one': '{customer}, return {number}: {count} piece was looked at. Decide what happens with it.',
  'RETURN_TURN.DECIDE_other': '{customer}, return {number}: {count} pieces were looked at. Decide what happens with them.',
  'RETURN_TURN.REPLACE_one': '{customer}, return {number}: {count} piece is to be replaced, and its new order is not made yet.',
  'RETURN_TURN.REPLACE_other': '{customer}, return {number}: {count} pieces are to be replaced, and their new order is not made yet.',
  'RETURN_TURN.REPAIR_one': '{customer}, return {number}: {count} garment is to be repaired, and its repair is not made yet.',
  'RETURN_TURN.REPAIR_other': '{customer}, return {number}: {count} garments are to be repaired, and their repairs are not made yet.',
  'RETURN_TURN.NOTE_one': '{customer}, return {number}: {count} piece goes back to them, and its transport document is missing.',
  'RETURN_TURN.NOTE_other': '{customer}, return {number}: {count} pieces go back to them, and their transport document is missing.',
  'RETURN_TURN.blocks': 'The customer waits, and nobody else brings it on.',
  'NOTE_MISSING.PACKED': '{number} for {customer} is packed: its delivery note is missing.',
  'NOTE_MISSING.blocks': 'The goods do not leave without it.',
  'REPAIR_TURN.RECEIVE': 'The floor works on {number} already: say that the garment is here ({garment}, {customer}).',
  'REPAIR_TURN.ESTIMATE': '{number} is here and waits for its estimate ({garment}, {customer}).',
  'REPAIR_TURN.DECLINED': '{customer} said no to the price of {number}: send the garment back, or make a new estimate ({garment}).',
  'REPAIR_TURN.MAKE_ORDER': '{number} waits for its work order ({garment}, {customer}).',
  'REPAIR_TURN.RELEASE': 'The work order of {number} is a draft, so nobody on the floor sees it ({garment}, {customer}).',
  'REPAIR_TURN.COMPLETE': 'The floor finished {number}: complete its work order ({garment}, {customer}).',
  'REPAIR_TURN.START': 'The work on {number} has begun, and the repair stayed behind: say that it is in repair ({garment}, {customer}).',
  'REPAIR_TURN.FINISH': 'The work on {number} is done, and the repair stayed behind: say that it is repaired ({garment}, {customer}).',
  'REPAIR_TURN.FAILED': '{number} failed its safety check: back into repair, or scrap it ({garment}, {customer}).',
  'REPAIR_TURN.SEND': '{number} is ready: send the garment back ({garment}, {customer}).',
  'REPAIR_TURN.blocks': 'The customer waits for this garment.',
  'RECEIPT_STOPPED.MONTH': '{supplier}: the goods of receipt {number} are here and not in stock: the month is closed.',
  'RECEIPT_STOPPED.RIGHT': '{supplier}: the goods of receipt {number} are here and not in stock: who recorded them may not receive goods any more.',
  'RECEIPT_STOPPED.PLACE': '{supplier}: the goods of receipt {number} are here and not in stock: their place takes no goods.',
  'RECEIPT_STOPPED.COUNT': '{supplier}: the goods of receipt {number} are here and wait: the stock was counted since they came. Look if they are in stock already.',
  'RECEIPT_STOPPED.MORE_CAME': '{supplier}: the goods of receipt {number} are here and not in stock: more of the same came since. Look if it is the same delivery.',
  'RECEIPT_STOPPED.LATE': '{supplier}: the goods of receipt {number} are here and not in stock yet.',
  'RECEIPT_STOPPED.ORDER': '{supplier}: the goods of receipt {number} are here and not in stock: their order takes no goods any more.',
  'RECEIPT_STOPPED.OTHER': '{supplier}: the goods of receipt {number} are here and not in stock.',
  'RECEIPT_STOPPED.blocks': 'Until it is posted nobody can use these goods.',
  'FINAL_INSPECTION.NOT_STARTED_one': '{number}: {count} piece waits for its final inspection ({style}).',
  'FINAL_INSPECTION.NOT_STARTED_other': '{number}: {count} pieces wait for their final inspection ({style}).',
  'FINAL_INSPECTION.OPEN_one': '{number}: the final inspection is open for {count} piece ({style}).',
  'FINAL_INSPECTION.OPEN_other': '{number}: the final inspection is open for {count} pieces ({style}).',
  'FINAL_INSPECTION.blocks': 'Nothing of it is shipped before this check is signed.',
  'REPAIR_TO_CHECK.WAITS': '{number} is repaired and waits for its safety check ({garment}, {customer}).',
  'REPAIR_TO_CHECK.AGAIN': '{number} was repaired again after its safety check: check it once more ({garment}, {customer}).',
  'REPAIR_TO_CHECK.blocks': 'The garment does not go back to the customer before this check is signed.',
  'HURT_REPORT.WAITS': '{place}: somebody called for a person who is hurt on {calledAt}. There is no report yet.',
  'HURT_REPORT.CALLED_OFF': '{place}: the red button was pressed on {calledAt}, and then somebody said that it was a mistake. Was it?',
  'HURT_REPORT.calledOff.blocks': 'One press says yes. If somebody was hurt, make the report: the law counts from the accident.',
  'HURT_REPORT.blocks': 'The law counts from the accident: make the report, or say why there is none.',
  'LEFT_SIGN_IN_OPEN.OPEN': 'The last day of {name} was {day}. Their office sign-in still works.',
  'LEFT_SIGN_IN_OPEN.blocks': 'They can still read what the office reads: close the sign-in.',
  'SAID_ALONE.OPEN': '{name} said yes to their own asks, because nobody else in {company} could.',
  'SAID_ALONE.blocks': 'Now you are here too: look at them once.',
  'OWNER_UNREACHED.NEWS': 'The news about the bank account of {company} did not reach {name} by mail, and they did not read it in the app.',
  'OWNER_UNREACHED.NEWS.blocks': 'Tell them yourself, by phone or in person. The row goes when they open the news in the app.',
  'OWNER_UNREACHED.BLOCKED': 'No mail goes to {name}: {address} is blocked.',
  'OWNER_UNREACHED.CAME_BACK': 'No mail reaches {name}: the last one to {address} came back.',
  'OWNER_UNREACHED.blocks': 'They are an Owner: when the bank account changes, the mail would not reach them.',
  'PAPER_MISSING.DECLARATION': 'The EU declaration of {style} is missing.',
  'PAPER_MISSING.USER_INFORMATION': 'The paper for the user of {style} is missing.',
  'PAPER_MISSING.BOTH': 'The EU declaration and the paper for the user of {style} are missing.',
  'PAPER_MISSING.CERTIFICATE': 'No certificate covers {style}.',
  'PAPER_MISSING.CERTIFICATE_CHECK': '{style} was changed: does certificate {number} still cover it? The label waits for your answer.',
  'PAPER_MISSING.CERTIFICATE_CHECK.blocks': 'It is in work. No finished piece can be released before.',
  'PAPER_MISSING.blocks': 'Checked and waiting for it: {baskets}.',
  'PAPER_MISSING.box.DECLARATION': 'Box {number} for {customer} is packed and can not leave: the EU declaration of {style} is missing.',
  'PAPER_MISSING.box.USER_INFORMATION': 'Box {number} for {customer} is packed and can not leave: the paper for the user of {style} is missing.',
  'PAPER_MISSING.box.BOTH': 'Box {number} for {customer} is packed and can not leave: the EU declaration and the paper for the user of {style} are missing.',
  'PAPER_MISSING.box.pieces': 'Pieces in the box: {pieces}.',
  'PAPER_MISSING.box.more': 'Pieces in the box: {pieces}. More packed boxes that wait for it: {more}.',
  'CHANGE_ORDER.SUBMITTED': 'Change order {number} for {style} waits for your approval: {title}.',
  'CHANGE_ORDER.blocks': 'Its new version is not released until every required approver says yes.',
  'SMV_CHANGE.PROPOSED': 'Operation {code}: the time for one piece changes to {minutes} minutes from {effectiveDate}. It waits for your yes.',
  'SMV_CHANGE.blocks': 'Routings, piece rates and costs keep the current minutes until a second person approves it.',
  'PLAN_VERSION.SUBMITTED': 'Inspection plan {code} version {number} waits for your approval.',
  'PLAN_VERSION.blocks': 'Inspections keep using the approved version until a second person approves this one.',
  'APPROVAL_TASK.PENDING': 'Say yes or no to a {taskKind}: {summary}.',
  'APPROVAL_TASK.CHANGED': '{summary}: it changed after the yes was asked. {asker} must ask again.',
  'YES_AGAIN.CHANGED': 'You asked for a yes, and it changed since: {summary}. Ask again.',
  'YES_AGAIN.LEFT_ALONE': '{asker} asked for a yes, and it changed since: {summary}. Take it back and send it again.',
  'YES_AGAIN.blocks': 'Nobody can say yes to it as it was asked.',
  'APPROVAL_TASK.blocks': 'Nothing of it is carried out until someone who did not ask for it approves it.',
  // B-W2b-385 (NT1:02)
  'INQUIRY_WAITING.ASSIGNED': 'Inquiry {number} from {from} has waited more than a working day for your answer.',
  'INQUIRY_WAITING.NEW': 'Inquiry {number} from {from} has waited more than a working day, and nobody has it yet.',
  'INQUIRY_WAITING.blocks': 'The customer waits for an answer.',
  'OUTSIDE_ASKS.OWN': '{name} wrote to us and waits for an answer.',
  'OUTSIDE_ASKS.RECORD': '{name} wrote about {number} and waits for an answer.',
  'SHIPMENT_AT_RISK.LATE': 'Shipment {number} for {customer} was due to leave on {shipByDate} and has not left.',
  'SHIPMENT_AT_RISK.HELD': 'Shipment {number} for {customer} is due to leave by {shipByDate} and is on hold.',
  'SHIPMENT_AT_RISK.MISSED_CUT_OFF': "Shipment {number} for {customer} is due to leave today and missed its carrier's cut-off.",
  'SHIPMENT_AT_RISK.AT_RISK': "Shipment {number} for {customer} is due to leave today and is not packed, with the carrier's cut-off near.",
  'SHIPMENT_AT_RISK.blocks': 'The customer gets the goods later than promised.',

  'why.ORDER_PROMISE.orders_manage': "You manage this customer's orders and their promise dates.",
  'why.WORK_ORDER_HELD.workorders_release': 'You release work orders at this site.',
  'why.LOT_HOLD.quality_lots_release': 'You release lots at this site.',
  'why.LOT_HOLD.quality_lots_reject': 'You reject or block lots at this site.',
  'why.INVOICE_SDI.invoices_issue': "You issue and send this customer's invoices.",
  'why.QUOTE_APPROVAL.quotes_approve': "You approve this customer's quotes, and someone else asked.",
  'why.PO_PROPOSAL.purchasing_send': 'You send purchase orders to this supplier.',
  'why.PO_NOT_CONFIRMED.purchasing_send': 'You send purchase orders to this supplier.',
  'why.SCAN_CORRECTION.production_scan_correct': "You decide the floor's scan corrections at this site, and you neither scanned nor asked.",
  'why.SCAN_REFUSAL.production_scan_correct': "You look after this site's floor scans.",
  'why.INVOICE_TO_ISSUE.invoices_manage': "You invoice this customer's shipped goods.",
  'why.REGISTER_DUTY.compliance_register_manage': "You keep this company's PPE register.",
  'why.REGISTER_DUTY.follow': 'You follow this entry up.',
  'why.PRIVACY_DUTY.privacy_manage': "You keep this company's privacy paperwork.",
  'why.DATA_ASKED.privacy_requests_manage': 'You answer what people ask about their data.',
  'why.STYLE_COMPLIANCE.compliance_declarations_manage': "You file the styles' Declarations of Conformity and leaflets.",
  'why.STYLE_COMPLIANCE.compliance_certificates_manage': 'You keep the type-examination certificates.',
  'why.STYLE_COMPLIANCE.compliance_labels_manage': 'You keep the garment label templates.',
  'why.STYLE_COMPLIANCE.product_bom_release': 'You release the versions of a product.',
  'why.MAIL_TO_SORT.email_triage': "You sort this company's received mail.",
  'why.NCR_DECISION.quality_ncr_approve': "You approve NCR decisions at this site, and someone else decided it.",
  'why.PORTAL_ORDER_REQUEST.orders_manage': "You take this customer's orders.",
  'why.QUOTE_ORDER_WAITS.orders_manage': "You take this customer's orders.",
  'why.RETURN_REQUEST.sales_returns_manage': "You answer this customer's returns.",
  'why.ORDER_CHANGE_REQUEST.orders_manage': "You manage this customer's orders.",
  // B-PR-26: each kind goes to the people who answer it.
  'why.ORDER_CHANGE_REQUEST.production_brand_manage': "You answer this customer's production asks.",
  'why.ORDER_CHANGE_REQUEST.sales_samples_manage': "You run this customer's samples.",
  'why.SUPPLIER_CHANGE.purchasing_supplierChanges_decide': "You check suppliers' changes of their addresses and contacts.",
  'why.SUPPLIER_DOCUMENT.purchasing_supplierDocuments_review': "You check the certificates, test reports and declarations suppliers send.",
  'why.DELIVERY_ADDRESS.orders_manage': "You take this customer's orders.",
  'why.CHANGE_ORDER.product_changes_approve': 'You were asked to approve this change order, and someone else wrote it.',
  // B-SA-044
  'why.WORK_ORDER_CHANGE.workorders_manage': 'You manage this work order at its site, for its customer.',
  'why.FLOOR_ASK.orders_manage': 'No designer is on this order: answer it, or give it to one.',
  'why.FLOOR_ASK.production_calls_answer': 'You are the designer on this order.',
  'why.DESIGNER_WAITS.threads_groups_manageOwn': 'You look after what goes to this customer.',
  'why.RETURN_TO_INSPECT.sales_returns_inspect': 'You look at returned goods at this site, for this customer.',
  'why.GARMENT_ON_HOLD.quality_lots_release': 'You say at this site when goods on hold are good.',
  'why.RETURN_TURN.sales_returns_decide': 'You decide what happens with returned goods.',
  'why.RETURN_TURN.shipping_ddt_issue': 'You write the transport documents at this site.',
  'why.NOTE_MISSING.shipping_ddt_issue': 'You write the transport documents at this site.',
  'why.REPAIR_TURN.sales_repairs_receive': 'You take in garments for their repair.',
  'why.REPAIR_TURN.sales_repairs_manage': 'You run the repairs.',
  'why.REPAIR_TURN.workorders_manage': 'You make work orders at this site.',
  'why.REPAIR_TURN.workorders_release': 'You release work orders at this site.',
  'why.REPAIR_TURN.sales_repairs_ship': 'You send repaired garments back.',
  'why.RECEIPT_STOPPED.inventory_receive': 'You receive goods at this site.',
  'why.FINAL_INSPECTION.quality_inspections_record': 'You check garments at this site, for this customer.',
  'why.REPAIR_TO_CHECK.sales_repairs_check': 'You sign the safety check of repaired garments.',
  'why.DESIGNER_WAITS.threads_groups_manage': 'You look after what goes to this customer.',
  'why.MACHINE_BROKEN.plant_jobs_work': 'You repair the machines here.',
  'why.MACHINE_BROKEN.plant_requests_triage': 'You answer what the benches report about machines.',
  'why.MAIL_STOPPED.integrations_manage': 'You manage the connections of the factory.',
  'why.ACCIDENT_REPORTED.safety_incidents_manage': "You keep this site's incidents.",
  'why.INAIL_DEADLINE.safety_incidents_people': "You keep this site's reports to INAIL.",
  'why.HURT_REPORT.safety_incidents_manage': "You keep this site's incidents.",
  'why.LEFT_SIGN_IN_OPEN.users_deactivate': 'You look after the sign-ins.',
  'why.SAID_ALONE.approvals_decide': 'You may say yes too.',
  'why.OWNER_UNREACHED.users_deactivate': 'You look after the sign-ins.',
  'SUPPLIER_INVOICE_YES.WAITING': 'Invoice {number} of {supplier} waits for your yes.',
  'SUPPLIER_INVOICE_YES.SECOND': 'Invoice {number} of {supplier}: {first} said yes, and one more yes is needed.',
  'SUPPLIER_INVOICE_YES.blocks': 'Nobody pays it before that.',
  'why.SUPPLIER_INVOICE_YES.payables_approve': 'You may say yes to what we pay.',
  'CUSTOMER_LATE.ONE': '{customer} is {days} days late with invoice {number}.',
  'CUSTOMER_LATE.MANY': '{customer} is late with {count} invoices, the oldest by {days} days.',
  'CUSTOMER_LATE.blocks': 'Nobody reminded them. Read the mail, then send it.',
  'why.CUSTOMER_LATE.receivables_reminders_manage': 'You write the reminders to customers.',
  'why.PRODUCT_PROTECTION.product_styles_manage': 'You look after the products.',
  'why.SUPPLIER_INVOICES.payables_approve': 'You look after supplier invoices. Nobody can say yes to these yet.',
  'why.PAPER_MISSING.compliance_declarations_manage': 'You add the declarations and the papers for the user.',
  'why.PAPER_MISSING.compliance_certificates_manage': 'You keep the certificates.',
  'why.SMV_CHANGE.product_smv_approve': "You approve this company's SMV changes, and someone else proposed it.",
  'why.PLAN_VERSION.quality_plans_approve': "You approve this company's inspection plans, and someone else wrote this version.",
  'why.YES_AGAIN.approvals_request': 'You asked for it.',
  'why.YES_AGAIN.purchasing_send': 'You may send it too.',
  'why.APPROVAL_TASK.approvals_decide': 'Its approval rule names you or your role here, and someone else asked for it.',
  'why.INQUIRY_WAITING.sales_inquiries_manage': "You answer this company's inquiries.",
  'why.INQUIRY_WAITING.assigned': 'It was given to you.',
  'why.OUTSIDE_ASKS.accounting_export': 'You hand the months over to the accountant.',
  'why.OUTSIDE_ASKS.purchasing_send': 'You send our orders to suppliers and workshops.',
  'why.SHIPMENT_AT_RISK.shipping_manage': "You plan and ship this site's shipments.",
})

/** At most five values, then "and N more". */
export function listed(values: readonly string[], max = 5): string {
  const shown = values.slice(0, max).join(', ')
  return values.length > max ? render('listMore', { shown, count: values.length - max }) : shown
}

function word(name: string, value: WordValue): string {
  if (Array.isArray(value)) {
    const codes = CODE_WORDS[name]
    return listed(codes ? value.map((code) => codes[code] ?? code) : value)
  }
  return String(value)
}

/** A key with its params in English (the plural from `count`). Throws on a key nobody declared: a typo is a bug. */
export function render(key: string, params: WordParams): string {
  const count = params.count
  const template = EN_TEMPLATES[key] ?? (typeof count === 'number' ? EN_TEMPLATES[`${key}_${count === 1 ? 'one' : 'other'}`] : undefined)
  if (template === undefined) throw new Error(`insights words: no template for ${key}`)
  return oneDay(template, params.days).replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? word(name, params[name]!) : whole))
}

export function phrase(key: string, params: WordParams = {}): Phrase {
  return Object.freeze({ key, params: Object.freeze({ ...params }), text: render(key, params) })
}

/** Why a row is the person's: per kind and the permission they act with (`why.<KIND>.<permission with _>`). */
export const whyKey = (kind: string, permission: string): string => `why.${kind}.${permission.replace(/\./g, '_')}`

// ---- one function per kind ---------------------------------------------------------------------------------------------

export function orderPromiseWords(facts: { readonly number: string; readonly customer: string; readonly state: 'LATE' | 'AT_RISK'; /** LATE because the floor says so, the day not over. */ readonly floorSays?: boolean; readonly days: number; readonly promiseDate: BusinessDate | null; readonly toShip: number }): RowWords {
  const known = { number: facts.number, customer: facts.customer }
  const base = facts.promiseDate === null ? known : { ...known, promiseDate: facts.promiseDate }
  const sentence = facts.floorSays
    ? phrase(facts.promiseDate === null ? 'ORDER_PROMISE.FLOOR_SAYS_NO_DAY' : 'ORDER_PROMISE.FLOOR_SAYS', { ...base, count: facts.days })
    : facts.state === 'LATE'
      ? phrase('ORDER_PROMISE.LATE', { ...base, count: facts.days })
      : facts.days === 0
        ? phrase('ORDER_PROMISE.AT_RISK_TODAY', base)
        : phrase('ORDER_PROMISE.AT_RISK', { ...base, count: facts.days })
  return { sentence, blocks: facts.toShip > 0 ? phrase('ORDER_PROMISE.waitsPieces', { customer: facts.customer, count: facts.toShip }) : phrase('ORDER_PROMISE.waitsOrder', { customer: facts.customer }) }
}

/** `checks`: the release check's BLOCKED codes (production/work-orders/release). */
export function workOrderHeldWords(facts: { readonly number: string; readonly style: string; readonly checks: readonly string[]; readonly orders: readonly string[] }): RowWords {
  return {
    sentence: phrase('WORK_ORDER_HELD.HELD', { number: facts.number, style: facts.style, count: facts.checks.length, checks: facts.checks }),
    blocks: facts.orders.length > 0 ? phrase('WORK_ORDER_HELD.blocks', { orders: facts.orders }) : null,
  }
}

export function lotHoldWords(facts: { readonly code: string; readonly item: string; readonly state: 'QUARANTINE' | 'BLOCKED'; readonly crViFail: boolean }): RowWords {
  const base = { code: facts.code, item: facts.item }
  return facts.state === 'QUARANTINE'
    ? { sentence: phrase('LOT_HOLD.QUARANTINE', base), blocks: phrase('LOT_HOLD.QUARANTINE.blocks') }
    : { sentence: phrase(facts.crViFail ? 'LOT_HOLD.BLOCKED_CR_VI' : 'LOT_HOLD.BLOCKED', base), blocks: phrase('LOT_HOLD.BLOCKED.blocks') }
}

/** CREDIT_DRAFT: a credit note that is written (by a decided return, or by hand) and not issued yet. NOTE_ANNULLED: a draft that names an annulled delivery note. */
export type SdiAttentionState = 'REJECTED' | 'NOT_SENT' | 'CREDIT_DRAFT' | 'NOTE_ANNULLED' | 'ERROR' | 'NOT_DELIVERABLE' | 'FILES_PENDING'

export function invoiceSdiWords(facts: { /** CREDIT_DRAFT: the number of the invoice it credits; null: it names none. NOTE_ANNULLED: the number of the note. */ readonly number: string | null; readonly customer: string; readonly state: SdiAttentionState; readonly deadline: BusinessDate | null; readonly late?: boolean }): RowWords {
  if (facts.state === 'NOTE_ANNULLED') return { sentence: phrase('INVOICE_SDI.NOTE_ANNULLED', { customer: facts.customer, number: facts.number ?? '—' }), blocks: phrase('INVOICE_SDI.NOTE_ANNULLED.blocks') }
  if (facts.state === 'CREDIT_DRAFT') return { sentence: facts.number === null ? phrase('INVOICE_SDI.CREDIT_DRAFT_FREE', { customer: facts.customer }) : phrase('INVOICE_SDI.CREDIT_DRAFT', { number: facts.number, customer: facts.customer }), blocks: phrase('INVOICE_SDI.CREDIT_DRAFT.blocks') }
  const base = { number: facts.number ?? '', customer: facts.customer }
  const sentence =
    facts.state === 'REJECTED'
      ? facts.deadline
        ? phrase('INVOICE_SDI.REJECTED', { ...base, deadlineDate: facts.deadline })
        : phrase('INVOICE_SDI.REJECTED_NO_DATE', base)
      : facts.state === 'NOT_SENT'
        ? phrase(facts.late ? 'INVOICE_SDI.NOT_SENT_LATE' : 'INVOICE_SDI.NOT_SENT', { ...base, deadlineDate: facts.deadline ?? '' })
        : phrase(`INVOICE_SDI.${facts.state}`, base)
  return { sentence, blocks: phrase(`INVOICE_SDI.${facts.state}.blocks`) }
}

export function quoteApprovalWords(facts: { readonly number: string; readonly customer: string; readonly reasons: readonly string[] }): RowWords {
  return { sentence: phrase('QUOTE_APPROVAL.PENDING', { number: facts.number, customer: facts.customer, reasons: facts.reasons }), blocks: phrase('QUOTE_APPROVAL.blocks') }
}

export function poProposalWords(facts: { readonly number: string; readonly supplier: string; readonly declined?: boolean }): RowWords {
  if (facts.declined) return { sentence: phrase('PO_PROPOSAL.DECLINED', { number: facts.number, supplier: facts.supplier }), blocks: null }
  return { sentence: phrase('PO_PROPOSAL.CHANGES_PROPOSED', { number: facts.number, supplier: facts.supplier }), blocks: phrase('PO_PROPOSAL.blocks') }
}

export function poNotConfirmedWords(facts: { readonly number: string; readonly supplier: string; readonly hours: number; readonly requestedDate: BusinessDate | null }): RowWords {
  const base = { number: facts.number, supplier: facts.supplier }
  return {
    sentence: facts.hours >= 48 ? phrase('PO_NOT_CONFIRMED.DAYS', { ...base, count: Math.floor(facts.hours / 24) }) : phrase('PO_NOT_CONFIRMED.HOURS', { ...base, count: facts.hours }),
    blocks: facts.requestedDate ? phrase('PO_NOT_CONFIRMED.blocks', { neededDate: facts.requestedDate }) : null,
  }
}

export function scanCorrectionWords(facts: { readonly workOrder: string; readonly operation: string; readonly bundle: string }): RowWords {
  return { sentence: phrase('SCAN_CORRECTION.PENDING', { operation: facts.operation, bundle: facts.bundle }), blocks: phrase('SCAN_CORRECTION.blocks', { workOrder: facts.workOrder }) }
}

/** `message`: the refusal as the floor recorded it (the scans module's words). */
export function scanRefusalWords(facts: { readonly device: string; readonly message: string; readonly workOrder: string | null }): RowWords {
  return { sentence: phrase('SCAN_REFUSAL.REFUSED', { device: facts.device, message: facts.message }), blocks: facts.workOrder ? phrase('SCAN_REFUSAL.blocks', { workOrder: facts.workOrder }) : null }
}

/** `daysLeft` negative: the deadline passed. `month`: YYYY-MM of the DDTs. */
export function invoiceToIssueWords(facts: { readonly customer: string; readonly month: string; readonly ddts: readonly string[]; readonly docType: string; readonly dueBy: BusinessDate; readonly daysLeft: number }): RowWords {
  const due = { docType: facts.docType, dueDate: facts.dueBy }
  return {
    sentence: phrase('INVOICE_TO_ISSUE.OPEN', { customer: facts.customer, count: facts.ddts.length, ddtMonth: facts.month, ddts: facts.ddts }),
    blocks:
      facts.daysLeft > 0
        ? phrase('INVOICE_TO_ISSUE.dueLeft', { ...due, count: facts.daysLeft })
        : facts.daysLeft === 0
          ? phrase('INVOICE_TO_ISSUE.dueToday', due)
          : phrase('INVOICE_TO_ISSUE.dueLate', { ...due, count: -facts.daysLeft }),
  }
}

// ---- B-W2b-GB02 (G148): goods that left without a DDT, invoiced by an immediate invoice within 12 days.
export function invoiceToIssueShipmentWords(facts: { readonly customer: string; readonly shipment: string; readonly shippedDate: BusinessDate; readonly dueBy: BusinessDate; readonly daysLeft: number }): RowWords {
  const due = { docType: 'TD01', dueDate: facts.dueBy }
  return {
    sentence: phrase('INVOICE_TO_ISSUE.SHIPMENT', { customer: facts.customer, shipment: facts.shipment, shippedDate: facts.shippedDate }),
    blocks:
      facts.daysLeft > 0
        ? phrase('INVOICE_TO_ISSUE.dueLeft', { ...due, count: facts.daysLeft })
        : facts.daysLeft === 0
          ? phrase('INVOICE_TO_ISSUE.dueToday', due)
          : phrase('INVOICE_TO_ISSUE.dueLate', { ...due, count: -facts.daysLeft }),
  }
}
// ---- end B-W2b-GB02

/** A paid deposit whose own invoice waits (invoicing/deposit-waits): for what, and by which day of the law it must go. */
export function depositInvoiceWaitsWords(facts: { readonly customer: string; readonly order: string; readonly waitsFor: DepositWaitsFor; readonly dueBy: BusinessDate; readonly daysLeft: number }): RowWords {
  return {
    sentence: phrase(`INVOICE_TO_ISSUE.DEPOSIT.${facts.waitsFor}`, { customer: facts.customer, order: facts.order }),
    blocks:
      facts.daysLeft > 0
        ? phrase('INVOICE_TO_ISSUE.DEPOSIT.dueLeft', { dueDate: facts.dueBy, count: facts.daysLeft })
        : facts.daysLeft === 0
          ? phrase('INVOICE_TO_ISSUE.DEPOSIT.dueToday', { dueDate: facts.dueBy })
          : phrase('INVOICE_TO_ISSUE.DEPOSIT.dueLate', { dueDate: facts.dueBy, count: -facts.daysLeft }),
  }
}

export function registerDutyWords(facts: { readonly reference: string; readonly kind: string; readonly style: string; readonly duties: readonly string[] }): RowWords {
  return { sentence: phrase('REGISTER_DUTY.OPEN', { entryKind: [facts.kind], reference: facts.reference, style: facts.style, duties: facts.duties }), blocks: phrase('REGISTER_DUTY.blocks') }
}

/** The duties whose absence keeps floor work that records workers off (the privacy gate, B-W1-36). */
export const FLOOR_PRIVACY_DUTIES: readonly string[] = Object.freeze(['workerNotice', 'dpia'])

export function privacyDutyWords(facts: { readonly company: string; readonly duties: readonly string[] }): RowWords {
  const floor = facts.duties.some((duty) => FLOOR_PRIVACY_DUTIES.includes(duty))
  return {
    sentence: phrase('PRIVACY_DUTY.OPEN', { company: facts.company, count: facts.duties.length, privacyDuties: facts.duties }),
    blocks: phrase(floor ? 'PRIVACY_DUTY.blocksFloor' : 'PRIVACY_DUTY.blocksPeople'),
  }
}

/**
 * What people asked about their own data and the time the law gives for the answer: how many, never who. The time is over for `late` of them;
 * `soon` more have until `dueDate`, the first of them (said only when there are some).
 */
export function dataAskedWords(facts: { readonly company: string; readonly late: number; readonly soon: number; readonly dueDate: BusinessDate }): RowWords {
  const { company, late, soon, dueDate } = facts
  if (late === 0) return { sentence: phrase('DATA_ASKED.SOON', { company, count: soon, dueDate }), blocks: phrase('DATA_ASKED.blocks') }
  return { sentence: phrase('DATA_ASKED.LATE', { company, count: late }), blocks: soon > 0 ? phrase('DATA_ASKED.moreSoon', { count: soon, dueDate }) : phrase('DATA_ASKED.blocks') }
}

export function styleComplianceWords(facts: { readonly style: string; readonly checks: readonly string[]; readonly steps: readonly string[]; readonly orders: number; readonly workOrders: number }): RowWords {
  return {
    sentence: phrase('STYLE_COMPLIANCE.BLOCKED', { style: facts.style, complianceChecks: facts.checks }),
    blocks: phrase('STYLE_COMPLIANCE.blocks', { steps: facts.steps, orders: facts.orders, workOrders: facts.workOrders }),
  }
}

export type MailAttentionState = 'TRIAGE' | 'HELD' | 'FAILED'

/** `sender`: the name, else the address; `subject` null: no subject. */
export function mailToSortWords(facts: { readonly sender: string; readonly subject: string | null; readonly state: MailAttentionState; readonly heldReason: string | null }): RowWords {
  const params = { sender: facts.sender, ...(facts.subject ? { subject: facts.subject } : {}), ...(facts.state === 'HELD' ? { heldReason: [facts.heldReason ?? 'UNKNOWN_SENDER'] } : {}) }
  return { sentence: phrase(`MAIL_TO_SORT.${facts.state}${facts.subject ? '' : '_NO_SUBJECT'}`, params), blocks: phrase(`MAIL_TO_SORT.${facts.state}.blocks`) }
}

// ---- waiting on others (English: the screen is W2) ---------------------------------------------------------------------

export const approvalReasonWords = (reasons: readonly string[]): string => word('reasons', reasons)

export function approvalRequestWords(facts: { readonly number: string; readonly customer: string; readonly reasons: readonly string[] }): string {
  return `Your approval request for quote ${facts.number} (${facts.customer}: ${approvalReasonWords(facts.reasons)}) is not decided yet.`
}

export function poConfirmationWords(facts: { readonly number: string; readonly supplier: string }): string {
  return `Purchase order ${facts.number} you sent to ${facts.supplier} is not confirmed yet.`
}

export function quoteAnswerWords(facts: { readonly number: string; readonly revision: number; readonly customer: string }): string {
  return `Quote ${facts.number} (version ${facts.revision}) you sent to ${facts.customer} is not answered yet.`
}

/** B-W2b-189: a supplier's change of its profile waiting for the buyer, in words: "one address, the website" (B-W2b-F15: the website says itself). */
export function supplierChangeWords(facts: { readonly supplier: string; readonly addresses: number; readonly contacts: number; readonly website?: boolean }): RowWords {
  const some = (count: number, one: string, more: string): string[] => (count === 0 ? [] : [count === 1 ? one : more])
  const changed = [...some(facts.addresses, 'ADDRESS', 'ADDRESSES'), ...some(facts.contacts, 'CONTACT', 'CONTACTS'), ...(facts.website === true ? ['WEBSITE'] : [])]
  return { sentence: phrase('SUPPLIER_CHANGE.WAITING', { supplier: facts.supplier, changed }), blocks: phrase('SUPPLIER_CHANGE.blocks') }
}

/** B-W2b-189: a supplier's document waiting for our check (`name`: the file's name as sent). */
export function supplierDocumentWords(facts: { readonly supplier: string; readonly name: string }): RowWords {
  return { sentence: phrase('SUPPLIER_DOCUMENT.WAITING', { supplier: facts.supplier, name: facts.name }), blocks: phrase('SUPPLIER_DOCUMENT.blocks') }
}

/** B-W2b-17: an NCR decision waiting for an approval (`quantity`: "12 PCS", the decision's quantity and unit). */
export function ncrDecisionWords(facts: { readonly number: string; readonly code: string; readonly quantity: string }): RowWords {
  return { sentence: phrase('NCR_DECISION.WAITING_APPROVAL', { number: facts.number, code: facts.code, quantity: facts.quantity }), blocks: phrase('NCR_DECISION.blocks') }
}

/** B-W2b-190: a portal order request waiting for the office (the plural of the pieces from `count`, one line said apart). */
export function portalOrderRequestWords(facts: { readonly number: string; readonly customer: string; readonly lines: number; readonly pieces: number }): RowWords {
  const base = { number: facts.number, customer: facts.customer, count: facts.pieces }
  const sentence = facts.lines === 1 ? phrase('PORTAL_ORDER_REQUEST.SENT_ONE_LINE', base) : phrase('PORTAL_ORDER_REQUEST.SENT', { ...base, lines: facts.lines })
  return { sentence, blocks: phrase('PORTAL_ORDER_REQUEST.blocks') }
}

/** A yes that made no order: what it waits for (one quote), or how many of one customer. */
export function quoteOrderWaitsWords(facts: { readonly customer: string; readonly number: string; readonly count: number; readonly reason: 'PO_NUMBER_REQUIRED' | 'ACCOUNT_ON_HOLD' | 'NO_SALES_ORDER_SERIES' | 'NOT_MADE' | 'SEVERAL' }): RowWords {
  const { customer, number, count, reason } = facts
  return { sentence: reason === 'SEVERAL' ? phrase('QUOTE_ORDER_WAITS.SEVERAL', { customer, count }) : phrase(`QUOTE_ORDER_WAITS.${reason}`, { customer, number }), blocks: phrase('QUOTE_ORDER_WAITS.blocks') }
}

/** A return a customer asked for (`pieces`: what comes back; 0: they only tell us, and keep the goods). */
export function returnRequestWords(facts: { readonly customer: string; readonly pieces: number }): RowWords {
  const base = { customer: facts.customer }
  return { sentence: facts.pieces === 0 ? phrase('RETURN_REQUEST.TOLD', base) : phrase('RETURN_REQUEST.ASKED', { ...base, count: facts.pieces }), blocks: phrase('RETURN_REQUEST.blocks') }
}

/**
 * B-W2b-183: a customer's change or cancel request (`sizes`: the sizes a change asks; `lines`: the lines a partial cancel
 * names, 0 for the whole order).
 */
export function orderChangeRequestWords(facts: { readonly number: string; readonly customer: string; readonly kind: 'CHANGE' | 'CANCEL'; readonly sizes: number; readonly lines: number }): RowWords {
  const base = { number: facts.number, customer: facts.customer }
  const sentence =
    facts.kind === 'CANCEL'
      ? facts.lines === 0
        ? phrase('ORDER_CHANGE_REQUEST.CANCEL', base)
        : phrase('ORDER_CHANGE_REQUEST.CANCEL_LINES', { ...base, count: facts.lines })
      : facts.sizes === 0
        ? facts.lines > 0
          ? phrase('ORDER_CHANGE_REQUEST.CHANGE_LINES', { ...base, count: facts.lines }) // s2-lines-tabs
          : phrase('ORDER_CHANGE_REQUEST.CHANGE_DELIVERY', base)
        : phrase('ORDER_CHANGE_REQUEST.CHANGE', { ...base, count: facts.sizes })
  return { sentence, blocks: phrase('ORDER_CHANGE_REQUEST.blocks') }
}

// ---- B-PR-26 (production plan §5 "Home › Approvals: the one place brand requests are answered"; lead pick L26: a batch is one
// group): a customer's request of any kind, a batch of one kind as one row, a countered one that waits on us again ----------

/** The kinds a customer asks (the schema's OrderChangeRequestKind). */
export type CustomerRequestKind = 'CHANGE' | 'CANCEL' | 'RUSH' | 'HOLD' | 'RESUME' | 'SPLIT_SHIPMENT' | 'SAMPLE_ROUND' | /* B-SA-046 */ 'DESIGN'

/**
 * A customer's request waiting for us: `state` ASKED (an OPEN request), AGREED (the customer said yes to our counter-offer: we
 * accept it to carry it out) or LAPSED (our counter-offer expired, was withdrawn or its yes was put back, B-PR-40: we answer
 * it); `count` above 1 (or a batch) says the batch in one row; `needBy` a rush's need-by date.
 */
export function customerRequestWords(facts: {
  readonly number: string
  readonly customer: string
  readonly kind: CustomerRequestKind
  readonly state: 'ASKED' | 'AGREED' | 'LAPSED'
  readonly sizes: number
  readonly lines: number
  readonly count?: number | undefined
  readonly needBy?: BusinessDate | null | undefined
}): RowWords {
  const base = { number: facts.number, customer: facts.customer }
  if (facts.state === 'AGREED') return { sentence: phrase('ORDER_CHANGE_REQUEST.AGREED', base), blocks: phrase('ORDER_CHANGE_REQUEST.blocks_agreed') }
  if (facts.state === 'LAPSED') return { sentence: phrase('ORDER_CHANGE_REQUEST.LAPSED', base), blocks: phrase('ORDER_CHANGE_REQUEST.blocks_ask') }
  const blocks = phrase('ORDER_CHANGE_REQUEST.blocks_ask')
  if (facts.count !== undefined && facts.count > 1) return { sentence: phrase(`ORDER_CHANGE_REQUEST.BATCH_${facts.kind}`, { customer: facts.customer, count: facts.count }), blocks }
  if (facts.kind === 'CHANGE' || facts.kind === 'CANCEL') return orderChangeRequestWords({ number: facts.number, customer: facts.customer, kind: facts.kind, sizes: facts.sizes, lines: facts.lines })
  if (facts.kind === 'RUSH' && facts.needBy) return { sentence: phrase('ORDER_CHANGE_REQUEST.RUSH_BY', { ...base, needByDate: facts.needBy }), blocks }
  return { sentence: phrase(`ORDER_CHANGE_REQUEST.${facts.kind}`, base), blocks }
}
// ---- end B-PR-26

/** B-W2b-F13b: a delivery address a customer added in the portal, waiting for our check (`address`: street and city). */
export function deliveryAddressWords(facts: { readonly customer: string; readonly address: string }): RowWords {
  return { sentence: phrase('DELIVERY_ADDRESS.WAITING', { customer: facts.customer, address: facts.address }), blocks: phrase('DELIVERY_ADDRESS.blocks') }
}

/** A customer late with one invoice or several, by the oldest: no amount in it. */
export const customerLateWords = (facts: { readonly customer: string; readonly number: string; readonly days: number; readonly count: number }): RowWords => ({
  sentence: facts.count === 1 ? phrase('CUSTOMER_LATE.ONE', { customer: facts.customer, number: facts.number, days: facts.days }) : phrase('CUSTOMER_LATE.MANY', { customer: facts.customer, count: facts.count, days: facts.days }),
  blocks: phrase('CUSTOMER_LATE.blocks'),
})

/** A supplier's invoice that waits for the reader's yes; `first`: who said the first of two yeses. */
export const supplierInvoiceYesWords = (facts: { readonly number: string; readonly supplier: string; readonly first: string | null }): RowWords => ({
  sentence: facts.first ? phrase('SUPPLIER_INVOICE_YES.SECOND', { number: facts.number, supplier: facts.supplier, first: facts.first }) : phrase('SUPPLIER_INVOICE_YES.WAITING', { number: facts.number, supplier: facts.supplier }),
  blocks: phrase('SUPPLIER_INVOICE_YES.blocks'),
})

/** A paper that checked pieces wait for: the product, which paper, and the baskets that lie still. */
export function paperMissingWords(facts: { readonly papers: 'DECLARATION' | 'USER_INFORMATION' | 'BOTH' | 'CERTIFICATE' | 'CERTIFICATE_CHECK'; /** The certificate that a change waits at. */ readonly certificate?: string | undefined; readonly style: string; readonly baskets: string; /** A packed box waits too: it is said first, a driver comes for it. */ readonly box?: { readonly number: string; readonly customer: string; readonly pieces: number } | null; readonly moreBoxes?: number }): RowWords {
  const { box, moreBoxes = 0, papers, style } = facts
  if (papers === 'CERTIFICATE_CHECK') return { sentence: phrase('PAPER_MISSING.CERTIFICATE_CHECK', { style, number: facts.certificate ?? '' }), blocks: facts.baskets === '' ? phrase('PAPER_MISSING.CERTIFICATE_CHECK.blocks') : phrase('PAPER_MISSING.blocks', { baskets: facts.baskets }) }
  if (!box || papers === 'CERTIFICATE') return { sentence: phrase(`PAPER_MISSING.${papers}`, { style }), blocks: facts.baskets === '' ? phrase('PAPER_MISSING.CERTIFICATE_CHECK.blocks') : phrase('PAPER_MISSING.blocks', { baskets: facts.baskets }) }
  return {
    sentence: phrase(`PAPER_MISSING.box.${papers}`, { number: box.number, customer: box.customer, style }),
    blocks: moreBoxes === 0 ? phrase('PAPER_MISSING.box.pieces', { pieces: box.pieces }) : phrase('PAPER_MISSING.box.more', { pieces: box.pieces, more: moreBoxes }),
  }
}

/** What a factory designer handed over for a customer and waits for the office (`what`: words, a finished design, the wish to write). */
export function designerWaitsWords(facts: { readonly what: 'MESSAGE' | 'DESIGN' | 'ASK'; readonly name: string; readonly customer: string; readonly number: string }): RowWords {
  const { what, ...base } = facts
  return { sentence: phrase(what === 'MESSAGE' ? 'DESIGNER_WAITS.MESSAGE' : what === 'DESIGN' ? 'DESIGNER_WAITS.DESIGN' : 'DESIGNER_WAITS.ASK', base), blocks: phrase('DESIGNER_WAITS.blocks') }
}

/** The most of a worker's own words a row says. */
const SAID_MAX = 60

/** A worker's question to the designer: its first words (`said`: typed; else what its button says), on which order, about which basket. */
export function floorAskWords(facts: { readonly code: FloorAskCode; readonly said: string | null; readonly number: string; readonly about: string }): RowWords {
  const { number, about } = facts
  const said = facts.said?.replace(/\s+/g, ' ').trim() ?? ''
  const base = { number, about }
  return { sentence: said === '' ? phrase(`FLOOR_ASK.${facts.code}`, base) : phrase('FLOOR_ASK.SAID', { ...base, said: said.length > SAID_MAX ? `${said.slice(0, SAID_MAX - 1).trimEnd()}…` : said }), blocks: phrase('FLOOR_ASK.blocks') }
}

/** An accident to read, or to say how serious it is: where and when, never who, never what was written. */
export function accidentWords(facts: { readonly seen: boolean; readonly place: string; readonly happenedAt: string }): RowWords {
  const { seen, ...base } = facts
  return { sentence: phrase(seen ? 'ACCIDENT_REPORTED.NOT_JUDGED' : 'ACCIDENT_REPORTED.NEW', base), blocks: phrase('ACCIDENT_REPORTED.blocks') }
}

/** The report to INAIL and the hours that are left (`minutesLeft`, negative: late): the accident's number, never the person or the kind of report. */
export function inailDeadlineWords(facts: { readonly number: string; readonly dueAt: string; readonly minutesLeft: number; /** Nobody wrote the report of a fatal accident yet: its hours run all the same. */ readonly fatal?: boolean }): RowWords {
  const { minutesLeft, fatal = false, ...base } = facts
  const hours = Math.floor(minutesLeft / 60)
  const sentence =
    minutesLeft < 0
      ? phrase(fatal ? 'INAIL_DEADLINE.FATAL_LATE' : 'INAIL_DEADLINE.LATE', base)
      : hours < 1
        ? phrase(fatal ? 'INAIL_DEADLINE.FATAL_LAST_HOUR' : 'INAIL_DEADLINE.LAST_HOUR', base)
        : phrase(fatal ? 'INAIL_DEADLINE.FATAL' : 'INAIL_DEADLINE.DUE', { ...base, count: hours })
  return { sentence, blocks: phrase('INAIL_DEADLINE.blocks') }
}

/** What is missing before the hours of a report to INAIL can run (the days of absence, who was hurt, the medical certificate), or after a fatal accident's. */
export type InailMissing = 'NO_DAYS' | 'NOBODY' | 'CERTIFICATE' | 'CERTIFICATE_AND_DAYS' | 'NORMAL' | 'NOT_NAMED'
export function inailMissingWords(missing: InailMissing, number: string): RowWords {
  return { sentence: phrase(`INAIL_DEADLINE.${missing}`, { number }), blocks: phrase(missing === 'CERTIFICATE' || missing === 'NORMAL' || missing === 'NOT_NAMED' ? `INAIL_DEADLINE.${missing}.blocks` : 'INAIL_DEADLINE.NO_DAYS.blocks') }
}

/** A closed call for a hurt person that has no report: where and when, never who. */
export function hurtReportWords(facts: { readonly place: string; readonly calledAt: string; /** Somebody said that it was a mistake. */ readonly mistake: boolean }): RowWords {
  const { mistake, ...said } = facts
  return mistake ? { sentence: phrase('HURT_REPORT.CALLED_OFF', said), blocks: phrase('HURT_REPORT.calledOff.blocks') } : { sentence: phrase('HURT_REPORT.WAITS', said), blocks: phrase('HURT_REPORT.blocks') }
}

/** Somebody who left and can still sign in to the office. */
/** An Owner no mail reaches (BLOCKED, CAME_BACK), or whom the news of the bank account did not reach (NEWS). */
export const ownerUnreachedWords = (facts: { readonly state: 'NEWS' | 'BLOCKED' | 'CAME_BACK'; readonly name: string; readonly address: string; readonly company: string }): RowWords =>
  facts.state === 'NEWS'
    ? { sentence: phrase('OWNER_UNREACHED.NEWS', { company: facts.company, name: facts.name }), blocks: phrase('OWNER_UNREACHED.NEWS.blocks') }
    : { sentence: phrase(`OWNER_UNREACHED.${facts.state}`, { name: facts.name, address: facts.address }), blocks: phrase('OWNER_UNREACHED.blocks') }

export function leftSignInWords(facts: { readonly name: string; readonly day: string }): RowWords {
  return { sentence: phrase('LEFT_SIGN_IN_OPEN.OPEN', { ...facts }), blocks: phrase('LEFT_SIGN_IN_OPEN.blocks') }
}

/** Yeses one person said alone: who, and in which company. */
export function saidAloneWords(facts: { readonly name: string; readonly company: string }): RowWords {
  return { sentence: phrase('SAID_ALONE.OPEN', { ...facts }), blocks: phrase('SAID_ALONE.blocks') }
}

/** Products about which nobody said yet if they protect their rider; `company`: its name, where the reader has a row for more than one. */
export const productProtectionWords = ({ count, company }: { readonly count: number; readonly company?: string | null }): RowWords => ({
  sentence: company ? phrase('PRODUCT_PROTECTION.OF_COMPANY', { count, company }) : phrase('PRODUCT_PROTECTION.OPEN', { count }),
  blocks: phrase('PRODUCT_PROTECTION.blocks'),
})

/** Products somebody said "it does not protect" about without a reason, though they can. */
export const productSaidNoWords = ({ count, company }: { readonly count: number; readonly company?: string | null }): RowWords => ({
  sentence: company ? phrase('PRODUCT_PROTECTION.SAID_NO_OF_COMPANY', { count, company }) : phrase('PRODUCT_PROTECTION.SAID_NO', { count }),
  blocks: phrase('PRODUCT_PROTECTION.SAID_NO.blocks'),
})

/** Supplier invoices of a company that need work before anybody can say yes, and how many of them are past their day of payment. */
export function supplierInvoicesWords(facts: { readonly company: string; readonly count: number; readonly late: number }): RowWords {
  return { sentence: phrase('SUPPLIER_INVOICES.OPEN', { count: facts.count, company: facts.company }), blocks: facts.late > 0 ? phrase('SUPPLIER_INVOICES.blocks', { count: facts.late }) : null }
}

/** Bills from abroad that need our own Italian document, and the one whose day comes first. */
export const selfInvoiceDueWords = (facts: { readonly count: number; readonly number: string; readonly supplier: string; readonly day: string; readonly late: boolean }): RowWords => ({
  sentence: phrase(facts.late ? 'SELF_INVOICE_DUE.LATE' : 'SELF_INVOICE_DUE.OPEN', { count: facts.count, number: facts.number, supplier: facts.supplier, dueDate: facts.day }),
  blocks: phrase('SELF_INVOICE_DUE.blocks'),
})

/** A broken machine nobody goes to yet: `machine` its number, or the bench of a call that names no machine yet. */
export function machineBrokenWords(facts: { readonly state: 'NOT_SAFE' | 'REPORTED' | 'CALLED'; readonly machine: string; readonly wrong: string }): RowWords {
  return { sentence: phrase(`MACHINE_BROKEN.${facts.state}`, { machine: facts.machine, wrong: facts.wrong.replace(/[.\s]+$/, '') }), blocks: phrase('MACHINE_BROKEN.blocks') }
}

/** The factory's own mailbox lets no mail out: its service refuses the password or does not answer, or the day's mails are used up. */
export const mailStoppedWords = (facts: { readonly state: 'SIGN_IN' | 'NO_ANSWER' | 'LIMIT'; readonly address: string }): RowWords => ({
  sentence: phrase(facts.state === 'SIGN_IN' ? 'MAIL_STOPPED.SIGN_IN' : facts.state === 'NO_ANSWER' ? 'MAIL_STOPPED.NO_ANSWER' : 'MAIL_STOPPED.LIMIT', { address: facts.address }),
  blocks: phrase(facts.state === 'SIGN_IN' ? 'MAIL_STOPPED.SIGN_IN.blocks' : facts.state === 'NO_ANSWER' ? 'MAIL_STOPPED.NO_ANSWER.blocks' : 'MAIL_STOPPED.LIMIT.blocks'),
})

/** Returned goods that arrived and that nobody looked at yet; `number`: the customer's own ("#4"). */
export const returnToInspectWords = (facts: { readonly number: string; readonly customer: string; readonly count: number }): RowWords => ({ sentence: phrase('RETURN_TO_INSPECT.HERE', facts), blocks: phrase('RETURN_TO_INSPECT.blocks') })

/** Finished garments of one size on a hold place; `returns`: the returns that may have brought them, null when none did (or the reader sees no returns); `sure`: it is they; `more`: others may have, too. */
export function garmentOnHoldWords(facts: { readonly garment: string; readonly count: number; readonly place: string; readonly returns: string | null; readonly sure: boolean; readonly more: boolean }): RowWords {
  const { returns, sure, more, ...base } = facts
  return { sentence: returns ? phrase(sure ? 'GARMENT_ON_HOLD.RETURNED' : more ? 'GARMENT_ON_HOLD.MAYBE_MORE' : 'GARMENT_ON_HOLD.MAYBE', { ...base, returns }) : phrase('GARMENT_ON_HOLD.WAITS', base), blocks: phrase('GARMENT_ON_HOLD.blocks') }
}
/** The next act of ours on a return whose goods are here; `number`: the customer's own ("#4"), `count`: the pieces it is about. */
export const returnTurnWords = (turn: 'DECIDE' | 'REPLACE' | 'REPAIR' | 'NOTE', facts: { readonly number: string; readonly customer: string; readonly count: number }): RowWords => ({ sentence: phrase(`RETURN_TURN.${turn}`, facts), blocks: phrase('RETURN_TURN.blocks') })

/** A packed shipment that leaves with a delivery note and has none. */
export const noteMissingWords = (facts: { readonly number: string; readonly customer: string }): RowWords => ({ sentence: phrase('NOTE_MISSING.PACKED', facts), blocks: phrase('NOTE_MISSING.blocks') })

/** The next act of ours on a repair. */
export const repairTurnWords = (turn: Exclude<RepairTurn, 'CHECK'>, facts: { readonly number: string; readonly garment: string; readonly customer: string }): RowWords => ({ sentence: phrase(`REPAIR_TURN.${turn}`, facts), blocks: phrase('REPAIR_TURN.blocks') })

/** Goods that came, have every yes and could not be posted (inventory/receipts/released). */
export const receiptStoppedWords = (stop: ReceiptStop, facts: { readonly number: string; readonly supplier: string }): RowWords => ({ sentence: phrase(`RECEIPT_STOPPED.${stop}`, facts), blocks: phrase('RECEIPT_STOPPED.blocks') })

/** Finished garments whose order has its final inspection still to come (`open`: it was started). */
export function finalInspectionWords(facts: { readonly number: string; readonly style: string; readonly count: number; readonly open: boolean }): RowWords {
  const { open, ...base } = facts
  return { sentence: phrase(open ? 'FINAL_INSPECTION.OPEN' : 'FINAL_INSPECTION.NOT_STARTED', base), blocks: phrase('FINAL_INSPECTION.blocks') }
}

/** A repaired protective garment without a safety check made since the repair (`again`: it had one before it was repaired once more). */
export function repairToCheckWords(facts: { readonly number: string; readonly garment: string; readonly customer: string; readonly again: boolean }): RowWords {
  const { again, ...base } = facts
  return { sentence: phrase(again ? 'REPAIR_TO_CHECK.AGAIN' : 'REPAIR_TO_CHECK.WAITS', base), blocks: phrase('REPAIR_TO_CHECK.blocks') }
}

/** B-SA-044: a work-order change that waits for who may apply it (`number` null: a new work order is to be made). */
export function workOrderChangeWords(facts: { readonly kind: 'LOWER_TO_ORDER' | 'MAKE_MORE'; readonly number: string | null; readonly order: string; readonly cells: string; readonly extra: string | null }): RowWords {
  const base = { order: facts.order, cells: facts.cells }
  const sentence =
    facts.kind === 'MAKE_MORE'
      ? facts.number === null
        ? phrase('WORK_ORDER_CHANGE.MAKE_MORE_NEW', base)
        : phrase('WORK_ORDER_CHANGE.MAKE_MORE', { ...base, number: facts.number })
      : facts.extra
        ? phrase('WORK_ORDER_CHANGE.LOWER_EXTRA', { ...base, number: facts.number ?? '', extra: facts.extra })
        : phrase('WORK_ORDER_CHANGE.LOWER', { ...base, number: facts.number ?? '' })
  return { sentence, blocks: phrase('WORK_ORDER_CHANGE.blocks') }
}

/** B-W2b-307 (AW2:01): a change order that waits for the viewer's approval. */
export function changeOrderWords(facts: { readonly number: string; readonly style: string; readonly title: string }): RowWords {
  return { sentence: phrase('CHANGE_ORDER.SUBMITTED', { number: facts.number, style: facts.style, title: facts.title }), blocks: phrase('CHANGE_ORDER.blocks') }
}

/** B-W2b-307 (AW2:02): an SMV change waiting for a second person (`minutes`: the proposed SMV as a decimal text). */
export function smvChangeWords(facts: { readonly code: string; readonly minutes: string; readonly effectiveDate: BusinessDate }): RowWords {
  return { sentence: phrase('SMV_CHANGE.PROPOSED', { code: facts.code, minutes: facts.minutes, effectiveDate: facts.effectiveDate }), blocks: phrase('SMV_CHANGE.blocks') }
}

/** B-W2b-307 (AW2:03): an inspection plan version submitted for approval. */
export function planVersionWords(facts: { readonly code: string; readonly number: number }): RowWords {
  return { sentence: phrase('PLAN_VERSION.SUBMITTED', { code: facts.code, number: String(facts.number) }), blocks: phrase('PLAN_VERSION.blocks') }
}

/** B-W2b-307: a request of the approval engine waiting for the viewer's yes (`summary`: the request's line, no money). */
export function approvalTaskWords(facts: { readonly kind: string; readonly summary: string }): RowWords {
  return { sentence: phrase('APPROVAL_TASK.PENDING', { taskKind: [facts.kind], summary: facts.summary.replace(/[.\s]+$/, '') }), blocks: phrase('APPROVAL_TASK.blocks') }
}

/** Its record changed since it was asked: for who may decide it, who must ask again; for who asked (`asker` null), the same to do. */
export function yesChangedWords(facts: { readonly summary: string; readonly asker: string | null }): RowWords {
  const summary = facts.summary.replace(/[.\s]+$/, '')
  return facts.asker === null ? { sentence: phrase('YES_AGAIN.CHANGED', { summary }), blocks: phrase('YES_AGAIN.blocks') } : { sentence: phrase('APPROVAL_TASK.CHANGED', { summary, asker: facts.asker }), blocks: phrase('YES_AGAIN.blocks') }
}

/** The same for who may send it too, when who asked is gone or did nothing for a day. */
export function yesLeftAloneWords(facts: { readonly summary: string; readonly asker: string }): RowWords {
  return { sentence: phrase('YES_AGAIN.LEFT_ALONE', { summary: facts.summary.replace(/[.\s]+$/, ''), asker: facts.asker }), blocks: phrase('YES_AGAIN.blocks') }
}

/** B-W2b-385 (NT1:02): an inquiry waiting for us over a working day, the assignee's or nobody's yet. */
/** B-W2b-386: a shipment at risk of missing its promise (LATE, HELD, MISSED_CUT_OFF or AT_RISK). */
export function shipmentAtRiskWords(facts: { readonly risk: 'LATE' | 'HELD' | 'MISSED_CUT_OFF' | 'AT_RISK'; readonly number: string; readonly customer: string; readonly shipBy: BusinessDate }): RowWords {
  return { sentence: phrase(`SHIPMENT_AT_RISK.${facts.risk}`, { number: facts.number, customer: facts.customer, shipByDate: facts.shipBy }), blocks: phrase('SHIPMENT_AT_RISK.blocks') }
}

/** Somebody outside wrote on its own page (`number` null), or on one of our orders to it. */
export const outsideAsksWords = (facts: { readonly name: string; readonly number: string | null }): RowWords =>
  ({ sentence: facts.number === null ? phrase('OUTSIDE_ASKS.OWN', { name: facts.name }) : phrase('OUTSIDE_ASKS.RECORD', { name: facts.name, number: facts.number }), blocks: null })

export function inquiryWaitingWords(facts: { readonly number: string; readonly from: string; readonly assigned: boolean }): RowWords {
  return { sentence: phrase(facts.assigned ? 'INQUIRY_WAITING.ASSIGNED' : 'INQUIRY_WAITING.NEW', { number: facts.number, from: facts.from }), blocks: phrase('INQUIRY_WAITING.blocks') }
}
