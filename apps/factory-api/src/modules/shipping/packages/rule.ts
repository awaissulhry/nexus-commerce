import type { FreightRule } from '@nexus/factory-domain/shipping/shipments/freight'
import { isPicture } from '@nexus/factory-domain/shipping-packages/picture'
import { PAYER_CHOICES, type PackageCourier, type PackagePayer, type PayerChoice } from '@nexus/factory-domain/shipping-packages/rules'
import { ruleFor, transportOf, type PackageRule, type PackageRuleRow, type Transport } from '@nexus/factory-domain/shipping-packages/transport'
import { payerSaid, type PackageRow, type Reader, type StepRow } from './store'

/**
 * How packages are sent (factory-db PackageRule; rules factory-domain shipping-packages/transport): one row for a company, one for a
 * customer of it, the customer's winning field by field. The company's row holds the switch that shows packages to its customers in the
 * portal: off by default, and as long as it is off every portal route of packages answers "not open here". The office sets it in
 * ./rule-settings.ts.
 */

const RULE_SELECT = { id: true, partyId: true, portalOn: true, couriers: true, payer: true, transportPrice: true, justTell: true, floorAsksCustomer: true, version: true } as const

export type StoredRule = { id: string; partyId: string | null; portalOn: boolean; couriers: unknown; payer: PackagePayer | null; transportPrice: number | null; justTell: boolean | null; floorAsksCustomer: boolean | null; version: number }

export const namesIn = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : null)
export const rowOf = (row: StoredRule | null | undefined): PackageRuleRow | null =>
  row ? { couriers: namesIn(row.couriers), payer: row.payer, transportPrice: row.transportPrice, justTell: row.justTell, floorAsksCustomer: row.floorAsksCustomer } : null

export async function rowsOf(db: Reader, companyId: string, partyId: string | null): Promise<{ company: StoredRule | null; customer: StoredRule | null }> {
  const rows: StoredRule[] = await db.packageRule.findMany({ where: { companyId, OR: [{ partyId: null }, ...(partyId ? [{ partyId }] : [])] }, select: RULE_SELECT })
  return { company: rows.find((row) => row.partyId === null) ?? null, customer: partyId ? (rows.find((row) => row.partyId === partyId) ?? null) : null }
}

/** The rule of one customer, and whether its company shows packages in the portal. */
export async function ruleOf(db: Reader, companyId: string, partyId: string): Promise<PackageRule & { readonly portalOn: boolean }> {
  const { company, customer } = await rowsOf(db, companyId, partyId)
  return { ...ruleFor(rowOf(company), rowOf(customer)), portalOn: company?.portalOn ?? false }
}

/** The switch alone (the portal's frame asks it for the menu). */
export async function packagesOn(db: Reader, companyId: string): Promise<boolean> {
  return ((await db.packageRule.findFirst({ where: { companyId, partyId: null }, select: { portalOn: true } }))?.portalOn ?? false) === true
}

/**
 * Who pays the transport of a package and what the customer is shown before it sends. The site: the one that makes the pieces when all are
 * made at one, else the company's only one with shipping settings; no site: no freight rule. A price of the rule is in the company's
 * currency: for orders in another one no price is known.
 */
export async function transportFor(db: Reader, input: { readonly companyId: string; readonly partyId: string; readonly rule: PackageRule; readonly courier: PackageCourier; readonly salesOrderLineIds: readonly string[] }): Promise<Transport & { readonly currency: string }> {
  const company = await db.company.findUnique({ where: { id: input.companyId }, select: { currency: true } })
  const party = await db.party.findUnique({ where: { id: input.partyId }, select: { freightBilling: true, incoterm: true } })
  const lines = input.salesOrderLineIds.length > 0 ? await db.salesOrderLine.findMany({ where: { id: { in: [...new Set(input.salesOrderLineIds)] }, partyId: input.partyId }, select: { siteId: true, orderId: true } }) : []
  const orders = lines.length > 0 ? await db.salesOrder.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.orderId))] } }, select: { currency: true, netAmount: true } }) : []
  const made = [...new Set(lines.flatMap((line) => (line.siteId ? [line.siteId] : [])))]
  const settings = await db.shippingSettings.findMany({ where: { companyId: input.companyId, ...(made.length === 1 ? { siteId: made[0]! } : {}) }, select: { freightRule: true, freightAmount: true, freightFreeFrom: true }, take: 2 })
  const own = company?.currency ?? 'EUR'
  const currencies = [...new Set(orders.map((order) => order.currency))]
  const currency = currencies.length === 1 ? currencies[0]! : own
  const freight = settings.length === 1 ? { rule: settings[0]!.freightRule as FreightRule, amount: settings[0]!.freightAmount, freeFrom: settings[0]!.freightFreeFrom, currency: own } : null
  const rule = currency === own && currencies.length <= 1 ? input.rule : { ...input.rule, transportPrice: null }
  return {
    ...transportOf({
      rule,
      courier: input.courier,
      ownAccount: party?.freightBilling === 'COLLECT' || party?.freightBilling === 'THIRD_PARTY',
      incoterm: party?.incoterm ?? null,
      freight,
      orderCurrency: currencies.length > 1 ? '' : currency,
      ordersNet: orders.reduce((sum, order) => sum + order.netAmount, 0),
    }),
    currency,
  }
}

/**
 * The packages nobody said who pays the transport of: no rule, no terms of the customer, no freight of the site, and no word of the office with
 * its answer. The customer reads that we tell it, never that somebody pays; the office is asked with its yes.
 */
export async function payerOpenOf(db: Reader, place: { readonly companyId: string; readonly partyId: string }, facts: readonly { readonly pack: PackageRow; readonly steps: readonly StepRow[] }[]): Promise<ReadonlySet<string>> {
  const unsaid = facts.filter(({ pack, steps }) => pack.transportPrice === null && !payerSaid(steps))
  if (unsaid.length === 0) return new Set()
  const rule = await ruleOf(db, place.companyId, place.partyId)
  const open = new Set<string>()
  for (const { pack } of unsaid) if (!(await transportFor(db, { ...place, rule, courier: pack.courier, salesOrderLineIds: pack.lines.map((line) => line.salesOrderLineId) })).decided) open.add(pack.id)
  return open
}

/** Who the office said pays, the last time it was asked for this customer; null: never. An answer that was taken back does not count. */
export async function lastPayerOf(db: Reader, place: { readonly companyId: string; readonly partyId: string }): Promise<PayerChoice | null> {
  const said = await db.packageStep.findMany({ where: { partyId: place.partyId, package: { companyId: place.companyId }, picture: { path: ['header', 'payerSaid'], equals: true } }, select: { id: true, picture: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 5 })
  if (said.length === 0) return null
  const undone = new Set((await db.packageStep.findMany({ where: { undoesId: { in: said.map((step) => step.id) } }, select: { undoesId: true } })).map((step) => step.undoesId))
  const last = said.find((step) => !undone.has(step.id))
  const payer = isPicture(last?.picture) ? last.picture.header.payer : null
  return PAYER_CHOICES.find((choice) => choice === payer) ?? null
}
