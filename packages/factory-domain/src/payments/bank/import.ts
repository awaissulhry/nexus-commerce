import { saidAlways } from '../../core/errors'
import type { MinorUnits } from '../../core/money'
import type { BusinessDate } from '../../core/time'
import { isValidIban } from '../../tax/tax-ids'
import { BANK_LINE_PROBLEM_WORDS, fingerprints, periodOf, type BankFormat, type BankLineProblem, type ParsedLine, type ParsedStatement } from '../bank-formats/statement'

/**
 * Importing a bank statement (B-W2b-393; FIN-130; design finance.bank pop:import "file → column mapping → dry run (new,
 * duplicate refused) → Apply"), pure: which format a file is, which of the company's accounts it is for, and what each
 * line becomes — NEW (imported), DUPLICATE (the account has it already: never imported again; two equal lines of one file are two lines, statement.ts)
 * or ERROR (it cannot be read: imported only when the person says to leave those lines out). The dry run and the import
 * answer the same verdicts; the import writes the NEW lines of one statement in one command, and the database's unique
 * key (account, fingerprint) refuses a duplicate that slipped in meanwhile.
 */

/** The file kinds and types a statement is stored as (platform/files KIND_RULES), by format. Kept ten years. */
export const STATEMENT_FILES: Readonly<Record<BankFormat, { readonly kind: 'FISCAL_ARCHIVE' | 'DOCUMENT' | 'ATTACHMENT'; readonly contentType: string; readonly extensions: readonly string[] }>> = Object.freeze({
  CAMT053: { kind: 'FISCAL_ARCHIVE', contentType: 'application/xml', extensions: ['.xml', '.camt', '.053'] },
  CSV: { kind: 'DOCUMENT', contentType: 'text/csv', extensions: ['.csv', '.txt'] },
  XLSX: { kind: 'DOCUMENT', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensions: ['.xlsx'] },
  OFX: { kind: 'ATTACHMENT', contentType: 'text/plain', extensions: ['.ofx', '.qfx'] },
})

/** How long a statement file is kept (an accounting record: c.c. art. 2220). */
export const STATEMENT_RETENTION_YEARS = 10

/** The format a file name says, or null. */
export function formatOfName(name: string): BankFormat | null {
  const lower = name.trim().toLowerCase()
  for (const [format, file] of Object.entries(STATEMENT_FILES) as [BankFormat, (typeof STATEMENT_FILES)[BankFormat]][]) {
    if (file.extensions.some((extension) => lower.endsWith(extension))) return format
  }
  return null
}

/** Why a line of the bank is put away: a cost of the bank itself (money out), or money that is no invoice of ours (a salary, a tax, an own transfer). */
export const BANK_LINE_ASIDES = ['BANK_COST', 'NOT_OURS'] as const
export type BankLineAside = (typeof BANK_LINE_ASIDES)[number]

/** Why an import (or its dry run) is refused, by code. */
export const IMPORT_REFUSALS = [
  'FORMAT_UNKNOWN',
  'FILE_NOT_READY',
  'NOT_A_STATEMENT_FILE',
  'FILE_USED',
  'ACCOUNT_NEEDED',
  'NO_ACCOUNT',
  'ACCOUNT_TO_CONFIRM',
  'ACCOUNT_NOT_YOURS_TO_ADD',
  'ACCOUNT_OF_ANOTHER_COMPANY',
  'ACCOUNT_UNKNOWN',
  'ACCOUNT_DIFFERS',
  'ACCOUNT_OFF',
  'CURRENCY_DIFFERS',
  'MAPPING_INCOMPLETE',
  'NOTHING_NEW',
  'LINES_UNREADABLE',
  'CHANGED_SINCE_DRY_RUN',
] as const
export type ImportRefusal = (typeof IMPORT_REFUSALS)[number]

