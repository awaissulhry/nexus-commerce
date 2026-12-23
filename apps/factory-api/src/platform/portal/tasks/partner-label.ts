import type { FactoryClient } from '@nexus/factory-db'
import { KIND_RULES as APPROVAL_KINDS, type ApprovalKind, type ApprovalLocale, type Words } from '@nexus/factory-domain/approvals-out/kinds'
// B-PR-31: a counter-offer's task (its approval is about the customer's request) names the request's order.
import { COUNTER_OFFER_RECORD, SAMPLE_ROUND_RECORD } from '@nexus/factory-domain/approvals-out/kinds'
import { customerNumberOf, customerRefOf, type CustomerNumberKind } from '@nexus/factory-domain/sales/customer-numbers'
import type { CommandTx } from '../../../core/command'
import { roundLabel, type SampleKind } from '@nexus/factory-domain/sales/samples/rules'
import { ordersOfRounds, SAMPLE_RECORDS, sampleLabelsOf } from './sample-label'
import type { TaskRow } from './store'

/**
 * th3b follow-up 5 (threads plan §0.5, "counts do not leak"): what a partner reads of a task's record. A task keeps the office's
 * label (`recordLabel`, written when it is asked: "SO-2026-0042", "Revised order · SO-2026-0042 · revision 2"), which the office
 * reads as it is; a customer reads its own reference instead — its order, quote or request by ITS running number ("#12"), a
 * shipment by its order's, a proof by its order's and the line ("#12 · line 30"), a revised order by its order's and the revision,
 * a concession without the office's NCR number ("concession 2") — never the office's shared series. Every other record keeps its
 * label: invoices and DDTs their legal numbers, a supplier's purchase order or job its own number, a style its code.
 *
 * Read in a scope that reaches the records (the fan-out's, or the portal's tenant scope for the party's own tasks), and always
 * only of the task's own party: a row of another party is never read, whatever the task names. A record no longer found reads
 * "—" (an approval: the kind's name alone), never the office's label.
 *
 * owr-s3-21: the label is built in BOTH languages from its facts (the approval's kind, the record, the numbers) — the stored
 * label is ONE sentence in the language the office asked in, and it filled both languages of a task's words: an English reader
 * read "Ordine modificato · #11 · revisione 1". The language asked in no longer decides what a reader reads.
 */

type Client = FactoryClient | CommandTx
type Labelled = Pick<TaskRow, 'id' | 'partyId' | 'recordType' | 'recordId' | 'recordLabel'>

/** The record type of an approval asked through approvals-out (its task's record). */
const APPROVAL_RECORD = 'ApprovalRequest'
/** The customer's records whose office label a partner never reads as it is. */
// owr-s1-r5-1: + a Draft or Sent order (PortalOrderRequest: its design is asked before Confirm) — by the customer's own number once Sent.
const CUSTOMER_RECORDS = new Set(['SalesOrder', 'Quote', 'Inquiry', 'Shipment', 'SalesOrderLine', 'SalesOrderAmendment', 'NcrConcession', 'PortalOrderRequest', 'ReturnAuthorisation', 'Complaint', SAMPLE_ROUND_RECORD])
const NO_NUMBER = '—'
/** The words a record's label says after its number ("#12 · line 30"; the office's: "SO-2026-0042 · line 30", ./office-label.ts). */
export const RECORD_WORDS = {
  line: { it: 'riga', en: 'line' },
  revision: { it: 'revisione', en: 'revision' },
  concession: { it: 'concessione', en: 'concession' },
  // owr-s1-r5-1: a Draft order has no number of its own (D7: a draft taken back keeps its number, it shows none until sent again).
  draftOrder: { it: 'Bozza d’ordine', en: 'Draft order' },
} as const

const ref = (kind: CustomerNumberKind, seq: number | null | undefined): string => customerRefOf(kind, seq) ?? NO_NUMBER
const idsOf = (pairs: readonly { type: string; id: string }[], type: string): string[] => [...new Set(pairs.filter((pair) => pair.type === type).map((pair) => pair.id))]
const sameWords = (text: string): Words => ({ it: text, en: text })
const counted = (word: Words, count: number): Words => ({ it: `${word.it} ${count}`, en: `${word.en} ${count}` })

