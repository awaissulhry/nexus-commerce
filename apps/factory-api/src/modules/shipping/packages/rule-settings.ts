import type { Prisma } from '@nexus/factory-db'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import type { PackagePayer } from '@nexus/factory-domain/shipping-packages/rules'
import { courierNames, NO_RULE, ruleFor } from '@nexus/factory-domain/shipping-packages/transport'
import { SHIPPING_SETTINGS_MANAGE, SHIPPING_SETTINGS_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { styleWall } from '../../product/styles/styles'
import { assertMay, mayOn, officeContextOf } from '../access'
import { namesIn, rowOf, rowsOf, type StoredRule } from './rule'
import type { Reader } from './store'

/**
 * How packages are sent, as the office sets it (./rule.ts reads it for a package): the company's row with the switch that shows packages to
 * its customers, a customer's own row, and the products nobody gave a kind.
 *
 *   GET /shipping/package-rules?companyId=[&partyId=]              shipping.settings.view: both rows and what they come to
 *   GET /shipping/package-rules/products-without-kind?companyId=   product.styles.view: the products for which only the same product can go
 *                                                                  instead of a missing piece, because nobody said what garment they are
 *   PUT /shipping/package-rules                                    shipping.settings.manage: one row (the price needs the price grain)
 */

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
  return { companyId, partyId, currency, withoutKind: unknown, company: ruleView(company), customer: partyId ? ruleView(customer) : null, now: { ...both, couriers: [...both.couriers], transportPrice: asMoney('price', both.transportPrice), portalOn: company?.portalOn ?? false } }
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
  if (partyId && body.portalOn !== undefined) throw new ValidationError('The portal opens for all customers of a company at once.', [{ path: 'body/portalOn', ...inWords('Set it on the company.', 'Impostalo sulla società.') }], 'Il portale si apre per tutti i clienti di una società insieme.')
  const existing = await caller.withClient(async (client) => {
    if (partyId) {
      const party = isUuid(partyId) ? await client.party.findUnique({ where: { id: partyId }, select: { companyId: true, roles: true } }) : null
      if (!party || (party.companyId !== null && party.companyId !== companyId) || !party.roles.some((role) => role === 'CUSTOMER' || role === 'BRAND')) throw new ValidationError('Not a customer of this company.', [{ path: 'body/partyId', ...inWords('Expected a customer of the company.', 'Scegli un cliente della società.') }], 'Non è un cliente di questa società.')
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
