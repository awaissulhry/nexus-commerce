import type { Prisma } from '@nexus/factory-db'
import { said, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PURCHASING_MANAGE, PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { defaultUnitPrice, inUnit, isPurchaseParty, ordersContactOf, supplierLanguageOf } from '@nexus/factory-domain/purchasing/orders'
import { priceIn, sourceFor, type SourceFacts } from '@nexus/factory-domain/purchasing/sources/sources'
import { convertibleUnits, decimalOf, type Uom } from '@nexus/factory-domain/product/units/units'
import { arrivalDate, leadTimeWindow } from '@nexus/factory-domain/calendars/suppliers'
import { effectiveStatus, NO_NEW_ORDER } from '@nexus/factory-domain/purchasing/suppliers-depth/rules'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { PURCHASING_SUPPLIERS_STATUS } from '@nexus/factory-domain/purchasing/suppliers-depth/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { supplierCalendarsFor } from '../../../platform/calendars/service'
import { companyMailReady } from '../../../platform/email-out/outbound'
import { passableHold } from '@nexus/factory-domain/purchasing/requests/draft-overrides'
import { holdFactsOf } from '../from-plan'
import { resolveRequests } from '../requests/convert'
import type { Built } from '../requests/build'
import { wholeOf } from '../requests/queue'
import { assertMay, CONTACT_COLUMNS, decimal, ITEM_COLUMNS, officeContextOf, PARTY_COLUMNS, seesCost, unitsOf, type ItemRow, type Reader } from '../store'
import { activeSourcesOf } from '../supplier-items/store'
import { companyDay } from '../../../core/zones'
import { mayWrite } from '../../parties/store'
import { needDaysOf } from './need-day'
import { oneDay } from '../../../core/today'

/**
 * What the "Order from …" window shows before anything is written (purchasing.manage over the company, site and supplier): the things chosen
 * with the number, unit and price filled in, the first day something is needed, who gets it and in which language, and whether the app can
 * mail it. The page composes what the supplier reads from these facts (factory-domain purchasing/order-now), so the person reads it first.
 *
 *   price   the one agreed with this supplier (its approved source), else the last order's to it, else the material's usual one
 *   number  of a thing of the list: what is still to buy of it now (../requests/build)
 *   day     the first need of the things, never before today; when the supplier usually needs longer, the first day they can bring it, their
 *           closed days not counted (a day nobody can keep would make the order late from its first minute, and the plan would count on it)
 */

const SUPPLIER = { ...PARTY_COLUMNS, tradeName: true, version: true } as const satisfies Prisma.PartySelect
const PERSON = { ...CONTACT_COLUMNS, phone: true } as const satisfies Prisma.PartyContactSelect

export type PriceFrom = 'AGREED' | 'LAST' | 'USUAL'

interface LastPrice {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly uom: string
  readonly unitPrice: Prisma.Decimal
}

/** The price of each material (and colour) on the newest order that went to this supplier in this currency. */
export async function lastPricesOf(db: Reader, supplierId: string, currency: string, itemIds: readonly string[]): Promise<LastPrice[]> {
  if (itemIds.length === 0) return []
  return db.$queryRaw<LastPrice[]>`
    SELECT DISTINCT ON (l."itemId", l."itemColourId") l."itemId", l."itemColourId", l.uom::text AS uom, l."unitPrice"
      FROM "PurchaseOrderLine" l JOIN "PurchaseOrder" o ON o.id = l."purchaseOrderId"
     WHERE l."partyId" = ${supplierId}::uuid AND l."itemId" = ANY(${[...new Set(itemIds)]}::uuid[]) AND o.currency = ${currency}
       AND o.status NOT IN ('DRAFT', 'PENDING_APPROVAL', 'CANCELLED') AND l."cancelledAt" IS NULL AND l."unitPrice" > 0
     ORDER BY l."itemId", l."itemColourId", o."orderDate" DESC, o."sentAt" DESC NULLS LAST, l.id DESC`
}

/** The price of a material in a unit, and where it comes from. */
export function priceOf(input: { readonly companyId: string; readonly supplierId: string; readonly item: ItemRow; readonly colourId: string | null; readonly uom: Uom; readonly currency: string; readonly sources: readonly SourceFacts[]; readonly last: readonly LastPrice[] }): { readonly unitPrice: string | null; readonly from: PriceFrom | null } {
  const units = unitsOf(input.item)
  const source = sourceFor(input.sources, { companyId: input.companyId, itemId: input.item.id, itemColourId: input.colourId }, input.supplierId)
  const agreed = source && source.partyId === input.supplierId ? priceIn(source, input.uom, units, input.currency) : null
  if (agreed !== null && decimalOf(agreed).gt(0)) return { unitPrice: agreed, from: 'AGREED' }
  const row = input.last.find((entry) => entry.itemId === input.item.id && entry.itemColourId === input.colourId)
  if (row) {
    const price = row.uom === input.uom ? row.unitPrice.toString() : (inUnit({ quantity: '1', unitPrice: row.unitPrice.toString() }, row.uom as Uom, input.uom, units)?.unitPrice ?? null)
    if (price !== null && decimalOf(price).gt(0)) return { unitPrice: price, from: 'LAST' }
  }
  const usual = defaultUnitPrice({ standardCost: decimal(input.item.standardCost), currency: input.item.currency, units }, input.uom, input.currency)
  return usual !== null && decimalOf(usual).gt(0) ? { unitPrice: usual, from: 'USUAL' } : { unitPrice: null, from: null }
}

/** What a thing of the list is for, in facts: our orders' numbers, the number wanted always, who asked. */
export const forWhatOf = (built: Built) => ({
  orders: built.plan ? built.plan.orders.map((order) => order.number) : [],
  always: built.reorder ? built.reorder.need.level : null,
  askedBy: built.asked ? built.asked.requestedBy.name : null,
})

/** The first day this supplier can bring something ordered today, its closed days not counted; `usualDays` null: not known, so today. */
async function firstDayOf(db: Reader, supplierId: string, today: BusinessDate, usualDays: number | null): Promise<BusinessDate> {
  if (usualDays === null) return today
  const calendars = await supplierCalendarsFor(db as Prisma.TransactionClient, [supplierId], leadTimeWindow(today, usualDays, 'forward'))
  return arrivalDate(calendars.get(supplierId)?.calendar ?? null, today, usualDays).date
}

export interface OrderWindowBody {
  readonly companyId: string
  readonly siteId: string
  readonly supplierId: string
  readonly requests: readonly { readonly kind: Built['kind']; readonly id: string }[]
}

export async function orderWindow(caller: CommandCaller, body: OrderWindowBody) {
  const context = officeContextOf(caller)
  assertMay(context, PURCHASING_MANAGE, { companyId: body.companyId, siteId: body.siteId, partyId: body.supplierId }, 'Supplier')
  const withCost = seesCost(context)
  return caller.withClient(async (client) => {
    const today = await companyDay(client, body.companyId, serverClock.now())
    const [site, party, company] = await Promise.all([
      client.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true, code: true, name: true } }),
      client.party.findUnique({ where: { id: body.supplierId }, select: SUPPLIER }),
      client.company.findUnique({ where: { id: body.companyId }, select: { legalName: true, tradeName: true } }),
    ])
    if (!site || site.companyId !== body.companyId || !company) throw new NotFoundError('Site not found.')
    if (!party || (party.companyId !== null && party.companyId !== body.companyId) || !isPurchaseParty(party.roles)) throw new NotFoundError('Supplier not found.', 'Il fornitore non si trova.')
    const contacts = await client.partyContact.findMany({ where: { partyId: party.id, status: 'ACTIVE' }, select: PERSON, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const picked = ordersContactOf(contacts)
    // Nobody gets our orders by mail: WhatsApp and the phone still know whom to ask for.
    const contact = picked ?? contacts.find((row) => row.roles.includes('ORDERS')) ?? contacts[0] ?? null
    const mailbox = await companyMailReady(client, body.companyId)
    const built = body.requests.length === 0 ? [] : await resolveRequests(client, actorOf(context), { requests: body.requests.map((request) => ({ ...request, version: 1, supplierId: party.id })) }, oneDay(today))
    const goes = (entry: Built): boolean => entry.companyId === body.companyId && entry.siteId === body.siteId && (entry.hold === null || passableHold(holdFactsOf(context, entry)))
    const items = built.length === 0 ? [] : await client.item.findMany({ where: { id: { in: [...new Set(built.map((entry) => entry.item.id))] } }, select: ITEM_COLUMNS })
    const sources = await activeSourcesOf(client, items.map((item) => item.id))
    const last = await lastPricesOf(client, party.id, party.currency, items.map((item) => item.id))
    // The leather of what leaves on the 28th is needed before the 28th: the days of its making are taken off.
    const ways = await needDaysOf(client, site.id, built.filter((entry) => entry.kind === 'PLAN' && goes(entry)).map((entry) => ({ requirementId: entry.refId, day: entry.needDate })))
    const needOf = (entry: Built): BusinessDate => (entry.kind === 'PLAN' ? (ways.get(entry.refId)?.day ?? entry.needDate) : entry.needDate)
    const lines = built.filter(goes).map((entry) => {
      const item = items.find((row) => row.id === entry.item.id)!
      const price = priceOf({ companyId: body.companyId, supplierId: party.id, item, colourId: entry.colour?.id ?? null, uom: entry.uom, currency: party.currency, sources, last })
      return {
        request: { kind: entry.kind, id: entry.refId, version: entry.version },
        item: { id: item.id, code: item.code, name: item.name, kind: item.kind },
        colour: entry.colour ? { id: entry.colour.id, code: entry.colour.code, name: entry.colour.name } : null,
        uom: entry.uom,
        uoms: convertibleUnits(unitsOf(item)),
        supplierCode: entry.supplierArticleCode,
        ...(withCost ? { unitPrice: asMoney('cost', price.unitPrice) } : {}),
        priceFrom: price.from,
        quantity: entry.quantity,
        needDate: needOf(entry) < today ? today : needOf(entry),
        ...forWhatOf(entry),
        replacement: entry.replacement !== null ? { supplier: wholeOf(actorOf(context), entry) ? entry.replacement : null } : null,
      }
    })
    const leads = built.flatMap((entry) => (entry.orderBy.leadTimeDays === null ? [] : [entry.orderBy.leadTimeDays]))
    const usualDays = leads.length > 0 ? Math.max(...leads) : party.leadTimeDays
    const neededOn = lines.map((line) => line.needDate).sort()[0] ?? null
    const first = await firstDayOf(client, party.id, today, usualDays)
    // What the first need is counted from, for the words beside the day.
    const way = [...ways.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))[0] ?? null
    // Two states say it, and the send asks both: a supplier made in place is a potential PARTY; one made on its own page may be a potential supplier only.
    // One that somebody put on hold or blocked is not approved from here: the send says how it stands.
    const stopped = party.supplierStatus !== null && NO_NEW_ORDER.includes(party.supplierStatus)
    const potential = stopped ? null : party.status === 'PROSPECT' ? ('PARTY' as const) : effectiveStatus(party.status, party.supplierStatus).status === 'PROSPECT' ? ('SUPPLIER' as const) : null
    return {
      companyName: company.tradeName ?? company.legalName,
      site: { id: site.id, code: site.code, name: site.name },
      supplier: { id: party.id, code: party.code, name: party.tradeName ?? party.legalName },
      currency: party.currency,
      language: supplierLanguageOf(contact?.language, party.language),
      contact: contact ? { id: contact.id, name: contact.name, email: contact.email, phone: contact.phone } : null,
      mail: { ready: mailbox && picked !== null, why: picked !== null ? (mailbox ? null : ('NO_MAILBOX' as const)) : contact !== null && !contact.email ? ('NO_ADDRESS' as const) : ('NO_CONTACT' as const) },
      // Nobody knows how long this supplier takes, and nothing is needed later than today: today is no day it could keep, so a person says one.
      needDate: neededOn !== null && neededOn > first ? neededOn : usualDays === null ? null : first,
      neededOn,
      usualDays,
      making: way !== null && (way.day === neededOn || way.day < today) ? { promised: way.promised, days: way.days } : null,
      potential: potential ? { of: potential, mayApprove: mayWrite(actorOf(context), potential === 'PARTY' ? PARTIES_MANAGE : PURCHASING_SUPPLIERS_STATUS, party), version: party.version } : null,
      lines,
      held: built.filter((entry) => !goes(entry)).map((entry) => ({ requestId: entry.id, message: entry.hold?.message ?? said('It is for another site: order it from there.', 'È per un’altra sede: ordinalo da lì.') })),
    }
  })
}

