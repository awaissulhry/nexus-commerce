import type { Grain } from '../../auth/grains/grains'
import type { PartnerKind } from '../../auth/partners/kinds'
import { PORTAL_APPROVE, PORTAL_COMMENT, PORTAL_UPLOAD } from '../../auth/partners/permissions'
import type { Permission } from '../../core/permissions'
import type { PartnerEmailTopic } from '../notifications/topics'
import { PORTAL_HOME_VIEW } from './permissions'
// B-W2b-174: a PO to confirm is for the people who see the supplier's purchase orders.
import { PORTAL_CLAIM_READS } from '../../purchasing/claims/portal'
import { PORTAL_PURCHASE_ORDERS_VIEW } from '../../purchasing/portal-orders/permissions'
// B-W2b-185: paying is the customer's Finance and Admin (portal.payments.pay).
import { PORTAL_PAYMENTS_PAY } from '../../payments/online/permissions'
// owr-s3-asks: a deposit is also the Buyer's ("I paid: tell the factory").
import { PORTAL_RETURNS_REQUEST, PORTAL_RETURNS_VIEW } from '../../sales/portal-returns/permissions'
import { PORTAL_PAYMENTS_NOTIFY, PORTAL_SALES_ORDERS_VIEW } from '../../sales/portal-orders/permissions'

/**
 * The kinds of request we make of a partner (B-W2b-167, COL-043; portal-frame.prisma PartnerTaskKind; design portal.frame
 * action-needed "Kinds: confirm a PO, accept a quote, approve a sample, send measurements, upload a document, answer a
 * message, pay an invoice, confirm a kit, report progress"). ONE model for every request wherever it shows: Home's "What
 * waits for you", the rail's badges and the reminder e-mails read the same rows.
 *
 * Per kind:
 *   verb     the one verb in the row ("Confirm", "Upload", "Approve", "Pay"), Italian and English — a short action label: it keeps
 *            its usual form in the portal too ("Paga", as #1618 keeps "Riprova", "Apri")
 *   what     the sentence of the request, `{label}` the record as the partner reads it; Italian twice (#1618: the office says
 *            "tu", the portal "voi"): `it` the office's ("Paga la fattura {label}"), `voi` the partner's ("Pagate la fattura {label}")
 *   needs    who in the party it is for (there is no assignee: plan B-W2b-156 Decided): the permissions the verb takes, over
 *            the task's company and party — every main role holds portal.home.view; approving, accepting, confirming and
 *            signing take portal.approve, sending a file or measurements portal.upload, answering portal.comment
 *   grain    the money grain the verb shows (a quote's or an invoice's amount: price), or null
 *   area     the rail area whose badge counts it ("Orders, 2 to confirm"); `badge` the badge's noun
 *   topic    the e-mail topic of its notifications (COL-063)
 */

export const PARTNER_TASK_KINDS = [
  'CONFIRM_PO',
  'ACCEPT_QUOTE',
  'APPROVE',
  'SEND_MEASUREMENTS',
  'UPLOAD_DOCUMENT',
  'ANSWER_MESSAGE',
  'PAY_INVOICE',
  'CONFIRM_KIT',
  'REPORT_PROGRESS',
  'ANSWER_QUESTIONNAIRE',
  'RECONFIRM_ORDER',
  'ACCEPT_PRICE',
  'SEND_GOODS_BACK',
] as const
export type PartnerTaskKind = (typeof PARTNER_TASK_KINDS)[number]
export const isPartnerTaskKind = (value: unknown): value is PartnerTaskKind => typeof value === 'string' && (PARTNER_TASK_KINDS as readonly string[]).includes(value)

export const PARTNER_TASK_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const
export type PartnerTaskStatus = (typeof PARTNER_TASK_STATUSES)[number]

/**
 * The partner's areas (design portal.frame rail): a task's badge sits on one. B-PR-20: + `production` (the customer's Production
 * area, F-PR-10: My production), where its Home's production counts link to.
 */
export const PORTAL_AREAS = ['home', 'orders', 'quotes', 'deliveries', 'documents', 'returns', 'account', /* B-PR-20 */ 'production'] as const
export type PortalArea = (typeof PORTAL_AREAS)[number]

export type PortalLocale = 'it' | 'en'
export interface Words {
  readonly it: string
  readonly en: string
}

