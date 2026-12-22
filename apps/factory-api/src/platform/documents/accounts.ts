import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

/**
 * The bank accounts that are the company's own, as stored (upper case, no gaps): the one its customers pay to (Company, changed only
 * with companies.bank.manage and a fresh code) and its open accounts at a bank. What a person types on a paper or an invoice names no
 * other (./looks/looks.ts, modules/invoicing/terms.ts). Read in the office or system scope.
 */
export async function companyAccountsOf(db: Pick<FactoryClient | CommandTx, 'company' | 'bankAccount'>, companyId: string): Promise<string[]> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { iban: true } })
  const accounts = await db.bankAccount.findMany({ where: { companyId, active: true }, select: { iban: true } })
  return [...new Set([company?.iban, ...accounts.map((account) => account.iban)].flatMap((iban) => (iban ? [iban.replace(/\s+/g, '').toUpperCase()] : [])))]
}
