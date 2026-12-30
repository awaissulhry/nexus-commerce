import { vatOnTopOf } from '../../pricing/on-basis'
import { inWords } from '@nexus/factory-domain/core/errors'
import { belowMinimum } from '@nexus/factory-domain/sales/terms/terms'
import type { Grain } from '@nexus/factory-domain/auth/grains/grains'
import { certificateGate } from '@nexus/factory-domain/compliance/cert-gate/gate'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import {
  askedByOwnCost,
  isPriced,
  priceBasisOf,
  priceVersion,
  quoteIssues,
  sendBlockers,
  submitBlockers,
  type ApprovalReason,
  type PricedVersion,
  type QuoteIssue,
} from '@nexus/factory-domain/sales/quotes/quotes'
import { taxable, type VatTreatment } from '@nexus/factory-domain/tax/vat-treatment'
import { gateRequestFor } from '../../compliance/certificates/gate'
import { handCostOf, handWrittenOf, keptStandard, snapshotMissing, snapshotStandard } from './pricing'
import { askedCostOf, costHeldFor, marginApproversOf } from './asked-cost'
import { quoteRulesFor } from './rules'
// B-W2b-330 (SAL-189): the floor of the version's maker.
import { withPersonFloor } from '../price-waterfall/floors'
import { holdQuoteIssues } from '../../parties/holds/stops'
// B-TH-078 (threads plan TH-6, ORD-G03): the request a quote was made from and the order made from it (or why it waits).
import { orderWaitWords } from '../../parties/holds/stops'
import { orderWaitReason, type QuoteOrderWait } from './order-wait'
// TH-6 part B: the request's own state on "Made from".
import type { InquiryStatus } from '@nexus/factory-domain/sales/inquiries/rules'
// B-CQ-031: the portal order a quote came from, named only for a reader with orders.view over it.
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import {
  APPROVAL_COLUMNS,
  dateTimeText,
  day,
  decimal,
  moneyLineOf,
  quotePartyOf,
  readCurrentVersion,
  readLineRecords,
  treatmentFor,
  treatmentOfStored,
  type ApprovalRow,
  type LineRecord,
  type QuoteRow,
  type Reader,
  type VersionRow,
} from './store'
import { companyDay } from '../../../core/zones'
import { aloneSays } from '../../../platform/approvals/alone'
import { QUOTES_APPROVE } from '@nexus/factory-domain/sales/quotes/permissions'
import type { OfficeContext } from '../../../core/context'

/**
 * The quote record as the office reads it (A2 SCR-034): the header, the current version with its totals, VAT breakdown,
 * cost and margin against the floor, the lines with their size grids (each size's certificate coverage, QHS-051), the
 * approval rules checked live and the requests, and the issues in words. Money is marked; the margin AMOUNT is left out
 * for a caller without the cost grain (net − margin is the cost), so the margin grain alone shows a percentage against
 * the floor, never a cost (design question S2, answer a).
 */

interface CertificateAnswer {
  readonly outcome: 'covered' | 'not_required' | 'refused'
  readonly certificateNumber: string | null
  readonly reasons: string[]
}
const CERTIFICATE_NOT_REQUIRED: CertificateAnswer = { outcome: 'not_required', certificateNumber: null, reasons: [] }

/** Each size's certificate answer for one line (the gate of B-W1-12, asked once per line, then per size). */
async function certificatesOf(db: Reader, line: LineRecord, date: BusinessDate): Promise<Map<string, CertificateAnswer>> {
  const answers = new Map<string, CertificateAnswer>()
  if (line.sizes.length === 0) return answers
  const { request } = await gateRequestFor(db, { styleId: line.styleId, colourwayId: line.colourwayId, size: line.sizes[0]!.size }, date)
  for (const row of line.sizes) {
    const result = certificateGate({ ...request, size: row.size } as typeof request)
    if (result.outcome === 'covered') answers.set(row.size, { outcome: 'covered', certificateNumber: result.certificate.number, reasons: [] })
    else if (result.outcome === 'not_required') answers.set(row.size, CERTIFICATE_NOT_REQUIRED)
    else answers.set(row.size, { outcome: 'refused', certificateNumber: null, reasons: result.reasons.map((reason) => reason.message) })
  }
  return answers
}

