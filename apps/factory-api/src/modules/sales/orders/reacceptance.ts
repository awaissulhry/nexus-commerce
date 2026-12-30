import { said } from '@nexus/factory-domain/core/errors'
import { namedFor } from '../../../platform/portal/product-name'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { ApprovalLocale } from '@nexus/factory-domain/approvals-out/kinds'
import { amendmentDiff } from '@nexus/factory-domain/sales/amendments/amendments'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { SnapshotLine } from '@nexus/factory-domain/sales/amendments/amendments'
import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import { SECOND_FIRST_WORDS } from '@nexus/factory-domain/sales/order-price/second-first'
import { isGoodsLine, priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { orderEndedWords, words, type RecordAdapter } from '../../../platform/approvals-out/adapter'
// B-W2b-309
import { businessDate } from '@nexus/factory-domain/core/time'
import { formatDate, formatMoney } from '@nexus/factory-domain/documents/format'
import { NO_PRICES_WORDS } from '../order-price/ask'
import { pricesIn } from '../order-price/shown'
import { diffView } from './amend'
import { priceYesOpen } from '../orders-depth/approval'
import { withdrawPriceQuestions } from './ask-revised'
import { typedPricesOf } from '../order-price/with-vat'
import { reasonFor } from '../../../platform/audit/money-changes'
import { askedForWords, reasonForCustomer } from '@nexus/factory-domain/sales/amendments/reasons' // B-OL-004
import { acceptedAndNow, asksItself } from '@nexus/factory-domain/sales/amendments/waiting' // s2-lines-tabs
import { ASKED_FOR_ACTION, namedByAsk, openRevisedAsks, waitingChangesOf, type ChangeRow } from './waiting-changes'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The customer's re-acceptance of a revised order (B-W2b-184; SAL-222; W2a's SalesOrderAmendment, B-W2a-30: an amendment
 * that asks the customer — B-OL-005: the office's tick, else a total that went up — sets `reacceptanceNeeded` and the order's
 * `reapprovalNeededAt`). The office asks it with an
 * approval request of kind REVISED_ORDER on the amendment (platform/approvals-out); the customer reads the order line by
 * line, old → new, with its own prices (the price grain: the link's, the portal person's) and accepts it as it stands or
 * refuses it with its words (a change is a new amendment). Asked only on the order's LATEST amendment that still waits.
 * s2-lines-tabs: the latest alone does not say what is accepted with it: of three prices typed one after the other the page showed the
 * last. It shows the order as the customer accepted it last → as this version has it, every waiting change together (./waiting-changes.ts).
 * What it names is kept at the ask (onAsked: `orders.yesAskedFor`), because a yes is a yes to what was named, its fees with it: an ask
 * from before this rule shows its own version only, as it did, and its yes counts for that version only.
 *
 * The answer, settled in the tenant's system scope (the partner role reads neither the amendment nor writes the order):
 * accepted → the order's wait is cleared (`reapprovalNeededAt` null, its version + 1, audited on the order) when this is
 * still its latest amendment; refused → the wait stays and the office decides (a new amendment, or the order as it was).
 */

const RECORD = 'SalesOrderAmendment'
type Client = FactoryClient | CommandTx

const AMENDMENT = {
  id: true,
  orderId: true,
  revision: true,
  reacceptanceNeeded: true,
  order: { select: { id: true, number: true, companyId: true, partyId: true, status: true, currency: true, taxMode: true, reapprovalNeededAt: true } },
} as const

async function latestRevision(client: Client, orderId: string): Promise<number> {
  const latest = await client.salesOrderAmendment.findFirst({ where: { orderId }, orderBy: { revision: 'desc' }, select: { revision: true } })
  return latest?.revision ?? 0
}

// B-W2b-309 (SAL-219, SAL-221) --------------------------------------------------------------------------------------------
/**
 * The priced parts, the fee and the extra deposit of a priced change, as facts the customer reads (its own prices: `priceFacts`, the price grain). The parts
 * and the fee are kept without VAT; a private customer reads what they pay (`vatOnTop`, percent), as every price of the page.
 */