// ---- F-PR-16 (the browser walk): the customer's own references, read ONCE for the tasks below and for the partner's approval page
// (platform/approvals-out/page.ts — the portal's and the APPROVAL link's reads), so both follow the same rule.
/** owr-s3-21: what a customer record's label is made of, in both languages. */
export interface PartnerParts {
  /** The party's OWN number the label names ("#12": its order's, quote's or request's); null: none (a concession), or none yet ("—"). */
  readonly yours: { readonly kind: CustomerNumberKind; readonly seq: number; readonly words: Words } | null
  /** What the label says after that number ("revision 2" / "revisione 2"); null: nothing. */
  readonly detail: Words | null
  /** The whole label ("#12 · revision 2" / "#12 · revisione 2"). */
  readonly words: Words
}

/** What a party reads instead of the office's label of its own records (B-TH-303's rule). */
export interface PartnerRefs {
  /** A customer record's label in a language; null: not one whose label changes (or it is no longer found). */
  readonly labelOf: (type: string, id: string, locale: ApprovalLocale) => string | null
  /** owr-s3-21: that label's parts, in both languages; null as `labelOf`. */
  readonly partsOf: (type: string, id: string) => PartnerParts | null
  /** A counter-offer's request (OrderChangeRequest): its order by the customer's own number; null: not found. */
  readonly counterPartsOf: (requestId: string) => PartnerParts | null
  /** Words that quote the office's number of one of these records' orders or quotes, with the customer's own number instead. */
  readonly own: (text: string) => string
}

const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A record the party reads by its own number, and what follows it. */
function numbered(kind: CustomerNumberKind, seq: number | null | undefined, detail: Words | null = null): PartnerParts {
  const own = customerNumberOf(kind, seq)
  const number = ref(kind, seq)
  return {
    yours: own ? { kind, seq: own.seq, words: { it: own.words.it, en: own.words.en } } : null,
    detail,
    words: detail ? { it: `${number} · ${detail.it}`, en: `${number} · ${detail.en}` } : sameWords(number),
  }
}

/**
 * The references of ONE party's records (`pairs`: customer records, see CUSTOMER_RECORDS; `counterIds`: counter-offers' change
 * requests): only rows of that party are read, whatever a pair names.
 */
