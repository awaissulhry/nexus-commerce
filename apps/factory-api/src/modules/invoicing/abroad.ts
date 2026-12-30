import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { type IssueProblem } from '@nexus/factory-domain/invoicing/checks'
import { ISSUE_QUESTIONS, problemSaid } from '@nexus/factory-domain/invoicing/questions'
import { countryOfCompany, goodsStartMissing, goodsStartProblem, importVatIn, isAbroadCompany, isTaxName } from '@nexus/factory-domain/tax/abroad'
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

type Places = Pick<FactoryClient | CommandTx, 'company' | 'shipment' | 'site'>
const countryIn = (address: unknown): string | null => (address as { country?: string | null } | null)?.country?.trim() || null

/** What the places these shipments left from say against the company's country; a place without a country is named too. */
async function startsOf(db: Places, companyId: string, shipments: Prisma.ShipmentWhereInput): Promise<{ readonly elsewhere: Issue[]; readonly unsaid: Issue[]; readonly shipped: boolean }> {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { country: true, address: true } })
  const home = countryOfCompany({ country: company.country, address: company.address as { country?: string | null } | null })
  const rows = await db.shipment.findMany({ where: { AND: [{ companyId }, shipments] }, select: { site: { select: { name: true, address: true } } } })
  return {
    elsewhere: rows.flatMap((row) => goodsStartProblem(home, countryIn(row.site.address)) ?? []),
    unsaid: rows.flatMap((row) => (countryIn(row.site.address) === null ? [goodsStartMissing(row.site.name)] : [])),
    shipped: rows.length > 0,
  }
}

/** From a company outside Italy: refuses shipped goods that start in another country than its own, or from a place without one (tax/abroad). */
export async function refuseOtherStart(db: Places, companyId: string, shipmentIds: readonly string[]): Promise<void> {
  if ((await sellerAbroadOf(db, companyId)) === null) return
  const { elsewhere, unsaid } = await startsOf(db, companyId, { id: { in: [...shipmentIds] } })
  const issues = [...elsewhere, ...unsaid]
  if (issues.length > 0) throw refusedFor(issues, issues[0]!.message)
}

const GOODS_SOLD: readonly string[] = ['TD01', 'TD24']
/**
 * The same question of every invoice of goods before it is issued, however it was made: a company in Italy whose goods left from another
 * country goes on with a written reason (GOODS_START); one outside Italy stops. An invoice typed by hand names no shipment: of a company
 * outside Italy with a site in another country it asks for the reason.
 */
export async function goodsStartProblems(
  db: Places,
  invoice: { readonly companyId: string; readonly docType: string; readonly salesOrderId: string | null },
  lines: readonly { readonly ddtId: string | null; readonly salesOrderLineId: string | null }[],
  abroad: boolean,
): Promise<IssueProblem[]> {
  if (!GOODS_SOLD.includes(invoice.docType)) return []
  const some = <T>(values: readonly (T | null)[]): T[] => [...new Set(values.filter((value): value is T => value !== null))]
  const ddts = some(lines.map((line) => line.ddtId))
  const loose = some(lines.map((line) => (line.ddtId === null ? line.salesOrderLineId : null)))
  const behind: Prisma.ShipmentWhereInput[] = [
    ...(ddts.length > 0 ? [{ ddts: { some: { id: { in: ddts } } } }] : []),
    ...(loose.length > 0 ? [{ shippedAt: { not: null }, lines: { some: { salesOrderLineId: { in: loose } } } }] : []),
    ...(ddts.length + loose.length === 0 && invoice.salesOrderId ? [{ shippedAt: { not: null }, salesOrderId: invoice.salesOrderId }] : []),
  ]
  const starts = behind.length > 0 ? await startsOf(db, invoice.companyId, { OR: behind }) : { elsewhere: [], unsaid: [], shipped: false }
  const said = (code: string, issues: readonly Issue[]): IssueProblem[] => once(issues).map((issue) => ({ code, path: issue.path, message: issue.message, ...(issue.words ? { said: issue.words } : {}) }))
  if (!abroad) return said('GOODS_START', starts.elsewhere)
  if (starts.shipped) return said('SELLER', [...starts.elsewhere, ...starts.unsaid])
  const company = await db.company.findUniqueOrThrow({ where: { id: invoice.companyId }, select: { country: true, address: true } })
  const home = countryOfCompany({ country: company.country, address: company.address as { country?: string | null } | null })
  const sites = await db.site.findMany({ where: { companyId: invoice.companyId, status: 'ACTIVE' }, select: { address: true } })
  return said('GOODS_START', sites.flatMap((site) => goodsStartProblem(home, countryIn(site.address)) ?? []))
}

export const HOME_RATE_CHANGED_PATH = 'company/homeTaxRatePct/CHANGED'
/** A draft made at a rate that is no longer the company's own: said before it goes out (a credit note keeps the rate of its invoice). */
export async function homeRateProblems(db: Pick<FactoryClient | CommandTx, 'company'>, invoice: { readonly companyId: string; readonly docType: string }, lines: readonly { readonly vatRatePct: { toFixed(places: number): string }; readonly vatLegalRef: string | null }[]): Promise<IssueProblem[]> {
  if (invoice.docType === 'TD04') return []
  const now = (await sellerAbroadOf(db, invoice.companyId))?.homeTaxRatePct ?? null
  const old = lines.find((line) => line.vatLegalRef !== null && isTaxName(line.vatLegalRef) && line.vatRatePct.toFixed(2) !== now)
  return old ? [{ code: 'LINE', path: HOME_RATE_CHANGED_PATH, ...inWords(`This draft counts ${old.vatRatePct.toFixed(2)} % tax; the company's rate is ${now === null ? 'not typed' : `${now} %`} now. Make the draft again.`, `Questa bozza conta il ${old.vatRatePct.toFixed(2)} % di imposta; adesso la società ${now === null ? 'non ha un’aliquota' : `ha il ${now} %`}. Fai di nuovo la bozza.`) }] : []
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
export const BANK_MISSING: IssueProblem = Object.freeze(problemSaid('BANK_MISSING', 'company/bank', ISSUE_QUESTIONS.bankMissing))

/** The same thing once, however many lines say it. */
const once = (issues: readonly Issue[]): Issue[] => [...new Map(issues.map((issue) => [`${issue.path}|${issue.message}`, issue])).values()]

/** A refusal that carries each field it is about, in its answer too: the page can lead to it. */
export function refusedFor(issues: readonly Issue[], fallback: string): DomainError {
  const named = once(issues)
  return new DomainError('conflict', named.length === 1 ? named[0]!.message : fallback, named)
}