async function pricedFacts(client: Client, row: Pick<ChangeRow, 'priceDeltaLines' | 'feeAmount' | 'depositRequestId'>, currency: string, vatOnTop: string | null, locale: ApprovalLocale) {
  const language = locale === 'it' ? 'it' : 'en'
  const money = (amount: number) => formatMoney(amount, currency, language)
  const theirs = (amount: number) => (vatOnTop === null ? amount : new Dec(amount).times(new Dec(vatOnTop).plus(100)).dividedBy(100).toDecimalPlaces(0, Dec.ROUND_HALF_UP).toNumber())
  const parts = Array.isArray(row.priceDeltaLines) ? (row.priceDeltaLines as { label: string; amount: number }[]) : []
  const facts = parts.map((part) => ({ label: words(locale, 'Prezzo della modifica', 'Price of the change'), value: `${part.label}: ${part.amount > 0 ? '+' : ''}${money(theirs(part.amount))}` }))
  if (row.feeAmount !== null) facts.push({ label: words(locale, 'Costo della modifica', 'Change fee'), value: money(theirs(row.feeAmount)) })
  if (row.depositRequestId) {
    const deposit = await client.depositRequest.findUnique({ where: { id: row.depositRequestId }, select: { amount: true, dueDate: true } })
    if (deposit) facts.push({ label: words(locale, 'Acconto aggiuntivo', 'Extra deposit'), value: `${money(deposit.amount)} · ${words(locale, 'entro il', 'by')} ${formatDate(businessDate(deposit.dueDate, 'UTC'), language)}` })
  }
  return facts
}

/**
 * The price of every line of this version, also of a line it left as it was: the yes to it is a yes to every price of the order (order-price/facts),
 * so every price is on the page. A line that has none yet says so.
 */
async function pricesOf(client: Client, lines: readonly SnapshotLine[], nameOf: (line: SnapshotLine) => string, currency: string, locale: ApprovalLocale) {
  const left = lines.flatMap((line) => {
    const pieces = line.quantity - (line.closedShortQuantity ?? 0)
    return isGoodsLine(line) && pieces > 0 ? [{ line, pieces }] : []
  })
  const none = left.filter(({ line }) => samePrice(line.unitPrice, '0')).map(({ line }) => line.id)
  const free = new Set(none.length === 0 ? [] : (await client.salesOrderLine.findMany({ where: { id: { in: none }, priceToFollow: false, unitPrice: 0 }, select: { id: true } })).map((line) => line.id))
  const shown = pricesIn(currency, locale)
  return left.map(({ line, pieces }) => {
    const bySize = line.sizes.some((size) => size.unitPrice !== null && !samePrice(size.unitPrice, line.unitPrice))
    // Every price of the line is said: also of the pieces whose size is still to come, and when some were closed short (nobody knows of which size).
    const rest = line.quantity - line.sizes.reduce((sum, size) => sum + size.quantity, 0)
    const sizes = [...line.sizes.map((size) => ({ size: size.size, pieces: size.quantity, price: size.unitPrice ?? line.unitPrice })), ...(rest > 0 ? [{ size: words(locale, 'taglia da definire', 'size to come'), pieces: rest, price: line.unitPrice }] : [])]
    const value = none.includes(line.id) && !free.has(line.id) && !bySize
      ? `${pieces} × ${words(locale, 'prezzo da definire', 'price to come')}`
      : bySize && line.closedShortQuantity !== null
        ? `${pieces}: ${sizes.map((size) => `${shown.money(new Dec(size.price))} (${sizeShown(size.size)})`).join(' · ')}`
        : shown.line(pieces, line.unitPrice, bySize ? sizes : null)
    return { label: nameOf(line), value }
  })
}

/** Our own second person is asked about the price first (or said no to it): the customer is not asked now. */
async function secondFirst(client: Client, orderId: string): Promise<string | null> {
  const open = await priceYesOpen(client, orderId)
  return open && SECOND_FIRST_WORDS[open].en
}