/** "+ Another thing" (purchasing.manage): what the supplier sells us that matches, then our other materials we buy. */
export async function orderThings(caller: CommandCaller, query: { readonly companyId: string; readonly supplierId: string; readonly q?: string | undefined; readonly itemId?: string | undefined; readonly limit: number }) {
  const context = officeContextOf(caller)
  const place = { companyId: query.companyId, partyId: query.supplierId }
  if (!can(actorOf(context), PURCHASING_VIEW, place)) throw new NotFoundError('Supplier not found.', 'Il fornitore non si trova.')
  if (!can(actorOf(context), PURCHASING_MANAGE, place)) throw new ForbiddenError()
  const withCost = seesCost(context)
  return caller.withClient(async (client) => {
    const party = await client.party.findUnique({ where: { id: query.supplierId }, select: PARTY_COLUMNS })
    if (!party || (party.companyId !== null && party.companyId !== query.companyId)) throw new NotFoundError('Supplier not found.', 'Il fornitore non si trova.')
    const own: Prisma.ItemWhereInput = { OR: [{ companyId: null }, { companyId: query.companyId }] }
    const words: Prisma.ItemWhereInput = query.itemId ? { id: query.itemId } : query.q ? { OR: [{ code: { contains: query.q, mode: 'insensitive' } }, { name: { contains: query.q, mode: 'insensitive' } }] } : {}
    const base: Prisma.ItemWhereInput = { AND: [own, words, { status: 'ACTIVE', sourcing: { in: ['BUY', 'MAKE_OR_BUY'] }, kind: { not: 'FINISHED' } }] }
    const sold: Prisma.ItemWhereInput = { OR: [{ defaultSupplierId: party.id }, { supplierItems: { some: { partyId: party.id, status: 'ACTIVE' } } }] }
    const mine = await client.item.findMany({ where: { AND: [base, sold] }, select: ITEM_COLUMNS, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: query.limit })
    // What they never sold us: also the materials nobody sells us yet (without a usual supplier). A plain NOT would leave those out: SQL knows no answer about an empty field.
    const notSold: Prisma.ItemWhereInput = { OR: [{ defaultSupplierId: null }, { defaultSupplierId: { not: party.id } }], supplierItems: { none: { partyId: party.id, status: 'ACTIVE' } } }
    const others = mine.length < query.limit && (query.q || query.itemId) ? await client.item.findMany({ where: { AND: [base, notSold] }, select: ITEM_COLUMNS, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: query.limit - mine.length }) : []
    const items = [...mine, ...others]
    const ids = items.map((item) => item.id)
    const colours = ids.length === 0 ? [] : await client.itemColour.findMany({ where: { itemId: { in: ids }, status: 'ACTIVE' }, select: { id: true, itemId: true, code: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
    const sources = await activeSourcesOf(client, ids)
    const last = await lastPricesOf(client, party.id, party.currency, ids)
    const sells = new Set(mine.map((item) => item.id))
    const things = items.flatMap((item) => {
      const kinds = colours.filter((colour) => colour.itemId === item.id)
      return (kinds.length > 0 ? kinds : [null]).map((colour) => {
        const source = sourceFor(sources, { companyId: query.companyId, itemId: item.id, itemColourId: colour?.id ?? null }, party.id)
        const uom = (source?.partyId === party.id ? source.purchaseUom : item.purchaseUom) as Uom
        const price = priceOf({ companyId: query.companyId, supplierId: party.id, item, colourId: colour?.id ?? null, uom, currency: party.currency, sources, last })
        return {
          item: { id: item.id, code: item.code, name: item.name, kind: item.kind },
          colour: colour ? { id: colour.id, code: colour.code, name: colour.name } : null,
          uom,
          uoms: convertibleUnits(unitsOf(item)),
          supplierCode: (source?.partyId === party.id ? source.supplierArticleCode : null) ?? (item.defaultSupplierId === party.id ? item.supplierArticleCode : null),
          ...(withCost ? { unitPrice: asMoney('cost', price.unitPrice) } : {}),
          priceFrom: price.from,
          sold: sells.has(item.id),
        }
      })
    })
    return { things: things.slice(0, query.limit) }
  })
}
