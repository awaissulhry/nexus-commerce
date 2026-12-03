import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { PRODUCTION_STRUCTURES_MANAGE, PRODUCTION_STRUCTURES_RULES } from '@nexus/factory-domain/production/structures/permissions'
import type { CommandCaller } from '../../../core/command'
import { officeContextOf } from '../../sales/orders/access'
import { companyOf, readsAt } from './facts'
import { assertReader } from './rules'

/**
 * owr-s3-fin3 (finish audit row 21; prototype rules.js:130) — the last note of Production › Order structures: "{n} routes made on ONE
 * product for ONE customer are read before these rules: {product} · {customer}, …". True in the app: a line's customer route is read
 * before the structure a rule gives (factory-domain product/routing/route-of-line.ts routeOfLine).
 *
 *   GET /production/order-structures/customer-routes   the screen's company: the CUSTOMER routes (StyleRoute.kind) of each style's
 *                                                      current revision (its RELEASED one, else its newest DRAFT — as
 *                                                      product/routes/sources.ts picks it), of the company's styles and the
 *                                                      tenant-wide ones; each with its style and its customer by name (trade
 *                                                      name, else legal name — as product/routes/store.ts partiesOf names it),
 *                                                      by style code, then the route's place
 *
 * Read by holders of production.structures.manage OR .rules (the page's readers). The wall: a route whose customer, or whose style's
 * brand, the reader does not reach over the company (readsAt, as the rules naming a customer) is never named; nor a customer of
 * another company. Names only: no step, no minute, no price.
 */

export async function customerRoutes(caller: CommandCaller) {
  const context = officeContextOf(caller)
  assertReader(context)
  return caller.withClient(async (client) => {
    const companyId = await companyOf(client, context, [PRODUCTION_STRUCTURES_RULES, PRODUCTION_STRUCTURES_MANAGE], null)
    if (!readsAt(context, { companyId })) throw new ForbiddenError()
    const reaches = (partyId: string | null): boolean => partyId === null || readsAt(context, { companyId, partyId })
    const ofCompany = { OR: [{ companyId }, { companyId: null }] }

    // The styles that have a customer route on any revision, then each one's current revision.
    const withRoutes = await client.styleRoute.findMany({ where: { kind: 'CUSTOMER', ...ofCompany }, distinct: ['styleId'], select: { styleId: true } })
    if (withRoutes.length === 0) return { routes: [] }
    const styleIds = withRoutes.map((row) => row.styleId)
    const revisions = await client.styleRevision.findMany({ where: { styleId: { in: styleIds }, status: { in: ['RELEASED', 'DRAFT'] } }, select: { id: true, styleId: true, status: true }, orderBy: [{ revision: 'desc' }, { id: 'asc' }] })
    const current: string[] = []
    for (const styleId of styleIds) {
      const own = revisions.filter((revision) => revision.styleId === styleId)
      const pick = own.find((revision) => revision.status === 'RELEASED') ?? own[0]
      if (pick) current.push(pick.id)
    }
    if (current.length === 0) return { routes: [] }

    const routes = (await client.styleRoute.findMany({ where: { kind: 'CUSTOMER', revisionId: { in: current }, ...ofCompany }, orderBy: [{ seq: 'asc' }, { id: 'asc' }], select: { id: true, name: true, styleId: true, revisionId: true, partyId: true, seq: true } })).filter(
      (route) => route.partyId !== null && reaches(route.partyId),
    )
    if (routes.length === 0) return { routes: [] }
    const styles = new Map((await client.style.findMany({ where: { id: { in: [...new Set(routes.map((route) => route.styleId))] } }, select: { id: true, code: true, name: true, brandPartyId: true } })).map((style) => [style.id, style]))
    const partyIds = [...new Set(routes.map((route) => route.partyId!))]
    const parties = new Map((await client.party.findMany({ where: { id: { in: partyIds }, ...ofCompany }, select: { id: true, tradeName: true, legalName: true } })).map((party) => [party.id, party.tradeName ?? party.legalName]))

    const code = (route: (typeof routes)[number]): string => styles.get(route.styleId)?.code ?? ''
    const ordered = [...routes].sort((a, b) => (code(a) < code(b) ? -1 : code(a) > code(b) ? 1 : a.seq - b.seq || (a.id < b.id ? -1 : 1)))
    return {
      routes: ordered.flatMap((route) => {
        const style = styles.get(route.styleId)
        const party = parties.get(route.partyId!)
        if (!style || party === undefined || !reaches(style.brandPartyId)) return []
        return [{ id: route.id, name: route.name, style: { id: style.id, code: style.code, name: style.name }, revisionId: route.revisionId, party: { id: route.partyId!, name: party } }]
      }),
    }
  })
}
