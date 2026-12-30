import type { FactoryClient } from '@nexus/factory-db'
import { strangeAccounts } from '@nexus/factory-domain/documents/look/accounts'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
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

type Words = readonly (string | null | undefined)[]

/**
 * The first account some words name that is none of the company's own, nor in `known`; null: they name none. Words for every company of the
 * business (`companyId` null) may name the account of any of them. However it is written: gaps and small letters do not matter.
 */
export async function strangeAccountIn(db: Pick<FactoryClient | CommandTx, 'company' | 'bankAccount'>, companyId: string | null, words: Words, known: readonly string[] = []): Promise<string | null> {
  const said = words.flatMap((text) => (text ? [text] : []))
  if (strangeAccounts(said, [], known).length === 0) return null
  const companies = companyId ? [companyId] : (await db.company.findMany({ select: { id: true } })).map((company) => company.id)
  const own: string[] = []
  for (const id of companies) own.push(...(await companyAccountsOf(db, id)))
  return strangeAccounts(said, own, known)[0] ?? null
}

/**
 * Words that go to customers name no account but the company's own; nobody writes another one, whatever their rights. A second account of the
 * company comes in with a statement file of its bank (a fresh code, and every Owner hears it): from then on it is its own. `known`: what stood
 * there before this person wrote.
 */
export async function refuseStrangeAccount(db: Parameters<typeof strangeAccountIn>[0], companyId: string | null, path: string, words: Words, known: readonly string[] = []): Promise<void> {
  const strange = await strangeAccountIn(db, companyId, words, known)
  if (strange) throw new ValidationError('These words name another bank account.', [{ path: `${path}/account`, ...inWords(`These words name another bank account (${strange}). What goes to customers names only the company's own.`, `Queste parole hanno un altro conto bancario (${strange}). Ciò che va ai clienti ha solo il conto della società.`) }])
}
