import type { FactoryClient, Prisma, QuoteStatus, SalesOrderStatus } from '@nexus/factory-db'
import { inWords, ConflictError, InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { EveryCustomerBody, PrivateLabelBody, PrivateLabelView } from '@nexus/factory-domain/product/style-texts/contracts'
import { declarationSender, EVERY_CUSTOMER_STOP_WORDS, everyCustomerStop, privateLabelRefusal, shownTo } from '@nexus/factory-domain/product/style-texts/private-label'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { OPEN_STATES } from '@nexus/factory-domain/product/where-used/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { PARTY_SCOPE } from '../../parties/store'
import { requireEditRule } from '../lifecycle/edit-rule'
import { assertMayWrite, brandProblems, contextOf, readStyle } from '../styles/store'

/**
 * A private-label style (B-W2b-227; PRD-010; factory-domain product/style-texts/private-label): the brand it is made for
 * (W1's Style.brandPartyId) and under whose name it is sold (Style.soldUnderOurName, Owner 11-09 question 3). Office.
 *
 *   GET /product/styles/:styleId/private-label   product.styles.view: the mark (brand, sold under whose name, who sees it in
 *                                                the portal, who sends its declaration of conformity) and the other
 *                                                customers' open quotes and orders that name it
 *   PUT /product/styles/:styleId/private-label   product.styles.manage: {version, brandPartyId, soldUnderOurName} at the
 *                                                style's version; the style's SPEC (its edit rule, B-W2b-221)
 *
 *   PUT /product/styles/:styleId/for-every-customer   product.styles.manage: {version, on} — the tick "For every customer": each finds it on its
 *                                                product page and may ask for it, also without a price list (sales/portal-ordering
 *                                                readCatalogue, the one door). Refused for a product of one brand, a draft and an
 *                                                archived one; taking it away closes nothing that is ordered. No spec: no edit rule
 *
 * The portal shows a private-label style to its brand only (sales/portal-ordering mayOffer; threads and approval requests
 * name the brand as their party). Refused in words before the database (Style_w2b4_depth): sold under our name without a
 * brand; and, as W1's PATCH, another brand while the style's thread is shared with the one it had.
 */

type Reader = FactoryClient | CommandTx

const partyRef = (row: { id: string; code: string; legalName: string; tradeName: string | null }) => ({ id: row.id, code: row.code, name: row.tradeName?.trim() || row.legalName })

/** Other customers' open quotes and orders naming the style (the records `context` may read). */
async function otherCustomers(db: Reader, context: RequestContext, styleId: string, brandPartyId: string | null): Promise<PrivateLabelView['otherCustomers']> {
  if (brandPartyId === null) return { openQuotes: 0, openOrders: 0, parties: [] }
  const actor = actorOf(context)
  const quoteLines = await db.quoteLine.findMany({ where: { styleId, partyId: { not: brandPartyId } }, select: { versionId: true }, distinct: ['versionId'] })
  const versions = quoteLines.length === 0 ? [] : await db.quoteVersion.findMany({ where: { id: { in: quoteLines.map((line) => line.versionId) } }, select: { quoteId: true, revision: true } })
  const quotes =
    versions.length === 0
      ? []
      : await db.quote.findMany({
          where: { AND: [{ id: { in: [...new Set(versions.map((row) => row.quoteId))] } }, { status: { in: OPEN_STATES.QUOTES as QuoteStatus[] } }, scopeWhere(actor, 'quotes.view', { company: 'companyId' }) as Prisma.QuoteWhereInput] },
          select: { id: true, partyId: true, currentRevision: true },
        })
  const current = quotes.filter((quote) => versions.some((row) => row.quoteId === quote.id && row.revision === quote.currentRevision))
  const orderLines = await db.salesOrderLine.findMany({ where: { styleId, partyId: { not: brandPartyId } }, select: { orderId: true }, distinct: ['orderId'] })
  const orders =
    orderLines.length === 0
      ? []
      : await db.salesOrder.findMany({
          where: { AND: [{ id: { in: orderLines.map((line) => line.orderId) } }, { status: { in: OPEN_STATES.SALES_ORDERS as SalesOrderStatus[] } }, scopeWhere(actor, 'orders.view', { company: 'companyId' }) as Prisma.SalesOrderWhereInput] },
          select: { id: true, partyId: true },
        })
  const partyIds = [...new Set([...current.map((row) => row.partyId), ...orders.map((row) => row.partyId)])]
  const parties = partyIds.length === 0 ? [] : await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, code: true, legalName: true, tradeName: true }, orderBy: { code: 'asc' } })
  return { openQuotes: current.length, openOrders: orders.length, parties: parties.map(partyRef) }
}

