import { taskAboutOf, type PartnerTaskKind } from '../../portal/tasks/kinds'
import type { BusinessDate } from '../../core/time'
import { stepStateOf } from '../portal-orders/money'
import type { Words } from '../portal-orders/status'

/**
 * N14 (owner round 2026-12-17, Session 3 PR 2; the Owner's words: "the tasks and the changes for the customer are sort of hidden … make
 * sure it all works perfectly"): THE one rule of what waits on an order, and for whom. Pure: the API reads the facts once for a page
 * (api sales/orders/waits.ts orderWaitsOf); both lists, both order pages, portal Home and the Changes tab count from here.
 *
 *   ONE fact = ONE row. Each fact has the side whose turn it is. "For you" is the reader's own side, "on the other side" the rest: so
 *   the two sides always agree, and a count is always the number of rows its window shows (waitCountsOf counts waitRowsOf's rows).
 *
 *   the customer's turn   OFFER (our offer that answers their sent order: yes or no) · FIRST_PIECE (one piece is made first: their word, before
 *                         the rest is made; one row an order) · DESIGN (artwork, proof) · SAMPLE (a sample, colour, leather, fabric or trim) · ACCEPT (the changed order) ·
 *                         REPROMISE (a new promise date) · COUNTER (our counter-offer) · FILE (a document we asked for) · TASK (another
 *                         hand task) · QUESTION (a worker's question passed to them) · FILE_CHECK (our file for their ask) · LABEL (the shipping label) · PRICE (our price for this
 *                         order) · DEPOSIT · REST
 *   the factory's turn    CHANGE_REQUEST (a change asked) · NEW_LINES (new lines asked after Confirm: one row an order, with how many) · COUNTER_AGREED (they agreed to our counter-offer, or it lapsed: carry it
 *                         out or answer again) · CUSTOMER_FILE (a file they asked for) · PAYMENT_NOTICE ("I paid") · PROBLEM (their
 *                         problem on a batch) · PRICE_MISSING (a line of the order has no price yet) · PRICE_TOO_HIGH (the customer's
 *                         "too high") · REVISION_REFUSED · REPROMISE_REFUSED · FLOOR_ASK (a worker's
 *                         question to the designer that this reader answers or gives to one; the office's only)
 *
 *   money      DEPOSIT, REST, PAYMENT_NOTICE, ACCEPT and REVISION_REFUSED (and a COUNTER with a fee) exist only for a reader who sees the
 *              order's prices; the designer never reads one. A row never carries an amount. The changed order (ACCEPT, and the
 *              customer's "no" to it, REVISION_REFUSED) is money in the portal only: there it is answered with its prices. In the office
 *              every reader of the order counts it (Sales, who sees no price, makes the change and asks for the yes).
 *   end        a closed or cancelled order waits for nobody; a payment still open on one that was delivered waits.
 */

export const CUSTOMER_TURN_KINDS = ['OFFER', 'FIRST_PIECE', 'DESIGN', 'SAMPLE', 'ACCEPT', 'REPROMISE', 'COUNTER', 'FILE', 'TASK', 'QUESTION', 'FILE_CHECK', 'LABEL', 'PRICE', 'DEPOSIT', 'REST'] as const
export const FACTORY_TURN_KINDS = ['CHANGE_REQUEST', 'NEW_LINES', 'COUNTER_AGREED', 'CUSTOMER_FILE', 'PAYMENT_NOTICE', 'PROBLEM', 'PRICE_MISSING', 'PRICE_TOO_HIGH', 'REVISION_REFUSED', 'REPROMISE_REFUSED', 'FLOOR_ASK'] as const
/** The office's own: a customer is never told of one, whatever is read. */
export const OFFICE_ONLY_WAIT_KINDS: readonly string[] = ['FLOOR_ASK']
/** Every kind, in the order the window lists them. */
export const ORDER_WAIT_KINDS = [...CUSTOMER_TURN_KINDS, ...FACTORY_TURN_KINDS] as const
export type OrderWaitKind = (typeof ORDER_WAIT_KINDS)[number]

/** Asks about money: only for a reader who sees the order's prices (never the designer). */
export const MONEY_WAIT_KINDS = ['OFFER', 'ACCEPT', 'PRICE', 'PRICE_MISSING', 'PRICE_TOO_HIGH', 'DEPOSIT', 'REST', 'PAYMENT_NOTICE', 'REVISION_REFUSED'] as const satisfies readonly OrderWaitKind[]
/**
 * Owner round 2026-12-17, end check (th9 step 13; the walk's fault C): the changed order and the customer's "no" to it are money in the
 * PORTAL only — answering it shows its prices (approvals-out kinds.ts REVISED_ORDER `price: true`), so a buyer without prices is never
 * told it is their turn. In the office the row carries no amount and the change is Sales' own (Sales sees no price, Owner O1): every
 * reader of the order counts it, so the order's number is never 0 while it waits for the customer's yes.
 */
