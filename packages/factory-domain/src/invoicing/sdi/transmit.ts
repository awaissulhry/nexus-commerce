import type { BusinessDate } from '../../core/time'
import { fifteenthOfNextMonth } from '../fatturapa/format'

/**
 * By when the file of an issued invoice is at the tax office, pure. An immediate invoice: some days after the goods left, or after its own
 * day when no delivery note stands on it (12 unless the company's adviser says another number: CompanyEInvoiceSettings.sendWithinDays). A
 * monthly one: the 15th of the month after its goods. A person reads the day; nothing here stops anything.
 */
export const SEND_WITHIN_DAYS = Object.freeze({ usual: 12, least: 1, most: 30 })

const DAY_MS = 86_400_000
const plus = (day: BusinessDate, days: number): BusinessDate => new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10)

export function transmitBy(invoice: { readonly docType: string; readonly issueDate: BusinessDate; readonly leftOn: readonly BusinessDate[] }, days: number): BusinessDate {
  const left = [...invoice.leftOn].sort()
  if (invoice.docType === 'TD24' && left.length > 0) return fifteenthOfNextMonth(left.at(-1)!)
  const from = invoice.docType === 'TD01' && left[0] && left[0] < invoice.issueDate ? left[0] : invoice.issueDate
  return plus(from, days)
}

/** Why an issued invoice is not at the tax office: no connection; nobody asked for it at the press; or what the connection said. */
export const NOT_AT_TAX_OFFICE = ['NO_LINK', 'NOT_ASKED', 'NOT_SENT'] as const
export type NotAtTaxOffice = (typeof NOT_AT_TAX_OFFICE)[number]
