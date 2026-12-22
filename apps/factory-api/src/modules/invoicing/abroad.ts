import type { FactoryClient } from '@nexus/factory-db'
import { DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { type IssueProblem } from '@nexus/factory-domain/invoicing/checks'
import { countryOfCompany, goodsStartProblem, importVatIn, isAbroadCompany } from '@nexus/factory-domain/tax/abroad'
import type { CommandTx } from '../../core/command'

/**
 * A company outside Italy where its invoices need it (the rules: factory-domain tax/abroad, invoicing/document): its country and the rate it
 * typed for a sale at home; null: the company is in Italy and nothing here is about it. Read on the client or inside a command.
 */
export interface SellerAbroad {
  readonly country: string
  readonly homeTaxRatePct: string | null
}

export async function sellerAbroadOf(db: Pick<FactoryClient | CommandTx, 'company'>, companyId: string): Promise<SellerAbroad | null> {
  const row = await db.company.findUnique({ where: { id: companyId }, select: { country: true, address: true, homeTaxRatePct: true } })
  if (!row) return null
  const place = { country: row.country, address: row.address as { country?: string | null } | null }
  return isAbroadCompany(place) ? { country: countryOfCompany(place), homeTaxRatePct: row.homeTaxRatePct?.toFixed(2) ?? null } : null
}

/** Refuses the shipped goods that start in another country than their company's: a case for the adviser (tax/abroad). */
export async function refuseOtherStart(db: Pick<FactoryClient | CommandTx, 'company' | 'shipment'>, companyId: string, shipmentIds: readonly string[]): Promise<void> {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { country: true, address: true } })
  const home = countryOfCompany({ country: company.country, address: company.address as { country?: string | null } | null })
  const starts = await db.shipment.findMany({ where: { id: { in: [...shipmentIds] } }, select: { site: { select: { address: true } } } })
  const issues = starts.flatMap((row) => goodsStartProblem(home, (row.site.address as { country?: string | null } | null)?.country) ?? [])
  if (issues.length > 0) throw refusedFor(issues, issues[0]!.message)
}

/** Where the customer of these lines pays import VAT (tax/abroad), by where the goods went; null: nowhere, or the company is in Italy. */
export async function importVatOf(db: Pick<FactoryClient | CommandTx, 'ddt'>, lines: readonly { readonly ddtId: string | null; readonly vatLegalRef: string | null }[], billTo: string | null): Promise<string | null> {
  const ddtId = lines.find((line) => line.ddtId)?.ddtId
  const went = ddtId ? await db.ddt.findUnique({ where: { id: ddtId }, select: { shipment: { select: { shipTo: true } } } }) : null
  return importVatIn(lines.map((line) => line.vatLegalRef), (went?.shipment?.shipTo as { country?: string | null } | null | undefined)?.country ?? billTo)
}

/** The companies of a list that are outside Italy. */
export async function companiesAbroad(db: Pick<FactoryClient | CommandTx, 'company'>, companyIds: Iterable<string>): Promise<ReadonlySet<string>> {
  const ids = [...new Set(companyIds)]
  const rows = ids.length === 0 ? [] : await db.company.findMany({ where: { id: { in: ids } }, select: { id: true, country: true, address: true } })
  return new Set(rows.filter((row) => isAbroadCompany({ country: row.country, address: row.address as { country?: string | null } | null })).map((row) => row.id))
}

/** An invoice asks for money: without an account of the company its customer cannot pay, and an issued paper cannot be changed. Said before the press. */
export const BANK_MISSING: IssueProblem = Object.freeze({
  code: 'BANK_MISSING',
  path: 'company/bank',
  message: 'The invoice does not say where to pay: the company has no bank account yet. Type its IBAN, or the account number with the bank.',
})

/** The same thing once, however many lines say it. */
const once = (issues: readonly Issue[]): Issue[] => [...new Map(issues.map((issue) => [`${issue.path}|${issue.message}`, issue])).values()]

/** A refusal that carries each field it is about, in its answer too: the page can lead to it. */
export function refusedFor(issues: readonly Issue[], fallback: string): DomainError {
  const named = once(issues)
  return new DomainError('conflict', named.length === 1 ? named[0]!.message : fallback, named)
}