/**
 * Videos 2026-12-20 PR-5 (#1618, fix-voi-2's split): a request's sentence. `it` is the office's Italian ("tu": it reads what it
 * asked); `voi` the Italian the partner reads — the portal's task list and Home, its bell and its e-mails. English is one.
 */
export interface TaskWhat extends Words {
  readonly voi: string
}
/** Who reads a request's sentence (`TaskWhat`): the office ("tu"), or the partner ("voi"). */
export type TaskSide = 'OFFICE' | 'PORTAL'

export interface KindRule {
  readonly verb: Words
  readonly what: TaskWhat
  readonly needs: readonly Permission[]
  readonly grain: Grain | null
  readonly area: PortalArea
  /** The badge's noun for N tasks ("2 to confirm"). */
  readonly badge: Words
  readonly topic: PartnerEmailTopic
}

const rule = (verb: Words, what: TaskWhat, needs: readonly Permission[], area: PortalArea, badge: Words, topic: PartnerEmailTopic, grain: Grain | null = null): KindRule =>
  Object.freeze({ verb: Object.freeze(verb), what: Object.freeze(what), needs: Object.freeze<Permission[]>([PORTAL_HOME_VIEW, ...needs]), grain, area, badge: Object.freeze(badge), topic })

export const KIND_RULES: Readonly<Record<PartnerTaskKind, KindRule>> = Object.freeze({
  CONFIRM_PO: rule({ it: 'Conferma', en: 'Confirm' }, { it: "Conferma l'ordine {label}", voi: "Confermate l'ordine {label}", en: 'Confirm order {label}' }, [PORTAL_APPROVE, PORTAL_PURCHASE_ORDERS_VIEW], 'orders', { it: 'da confermare', en: 'to confirm' }, 'ORDERS'),
  // An offer of ours: the yes or no is given behind the link of its e-mail, so the verb opens the offer and promises no more.
  ACCEPT_QUOTE: rule({ it: "Apri l'offerta", en: 'Open the quote' }, { it: "Rispondi all'offerta {label}", voi: "Rispondete all'offerta {label}", en: 'Say yes or no to quote {label}' }, [PORTAL_APPROVE], 'quotes', { it: 'offerte a cui rispondere', en: 'quotes to answer' }, 'ORDERS', 'price'),
  APPROVE: rule({ it: 'Approva', en: 'Approve' }, { it: 'Approva {label}', voi: 'Approvate {label}', en: 'Approve {label}' }, [PORTAL_APPROVE], 'quotes', { it: 'da approvare', en: 'to approve' }, 'DOCUMENTS'),
  SEND_MEASUREMENTS: rule({ it: 'Invia le misure', en: 'Send measurements' }, { it: 'Invia le misure per {label}', voi: 'Inviate le misure per {label}', en: 'Send the measurements for {label}' }, [PORTAL_UPLOAD], 'orders', { it: 'misure da inviare', en: 'measurements to send' }, 'ORDERS'),
  UPLOAD_DOCUMENT: rule({ it: 'Carica', en: 'Upload' }, { it: 'Carica il documento richiesto per {label}', voi: 'Caricate il documento richiesto per {label}', en: 'Upload the document we asked for on {label}' }, [PORTAL_UPLOAD], 'documents', { it: 'richiesti', en: 'requested' }, 'DOCUMENTS'),
  ANSWER_MESSAGE: rule({ it: 'Rispondi', en: 'Answer' }, { it: 'Rispondi al nostro messaggio su {label}', voi: 'Rispondete al nostro messaggio su {label}', en: 'Answer our message on {label}' }, [PORTAL_COMMENT], 'home', { it: 'da rispondere', en: 'to answer' }, 'MESSAGES'),
  PAY_INVOICE: rule({ it: 'Paga', en: 'Pay' }, { it: 'Paga la fattura {label}', voi: 'Pagate la fattura {label}', en: 'Pay invoice {label}' }, [PORTAL_PAYMENTS_PAY], 'documents', { it: 'da pagare', en: 'to pay' }, 'INVOICES', 'price'),
  CONFIRM_KIT: rule({ it: 'Conferma il kit', en: 'Confirm the kit' }, { it: 'Conferma il kit ricevuto per {label}', voi: 'Confermate il kit ricevuto per {label}', en: 'Confirm the kit you received for {label}' }, [PORTAL_APPROVE], 'orders', { it: 'kit da confermare', en: 'kits to confirm' }, 'ORDERS'),
  REPORT_PROGRESS: rule({ it: "Comunica l'avanzamento", en: 'Report progress' }, { it: "Comunica l'avanzamento di {label}", voi: "Comunicate l'avanzamento di {label}", en: 'Report the progress of {label}' }, [PORTAL_COMMENT], 'orders', { it: 'avanzamenti da comunicare', en: 'progress to report' }, 'ORDERS'),
  ANSWER_QUESTIONNAIRE: rule({ it: 'Compila', en: 'Fill in' }, { it: 'Compila il questionario {label}', voi: 'Compilate il questionario {label}', en: 'Fill in questionnaire {label}' }, [PORTAL_COMMENT], 'documents', { it: 'questionari da compilare', en: 'questionnaires to fill in' }, 'DOCUMENTS'),
  RECONFIRM_ORDER: rule({ it: 'Riconferma', en: 'Re-confirm' }, { it: "Riconferma l'ordine modificato {label}", voi: "Riconfermate l'ordine modificato {label}", en: 'Re-confirm the changed order {label}' }, [PORTAL_APPROVE], 'orders', { it: 'da riconfermare', en: 'to re-confirm' }, 'ORDERS', 'price'),
  // Our price for one order: yes, or "too high" with words.
  ACCEPT_PRICE: rule({ it: 'Accetta il prezzo', en: 'Accept the price' }, { it: 'Accetta: {label}', voi: 'Accettate: {label}', en: 'Accept: {label}' }, [PORTAL_APPROVE], 'orders', { it: 'prezzi da accettare', en: 'prices to accept' }, 'ORDERS', 'price'),
  // A return we said yes to: its page says what goes back, where to and until which day. Gone when the goods are here, or the customer says they left.
  SEND_GOODS_BACK: rule({ it: 'Segna spedito', en: 'Mark as sent' }, { it: 'Rispedisci il reso {label}', voi: 'Rispedite il reso {label}', en: 'Send back return {label}' }, [PORTAL_RETURNS_VIEW, PORTAL_RETURNS_REQUEST], 'returns', { it: 'da rispedire', en: 'to send back' }, 'CLAIMS'),
})