export async function partnerRefsOf(client: Client, partyId: string, records: readonly { type: string; id: string }[], counterIds: readonly string[] = []): Promise<PartnerRefs> {
  const pairs = records.filter((pair) => CUSTOMER_RECORDS.has(pair.type))
  const found = async <Row extends { id: string }>(type: string, read: (ids: string[]) => Promise<Row[]>): Promise<Map<string, Row>> => {
    const ids = idsOf(pairs, type)
    return new Map((ids.length === 0 ? [] : await read(ids)).map((row) => [row.id, row]))
  }
  const orders = await found('SalesOrder', (ids) => client.salesOrder.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, number: true, customerSeq: true } }))
  const quotes = await found('Quote', (ids) => client.quote.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, number: true, customerSeq: true } }))
  const requests = await found('Inquiry', (ids) => client.inquiry.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, customerSeq: true } }))
  const shipments = await found('Shipment', (ids) => client.shipment.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, salesOrder: { select: { number: true, customerSeq: true } } } }))
  const lines = await found('SalesOrderLine', (ids) => client.salesOrderLine.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, seq: true, order: { select: { number: true, customerSeq: true } } } }))
  const amendments = await found('SalesOrderAmendment', (ids) => client.salesOrderAmendment.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, revision: true, order: { select: { number: true, customerSeq: true } } } }))
  const concessions = await found('NcrConcession', (ids) => client.ncrConcession.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, seq: true } }))
  // owr-s1-r5-1: a Draft or Sent order shares its customer's ONE series with the orders ("Your order 7": owr-s2-22).
  const orderRequests = await found('PortalOrderRequest', (ids) => client.portalOrderRequest.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, number: true, customerSeq: true, status: true } }))
  // The brand wall: a return or a complaint by the customer's own number ("#7"), never the office's RMA or complaint series.
  const returns = await found('ReturnAuthorisation', (ids) => client.returnAuthorisation.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, number: true, customerSeq: true } }))
  const complaints = await found('Complaint', (ids) => client.complaint.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, number: true, customerSeq: true } }))
  // A sample round by the order whose gate waits for it and its own words ("#2 · Pre-production · round 1"), never the factory's SR number.
  const rounds = await found(SAMPLE_ROUND_RECORD, (ids) => client.sampleRound.findMany({ where: { id: { in: ids }, partyId }, select: { id: true, number: true, kind: true, roundNo: true } }))
  const orderOfRound = await ordersOfRounds(client, partyId, [...rounds.keys()])
  // ---- B-PR-31 (threads plan §0.5; production plan B-PR-26's counter-offer, "waiting on you"): a counter-offer's approval is about
  // the customer's request (OrderChangeRequest), whose order the customer reads by its own number: "Counter-offer · #12", never the
  // label it was asked with ("Counter-offer · SO-2026-0042"). Its own party's requests only.
  const counters = new Map(
    (counterIds.length === 0 ? [] : await client.orderChangeRequest.findMany({ where: { id: { in: [...new Set(counterIds)] }, partyId }, select: { id: true, order: { select: { number: true, customerSeq: true } } } })).map((row) => [row.id, row.order] as const),
  )
  // ---- end B-PR-31

  // owr-s3-21: one rule for both languages — a language's label is these parts' words in it.
  const partsOf = (type: string, id: string): PartnerParts | null => {
    switch (type) {
      case 'SalesOrder': {
        const order = orders.get(id)
        return order ? numbered('ORDER', order.customerSeq) : null
      }
      case 'Quote': {
        const quote = quotes.get(id)
        return quote ? numbered('QUOTE', quote.customerSeq) : null
      }
      case 'Inquiry': {
        const request = requests.get(id)
        return request ? numbered('REQUEST', request.customerSeq) : null
      }
      case 'Shipment': {
        const shipment = shipments.get(id)
        return shipment ? numbered('ORDER', shipment.salesOrder.customerSeq) : null
      }
      case 'SalesOrderLine': {
        const line = lines.get(id)
        return line ? numbered('ORDER', line.order.customerSeq, counted(RECORD_WORDS.line, line.seq)) : null
      }
      case 'SalesOrderAmendment': {
        const amendment = amendments.get(id)
        return amendment ? numbered('ORDER', amendment.order.customerSeq, counted(RECORD_WORDS.revision, amendment.revision)) : null
      }
      case 'NcrConcession': {
        const concession = concessions.get(id)
        if (!concession) return null
        const detail = counted(RECORD_WORDS.concession, concession.seq)
        return { yours: null, detail, words: detail }
      }
      // owr-s1-r5-1: a Draft order reads as a draft (no number, D7); a Sent or decided one by the customer's own number.
      case 'PortalOrderRequest': {
        const request = orderRequests.get(id)
        if (!request) return null
        return request.status === 'DRAFT' ? { yours: null, detail: null, words: RECORD_WORDS.draftOrder } : numbered('ORDER', request.customerSeq)
      }
      case 'ReturnAuthorisation': {
        const rma = returns.get(id)
        return rma ? numbered('RETURN', rma.customerSeq) : null
      }
      case 'Complaint': {
        const complaint = complaints.get(id)
        return complaint ? numbered('COMPLAINT', complaint.customerSeq) : null
      }
      case SAMPLE_ROUND_RECORD: {
        const round = rounds.get(id)
        if (!round) return null
        const detail = { it: roundLabel(round.kind as SampleKind, round.roundNo, 'it'), en: roundLabel(round.kind as SampleKind, round.roundNo, 'en') }
        const order = orderOfRound.get(id)
        return order && order.customerSeq !== null ? numbered('ORDER', order.customerSeq, detail) : { yours: null, detail, words: detail }
      }
      default:
        return null
    }
  }
  const labelOf = (type: string, id: string, locale: ApprovalLocale): string | null => partsOf(type, id)?.words[locale] ?? null

  // Each office order or quote number these records name → the customer's own ("SO-2026-0042" → "#12"), longest first.
  const numbers = new Map<string, string>()
  const add = (number: string, mine: string) => (number ? numbers.set(number, mine) : numbers)
  for (const order of [...orders.values(), ...[...shipments.values()].map((row) => row.salesOrder), ...[...lines.values()].map((row) => row.order), ...[...amendments.values()].map((row) => row.order), ...counters.values()]) add(order.number, ref('ORDER', order.customerSeq))
  for (const quote of quotes.values()) add(quote.number, ref('QUOTE', quote.customerSeq))
  for (const request of orderRequests.values()) add(request.number ?? '', ref('ORDER', request.customerSeq)) // owr-s1-r5-1
  for (const rma of returns.values()) add(rma.number, ref('RETURN', rma.customerSeq))
  for (const complaint of complaints.values()) add(complaint.number, ref('COMPLAINT', complaint.customerSeq))
  const pattern = numbers.size === 0 ? null : new RegExp(`(?<![A-Za-z0-9-])(?:${[...numbers.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![A-Za-z0-9-])`, 'g')
  // A sample round's number says nothing to its customer: it is left out, with the dot after it.
  const samples = [...rounds.values()].map((round) => escapeRe(round.number))
  const unnamed = samples.length === 0 ? null : new RegExp(`(?<![A-Za-z0-9-])(?:${samples.join('|')})(?![A-Za-z0-9-])(?: · | (?=\\S))?`, 'g')
  const own = (text: string): string => {
    const named = pattern ? text.replace(pattern, (number) => numbers.get(number) ?? number) : text
    return unnamed && named.search(unnamed) >= 0 ? named.replace(unnamed, '').replace(/ +([.,;:?!])/g, '$1').trimEnd() : named
  }

  return {
    labelOf,
    partsOf,
    counterPartsOf: (requestId) => (counters.has(requestId) ? numbered('ORDER', counters.get(requestId)!.customerSeq) : null),
    own,
  }
}
// ---- end F-PR-16