export const PORTAL_ONLY_MONEY_KINDS = ['OFFER', 'ACCEPT', 'REVISION_REFUSED', 'PRICE', 'PRICE_MISSING', 'PRICE_TOO_HIGH'] as const satisfies readonly (typeof MONEY_WAIT_KINDS)[number][]
export const isMoneyWait = (kind: OrderWaitKind, side: WaitSide): boolean =>
  (MONEY_WAIT_KINDS as readonly string[]).includes(kind) && !(side === 'OFFICE' && (PORTAL_ONLY_MONEY_KINDS as readonly string[]).includes(kind))

/**
 * Owner round 2026-12-17, end check (walk T4): a payment request is asked of the customer only while its step is due now, as the Money
 * tab reads it (portal-orders/money stepStateOf: DUE, LATE or PART_PAID). A day still ahead (LATER) waits for nobody yet, and neither
 * does a request paid in full.
 */
export function paymentAskedNow(request: { readonly amount: number; readonly paid: number; readonly due: BusinessDate }, today: BusinessDate): boolean {
  const state = stepStateOf({ amount: request.amount, paid: request.paid, due: request.due, settled: false, dueWithoutDay: true }, today)
  return state === 'DUE' || state === 'LATE' || state === 'PART_PAID'
}

/**
 * Owner round 2026-12-17, end check (walk T10): the customer's "I paid" makes its step the factory's turn ("The factory checks your
 * payment") while the notice is OPEN, and still once it is RECORDED while the payment request it names is OPEN: recording the notice
 * books no payment (api sales/orders/notices.ts), the office records the payment itself. DISMISSED (the office did not find it) gives
 * the turn back to the customer; a RECORDED notice that names no step, or whose request is closed, waits for nobody.
 */
export function noticeWaits(notice: { readonly state: string; readonly namesStep: boolean; readonly requestOpen: boolean }): boolean {
  if (notice.state === 'OPEN') return true
  return notice.state === 'RECORDED' && notice.namesStep && notice.requestOpen
}

export type WaitSide = 'OFFICE' | 'PORTAL'

/** What a row opens: the record of that id (MESSAGE: one message of the order's chat; LINES: the order's own lines, its id). */
export const WAIT_DOORS = ['APPROVAL', 'CHANGE_REQUEST', 'LINES', 'TASK', 'MESSAGE', 'FILE_ASK', 'SHIPMENT', 'PAYMENT', 'PAYMENT_NOTICE', 'PROBLEM', 'ACCEPTANCE', 'PROMISE', 'PRICE', 'FLOOR_ASK', 'QUOTE', 'FIRST_PIECE'] as const
export type WaitDoorTo = (typeof WAIT_DOORS)[number]
export interface WaitDoor {
  readonly to: WaitDoorTo
  readonly id: string
}

/** One thing that waits, as the facts say it. */
export interface WaitFact {
  readonly kind: OrderWaitKind
  readonly since: Date
  /** The day it is wanted by; null: none. */
  readonly due?: Date | null
  readonly door: WaitDoor
  /** The customer's own words for a file it asked for (FILE_CHECK, CUSTOMER_FILE); how many lines it asked for (NEW_LINES); the customer's number of the offer (OFFER); the basket (FLOOR_ASK). */
  readonly what?: string | null
}

export interface WaitRow {
  readonly kind: OrderWaitKind
  readonly label: Words
  readonly since: Date
  readonly late: boolean
  readonly door: WaitDoor
}
export interface OrderWaits {
  readonly forYou: readonly WaitRow[]
  readonly onOther: readonly WaitRow[]
}
export interface OrderWaitCounts {
  readonly forYou: number
  readonly onOther: number
}
export const NO_WAITS: OrderWaits = Object.freeze({ forYou: [], onOther: [] })

const CUSTOMER_TURN: ReadonlySet<string> = new Set(CUSTOMER_TURN_KINDS)
/** Whose turn a kind is. */
export const turnOf = (kind: OrderWaitKind): 'CUSTOMER' | 'FACTORY' => (CUSTOMER_TURN.has(kind) ? 'CUSTOMER' : 'FACTORY')

