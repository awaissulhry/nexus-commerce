import type { ToInvoiceRow } from './api'

/** The rights behind the row, all of them: the read asks the first, the press the others, and its sum the last. */
export const TO_INVOICE_RIGHTS = ['invoices.view', 'invoices.manage', 'invoices.issue', 'money.price'] as const
export const readsToInvoice = (permissions: readonly string[]): boolean => TO_INVOICE_RIGHTS.every((right) => permissions.includes(right))

/** Where one press invoices it: its goods picked on the page Invoices; a draft that holds them already, on its own page. */
export const toInvoiceHref = (prefix: string, row: Pick<ToInvoiceRow, 'pick' | 'draftId'>): string =>
  row.draftId ? `${prefix}/finance/invoices/${encodeURIComponent(row.draftId)}` : `${prefix}/finance/invoices?tab=todo&pick=${encodeURIComponent(row.pick)}`
