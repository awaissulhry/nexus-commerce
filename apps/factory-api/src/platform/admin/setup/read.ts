import type { Prisma } from '@nexus/factory-db'
import { UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { can, holds, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_LOCATIONS_MANAGE, INVENTORY_LOCATIONS_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { isFiscalKind } from '@nexus/factory-domain/numbering/kinds'
import { NUMBERING_MANAGE, NUMBERING_VIEW } from '@nexus/factory-domain/numbering/permissions'
import { missingStartKinds, START_KINDS, usualPattern } from '@nexus/factory-domain/numbering/start'
import { PLANNING_VIEW } from '@nexus/factory-domain/planning/permissions'
import { PLANNING_SETTINGS_MANAGE } from '@nexus/factory-domain/planning/settings/permissions'
import { USUAL_RUN_TIME } from '@nexus/factory-domain/planning/settings/settings'
import { PLANT_VIEW } from '@nexus/factory-domain/plant/permissions'
import { missingStarter } from '@nexus/factory-domain/plant/starter'
import { USUAL_SCALES, type UsualScale } from '@nexus/factory-domain/product/sizes/usual'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { PRODUCTION_CALLS_MANAGE, PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { helpButtonsOf } from '@nexus/factory-domain/production/calls/usual'
import { PRODUCTION_DEPARTMENTS_MANAGE } from '@nexus/factory-domain/production/departments/permissions'
import { PRODUCTION_SETTINGS_MANAGE, PRODUCTION_SETTINGS_VIEW } from '@nexus/factory-domain/production/settings/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { reachesWholeWarehouse } from '../../../modules/inventory/ledger/access'
import { missingPlacesOf } from '../../../modules/inventory/locations/usual'
import { mayManageLists, officeOf } from '../../../modules/plant/access'
import { usualCallsOf } from '../../../modules/production/calls/usual'
import { mayWrite } from '../../../modules/product/materials/store'
import { SCALE_SCOPE } from '../../../modules/product/styles/store'
import { missingCentres } from '../../../modules/production/departments/make'
import { missingStations } from '../../../modules/production/departments/stations'
import { DEPARTMENT_COLUMNS, departmentViewOf } from '../../../modules/production/departments/read'
import { emergencyOf } from '../../auth/floor/emergency'
import type { SetupView } from './contract'

/**
 * GET /admin/setup — what a factory has of the usual things and what it lacks, each part read only by who may read it:
 *   numbers      the series one order needs, per active company (numbering.view)
 *   sizes        the size lists (product.styles.view); the usual two are missing only when there is none at all
 *   departments  every department, and the work centres and the stations their kinds lack at a plant (as the departments' own read, or who keeps them)
 *   baskets      the active plants with "Make the baskets when I print" (production.settings.view)
 *   places       the active plants and the usual places each lacks (inventory.locations.view, over every customer: a place names them all)
 *   morningRun   the active plants and when the plan runs there every day (planning.view)
 *   helpCalls    the active sites with a floor, their help calls and the usual ones each lacks, SAFETY first (production.calls.view); one
 *                switched off is not missing, but a site whose SAFETY is off or was never there says so
 *   emergency    the active sites with a floor and the number to call when someone is badly hurt (devices.view)
 *   machines     the machine types (plant.view); the ready set is missing only when there is none at all
 * Lists with something of the factory's own in them are the factory's: nothing is ever proposed for them (the size lists, the machines).
 */

const DEVICES_VIEW: Permission = 'devices.view'
const DEVICES_MANAGE: Permission = 'devices.manage'

export function officeContextOf(caller: CommandCaller): RequestContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  return context
}

/** A list in use with more than one size ("One size" of a product without sizes is no size list). */
const isList = (scale: { readonly status: string; readonly _count: { readonly sizes: number } }): boolean => scale.status === 'ACTIVE' && scale._count.sizes > 1

/** The usual size lists to make: none while the factory has one in use; a code an archived list keeps is not made again. */
export async function missingScales(db: Pick<CommandTx, 'sizeScale'>): Promise<UsualScale[]> {
  const scales = await db.sizeScale.findMany({ select: { code: true, status: true, _count: { select: { sizes: true } } } })
  if (scales.some(isList)) return []
  const taken = new Set(scales.map((scale) => scale.code))
  return USUAL_SCALES.filter((scale) => !taken.has(scale.code))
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
      const scales = await client.sizeScale.findMany({ where: scopeWhere(actor, PRODUCT_STYLES_VIEW, SCALE_SCOPE) as Prisma.SizeScaleWhereInput, select: { status: true, _count: { select: { sizes: true } } } })
      const lists = scales.filter(isList).length
      const may = mayWrite(actor, PRODUCT_STYLES_MANAGE, null)
      sizes = { may, lists, missing: may ? (await missingScales(client)).map(({ code, name }) => ({ code, name })) : [] }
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
        missingCentres: keepsDepartments ? (await missingCentres(client, kinds)).map(({ siteId, siteCode, kind }) => ({ siteId, siteCode, kind })) : [],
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
        select: { id: true, companyId: true, name: true, company: { select: { locale: true } } },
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

    const machines: SetupView['machines'] = holds(actor, PLANT_VIEW) ? { may: mayManageLists(office), ...(await missingMachines(client)) } : null
    return { numbers, sizes, departments, baskets, places, morningRun, helpCalls, emergency, machines }
  })
}
