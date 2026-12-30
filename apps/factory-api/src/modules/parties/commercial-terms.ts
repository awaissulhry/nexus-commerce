import type { Prisma } from '@nexus/factory-db'
import { said, inWords, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { isCustomer, type PartyRole } from '@nexus/factory-domain/parties/rules'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { PRICE_LISTS_MANAGE } from '@nexus/factory-domain/sales/pricelists/permissions'
import type { PriceListKind } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { commercialTermsProblems, depositOf, instalmentsOf, invoiceTypePreset, termsSummary, type InvoiceTiming } from '@nexus/factory-domain/sales/terms/terms'
import { command, type CommandCaller, type CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { givePriceListInCommand } from '../sales/pricelists/assignments'
import { listCodesOf, listProblemFor } from '../sales/pricelists/lists'
import { LIST_COLUMNS, mayOnList, seesPriceList, whyNotGive } from '../sales/pricelists/store'
import { officeContextOf, type Reader } from '../sales/quotes/store'
import { termsForParty } from '../sales/terms/terms'
import { assertMayWrite, assertWritable, contextOf, mayWrite, readParty } from './store'

/**
 * A customer's commercial terms (B-W2a-19; SAL-012; design sales.customers record, Tax & terms › "Commercial terms":
 * "defaults copied to new quotes and orders"): the currency and language of its documents, its payment terms from the
 * library (FIN-075), its price list (SAL-165; a discount group is a GROUP list), its default deposit, how its goods are
 * invoiced (per shipment: an immediate invoice TD01; monthly: one deferred TD24), its Incoterms 2020 rule, preferred
 * carrier and minimum order (the price grain). Read with parties.view; changed with parties.manage on the customer
 * (giving it a price list also needs pricelists.manage on the list) in ONE command on the party: its version guards the
 * change and its bump locks the row; the terms' and the list's rows are then held FOR SHARE, so an archive waits and
 * counts this customer. The quote takes them when it is made (modules/sales/quotes quotes.ts).
 */

const COLUMNS = {
  id: true,
  code: true,
  companyId: true,
  roles: true,
  status: true,
  currency: true,
  language: true,
  paymentTerms: true,
  paymentTermsId: true,
  priceListId: true,
  defaultDepositPct: true,
  invoiceTiming: true,
  incoterm: true,
  preferredCarrierCode: true,
  minimumOrderAmount: true,
  version: true,
  createdAt: true,
} as const satisfies Prisma.PartySelect
type TermsPartyRow = Prisma.PartyGetPayload<{ select: typeof COLUMNS }>

/** The price lists a customer is priced from: its own, then those it falls back to (at most 8). */
async function chainOf(db: Reader, listId: string | null) {
  const chain: { id: string; code: string; name: string; kind: PriceListKind; currency: string; status: string; companyId: string | null }[] = []
  for (let id = listId; id !== null && chain.length < 8 && !chain.some((row) => row.id === id); ) {
    const row = await db.priceList.findUnique({ where: { id }, select: LIST_COLUMNS })
    if (!row) break
    chain.push({ id: row.id, code: row.code, name: row.name, kind: row.kind as PriceListKind, currency: row.currency, status: row.status, companyId: row.companyId })
    id = row.baseListId
  }
  return chain
}

// ---- F-CT-S5 (customer terms lane, S5): payment terms named — ONE helper for the commercial terms and the company terms ----

/** The columns of a payment terms row (the library, FIN-075) its label reads. */
export const PAYMENT_TERMS_LABEL_COLUMNS = {
  id: true,
  code: true,
  name: true,
  nameI18n: true,
  method: true,
  instalments: true,
  earlyPaymentDiscountPct: true,
  earlyPaymentDays: true,
  status: true,
  companyId: true,
} as const satisfies Prisma.PaymentTermsSelect
export type PaymentTermsLabelRow = Prisma.PaymentTermsGetPayload<{ select: typeof PAYMENT_TERMS_LABEL_COLUMNS }>

/** Payment terms as a customer's terms name them: code, name and its other languages, what they mean (IT, EN), the deposit. */
export interface PaymentTermsLabel {
  readonly id: string
  readonly code: string
  readonly name: string
  /** The name in other languages (`{ en: '…' }`), as the library keeps it; null: none. */
  readonly nameI18n: Record<string, string> | null
  readonly companyId: string | null
  readonly status: string
  readonly summary: { readonly it: string; readonly en: string }
  /** The deposit they ask on the order (its share and due days after acceptance); null: none. */
  readonly deposit: { readonly sharePct: string; readonly days: number } | null
}

/** The label of a payment terms row (the commercial terms' `paymentTerms`, the company terms' `inForce.paymentTerms`). */
export function paymentTermsLabel(row: PaymentTermsLabelRow): PaymentTermsLabel {
  const facts = { method: row.method, instalments: instalmentsOf(row.instalments), earlyPaymentDiscountPct: row.earlyPaymentDiscountPct === null ? null : decimalText(row.earlyPaymentDiscountPct.toString()), earlyPaymentDays: row.earlyPaymentDays }
  const names = row.nameI18n !== null && typeof row.nameI18n === 'object' && !Array.isArray(row.nameI18n) ? (row.nameI18n as Record<string, string>) : null
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameI18n: names,
    companyId: row.companyId,
    status: row.status,
    summary: { it: termsSummary(facts, 'it'), en: termsSummary(facts, 'en') },
    deposit: depositOf(facts.instalments),
  }
}

/** The commercial terms as the customer's card reads them (F-CT-S3: with whether `actor` may change them). */
export async function commercialTermsOf(db: Reader, partyId: string, actor: Actor) {
  const party: TermsPartyRow = await db.party.findUniqueOrThrow({ where: { id: partyId }, select: COLUMNS })
  const terms = party.paymentTermsId ? await db.paymentTerms.findUnique({ where: { id: party.paymentTermsId }, select: PAYMENT_TERMS_LABEL_COLUMNS }) : null
  const chain = await chainOf(db, party.priceListId)
  const group = chain.find((row) => row.kind === 'GROUP') ?? null
  return {
    partyId: party.id,
    code: party.code,
    companyId: party.companyId,
    currency: party.currency,
    language: party.language,
    paymentTermsId: party.paymentTermsId,
    paymentTerms: terms ? paymentTermsLabel(terms) : null, // F-CT-S5: the one label (now with nameI18n)
    /** The W1 printed text (used on its quotes when it has no library terms; its purchase orders as a supplier). */
    paymentTermsText: party.paymentTerms,
    priceListId: party.priceListId,
    priceList: chain[0] ?? null,
    /** The first GROUP list it is priced from (its own or one its list falls back to): its discount group. */
    discountGroup: group ? { id: group.id, code: group.code, name: group.name } : null,
    /** Its list and the lists it falls back to, in order. */
    priceChain: chain,
    defaultDepositPct: party.defaultDepositPct === null ? null : decimalText(party.defaultDepositPct.toString()),
    invoiceTiming: party.invoiceTiming as InvoiceTiming,
    /** The invoice its shipped goods get by default: TD01 per shipment, TD24 once a month. */
    invoiceTypePreset: invoiceTypePreset(party.invoiceTiming as InvoiceTiming),
    incoterm: party.incoterm,
    preferredCarrierCode: party.preferredCarrierCode,
    minimumOrderAmount: asMoney('price', party.minimumOrderAmount),
    version: party.version,
    // F-CT-S3 (customer terms lane): the PATCH's own rule as a boolean (parties.manage over the customer; a tenant-wide one
    // over every company) — the screen hides "Change terms…" without it. Whether the customer is archived is its state.
    mayChange: mayWrite(actor, PARTIES_MANAGE, party),
  }
}
export type CommercialTermsView = Awaited<ReturnType<typeof commercialTermsOf>>

/** GET /parties/:partyId/commercial-terms (parties.view). */
export async function getCommercialTerms(caller: CommandCaller, partyId: string): Promise<{ terms: CommercialTermsView }> {
  await readParty(caller, partyId)
  const actor = actorOf(contextOf(caller)) // F-CT-S3
  return caller.withClient(async (client) => ({ terms: await commercialTermsOf(client, partyId, actor) }))
}

export interface CommercialTermsBody {
  readonly version: number
  readonly currency?: string | undefined
  readonly language?: string | undefined
  readonly paymentTermsId?: string | null | undefined
  readonly priceListId?: string | null | undefined
  readonly defaultDepositPct?: string | null | undefined
  readonly invoiceTiming?: InvoiceTiming | undefined
  readonly incoterm?: string | null | undefined
  readonly preferredCarrierCode?: string | null | undefined
  readonly minimumOrderAmount?: number | null | undefined
}

const FIELDS = ['currency', 'language', 'paymentTermsId', 'priceListId', 'defaultDepositPct', 'invoiceTiming', 'incoterm', 'preferredCarrierCode', 'minimumOrderAmount'] as const
type Field = (typeof FIELDS)[number]

const fieldsOf = (row: TermsPartyRow) => ({
  currency: row.currency,
  language: row.language,
  paymentTermsId: row.paymentTermsId,
  priceListId: row.priceListId,
  defaultDepositPct: row.defaultDepositPct === null ? null : decimalText(row.defaultDepositPct.toString()),
  invoiceTiming: row.invoiceTiming as InvoiceTiming,
  incoterm: row.incoterm,
  preferredCarrierCode: row.preferredCarrierCode,
  minimumOrderAmount: row.minimumOrderAmount,
})
type Fields = ReturnType<typeof fieldsOf>

/** Audit values: the price list as `listId`, the minimum order with its grain. */
const auditOf = (fields: Fields) => ({
  currency: fields.currency,
  language: fields.language,
  paymentTermsId: fields.paymentTermsId,
  listId: fields.priceListId,
  defaultDepositPct: fields.defaultDepositPct,
  invoiceTiming: fields.invoiceTiming,
  incoterm: fields.incoterm,
  preferredCarrierCode: fields.preferredCarrierCode,
  minimumOrderAmount: markMoney('price', fields.minimumOrderAmount),
})

/** The price list given to this customer: visible, the caller may give it (pricelists.manage), active, of its company and currency. */
async function checkList(tx: CommandTx, context: OfficeContext, listId: string, party: { companyId: string | null; currency: string; code: string }): Promise<Issue | null> {
  const list = isUuid(listId) ? await tx.priceList.findUnique({ where: { id: listId }, select: LIST_COLUMNS }) : null
  const path = 'body/priceListId'
  if (!list || !(await seesPriceList(tx, actorOf(context), list.id))) return { path, ...inWords('Not a price list you may see.', 'Non è un listino che puoi vedere.') }
  if (!mayOnList(context, PRICE_LISTS_MANAGE, list.companyId)) return { path, ...inWords(`You may not give customers ${list.code}: that needs the right to keep price lists.`, `Non puoi dare ai clienti ${list.code}: ti serve il permesso di tenere i listini.`) }
  const refused = await whyNotGive(tx, actorOf(context), list)
  if (refused) return { path, message: refused }
  const problem = listProblemFor(list, party)
  return problem ? { path, message: problem } : null
}

/** PATCH /parties/:partyId/commercial-terms (parties.manage): the fields sent, with the party's version. */
export async function updateCommercialTerms(caller: CommandCaller, partyId: string, body: CommercialTermsBody, idempotencyKey?: string): Promise<{ terms: CommercialTermsView }> {
  const context = officeContextOf(caller)
  const seen = await readParty(caller, partyId)
  assertMayWrite(context, PARTIES_MANAGE, seen)
  assertWritable(seen.status)
  const sent = FIELDS.filter((field) => body[field] !== undefined)
  if (sent.length === 0) throw new ValidationError('Nothing to change.', [{ path: 'body', ...inWords('Send at least one field.', 'Cambia almeno un campo.') }], 'Non c’è niente da cambiare.')
  const problems = commercialTermsProblems(body).map((issue) => ({ path: `body/${issue.path}`, message: issue.message }))
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'The commercial terms are not valid.', problems, problems.length === 1 ? undefined : 'Le condizioni commerciali non vanno bene.')
  if (body.paymentTermsId) await termsForParty(caller, body.paymentTermsId, seen.companyId, 'body/paymentTermsId')

  const { result } = await command(caller, { name: 'parties.setCommercialTerms', idempotencyKey, input: { partyId, ...body }, record: { type: 'Party', id: partyId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const row = await tx.party.findUniqueOrThrow({ where: { id: partyId }, select: COLUMNS })
    assertWritable(row.status as never)
    if (!isCustomer(row.roles as PartyRole[])) throw new InvalidStateError(`${row.code} is not a customer: commercial terms are a customer's (give it the customer or brand role first).`, `${row.code} non è un cliente: le condizioni commerciali sono dei clienti (prima dagli il ruolo di cliente o di marchio).`)
    const before = fieldsOf(row)
    const next: Fields = {
      currency: body.currency ?? before.currency,
      language: body.language ?? before.language,
      paymentTermsId: body.paymentTermsId === undefined ? before.paymentTermsId : body.paymentTermsId,
      priceListId: body.priceListId === undefined ? before.priceListId : body.priceListId,
      defaultDepositPct: body.defaultDepositPct === undefined ? before.defaultDepositPct : body.defaultDepositPct === null ? null : decimalText(body.defaultDepositPct),
      invoiceTiming: body.invoiceTiming ?? before.invoiceTiming,
      incoterm: body.incoterm === undefined ? before.incoterm : body.incoterm,
      preferredCarrierCode: body.preferredCarrierCode === undefined ? before.preferredCarrierCode : body.preferredCarrierCode === null ? null : body.preferredCarrierCode.trim(),
      minimumOrderAmount: body.minimumOrderAmount === undefined ? before.minimumOrderAmount : body.minimumOrderAmount,
    }
    const changed = FIELDS.filter((field: Field) => String(next[field]) !== String(before[field]))
    // The rows it now names, held until the commit (an archive of them waits, then counts this customer).
    if (next.paymentTermsId !== null && changed.includes('paymentTermsId')) {
      await tx.$queryRaw`SELECT id FROM "PaymentTerms" WHERE id = ${next.paymentTermsId}::uuid FOR SHARE`
      const terms = await tx.paymentTerms.findUnique({ where: { id: next.paymentTermsId }, select: { status: true, code: true } })
      if (terms?.status !== 'ACTIVE') throw new ValidationError(`${terms?.code ?? 'These terms'} were just archived.`, [{ path: 'body/paymentTermsId', ...inWords('Archived payment terms.', 'Termini di pagamento archiviati.') }], 'Questi termini di pagamento sono appena stati archiviati: scegline altri.')
    }
    if (next.priceListId !== null && (changed.includes('priceListId') || changed.includes('currency'))) {
      await tx.$queryRaw`SELECT id FROM "PriceList" WHERE id = ${next.priceListId}::uuid FOR SHARE`
      const issue = changed.includes('priceListId')
        ? await checkList(tx, context, next.priceListId, { companyId: row.companyId, currency: next.currency, code: row.code })
        : (async () => {
            const list = await tx.priceList.findUniqueOrThrow({ where: { id: next.priceListId! }, select: LIST_COLUMNS })
            const problem = list.currency === next.currency ? null : said(`${row.code} is priced from ${list.code} (${list.currency}): give it a list in ${next.currency} with its new currency.`, `${row.code} ha i prezzi del listino ${list.code} (${list.currency}): con la nuova valuta dagli un listino in ${next.currency}.`)
            return problem ? { path: 'body/currency', message: problem } : null
          })()
      const found = await issue
      if (found) throw new ValidationError(found.message, [found])
    }
    // B-W2b-16: the customer's list history follows its list (from today; one change per day).
    if (changed.includes('priceListId')) {
      const codes = await listCodesOf(tx, [before.priceListId, next.priceListId].filter((id): id is string => id !== null))
      await givePriceListInCommand(tools, { id: row.id, code: row.code, priceListId: before.priceListId, createdAt: row.createdAt }, next.priceListId, (id) => codes.get(id) ?? id)
    }
    if (changed.length > 0) {
      await tx.party.update({
        where: { id: partyId },
        data: {
          currency: next.currency,
          language: next.language,
          paymentTermsId: next.paymentTermsId,
          priceListId: next.priceListId,
          defaultDepositPct: next.defaultDepositPct,
          invoiceTiming: next.invoiceTiming,
          incoterm: next.incoterm,
          preferredCarrierCode: next.preferredCarrierCode,
          minimumOrderAmount: next.minimumOrderAmount,
          updatedAt: now,
        },
        select: { id: true },
      })
    }
    tools.audit({ action: 'parties.setCommercialTerms', recordType: 'Party', recordId: partyId, companyId: row.companyId, before: auditOf(before), after: auditOf(next) })
    if (changed.length > 0) tools.emit({ type: 'party.updated', subject: partyId, companyId: row.companyId, payload: { partyId, code: row.code, fields: [...changed] } })
    return { terms: await commercialTermsOf(tx, partyId, actorOf(context)) } // F-CT-S3: the answer says mayChange too
  })
  return result
}
