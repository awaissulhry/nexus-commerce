import type { BankDetails, FinanceSettings } from '../_shared/api'
import type { StepUpState } from '../_shared/hooks'
import type { FinanceAbilities, Phrase } from '../_shared/model'
import type { Loaded, Part } from '../invoices/record/record-model'
import type { CostingCardActions, CostingCardModel } from './costing/view/CostingCard'
import type { MoneyTopics } from './topics/api'
import type { TopicId } from './topics/model'
import type { TermsSectionActions, TermsSectionModel } from './terms/view/TermsSection'

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep): what invoicing reads per company (`GET /invoicing/settings`) needs
 * invoices.view (the API manifest). Without it the page shows its "forbidden" state at once and the read is not made: before, it went
 * out and came back 403.
 */
export function settingsReads(can: Pick<FinanceAbilities, 'viewInvoices'>): 'read' | 'held' {
  return can.viewInvoices ? 'read' : 'held'
}

/** SCR-083 — the finance settings' view model (FinanceSettingsView draws it and fetches nothing). */
export interface FinanceSettingsModel {
  prefix: string
  can: FinanceAbilities
  settings: Loaded<FinanceSettings>
  /** The company shown (several: the person picks). */
  companyId: string | null
  /** The company's bank account (companies.bank.view); null without the right. */
  bank: Part<BankDetails> | null
  /** The bank card is being edited. */
  editingBank: boolean
  /** Its form just closed: the keyboard goes back to "Edit". */
  bankClosed?: boolean
  busy: boolean
  notice: { tone: 'success' | 'warning' | 'danger' | 'info'; words: Phrase } | null
  bankProblem: Phrase | null
  stepUp: StepUpState
  /** B-W2a-80: the payment terms library (design sec:terms) and the costing method (sec:costing); null: not drawn. */
  terms?: TermsSectionModel | null
  costing?: CostingCardModel | null
  /** What is set and what is missing, topic by topic; null while it is read. */
  topics?: MoneyTopics | null
  /** That read failed (a `finance` key). */
  topicsProblem?: string | null
  /** The topic the address asks for (`?topic=`). */
  topic?: string | null
  /** Design cases: what the bank form holds typed. */
  draft?: { accountHolder?: string; iban?: string; accountNumber?: string; bic?: string; bankName?: string }
}

export interface BankInput {
  accountHolder: string
  iban: string
  /** In place of the IBAN, for a bank of a country without one. */
  accountNumber: string
  bic: string
  bankName: string
}

export interface FinanceSettingsActions {
  onRetry?: () => void
  onRetryBank?: () => void
  onCompany?: (companyId: string) => void
  onTopic?: (topic: TopicId) => void
  onEditBank?: (editing: boolean) => void
  /** True: saved. */
  onSaveBank?: (input: BankInput) => Promise<boolean>
  onDismissNotice?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
  /** B-W2a-80. */
  terms?: TermsSectionActions
  costing?: CostingCardActions
}

/** An IBAN as typed (spaces, lower case) as the API takes it; the problem as a message key, or null. */
export function ibanProblem(value: string): string | null {
  const compact = value.replace(/\s+/g, '').toUpperCase()
  if (compact === '') return null
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(compact)) return 'bank.problem.iban'
  // ISO 13616 check digits (mod 97 = 1).
  const moved = `${compact.slice(4)}${compact.slice(0, 4)}`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))
  let rest = 0
  for (const digit of moved) rest = (rest * 10 + Number(digit)) % 97
  return rest === 1 ? null : 'bank.problem.ibanCheck'
}

/** An IBAN read in groups of four. */
export const ibanGroups = (iban: string): string => iban.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim()
