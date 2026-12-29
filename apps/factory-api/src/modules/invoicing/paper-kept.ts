import { z } from 'zod'
import type { Prisma } from '@nexus/factory-db'
import { DEPOSIT_STAYS, type CompanyLegal, type DocumentInput, type DocumentLanguage, type PaidBefore, type PostalAddress } from '@nexus/factory-domain/documents/model'
import { companyAsIssued, printedAddressOf, withRegisterEntry, type BillTo } from '@nexus/factory-domain/invoicing/document'
import { asMoney, money } from '@nexus/factory-domain/money/marked'
import { isPaymentMethod, PAYMENT_METHODS, termsNameIn } from '@nexus/factory-domain/sales/terms/terms'
import type { CommandTx } from '../../core/command'
import { companyLegalIn } from '../../platform/documents/documents'
import { paperBrandingOf, type Dress } from '../../platform/documents/looks/in-use'
import { orderLinesPrinted } from '../sales/configurator/printed'
import type { InvoiceSeller } from '@nexus/factory-domain/invoicing/document'
import { companyAccount } from '../sales/deposits/deposits'
import { paidBeforeOf } from './deposit-paid'
import { lineKeysOf, paperFactsOf } from './paper-facts'
import type { InvoiceRow, LineRow, Reader } from './store'
import { storedSourceOf } from './terms'

/**
 * What an issued invoice's paper said on its day (Invoice.paperKept), beside its look, its words and its own columns: the company as it
 * printed itself, its colour and logo files, the account to pay to, the terms in words, where the goods went and how, and what each
 * line says from other records. A paper is made once, right after the issue, and that file stays as it is. It is made later when the
 * file store did not answer that day, or when the tax office refused the file and it is corrected: a company that moved, changed its
 * colours or its bank in between prints it with the same words and in the same look all the same. The program that paints it may be
 * another one by then: that is not kept.
 *
 * Written once, inside the issue, and frozen with the rest of the invoice. An invoice from before this was kept (null) takes today's,
 * but never another seat or tax number than its own seller's (companyAsIssued); what that seller does not say is the company's of today.
 * No amount is in it but what the customer had paid before on deposits without an invoice of their own (`paidBefore`).
 */

const text = z.string().nullable()
const place = z.object({ name: text.optional(), line1: z.string(), line2: text.optional(), postalCode: z.string(), city: z.string(), province: text.optional(), country: z.string() })
const option = z.object({ group: z.string(), value: z.string(), text: text.optional(), colour: text.optional(), material: text.optional() })
/** What a line says from other records: the colour's and the order's names, the delivery note, the customs code, the options sold. */
const keptLine = z.object({ key: z.string(), colour: text, hsCode: text, ddtNumber: text, orderNumber: text, counts: z.boolean(), options: z.object({ it: z.array(option), en: z.array(option) }) })
const kept = z.object({
  v: z.literal(1),
  company: z.object({
    legalName: z.string(),
    tradeName: text,
    address: place.nullable(),
    country: text,
    vatNumber: text,
    fiscalCode: text,
    reaOffice: text,
    reaNumber: text,
    shareCapital: text,
    currency: z.string(),
    soleShareholder: z.boolean().nullable(),
    inLiquidation: z.boolean().nullable(),
    pec: text,
    documentFooter: text,
  }),
  colour: text,
  logoFileId: text,
  logoDarkFileId: text,
  bank: z.object({ accountHolder: z.string(), iban: text, accountNumber: text.optional(), bic: text, bankName: text }).nullable(),
  /** The terms by name, with where they came from: a correction may give the invoice other ones. */
  terms: z.object({ source: z.string(), it: text, en: text }),
  /** Deposits paid before the invoice (deposit-paid.ts); absent: none. */
  paidBefore: z.array(z.object({ day: z.string(), amountMinor: money.price(z.number().int()), takenOff: z.boolean(), stays: z.enum(DEPOSIT_STAYS).optional() })).optional(),
  deliverTo: place.nullable(),
  sent: z.object({ day: text, courier: text, tracking: text }).nullable(),
  /** By what each line bills (factory-domain ownWordKeys): a correction may write the lines again. */
  lines: z.array(keptLine),
})
export type KeptPaper = z.infer<typeof kept>

/** What was kept, read back; null: nothing, or nothing this can read. */
export function keptPaperOf(value: unknown): KeptPaper | null {
  const read = kept.safeParse(value)
  return read.success ? read.data : null
}

/** The deposits the paper took off or named on its day. */
export const paidBeforeKept = (was: KeptPaper): PaidBefore[] => (was.paidBefore ?? []).flatMap(({ day, amountMinor, takenOff, stays }) => (amountMinor === undefined ? [] : [{ day, amountMinor, takenOff, ...(stays ? { stays } : {}) }]))

/** The printed name of an invoice's payment terms: its library entry's in the paper's language, else the way it is paid; null: none. */
export async function termsWordsOf(db: Reader, paymentTerms: unknown, language: DocumentLanguage): Promise<string | null> {
  const source = storedSourceOf(paymentTerms)
  if (source?.kind === 'TERMS') {
    const terms = await db.paymentTerms.findUnique({ where: { id: source.termsId }, select: { name: true, nameI18n: true } })
    return terms ? termsNameIn(terms, language) : null
  }
  return source && isPaymentMethod(source.method) ? PAYMENT_METHODS[source.method][language] : null
}