/** Each thing in the reader's own words (the office: IT "tu"; the customer: IT "voi"). */
export const WAIT_WORDS: Readonly<Record<WaitSide, Readonly<Record<OrderWaitKind, Words>>>> = Object.freeze({
  OFFICE: {
    OFFER: { it: 'Il cliente risponde alla nostra offerta', en: 'The customer answers our quote' },
    FIRST_PIECE: { it: 'Il cliente dice sì al primo capo, o che cosa cambiare', en: 'The customer says yes to the first piece, or what to change' },
    DESIGN: { it: 'Il cliente approva la grafica', en: 'The customer approves the design' },
    SAMPLE: { it: 'Il cliente approva il campione', en: 'The customer approves the sample' },
    ACCEPT: { it: "Il cliente accetta l'ordine modificato", en: 'The customer accepts the changed order' },
    REPROMISE: { it: 'Il cliente risponde alla nuova data', en: 'The customer answers the new date' },
    COUNTER: { it: 'Il cliente risponde alla nostra controproposta', en: 'The customer answers our counter-offer' },
    FILE: { it: 'Il cliente invia un file', en: 'The customer sends a file' },
    TASK: { it: "Il cliente fa un'attività chiesta da noi", en: 'The customer does a task we asked for' },
    QUESTION: { it: 'Il cliente risponde a una domanda della produzione', en: 'The customer answers a question from the floor' },
    FILE_CHECK: { it: 'Il cliente controlla il nostro file', en: 'The customer checks our file' },
    LABEL: { it: "Il cliente invia l'etichetta di spedizione", en: 'The customer sends the shipping label' },
    PRICE: { it: 'Il cliente risponde al nostro prezzo', en: 'The customer answers our price' },
    DEPOSIT: { it: "Il cliente paga l'acconto", en: 'The customer pays the deposit' },
    REST: { it: 'Il cliente paga il saldo', en: 'The customer pays the rest' },
    CHANGE_REQUEST: { it: 'Rispondi alla modifica chiesta dal cliente', en: 'Answer the change the customer asked for' },
    NEW_LINES: { it: 'Rispondi alle nuove righe chieste dal cliente', en: 'Answer the new lines the customer asked for' },
    COUNTER_AGREED: { it: 'Il cliente ha risposto alla controproposta: concludi la modifica', en: 'The customer answered the counter-offer: finish the change' },
    CUSTOMER_FILE: { it: 'Invia il file chiesto dal cliente', en: 'Send the file the customer asked for' },
    PAYMENT_NOTICE: { it: 'Il cliente dice di aver pagato: controlla', en: 'The customer says it paid: check it' },
    PROBLEM: { it: 'Rispondi al problema segnalato dal cliente', en: 'Answer the problem the customer reported' },
    PRICE_MISSING: { it: 'Manca il prezzo di questo ordine', en: 'This order has no price yet' },
    PRICE_TOO_HIGH: { it: 'Il cliente trova il prezzo troppo alto', en: 'The customer finds the price too high' },
    REVISION_REFUSED: { it: "Il cliente non ha accettato l'ordine modificato", en: 'The customer did not accept the changed order' },
    REPROMISE_REFUSED: { it: 'Il cliente non ha accettato la nuova data', en: 'The customer did not accept the new date' },
    FLOOR_ASK: { it: 'Rispondi alla domanda della produzione', en: 'Answer the question of the floor' },
  },
  PORTAL: {
    OFFER: { it: 'Dite sì o no all’offerta', en: 'Say yes or no to the quote' },
    FIRST_PIECE: { it: 'Dite sì al primo capo, o che cosa cambiare', en: 'Say yes to the first piece, or what to change' },
    DESIGN: { it: 'Approvate il disegno', en: 'Approve the design' },
    SAMPLE: { it: 'Approvate il campione', en: 'Approve the sample' },
    ACCEPT: { it: "Accettate l'ordine modificato", en: 'Accept the changed order' },
    REPROMISE: { it: 'Rispondete alla nuova data', en: 'Answer the new date' },
    COUNTER: { it: 'Rispondete alla controproposta della fabbrica', en: "Answer the factory's counter-offer" },
    FILE: { it: 'Inviate il file chiesto dalla fabbrica', en: 'Send the file the factory asked for' },
    TASK: { it: "Fate l'attività chiesta dalla fabbrica", en: 'Do the task the factory asked for' },
    QUESTION: { it: 'Rispondete alla domanda della fabbrica', en: "Answer the factory's question" },
    FILE_CHECK: { it: 'Controllate il file della fabbrica', en: "Check the factory's file" },
    LABEL: { it: "Inviate l'etichetta di spedizione", en: 'Send the shipping label' },
    PRICE: { it: 'Rispondete al prezzo della fabbrica', en: "Answer the factory's price" },
    DEPOSIT: { it: "Pagate l'acconto", en: 'Pay the deposit' },
    REST: { it: 'Pagate il saldo', en: 'Pay the rest' },
    CHANGE_REQUEST: { it: 'La fabbrica risponde alla vostra modifica', en: 'The factory answers your change' },
    NEW_LINES: { it: 'La fabbrica risponde alle nuove righe che avete chiesto', en: 'The factory answers the new lines you asked for' },
    COUNTER_AGREED: { it: 'La fabbrica conclude la modifica', en: 'The factory finishes the change' },
    CUSTOMER_FILE: { it: 'La fabbrica invia il file che avete chiesto', en: 'The factory sends the file you asked for' },
    PAYMENT_NOTICE: { it: 'La fabbrica controlla il vostro pagamento', en: 'The factory checks your payment' },
    PROBLEM: { it: 'La fabbrica risponde al vostro problema', en: 'The factory answers your problem' },
    PRICE_MISSING: { it: 'La fabbrica indica il prezzo', en: 'The factory sets the price' },
    PRICE_TOO_HIGH: { it: 'La fabbrica rivede il prezzo', en: 'The factory looks at the price again' },
    REVISION_REFUSED: { it: "La fabbrica rivede l'ordine che non avete accettato", en: 'The factory looks again at the order you did not accept' },
    REPROMISE_REFUSED: { it: 'La fabbrica rivede la data che non avete accettato', en: 'The factory looks again at the date you did not accept' },
    FLOOR_ASK: { it: 'La fabbrica lavora al vostro ordine', en: 'The factory works on your order' }, // never shown: OFFICE_ONLY_WAIT_KINDS
  },
})

