import { everyNameOf } from '../portal/product-name'
import { partnerLocaleOf } from '@nexus/factory-domain/threads/partner/rules'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PORTAL_PRODUCTION_VIEW } from '@nexus/factory-domain/production-brand/permissions'
import { PORTAL_RETURNS_VIEW } from '@nexus/factory-domain/sales/portal-returns/permissions'
import { RETURN_REASON_LIST } from '@nexus/factory-domain/sales/returns/rules'
import { PORTAL_AGREED_FILTERS, PORTAL_DOCUMENTS_FILTERS, PORTAL_ORDERS_FILTERS, PORTAL_PRICES_FILTERS, PORTAL_PRODUCTION_FILTERS, PORTAL_RETURNS_FILTERS, PORTAL_SAMPLE_ROUNDS_FILTERS, PORTAL_SAMPLE_STYLES_FILTERS, PORTAL_TO_PAY_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { PORTAL_CUSTOMERS_FILTERS, PORTAL_PAYMENTS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal' // N33 F2
import { PORTAL_BRAND_CUSTOMERS_VIEW } from '@nexus/factory-domain/brand-book/permissions'
import { PORTAL_CUSTOMER_DOCUMENTS_VIEW } from '@nexus/factory-domain/sales/portal-documents/permissions'
import { PORTAL_PAYMENTS_VIEW } from '@nexus/factory-domain/payments/online/permissions'
import { PORTAL_SAMPLES_VIEW } from '@nexus/factory-domain/sales/portal-samples/permissions'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { mayFilter, type ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { actorOf, requireContext } from '../../core/context'
import { productionProducts } from '../../modules/production/brand-portal/read'
import { returnChoiceFacts } from '../../modules/sales/portal-returns/bar'
import { orderProducts } from '../../modules/sales/portal-orders/sheet'
import { documentChoiceFacts } from '../../modules/sales/portal-documents/library'
import { sampleChoiceFacts } from '../../modules/sales/portal-samples/bar'
import { portalPriceChoiceFacts } from '../../modules/pricing/prices' // N33 F1
import { portalAgreedChoiceFacts } from '../../modules/pricing/portal-agreed'
import { bookChoiceFacts } from '../../modules/brand-book/bar' // N33 F2
import { appClock } from '../portal/tasks/clock'
import { portalSessionOf } from '../auth/portal/authenticator'
import { portalSupplierSources } from './portal-supplier' // N33 F3 + F4
import { portalOf } from '../auth/portal/service'
import { reasonChoices, type Choices, type ChoicesAsk, type FilterChoice, type ReadKey } from './source'

/**
 * N33 — the choices of a filter bar in the customer's portal: GET /portal/list-filters/:list/:field. The brand wall: the party is the
 * session's, never a parameter; every choice is read from this party's own rows of that list (the list's own read or its walls), so no
 * name, number or count of another customer is ever answered, and an order is named by the customer's own number and reference, never
 * the office's series. The page's own right is asked, and a field's own (a price field: money.price).
 */

export interface PortalChoicesCaller {
  readonly app: FastifyInstance
  readonly request: FastifyRequest
  readonly actor: Actor
  /** The session's company and party. */
  readonly place: { readonly companyId: string; readonly partyId: string }
  /** The language this person reads the portal in. */
  readonly locale: 'it' | 'en'
  /** A read in the tenant's office scope as the person (the reads of returns and production do the same): its wheres name the place. */
  inTenant<T>(work: (db: FactoryClient) => Promise<T>): Promise<T>
}

export type PortalChoicesRead = (portal: PortalChoicesCaller, ask: ChoicesAsk) => Promise<Choices>

export interface PortalFilterSource {
  readonly spec: ListFilterSpec
  /** The page's own right, over the session's party. */
  readonly permission: Permission
  readonly choices: Readonly<Record<string, PortalChoicesRead>>
}

const portalSource = <const Spec extends ListFilterSpec>(spec: Spec, permission: Permission, choices: { readonly [Key in ReadKey<Spec>]: PortalChoicesRead }): PortalFilterSource => ({
  spec,
  permission,
  choices: choices as Readonly<Record<string, PortalChoicesRead>>,
})

/** The choices of a short list read whole: those whose words match what is typed, the first `take`, and the picked ones beside. */
export function listedChoices(rows: readonly FilterChoice[], ask: ChoicesAsk): Choices {
  const needle = ask.q?.toLowerCase()
  const found = needle ? rows.filter((row) => row.label.toLowerCase().includes(needle)) : rows
  const shown = found.slice(0, ask.take)
  const picked = rows.filter((row) => ask.picked.includes(row.value) && !shown.some((entry) => entry.value === row.value))
  return { choices: [...shown, ...picked], more: found.length > ask.take }
}

/** The products of a list: found by any name they have, also the one that stands on the papers; shown by the one the reader knows. */
async function productsAsked(portal: PortalChoicesCaller, rows: readonly FilterChoice[], ask: ChoicesAsk): Promise<Choices> {
  const needle = ask.q?.trim().toLowerCase()
  if (!needle) return listedChoices(rows, ask)
  const names = await portal.inTenant((db) => everyNameOf(db, rows.map((row) => row.value)))
  const found = rows.filter((row) => [row.label, ...(names.get(row.value) ?? [])].some((name) => name.toLowerCase().includes(needle)))
  return { choices: [...found.slice(0, ask.take), ...rows.filter((row) => ask.picked.includes(row.value) && !found.slice(0, ask.take).includes(row))], more: found.length > ask.take }
}

const returnFacts = (portal: PortalChoicesCaller) => portal.inTenant((db) => returnChoiceFacts(db, portal.place, portal.locale))

/** N33 F1: a line or a row without a leather (`material: NONE`), in the reader's words. */
export const NO_MATERIAL: FilterChoice = { value: 'NONE', label: 'No material', names: { en: 'No material', it: 'Nessun materiale' } }

/** The choices of a short list read whole with its NONE first (the office's `withWords`), found by its words in either language. */
export function noneFirst(none: FilterChoice, rows: readonly FilterChoice[], ask: ChoicesAsk): Choices {
  const needle = ask.q?.toLowerCase()
  const listed = listedChoices(rows, { ...ask, picked: ask.picked.filter((value) => value !== none.value) })
  const named = !needle || ask.picked.includes(none.value) || [none.label, ...Object.values(none.names ?? {})].some((text) => text.toLowerCase().includes(needle))
  return named ? { choices: [none, ...listed.choices], more: listed.more } : listed
}

/** N33 F1: the Prices bar's values, of the session's party only (the page's own wheres), read in the tenant's scope as the person. */
const priceFacts = (portal: PortalChoicesCaller) => portal.inTenant((db) => portalPriceChoiceFacts(db, portal.place, portal.locale))

/** The library's values, read as the list reads it (every wall first): one read per ask, as the list is read whole. */
const documentFacts = (portal: PortalChoicesCaller) => documentChoiceFacts(portal.app, portal.request, appClock(portal.app).now())

const SOURCES: ReadonlyMap<string, PortalFilterSource> = new Map(
  [
    portalSource(PORTAL_RETURNS_FILTERS, PORTAL_RETURNS_VIEW, {
      reason: (portal, ask) => portal.inTenant(async (db) => reasonChoices(RETURN_REASON_LIST, async () => (await returnChoiceFacts(db, portal.place, portal.locale)).reasons)({ db, actor: portal.actor }, ask)),
      order: async (portal, ask) => listedChoices((await returnFacts(portal)).orders, ask),
      product: async (portal, ask) => productsAsked(portal, (await returnFacts(portal)).products, ask),
    }),
    portalSource(PORTAL_PRODUCTION_FILTERS, PORTAL_PRODUCTION_VIEW, {
      product: async (portal, ask) => productsAsked(portal, await productionProducts(portal.app, portal.request), ask),
    }),
    portalSource(PORTAL_ORDERS_FILTERS, PORTAL_SALES_ORDERS_VIEW, {
      product: async (portal, ask) => productsAsked(portal, await orderProducts(portal.app, portal.request), ask),
    }),
    portalSource(PORTAL_DOCUMENTS_FILTERS, PORTAL_CUSTOMER_DOCUMENTS_VIEW, {
      kind: async (portal, ask) => listedChoices((await documentFacts(portal)).kinds, ask),
      order: async (portal, ask) => listedChoices((await documentFacts(portal)).orders, ask),
      product: async (portal, ask) => productsAsked(portal, (await documentFacts(portal)).products, ask),
      language: async (portal, ask) => listedChoices((await documentFacts(portal)).languages, ask),
    }),
    // To pay: every field has its own values (no choices read); listed for its right and the guard of its fields.
    portalSource(PORTAL_TO_PAY_FILTERS, PORTAL_PAYMENTS_VIEW, {}),
    portalSource(PORTAL_SAMPLE_STYLES_FILTERS, PORTAL_SAMPLES_VIEW, {
      season: async (portal, ask) => listedChoices((await sampleChoiceFacts(portal.app, portal.request)).seasons, ask),
    }),
    portalSource(PORTAL_SAMPLE_ROUNDS_FILTERS, PORTAL_SAMPLES_VIEW, {
      product: async (portal, ask) => productsAsked(portal, (await sampleChoiceFacts(portal.app, portal.request)).products, ask),
    }),
    // N33 F1 + F5: the price pages. Every field needs the price grain (the door below refuses it 403 before any read); the party is the session's.
    portalSource(PORTAL_PRICES_FILTERS, PORTAL_SALES_ORDERS_VIEW, {
      order: async (portal, ask) => listedChoices((await priceFacts(portal)).orders, ask),
      product: async (portal, ask) => productsAsked(portal, (await priceFacts(portal)).products, ask),
      material: async (portal, ask) => noneFirst(NO_MATERIAL, (await priceFacts(portal)).materials, ask),
    }),
    portalSource(PORTAL_AGREED_FILTERS, PORTAL_SALES_ORDERS_VIEW, {
      product: async (portal, ask) => productsAsked(portal, (await portalAgreedChoiceFacts(portal.app, portal.request)).products, ask),
      material: async (portal, ask) => noneFirst(NO_MATERIAL, (await portalAgreedChoiceFacts(portal.app, portal.request)).materials, ask),
    }),
    // N33 F2: the brand's own book, read as its pages read it (openBook: the agreement, the office preview refused, the partner scope; the
    // views: no city without the contact details). Payments' fields need the price grain (the door above refuses it 403 before any read).
    portalSource(PORTAL_CUSTOMERS_FILTERS, PORTAL_BRAND_CUSTOMERS_VIEW, {
      city: async (portal, ask) => listedChoices((await bookChoiceFacts(portal.app, portal.request)).cities, ask),
    }),
    portalSource(PORTAL_PAYMENTS_FILTERS, PORTAL_BRAND_CUSTOMERS_VIEW, {
      endCustomer: async (portal, ask) => listedChoices((await bookChoiceFacts(portal.app, portal.request)).customers, ask),
      order: async (portal, ask) => listedChoices((await bookChoiceFacts(portal.app, portal.request)).orders, ask),
    }),
    ...portalSupplierSources(listedChoices), // N33 F3 + F4: the supplier's, the workshop's and the accountant's bars (./portal-supplier.ts)
  ].map((source) => [source.spec.list, source] as const),
)

export const portalFilterSourceOf = (list: string): PortalFilterSource | undefined => SOURCES.get(list)
export const portalFilterSources = (): readonly PortalFilterSource[] => [...SOURCES.values()]

/** The choices of one field: the page's right over the session's party (403), the field's own right (403), no such field (404). */
export async function readPortalChoices(app: FastifyInstance, request: FastifyRequest, list: string, field: string, query: { readonly q?: string | undefined; readonly picked: readonly string[]; readonly limit: number }): Promise<Choices> {
  const source = portalFilterSourceOf(list)
  const read = source && Object.hasOwn(source.choices, field) ? source.choices[field] : undefined
  const described = source?.spec.fields.find((entry) => entry.key === field)
  if (!source || !read || described?.kind !== 'choice') throw new NotFoundError('This list has no such filter.')
  const session = portalSessionOf(request)
  const actor = actorOf(requireContext(request))
  const place = { companyId: session.company.id, partyId: session.partyId }
  if (!can(actor, source.permission, place) || !mayFilter(described, (permission) => holds(actor, permission))) throw new ForbiddenError()
  const picked = described.codes ? query.picked : query.picked.filter(isUuid)
  const auth = portalOf(app).auth
  return read({ app, request, actor, place, locale: partnerLocaleOf(session.person.locale), inTenant: (work) => auth.inTenant(session.tenantId, session.userId, work) }, { q: query.q || undefined, picked, take: query.limit })
}