export const REACCEPTANCE_ADAPTER: RecordAdapter = Object.freeze<RecordAdapter>({
  recordType: RECORD,
  kinds: ['REVISED_ORDER'],
  view: ORDERS_VIEW,
  ask: ORDERS_MANAGE,
  async read(client, recordId) {
    const row = await client.salesOrderAmendment.findUnique({ where: { id: recordId }, select: AMENDMENT })
    if (!row) return null
    const { order } = row
    const latest = await latestRevision(client, order.id)
    // B-OL-005 (order lines plan D3): a change asks the customer only when the office ticked it (else when the total went up).
    // owr-s2-9 G2: a change saved without the tick is asked too once the office pressed "Ask <customer> to accept" (./ask-acceptance.ts
    // set the order's reapprovalNeededAt: the order waits) — the amendment row is append-only, the order's mark says it.
    const held = !row.reacceptanceNeeded && order.reapprovalNeededAt === null
      ? said(`Version ${row.revision} was saved without asking the customer to accept it again.`, `La versione ${row.revision} è stata salvata senza chiedere al cliente di accettarla di nuovo.`)
      : row.revision !== latest
        ? said(`Version ${row.revision} is not the order's latest (${latest}): ask on the latest.`, `La versione ${row.revision} non è l’ultima dell’ordine (${latest}): chiedi sull’ultima.`)
        : order.reapprovalNeededAt === null
          ? said(`${order.number} waits for no re-acceptance any more.`, `${order.number} non aspetta più un sì del cliente.`)
          : order.status === 'CLOSED' || order.status === 'CANCELLED'
            ? `${order.number} is ${order.status.toLowerCase()}.`
            : await secondFirst(client, order.id)
    return { companyId: order.companyId, siteId: null, partyId: order.partyId, label: { it: `${order.number} · versione ${row.revision}`, en: `${order.number} · version ${row.revision}` }, held, thread: { type: 'SalesOrder', id: order.id } }
  },
  async fileRecords(client, recordId) {
    const row = await client.salesOrderAmendment.findUnique({ where: { id: recordId }, select: { orderId: true } })
    return row ? [{ type: 'SalesOrder', id: row.orderId }] : []
  },
  async askedAgain(client, request) {
    const row = await client.salesOrderAmendment.findUnique({ where: { id: request.recordId }, select: { orderId: true } })
    return row !== null && (await openRevisedAsks(client, row.orderId)).length > 0
  },
  async content(client, request, locale: ApprovalLocale) {
    const row = await client.salesOrderAmendment.findUnique({ where: { id: request.recordId }, select: AMENDMENT })
    if (!row) return { facts: [], revisedOrder: null }
    const names = (await namedByAsk(client, row.orderId)).get(request.id)
    const all = (await waitingChangesOf(client, row.orderId, row.revision)).waiting
    const waiting = names ? all : all.filter((change) => change.revision === row.revision)
    const ends = acceptedAndNow(waiting)
    if (!ends) return { facts: [], revisedOrder: null }
    const standing = names ? waiting.filter((change) => names.includes(change.revision)) : waiting
    const diff = amendmentDiff(ends.accepted, ends.now)
    const { vatOnTop } = await typedPricesOf(client, { id: row.order.id, withVat: priceBasisOf(row.order.taxMode) === 'GROSS' })
    const styleIds = [...new Set([...diff.lines, ...ends.now.lines].map((line) => line.styleId))]
    const colourwayIds = [...new Set([...diff.lines, ...ends.now.lines].map((line) => line.colourwayId))]
    const styles = await namedFor(client, await client.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } }), locale)
    const colourways = await client.colourway.findMany({ where: { id: { in: colourwayIds } }, select: { id: true, code: true, name: true } })
    // The names the change above it is told with.
    const nameOf = (line: SnapshotLine): string =>
      [styles.find((style) => style.id === line.styleId)?.name || styles.find((style) => style.id === line.styleId)?.code || line.description, colourways.find((colourway) => colourway.id === line.colourwayId)?.name].filter(Boolean).join(' · ')
    // B-OL-004 (order lines plan D2): an automatic reason (nobody typed one) is the office's, never the customer's to read.
    // Nor is the reason typed on a change that asked it for nothing (a split, fewer pieces): an office remark, shown only because an older
    // change still waits.
    const typed = [...new Set(standing.filter((change) => asksItself(change, waiting)).map((change) => reasonForCustomer(change.reason)).filter((reason) => reason !== ''))].join(' · ')
    const ofMoney = standing.some((change) => reasonFor(change, false).reasonHeld)
    return {
      facts: [
        { label: words(locale, 'Ordine', 'Order'), value: row.order.number, ownOrder: true }, // owr-s3-asks: "Your order 12"
        { label: words(locale, 'Versione', 'Version'), value: String(row.revision) },
        ...(typed === '' ? [] : [{ label: words(locale, 'Perché è cambiato', 'Why it changed'), value: typed, ...(ofMoney ? { typed: true } : {}) }]),
        { label: words(locale, 'Attenzione', 'Please note'), value: words(locale, "La vostra accettazione precedente decade se cambia il valore netto dell'ordine.", 'Your earlier acceptance ends if the net value changes.') },
      ],
      // B-W2b-309 (SAL-219, SAL-221): the price of a change after production started, and the extra deposit it asks (owr-s3-asks: apart).
      priceFacts: [...(await pricesOf(client, ends.now.lines, nameOf, row.order.currency, locale)), ...(await Promise.all(standing.map((change) => pricedFacts(client, change, row.order.currency, vatOnTop, locale)))).flat()],
      revisedOrder: {
        orderNumber: row.order.number,
        revision: row.revision,
        reason: typed, // B-OL-004: '' — no reason given
        reasonOfMoney: ofMoney,
        currency: row.order.currency,
        vatLater: ends.now.header.taxMode === null,
        diff: diffView(diff),
        styles: Object.fromEntries(styles.map((style) => [style.id, { code: style.code, name: style.name }])),
        colourways: Object.fromEntries(colourways.map((colourway) => [colourway.id, { code: colourway.code, name: colourway.name }])),
      },
    }
  },
  async answerHeld(client, request, locale) {
    const row = await client.salesOrderAmendment.findUnique({ where: { id: request.recordId }, select: { revision: true, order: { select: { id: true, status: true, reapprovalNeededAt: true } } } })
    if (!row) return words(locale, 'Questo ordine non è più disponibile.', 'This order is no longer available.')
    const ended = orderEndedWords(row.order.status, locale) // owr-s3-asks (N14 item 6)
    if (ended) return ended
    if (row.revision !== (await latestRevision(client, row.order.id))) return words(locale, "L'ordine è stato cambiato di nuovo: vi mandiamo la versione più recente da approvare.", 'The order was changed again: we will send you the newest version to approve.')
    if (row.order.reapprovalNeededAt === null) return words(locale, "Questo ordine non attende più la vostra conferma.", 'This order no longer waits for your confirmation.')
    return null
  },
  /** Its yes is a yes to every price of the order: a portal person who sees none does not say it for the others. */
  async answererHeld(_client, _request, who, locale) {
    return who.via === 'PORTAL' && !who.seesPrices ? NO_PRICES_WORDS[locale] : null
  },
  async onAsked(tools, request, putBackNow) {
    const row = await tools.tx.salesOrderAmendment.findUniqueOrThrow({ where: { id: request.recordId }, select: { orderId: true, revision: true } })
    // One order, one question: this version shows every price of the order (content) and its yes is a yes to them, so a question about the prices alone
    // (sales/order-price: on the order, or on the request it was made from) has nothing left to ask. Whoever asks, it is taken back here.
    await withdrawPriceQuestions(tools, row.orderId, row.revision, tools.context.audience === 'office' ? tools.context.actorId : null, 'en')
    const { waiting, putBack } = await waitingChangesOf(tools.tx, row.orderId, row.revision)
    const names = waiting.map((change) => change.revision).filter((revision) => !putBack.has(revision) && revision !== putBackNow)
    tools.audit({ action: ASKED_FOR_ACTION, recordType: 'SalesOrder', recordId: row.orderId, companyId: request.companyId, after: { approvalRequestId: request.id, amendmentId: request.recordId, revision: row.revision, names }, reason: askedForWords(names) })
  },
  async settle(tools, request) {
    if (request.status === 'REFUSED') {
      const row = await tools.tx.salesOrderAmendment.findUnique({ where: { id: request.recordId }, select: { orderId: true, revision: true, order: { select: { companyId: true } } } })
      if (row) tools.audit({ action: 'sales.reacceptanceRefused', recordType: 'SalesOrder', recordId: row.orderId, companyId: row.order.companyId, after: { revision: row.revision, approvalRequestId: request.id } })
      return { cleared: false }
    }
    const row = await tools.tx.salesOrderAmendment.findUnique({ where: { id: request.recordId }, select: { orderId: true, revision: true, order: { select: { companyId: true, reapprovalNeededAt: true } } } })
    if (!row || row.revision !== (await latestRevision(tools.tx, row.orderId))) return { cleared: false }
    const { count } = await tools.tx.salesOrder.updateMany({ where: { id: row.orderId, reapprovalNeededAt: { not: null } }, data: { reapprovalNeededAt: null, version: { increment: 1 }, updatedAt: tools.now } })
    tools.audit({
      action: 'sales.reaccepted',
      recordType: 'SalesOrder',
      recordId: row.orderId,
      companyId: row.order.companyId,
      before: { reapprovalNeededAt: row.order.reapprovalNeededAt?.toISOString() ?? null },
      after: { reapprovalNeededAt: null, revision: row.revision, approvalRequestId: request.id, byPartner: true },
    })
    return { cleared: count === 1 }
  },
})