export const approvalViewOf = (row: ApprovalRow) => ({
  id: row.id,
  status: row.status,
  reasons: row.reasons as ApprovalReason[],
  requestNote: row.requestNote,
  details: asMoney('margin', (row.details ?? null) as Record<string, unknown> | null),
  createdById: row.createdById,
  createdAt: toUtcIso(row.createdAt),
  decidedById: row.decidedById,
  decidedAt: dateTimeText(row.decidedAt),
  decisionNote: row.decisionNote,
})

export interface ReadFacts {
  readonly version: VersionRow
  readonly lines: readonly LineRecord[]
  readonly priced: PricedVersion
  readonly issues: QuoteIssue[]
}

// ---- B-TH-078 (threads plan TH-6, ORD-G03) -------------------------------------------------------------------------------
/**
 * Where a quote comes from and where it went (features O-SAL-QUO-REC.band-F01/F03, X-SAL-QUO-LIST.grid-F07/F08): "Made from
 * INQ-…" (the request whose quote it is, Inquiry.quoteId) and, once it is ACCEPTED, the order made from its accepted version
 * (SalesOrder.quoteVersionId; its status, so a cancelled order says so) — or, when no order exists, that the order waits and
 * why, in words: the company has no order numbering (the order is made once a series exists, orders/make.ts), the customer is
 * on hold, the customer's PO number is needed (parties/holds/stops), or it is simply not made yet ("Make order now"). The
 * office record only; the quote's partner view is unchanged. Rows are read in the caller's scope (row-level security).
 */
export interface QuoteSources {
  // TH-6 part B (B-TH-257 follow-up): the request's own state (WITHDRAWN by its customer, #1564) and when it ended.
  readonly madeFrom: { readonly inquiryId: string; readonly number: string; readonly status: InquiryStatus; readonly declineReason: string | null; readonly closedAt: string | null } | null
  readonly order:
    | { readonly state: 'MADE'; readonly id: string; readonly number: string; readonly status: string; readonly reason: null; readonly words: null }
    | { readonly state: 'WAITS'; readonly id: null; readonly number: null; readonly status: null; readonly reason: QuoteOrderWait; readonly words: string }
    | null
  /**
   * B-CQ-031 (customer page › Quotes & incoming, Q3-B9): the customer's portal order this quote was accepted as
   * (PortalOrderRequest.quoteId) — its number only for a reader holding orders.view over that order's company and customer (the
   * mirror of Incoming's "what it became", modules/sales/incoming catalogueRows); null otherwise. A record number, never a person.
   */
  readonly fromPortalOrder: { readonly id: string; readonly number: string } | null
}

type SourceQuote = Pick<QuoteRow, 'id' | 'status' | 'companyId' | 'partyId' | 'customerRef'>