/**
 * B-W2b-F17: where a kind's badge sits for a partner kind whose rail has no row of the kind's own area. APPROVE counts on
 * Quotes & samples, which only customers have: a supplier, a workshop or a guest finds its approvals on Home (the one page
 * of theirs that lists them: B-W2b-203's rule, a count leads to its requests), so their badge is Home's.
 */
export const AREA_FOR_PARTNER: Readonly<Partial<Record<PartnerTaskKind, Readonly<Partial<Record<PartnerKind, PortalArea>>>>>> = Object.freeze({
  APPROVE: Object.freeze({ SUPPLIER: 'home', SUBCONTRACTOR: 'home', GUEST: 'home' }),
})

// ---- owr-s3-asks (Owner round 2026-12-17, N14 items 3 and 13): a request whose SOURCE says more than its kind — the first word of its
// sourceKey (`DepositRequest:<id>`). A deposit or a rest before shipping is asked for on an ORDER (there is no invoice yet) and a
// question from the floor is ONE message: its own words, who it is for, where its badge sits and where its door opens.
export interface TaskAbout {
  readonly what: TaskWhat
  /** With the portal's Home: all of these … */
  readonly needs: readonly Permission[]
  /** … and at least one of these (empty: nothing more). In place of the kind's own `needs`. */
  readonly needsAny: readonly Permission[]
  readonly area: PortalArea
}

