/** A claim asks the goods' price without VAT; the supplier's credit note gives it back with VAT, at the invoice's own rate. */
export function claimWithVat(net: number, invoice: { readonly netTotal: number; readonly grossTotal: number }): number {
  if (invoice.netTotal === 0) return net
  return Math.round((net * Math.abs(invoice.grossTotal)) / Math.abs(invoice.netTotal))
}

/** Two sums of the same thing: the supplier rounds its lines, we ours. */
const ROUNDING = 2
export const creditSettles = (credit: number, asked: number): boolean => Math.abs(credit - asked) <= ROUNDING
