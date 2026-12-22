import type { Translate } from '../../../lib/i18n/messages'
import type { Words } from './api'

/**
 * PR-28 (video dry run, Home › Approvals, a credit override's review: "creditHold Yes → No"): the field of a change row, and of
 * the re-check line, in words. The API labels a change's field with its kind's rule fact (factory-api platform/approvals/views.ts
 * labelOf); a change field that is no fact of its kind comes with no label — a credit override's hold (factory-domain
 * sales/credit OVERRIDE_CHANGES), a status, a purchase order's send words, a stock adjustment's figures, a decision for a customer.
 * Those are said here, from approvals-depth `changeField.<field>`. A field nobody named yet reads as a sentence
 * (`review.changeUnnamed`), never as its code (honest UI).
 *
 * Every change field the approval kinds write without a label (the vitest test reads them from the kinds' sources):
 *   CREDIT_OVERRIDE        creditHold
 *   PURCHASE_ORDER         status · confirmBy, mailSubject, mailMessage, mailCopies, changeNote, sentOutside, overridden (the send)
 *   STOCK_ADJUSTMENT       onHand, adjustment, unitCost
 *   CREDIT_WITHOUT_RETURN  disposition, creditWithoutReturn, creditAmount
 *   COUNT_VARIANCE         status, differences, differenceAmount
 *   MATERIAL_SUBSTITUTION  material, status
 *   SALES_ORDER_CHANGE     revision, netAmount, feeAmount
 *   COST_SHEET             state
 *   BRAND_OVERRIDE         act, status, answer, typedName, reason, reversed, overrideCodes, overrideReason, evidenceFileId
 *   the others             status
 */
export const CHANGE_FIELDS = Object.freeze([
  'creditHold',
  'status',
  'state',
  'revision',
  'netAmount',
  'feeAmount',
  'confirmBy',
  'mailSubject',
  'mailMessage',
  'mailCopies',
  'changeNote',
  'sentOutside',
  'overridden',
  'onHand',
  'adjustment',
  'unitCost',
  'disposition',
  'creditWithoutReturn',
  'creditAmount',
  'differences',
  'differenceAmount',
  'material',
  'act',
  'reversed',
  'reason',
  'answer',
  'typedName',
  'overrideCodes',
  'overrideReason',
  'evidenceFileId',
] as const)

const NAMED: ReadonlySet<string> = new Set(CHANGE_FIELDS)

/** True when the web has its own words for a change field (approvals-depth `changeField.<field>`). */
export const isNamedChangeField = (field: string): boolean => NAMED.has(field)

/**
 * A change's field in words, in sentence case: the API's label first, else the web's own words for it, else "Another detail of
 * the record" — never the field's code.
 */
export function changeFieldWords(field: string, label: Words | null | undefined, locale: string, t: Translate): string {
  const given = label ? (locale === 'it' ? label.it : label.en).trim() : ''
  const text = given || (NAMED.has(field) ? t(`changeField.${field}`) : t('review.changeUnnamed'))
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
}