// ---- fix-pr-10: the words a party reads of the record of one of its approvals — on its approval page (portal and link), in the
// receipt mail of its answer and in its answer on a thread it shares (platform/approvals-out page.ts, settle.ts): its own order and
// quote numbers ("#12 · revision 2"), a concession as its task reads it ("concession 2", never the office's NCR number).
export function partnerRecordWords(refs: PartnerRefs, record: { readonly type: string; readonly id: string }, words: { readonly it: string; readonly en: string }): { it: string; en: string } {
  // owr-s1-r5-1: a Draft or Sent order too, by its parts (a draft reads as a draft, whatever number it kept).
  const theirs = (locale: ApprovalLocale): string => (record.type === 'NcrConcession' || record.type === 'PortalOrderRequest' || record.type === SAMPLE_ROUND_RECORD ? (refs.labelOf(record.type, record.id, locale) ?? NO_NUMBER) : refs.own(words[locale]))
  return { it: theirs('it'), en: theirs('en') }
}

/** The same for a mail, where the number stands alone: "Your order 12 · revision 2", never "#12". */
export function partnerMailWords(refs: PartnerRefs, record: { readonly type: string; readonly id: string }, words: { readonly it: string; readonly en: string }): { it: string; en: string } {
  const parts = refs.partsOf(record.type, record.id)
  if (!parts?.yours) return partnerRecordWords(refs, record, words)
  const { yours, detail } = parts
  const said = (locale: ApprovalLocale): string => [yours.words[locale], detail?.[locale]].filter(Boolean).join(' · ')
  return { it: said('it'), en: said('en') }
}
// ---- end fix-pr-10

// ---- owr-s3-21: a task's label in both languages --------------------------------------------------------------------------------
/** A task's record as its party reads it. */
export interface PartnerLabel {
  /** The label in both languages ("Revised order · #12 · revision 2" / "Ordine modificato · #12 · revisione 2"). */
  readonly words: Words
  /** The party's own number the label names (a page that words the row itself: "Your order 12"); null: it names none. */
  readonly yours: PartnerParts['yours']
  /** What the label says after that number; null: nothing. */
  readonly detail: Words | null
  /**
   * owr-s3-22: the approval's kind when the task answers one of this party's approvals (its code only; the web words it); absent on
   * any other task. Read from the same party-walled approval rows as the label, never from the label's words.
   */
  readonly approval?: ApprovalKind
}

/**
 * What follows the kind's name in an approval's stored label — approvals-out writes "<kind's name> · <the record>" in the language
 * it asks in. '': the name alone; null: not such a label (it stays as it is).
 */
export function approvalRestOf(label: string, name: Words): string | null {
  for (const locale of ['it', 'en'] as const) {
    if (label === name[locale]) return ''
    if (label.startsWith(`${name[locale]} · `)) return label.slice(name[locale].length + 3)
  }
  return null
}

