import { said } from '../core/errors'
import type { MinorUnits } from '../core/money'
import type { CheckResult } from '../core/overrides'
import type { PartyWarning } from '../parties/warnings'
import type { ViesState } from '../parties/vies'
import type { PartyTaxMode } from '../parties/tax'
import type { FatturaPaIssue } from './fatturapa/types'
import { type InvoiceDocType, type InvoiceTotals, type StoredTotals, totalsMatch } from './invoices'
import { documentCurrencyProblem } from './language-currency/language-currency'
import { ISSUE_QUESTIONS, ISSUE_STOPS, problemSaid, type Said } from './questions'

/**
 * The checks before an invoice is issued (A2 SCR-081 "Before you issue"; FIN-085 pre-check; FIN-098, FIN-099; art. 41
 * DL 331/1993; DPR 633/1972 art. 21, 26), pure: each problem in plain words, with where to fix it. The API answers 409
 * with these before it takes a number, and the issue command checks the money ones again under its locks (the
 * …_money_guards triggers hold them for every login). An empty list: the invoice may be issued.
 *
 *   PARTY_BLOCKED / PARTY_ARCHIVED   the customer is blocked (a credit decision; owr-ov-d1: a warning, ISSUE_WARNING_CODES) or archived
 *   PARTY_WARNING                    a warning of the customer's record that stops an invoice (blocksInvoice: no tax
 *                                    identity, no registered office, a name an e-invoice cannot carry)
 *   NO_VIES_PROOF                    a zero-rated line to an EU business without a current VIES proof
 *   VAT_CHANGED                      a line without VAT as for an EU business, to a customer that is none (any more)
 *   NO_LINES / TOTALS                no line, or totals that are not what the lines add up to
 *   PAYMENT_ACCOUNT / WORDS_ACCOUNT  an account that is not the company's: typed as the payment, or named in words the paper prints
 *   SELLER / BUYER                   the company's or the customer's data FatturaPA needs
 *   FATTURAPA                        what the FatturaPA builder refuses (SDI's own rules, offline)
 *   COLLECTIVE_LATE                  a collective invoice after the 15th of the next month: it is made an ordinary one
 *   DEPOSIT_*                        a TD02's deposit request: OPEN or PAID, its currency, never invoiced beyond its amount
 *   CURRENCY                         B-W2b-396 (FIN-063; W1 invoiced in euro only): a currency an e-invoice can print
 *                                    (ISO 4217, at most two decimals); its euro rate is the issue's (NO_RATE)
 */

/**
 * owr-ov-d1 (BLOCKS D54; the Owner 2026-12-04: "everything should be able to be overridden"): the problems that are WARNINGS of
 * the override kit, not stops — a blocked customer. Goods that left must be invoiced on time, and a credit note is owed
 * anyway: the invoice (or credit note) is issued with the person's reason (`override/PARTY_BLOCKED`, in the audit row).
 * owr-s2-ov3 (BLOCKS A17): PO_NUMBER_REQUIRED — an order of the invoice was made without the PO number its customer's terms want
 * (passed with a reason then): "Order N: the customer's PO number is still to follow", asked again here.
 * DEPOSIT_NOT_OFF — the deposit of its goods has an invoice of its own (or money that waits for one) and this invoice does not take it off:
 * the customer would be asked for it twice. A person may take it off the next invoice of the order instead: they say so.
 * DEPOSIT_TWICE — the deposit's own invoice, though the goods left or were invoiced before its money came.
 * TERMS_DIFFER — the orders of its goods were made with different payment terms, and one invoice falls due by one of them.
 * VAT_DIFFERS — Italian VAT although the order says VAT 0: the customer's VAT number is not proven now.
 * VAT_ZERO_HOME — VAT 0 on goods that were delivered in Italy: whether that is right is for the adviser; a person says why.
 * PRICE_ZERO — goods at a price of zero: a gift, or a price nobody typed.
 * GOODS_START: the goods left from another country than the one the company stands in: a question for the adviser, passed with a reason.
 * NO_TAX_NUMBER: a business customer of a company outside Italy without a tax number: a person says they have none, once for each customer.
 * BANK_MISSING: an invoice of a company outside Italy that names no account to pay to: said before the press, passed with a reason.
 */