/**
 * What a task of the customer's list (PartnerTask) is in this window, so each ask counts ONCE. Its source says it (portal/tasks TASK_ABOUT,
 * N14 items 3 and 13): a question from the floor opens the chat at its own message (`FloorAsk:<call>:<message>`); a deposit or a rest asked
 * for is null here, because its payment request is read itself (DEPOSIT, REST). A hand task: a document is FILE, the rest TASK.
 */
export function taskWaitOf(task: { readonly id: string; readonly kind: PartnerTaskKind; readonly sourceKey: string | null }): Pick<WaitFact, 'kind' | 'door'> | null {
  const source = taskAboutOf(task.sourceKey)?.key
  if (source === 'DepositRequest' || source === 'RestRequest') return null
  const messageId = source === 'FloorAsk' ? task.sourceKey!.split(':')[2] : undefined
  if (messageId) return { kind: 'QUESTION', door: { to: 'MESSAGE', id: messageId } }
  return { kind: task.kind === 'UPLOAD_DOCUMENT' ? 'FILE' : 'TASK', door: { to: 'TASK', id: task.id } }
}

const labelOf = (side: WaitSide, fact: WaitFact): Words => {
  const words = WAIT_WORDS[side][fact.kind]
  const what = fact.what?.trim()
  if (what && fact.kind === 'OFFER') return { it: `Dite sì o no all’offerta ${what}`, en: `Say yes or no to quote ${what}` } // the portal's: the office names none
  return what ? { it: `${words.it}: ${what}`, en: `${words.en}: ${what}` } : words
}

const PLACE = new Map<string, number>(ORDER_WAIT_KINDS.map((kind, index) => [kind, index]))

/** One order's window: its facts (each once) split by whose turn it is, the late ones first, then in the kinds' order, the oldest first. */
export function waitRowsOf(side: WaitSide, facts: readonly WaitFact[], now: Date): OrderWaits {
  const seen = new Set<string>()
  const rows = facts
    .filter((fact) => {
      if (side === 'PORTAL' && OFFICE_ONLY_WAIT_KINDS.includes(fact.kind)) return false
      const key = `${fact.kind}:${fact.door.id}`
      return seen.has(key) ? false : (seen.add(key), true)
    })
    .map((fact): WaitRow => ({ kind: fact.kind, label: labelOf(side, fact), since: fact.since, late: fact.due != null && fact.due < now, door: fact.door }))
    .sort((a, b) => Number(b.late) - Number(a.late) || PLACE.get(a.kind)! - PLACE.get(b.kind)! || a.since.getTime() - b.since.getTime() || (a.door.id < b.door.id ? -1 : 1))
  const mine = side === 'OFFICE' ? 'FACTORY' : 'CUSTOMER'
  return { forYou: rows.filter((row) => turnOf(row.kind) === mine), onOther: rows.filter((row) => turnOf(row.kind) !== mine) }
}

/** N33: whom an order waits for, as the filter of the orders list asks it: `you` the reader's side (the row's "For you"), `other` the other side. */
export const ORDER_WAITS_FOR = ['you', 'other'] as const
export type OrderWaitsFor = (typeof ORDER_WAITS_FOR)[number]
/** Whether an order's window has a row for one of these sides: the filter keeps exactly the orders whose count is not 0. */
export const waitsForAny = (waits: OrderWaits, sides: readonly string[]): boolean => (sides.includes('you') && waits.forYou.length > 0) || (sides.includes('other') && waits.onOther.length > 0)

/** The count IS the rows (the list's chip, the page's button, the tab's badge). */
export const waitCountsOf = (waits: OrderWaits): OrderWaitCounts => ({ forYou: waits.forYou.length, onOther: waits.onOther.length })
