import type { Prisma } from '@nexus/factory-db'
import { ALONE_DOORS, type AloneDoor } from '@nexus/factory-domain/approvals/alone'
import { UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { COMPANIES_VIEW, SITES_MANAGE, SITES_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, holds, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { CERTIFIED_CATEGORIES } from '@nexus/factory-domain/compliance/cert-gate/gate'
import { siteCountry } from '@nexus/factory-domain/documents/legal'
import { INVENTORY_LOCATIONS_MANAGE, INVENTORY_LOCATIONS_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { isFiscalKind } from '@nexus/factory-domain/numbering/kinds'
import { NUMBERING_MANAGE, NUMBERING_VIEW } from '@nexus/factory-domain/numbering/permissions'
import { missingStartKinds, START_KINDS, usualPattern } from '@nexus/factory-domain/numbering/start'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { PARTIES_MANAGE, PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { PEOPLE_STRUCTURE_MANAGE, PEOPLE_STRUCTURE_VIEW } from '@nexus/factory-domain/people/structure/permissions'
import { PLANNING_VIEW } from '@nexus/factory-domain/planning/permissions'
import { PLANNING_SETTINGS_MANAGE } from '@nexus/factory-domain/planning/settings/permissions'
import { USUAL_RUN_TIME } from '@nexus/factory-domain/planning/settings/settings'
import { PLANT_VIEW } from '@nexus/factory-domain/plant/permissions'
import { missingStarter } from '@nexus/factory-domain/plant/starter'
import { languageOfWorker } from '@nexus/factory-domain/privacy/floor-languages'
import type { BodyMeasures } from '@nexus/factory-domain/product/sizes/rules'
import { USUAL_SCALES, waitsForALook, type UsualScale } from '@nexus/factory-domain/product/sizes/usual'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { PRODUCTION_CALLS_MANAGE, PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { helpButtonsOf } from '@nexus/factory-domain/production/calls/usual'
import { PRODUCTION_DEPARTMENTS_MANAGE } from '@nexus/factory-domain/production/departments/permissions'
import { floorRulesStatus, scanSubjectOf } from '@nexus/factory-domain/production/settings/monitoring'
import { PRODUCTION_SETTINGS_MANAGE, PRODUCTION_SETTINGS_VIEW } from '@nexus/factory-domain/production/settings/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { PRICE_LISTS_MANAGE, PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { QUALITY_LOTS_RELEASE } from '@nexus/factory-domain/quality/lab/permissions'
import { SHIPPING_PACKAGING_MANAGE } from '@nexus/factory-domain/shipping/packaging/permissions'
import { SHIPPING_SETTINGS_MANAGE, SHIPPING_SETTINGS_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { actorOf, type RequestContext } from '../../../core/context'
import { reachesWholeWarehouse } from '../../../modules/inventory/ledger/access'
import { missingPlacesOf } from '../../../modules/inventory/locations/usual'
import { mayManageLists, officeOf } from '../../../modules/plant/access'
import { usualCallsOf } from '../../../modules/production/calls/usual'
import { mayWrite } from '../../../modules/product/materials/store'
import { PARTY_SCOPE } from '../../../modules/parties/store'
import { SCALE_SCOPE } from '../../../modules/product/styles/store'
import { styleWall } from '../../../modules/product/styles/styles'
import { seenOrdersOf, seenRequestsOf } from '../../../modules/sales/orders/access'
import { dayValue, priceListWall } from '../../../modules/sales/pricelists/store'
import { STANDING_PRINT } from '../../../modules/production/print-start/standing'
import { missingCentres } from '../../../modules/production/departments/make'
import { missingStations } from '../../../modules/production/departments/stations'
import { DEPARTMENT_COLUMNS, departmentViewOf } from '../../../modules/production/departments/read'
import { cartonsOf } from '../../../modules/shipping/usual-cartons'
import { noticesOf } from '../org/floor-languages'
import { addressesToStart } from '../org/site-address'
import { aloneCompanies } from '../../approvals/alone'
import { emergencyOf } from '../../auth/floor/emergency'
import { siteShiftEnds } from '../../auth/floor/shift-ends'
import type { SetupView } from './contract'

/**
 * GET /admin/setup — what a factory has of the usual things and what it lacks, each part read only by who may read it:
 *   numbers      the series one order needs, per active company (numbering.view)
 *   sizes        the size lists (product.styles.view); the usual two are missing only when there is none at all; `look`: nobody looked at their usual body measures
 *   departments  every department, and the work centres and the stations their kinds lack at a plant (as the departments' own read, or who keeps them)
 *   baskets      the active plants with "Make the baskets when I print" (production.settings.view)
 *   places       the active plants and the usual places each lacks (inventory.locations.view, over every customer: a place names them all)
 *   morningRun   the active plants and when the plan runs there every day (planning.view)
 *   helpCalls    the active sites with a floor, their help calls and the usual ones each lacks, SAFETY first (production.calls.view); one
 *                switched off is not missing, but a site whose SAFETY is off or was never there says so
 *   emergency    the active sites with a floor and the number to call when someone is badly hurt (devices.view)
 *   addresses    the active plants and warehouses, and whether each says where it is; its company's address to propose (sites.view)
 *   shiftEnds    the active sites with a floor and when their shifts end; none: the usual ends to propose (devices.view)
 *   machines     the machine types (plant.view); the ready set is missing only when there is none at all
 *   cartons      the active companies, their cartons and boxes in use and the usual ones to make while there is none (shipping.settings.view)
 *   packages     the active companies and whether their customers can ask for a package in the portal (shipping.settings.view); off is a choice
 *   products     the products that are not archived, and whether the law lets one of them be printed (product.styles.view)
 *   firstBasket  was a basket ever printed; until then the order that is nearest to its print (orders.view)
 *   prices       is there a price in force that a customer gets: of the list for everybody, of a list some customer has, or an agreed one
 *                (pricelists.view); never an amount. `lone`: a list in force that nobody has, so it prices no order
 *   customers    the customers and brands that are not archived (parties.view)
 *   teams        the active plants, their teams that take orders and who is in them now, as a number (people.structure.view)
 *   floorNames   the active sites with a floor and what their records name: with the worker's name the legal basis must be on record
 *                (production.settings.view)
 *   languages    the active sites with a floor, their languages, and those a worker reads that are not on yet (sites.view and workers.view)
 * Lists with something of the factory's own in them are the factory's: nothing is ever proposed for them (the size lists, the machines).
 */

const DEVICES_VIEW: Permission = 'devices.view'
export const DEVICES_MANAGE: Permission = 'devices.manage'

export function officeContextOf(caller: CommandCaller): RequestContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  return context
}

const WORKERS_VIEW = 'workers.view' satisfies Permission

/** A list in use with more than one size ("One size" of a product without sizes is no size list). */
const isList = (scale: { readonly status: string; readonly _count: { readonly sizes: number } }): boolean => scale.status === 'ACTIVE' && scale._count.sizes > 1

/** The usual size lists to make: none while the factory has one in use; a code an archived list keeps is not made again. */
export async function missingScales(db: Pick<CommandTx, 'sizeScale'>): Promise<UsualScale[]> {
  const scales = await db.sizeScale.findMany({ select: { code: true, status: true, _count: { select: { sizes: true } } } })
  if (scales.some(isList)) return []
  const taken = new Set(scales.map((scale) => scale.code))
  return USUAL_SCALES.filter((scale) => !taken.has(scale.code))
}

/** For everybody, or a customer has it: on their own row, or by the terms of a company that did not end. (That it was given once says nothing.) */
const HAS: Prisma.PriceListWhereInput = { OR: [{ kind: 'BASE' }, { parties: { some: {} } }, { partyCompanyTerms: { some: { endedAt: null } } }] }
/** The lists an order reads (modules/sales/pricelists/store.ts priceChainOf): those, and one that such a list falls back to. */
const SOMEBODY_HAS: Prisma.PriceListWhereInput = {
  OR: [HAS, { fallbackOf: { some: { AND: [{ status: 'ACTIVE' }, HAS] } } }, { fallbackOf: { some: { status: 'ACTIVE', fallbackOf: { some: { AND: [{ status: 'ACTIVE' }, HAS] } } } } }],
}

/** How many machine types and signs of trouble the ready set adds: none while the factory has a type. */
export async function missingMachines(db: Pick<CommandTx, 'machineClass' | 'machineSymptom'>): Promise<{ types: number; missing: number }> {
  const types = await db.machineClass.count()
  if (types > 0) return { types, missing: 0 }
  const symptoms = await db.machineSymptom.findMany({ select: { code: true } })
  const missing = missingStarter(new Set(), new Set(symptoms.map((row) => row.code)))
  return { types, missing: missing.classes.length + missing.symptoms.length }
}

/** May the person make places at the site: the right there, over every customer (the warehouse holds everybody's goods). */
export const mayKeepPlaces = (actor: Actor, site: { readonly id: string; readonly companyId: string }): boolean =>
  can(actor, INVENTORY_LOCATIONS_MANAGE, { companyId: site.companyId, siteId: site.id }) && reachesWholeWarehouse(actor, INVENTORY_LOCATIONS_MANAGE, { companyId: site.companyId, siteId: site.id })

const todayValue = (): Date => dayValue(businessDate(serverClock.now(), BUSINESS_TIME_ZONE))

/**
 * The first print of such a product is not stopped by the law: it was said whether it protects, and it is of no category that needs a certificate
 * (cert-gate CERTIFIED_CATEGORIES), or one that holds today covers it. For the first look only: which size and colour, and whether an own-brand
 * certificate has its base in force, the print asks itself; a company that took the certificate off its release prints before this says so.
 */
const printable = (today: Date): Prisma.StyleWhereInput => ({
  protectionSaid: true,
  OR: [{ ppeCategory: { notIn: [...CERTIFIED_CATEGORIES] } }, { coverage: { some: { status: 'ACTIVE', certificate: { status: 'VALID', validFrom: { lte: today }, validTo: { gte: today } } } } }],
})

/** The first basket of the orders this person sees: printed, or the order that is nearest to it (the newest of its state). */
async function firstBasketOf(client: Pick<CommandTx, 'orderPrint' | 'salesOrder' | 'portalOrderRequest'>, actor: Actor): Promise<Omit<NonNullable<SetupView['firstBasket']>, 'alone'>> {
  const may = holds(actor, ORDERS_MANAGE)
  const seen = seenOrdersOf(actor, null)
  if (await client.orderPrint.findFirst({ where: { ...STANDING_PRINT, salesOrder: seen }, select: { id: true } })) return { printed: true, may, order: null }
  const newest = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
  const orderAt = (status: Prisma.SalesOrderWhereInput['status']) => client.salesOrder.findFirst({ where: { AND: [seen, { status }] }, orderBy: newest, select: { id: true } })
  // Orders that were made and shipped with no print here (brought in from before): the first basket was long ago, whatever was confirmed since.
  if (await orderAt({ notIn: ['CONFIRMED', 'PENDING_APPROVAL', 'CANCELLED'] })) return { printed: true, may, order: null }
  const confirmed = await orderAt('CONFIRMED')
  if (confirmed) return { printed: false, may, order: { kind: 'ORDER', id: confirmed.id, state: 'CONFIRMED' } }
  const waits = await orderAt('PENDING_APPROVAL')
  if (waits) return { printed: false, may, order: { kind: 'ORDER', id: waits.id, state: 'WAITS' } }
  const requestAt = (status: 'SENT' | 'DRAFT') => client.portalOrderRequest.findFirst({ where: { AND: [seenRequestsOf(actor, null), { status }] }, orderBy: newest, select: { id: true } })
  const sent = await requestAt('SENT')
  const open = sent ?? (await requestAt('DRAFT'))
  return { printed: false, may, order: open && { kind: 'REQUEST', id: open.id, state: sent ? 'SENT' : 'DRAFT' } }
}

/**
 * Is this very person alone for both yeses of a first basket, the release of the leather and the check of what is sewn, in every active company? It is
 * asked where the acts ask it (platform/approvals/alone), each with its door: a company that said yes to an older list has not opened the later one.
 * In doubt no: that two people are needed is always the safe thing to say.
 */
const YESES = [
  { permission: QUALITY_LOTS_RELEASE, door: 'LOTS' },
  { permission: QUALITY_INSPECTIONS_RECORD, door: 'LAST_CHECK' },
] as const satisfies readonly { readonly permission: Permission; readonly door: AloneDoor }[]
async function aloneEverywhere(client: CommandTx, actor: Actor, personId: string): Promise<boolean> {
  const companies = await client.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })
  if (companies.length === 0 || !companies.every((company) => YESES.every(({ permission }) => can(actor, permission, { companyId: company.id })))) return false
  for (const { permission, door } of YESES) {
    const lists = await aloneCompanies(client, { personId, permission })
    if (!companies.every((company) => (lists.get(company.id) ?? 0) >= ALONE_DOORS[door])) return false
  }
  return true
}

export async function readSetup(caller: CommandCaller): Promise<SetupView> {
  const context = officeContextOf(caller)
  const office = officeOf(caller)
  const actor = actorOf(context)
  const keepsDepartments = mayWrite(actor, PRODUCTION_DEPARTMENTS_MANAGE, null)
  const departmentsRight = holds(actor, WORKORDERS_VIEW) ? WORKORDERS_VIEW : holds(actor, PRODUCT_STYLES_VIEW) ? PRODUCT_STYLES_VIEW : holds(actor, PRODUCTION_DEPARTMENTS_MANAGE) ? PRODUCTION_DEPARTMENTS_MANAGE : null

  return caller.withClient(async (client) => {
    let numbers: SetupView['numbers'] = null
    if (holds(actor, NUMBERING_VIEW)) {
      const companies = await client.company.findMany({
        where: { AND: [scopeWhere(actor, NUMBERING_VIEW, { company: 'id' }) as Prisma.CompanyWhereInput, { status: 'ACTIVE' }] },
        orderBy: { code: 'asc' },
        select: { id: true, code: true, legalName: true, tradeName: true },
      })
      const series = await client.numberSeries.findMany({ where: { companyId: { in: companies.map((company) => company.id) } }, select: { companyId: true, kind: true } })
      numbers = {
        companies: companies.map((company) => ({
          companyId: company.id,
          code: company.code,
          name: company.tradeName ?? company.legalName,
          may: can(actor, NUMBERING_MANAGE, { companyId: company.id }),
          needed: START_KINDS.length,
          missing: missingStartKinds(series.filter((row) => row.companyId === company.id)).map((kind) => ({ kind, fiscal: isFiscalKind(kind), pattern: usualPattern(kind) })),
        })),
      }
    }

    let sizes: SetupView['sizes'] = null
    if (holds(actor, PRODUCT_STYLES_VIEW)) {
      const scales = await client.sizeScale.findMany({ where: scopeWhere(actor, PRODUCT_STYLES_VIEW, SCALE_SCOPE) as Prisma.SizeScaleWhereInput, orderBy: { code: 'asc' }, select: { id: true, name: true, status: true, usualMeasures: true, _count: { select: { sizes: true } } } })
      const lists = scales.filter(isList)
      const usual = lists.filter((scale) => scale.usualMeasures)
      const measured = usual.length === 0 ? [] : await client.size.findMany({ where: { scaleId: { in: usual.map((scale) => scale.id) } }, select: { scaleId: true, code: true, bodyMeasures: true } })
      // The same question as the garment's label asks (product/sizes/usual waitsForALook): a size with numbers of its own is the maker's word.
      const look = usual.filter((scale) => measured.some((size) => size.scaleId === scale.id && waitsForALook(scale, { code: size.code, bodyMeasures: (size.bodyMeasures as BodyMeasures | null) ?? null }))).map(({ id, name }) => ({ id, name }))
      const may = mayWrite(actor, PRODUCT_STYLES_MANAGE, null)
      sizes = { may, lists: lists.length, look, missing: may ? (await missingScales(client)).map(({ code, name }) => ({ code, name })) : [] }
    }

    let departments: SetupView['departments'] = null
    if (departmentsRight) {
      const rows = await client.department.findMany({
        where: scopeWhere(actor, departmentsRight, { company: { field: 'companyId', nullable: true } }) as Prisma.DepartmentWhereInput,
        orderBy: [{ seq: 'asc' }, { number: 'asc' }],
        select: DEPARTMENT_COLUMNS,
      })
      const kinds = rows.filter((row) => row.status === 'ACTIVE').map((row) => row.workCentreKind)
      departments = {
        may: keepsDepartments,
        departments: rows.map(departmentViewOf),
        missingCentres: keepsDepartments ? (await missingCentres(client, kinds)).map(({ siteId, siteCode, kind, name }) => ({ siteId, siteCode, kind, name })) : [],
        missingStations: keepsDepartments ? (await missingStations(client)).map(({ siteId, siteCode, kind, name }) => ({ siteId, siteCode, kind, name })) : [],
      }
    }

    let baskets: SetupView['baskets'] = null
    if (holds(actor, PRODUCTION_SETTINGS_VIEW)) {
      const sites = await client.site.findMany({
        where: { AND: [scopeWhere(actor, PRODUCTION_SETTINGS_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput, { kind: 'PLANT', status: 'ACTIVE' }] },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        select: { id: true, companyId: true, name: true },
      })
      const rules = await client.productionSettings.findMany({ where: { id: { in: sites.map((site) => site.id) } }, select: { id: true, basketsAtPrint: true } })
      const on = new Set(rules.filter((row) => row.basketsAtPrint).map((row) => row.id))
      baskets = { sites: sites.map((site) => ({ siteId: site.id, companyId: site.companyId, name: site.name, on: on.has(site.id), may: can(actor, PRODUCTION_SETTINGS_MANAGE, { companyId: site.companyId, siteId: site.id }) })) }
    }

    /** The active sites the person reads with this right, of these kinds. */
    const sitesOf = (right: Permission, kinds: readonly ('PLANT' | 'WAREHOUSE')[]) =>
      client.site.findMany({
        where: { AND: [scopeWhere(actor, right, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput, { kind: { in: [...kinds] }, status: 'ACTIVE' }] },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        select: { id: true, companyId: true, name: true, address: true, company: { select: { locale: true, address: true, country: true } } },
      })
    const mayAt = (right: Permission, site: { readonly id: string; readonly companyId: string }) => can(actor, right, { companyId: site.companyId, siteId: site.id })

    let places: SetupView['places'] = null
    if (holds(actor, INVENTORY_LOCATIONS_VIEW)) {
      const sites = (await sitesOf(INVENTORY_LOCATIONS_VIEW, ['PLANT'])).filter((site) => reachesWholeWarehouse(actor, INVENTORY_LOCATIONS_VIEW, { companyId: site.companyId, siteId: site.id }))
      const missing = await missingPlacesOf(client, sites.map((site) => site.id))
      const counts = new Map((sites.length === 0 ? [] : await client.location.groupBy({ by: ['siteId'], where: { siteId: { in: sites.map((site) => site.id) }, status: 'ACTIVE' }, _count: { _all: true } })).map((row) => [row.siteId, row._count._all]))
      places = {
        sites: sites.map((site) => ({
          siteId: site.id,
          companyId: site.companyId,
          name: site.name,
          places: counts.get(site.id) ?? 0,
          missing: (missing.get(site.id) ?? []).map((place) => ({ kind: place.kind, name: place.name[site.company.locale === 'en' ? 'en' : 'it'] })),
          may: mayKeepPlaces(actor, site),
        })),
      }
    }

    let morningRun: SetupView['morningRun'] = null
    if (holds(actor, PLANNING_VIEW)) {
      const sites = await sitesOf(PLANNING_VIEW, ['PLANT'])
      const at = new Map((sites.length === 0 ? [] : await client.planningSettings.findMany({ where: { id: { in: sites.map((site) => site.id) } }, select: { id: true, scheduledRunTime: true } })).map((row) => [row.id, row.scheduledRunTime]))
      morningRun = { usual: USUAL_RUN_TIME, sites: sites.map((site) => ({ siteId: site.id, companyId: site.companyId, name: site.name, at: at.get(site.id) ?? null, may: mayAt(PLANNING_SETTINGS_MANAGE, site) })) }
    }

    let helpCalls: SetupView['helpCalls'] = null
    if (holds(actor, PRODUCTION_CALLS_VIEW)) {
      const sites = await sitesOf(PRODUCTION_CALLS_VIEW, ['PLANT', 'WAREHOUSE'])
      const usual = await usualCallsOf(client, sites.map((site) => site.id))
      helpCalls = {
        sites: sites.map((site) => {
          const { calls, safety, missing } = usual.get(site.id)!
          return { siteId: site.id, companyId: site.companyId, name: site.name, calls: helpButtonsOf(calls), safety, missing: missing.map(({ code, labelIt, labelEn }) => ({ code, labelIt, labelEn })), may: mayAt(PRODUCTION_CALLS_MANAGE, site) }
        }),
      }
    }

    let emergency: SetupView['emergency'] = null
    if (holds(actor, DEVICES_VIEW)) {
      const sites = await sitesOf(DEVICES_VIEW, ['PLANT', 'WAREHOUSE'])
      const numbersOf = await emergencyOf(client, sites.map((site) => site.id))
      emergency = {
        sites: sites.map((site) => {
          const own = numbersOf.get(site.id)!
          return { siteId: site.id, companyId: site.companyId, name: site.name, number: own.number, start: own.start, confirmed: own.confirmed, may: mayAt(DEVICES_MANAGE, site) }
        }),
      }
    }

    let addresses: SetupView['addresses'] = null
    if (holds(actor, SITES_VIEW)) {
      const sites = await sitesOf(SITES_VIEW, ['PLANT', 'WAREHOUSE'])
      const usual = await addressesToStart(client, sites.filter((site) => can(actor, COMPANIES_VIEW, { companyId: site.companyId })).map((site) => site.id))
      addresses = { sites: sites.map((site) => ({ siteId: site.id, companyId: site.companyId, name: site.name, written: site.address !== null, usual: usual.get(site.id) ?? null, may: mayAt(SITES_MANAGE, site) })) }
    }

    let shiftEnds: SetupView['shiftEnds'] = null
    if (holds(actor, DEVICES_VIEW)) {
      const sites = await sitesOf(DEVICES_VIEW, ['PLANT', 'WAREHOUSE'])
      const endsOf = await siteShiftEnds(client, sites)
      shiftEnds = {
        sites: sites.map((site) => {
          const own = endsOf.get(site.id)!
          return { siteId: site.id, companyId: site.companyId, name: site.name, ends: [...own.ends], usual: [...own.usual], may: mayAt(DEVICES_MANAGE, site) }
        }),
      }
    }

    const machines: SetupView['machines'] = holds(actor, PLANT_VIEW) ? { may: mayManageLists(office), ...(await missingMachines(client)) } : null

    let cartons: SetupView['cartons'] = null
    if (holds(actor, SHIPPING_SETTINGS_VIEW) || holds(actor, SHIPPING_PACKAGING_MANAGE)) {
      const right = holds(actor, SHIPPING_SETTINGS_VIEW) ? SHIPPING_SETTINGS_VIEW : SHIPPING_PACKAGING_MANAGE
      const companies = await client.company.findMany({
        where: { AND: [scopeWhere(actor, right, { company: 'id' }) as Prisma.CompanyWhereInput, { status: 'ACTIVE' }] },
        orderBy: { code: 'asc' },
        select: { id: true, legalName: true, tradeName: true, locale: true },
      })
      const boxes = await cartonsOf(client, companies)
      cartons = {
        companies: companies.map((company) => ({
          companyId: company.id,
          name: company.tradeName ?? company.legalName,
          boxes: boxes.get(company.id)!.boxes,
          missing: boxes.get(company.id)!.missing.map((carton) => ({ name: carton.name[company.locale === 'en' ? 'en' : 'it'], lengthCm: Number(carton.innerLengthCm), widthCm: Number(carton.innerWidthCm), heightCm: Number(carton.innerHeightCm), maxWeightKg: Number(carton.maxWeightKg) })),
          may: can(actor, SHIPPING_PACKAGING_MANAGE, { companyId: company.id }),
        })),
      }
    }

    let packages: SetupView['packages'] = null
    if (holds(actor, SHIPPING_SETTINGS_VIEW)) {
      const companies = await client.company.findMany({
        where: { AND: [scopeWhere(actor, SHIPPING_SETTINGS_VIEW, { company: 'id' }) as Prisma.CompanyWhereInput, { status: 'ACTIVE' }] },
        orderBy: { code: 'asc' },
        select: { id: true, legalName: true, tradeName: true },
      })
      const rules = await client.packageRule.findMany({ where: { companyId: { in: companies.map((company) => company.id) }, partyId: null, portalOn: true }, select: { companyId: true } })
      const on = new Set(rules.map((rule) => rule.companyId))
      packages = { companies: companies.map((company) => ({ companyId: company.id, name: company.tradeName ?? company.legalName, on: on.has(company.id), may: can(actor, SHIPPING_SETTINGS_MANAGE, { companyId: company.id }) })) }
    }

    let products: SetupView['products'] = null
    if (holds(actor, PRODUCT_STYLES_VIEW)) {
      const mine: Prisma.StyleWhereInput = { AND: [styleWall(actor), { status: { not: 'ARCHIVED' } }] }
      const count = await client.style.count({ where: mine })
      const free = count > 0 && (await client.style.findFirst({ where: { AND: [mine, printable(todayValue())] }, select: { id: true } })) !== null
      const stopped = count === 0 || free ? null : await client.style.findFirst({ where: mine, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, name: true, protectionSaid: true } })
      products = {
        may: holds(actor, PRODUCT_STYLES_MANAGE),
        count,
        ready: free,
        stopped: stopped && { id: stopped.id, name: stopped.name, waits: stopped.protectionSaid ? 'CERTIFICATE' : 'PROTECTION', may: holds(actor, stopped.protectionSaid ? CERTIFICATES_MANAGE : PRODUCT_STYLES_MANAGE) },
      }
    }

    let firstBasket: SetupView['firstBasket'] = null
    if (holds(actor, ORDERS_VIEW)) firstBasket = { ...(await firstBasketOf(client, actor)), alone: 'actorId' in context && (await aloneEverywhere(client, actor, context.actorId)) }

    let prices: SetupView['prices'] = null
    if (holds(actor, PRICE_LISTS_VIEW)) {
      const mine = priceListWall(actor)
      // The day on which an order looks for its price today (sales/pricelists): one day for every company, so the point says what an order finds.
      const today = todayValue()
      const inUse = (version: Prisma.PriceListVersionWhereInput): Prisma.PriceListWhereInput => ({ status: 'ACTIVE', versions: { some: { AND: [version, { entries: { some: {} } }] } } })
      // In the money of a company that may use it: an order reads no other.
      const companies = await client.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true, currency: true } })
      const inMoney: Prisma.PriceListWhereInput = { OR: companies.map(({ id, currency }) => ({ currency, OR: [{ companyId: id }, { companyId: null }] })) }
      const inForce = { AND: [mine, inMoney, inUse({ status: 'ACTIVE', validFrom: { lte: today }, OR: [{ validTo: null }, { validTo: { gte: today } }] })] }
      const listed = await client.priceList.count({ where: { AND: [inForce, SOMEBODY_HAS] } })
      const agreed = listed > 0 ? 0 : await client.agreedPrice.count({ where: { AND: [scopeWhere(actor, PRICE_LISTS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.AgreedPriceWhereInput, { state: 'AGREED' }] } })
      const ready = listed + agreed > 0
      const lone = ready ? null : await client.priceList.findFirst({ where: inForce, orderBy: { code: 'asc' }, select: { id: true, name: true } })
      // Written, and it holds from a later day or not at all yet.
      const written = async () => (await client.priceList.count({ where: { AND: [mine, inUse({ OR: [{ status: 'DRAFT' }, { status: 'ACTIVE', validFrom: { gt: today } }] })] } })) > 0
      prices = { may: holds(actor, PRICE_LISTS_MANAGE) && holds(actor, 'money.price'), ready, draft: ready ? false : await written(), lone }
    }

    let customers: SetupView['customers'] = null
    if (holds(actor, PARTIES_VIEW)) {
      const mine = scopeWhere(actor, PARTIES_VIEW, PARTY_SCOPE) as Prisma.PartyWhereInput
      customers = { may: holds(actor, PARTIES_MANAGE), count: await client.party.count({ where: { AND: [mine, { roles: { hasSome: ['CUSTOMER', 'BRAND'] }, status: { not: 'ARCHIVED' } }] } }) }
    }

    let teams: SetupView['teams'] = null
    if (holds(actor, PEOPLE_STRUCTURE_VIEW)) {
      const sites = await sitesOf(PEOPLE_STRUCTURE_VIEW, ['PLANT'])
      const rows = await client.team.groupBy({ by: ['siteId'], where: { siteId: { in: sites.map((site) => site.id) }, status: 'ACTIVE', takesOrders: true }, _count: { _all: true } })
      const at = new Map(rows.map((row) => [row.siteId, row._count._all]))
      const today = todayValue()
      const inside = await client.teamMember.groupBy({
        by: ['siteId'],
        where: { siteId: { in: sites.map((site) => site.id) }, team: { status: 'ACTIVE', takesOrders: true }, OR: [{ until: null }, { until: { gte: today } }] },
        _count: { _all: true },
      })
      const people = new Map(inside.map((row) => [row.siteId, row._count._all]))
      teams = { sites: sites.map((site) => ({ siteId: site.id, companyId: site.companyId, name: site.name, teams: at.get(site.id) ?? 0, people: people.get(site.id) ?? 0, may: mayAt(PEOPLE_STRUCTURE_MANAGE, site) })) }
    }

    let floorNames: SetupView['floorNames'] = null
    if (holds(actor, PRODUCTION_SETTINGS_VIEW)) {
      const sites = await sitesOf(PRODUCTION_SETTINGS_VIEW, ['PLANT', 'WAREHOUSE'])
      const rules = new Map((await client.productionSettings.findMany({ where: { id: { in: sites.map((site) => site.id) } }, select: { id: true, scanSubject: true, monitoringBasis: true } })).map((row) => [row.id, row]))
      floorNames = {
        sites: sites.map((site) => {
          const row = rules.get(site.id) ?? null
          const scanSubject = scanSubjectOf(row)
          const inItaly = siteCountry(site, site.company) === 'IT'
          const { readyForFloor } = floorRulesStatus({ scanSubject, basisOnRecord: (row?.monitoringBasis ?? null) !== null, inItaly })
          return { siteId: site.id, companyId: site.companyId, name: site.name, state: readyForFloor ? (scanSubject === 'STATION' ? ('STATION' as const) : ('NAMES' as const)) : ('NO_BASIS' as const), inItaly, may: mayAt(PRODUCTION_SETTINGS_MANAGE, site) }
        }),
      }
    }

    let languages: SetupView['languages'] = null
    if (holds(actor, SITES_VIEW) && holds(actor, WORKERS_VIEW)) {
      const sites = (await sitesOf(SITES_VIEW, ['PLANT', 'WAREHOUSE'])).filter((site) => mayAt(WORKERS_VIEW, site))
      const locales = new Map((await client.site.findMany({ where: { id: { in: sites.map((site) => site.id) } }, select: { id: true, floorLocales: true } })).map((row) => [row.id, row.floorLocales]))
      const read = await client.worker.groupBy({ by: ['siteId', 'locale'], where: { siteId: { in: sites.map((site) => site.id) }, status: 'ACTIVE' }, orderBy: [{ siteId: 'asc' }, { locale: 'asc' }], _count: { _all: true } })
      const letters = await noticesOf(client, sites.map((site) => site.companyId))
      languages = {
        sites: sites.map((site) => {
          const current = locales.get(site.id) ?? []
          const letter = letters.get(site.companyId)?.locales ?? null
          const waiting = read.flatMap((row) => {
            const state = row.siteId === site.id ? languageOfWorker(row.locale, { current, noticeLanguages: letter }) : 'THERE'
            return state === 'ON' || state === 'WAITS' ? [{ locale: row.locale, workers: row._count._all, letter: letter?.includes(row.locale) ?? false }] : []
          })
          return { siteId: site.id, companyId: site.companyId, name: site.name, locales: [...current], waiting, may: mayAt(SITES_MANAGE, site) }
        }),
      }
    }

    return { numbers, sizes, departments, baskets, places, morningRun, helpCalls, emergency, addresses, shiftEnds, machines, cartons, packages, products, firstBasket, prices, customers, teams, floorNames, languages }
  })
}