export async function quoteSourcesOf(db: Reader, quotes: readonly SourceQuote[], actor?: Actor): Promise<Map<string, QuoteSources>> {
  const ids = quotes.map((quote) => quote.id)
  if (ids.length === 0) return new Map()
  const inquiries = await db.inquiry.findMany({ where: { quoteId: { in: ids } }, select: { id: true, number: true, quoteId: true, status: true, declineReason: true, closedAt: true /* TH-6 part B */ }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] })
  // B-CQ-031: without a reader (no one to check orders.view for) nothing is named.
  const portalOrders = actor ? await db.portalOrderRequest.findMany({ where: { quoteId: { in: ids } }, select: { id: true, number: true, quoteId: true, companyId: true, partyId: true }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }] }) : []
  const orders = await db.salesOrder.findMany({
    where: { quoteVersion: { quoteId: { in: ids } } },
    select: { id: true, number: true, status: true, quoteVersion: { select: { quoteId: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const waiting = quotes.filter((quote) => quote.status === 'ACCEPTED' && !orders.some((order) => order.quoteVersion?.quoteId === quote.id))
  const companies = new Map((await db.company.findMany({ where: { id: { in: [...new Set(waiting.map((quote) => quote.companyId))] } }, select: { id: true, code: true, legalName: true } })).map((company) => [company.id, company]))
  const waits = new Map<string, { reason: QuoteOrderWait; words: string }>()
  for (const quote of waiting) {
    const at = { partyId: quote.partyId, companyId: quote.companyId }
    const company = companies.get(quote.companyId)
    const wait = await orderWaitReason(db, quote)
    if (wait === 'NO_SALES_ORDER_SERIES') {
      waits.set(quote.id, { reason: 'NO_SALES_ORDER_SERIES', words: `Order waits: no order numbering for ${company?.legalName ?? company?.code ?? 'the company'}. Set up the series, then make the order.` })
      continue
    }
    if (wait !== 'NOT_MADE') waits.set(quote.id, { reason: wait, words: `Order waits: ${await orderWaitWords(db, at, wait, quote.customerRef)}` })
    else waits.set(quote.id, { reason: 'NOT_MADE', words: 'Order waits: the quote is accepted and its order is not made yet. Make the order now.' })
  }
  return new Map(
    quotes.map((quote) => {
      const inquiry = inquiries.find((row) => row.quoteId === quote.id)
      const order = orders.find((row) => row.quoteVersion?.quoteId === quote.id)
      const wait = waits.get(quote.id)
      const portal = portalOrders.find((row) => row.quoteId === quote.id && row.number !== null) // B-CQ-031
      const sources: QuoteSources = {
        madeFrom: inquiry ? { inquiryId: inquiry.id, number: inquiry.number, status: inquiry.status, declineReason: inquiry.declineReason ?? null, closedAt: inquiry.closedAt ? toUtcIso(inquiry.closedAt) : null /* TH-6 part B */ } : null,
        order: order
          ? { state: 'MADE', id: order.id, number: order.number, status: order.status, reason: null, words: null }
          : wait
            ? { state: 'WAITS', id: null, number: null, status: null, reason: wait.reason, words: wait.words }
            : null,
        // B-CQ-031
        fromPortalOrder: portal && actor && portal.number !== null && can(actor, ORDERS_VIEW, { companyId: portal.companyId, partyId: portal.partyId }) ? { id: portal.id, number: portal.number } : null,
      }
      return [quote.id, sources]
    }),
  )
}
// ---- end B-TH-078

/** The lines whose cost a person wrote by hand, and who (not kept: `unknown`, the person who sends). */
export const handWrittenLines = (lines: readonly Pick<LineRecord, 'seq' | 'kind' | 'costSnapshot'>[], unknown: string | null): { readonly seq: number; readonly by: string | null }[] =>
  lines.flatMap((line) => {
    const hand = line.kind === 'FEE' ? null : handWrittenOf(line.costSnapshot)
    return hand ? [{ seq: line.seq, by: hand.by ?? unknown }] : []
  })

/**
 * Of the lines with a cost by hand: those that still ask for a look (`asks`: `sender` is not one of the people besides the writer who may approve a
 * margin, and there is one), and those nobody else can look at (`alone`: they go on the writer's word, and the history says so).
 */
export function secondLook(written: readonly { readonly seq: number; readonly by: string | null }[], sender: string, approvers: ReadonlySet<string>): { readonly asks: number[]; readonly alone: number[] } {
  const out = { asks: [] as number[], alone: [] as number[] }
  for (const { seq, by } of written) {
    const others = [...approvers].filter((person) => person !== by)
    if (others.length === 0) out.alone.push(seq)
    else if (!others.includes(sender)) out.asks.push(seq)
  }
  return out
}

/** The lines whose cost by hand asks for a second person: on a draft as it stands for who reads it, else as the request that was made says. */
async function ownCostLines(db: Reader, quote: QuoteRow, version: VersionRow, lines: readonly LineRecord[], me: string | null, now: Date): Promise<number[]> {
  const written = handWrittenLines(lines, me)
  if (written.length === 0) return []
  if (version.status === 'DRAFT') return me === null ? [] : secondLook(written, me, await marginApproversOf(db, quote, now)).asks
  const asked = await db.quoteApproval.findFirst({ where: { versionId: version.id, status: { in: ['PENDING', 'APPROVED'] }, reasons: { has: 'MARGIN_FLOOR' } }, select: { details: true }, orderBy: { createdAt: 'desc' } })
  return askedCostOf(asked?.details)?.map((line) => line.seq) ?? []
}

/**
 * The money computed again from the stored lines (the same function the writes store it with: deterministic), the
 * issues, and what the record needs to show them. `certificates: false` skips the gate (an approval request needs only
 * the issues that block it).
 */
export async function readFacts(db: Reader, quote: QuoteRow, now: Date, options: { readonly certificates: boolean; /** who reads it: a cost they wrote by hand asks for a second pair of eyes (null: nobody in particular) */ readonly me?: string | null } = { certificates: true }) {
  const today = await companyDay(db, quote.companyId, now)
  const version = await readCurrentVersion(db, quote)
  const lines = await readLineRecords(db, version.id)
  const party = await quotePartyOf(db, quote.partyId, now, quote.companyId)
  // B-W2b-330 (SAL-189): held to the floor of the version's maker (their roles' lowest listed floor, else the company's).
  const rules = await withPersonFloor(db, quote, version, await quoteRulesFor(db, quote.companyId), now)
  const styles = new Map((await db.style.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.styleId))] } }, select: { id: true, code: true, name: true, status: true, sizes: true } })).map((row) => [row.id, row]))
  const colourways = new Map((await db.colourway.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.colourwayId))] } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  const revisionIds = [...new Set(lines.flatMap((line) => (line.styleRevisionId ? [line.styleRevisionId] : [])))]
  const revisions = new Map((await db.styleRevision.findMany({ where: { id: { in: revisionIds } }, select: { id: true, revision: true, status: true } })).map((row) => [row.id, row]))
  const contact = quote.contactId ? await db.partyContact.findUnique({ where: { id: quote.contactId }, select: { name: true, email: true } }) : null
  // The lines' sizes in the style's range order.
  const ordered = lines.map((line) => {
    const range = styles.get(line.styleId)?.sizes ?? []
    return { ...line, sizes: [...line.sizes].sort((a, b) => range.indexOf(a.size) - range.indexOf(b.size)) }
  })
  const fallback: VatTreatment | null = party?.profile ? (() => {
    const decided = treatmentFor(party.profile!)
    return 'problem' in decided ? taxable(22) : decided
  })() : taxable(22)
  const computed = priceVersion({
    basis: priceBasisOf(version.taxMode),
    currency: version.currency,
    // No tax details when it was priced: the VAT is undecided (it is added by the next reprice, or at the invoice).
    treatment: version.taxMode === null ? null : ordered[0] ? treatmentOfStored(ordered[0]) : fallback,
    lines: ordered.map(moneyLineOf),
    depositPct: decimal(version.depositPct),
    rules,
  })
  const priced = askedByOwnCost(computed, await ownCostLines(db, quote, version, ordered, options.me ?? null, now))
  const gateDay = version.promiseDate ? day(version.promiseDate)! : today
  const certificates = new Map<string, Map<string, CertificateAnswer>>()
  if (options.certificates) for (const line of ordered) certificates.set(line.id, await certificatesOf(db, line, gateDay))
  const labelOf = (line: LineRecord) => `${styles.get(line.styleId)?.code ?? 'style'} ${colourways.get(line.colourwayId)?.name ?? ''}`.trim()
  const issues = quoteIssues({
    today,
    party: {
      status: party?.row.status ?? 'ARCHIVED',
      legalName: party?.row.legalName ?? 'The customer',
      taxMode: party?.abroad ? 'EXTRA_EU' : (party?.identity?.taxMode ?? null),
      viesValid: party?.viesValid ?? false,
      viesMessage: party?.viesMessage ?? null,
    },
    version: { validUntil: day(version.validUntil), billToAddressId: version.billToAddressId, shipToAddressId: version.shipToAddressId, promiseDate: day(version.promiseDate), contactEmail: contact?.email ?? null },
    lines: ordered.map((line) => ({
      id: line.id,
      seq: line.seq,
      label: labelOf(line),
      priced: isPriced(moneyLineOf(line)),
      costMissing: snapshotMissing(line.costSnapshot).map((entry) => entry.message),
      // owr-s4-ec (BLOCKS E27): a standing-in standard is the line's cost (the snapshot keeps the sheet's missing inputs for the record).
      costStandard: snapshotStandard(line.costSnapshot),
      costByHand: handCostOf(line.costSnapshot) !== null,
      costRevision: line.styleRevisionId ? ((revisions.get(line.styleRevisionId)?.status ?? null) as 'RELEASED' | 'DRAFT' | 'OBSOLETE' | null) : null,
      certificates: [...(certificates.get(line.id)?.entries() ?? [])].map(([size, answer]) => ({ size, reasons: answer.reasons })),
      // B-W2b-330 (SAL-181): a fee has no cost sheet.
      fee: line.kind === 'FEE',
    })),
    rules: priced.rules,
  })
  // B-W2b-290 (SAL-023): the customer on hold for the quote's company: a warning (the quote goes on).
  issues.push(...(await holdQuoteIssues(db, { partyId: quote.partyId, companyId: quote.companyId })))
  // B-W2a-19: the price list version the quote keeps, and the customer's minimum order against the net total.
  const kept = version.priceListVersionId ? await db.priceListVersion.findUnique({ where: { id: version.priceListVersionId }, select: { id: true, revision: true, list: { select: { id: true, code: true, name: true } } } }) : null
  const priceList = kept ? { listId: kept.list.id, code: kept.list.code, name: kept.list.name, versionId: kept.id, revision: kept.revision } : null
  const minimum = (await db.party.findUnique({ where: { id: quote.partyId }, select: { minimumOrderAmount: true, currency: true } })) ?? null
  const short = minimum && minimum.currency === version.currency ? belowMinimum(minimum.minimumOrderAmount, priced.netAmount, version.currency) : null
  const belowMinimumOrder = short ? { minimum: short.minimum, short: short.short } : null
  return { today, version, lines: ordered, party, rules, priced, issues, styles, colourways, revisions, contact, certificates, priceList, belowMinimum: belowMinimumOrder }
}

