import type { Prisma } from '@nexus/factory-db'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import type { FreightRule } from '@nexus/factory-domain/shipping/shipments/freight'
import type { PackageCourier, PackagePayer } from '@nexus/factory-domain/shipping-packages/rules'
import { courierNames, NO_RULE, ruleFor, transportOf, type PackageRule, type PackageRuleRow, type Transport } from '@nexus/factory-domain/shipping-packages/transport'
import { SHIPPING_SETTINGS_MANAGE, SHIPPING_SETTINGS_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { styleWall } from '../../product/styles/styles'
import { assertMay, mayOn, officeContextOf } from '../access'
import type { Reader } from './store'

/**
 * How packages are sent (factory-db PackageRule; rules factory-domain shipping-packages/transport): one row for a company, one for a
 * customer of it, the customer's winning field by field. The company's row holds the switch that shows packages to its customers in the
 * portal: off by default, and as long as it is off every portal route of packages answers "not open here".
 *
 *   GET /shipping/package-rules?companyId=[&partyId=]   shipping.settings.view: both rows and what they come to
 *   GET /shipping/package-rules/products-without-kind?companyId=   product.styles.view: the products for which only the same product can
 *                                                       go instead of a missing piece, because nobody said what kind of garment they are
 *   PUT /shipping/package-rules                          shipping.settings.manage: one row (the price needs the price grain, as everywhere)
 */

const RULE_SELECT = { id: true, partyId: true, portalOn: true, couriers: true, payer: true, transportPrice: true, justTell: true, floorAsksCustomer: true, version: true } as const

type StoredRule = { id: string; partyId: string | null; portalOn: boolean; couriers: unknown; payer: PackagePayer | null; transportPrice: number | null; justTell: boolean | null; floorAsksCustomer: boolean | null; version: number }

const namesIn = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : null)
const rowOf = (row: StoredRule | null | undefined): PackageRuleRow | null =>
  row ? { couriers: namesIn(row.couriers), payer: row.payer, transportPrice: row.transportPrice, justTell: row.justTell, floorAsksCustomer: row.floorAsksCustomer } : null