/** The customers whose names this person may read. */
const readable = (context: RequestContext): Prisma.PartyWhereInput => scopeWhere(actorOf(context), 'parties.view', PARTY_SCOPE) as Prisma.PartyWhereInput

/** The customers with a portal today: how many a tick reaches at once (all of them), and the names this person may read. */
async function portalsOf(db: Reader, context: RequestContext, companyId: string | null): Promise<PrivateLabelView['everyCustomer']['portals']> {
  const on = await db.portalSettings.findMany({ where: { portalOn: true }, select: { partyId: true } })
  if (on.length === 0) return { count: 0, names: [] }
  const where: Prisma.PartyWhereInput = {
    AND: [{ id: { in: on.map((row) => row.partyId) } }, { status: { in: ['PROSPECT', 'ACTIVE'] } }, { roles: { hasSome: ['CUSTOMER', 'BRAND'] } }, companyId === null ? {} : { OR: [{ companyId: null }, { companyId }] }],
  }
  const rows = await db.party.findMany({ where: { AND: [where, readable(context)] }, select: { legalName: true, tradeName: true }, orderBy: { code: 'asc' }, take: 5 })
  return { count: await db.party.count({ where }), names: rows.map((row) => row.tradeName?.trim() || row.legalName) }
}

/**
 * The one customer who has the product until now: on an order, a request or a quote of theirs, or with a price agreed with them. Null: nobody, or
 * several. It may be theirs, only nobody gave it their brand: said beside the tick (`name` null: a customer this person may not read).
 */
async function onlyCustomerOf(db: Reader, context: RequestContext, styleId: string): Promise<PrivateLabelView['everyCustomer']['only']> {
  const one = { select: { partyId: true }, distinct: ['partyId'], take: 2 } as const
  const has = new Set(
    [
      await db.salesOrderLine.findMany({ where: { styleId, order: { status: { not: 'CANCELLED' } } }, ...one, distinct: ['partyId'] }),
      await db.portalOrderRequestLine.findMany({ where: { styleId, removedAt: null }, ...one, distinct: ['partyId'] }),
      await db.quoteLine.findMany({ where: { styleId }, ...one, distinct: ['partyId'] }),
      await db.agreedPrice.findMany({ where: { styleId }, ...one, distinct: ['partyId'] }),
    ].flatMap((rows) => rows.map((row) => row.partyId)),
  )
  if (has.size !== 1) return null
  const party = await db.party.findFirst({ where: { AND: [{ id: { in: [...has] } }, readable(context)] }, select: { id: true, code: true, legalName: true, tradeName: true } })
  return { name: party ? partyRef(party).name : null }
}

/** The private-label view of a style (a read, or a command's answer with its transaction). */
export async function privateLabelViewOf(db: Reader, context: RequestContext, styleId: string): Promise<PrivateLabelView> {
  const style = await db.style.findUniqueOrThrow({ where: { id: styleId }, select: { id: true, code: true, name: true, companyId: true, version: true, brandPartyId: true, soldUnderOurName: true, forEveryCustomer: true, status: true } })
  const brand = style.brandPartyId === null ? null : await db.party.findUnique({ where: { id: style.brandPartyId }, select: { id: true, code: true, legalName: true, tradeName: true } })
  const others = await otherCustomers(db, context, styleId, style.brandPartyId)
  const warnings =
    others.openQuotes + others.openOrders > 0
      ? [
          {
            code: 'OTHER_CUSTOMERS_OPEN',
            ...inWords(`${others.openQuotes} open quote(s) and ${others.openOrders} open order(s) of other customers (${others.parties.map((party) => party.code).join(', ')}) name this private-label style: they go on as they are, but the portal offers the style to its brand only.`, `${others.openQuotes} offerte aperte e ${others.openOrders} ordini aperti di altri clienti (${others.parties.map((party) => party.code).join(', ')}) usano questo modello a marchio privato: vanno avanti così, ma il portale offre il modello solo al suo marchio.`),
          },
        ]
      : []
  return {
    style: { id: style.id, code: style.code, name: style.name, companyId: style.companyId, version: style.version },
    brand: brand ? partyRef(brand) : null,
    soldUnderOurName: style.soldUnderOurName,
    shownTo: shownTo(style),
    everyCustomer: { on: style.forEveryCustomer, stop: everyCustomerStop(style), portals: await portalsOf(db, context, style.companyId), only: style.brandPartyId === null ? await onlyCustomerOf(db, context, styleId) : null },
    declarationSender: declarationSender(style),
    otherCustomers: others,
    warnings,
  }
}

/** GET /product/styles/:styleId/private-label */
export async function readPrivateLabel(caller: CommandCaller, styleId: string): Promise<PrivateLabelView> {
  await readStyle(caller, styleId)
  const context = contextOf(caller)
  return caller.withClient((client) => privateLabelViewOf(client, context, styleId))
}