export const IMPORT_REFUSAL_WORDS: Readonly<Record<ImportRefusal, string>> = Object.freeze({
  FORMAT_UNKNOWN: saidAlways('Say which format the file is: camt.053 (XML), CSV, Excel (XLSX) or OFX.', 'Scegli che tipo di file è: camt.053 (XML), CSV, Excel (XLSX) o OFX.'),
  FILE_NOT_READY: saidAlways('The file is not ready: finish the upload, or upload it again.', 'Il file non è ancora pronto: aspetta che arrivi, o portalo di nuovo.'),
  NOT_A_STATEMENT_FILE: saidAlways('This file was not uploaded as a bank statement of this company.', 'Questo file non è un estratto conto di questa società.'),
  FILE_USED: saidAlways('This file is imported already.', 'Questo file è già stato letto.'),
  ACCOUNT_NEEDED: saidAlways("The file names no account: choose the company's bank account it is for.", 'Nel file non c’è il conto: scegli il conto della società.'),
  NO_ACCOUNT: saidAlways("The file names no account, and the company's settings hold none: write the company's bank account in the settings first.", 'Nel file non c’è il conto, e nelle impostazioni della società non ce n’è uno: prima scrivi lì il conto bancario.'),
  ACCOUNT_TO_CONFIRM: saidAlways("The file is from an account the company does not have here yet: say that it is the company's own.", 'Il file è di un conto che qui la società non ha ancora: di’ che è suo.'),
  ACCOUNT_NOT_YOURS_TO_ADD: saidAlways("This account is new here, and customers may be asked to pay to an account of the company: who may change the company's bank account says yes to it, with a fresh code.", 'Questo conto è nuovo, e i clienti potrebbero pagare lì: dice di sì chi può cambiare il conto della società, con un codice nuovo.'),
  ACCOUNT_OF_ANOTHER_COMPANY: saidAlways('The file is from an account of another company of yours: import it there.', 'Il file è di un conto di un’altra tua società: portalo lì.'),
  ACCOUNT_UNKNOWN: saidAlways("The file is for an account the company does not have (or has switched off): add the account first, or check the file.", 'Il file è di un conto che la società non ha, o che è spento: prima aggiungi il conto, o controlla il file.'),
  ACCOUNT_DIFFERS: saidAlways('The file is for another account than the one chosen.', 'Il file è di un conto diverso da quello scelto.'),
  ACCOUNT_OFF: saidAlways('The account chosen is switched off: nothing is imported into it.', 'Il conto scelto è spento: lì non entra niente.'),
  CURRENCY_DIFFERS: saidAlways("The file is in another currency than the account's.", 'Il file ha una valuta diversa da quella del conto.'),
  MAPPING_INCOMPLETE: saidAlways('Map the columns of the booking date and of the amount (or of money in and money out) first.', 'Prima di’ quale colonna è la data e quale è l’importo (o le entrate e le uscite).'),
  NOTHING_NEW: saidAlways('Every line of this file is imported already: nothing new to import.', 'Tutte le righe di questo file ci sono già: non c’è niente di nuovo.'),
  LINES_UNREADABLE: saidAlways('Some lines cannot be read: fix the column mapping, or import without them.', 'Alcune righe non si leggono: correggi le colonne, o vai avanti senza.'),
  CHANGED_SINCE_DRY_RUN: saidAlways('The lines changed since the dry run (another import took some): run the dry run again.', 'Le righe sono cambiate dopo la prova: un altro file ne ha portate alcune. Fai di nuovo la prova.'),
})

export interface AccountFacts {
  readonly id: string
  readonly iban: string
  readonly currency: string
  readonly active: boolean
}

/** An account the company does not have here yet: a person says that it is the company's own, and it is made with the import. */
export type AskedAccount = Pick<AccountFacts, 'iban' | 'currency'>

/**
 * The account a statement is for: the one the file names (its IBAN, a live account of the company), checked against the
 * one chosen when both are given; the chosen one when the file names none. A file of an account the company does not have here, and a
 * company's first file that names none (then it is `own`, the account of its settings), asks (`asks`). A refusal code otherwise.
 */