export const ISSUE_WARNING_CODES: readonly string[] = Object.freeze(['PARTY_BLOCKED', 'PO_NUMBER_REQUIRED', 'DEPOSIT_NOT_OFF', 'DEPOSIT_TWICE', 'TERMS_DIFFER', 'PRICE_ZERO', 'VAT_DIFFERS', 'VAT_ZERO_HOME', 'BANK_MISSING', 'GOODS_START', 'NO_TAX_NUMBER'])

/** owr-ov-d1 (BLOCKS D54): the problems of an issue, split — the warnings the override kit passes, and the stops. */
export function issueStops<Problem extends IssueProblem>(problems: readonly Problem[]): { readonly stops: Problem[]; readonly warnings: CheckResult[] } {
  return {
    stops: problems.filter((problem) => !ISSUE_WARNING_CODES.includes(problem.code)),
    warnings: problems.filter((problem) => ISSUE_WARNING_CODES.includes(problem.code)).map((problem) => ({ code: problem.code, words: problem.message, ...(problem.said ? { said: problem.said } : {}), overridable: true })),
  }
}

export interface IssueProblem {
  readonly code: string
  /** Where to fix it: `party`, `party/taxIdentity`, `company/regimeFiscale`, `lines/2/vat`, `depositRequest`… */
  readonly path: string
  readonly message: string
  /** The sentence in both languages (./questions); absent: only the English one is there. */
  readonly said?: Said | undefined
}

export interface IssueFacts {
  readonly docType: InvoiceDocType
  readonly currency: string
  readonly party: { readonly status: string; readonly legalName: string }
  readonly taxMode: PartyTaxMode | null
  /** The customer's record warnings at the invoice date (parties/warnings). */
  readonly warnings: readonly PartyWarning[]
  /** Where the customer stands with VIES at the invoice date (parties/vies). */
  readonly vies: { readonly state: ViesState; readonly message: string }
  /** The lines' VAT: the Natura of each zero-rated line (null when taxable). */
  readonly lineNatures: readonly (string | null)[]
  readonly stored: StoredTotals
  /** The totals the lines compute now (null when a line cannot be computed: its problems are in `lineIssues`). */
  readonly computed: InvoiceTotals | null
  readonly lineIssues: readonly { readonly path: string; readonly message: string }[]
  /** The company's and the customer's data problems (sellerOf, billToOf). */
  readonly dataIssues: readonly { readonly path: string; readonly message: string }[]
  /** What the FatturaPA builder refuses, with a stand-in number (the real one is taken at issue). */
  readonly fatturaPa: readonly FatturaPaIssue[]
  /** TD02: its deposit request and the gross of its other issued TD02s (less their credit notes). */
  readonly deposit?: { readonly status: string; readonly currency: string; readonly amount: MinorUnits; readonly invoicedGross: MinorUnits } | null
}

/** Zero-rated codes that rest on the buyer's VIES registration (intra-EU goods; B2B services, art. 7-ter). */
const VIES_NATURES = new Set(['N3.2', 'N2.1'])

/** What the file refuses of our own company and the company's own check says already, by its name and with the way to its field: said once. */
const SAID_BY_NAME: Readonly<Record<string, string>> = Object.freeze({
  'seller.address.postcode': 'company/postalCode/WRONG',
  'seller.address.province': 'company/province',
  'seller.vatNumber': 'company/vatNumber/WRONG',
  'seller.fiscalCode': 'company/fiscalCode/WRONG',
})