/** "<kind's name> · <the record>" in both languages; without a record: the kind's name alone. */
export const approvalWords = (name: Words, record: Words | null): Words => (record ? { it: `${name.it} · ${record.it}`, en: `${name.en} · ${record.en}` } : { it: name.it, en: name.en })

/**
 * The partner's label of each task (by task id) of ONE party, in both languages; a task not listed keeps its own label. An approval:
 * its kind's name and its record's label, each in the language read — a customer's record by its own numbers (as above), a sample
 * round or a swatch by its own words (./sample-label.ts), any other record (a style, a supplier's order) as the label says it after
 * the kind's name: a number, a code, a name say the same in both languages.
 */
export async function partnerTaskLabelsOf(client: Client, partyId: string, tasks: readonly Labelled[]): Promise<Map<string, PartnerLabel>> {
  const own = tasks.filter((task) => task.partyId === partyId)
  const approvalIds = [...new Set(own.filter((task) => task.recordType === APPROVAL_RECORD).map((task) => task.recordId))]
  const approvals = approvalIds.length === 0 ? [] : await client.approvalRequest.findMany({ where: { id: { in: approvalIds }, partyId }, select: { id: true, kind: true, recordType: true, recordId: true } })
  const pairs = [...own.map((task) => ({ type: task.recordType, id: task.recordId })), ...approvals.map((row) => ({ type: row.recordType, id: row.recordId }))].filter((pair) => CUSTOMER_RECORDS.has(pair.type))
  if (pairs.length === 0 && approvals.length === 0) return new Map()
  const counterIds = approvals.filter((row) => row.recordType === COUNTER_OFFER_RECORD).map((row) => row.recordId) // B-PR-31
  const { partsOf, counterPartsOf } = await partnerRefsOf(client, partyId, pairs, counterIds) // F-PR-16
  const sampleOf = await sampleLabelsOf(client, partyId, approvals.filter((row) => SAMPLE_RECORDS.has(row.recordType)).map((row) => ({ type: row.recordType, id: row.recordId })))

  const approvalOf = new Map(approvals.map((row) => [row.id, row]))
  const labels = new Map<string, PartnerLabel>()
  for (const task of own) {
    if (task.recordType === APPROVAL_RECORD) {
      const approval = approvalOf.get(task.recordId)
      if (!approval) continue
      const kind = approval.kind as ApprovalKind // owr-s3-22
      const name = APPROVAL_KINDS[kind].name
      // B-PR-31: a counter-offer reads its request's order (or the kind's name alone), never the office's label.
      const counter = approval.recordType === COUNTER_OFFER_RECORD
      if (counter || CUSTOMER_RECORDS.has(approval.recordType)) {
        const parts = counter ? counterPartsOf(approval.recordId) : partsOf(approval.recordType, approval.recordId)
        labels.set(task.id, { words: approvalWords(name, parts?.words ?? null), yours: parts?.yours ?? null, detail: parts?.detail ?? null, approval: kind })
        continue
      }
      // Any other record keeps the label it was asked with: the kind's name follows the reader's language, and a sample round's or
      // a swatch's own words too (its own party's row; not found: as the label says it). owr-s3-22: a label that is not "<kind's
      // name> · <record>" keeps its words as they are and still carries its kind.
      const rest = approvalRestOf(task.recordLabel, name)
      labels.set(task.id, { words: rest === null ? sameWords(task.recordLabel) : approvalWords(name, rest === '' ? null : (sampleOf(approval.recordType, approval.recordId) ?? sameWords(rest))), yours: null, detail: null, approval: kind })
    } else if (CUSTOMER_RECORDS.has(task.recordType)) {
      const parts = partsOf(task.recordType, task.recordId)
      labels.set(task.id, parts ? { words: parts.words, yours: parts.yours, detail: parts.detail } : { words: sameWords(NO_NUMBER), yours: null, detail: null })
    }
  }
  return labels
}
// ---- end owr-s3-21

/**
 * The partner's label of each task in ONE language (English), for a reader of a record whose label has no words of a language — an
 * order's own asks read "#12" (modules/sales/portal-orders/files.ts). A reader of any task uses `partnerTaskLabelsOf`.
 */
export async function partnerLabelsOf(client: Client, partyId: string, tasks: readonly Labelled[]): Promise<Map<string, string>> {
  return new Map([...(await partnerTaskLabelsOf(client, partyId, tasks))].map(([id, label]) => [id, label.words.en] as const))
}
