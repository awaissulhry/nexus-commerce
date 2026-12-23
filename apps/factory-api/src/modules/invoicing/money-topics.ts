import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { inItaly } from '@nexus/factory-domain/documents/legal'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { CURRENCIES_VIEW } from '@nexus/factory-domain/money/currency/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { dualThresholdMinor } from '@nexus/factory-domain/payables/proposal/approvals'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { effectiveSettings, switchBlockers } from '@nexus/factory-domain/receivables/ladder'
import { RECEIVABLES_REMINDERS_SWITCH, RECEIVABLES_SETTINGS_MANAGE, RECEIVABLES_VIEW } from '@nexus/factory-domain/receivables/permissions'
import { QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import { COMPANY_BANK_VIEW } from '@nexus/factory-domain/sales/deposits/permissions'
import { PAYMENT_TERMS_VIEW } from '@nexus/factory-domain/sales/terms/permissions'
import type { CommandCaller } from '../../core/command'
import { actorOf } from '../../core/context'
import { settingsRowOf, settingsRows } from '../receivables/store'
import { toleranceOf } from '../payments/write-offs/sums'
import { quoteRulesFor } from '../sales/quotes/rules'
import { officeContextOf } from './store'
import { taxOfficeOf } from './tax-office'

/**
 * GET /invoicing/settings/topics?companyId (invoices.view over the company): what is set once about a company's money, one short
 * fact for each topic, so the settings page can say what is ready and what is missing before a topic is opened. Read only; each
 * topic is changed by its own commands. A topic the reader has no right to read is null: the page leaves it out. Amounts carry
 * their grain. `taxOffice` is null for a company outside Italy: its paper is the invoice and no file goes anywhere.
 */
export async function moneyTopics(caller: CommandCaller, query: { readonly companyId: string }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const may = (permission: Permission): boolean => can(actor, permission, { companyId: query.companyId })
  if (!isUuid(query.companyId) || !may(INVOICES_VIEW)) throw new NotFoundError('Company not found.')
  return caller.withClient(async (db) => {
    const company = await db.company.findUnique({ where: { id: query.companyId }, select: { id: true, currency: true, country: true, address: true, iban: true, bankAccountNumber: true, bankName: true } })
    if (!company) throw new NotFoundError('Company not found.')
    const ofCompany = { OR: [{ companyId: company.id }, { companyId: null }] }
    const bank = may(COMPANY_BANK_VIEW) ? { set: company.iban !== null || company.bankAccountNumber !== null, bankName: company.bankName } : null
    const terms = may(PAYMENT_TERMS_VIEW) ? { active: await db.paymentTerms.count({ where: { ...ofCompany, status: 'ACTIVE' } }) } : null

    let reminders = null
    let differences = null
    if (may(RECEIVABLES_VIEW)) {
      const rows = await settingsRows(db, company.id)
      const effective = effectiveSettings(rows.company ? settingsRowOf(rows.company) : null, rows.tenant ? settingsRowOf(rows.tenant) : null)
      reminders = { on: effective.remindersEnabled, steps: effective.ladder.length, ready: switchBlockers(effective).length === 0, maySwitch: may(RECEIVABLES_REMINDERS_SWITCH), mayManage: may(RECEIVABLES_SETTINGS_MANAGE) }
      differences = { amount: asMoney('price', (await toleranceOf(db, company.id)).amount) }
    }

    let deposits = null
    if (may(QUOTES_VIEW)) {
      // The rules in force, as every new quote and order asks them: without a row of the company they are the app's own.
      deposits = { defaultPct: (await quoteRulesFor(db, company.id)).defaultDepositPct }
    }

    const codes = await db.taxCode.findMany({ where: { companyId: company.id, status: 'ACTIVE' }, select: { natura: true, verification: true } })
    const tax = { codes: codes.length, reasons: new Set(codes.flatMap((row) => (row.natura ? [row.natura] : []))).size, toConfirm: codes.filter((row) => row.verification === 'UNVERIFIED').length }

    const italian = inItaly({ country: company.country, address: company.address as unknown as PostalAddress | null })
    let taxOffice = null
    if (italian) {
      const accounts = await db.integrationAccount.findMany({ where: { provider: 'SDI', companyId: company.id, status: { not: 'DISABLED' } }, select: { mode: true, status: true } })
      const only = accounts.length === 1 ? accounts[0]! : null
      taxOffice = { linked: only !== null && only.status === 'ACTIVE', practice: only !== null && only.mode !== 'LIVE', accountant: (await taxOfficeOf(db, company.id)) === 'accountant' }
    }

    const currencies = may(CURRENCIES_VIEW) ? { base: company.currency, others: (await db.currency.findMany({ where: { companyId: company.id, active: true, code: { not: company.currency } }, select: { code: true }, orderBy: { code: 'asc' } })).map((row) => row.code) } : null
    const suppliers = may(PAYABLES_VIEW) ? { twoPeopleAbove: asMoney('cost', dualThresholdMinor(company.currency)), currency: company.currency } : null
    return { companyId: company.id, currency: company.currency, inItaly: italian, topics: { bank, terms, reminders, deposits, differences, tax, taxOffice, currencies, suppliers } }
  })
}