const sourceKey = (paymentTerms: unknown): string => {
  const source = storedSourceOf(paymentTerms)
  return source ? Object.entries(source).filter(([key]) => key !== 'iban').map(([key, value]) => `${key}=${value ?? ''}`).sort().join('|') : ''
}

/** The buyer's seat as a paper's address. */
export const seatOf = (billTo: BillTo): PostalAddress => printedAddressOf(billTo.address)

/** Inside the issue: what its paper says beside the invoice's own columns, as it is now. */
export async function paperAtIssue(tx: CommandTx, invoice: Pick<InvoiceRow, 'id' | 'companyId' | 'buyerPartyId' | 'docType' | 'currency' | 'grossTotal' | 'salesOrderId'>, lines: readonly LineRow[], now: { readonly billTo: BillTo; readonly paymentTerms: unknown }): Promise<Prisma.InputJsonObject> {
  const company = (await companyLegalIn(tx, invoice.companyId))!
  const facts = await paperFactsOf(tx, invoice.id, lines, seatOf(now.billTo))
  const sold = lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : []))
  const [it, en] = [await orderLinesPrinted(tx, sold, 'it'), await orderLinesPrinted(tx, sold, 'en')]
  const keys = lineKeysOf(lines)
  const paid = await paidBeforeOf(tx, invoice, lines)
  const said: KeptPaper = {
    v: 1,
    company: { ...company, tradeName: company.tradeName ?? null, country: company.country ?? null, soleShareholder: company.soleShareholder ?? null, inLiquidation: company.inLiquidation ?? null, pec: company.pec ?? null, documentFooter: company.documentFooter ?? null },
    ...(await paperBrandingOf(tx, invoice.companyId)),
    bank: await companyAccount(tx, invoice.companyId),
    terms: { source: sourceKey(now.paymentTerms), it: await termsWordsOf(tx, now.paymentTerms, 'it'), en: await termsWordsOf(tx, now.paymentTerms, 'en') },
    ...(paid.length > 0 ? { paidBefore: paid.map((entry) => ({ ...entry, amountMinor: asMoney('price', entry.amountMinor) })) } : {}),
    deliverTo: facts.deliverTo,
    sent: facts.sent,
    lines: lines.map((line, index) => {
      const { colour = null, hsCode = null, ddtNumber = null, orderNumber = null, counts } = facts.lines[index]!
      const of = line.salesOrderLineId ?? ''
      return { key: keys[index]!, colour, hsCode, ddtNumber, orderNumber, counts: counts !== false, options: { it: it.get(of) ?? [], en: en.get(of) ?? [] } }
    }),
  }
  return JSON.parse(JSON.stringify(said)) as Prisma.InputJsonObject
}

/**
 * The account an invoice's paper says to pay to: as kept, else the company's of today. The account the invoice's own terms name (a correction
 * makes them again): its bank and its holder are the kept account's, or today's.
 */
export async function accountOf(db: Reader, invoice: Pick<InvoiceRow, 'companyId' | 'paymentTerms'>, was: KeptPaper | null): Promise<KeptPaper['bank']> {
  const today = await companyAccount(db, invoice.companyId)
  if (!was) return today
  const compact = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase()
  const asked = ((invoice.paymentTerms as { installments?: { iban?: string | null }[] } | null)?.installments ?? []).map((part) => part.iban).find((iban): iban is string => typeof iban === 'string' && iban !== '')
  return asked ? ([was.bank, today].find((account) => account?.iban && compact(account.iban) === compact(asked)) ?? was.bank) : was.bank
}

/** The terms in words, the account, the place and the way of the goods: as kept, else as they are now. */
export async function paperSaid(
  db: Reader,
  invoice: Pick<InvoiceRow, 'companyId' | 'paymentTerms'>,
  was: KeptPaper | null,
  language: DocumentLanguage,
  now: { readonly deliverTo: DocumentInput['deliverTo']; readonly sent: DocumentInput['sent'] },
): Promise<{ readonly termsWords: string | null; readonly bank: KeptPaper['bank']; readonly deliverTo: DocumentInput['deliverTo']; readonly sent: DocumentInput['sent'] }> {
  const bank = await accountOf(db, invoice, was)
  if (!was) return { termsWords: await termsWordsOf(db, invoice.paymentTerms, language), bank, ...now }
  return { termsWords: was.terms.source === sourceKey(invoice.paymentTerms) ? was.terms[language] : await termsWordsOf(db, invoice.paymentTerms, language), bank, deliverTo: was.deliverTo, sent: was.sent as DocumentInput['sent'] }
}

/** What an issued invoice's paper wears, whenever it is made: the look it was issued with, on the company of that day. */
export function dressAsIssued(found: { readonly lookId: string | null; readonly kept: KeptPaper | null; readonly seller: InvoiceSeller }): Dress {
  const { kept: was, seller } = found
  return {
    lookId: found.lookId,
    asIssued: {
      // (A register entry that was empty on that day is the company's of today: without one no paper can be made.)
      company: (today) => withRegisterEntry(was ? companyAsIssued(was.company as CompanyLegal, seller, true) : companyAsIssued(today, seller, false), today),
      branding: was ? { colour: was.colour, logoFileId: was.logoFileId, logoDarkFileId: was.logoDarkFileId } : null,
    },
  }
}
