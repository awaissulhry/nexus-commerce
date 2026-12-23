import { ACCOUNTING_RULES } from './accounting'
import { ADDRESS_RULES } from './addresses'
import { ANSWER_RULES } from './answers' // owr-s3-asks
import { CHANGE_REQUEST_RULES } from './change-requests'
import { HELD_ANSWER_RULES } from './held-answers'
import { RECORD_RULES } from './records'
import { PACKAGE_RULES } from './packages'
import { REPAIR_RULES } from './repairs'
// B-PR-31: a customer's own production (stage, health, hold, our urgency acts, a problem it reported answered; a gate and a final
// inspection at the level that shares them).
import { PRODUCTION_RULES } from './production'
// B-TH-011: a customer's requests (received, a question from us, declined; a catalogue order not accepted).
import { REQUEST_NEWS_RULES } from './requests'
import { RETURN_RULES } from './returns'
import { TASK_RULES } from './tasks'
import type { PartnerRule } from './types'

/**
 * The partner notification rules (B-W2b-167, PLT-148), one file per source. A portal step that tells partners of its own
 * records adds its file here, one line (a merge point).
 */
export const PARTNER_RULES: readonly PartnerRule[] = Object.freeze([
  // B-W2b-167: the one task list (a request opened, a reminder) and the W1/W2a records' news (orders, dates, shipped,
  // invoices, claims, our messages).
  ...TASK_RULES,
  ...RECORD_RULES,
  // B-W2b-183: the office's answer to a change or cancel request from the portal.
  ...CHANGE_REQUEST_RULES,
  // B-W2b-F15: our check of a delivery address the person added (approved, or refused with the reason).
  ...ADDRESS_RULES,
  // B-TH-011
  ...REQUEST_NEWS_RULES,
  // B-PR-31
  ...PRODUCTION_RULES,
  // owr-s3-asks (N14 items 4, 5): our answer to "I paid"; the file the customer asked us for.
  ...ANSWER_RULES,
  // An answer of the customer that waited its seconds and could not be given.
  ...HELD_ANSWER_RULES,
  // A customer's packages: our answer, on its way (instead of its shipment's own notice), arrived.
  ...PACKAGE_RULES,
  // A repaired garment goes back to its customer.
  ...REPAIR_RULES,
  // A customer's return: our yes with its day, our no, and what each piece gets after the check.
  ...RETURN_RULES,
  // A month was handed over: the company's accountant.
  ...ACCOUNTING_RULES,
])