async function rowsOf(db: Reader, companyId: string, partyId: string | null): Promise<{ company: StoredRule | null; customer: StoredRule | null }> {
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

// ---- the settings ------------------------------------------------------------------------------------------------------------------

const ruleView = (row: StoredRule | null) => ({
  version: row?.version ?? null,
  portalOn: row?.portalOn ?? false,
  couriers: row ? namesIn(row.couriers) : null,
  payer: row?.payer ?? null,
  transportPrice: asMoney('price', row?.transportPrice ?? null),
  justTell: row?.justTell ?? null,
  floorAsksCustomer: row?.floorAsksCustomer ?? null,
})

/** A product of the kind "other" that names no product type: no other product is of its kind (factory-domain kindOfGarment). */
const withoutKind = (context: OfficeContext, companyId: string): Prisma.StyleWhereInput => ({ AND: [styleWall(actorOf(context)), { OR: [{ companyId }, { companyId: null }] }, { status: { not: 'ARCHIVED' }, productType: 'OTHER', productTypeProfileId: null }] })
const SHOWN_WITHOUT_KIND = 200

/** GET /shipping/package-rules/products-without-kind: the newest first; each takes its kind with PUT /product/styles/:styleId/type. */
export async function productsWithoutKind(caller: CommandCaller, companyId: string) {
  const context = officeContextOf(caller)
  const where = withoutKind(context, companyId)
  return caller.withClient(async (client) => {
    const [styles, count, types] = [
      await client.style.findMany({ where, select: { id: true, code: true, name: true, version: true, companyId: true }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: SHOWN_WITHOUT_KIND }),
      await client.style.count({ where }),
      await client.productTypeProfile.findMany({ where: { status: 'ACTIVE', productType: 'OTHER', OR: [{ companyId: null }, { companyId }] }, select: { id: true, name: true, companyId: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    ]
    return {
      products: styles.map((style) => ({ id: style.id, code: style.code, name: style.name, version: style.version, maySet: mayOn(context, PRODUCT_STYLES_MANAGE, { companyId: style.companyId ?? companyId }) })),
      count,
      kinds: types.map((type) => ({ id: type.id, name: type.name })),
    }
  })
}

async function rulesView(db: Reader, context: OfficeContext, companyId: string, partyId: string | null) {
  const { company, customer } = await rowsOf(db, companyId, partyId)
  const both = ruleFor(rowOf(company), rowOf(customer))
  const currency = (await db.company.findUnique({ where: { id: companyId }, select: { currency: true } }))?.currency ?? 'EUR'
  const unknown = holds(actorOf(context), PRODUCT_STYLES_VIEW) ? await db.style.count({ where: withoutKind(context, companyId) }) : null
  return { companyId, partyId, currency, withoutKind: unknown, company: ruleView(company), customer: partyId ? ruleView(customer) : null, now: { ...both, transportPrice: asMoney('price', both.transportPrice), portalOn: company?.portalOn ?? false } }
}

/** GET /shipping/package-rules */
export async function getPackageRules(caller: CommandCaller, query: { readonly companyId: string; readonly partyId?: string | undefined }) {
  const context = officeContextOf(caller)
  const partyId = query.partyId ?? null
  assertMay(context, SHIPPING_SETTINGS_VIEW, SHIPPING_SETTINGS_VIEW, { companyId: query.companyId, partyId }, 'Company')
  return caller.withClient((client) => rulesView(client, context, query.companyId, partyId))
}

export interface PackageRuleBody {
  readonly companyId: string
  readonly partyId?: string | null | undefined
  readonly version?: number | null | undefined
  readonly portalOn?: boolean | undefined
  readonly couriers?: readonly string[] | null | undefined
  readonly payer?: PackagePayer | null | undefined
  readonly transportPrice?: number | null | undefined
  readonly justTell?: boolean | null | undefined
  readonly floorAsksCustomer?: boolean | null | undefined
}

/** PUT /shipping/package-rules: what is left out stays; null says "nothing here" (the company's, or what the app knows). */
export async function savePackageRule(caller: CommandCaller, body: PackageRuleBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const { companyId } = body
  const partyId = body.partyId ?? null
  assertMay(context, SHIPPING_SETTINGS_VIEW, SHIPPING_SETTINGS_MANAGE, { companyId, partyId }, 'Company')
  if (partyId && body.portalOn !== undefined) throw new ValidationError('The portal opens for all customers of a company at once.', [{ path: 'body/portalOn', message: 'Set it on the company.' }])
  const existing = await caller.withClient(async (client) => {
    if (partyId) {
      const party = isUuid(partyId) ? await client.party.findUnique({ where: { id: partyId }, select: { companyId: true, roles: true } }) : null
      if (!party || (party.companyId !== null && party.companyId !== companyId) || !party.roles.some((role) => role === 'CUSTOMER' || role === 'BRAND')) throw new ValidationError('Not a customer of this company.', [{ path: 'body/partyId', message: 'Expected a customer of the company.' }])
    }
    const { company, customer } = await rowsOf(client, companyId, partyId)
    return partyId ? customer : company
  })
  const couriers = body.couriers === undefined ? undefined : body.couriers === null ? null : courierNames(body.couriers)
  const data = {
    ...(body.portalOn === undefined ? {} : { portalOn: body.portalOn }),
    ...(body.payer === undefined ? {} : { payer: body.payer }),
    ...(body.transportPrice === undefined ? {} : { transportPrice: body.transportPrice }),
    ...(body.justTell === undefined ? {} : { justTell: body.justTell }),
    ...(body.floorAsksCustomer === undefined ? {} : { floorAsksCustomer: body.floorAsksCustomer }),
  }
  const said = { ...(body.portalOn === undefined ? {} : { portalOn: body.portalOn }), ...(couriers === undefined ? {} : { couriers }), ...(body.payer === undefined ? {} : { payer: body.payer }), ...(body.justTell === undefined ? {} : { justTell: body.justTell }), ...(body.floorAsksCustomer === undefined ? {} : { floorAsksCustomer: body.floorAsksCustomer }) }
  const { result } = await command(
    caller,
    { name: 'shipping.savePackageRule', idempotencyKey, input: body, ...(existing ? { record: { type: 'PackageRule' as const, id: existing.id, ...(typeof body.version === 'number' ? { expectedVersion: body.version } : {}) } } : {}) },
    async (tools) => {
      const id = existing?.id ?? newId()
      const list = couriers === undefined || couriers === null ? {} : { couriers }
      if (existing) await tools.tx.packageRule.update({ where: { id }, data: { ...data, ...list }, select: { id: true } })
      else await tools.tx.packageRule.create({ data: { id, companyId, partyId, ...data, ...list, createdById: context.actorId }, select: { id: true } })
      // factory-db exports Prisma's types, not its runtime DbNull: a JSON column is cleared in SQL ("nothing said here").
      if (couriers === null && existing) await tools.tx.$executeRaw`UPDATE "PackageRule" SET "couriers" = NULL WHERE id = ${id}::uuid`
      tools.audit({
        recordType: 'PackageRule',
        recordId: id,
        companyId,
        ...(existing ? { before: { ...NO_RULE, ...rowOf(existing), transportPrice: markMoney('price', existing.transportPrice), portalOn: existing.portalOn } } : {}),
        after: { ...said, ...(partyId ? { partyId } : {}), ...(body.transportPrice === undefined ? {} : { transportPrice: markMoney('price', body.transportPrice) }) },
      })
      tools.emit({ type: 'package_rule.saved', subject: id, companyId, payload: { ruleId: id, partyId } })
      return rulesView(tools.tx, context, companyId, partyId)
    },
  )
  return result
}