export function issueProblems(facts: IssueFacts): IssueProblem[] {
  const problems: IssueProblem[] = []
  const add = (code: string, path: string, message: string) => problems.push({ code, path, message })
  const say = (code: string, path: string, said: Said) => problems.push(problemSaid(code, path, said))

  if (facts.party.status === 'BLOCKED') say('PARTY_BLOCKED', 'party', ISSUE_QUESTIONS.partyBlocked(facts.party.legalName, facts.docType))
  else if (facts.party.status === 'ARCHIVED') say('PARTY_ARCHIVED', 'party', ISSUE_STOPS.partyArchived(facts.party.legalName))
  for (const warning of facts.warnings.filter((entry) => entry.blocksInvoice)) add('PARTY_WARNING', `party/${warning.code}`, warning.message)

  if (facts.taxMode === 'EU_B2B' && facts.lineNatures.some((nature) => nature !== null && VIES_NATURES.has(nature)) && facts.vies.state !== 'VALID') {
    say('NO_VIES_PROOF', 'party/vies', ISSUE_STOPS.noViesProof(facts.vies))
  }

  // The tax details changed after the draft was made. (A credit note repeats the VAT of its invoice.)
  if (facts.taxMode !== null && facts.taxMode !== 'EU_B2B' && facts.docType !== 'TD04' && facts.lineNatures.includes('N3.2')) {
    say('VAT_CHANGED', 'party/taxIdentity', ISSUE_STOPS.vatChanged(facts.party.legalName))
  }

  const currencyProblem = documentCurrencyProblem(facts.currency)
  if (currencyProblem) add('CURRENCY', 'currency', currencyProblem)
  if (facts.stored.lines.length === 0) say('NO_LINES', 'lines', ISSUE_STOPS.noLines(facts.docType))
  for (const issue of facts.lineIssues) add('LINE', issue.path, issue.message)
  if (facts.computed !== null && facts.stored.lines.length > 0 && !totalsMatch(facts.stored, facts.computed)) {
    say('TOTALS', 'totals', ISSUE_STOPS.totals(facts.docType, facts.stored.grossTotal, facts.computed.grossTotal, facts.currency))
  }
  for (const issue of facts.dataIssues) add(issue.path.startsWith('company') ? 'SELLER' : 'BUYER', issue.path, issue.message)
  // The last day of a collective invoice has passed: said as what it is, with its own way out.
  for (const issue of facts.fatturaPa.filter((entry) => !facts.dataIssues.some((said) => said.path === SAID_BY_NAME[entry.path]))) add(issue.code === 'TD24_LATE' ? 'COLLECTIVE_LATE' : 'FATTURAPA', issue.path, said(`The e-invoice would be refused: ${issue.path} ${issue.message}.`, `Così la fattura elettronica verrebbe scartata: ${issue.path} ${issue.message}.`))

  if (facts.docType === 'TD02') {
    const deposit = facts.deposit
    if (!deposit) say('DEPOSIT_MISSING', 'depositRequest', ISSUE_STOPS.depositMissing)
    else {
      if (deposit.status !== 'OPEN' && deposit.status !== 'PAID') say('DEPOSIT_STATE', 'depositRequest', ISSUE_STOPS.depositState(deposit.status))
      if (deposit.currency !== facts.currency) say('DEPOSIT_CURRENCY', 'depositRequest', ISSUE_STOPS.depositCurrency(deposit.currency, facts.currency))
      if (deposit.invoicedGross + facts.stored.grossTotal > deposit.amount) {
        say('DEPOSIT_OVER_REQUEST', 'depositRequest', ISSUE_STOPS.depositOver(deposit.amount, deposit.invoicedGross, deposit.currency, facts.stored.grossTotal, facts.currency))
      }
      if (facts.stored.grossTotal <= 0) say('DEPOSIT_ZERO', 'totals', ISSUE_STOPS.depositZero)
    }
  }
  return problems
}
