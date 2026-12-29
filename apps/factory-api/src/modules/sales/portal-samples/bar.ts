import { namedFor } from '../../../platform/portal/product-name'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { brandNamesStyle, inDevelopment, type PortalLocale } from '@nexus/factory-domain/sales/portal-samples/rules'
import type { SampleStage } from '@nexus/factory-domain/sales/samples/rules'
import { PORTAL_SAMPLE_ROUNDS_FILTERS, PORTAL_SAMPLE_STYLES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { localeOf } from '../../../platform/approvals-out/store'
import type { FilterChoice } from '../../../platform/list-filters/source'
import { asksOf } from '../../../platform/list-filters/where'
import { portalReader } from '../portal-orders/access'
import { readBrandStyles, readRounds, readStyles } from './store'

/**
 * N33 — the two filter bars of the brand's Samples page (GET /portal/samples?f=&f2=): `f` the rounds' term (list portal.samples.2:
 * its first value of `product` is also the page's older `?style=`), `f2` the styles' term (list portal.samples). The page is made in
 * code from the party's own reads (./page.ts), so the bars keep the rows AFTER they are built: a style's stage, latest round and next
 * date read every round of it, never only the rounds a term keeps. What waits for the brand's decision follows neither term.
 * The choices (the styles of the party's rounds, the seasons of its own styles) come from the same reads only: the party is the
 * session's, and a style of another brand is never named.
 */

/** What the rounds bar reads of a round row (./page.ts). */
export interface RoundBarRow {
  readonly status: string
  readonly kind: string
  readonly stage: SampleStage
  readonly style: { readonly id: string }
  /** The decision's due day. */
  readonly dueDate: BusinessDate | null
  readonly shipment: { readonly sentAt: string | null; readonly receivedAt: string | null } | null
}

/** What the styles bar reads of a style row (./page.ts). */
export interface StyleBarRow {
  readonly stage: string
  readonly season: string | null
  /** The earliest due day of an open round or a waiting request: always an open one. */
  readonly nextDate: BusinessDate | null
  /** How many of the brand's decisions wait on it. */
  readonly waiting: number
}

/** A round still open (neither decided nor cancelled): only then is a past due day late. */
const isOpen = (stage: SampleStage): boolean => stage !== 'DECIDED' && stage !== 'CANCELLED'
/** The day of an instant at the company of the portal. */
const dayOf = (instant: string | null | undefined, timeZone: string): BusinessDate | null => (instant ? businessDate(new Date(instant), timeZone) : null)
/** A season as the bar says it (the text, without its spaces). */
const seasonOf = (season: string | null | undefined): string | null => season?.trim() || null

/** What the rounds term asks (400: a field the list does not have; 403: a field the person may not use). */
export const sampleRoundsAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_SAMPLE_ROUNDS_FILTERS, term)

/** What the styles term asks (400: a field the list does not have; 403: a field the person may not use). */
export const sampleStylesAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_SAMPLE_STYLES_FILTERS, term)

/** The test of a round row: true when it meets every ask. */
export const roundKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate, timeZone: string): ((row: RoundBarRow) => boolean) =>
  rowTest(
    PORTAL_SAMPLE_ROUNDS_FILTERS,
    asks,
    {
      status: (row) => row.status,
      kind: (row) => row.kind,
      product: (row) => row.style.id,
      due: (row) => ({ day: row.dueDate, open: isOpen(row.stage) }),
      sent: (row) => dayOf(row.shipment?.sentAt, timeZone),
      received: (row) => dayOf(row.shipment?.receivedAt, timeZone),
    },
    today,
  )

/** The test of a style row: true when it meets every ask. */
export const styleKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): ((row: StyleBarRow) => boolean) =>
  rowTest(
    PORTAL_SAMPLE_STYLES_FILTERS,
    asks,
    {
      stage: (row) => row.stage,
      season: (row) => seasonOf(row.season),
      next: (row) => ({ day: row.nextDate, open: true }),
      needsYou: (row) => (row.waiting > 0 ? 'yes' : null),
    },
    today,
  )

export interface SampleChoiceFacts {
  /** The styles of the party's rounds ("code · name"): never one of another brand. */
  readonly products: FilterChoice[]
  /** The seasons of the party's own styles in development. */
  readonly seasons: FilterChoice[]
}

const byLabel = (a: FilterChoice, b: FilterChoice): number => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)

/**
 * The values the two bars offer, read as the page reads (./page.ts): the party's rounds in its own scope (row-level security), then the
 * styles they name and the party's own styles in the tenant's scope as the person. A round's style is named only when it is the party's
 * own label or a style of no brand (the rule of the brand's tech packs): another brand's label is never a choice.
 */
export async function sampleChoiceFacts(app: FastifyInstance, request: FastifyRequest): Promise<SampleChoiceFacts> {
  const reader = portalReader(app, request)
  const companyId = reader.session.company.id
  const partyId = reader.session.partyId
  const locale: PortalLocale = localeOf(reader.session.person.locale)
  const rounds = await request.withClient((client) => readRounds(client, companyId))
  const named = [...new Set(rounds.map((round) => round.styleId))]
  const { own, styles } = await reader.inTenant(async (client) => {
    const own = await readBrandStyles(client, partyId, companyId)
    const styles = await readStyles(client, named.filter((id) => !own.some((style) => style.id === id)))
    return { own, styles: await namedFor(client, [...own, ...styles], locale) }
  })
  const products = styles
    .filter((style) => named.includes(style.id) && brandNamesStyle(style, partyId))
    .map((style) => ({ value: style.id, label: `${style.code} · ${style.name}` }))
  const roundsOf = (styleId: string) => rounds.filter((round) => round.styleId === styleId).map((round) => ({ ...round, createdAt: toUtcIso(round.createdAt) }))
  const seasons = new Set(own.filter((style) => inDevelopment(style, roundsOf(style.id))).flatMap((style) => seasonOf(style.season) ?? []))
  return { products: products.sort(byLabel), seasons: [...seasons].map((season) => ({ value: season, label: season })).sort(byLabel) }
}