/**
 * The quote record (quotes.view), the same for every caller (a command's answer is kept for its replays): the grain
 * filter drops the marked fields a caller does not see, and `forCaller` the margin amounts of a caller without the cost
 * grain. B-CQ-031: one part follows the reader — `fromPortalOrder` names the portal order only for a reader with orders.view
 * over it (`actor`; a replay goes back to the one who asked).
 */
/** `context`: the reader, for what they may say to their own ask; left out, nothing is said about it. */
export async function quoteDetail(db: Reader, quote: QuoteRow, now: Date, actor?: Actor, context?: OfficeContext) {
  const me = actor?.userId ?? null
  const facts = await readFacts(db, quote, now, { certificates: true, me })
  const { version, lines, priced, issues, party } = facts
  const approvals = await db.quoteApproval.findMany({ where: { versionId: version.id }, select: APPROVAL_COLUMNS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const marginAmount = (value: number | null) => asMoney('margin', value)
  const pricedBySeq = new Map(priced.lines.map((line) => [line.seq, line]))
  // B-TH-078: "Made from INQ-…" and the order made from it (or why it waits).
  const sources = (await quoteSourcesOf(db, [quote], actor /* B-CQ-031 */)).get(quote.id)!
  const canAskApproval = version.status === 'DRAFT' && priced.approvalNeeded && submitBlockers(issues).length === 0
  // Their own ask, or one they are about to make: whether they decide it themselves, for they are alone.
  const ownAsk = canAskApproval || approvals.some((approval) => approval.status === 'PENDING' && approval.createdById === context?.actorId)
  const alone = context && ownAsk ? await aloneSays(db, context, { companyId: quote.companyId, permission: QUOTES_APPROVE, door: 'QUOTES' }) : null
  return {
    id: quote.id,
    number: quote.number,
    companyId: quote.companyId,
    partyId: quote.partyId,
    party: { code: party?.row.code ?? '', legalName: party?.row.legalName ?? '', status: party?.row.status ?? 'ARCHIVED' },
    contactId: quote.contactId,
    contact: facts.contact ? { name: facts.contact.name, email: facts.contact.email } : null,
    customerRef: quote.customerRef,
    status: quote.status,
    currentRevision: quote.currentRevision,
    internalNote: quote.internalNote,
    version: quote.version,
    createdById: quote.createdById,
    createdAt: toUtcIso(quote.createdAt),
    updatedAt: toUtcIso(quote.updatedAt),
    current: {
      id: version.id,
      revision: version.revision,
      status: version.status,
      currency: version.currency,
      language: version.language,
      taxMode: version.taxMode,
      priceBasis: priceBasisOf(version.taxMode),
      vatOnTop: priceBasisOf(version.taxMode) === 'GROSS' ? (lines.find((line) => line.vatRatePct !== null)?.vatRatePct?.toFixed(2) ?? vatOnTopOf(party)) : null,
      taxIdentityId: version.taxIdentityId,
      billToAddressId: version.billToAddressId,
      shipToAddressId: version.shipToAddressId,
      validUntil: day(version.validUntil),
      firmOffer: version.firmOffer,
      promiseDate: day(version.promiseDate),
      paymentTerms: version.paymentTerms,
      paymentTermsId: version.paymentTermsId,
      priceList: facts.priceList,
      belowMinimum: asMoney('price', facts.belowMinimum),
      termsText: version.termsText,
      termsVersion: version.termsVersion,
      depositPct: decimal(version.depositPct),
      depositKind: version.depositKind,
      depositAmount: asMoney('price', version.depositAmount),
      noWithdrawal: version.noWithdrawal,
      netAmount: asMoney('price', version.netAmount),
      vatAmount: asMoney('price', version.vatAmount),
      grossAmount: asMoney('price', version.grossAmount),
      vat: asMoney('price', priced.vat.map((entry) => ({ ...entry }))),
      costAmount: asMoney('cost', version.costAmount),
      costComplete: priced.costComplete,
      marginAmount: marginAmount(version.marginAmount),
      marginPct: asMoney('margin', decimal(version.marginPct)),
      marginFloorPct: asMoney('margin', decimal(version.marginFloorPct)),
      marginFloorBreached: asMoney('margin', version.marginFloorBreached),
      changeNote: version.changeNote,
      version: version.version,
      createdAt: toUtcIso(version.createdAt),
      updatedAt: toUtcIso(version.updatedAt),
    },
    lines: lines.map((line) => {
      const style = facts.styles.get(line.styleId)
      const colourway = facts.colourways.get(line.colourwayId)
      const revision = line.styleRevisionId ? facts.revisions.get(line.styleRevisionId) : undefined
      const certificates = facts.certificates.get(line.id)
      const money = pricedBySeq.get(line.seq)
      return {
        id: line.id,
        seq: line.seq,
        kind: line.kind,
        styleId: line.styleId,
        style: { code: style?.code ?? '', name: style?.name ?? '', status: style?.status ?? 'ARCHIVED' },
        styleRevisionId: line.styleRevisionId,
        styleRevision: revision ? { revision: revision.revision, status: revision.status } : null,
        colourwayId: line.colourwayId,
        colourway: { code: colourway?.code ?? '', name: colourway?.name ?? '' },
        description: line.description,
        note: line.note,
        quantity: line.quantity,
        listUnitPrice: asMoney('price', decimal(line.listUnitPrice)),
        unitPrice: asMoney('price', decimal(line.unitPrice)!),
        discountPct: asMoney('price', money?.discountPct ?? null), // B-CP-012: a percent of the price is a price
        netAmount: asMoney('price', line.netAmount),
        vatRatePct: line.vatRatePct?.toFixed(2) ?? null,
        vatNature: line.vatNature,
        vatAmount: asMoney('price', line.vatAmount),
        unitCost: asMoney('cost', decimal(line.unitCost)),
        baseSize: line.kind === 'MADE_TO_MEASURE' ? line.baseSize : null,
        costAmount: asMoney('cost', line.costAmount),
        costComplete: line.costAmount !== null,
        // B-W2b-330: a fee has no cost sheet, so nothing is missing.
        costMissing: line.kind === 'FEE' ? [] : line.styleRevisionId === null ? [{ code: 'NO_REVISION', ...inWords('The style has no version to cost it from.', 'Il prodotto non ha una versione su cui calcolare il costo.') }] : snapshotMissing(line.costSnapshot),
        costByHand: handCostOf(line.costSnapshot) !== null,
        costRough: snapshotStandard(line.costSnapshot) && !keptStandard(line.costSnapshot) && handCostOf(line.costSnapshot) === null,
        costSnapshot: asMoney('cost', (line.costSnapshot ?? null) as Record<string, unknown> | null),
        marginAmount: marginAmount(line.marginAmount),
        marginPct: asMoney('margin', decimal(line.marginPct)),
        belowFloor: asMoney('margin', money?.belowFloor ?? false),
        sizes: line.sizes.map((row) => ({
          size: row.size,
          quantity: row.quantity,
          unitPrice: asMoney('price', row.unitPrice),
          certificate: { ...(certificates?.get(row.size) ?? CERTIFICATE_NOT_REQUIRED) },
        })),
        version: line.version,
      }
    }),
    approval: {
      needed: priced.approvalNeeded,
      // Said before a cost is written by hand: another person looks at it before it goes, or nobody else may.
      another: version.status === 'DRAFT' && me !== null && [...(await marginApproversOf(db, quote, now))].some((person) => person !== me),
      marginFloorPct: asMoney('margin', priced.marginFloorPct),
      discountLimitPct: priced.discountLimitPct,
      rules: priced.rules.map((rule) => ({ ...rule, lines: [...rule.lines] })),
      requests: await Promise.all(approvals.map(async (row) => ({ ...approvalViewOf(row), yourCost: row.status === 'PENDING' && me !== null && (await costHeldFor(db, row, quote, now)).includes(me) }))),
      alone,
    },
    issues,
    canAskApproval,
    sendBlockers: sendBlockers(issues, version.status, priced.approvalNeeded),
    // B-TH-078
    madeFrom: sources.madeFrom,
    order: sources.order,
    // B-CQ-031
    fromPortalOrder: sources.fromPortalOrder,
  }
}

export type QuoteDetail = Awaited<ReturnType<typeof quoteDetail>>

/**
 * The record as this caller may read it: without the cost grain, no margin AMOUNT (net − margin is the cost), so the
 * margin grain alone shows percentages against the floor, never a cost (design question S2, answer a).
 */
export function forCaller<Answer extends { quote: QuoteDetail }>(answer: Answer, grains: ReadonlySet<Grain>): Answer {
  // B-CP-012 (the money wall, Owner O1: Sales never sees a margin % or "under the floor"): an approval rule is itself a money
  // flag — the margin floor one is the margin grain's, the discount and amount limits the price grain's: a caller without the
  // grain does not read that the rule breaks (it still reads that an approval is needed, and the requests' own words).
  // owr-s4-ec (BLOCKS E28): SPECIAL_ITEM names the lines priced 0 — a price — the price grain's too.
  const hidden = new Set<string>([...(grains.has('margin') ? [] : ['MARGIN_FLOOR']), ...(grains.has('price') ? [] : ['DISCOUNT_LIMIT', 'AMOUNT_LIMIT', 'SPECIAL_ITEM'])])
  const shown = hidden.size === 0 ? answer : { ...answer, quote: { ...answer.quote, approval: { ...answer.quote.approval, rules: answer.quote.approval.rules.filter((rule) => !hidden.has(rule.reason)) } } as QuoteDetail }
  if (grains.has('cost')) return shown
  const { marginAmount: _version, ...current } = shown.quote.current
  const lines = shown.quote.lines.map(({ marginAmount: _line, ...line }) => line)
  return { ...shown, quote: { ...shown.quote, current, lines } as unknown as QuoteDetail }
}