export function accountFor(statement: Pick<ParsedStatement, 'iban' | 'currency'>, accounts: readonly AccountFacts[], chosenId: string | null, own: AskedAccount | null = null): { account: AccountFacts } | { asks: AskedAccount } | { refusal: ImportRefusal } {
  const chosen = chosenId === null ? null : (accounts.find((account) => account.id === chosenId) ?? null)
  if (chosenId !== null && !chosen) return { refusal: 'ACCOUNT_UNKNOWN' }
  let account: AccountFacts | null = chosen
  if (statement.iban !== null) {
    const named = accounts.find((entry) => entry.iban === statement.iban && entry.active) ?? null
    if (chosen && chosen.iban !== statement.iban) return { refusal: 'ACCOUNT_DIFFERS' }
    if (!named && !chosen) {
      if (accounts.some((entry) => entry.iban === statement.iban)) return { refusal: 'ACCOUNT_OFF' }
      return isValidIban(statement.iban) ? { asks: { iban: statement.iban, currency: statement.currency ?? own?.currency ?? 'EUR' } } : { refusal: 'ACCOUNT_UNKNOWN' }
    }
    account = chosen ?? named
  }
  if (!account) {
    if (accounts.some((entry) => entry.active)) return { refusal: 'ACCOUNT_NEEDED' }
    if (!own) return { refusal: 'NO_ACCOUNT' }
    if (accounts.some((entry) => entry.iban === own.iban)) return { refusal: 'ACCOUNT_OFF' }
    return statement.currency !== null && statement.currency !== own.currency ? { refusal: 'CURRENCY_DIFFERS' } : { asks: own }
  }
  if (!account.active) return { refusal: 'ACCOUNT_OFF' }
  if (statement.currency !== null && statement.currency !== account.currency) return { refusal: 'CURRENCY_DIFFERS' }
  return { account }
}

export const LINE_VERDICTS = ['NEW', 'DUPLICATE', 'ERROR'] as const
export type LineVerdict = (typeof LINE_VERDICTS)[number]

export interface JudgedLine extends ParsedLine {
  readonly fingerprint: string
  readonly verdict: LineVerdict
}

export interface ImportPlan {
  readonly lines: readonly JudgedLine[]
  readonly counts: Readonly<Record<LineVerdict, number>>
  /** What the NEW lines bring in and take out (minor units of the account's currency). */
  readonly totals: { readonly moneyIn: MinorUnits; readonly moneyOut: MinorUnits }
  /** The statement's days (all lines read), or null when no line has a day. */
  readonly period: { readonly start: BusinessDate; readonly end: BusinessDate } | null
}

/** Each line's verdict, against the fingerprints the account has already. */
export function planImport(statement: ParsedStatement, bankAccountId: string, known: ReadonlySet<string>, today: BusinessDate): ImportPlan {
  const prints = fingerprints(bankAccountId, statement.lines)
  const lines: JudgedLine[] = statement.lines.map((line, index) => {
    const fingerprint = prints[index]!
    const verdict: LineVerdict = line.problems.length > 0 ? 'ERROR' : known.has(fingerprint) ? 'DUPLICATE' : 'NEW'
    return { ...line, fingerprint, verdict }
  })
  const counts = { NEW: 0, DUPLICATE: 0, ERROR: 0 }
  let moneyIn = 0
  let moneyOut = 0
  for (const line of lines) {
    counts[line.verdict] += 1
    if (line.verdict === 'NEW' && line.amount !== null) {
      if (line.amount > 0) moneyIn += line.amount
      else moneyOut += -line.amount
    }
  }
  const readable = lines.filter((line) => line.verdict !== 'ERROR')
  return { lines, counts, totals: { moneyIn, moneyOut }, period: periodOf({ ...statement, lines: readable }, today) }
}

/** Why the plan cannot be imported as asked (null: it can). */
export function importRefusal(plan: ImportPlan, options: { readonly skipErrors: boolean }): ImportRefusal | null {
  if (plan.counts.ERROR > 0 && !options.skipErrors) return 'LINES_UNREADABLE'
  if (plan.counts.NEW === 0) return 'NOTHING_NEW'
  return null
}

/** A line problem with its words, for an answer. */
export const problemView = (code: BankLineProblem) => ({ code, words: BANK_LINE_PROBLEM_WORDS[code] })
