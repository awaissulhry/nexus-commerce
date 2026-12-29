import { FLOOR_SESSION, timingProblems } from '@nexus/factory-domain/auth/floor/session'
import { SITES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { NUMBERING_MANAGE } from '@nexus/factory-domain/numbering/permissions'
import { PLANNING_SETTINGS_MANAGE } from '@nexus/factory-domain/planning/settings/permissions'
import { normaliseScale, normaliseSize } from '@nexus/factory-domain/product/sizes/rules'
import { usualMeasuresOf } from '@nexus/factory-domain/product/sizes/usual'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { PRODUCTION_CALLS_MANAGE } from '@nexus/factory-domain/production/calls/permissions'
import { PRODUCTION_DEPARTMENTS_MANAGE } from '@nexus/factory-domain/production/departments/permissions'
import { READY_DEPARTMENTS } from '@nexus/factory-domain/production/departments/ready'
import { PRODUCTION_SETTINGS_MANAGE } from '@nexus/factory-domain/production/settings/permissions'
import { SHIPPING_PACKAGING_MANAGE } from '@nexus/factory-domain/shipping/packaging/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { usualPlacesInCommand } from '../../../modules/inventory/locations/usual'
import { morningRunOnInCommand } from '../../../modules/planning/settings/morning'
import { mayManageLists, officeOf } from '../../../modules/plant/access'
import { usualCallsInCommand, type NamedCall } from '../../../modules/production/calls/usual'
import { addStarterInCommand } from '../../../modules/plant/lists/lists'
import { mayWrite } from '../../../modules/product/materials/store'
import { writeScaleInCommand } from '../../../modules/product/styles/scales'
import { ensureWorkCentres, writeReady } from '../../../modules/production/departments/make'
import { ensureStations } from '../../../modules/production/departments/stations'
import { basketsAtPrintOnInCommand } from '../../../modules/production/settings/floor-rules'
import { usualCartonsInCommand } from '../../../modules/shipping/usual-cartons'
import { shiftEndsInCommand } from '../../auth/floor/shift-ends'
import { missingSeriesInCommand } from '../../numbering/start'
import { addressFromCompanyInCommand } from '../org/site-address'
import type { FillBody, FillPart, FillResult } from './contract'
import { DEVICES_MANAGE, mayKeepPlaces, missingMachines, missingScales, officeContextOf } from './read'

/**
 * POST /admin/setup/fill — "Fill in the usual things" in ONE command: the number series an order needs, the usual size lists, the
 * ticked departments with their work centres, "Make the baskets when I print" at the sites named, the usual places, the plan of every
 * morning, the usual help calls, the ready machine types, the usual cartons. The body
 * is what the person saw in the list; each part is made by its own module's code, only where it is missing, with its own history rows
 * and events, so a second press makes nothing. Rights, per part and asked here:
 *
 *   addresses    sites.manage at the site (the only place of a company that has none gets the company's)
 *   numbers      numbering.manage for the company
 *   sizes        product.styles.manage over every company (the lists are the whole factory's)
 *   departments  production.departments.manage over every company; the work centres and the stations they need come with them
 *   baskets      production.settings.manage at the site
 *   places       inventory.locations.manage at the site, over every customer
 *   morningRun   planning.settings.manage at the site
 *   helpCalls    production.calls.manage at the site (the usual calls it lacks, SAFETY first; SAFETY switched off is switched on again)
 *   shiftEnds    devices.manage at the site (only a site that names none; the times are the ones the person saw)
 *   machines     plant.machines.manage over every company
 *   cartons      shipping.packaging.manage for the company (the usual cartons, only while it has no carton or box in use)
 *
 * A part asked for without its right is left out and named in `left`: the others are still made. With no right at all: 403.
 */
export async function fillIn(caller: CommandCaller, body: FillBody, idempotencyKey?: string): Promise<FillResult> {
  const office = officeOf(caller)
  const actor = actorOf(officeContextOf(caller))
  const left = new Set<FillPart>()
  const allowed = <T>(part: FillPart, asked: readonly T[], may: (entry: T) => boolean): T[] =>
    asked.filter((entry) => {
      if (may(entry)) return true
      left.add(part)
      return false
    })

  const wantedSites = [...new Set([...(body.addresses ?? []), ...(body.baskets ?? []), ...(body.places ?? []), ...(body.morningRun ?? []), ...(body.helpCalls ?? []), ...(body.shiftEnds ?? []).map((entry) => entry.siteId)])]
  const sites = wantedSites.length === 0 ? [] : await caller.withClient((client) => client.site.findMany({ where: { id: { in: wantedSites }, status: 'ACTIVE' }, orderBy: { id: 'asc' }, select: { id: true, companyId: true, name: true } }))
  if (sites.length !== wantedSites.length) throw new NotFoundError('Site not found.')

  const wantedCompanies = [...new Set(body.cartons ?? [])]
  const companies = wantedCompanies.length === 0 ? [] : await caller.withClient((client) => client.company.findMany({ where: { id: { in: wantedCompanies }, status: 'ACTIVE' }, orderBy: { id: 'asc' }, select: { id: true, locale: true } }))
  if (companies.length !== wantedCompanies.length) throw new NotFoundError('Company not found.')

  const numbers = allowed('numbers', body.numbers ?? [], (entry) => can(actor, NUMBERING_MANAGE, { companyId: entry.companyId }))
  const sizes = allowed('sizes', body.sizes ? [true] : [], () => mayWrite(actor, PRODUCT_STYLES_MANAGE, null)).length > 0
  const keepsDepartments = mayWrite(actor, PRODUCTION_DEPARTMENTS_MANAGE, null)
  const ticked = allowed('departments', body.departments ?? [], () => keepsDepartments)
  const centres = allowed('departments', body.workCentres ? [true] : [], () => keepsDepartments).length > 0
  const stations = allowed('departments', body.stations ? [true] : [], () => keepsDepartments).length > 0
  const at = (ids: readonly string[] | undefined) => sites.filter((site) => ids?.includes(site.id))
  const mayAt = (right: Permission) => (site: { readonly id: string; readonly companyId: string }) => can(actor, right, { companyId: site.companyId, siteId: site.id })
  const addresses = allowed('addresses', at(body.addresses), mayAt(SITES_MANAGE))
  const baskets = allowed('baskets', at(body.baskets), mayAt(PRODUCTION_SETTINGS_MANAGE))
  const places = allowed('places', at(body.places), (site) => mayKeepPlaces(actor, site))
  const morningRun = allowed('morningRun', at(body.morningRun), mayAt(PLANNING_SETTINGS_MANAGE))
  const helpCalls = allowed('helpCalls', at(body.helpCalls), mayAt(PRODUCTION_CALLS_MANAGE))
  const endsAt = new Map((body.shiftEnds ?? []).map((entry) => [entry.siteId, entry.ends] as const))
  const badEnds = (body.shiftEnds ?? []).flatMap((entry, index) => timingProblems({ idleMinutes: FLOOR_SESSION.defaultIdleMinutes, shiftEnds: entry.ends }).map((issue) => ({ path: `body/shiftEnds/${index}/ends`, message: issue.message })))
  if (badEnds.length > 0) throw new ValidationError('The ends of the shifts are not valid.', badEnds, 'Le ore di fine dei turni non vanno bene.')
  const shiftEnds = allowed('shiftEnds', at([...endsAt.keys()]), mayAt(DEVICES_MANAGE))
  const machines = allowed('machines', body.machines ? [true] : [], () => mayManageLists(office)).length > 0
  const cartons = allowed('cartons', companies, (company) => can(actor, SHIPPING_PACKAGING_MANAGE, { companyId: company.id }))
  if (left.size > 0 && numbers.length === 0 && !sizes && ticked.length === 0 && !centres && !stations && [addresses, baskets, places, morningRun, helpCalls, shiftEnds, cartons].every((part) => part.length === 0) && !machines) {
    throw new ForbiddenError('Filling in needs the right to keep the sites, the number series, the products, the departments, the floor rules, the places, the plan, the help calls, the devices, the machines or the packaging.', 'Per compilare ti serve il permesso di gestire almeno una di queste cose: stabilimenti, numerazioni, prodotti, reparti, regole di reparto, ubicazioni, piano, chiamate di aiuto, dispositivi, macchine o imballaggi.')
  }

  const { result } = await command(caller, { name: 'setup.fill', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    const made = { addresses: 0, numbers: 0, sizes: 0, departments: 0, workCentres: 0, stations: 0, baskets: 0, places: 0, morningRun: 0, shiftEnds: 0, helpCalls: 0, machines: 0, cartons: 0 }

    for (const site of addresses) if (await addressFromCompanyInCommand(tools, site)) made.addresses++

    for (const { companyId, starts } of [...numbers].sort((a, b) => (a.companyId < b.companyId ? -1 : 1))) {
      if (!(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.')
      made.numbers += (await missingSeriesInCommand(tools, companyId, starts)).length
    }

    if (sizes) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.setup-sizes', current_setting('factory.tenant_id', true)), 0))`
      // Named in the language of the company, the first one of the factory: the lists are for all its companies.
      const speaks = await tx.company.findFirst({ where: { status: 'ACTIVE' }, select: { locale: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
      for (const scale of await missingScales(tx)) {
        // With the body each size is usually for: a label prints nothing without it. The list says that somebody still checks them.
        const list = scale.sizes.map((code) => normaliseSize({ code, bodyMeasures: usualMeasuresOf(code) }))
        await writeScaleInCommand(tools, { companyId: null, fields: normaliseScale({ code: scale.code, name: speaks?.locale === 'en' ? scale.name : scale.nameIt }), dimensions: 1, sizes: list, fits: list.map(() => null), usualMeasures: true })
        made.sizes++
      }
    }

    if (ticked.length > 0) made.departments = (await writeReady(tools, ticked)).size
    const tickedKinds = READY_DEPARTMENTS.filter((entry) => ticked.includes(entry.number)).map((entry) => entry.kind)
    if (ticked.length > 0 || centres) {
      const kinds = centres
        ? (await tx.department.findMany({ where: { status: 'ACTIVE' }, select: { workCentreKind: true } })).map((row) => row.workCentreKind)
        : tickedKinds
      made.workCentres = await ensureWorkCentres(tools, kinds)
    }
    // A new department brings its station too: from the first day its people can stand there, and call for help from there.
    if (ticked.length > 0 || stations) made.stations = await ensureStations(tools, stations ? undefined : tickedKinds)

    for (const site of baskets) if (await basketsAtPrintOnInCommand(tools, site)) made.baskets++
    for (const site of places) made.places += await usualPlacesInCommand(tools, site)
    for (const site of morningRun) if (await morningRunOnInCommand(tools, site)) made.morningRun++
    for (const site of shiftEnds) if (await shiftEndsInCommand(tools, site, endsAt.get(site.id)!)) made.shiftEnds++
    const called: { siteId: string; name: string; added: NamedCall[]; safetyOn: boolean }[] = []
    for (const site of helpCalls) {
      const { added, safetyOn } = await usualCallsInCommand(tools, site)
      if (added.length === 0 && !safetyOn) continue
      made.helpCalls += added.length + (safetyOn ? 1 : 0)
      called.push({ siteId: site.id, name: site.name, added: [...added], safetyOn })
    }

    if (machines && (await missingMachines(tx)).missing > 0) {
      const added = await addStarterInCommand(tools)
      made.machines = added.classes.length + added.symptoms.length
    }

    for (const company of cartons) made.cartons += await usualCartonsInCommand(tools, company)

    // The press itself, also when everything was there already (every command is audited).
    tools.audit({ recordType: 'Tenant', recordId: office.tenantId, companyId: null, after: { filledIn: made } })
    return { made, helpCalls: called, left: [...left] }
  }).catch((error: unknown) => {
    // Another person made one of the same things in the same moment.
    if ((error as { code?: unknown } | null)?.code === 'P2002') throw new ConflictError('Somebody else is setting this up at the same time: load the page again.', 'Qualcun altro sta impostando la stessa cosa: ricarica la pagina.')
    throw error
  })
  return result
}
