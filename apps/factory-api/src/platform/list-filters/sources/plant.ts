import type { Prisma } from '@nexus/factory-db'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { PLANT_VIEW } from '@nexus/factory-domain/plant/permissions'
import { SAFETY_HEALTH_VIEW } from '@nexus/factory-domain/safety/health/permissions'
import { SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { SAFETY_VIEW } from '@nexus/factory-domain/safety/organisation/permissions'
import { BREAKDOWN_FILTERS, CHEMICAL_FILTERS, CHECK_PLAN_FILTERS, CHECK_RESULT_FILTERS, DIE_FILTERS, HEALTH_VISIT_FILTERS, INCIDENT_FILTERS, MACHINE_FILTERS, PPE_GAP_FILTERS, PPE_ISSUE_FILTERS, PPE_ITEM_FILTERS, PPE_KIT_FILTERS, REPAIR_JOB_FILTERS, RISK_MEASURE_FILTERS, ROLE_SHEET_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import { officeOf as plantDoor, plantWall } from '../../../modules/plant/access'
import { dieStyleWall, dieWall } from '../../../modules/plant/dies/dies'
import { officeOf as healthDoor } from '../../../modules/safety/health/access'
import { officeOf as incidentsDoor } from '../../../modules/safety/incidents/access'
import { officeOf as safetyDoor, siteWall } from '../../../modules/safety/organisation/access'
import { itemWall as ppeItemWall } from '../../../modules/safety/ppe/items'
import { filterSource, lineChoices, machineChoices, machineClassChoices, partyChoices, plainChoices, rowChoices, siteChoices, styleChoices, teamChoices, workCentreChoices, type ChoicesRead, type FilterSource } from '../source'

/** N33 — the choices of the filter bars of the plant and safety pages, each through the list's own door and wall. */
/** The wall of the safety lists: the sites of safety.view, inside the screen's company (`siteScope`, as their reads ask it). */
type Wall = <Where>(actor: Actor) => Where
export const inSafety =
  (read: (wall: Wall) => ChoicesRead, permission: Permission = SAFETY_VIEW): ChoicesRead =>
  (caller, ask) =>
    read(<Where>(actor: Actor) => siteWall(actor, permission, caller.companyId) as Where)(caller, ask)

/** The types of statutory check, by their name in the reader's language. */
const checkTypeChoices = (wall: (actor: Actor) => Prisma.MachineCheckTypeWhereInput): ChoicesRead =>
  rowChoices(async ({ db, actor }) => (await db.machineCheckType.findMany({ where: wall(actor), select: { id: true, labelIt: true, labelEn: true } })).map((row) => ({ value: row.id, label: row.labelEn, names: { it: row.labelIt, en: row.labelEn } })))

/** The roles of the role sheets, by name; with their site when the reader's roles are at more than one. */
const roleChoices = (wall: (actor: Actor) => Prisma.RoleSheetWhereInput): ChoicesRead =>
  rowChoices(async ({ db, actor }) => {
    const rows = await db.roleSheet.findMany({ where: wall(actor), select: { id: true, name: true, site: { select: { code: true } } } })
    const sites = new Set(rows.map((row) => row.site.code)).size > 1
    return rows.map((row) => ({ value: row.id, label: sites ? `${row.name} · ${row.site.code}` : row.name }))
  })

/** Items of the protection catalogue, by their name in the reader's language. */
const ppeItemChoices = (wall: (actor: Actor) => Prisma.PpeItemWhereInput): ChoicesRead =>
  rowChoices(async ({ db, actor }) =>
    (await db.ppeItem.findMany({ where: wall(actor), select: { id: true, name: true, nameI18n: true } })).map((row) => ({
      value: row.id,
      label: row.name,
      names: Object.fromEntries(Object.entries((row.nameI18n ?? {}) as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '')),
    })),
  )

export const PLANT_FILTERS: readonly FilterSource[] = [
  filterSource(BREAKDOWN_FILTERS, plantDoor, PLANT_VIEW, {
    machine: machineChoices((actor) => ({ requests: { some: plantWall(actor) } })),
    machineType: machineClassChoices((actor) => ({ machines: { some: { requests: { some: plantWall(actor) } } } })),
    routed: teamChoices((actor) => ({ maintenanceRequests: { some: plantWall(actor) } })),
    site: siteChoices((actor) => ({ maintenanceRequests: { some: plantWall(actor) } })),
  }),
  filterSource(REPAIR_JOB_FILTERS, plantDoor, PLANT_VIEW, {
    machine: machineChoices((actor) => ({ jobs: { some: plantWall(actor) } })),
    machineType: machineClassChoices((actor) => ({ machines: { some: { jobs: { some: plantWall(actor) } } } })),
    site: siteChoices((actor) => ({ maintenanceJobs: { some: plantWall(actor) } })),
  }),
  filterSource(MACHINE_FILTERS, plantDoor, PLANT_VIEW, {
    machineType: machineClassChoices((actor) => ({ machines: { some: plantWall(actor) } })),
    workCentre: workCentreChoices((actor) => ({ machines: { some: plantWall(actor) } })),
    line: lineChoices((actor) => ({ stations: { some: { machines: { some: plantWall(actor) } } } })),
    site: siteChoices((actor) => ({ machines: { some: plantWall(actor) } })),
  }),
  filterSource(CHECK_PLAN_FILTERS, plantDoor, PLANT_VIEW, {
    machine: machineChoices((actor) => ({ checkPlans: { some: plantWall(actor) } })),
    check: checkTypeChoices((actor) => ({ plans: { some: plantWall(actor) } })),
    // The list itself says the body's name to everybody who reads it.
    body: partyChoices((actor) => ({ machineCheckPlans: { some: plantWall(actor) } }), 'shown'),
    site: siteChoices((actor) => ({ machineCheckPlans: { some: plantWall(actor) } })),
  }),
  filterSource(CHECK_RESULT_FILTERS, plantDoor, PLANT_VIEW, {
    machine: machineChoices((actor) => ({ checkResults: { some: plantWall(actor) } })),
    check: checkTypeChoices((actor) => ({ results: { some: plantWall(actor) } })),
    body: partyChoices((actor) => ({ machineCheckResults: { some: plantWall(actor) } }), 'shown'),
    site: siteChoices((actor) => ({ machineCheckResults: { some: plantWall(actor) } })),
  }),
  filterSource(INCIDENT_FILTERS, incidentsDoor, SAFETY_INCIDENTS_VIEW, {
    machine: inSafety((wall) => machineChoices((actor) => ({ incidents: { some: wall(actor) } })), SAFETY_INCIDENTS_VIEW),
    site: inSafety((wall) => siteChoices((actor) => ({ incidents: { some: wall(actor) } })), SAFETY_INCIDENTS_VIEW),
  }),
  // The sites of the people this person may look after, whether or not one has a visit: a choice tells nobody's health. The judgements ask nothing here.
  filterSource(HEALTH_VISIT_FILTERS, healthDoor, SAFETY_HEALTH_VIEW, {
    site: inSafety((wall) => siteChoices((actor) => ({ employees: { some: wall(actor) } })), SAFETY_HEALTH_VIEW),
  }),
  filterSource(PPE_GAP_FILTERS, safetyDoor, SAFETY_VIEW, {
    role: inSafety((wall) => roleChoices((actor) => ({ AND: [wall(actor), { status: 'ACTIVE' }] }))),
    ppe: inSafety((wall) => ppeItemChoices((actor) => ({ kitLines: { some: { roleSheet: { is: wall(actor) } } } }))),
    site: inSafety((wall) => siteChoices((actor) => ({ employees: { some: wall(actor) } }))),
  }),
  filterSource(PPE_ISSUE_FILTERS, safetyDoor, SAFETY_VIEW, {
    ppe: inSafety((wall) => ppeItemChoices((actor) => ({ issues: { some: wall(actor) } }))),
    site: inSafety((wall) => siteChoices((actor) => ({ ppeIssues: { some: wall(actor) } }))),
  }),
  filterSource(PPE_KIT_FILTERS, safetyDoor, SAFETY_VIEW, {
    role: inSafety((wall) => roleChoices((actor) => ({ AND: [wall(actor), { status: 'ACTIVE' }] }))),
    ppe: inSafety((wall) => ppeItemChoices((actor) => ({ kitLines: { some: { roleSheet: { is: { AND: [wall(actor), { status: 'ACTIVE' }] } } } } }))),
    site: inSafety((wall) => siteChoices((actor) => ({ roleSheets: { some: wall(actor) } }))),
  }),
  filterSource(PPE_ITEM_FILTERS, safetyDoor, SAFETY_VIEW, {
    // The catalogue itself says the supplier's name to everybody who reads it.
    supplier: (caller, ask) => partyChoices((actor) => ({ ppeItemsSupplied: { some: ppeItemWall(actor, caller.companyId) } }), 'shown')(caller, ask),
  }),
  // The risk assessments themselves are read whole: their own rows name the sites.
  filterSource(RISK_MEASURE_FILTERS, safetyDoor, SAFETY_VIEW, {
    role: inSafety((wall) => roleChoices((actor) => wall(actor))),
    site: inSafety((wall) => siteChoices((actor) => ({ riskAssessments: { some: wall(actor) } }))),
  }),
  filterSource(ROLE_SHEET_FILTERS, safetyDoor, SAFETY_VIEW, {
    site: inSafety((wall) => siteChoices((actor) => ({ roleSheets: { some: wall(actor) } }))),
  }),
  // The library of data sheets is read whole: its own rows name the languages and the sites.
  filterSource(CHEMICAL_FILTERS, safetyDoor, SAFETY_VIEW, {
    cabinet: inSafety((wall) => plainChoices(async ({ db, actor }) => (await db.chemical.findMany({ where: wall<Prisma.ChemicalWhereInput>(actor), distinct: ['cabinetCode'], select: { cabinetCode: true } })).map((row) => row.cabinetCode))),
    place: inSafety((wall) => plainChoices(async ({ db, actor }) => (await db.chemical.findMany({ where: wall<Prisma.ChemicalWhereInput>(actor), distinct: ['storagePlace'], select: { storagePlace: true } })).map((row) => row.storagePlace))),
    site: inSafety((wall) => siteChoices((actor) => ({ chemicals: { some: wall(actor) } }))),
  }),
  filterSource(DIE_FILTERS, plantDoor, PLANT_VIEW, {
    // Another customer's private-label style is neither a row nor a choice.
    product: styleChoices((actor) => ({ AND: [dieStyleWall(actor), { clickingDies: { some: dieWall(actor) } }] })),
    size: plainChoices(async ({ db, actor }) => (await db.clickingDie.findMany({ where: dieWall(actor), distinct: ['size'], select: { size: true } })).map((row) => row.size)),
    rack: plainChoices(async ({ db, actor }) => (await db.clickingDie.findMany({ where: dieWall(actor), distinct: ['rackLocation'], select: { rackLocation: true } })).map((row) => row.rackLocation)),
    site: siteChoices((actor) => ({ clickingDies: { some: dieWall(actor) } })),
  }),
]