/** PUT /product/styles/:styleId/private-label */
export async function setPrivateLabel(caller: CommandCaller, styleId: string, body: PrivateLabelBody, idempotencyKey?: string): Promise<PrivateLabelView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId)
  const words = privateLabelRefusal(seen.code, body)
  if (words) throw new ValidationError('The private label is not valid.', [{ path: 'body/soldUnderOurName', message: words }], 'Il marchio privato così non va bene.')
  const { result } = await command(
    caller,
    { name: 'product.styles.setPrivateLabel', idempotencyKey, input: { styleId, ...body }, record: { type: 'Style', id: styleId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { code: true, companyId: true, status: true, brandPartyId: true, soldUnderOurName: true } })
      if (row.status === 'ARCHIVED') throw new InvalidStateError(`Style ${row.code} is archived: reactivate it before changing who it is made for.`, `Il modello ${row.code} è archiviato: prima riattivalo, poi cambia per chi è fatto.`)
      const changed = [...(body.brandPartyId !== row.brandPartyId ? ['brandPartyId'] : []), ...(body.soldUnderOurName !== row.soldUnderOurName ? ['soldUnderOurName'] : [])]
      if (changed.length > 0) {
        // Who a style is made for and under whose name it is sold are its spec (its label, its declaration's sender).
        await requireEditRule(tx, styleId, 'SPEC')
        if (changed.includes('brandPartyId')) {
          const problems = await brandProblems(tx, body.brandPartyId, row.companyId)
          if (problems.length > 0) throw new ValidationError('The private label is not valid.', problems, 'Il marchio privato così non va bene.')
          if (row.brandPartyId !== null) {
            // As W1's PATCH: the style's thread shares its messages with the brand it had; another brand would read them.
            const shared = await tx.thread.findFirst({ where: { recordType: 'Style', recordId: styleId, partyId: row.brandPartyId }, select: { id: true } })
            if (shared) throw new ConflictError(`Style ${row.code}'s thread is shared with its brand: its brand stays (another brand's style is a new style).`, `La chat del modello ${row.code} è condivisa con il suo marchio: il marchio resta (per un altro marchio fai un modello nuovo).`)
          }
        }
        // A product of one brand is never for every customer: the tick goes with the label.
        await tx.style.update({ where: { id: styleId }, data: { brandPartyId: body.brandPartyId, soldUnderOurName: body.soldUnderOurName, ...(body.brandPartyId !== null ? { forEveryCustomer: false } : {}) }, select: { id: true } })
        tools.emit({ type: 'style.updated', subject: styleId, companyId: row.companyId, payload: { styleId, code: row.code, fields: changed } })
      }
      tools.audit({
        action: 'product.styles.setPrivateLabel',
        recordType: 'Style',
        recordId: styleId,
        companyId: row.companyId,
        before: { brandPartyId: row.brandPartyId, soldUnderOurName: row.soldUnderOurName },
        after: { brandPartyId: body.brandPartyId, soldUnderOurName: body.soldUnderOurName },
        ...(body.reason ? { reason: body.reason } : {}),
      })
      return privateLabelViewOf(tx, tools.context, styleId)
    },
  )
  return result
}

/** PUT /product/styles/:styleId/for-every-customer (see the module's head). */
export async function setEveryCustomer(caller: CommandCaller, styleId: string, body: EveryCustomerBody, idempotencyKey?: string): Promise<PrivateLabelView> {
  const seen = await readStyle(caller, styleId)
  assertMayWrite(contextOf(caller), PRODUCT_STYLES_MANAGE, seen.companyId)
  const { result } = await command(
    caller,
    { name: 'product.styles.setEveryCustomer', idempotencyKey, input: { styleId, ...body }, record: { type: 'Style', id: styleId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { code: true, companyId: true, status: true, brandPartyId: true, forEveryCustomer: true } })
      const stop = body.on ? everyCustomerStop(row) : null
      if (stop) throw new ConflictError(EVERY_CUSTOMER_STOP_WORDS[stop])
      if (row.forEveryCustomer !== body.on) {
        await tx.style.update({ where: { id: styleId }, data: { forEveryCustomer: body.on }, select: { id: true } })
        tools.emit({ type: 'style.updated', subject: styleId, companyId: row.companyId, payload: { styleId, code: row.code, fields: ['forEveryCustomer'] } })
      }
      tools.audit({ action: 'product.styles.setEveryCustomer', recordType: 'Style', recordId: styleId, companyId: row.companyId, before: { forEveryCustomer: row.forEveryCustomer }, after: { forEveryCustomer: body.on } })
      return privateLabelViewOf(tx, tools.context, styleId)
    },
  )
  return result
}