export const TASK_ABOUT: Readonly<Record<string, TaskAbout>> = Object.freeze({
  // Whoever pays (Finance, Admin) or tells us that it paid (the Buyer), always with the price grain (PAY_INVOICE's own grain).
  DepositRequest: Object.freeze<TaskAbout>({ what: { it: "Paga l'acconto per {label}", voi: "Pagate l'acconto per {label}", en: 'Pay the deposit for {label}' }, needs: [PORTAL_HOME_VIEW, PORTAL_SALES_ORDERS_VIEW], needsAny: [PORTAL_PAYMENTS_PAY, PORTAL_PAYMENTS_NOTIFY], area: 'orders' }),
  RestRequest: Object.freeze<TaskAbout>({ what: { it: 'Paga il resto prima della spedizione per {label}', voi: 'Pagate il resto prima della spedizione per {label}', en: 'Pay the rest before shipping for {label}' }, needs: [PORTAL_HOME_VIEW, PORTAL_SALES_ORDERS_VIEW], needsAny: [PORTAL_PAYMENTS_PAY, PORTAL_PAYMENTS_NOTIFY], area: 'orders' }),
  FloorAsk: Object.freeze<TaskAbout>({ what: { it: 'Rispondi alla nostra domanda su {label}', voi: 'Rispondete alla nostra domanda su {label}', en: 'Answer our question about {label}' }, needs: [PORTAL_HOME_VIEW, PORTAL_SALES_ORDERS_VIEW, PORTAL_COMMENT], needsAny: [], area: 'orders' }),
  // Our offer that answers their sent order (sourceKey `OrderQuote:<quote>`): named by the order, whose page says where the yes is given.
  OrderQuote: Object.freeze<TaskAbout>({ what: { it: "Rispondi all'offerta per l'ordine {label}", voi: "Rispondete all'offerta per l'ordine {label}", en: 'Say yes or no to the quote for order {label}' }, needs: [PORTAL_HOME_VIEW, PORTAL_SALES_ORDERS_VIEW, PORTAL_APPROVE], needsAny: [], area: 'orders' }),
  // A claim we sent a supplier (sourceKey `SupplierClaim:<claim>:<its mail, or the moment it was sent>`): whoever may answer for the supplier.
  SupplierClaim: Object.freeze<TaskAbout>({ what: { it: 'Rispondi al reclamo {label}', voi: 'Rispondete al nostro reclamo {label}', en: 'Answer our claim {label}' }, needs: [PORTAL_HOME_VIEW, PORTAL_APPROVE], needsAny: PORTAL_CLAIM_READS, area: 'home' }),
})

/** What a request's source says of it (TASK_ABOUT), by its sourceKey or by that word alone; null: only its kind. */
export function taskAboutOf(source: string | null | undefined): { readonly key: string; readonly about: TaskAbout } | null {
  const key = source?.split(':', 1)[0] ?? ''
  return key !== '' && Object.hasOwn(TASK_ABOUT, key) ? { key, about: TASK_ABOUT[key]! } : null
}

/** Where a request's door opens on its record's page: a floor question at its own message (`FloorAsk:<call>:<message>`), else the request. */
export function taskAnchor(task: { readonly id: string; readonly sourceKey?: string | null }): string {
  const messageId = taskAboutOf(task.sourceKey)?.key === 'FloorAsk' ? (task.sourceKey!.split(':')[2] ?? '') : ''
  return messageId !== '' ? `message:${messageId}` : `task:${task.id}`
}
// ---- end owr-s3-asks

/** The rail area whose badge counts a task of this kind for a person of this partner kind (unknown or none: the kind's own). */
export function taskArea(kind: PartnerTaskKind, partnerKind: string | null | undefined, source?: string | null /* owr-s3-asks */): PortalArea {
  const about = taskAboutOf(source)
  if (about) return about.about.area
  const byKind = AREA_FOR_PARTNER[kind]
  return (partnerKind && byKind && Object.hasOwn(byKind, partnerKind) ? byKind[partnerKind as PartnerKind] : undefined) ?? KIND_RULES[kind].area
}

/** The label the API gives a record with no number of its own (factory-api platform/portal/tasks/partner-label.ts NO_NUMBER). */
const NO_LABEL = '—'

/**
 * The request's sentence in a language, the record's label put in (owr-s3-asks: its source's own sentence when it has one).
 * Next round PR-6 (D5): a label that names nothing ("—", or none) is left out with the space before it — "Accept quote", never
 * "Accept quote —" in the bell, the mails and the list; the portal Home's rule (factory-web portal/customer/home/model.ts taskWordsOf).
 * Videos 2026-12-20 PR-5 (#1618): `side` — the partner's Italian says "voi" (by default: the portal's list, Home, bell and mails);
 * the office's ("OFFICE") keeps "tu".
 */
export const taskWords = (kind: PartnerTaskKind, label: string, locale: PortalLocale, source?: string | null, side: TaskSide = 'PORTAL'): string => {
  const words = (taskAboutOf(source)?.about ?? KIND_RULES[kind]).what
  const what = locale === 'it' && side === 'PORTAL' ? words.voi : words[locale]
  const named = label.trim()
  return named === '' || named === NO_LABEL ? what.replace(/\s*\{label\}/, '').trim() : what.replace('{label}', () => label)
}
